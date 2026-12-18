<?php
/**
 * PA Studio community doorbell (docs/plan/community-realtime.md): Supabase Realtime carries a "ring" to an account's
 * copies when something changed for it, so they ask this gateway at once instead of at their next check. The ring
 * carries one number (the account's last event); never a name, a conversation or any text.
 *
 *   POST /v1/pf/realtime   (signed, an active account) { on: false } or a short token for the account's own topic
 *
 * Settings (config.php; scripts/gateway/realtime-key.mjs makes the key): realtime_url, realtime_publishable_key,
 * realtime_secret_key (SECRET, only ever sent to Supabase), realtime_jwt_kid, realtime_jwt_private (SECRET, PKCS#8
 * ES256, base64). Any of them missing: the doorbell is off and the copies check as before.
 *
 * Rings are queued during the request (pr_ring), dropped when the database work they belong to is rolled back, and
 * sent after the answer has gone out (pr_flush). A ring that cannot be sent is dropped: the copies' own checks find
 * the change a little later.
 */
declare(strict_types=1);
if (!defined('GW')) { http_response_code(404); exit; }

/** the accounts to ring at the end of this request (account id => true) */
$GLOBALS['pr_queue'] = [];

/** the doorbell's settings, or null when it is off */
function pr_settings(array $config): ?array
{
    $s = [];
    foreach (['realtime_url', 'realtime_publishable_key', 'realtime_secret_key', 'realtime_jwt_kid', 'realtime_jwt_private'] as $k) {
        $v = $config[$k] ?? '';
        if (!is_string($v) || trim($v) === '') return null;
        $s[$k] = trim($v);
    }
    if (!preg_match('#^https://[a-z0-9.-]+(:[0-9]{1,5})?$#i', rtrim($s['realtime_url'], '/')) && !preg_match('#^http://(127\.0\.0\.1|localhost)(:[0-9]{1,5})?$#', rtrim($s['realtime_url'], '/'))) return null;
    if (!function_exists('openssl_sign')) return null;
    $s['realtime_url'] = rtrim($s['realtime_url'], '/');
    $s['ttl'] = max(60, min(3600, (int) ($config['realtime_token_ttl_s'] ?? 600)));
    return $s;
}

/** this account's copies are told that something changed (sent after the request; see pr_flush) */
function pr_ring(array $accountIds): void
{
    foreach ($accountIds as $a) if (is_string($a) && $a !== '') $GLOBALS['pr_queue'][$a] = true;
}
/** GwDb::transaction: what was queued before the work, to go back to when the work is rolled back */
function pr_mark(): array { return $GLOBALS['pr_queue']; }
function pr_restore(array $mark): void { $GLOBALS['pr_queue'] = $mark; }

/** the topic of an account's doorbell */
function pr_topic(string $accountId): string { return 'pf:' . $accountId; }

function pr_b64u(string $raw): string { return rtrim(strtr(base64_encode($raw), '+/', '-_'), '='); }

/** an ECDSA signature as DER (OpenSSL) to the 64 bytes r||s a JWT wants */
function pr_der_to_raw(string $der): ?string
{
    $o = 0;
    $len = strlen($der);
    if ($len < 8 || ord($der[$o++]) !== 0x30) return null;
    $l = ord($der[$o++]);
    if ($l & 0x80) $o += $l & 0x7f;
    $out = '';
    for ($i = 0; $i < 2; $i++) {
        if ($o >= $len || ord($der[$o++]) !== 0x02) return null;
        $n = ord($der[$o++]);
        $int = substr($der, $o, $n);
        $o += $n;
        $int = ltrim($int, "\x00");
        if (strlen($int) > 32) return null;
        $out .= str_pad($int, 32, "\x00", STR_PAD_LEFT);
    }
    return $out;
}

/** a short Realtime token for one account: it may listen to its own topic, nothing else (the project's policy) */
function pr_token(array $s, string $accountId, int $nowMs): string
{
    $der = base64_decode($s['realtime_jwt_private'], true);
    $pem = "-----BEGIN PRIVATE KEY-----\n" . chunk_split((string) base64_encode((string) $der), 64, "\n") . "-----END PRIVATE KEY-----\n";
    $key = $der === false ? false : openssl_pkey_get_private($pem);
    if ($key === false) throw new GwError(503, 'not_configured', 'The doorbell is not set up.');
    $iat = intdiv($nowMs, 1000);
    $head = pr_b64u(json_encode(['alg' => 'ES256', 'typ' => 'JWT', 'kid' => $s['realtime_jwt_kid']], JSON_UNESCAPED_SLASHES));
    $body = pr_b64u(json_encode(['role' => 'authenticated', 'aud' => 'authenticated', 'iat' => $iat, 'exp' => $iat + $s['ttl'], 'pf_account' => $accountId], JSON_UNESCAPED_SLASHES));
    if (!openssl_sign($head . '.' . $body, $sig, $key, OPENSSL_ALGO_SHA256)) throw new GwError(503, 'not_configured', 'The doorbell is not set up.');
    $raw = pr_der_to_raw($sig);
    if ($raw === null) throw new GwError(503, 'not_configured', 'The doorbell is not set up.');
    return $head . '.' . $body . '.' . pr_b64u($raw);
}

