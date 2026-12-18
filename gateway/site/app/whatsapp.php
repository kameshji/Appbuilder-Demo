<?php
/**
 * PA Studio cloud gateway: WhatsApp Business as an Independent Tech Provider (docs/plan/whatsapp-tech-provider.md,
 * docs/plan/whatsapp-cloud-api.md). Pothipath provides the software; each PA Studio user connects their OWN WhatsApp
 * Business number through Meta's Embedded Signup and pays Meta directly.
 *
 * Meta's side (no device signature; Meta's own checks instead):
 *   GET  /v1/wa/webhook        the handshake: hub.verify_token must equal the setting wa_verify_token
 *   POST /v1/wa/webhook        X-Hub-Signature-256 = sha256=HMAC-SHA256(raw body, wa_app_secret); each signature once.
 *                              "messages" changes go to the queue of the licence whose number (or WABA) it is;
 *                              "account_update" PARTNER_ADDED / PARTNER_REMOVED are noted, other account events queued.
 * The user's side, in their browser (bound to a one-time state the computer asked for):
 *   GET  /wa/signup?state=     the Embedded Signup page (Facebook JS SDK, wa_config_id)
 *   POST /wa/signup/finish     { state, code, wabaId, phoneNumberId, businessId } from that page: the code is exchanged
 *                              for the user's business token HERE (it needs the App secret), the token is sealed
 *                              (wa_token_key), the app is subscribed to the WABA
 * The computer (signed, computer only, the cloud plans):
 *   POST   /v1/wa/connect      a one-time state and the signup page's address
 *   GET    /v1/wa/account[?refresh=1]   the connection: number, display name, quality, messaging limit
 *   POST   /v1/wa/register     { pin }  registers the number with the user's 6-digit PIN (not stored)
 *   DELETE /v1/wa/account      unsubscribes the app from the WABA and forgets the token
 *   POST   /v1/wa/send         { to, text } | { to, template: { name, language, body[] } } with the user's token
 *   GET    /v1/wa/templates    the WABA's templates
 *   GET    /v1/wa/inbox        queued webhook changes, oldest first;  POST /v1/wa/inbox/ack { upTo }
 *
 * The App secret, the verify token and the token key are in config.php only (the owner enters them; never in a log or
 * an answer). Users' tokens are kept sealed and never leave this server. Queued items are the changes as Meta sent
 * them (customers' messages in plain text on this server until the computer confirms them; kept at most wa_keep_ms).
 * A developer may link Meta's test number to a licence with wa_dev_links (WABA id => licence id); it is not sent from here.
 */
declare(strict_types=1);
if (!defined('GW')) { http_response_code(404); exit; }

const GWA_GRAPH = 'https://graph.facebook.com';
const GWA_VERSION = 'v27.0';

function gwa_settings(array $config): array
{
    return [
        'appId' => is_string($config['wa_app_id'] ?? null) ? $config['wa_app_id'] : '',
        'appSecret' => is_string($config['wa_app_secret'] ?? null) ? $config['wa_app_secret'] : '',
        'verifyToken' => is_string($config['wa_verify_token'] ?? null) ? $config['wa_verify_token'] : '',
        'configId' => is_string($config['wa_config_id'] ?? null) ? $config['wa_config_id'] : '',
        'tokenKey' => is_string($config['wa_token_key'] ?? null) ? (base64_decode($config['wa_token_key'], true) ?: '') : '',
        'graph' => rtrim(is_string($config['wa_graph'] ?? null) ? $config['wa_graph'] : GWA_GRAPH, '/'),
        'version' => is_string($config['wa_api_version'] ?? null) && preg_match('/^v\d{1,2}\.\d{1,2}$/', $config['wa_api_version']) ? $config['wa_api_version'] : GWA_VERSION,
        'keepMs' => (int) ($config['wa_keep_ms'] ?? 14 * 86400000),
        'devLinks' => is_array($config['wa_dev_links'] ?? null) ? $config['wa_dev_links'] : [],
    ];
}

/**
 * WhatsApp Business is held back until the owner releases it (decided 18 Dec 2026): every call of this file answers
 * 404 unless config.local.php has 'wa_enabled' => true. Off by default, so a deploy does not switch it on.
 */
function gwa_enabled(array $config): bool
{
    return ($config['wa_enabled'] ?? false) === true;
}