/** the signed call (platform.php, for an active account) */
function pr_route(array $config, array $req, int $now, array $account): ?array
{
    if ($req['path'] !== '/v1/pf/realtime') return null;
    if ($req['method'] !== 'POST') throw new GwError(405, 'method_not_allowed', 'This call only answers POST.');
    $s = pr_settings($config);
    if ($s === null) return [200, ['on' => false]];
    return [200, [
        'on' => true, 'url' => $s['realtime_url'], 'apikey' => $s['realtime_publishable_key'], 'topic' => pr_topic($account['account_id']),
        'token' => pr_token($s, $account['account_id'], $now), 'ttlMs' => $s['ttl'] * 1000,
    ]];
}

/** the batched broadcast to Supabase: [HTTP status, error text or null] */
function pr_send(array $s, array $messages): array
{
    $url = $s['realtime_url'] . '/realtime/v1/api/broadcast';
    $payload = json_encode(['messages' => $messages], JSON_UNESCAPED_SLASHES);
    // a new secret key (sb_secret_...) goes in apikey only; an old service_role key (a JWT) also as the bearer
    $headers = ['Content-Type: application/json', 'apikey: ' . $s['realtime_secret_key']];
    if (strncmp($s['realtime_secret_key'], 'eyJ', 3) === 0) $headers[] = 'Authorization: Bearer ' . $s['realtime_secret_key'];
    if (function_exists('curl_init')) {
        $c = curl_init($url);
        curl_setopt_array($c, [CURLOPT_POST => true, CURLOPT_HTTPHEADER => $headers, CURLOPT_POSTFIELDS => $payload, CURLOPT_RETURNTRANSFER => true, CURLOPT_CONNECTTIMEOUT_MS => 1000, CURLOPT_TIMEOUT_MS => 1500, CURLOPT_FOLLOWLOCATION => false]);
        $out = curl_exec($c);
        $status = (int) curl_getinfo($c, CURLINFO_RESPONSE_CODE);
        $err = $out === false ? curl_error($c) : null;
        curl_close($c);
    } else {
        $ctx = stream_context_create(['http' => ['method' => 'POST', 'header' => implode("\r\n", $headers), 'content' => $payload, 'timeout' => 1.5, 'ignore_errors' => true, 'follow_location' => 0]]);
        $out = @file_get_contents($url, false, $ctx);
        $status = isset($http_response_header[0]) && preg_match('/\s(\d{3})\s/', $http_response_header[0], $m) ? (int) $m[1] : 0;
        $err = $out === false ? 'no answer' : null;
    }
    return [$status, $status >= 200 && $status < 300 ? null : ($err ?? 'HTTP ' . $status)];
}

/** after the answer: the queued rings, in one request to Supabase. Never throws. */
function pr_flush(?GwDb $db, ?array $config): void
{
    $accounts = array_keys($GLOBALS['pr_queue']);
    $GLOBALS['pr_queue'] = [];
    if (!$accounts || !$db || !$config) return;
    try {
        $s = pr_settings($config);
        if ($s === null) return;
        // the number each account is at now (after the commit): a copy that has it already only reads what is open
        $marks = implode(',', array_fill(0, count($accounts), '?'));
        $messages = [];
        foreach ($db->all("SELECT account_id, last_event FROM pf_accounts WHERE status = 'active' AND account_id IN ($marks)", $accounts) as $r) {
            $messages[] = ['topic' => pr_topic($r['account_id']), 'event' => 'ring', 'payload' => ['s' => (int) $r['last_event']], 'private' => true];
        }
        if (!$messages) return;
        [, $error] = pr_send($s, $messages);
        if ($error !== null) error_log('appbuilder-gateway: doorbell: ' . count($messages) . ' rings not sent: ' . $error);
    } catch (Throwable $e) {
        error_log('appbuilder-gateway: doorbell: ' . $e->getMessage());
    }
}

/** the answer is complete for the client; what follows (the rings) does not keep it waiting where the host allows */
function pr_finish_answer(): void
{
    if (empty($GLOBALS['pr_queue'])) return;
    if (function_exists('fastcgi_finish_request')) { fastcgi_finish_request(); return; }
    if (function_exists('litespeed_finish_request')) { litespeed_finish_request(); return; }
    @flush();
}