/** everything needed to onboard and send: otherwise the feature answers "not set up" */
function gwa_ready(array $s): bool
{
    return $s['appId'] !== '' && $s['appSecret'] !== '' && strlen($s['tokenKey']) === SODIUM_CRYPTO_SECRETBOX_KEYBYTES;
}

function gwa_seal(array $s, string $plain): string
{
    $nonce = random_bytes(SODIUM_CRYPTO_SECRETBOX_NONCEBYTES);
    return 'v1:' . gw_b64u($nonce . sodium_crypto_secretbox($plain, $nonce, $s['tokenKey']));
}

function gwa_open(array $s, string $sealed): ?string
{
    if (strncmp($sealed, 'v1:', 3) !== 0) return null;
    $raw = gw_b64u_decode(substr($sealed, 3), 8192);
    if ($raw === null || strlen($raw) <= SODIUM_CRYPTO_SECRETBOX_NONCEBYTES) return null;
    $plain = sodium_crypto_secretbox_open(substr($raw, SODIUM_CRYPTO_SECRETBOX_NONCEBYTES), substr($raw, 0, SODIUM_CRYPTO_SECRETBOX_NONCEBYTES), $s['tokenKey']);
    return $plain === false ? null : $plain;
}

/** one call to Meta's Graph API: [status, json or null]. The token goes in the Authorization header only. */
function gwa_graph(array $s, string $method, string $path, ?array $query = null, ?array $body = null, ?string $token = null): array
{
    $url = $s['graph'] . '/' . $s['version'] . $path . ($query ? '?' . http_build_query($query) : '');
    $headers = ['Accept: application/json'];
    if ($token !== null) $headers[] = 'Authorization: Bearer ' . $token;
    $payload = $body === null ? null : json_encode($body, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    if ($payload !== null) $headers[] = 'Content-Type: application/json';
    if (function_exists('curl_init')) {
        $c = curl_init($url);
        curl_setopt_array($c, [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_HTTPHEADER => $headers, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 20, CURLOPT_FOLLOWLOCATION => false]);
        if ($payload !== null) curl_setopt($c, CURLOPT_POSTFIELDS, $payload);
        $out = curl_exec($c);
        $status = (int) curl_getinfo($c, CURLINFO_RESPONSE_CODE);
        curl_close($c);
    } else {
        $ctx = stream_context_create(['http' => ['method' => $method, 'header' => implode("\r\n", $headers), 'content' => $payload ?? '', 'timeout' => 20, 'ignore_errors' => true, 'follow_location' => 0]]);
        $out = @file_get_contents($url, false, $ctx);
        $status = isset($http_response_header[0]) && preg_match('/\s(\d{3})\s/', $http_response_header[0], $m) ? (int) $m[1] : 0;
    }
    $json = is_string($out) ? json_decode($out, true) : null;
    return [$status, is_array($json) ? $json : null];
}

/** Meta's refusal for the computer: its code and title only (Meta's message text can quote request values) */
function gwa_meta_error(int $status, ?array $json): GwError
{
    $e = is_array($json['error'] ?? null) ? $json['error'] : [];
    $code = (int) ($e['code'] ?? 0);
    $sub = (int) ($e['error_subcode'] ?? 0);
    $title = is_string($e['error_user_title'] ?? null) ? mb_substr($e['error_user_title'], 0, 120) : '';
    $ref = $code ? "Meta error $code" . ($sub ? "/$sub" : '') : "HTTP $status";
    return new GwError($status >= 500 || $status === 0 ? 502 : 422, 'meta_' . ($code ?: $status), trim("Meta refused the request ($ref). $title"));
}

/* ------------------------------------------------------------------ Meta's webhook */

/** the licence a change belongs to: by phone number id, else by WABA id (entry.id), else a developer link */
function gwa_owner(GwDb $db, array $s, string $wabaId, string $phoneId): ?string
{
    if ($phoneId !== '') {
        $r = $db->one('SELECT licence_id FROM gwa_accounts WHERE phone_number_id = ? AND status <> ?', [$phoneId, 'removed']);
        if ($r) return $r['licence_id'];
    }
    if ($wabaId !== '') {
        $r = $db->one('SELECT licence_id FROM gwa_accounts WHERE waba_id = ? AND status <> ?', [$wabaId, 'removed']);
        if ($r) return $r['licence_id'];
        $dev = $s['devLinks'][$wabaId] ?? null;
        if (is_string($dev) && preg_match('/^lic_[a-z0-9]{4,36}$/', $dev)) return $dev;
    }
    return null;
}

function gwa_enqueue(GwDb $db, string $licenceId, string $field, string $wabaId, array $value, int $now): void
{
    $db->run('INSERT INTO gwa_inbox (licence_id, field, waba_id, body, created_at) VALUES (?, ?, ?, ?, ?)', [$licenceId, $field, $wabaId, json_encode($value, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), $now]);
}

/** a verified delivery: what was done with it (for the tests; Meta only needs the 200) */
function gwa_deliver(GwDb $db, array $s, array $body, int $now): array
{
    $out = ['queued' => 0, 'unrouted' => 0, 'partners' => 0];
    if (($body['object'] ?? '') !== 'whatsapp_business_account') return $out;
    foreach (array_slice(is_array($body['entry'] ?? null) ? $body['entry'] : [], 0, 100) as $entry) {
        if (!is_array($entry)) continue;
        $wabaId = is_scalar($entry['id'] ?? null) ? (string) $entry['id'] : '';
        foreach (array_slice(is_array($entry['changes'] ?? null) ? $entry['changes'] : [], 0, 100) as $change) {
            if (!is_array($change) || !is_array($change['value'] ?? null)) continue;
            $field = (string) ($change['field'] ?? '');
            $v = $change['value'];
            if ($field === 'account_update') {
                $event = (string) ($v['event'] ?? '');
                $info = is_array($v['waba_info'] ?? null) ? $v['waba_info'] : [];
                $partnerWaba = is_scalar($info['waba_id'] ?? null) ? (string) $info['waba_id'] : $wabaId;
                // the owner before a removal marks the account (they are told it left)
                $owner = gwa_owner($db, $s, $partnerWaba, '');
                if ($event === 'PARTNER_ADDED' || $event === 'PARTNER_REMOVED') {
                    $business = is_scalar($info['owner_business_id'] ?? null) ? (string) $info['owner_business_id'] : '';
                    $db->run('INSERT INTO gwa_partners (id, waba_id, business_id, event, at) VALUES (?, ?, ?, ?, ?)', [bin2hex(random_bytes(12)), mb_substr($partnerWaba, 0, 40), mb_substr($business, 0, 40), $event, $now]);
                    $out['partners']++;
                    if ($event === 'PARTNER_REMOVED') $db->run('UPDATE gwa_accounts SET status = ?, updated_at = ? WHERE waba_id = ?', ['removed', $now, $partnerWaba]);
                }
                if ($owner) { gwa_enqueue($db, $owner, 'account_update', $partnerWaba, $v, $now); $out['queued']++; }
                continue;
            }
            if ($field !== 'messages') continue;
            $phoneId = is_array($v['metadata'] ?? null) && is_scalar($v['metadata']['phone_number_id'] ?? null) ? (string) $v['metadata']['phone_number_id'] : '';
            $owner = gwa_owner($db, $s, $wabaId, $phoneId);
            if (!$owner) { $out['unrouted']++; continue; }
            gwa_enqueue($db, $owner, 'messages', $wabaId, $v, $now);
            $out['queued']++;
        }
    }
    return $out;
}

function gwa_webhook(GwDb $db, array $config, array $req, int $now): array
{
    $s = gwa_settings($config);
    if ($req['method'] === 'GET') {
        parse_str((string) parse_url($req['uri'], PHP_URL_QUERY), $q);
        $mode = (string) ($q['hub_mode'] ?? '');
        $token = (string) ($q['hub_verify_token'] ?? '');
        $challenge = (string) ($q['hub_challenge'] ?? '');
        if ($s['verifyToken'] === '' || $mode !== 'subscribe' || !hash_equals($s['verifyToken'], $token) || !preg_match('/^[A-Za-z0-9_-]{1,200}$/', $challenge)) throw new GwError(403, 'denied', 'Verification failed.');
        return [200, new GwRaw('text/plain; charset=utf-8', $challenge)];
    }
    if ($s['appSecret'] === '') throw new GwError(503, 'not_configured', 'WhatsApp is not set up on this gateway.');
    $given = strtolower(trim((string) ($_SERVER['HTTP_X_HUB_SIGNATURE_256'] ?? '')));
    if (!preg_match('/^sha256=[0-9a-f]{64}$/', $given) || !hash_equals('sha256=' . hash_hmac('sha256', $req['body'], $s['appSecret']), $given)) {
        throw new GwError(401, 'bad_signature', 'The signature does not match.');
    }
    $body = json_decode($req['body'], true, 64);
    if (!is_array($body)) throw new GwError(400, 'bad_request', 'The body is not JSON.');
    // Meta re-sends what it thinks failed: each signature is taken once, together with what it brought (a failure
    // half way leaves neither, so Meta's next try is taken). The look first, outside the transaction, also makes the
    // tables of a gateway that never had them (GwDb installs them only outside a transaction).
    if ($db->one('SELECT 1 FROM gwa_seen WHERE sig_hash = ?', [hash('sha256', $given)])) return [200, ['ok' => true, 'duplicate' => true]];
    try {
        return [200, ['ok' => true] + $db->transaction(function () use ($db, $s, $body, $given, $now) {
            $db->run('INSERT INTO gwa_seen (sig_hash, seen_at) VALUES (?, ?)', [hash('sha256', $given), $now]);
            return gwa_deliver($db, $s, $body, $now);
        })];
    } catch (PDOException $e) {
        if ($db->isDuplicate($e)) return [200, ['ok' => true, 'duplicate' => true]];
        throw $e;
    }
}

/* ------------------------------------------------------------------ Embedded Signup, in the user's browser */

function gwa_signup_page(array $s, string $state, string $audience): array
{
    $h = fn (string $x) => htmlspecialchars($x, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $cfg = json_encode(['appId' => $s['appId'], 'configId' => $s['configId'], 'version' => $s['version'], 'state' => $state, 'finish' => $audience . '/wa/signup/finish'], JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT);
    $html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect WhatsApp Business - PA Studio</title>'
        . '<style>body{font:16px/1.5 system-ui,sans-serif;background:#f6f4ef;color:#222;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:30rem;background:#fff;border:1px solid #e5e1d8;border-radius:14px;padding:2rem}button{font:inherit;background:#5b4bd6;color:#fff;border:0;border-radius:8px;padding:.7rem 1.2rem;cursor:pointer}button:disabled{opacity:.5}#s{margin-top:1rem;color:#555}</style></head><body><main>'
        . '<h1 style="font-size:1.3rem;margin-top:0">Connect your WhatsApp Business number</h1>'
        . '<p>Meta\'s window opens. Sign in to Facebook, pick or create your business and WhatsApp Business account, add your number and confirm it with the code. Your number stays yours; Meta bills you directly.</p>'
        . '<p>Customers\' messages then pass through Pothipath\'s server on their way to PA Studio on your computer.</p>'
        . '<button id="go" type="button">Connect with Facebook</button><p id="s" role="status"></p></main>'
        . '<script>window.WA=' . $cfg . ';</script>'
        . '<script>(function(){var c=window.WA,s=document.getElementById("s"),b=document.getElementById("go"),got={},code="",ev="";'
        . 'function say(t){s.textContent=t}'
        . 'function waba(){return got.waba_id||(got.messaging_account_ids&&got.messaging_account_ids[0])||""}function finish(){if(!code||!waba())return;say("Connecting...");fetch(c.finish,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({state:c.state,code:code,wabaId:waba(),phoneNumberId:got.phone_number_id||"",businessId:got.business_id||"",onBusinessApp:!!got.is_on_biz_app||ev==="FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING"})}).then(function(r){return r.json()}).then(function(j){say(j.error?j.error.message:j.needsPin?"Done. Go back to PA Studio and enter your 6-digit PIN there to finish.":"Done. Go back to PA Studio.")},function(){say("The connection could not be finished. Try again from PA Studio.")})}'
        . 'window.addEventListener("message",function(e){if(!/^https:\/\/([a-z0-9-]+\.)*facebook\.com$/.test(e.origin))return;try{var d=typeof e.data==="string"?JSON.parse(e.data):e.data;if(d&&d.type==="WA_EMBEDDED_SIGNUP"){if(/^FINISH/.test(d.event)){ev=d.event;got=d.data||{};finish()}else if(d.event==="CANCEL"){say("Stopped before the end. Nothing was connected.")}else if(d.event==="ERROR"){say("Meta reported a problem. Try again.")}}}catch(x){}});'
        . 'window.fbAsyncInit=function(){FB.init({appId:c.appId,autoLogAppEvents:true,xfbml:false,version:c.version});b.disabled=false};b.disabled=true;'
        . 'b.onclick=function(){FB.login(function(r){if(r.authResponse&&r.authResponse.code){code=r.authResponse.code;finish()}else say("Nothing was connected.")},{config_id:c.configId,response_type:"code",override_default_response_type:true,extras:{setup:{}}})};'
        . '})();</script><script async defer crossorigin="anonymous" src="https://connect.facebook.net/en_US/sdk.js"></script></body></html>';
    return [200, new GwRaw('text/html; charset=utf-8', $html, ["Content-Security-Policy: default-src 'none'; script-src 'self' 'unsafe-inline' https://connect.facebook.net; connect-src 'self' https://*.facebook.com; frame-src https://*.facebook.com; style-src 'unsafe-inline'; img-src https://*.facebook.com data:", 'Referrer-Policy: no-referrer'])];
}

/** the user finished Meta's window: exchange the code, check the WABA and number, subscribe, keep the token sealed */
function gwa_signup_finish(GwDb $db, array $s, array $req, int $now): array
{
    if (!gwa_ready($s)) throw new GwError(503, 'not_configured', 'WhatsApp is not set up on this gateway.');
    $b = gw_json_body($req);
    $state = (string) ($b['state'] ?? '');
    $code = (string) ($b['code'] ?? '');
    $waba = (string) ($b['wabaId'] ?? '');
    $phone = (string) ($b['phoneNumberId'] ?? '');
    if (!preg_match('/^[A-Za-z0-9_-]{32,64}$/', $state) || $code === '' || strlen($code) > 2000 || !preg_match('/^\d{5,25}$/', $waba) || ($phone !== '' && !preg_match('/^\d{5,25}$/', $phone))) {
        throw new GwError(400, 'bad_request', 'The answer from Meta\'s window is not complete.');
    }
    $p = $db->one('SELECT licence_id, created_at, used_at FROM gwa_states WHERE state_hash = ?', [hash('sha256', $state)]);
    if (!$p || $p['used_at'] !== null || $now - (int) $p['created_at'] > 30 * 60000) throw new GwError(410, 'expired', 'This connection page has expired. Press "Connect WhatsApp Business" in PA Studio again.');
    $db->run('UPDATE gwa_states SET used_at = ? WHERE state_hash = ?', [$now, hash('sha256', $state)]);
    // the code is good once and only with the App secret: this is why the exchange happens here
    [$st, $j] = gwa_graph($s, 'GET', '/oauth/access_token', ['client_id' => $s['appId'], 'client_secret' => $s['appSecret'], 'code' => $code]);
    $token = is_string($j['access_token'] ?? null) ? $j['access_token'] : '';
    if ($st !== 200 || $token === '') throw gwa_meta_error($st, $j);
    // the number must be one of this WABA's (the window's message could have been altered in the browser)
    [$st, $j] = gwa_graph($s, 'GET', '/' . $waba . '/phone_numbers', ['fields' => 'id,display_phone_number,verified_name,quality_rating'], null, $token);
    if ($st !== 200) throw gwa_meta_error($st, $j);
    $numbers = is_array($j['data'] ?? null) ? $j['data'] : [];
    $pick = null;
    foreach ($numbers as $n) if (is_array($n) && (string) ($n['id'] ?? '') !== '' && ($phone === '' || (string) $n['id'] === $phone)) { $pick = $n; break; }
    if (!$pick) throw new GwError(422, 'no_number', 'This WhatsApp Business account has no such phone number.');
    $taken = $db->one('SELECT licence_id FROM gwa_accounts WHERE (waba_id = ? OR phone_number_id = ?) AND status <> ? AND licence_id <> ?', [$waba, (string) $pick['id'], 'removed', $p['licence_id']]);
    if ($taken) throw new GwError(409, 'taken', 'This number is connected to another PA Studio.');
    [$st, $j] = gwa_graph($s, 'POST', '/' . $waba . '/subscribed_apps', null, [], $token);
    if ($st !== 200 || ($j['success'] ?? null) !== true) throw gwa_meta_error($st, $j);
    $row = [(string) $pick['id'], $waba, mb_substr((string) ($b['businessId'] ?? ''), 0, 40), gwa_seal($s, $token), mb_substr((string) ($pick['display_phone_number'] ?? ''), 0, 30), mb_substr((string) ($pick['verified_name'] ?? ''), 0, 120), mb_substr((string) ($pick['quality_rating'] ?? ''), 0, 20), $now, ($b['onBusinessApp'] ?? false) === true];
    $db->transaction(function () use ($db, $p, $row) {
        $db->run('DELETE FROM gwa_accounts WHERE licence_id = ?', [$p['licence_id']]);
        $db->run('INSERT INTO gwa_accounts (licence_id, phone_number_id, waba_id, business_id, token_sealed, display_number, verified_name, quality, limit_tier, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [$p['licence_id'], $row[0], $row[1], $row[2], $row[3], $row[4], $row[5], $row[6], '', $row[8] ? 'connected' : 'needs_pin', $row[7], $row[7]]);
    });
    return [200, ['connected' => true, 'needsPin' => !$row[8]]];
}

/* ------------------------------------------------------------------ routes */

/** Meta's and the browser's calls; null when the request is not one of them */
function gwa_route(GwDb $db, array $config, array $req, int $now): ?array
{
    $path = $req['path'];
    if (($path === '/v1/wa/webhook' || strncmp($path, '/wa/signup', 10) === 0) && !gwa_enabled($config)) throw new GwError(404, 'not_found', 'There is no such call.');
    $m = $req['method'];
    if ($path === '/v1/wa/webhook' && ($m === 'GET' || $m === 'POST')) return gwa_webhook($db, $config, $req, $now);
    if ($path === '/wa/signup' && $m === 'GET') {
        $s = gwa_settings($config);
        if (!gwa_ready($s) || $s['configId'] === '') throw new GwError(503, 'not_configured', 'WhatsApp is not set up on this gateway.');
        parse_str((string) parse_url($req['uri'], PHP_URL_QUERY), $q);
        $state = (string) ($q['state'] ?? '');
        $p = preg_match('/^[A-Za-z0-9_-]{32,64}$/', $state) ? $db->one('SELECT created_at, used_at FROM gwa_states WHERE state_hash = ?', [hash('sha256', $state)]) : null;
        if (!$p || $p['used_at'] !== null || $now - (int) $p['created_at'] > 30 * 60000) throw new GwError(410, 'expired', 'This connection page has expired. Press "Connect WhatsApp Business" in PA Studio again.');
        return gwa_signup_page($s, $state, $config['audience']);
    }
    if ($path === '/wa/signup/finish' && $m === 'POST') return gwa_signup_finish($db, gwa_settings($config), $req, $now);
    return null;
}

function gwa_account_view(?array $a): array
{
    if (!$a) return ['status' => 'none'];
    return ['status' => $a['status'], 'phoneNumberId' => $a['phone_number_id'], 'wabaId' => $a['waba_id'], 'displayNumber' => $a['display_number'], 'verifiedName' => $a['verified_name'],
        'quality' => $a['quality'], 'messagingLimit' => $a['limit_tier'], 'connectedAt' => gmdate('Y-m-d\TH:i:s\Z', intdiv((int) $a['created_at'], 1000))];
}

/** the computer's calls; null when the request is not one of them */
function gwa_signed_route(GwDb $db, array $config, array $req, int $now, array $device, array $licence): ?array
{
    $path = $req['path'];
    if (strncmp($path, '/v1/wa/', 7) !== 0) return null;
    if (!gwa_enabled($config)) throw new GwError(404, 'not_found', 'There is no such call.');
    $m = $req['method'];
    $s = gwa_settings($config);
    gw_computer_only($device);
    $lic = $licence['licence_id'];
    $acc = fn () => $db->one('SELECT * FROM gwa_accounts WHERE licence_id = ?', [$lic]);
    $token = function (array $a) use ($s): string {
        $t = gwa_open($s, (string) $a['token_sealed']);
        if ($t === null) throw new GwError(409, 'reconnect', 'The connection must be made again: press "Connect WhatsApp Business".');
        return $t;
    };
    $live = function () use ($acc, $s): array {
        if (!gwa_ready($s)) throw new GwError(503, 'not_configured', 'WhatsApp is not set up on this gateway.');
        $a = $acc();
        if (!$a || $a['status'] === 'removed') throw new GwError(409, 'not_connected', 'No WhatsApp Business number is connected.');
        return $a;
    };

    // the queue works for a developer link too (Meta's test number), without an account here
    if ($path === '/v1/wa/inbox' && $m === 'GET') {
        $items = [];
        foreach ($db->all('SELECT seq, field, waba_id, body, created_at FROM gwa_inbox WHERE licence_id = ? ORDER BY seq LIMIT 100', [$lic]) as $r) {
            $items[] = ['seq' => (int) $r['seq'], 'field' => $r['field'], 'wabaId' => $r['waba_id'], 'value' => json_decode($r['body'], true), 'at' => gmdate('Y-m-d\TH:i:s\Z', intdiv((int) $r['created_at'], 1000))];
        }
        return [200, ['items' => $items, 'more' => count($items) === 100]];
    }
    if ($path === '/v1/wa/inbox/ack' && $m === 'POST') {
        $upTo = gw_json_body($req)['upTo'] ?? null;
        if (!is_int($upTo) || $upTo < 0) throw new GwError(400, 'bad_request', 'Say up to which number.');
        return [200, ['removed' => $db->run('DELETE FROM gwa_inbox WHERE licence_id = ? AND seq <= ?', [$lic, $upTo])->rowCount()]];
    }

    if ($path === '/v1/wa/connect' && $m === 'POST') {
        if (!gwa_ready($s) || $s['configId'] === '') throw new GwError(503, 'not_configured', 'WhatsApp is not set up on this gateway.');
        $state = gw_b64u(random_bytes(32));
        $db->run('DELETE FROM gwa_states WHERE licence_id = ? OR created_at < ?', [$lic, $now - 86400000]);
        $db->run('INSERT INTO gwa_states (state_hash, licence_id, created_at, used_at) VALUES (?, ?, ?, NULL)', [hash('sha256', $state), $lic, $now]);
        return [200, ['url' => $config['audience'] . '/wa/signup?state=' . $state, 'expiresInMs' => 30 * 60000]];
    }
    if ($path === '/v1/wa/account' && $m === 'GET') {
        $a = $acc();
        parse_str((string) parse_url($req['uri'], PHP_URL_QUERY), $q);
        if ($a && $a['status'] !== 'removed' && ($q['refresh'] ?? '') === '1' && gwa_ready($s)) {
            [$st, $j] = gwa_graph($s, 'GET', '/' . $a['phone_number_id'], ['fields' => 'display_phone_number,verified_name,quality_rating,whatsapp_business_manager_messaging_limit'], null, $token($a));
            if ($st === 200 && is_array($j)) {
                $db->run('UPDATE gwa_accounts SET display_number = ?, verified_name = ?, quality = ?, limit_tier = ?, updated_at = ? WHERE licence_id = ?', [
                    mb_substr((string) ($j['display_phone_number'] ?? $a['display_number']), 0, 30), mb_substr((string) ($j['verified_name'] ?? $a['verified_name']), 0, 120),
                    mb_substr((string) ($j['quality_rating'] ?? ''), 0, 20), mb_substr((string) ($j['whatsapp_business_manager_messaging_limit'] ?? ''), 0, 30), $now, $lic]);
                $a = $acc();
            }
        }
        return [200, ['account' => gwa_account_view($a)]];
    }
    if ($path === '/v1/wa/register' && $m === 'POST') {
        $a = $live();
        $pin = gw_json_body($req)['pin'] ?? null;
        if (!is_string($pin) || !preg_match('/^\d{6}$/', $pin)) throw new GwError(400, 'bad_request', 'The PIN is 6 digits.');
        [$st, $j] = gwa_graph($s, 'POST', '/' . $a['phone_number_id'] . '/register', null, ['messaging_product' => 'whatsapp', 'pin' => $pin], $token($a));
        if ($st !== 200 || ($j['success'] ?? null) !== true) throw gwa_meta_error($st, $j);
        $db->run('UPDATE gwa_accounts SET status = ?, updated_at = ? WHERE licence_id = ?', ['connected', $now, $lic]);
        return [200, ['account' => gwa_account_view($acc())]];
    }
    if ($path === '/v1/wa/account' && $m === 'DELETE') {
        $a = $acc();
        if ($a && $a['status'] !== 'removed' && gwa_ready($s)) {
            $t = gwa_open($s, (string) $a['token_sealed']);
            if ($t !== null) gwa_graph($s, 'DELETE', '/' . $a['waba_id'] . '/subscribed_apps', null, null, $t); // best effort
        }
        $db->run('DELETE FROM gwa_accounts WHERE licence_id = ?', [$lic]);
        $db->run('DELETE FROM gwa_inbox WHERE licence_id = ?', [$lic]);
        return [200, ['account' => ['status' => 'none']]];
    }
    if ($path === '/v1/wa/send' && $m === 'POST') {
        $a = $live();
        if ($a['status'] !== 'connected') throw new GwError(409, 'needs_pin', 'Finish the connection first: enter your 6-digit PIN.');
        if (gw_over_limit($db, 'wa:' . $lic, 60, $now)) throw new GwError(429, 'rate_limited', 'Too many messages this minute.');
        $b = gw_json_body($req);
        $to = (string) ($b['to'] ?? '');
        if (!preg_match('/^\d{8,15}$/', $to)) throw new GwError(400, 'bad_request', 'The number is 8 to 15 digits with its country code.');
        $msg = ['messaging_product' => 'whatsapp', 'recipient_type' => 'individual', 'to' => $to];
        if (is_string($b['text'] ?? null)) {
            if ($b['text'] === '' || mb_strlen($b['text']) > 4096) throw new GwError(400, 'bad_request', 'The text is 1 to 4096 characters.');
            $msg += ['type' => 'text', 'text' => ['preview_url' => false, 'body' => $b['text']]];
        } elseif (is_array($b['template'] ?? null)) {
            $t = $b['template'];
            $name = (string) ($t['name'] ?? '');
            $lang = (string) ($t['language'] ?? '');
            $values = is_array($t['body'] ?? null) ? array_values($t['body']) : [];
            if (!preg_match('/^[a-z0-9_]{1,512}$/', $name) || !preg_match('/^[a-z]{2,3}(_[A-Z]{2,4})?$/', $lang) || count($values) > 20) throw new GwError(400, 'bad_request', 'The template is not valid.');
            $params = [];
            foreach ($values as $v) {
                if (!is_string($v) || $v === '' || mb_strlen($v) > 1024) throw new GwError(400, 'bad_request', 'Each template value is 1 to 1024 characters.');
                $params[] = ['type' => 'text', 'text' => $v];
            }
            $msg += ['type' => 'template', 'template' => ['name' => $name, 'language' => ['code' => $lang]] + ($params ? ['components' => [['type' => 'body', 'parameters' => $params]]] : [])];
        } else {
            throw new GwError(400, 'bad_request', 'Send a text or a template.');
        }
        [$st, $j] = gwa_graph($s, 'POST', '/' . $a['phone_number_id'] . '/messages', null, $msg, $token($a));
        $id = is_array($j['messages'][0] ?? null) ? (string) ($j['messages'][0]['id'] ?? '') : '';
        if ($st !== 200 || $id === '') throw gwa_meta_error($st, $j);
        return [200, ['id' => mb_substr($id, 0, 200), 'waId' => mb_substr(is_array($j['contacts'][0] ?? null) ? (string) ($j['contacts'][0]['wa_id'] ?? '') : '', 0, 20)]];
    }
    if ($path === '/v1/wa/templates' && $m === 'GET') {
        $a = $live();
        $out = [];
        $after = '';
        for ($page = 0; $page < 5; $page++) {
            [$st, $j] = gwa_graph($s, 'GET', '/' . $a['waba_id'] . '/message_templates', ['fields' => 'name,language,status,category,components', 'limit' => '100'] + ($after !== '' ? ['after' => $after] : []), null, $token($a));
            if ($st !== 200) throw gwa_meta_error($st, $j);
            foreach (is_array($j['data'] ?? null) ? $j['data'] : [] as $t) if (is_array($t)) $out[] = ['name' => (string) ($t['name'] ?? ''), 'language' => (string) ($t['language'] ?? ''), 'status' => (string) ($t['status'] ?? ''), 'category' => (string) ($t['category'] ?? ''), 'components' => is_array($t['components'] ?? null) ? $t['components'] : []];
            $after = is_array($j['paging'] ?? null) && isset($j['paging']['next']) ? (string) ($j['paging']['cursors']['after'] ?? '') : '';
            if ($after === '') break;
        }
        return [200, ['data' => $out]];
    }
    throw new GwError(404, 'not_found', 'There is no such call.');
}

/** queued items nobody collected, old states, old replay marks */
function gwa_cleanup(GwDb $db, array $config, int $now): int
{
    $s = gwa_settings($config);
    $n = $db->run('DELETE FROM gwa_inbox WHERE created_at < ?', [$now - $s['keepMs']])->rowCount();
    $db->run('DELETE FROM gwa_states WHERE created_at < ?', [$now - 86400000]);
    $db->run('DELETE FROM gwa_seen WHERE seen_at < ?', [$now - 8 * 86400000]);
    $db->run('DELETE FROM gwa_partners WHERE at < ?', [$now - 90 * 86400000]);
    return $n;
}
