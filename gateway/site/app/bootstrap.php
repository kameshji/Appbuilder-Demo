<?php
/**
 * Appbuilder Personal cloud gateway, part G1 (docs/plan/personal-gateway-spec.md, section 4): who is calling.
 *
 *   GET    /v1/health            no signature: is the gateway set up (no details)
 *   POST   /v1/register          the computer's first call: { answer, publicKey, name }, signed with that key
 *   POST   /v1/licence           the computer hands in a newer licence answer: { answer }
 *   GET    /v1/account           the calling device, its licence, the amounts; for the computer also its devices
 *   DELETE /v1/account           the computer: delete everything this gateway holds for the licence
 *   POST   /v1/devices           the computer adds a phone: { publicKey, name }
 *   DELETE /v1/devices/{id}      the computer removes a phone
 *   the mailbox (part G2): app/mail.php
 *   the platform (accounts, the read ticket, events and the pending flag): app/platform.php (/v1/pf/...)
 *   the licence service (D90): app/licensing.php (/v1/licence/check, /v1/admin); sign-up pages: app/signup.php (/signup)
 *
 * Every call except health carries four headers: X-Ab-Device, X-Ab-Time (seconds), X-Ab-Nonce, X-Ab-Signature. The
 * signature is Ed25519, by the device's own key, over the lines
 *   appbuilder-gateway-v1 / the gateway's address / METHOD / path with query / time / nonce / SHA-256 of the body.
 * A request is accepted within 5 minutes of its time and its nonce only once. No password and no token travels.
 *
 * A licence answer is accepted only when the licence service signed it, it is at most 15 minutes old, and its nonce
 * was derived from the device key that hands it in (gw_binding_nonce): an answer somebody else got hold of is useless.
 *
 * Plain PHP: PDO (MariaDB / MySQL; SQLite for tests) and sodium. No framework, no dependency.
 */
declare(strict_types=1);
if (!defined('GW')) { http_response_code(404); exit; }

require __DIR__ . '/db.php';
require __DIR__ . '/licence.php';
require __DIR__ . '/mail.php';
require __DIR__ . '/licensing.php';
require __DIR__ . '/signup.php';
require __DIR__ . '/places.php';
require __DIR__ . '/webinar.php';
require __DIR__ . '/newsletter.php';
require __DIR__ . '/contact.php';
require __DIR__ . '/kelviq.php';
require __DIR__ . '/razorpay.php';
require __DIR__ . '/platform.php';
require __DIR__ . '/realtime.php';
require __DIR__ . '/people.php';
require __DIR__ . '/conversation.php';
require __DIR__ . '/circle.php';
require __DIR__ . '/share.php';
require __DIR__ . '/posts.php';
require __DIR__ . '/forum.php';
require __DIR__ . '/moderation.php';
require __DIR__ . '/whatsapp.php';

const GW_TIME_WINDOW_MS = 300000;
const GW_ANSWER_MAX_AGE_MS = 900000;
const GW_BODY_LIMIT = 1048576;

final class GwError extends Exception
{
    public int $status;
    public string $errorCode;
    public function __construct(int $status, string $code, string $message)
    {
        parent::__construct($message);
        $this->status = $status;
        $this->errorCode = $code;
    }
}

function gw_now(): int
{
    return (int) floor(microtime(true) * 1000);
}

function gw_b64u(string $bytes): string
{
    return rtrim(strtr(base64_encode($bytes), '+/', '-_'), '=');
}

/** strict base64url (no padding); null when it is anything else */
function gw_b64u_decode($text, int $maxLength = 4096): ?string
{
    if (!is_string($text) || $text === '' || strlen($text) > $maxLength || !preg_match('/^[A-Za-z0-9_-]+$/', $text)) return null;
    $raw = base64_decode(strtr($text, '-_', '+/'), true);
    return $raw === false || gw_b64u($raw) !== $text ? null : $raw;
}

function gw_config(string $path): array
{
    if (!is_file($path)) throw new GwError(503, 'not_configured', 'The gateway is not set up.');
    // the settings are read fresh on every request: a host's PHP cache may otherwise keep an old copy for a while
    // after an upload, and a key that was taken out of the settings would still be trusted (seen on the host)
    if (function_exists('opcache_invalidate')) @opcache_invalidate($path, true);
    clearstatcache(true, $path);
    $c = require $path;
    if (!is_array($c) || !is_string($c['audience'] ?? null) || !is_string($c['db_dsn'] ?? null) || !is_array($c['licence_public_keys'] ?? null) || !is_array($c['plans'] ?? null)) {
        throw new GwError(503, 'not_configured', 'The gateway is not set up.');
    }
    return $c + ['db_user' => null, 'db_password' => null, 'max_phones' => 5, 'rate_device' => 240, 'rate_address' => 60,
        // the mailbox: one sealed piece (as text), everything held for one licence, how long unconfirmed mail is kept
        'mail_message_bytes' => 400000, 'mail_total_bytes' => 50 * 1024 * 1024, 'mail_keep_ms' => 30 * 86400000,
        // the platform (platform.php): plans that may have an account, the ticket for repeated reads, how long events are kept
        'platform_plans' => ['personal-free', 'personal-hero', 'personal-superhero'], 'ticket_secret' => '', 'ticket_ttl_ms' => 600000, 'rate_ticket' => 90, 'pf_event_keep_ms' => 90 * 86400000,
        // people (people.php), per account: searches and profile views a minute, new requests a day, requests waiting for an answer
        'rate_search' => 30, 'rate_profile' => 120, 'connect_per_day' => 20, 'connect_pending_max' => 50,
        // conversations (conversation.php): messages a minute per account
        'rate_message' => 60,
        // how long after sending its writer may still change a message
        'message_edit_ms' => 15 * 60000,
        // Circles (circle.php), per plan: [circles a person may be in, circles a person may own, members of an owned circle];
        // channels in a circle; changes to circles a minute per account
        'circle_limits' => ['personal-free' => [3, 0, 0], 'personal-hero' => [20, 3, 25], 'personal-superhero' => [1000000, 20, 100]],
        'circle_channels_max' => 20, 'rate_circle' => 30,
        // invitation codes of a Circle: open codes per Circle, tries of a code a minute per account, a Circle up to this size tells every member who joined or left
        'circle_codes_max' => 10, 'rate_circle_code' => 10, 'circle_tell_all_max' => 50,
        // working together (share.php): plans that share assets into a Circle, all the sealed packages one account may hold,
        // packages a minute, public listings per plan, different reporters that hide a listing
        'share_plans' => ['personal-hero', 'personal-superhero'], 'package_total_bytes' => 20 * 1024 * 1024, 'rate_package' => 30,
        'listing_limits' => ['personal-free' => 1, 'personal-hero' => 10, 'personal-superhero' => 1000000], 'reports_hide' => 5,
        // posts (posts.php) and reports (moderation.php). An account younger than new_account_ms uses the *_new numbers.
        'new_account_ms' => 7 * 86400000, 'posts_per_day' => 20, 'posts_per_day_new' => 3, 'comments_per_day' => 200, 'comments_per_day_new' => 20, 'connect_per_day_new' => 5,
        // the topics (forum.php) use the same numbers for posts and comments a day; votes a minute
        'rate_vote' => 60,
        'rate_feed' => 120, 'rate_upload' => 10, 'rate_image' => 240, 'uploads_max' => 200, 'reports_per_day' => 20];
}

/** a name as people typed it: no control characters, at most 80 characters */
function gw_name($v, string $fallback): string
{
    if (!is_string($v)) return $fallback;
    $s = trim(preg_replace('/[\x00-\x1F\x7F\s]+/u', ' ', $v) ?? '');
    if ($s === '' || !mb_check_encoding($s, 'UTF-8')) return $fallback;
    return mb_substr($s, 0, 80, 'UTF-8');
}

function gw_device_id(string $publicKeyB64u): string
{
    return 'dev_' . substr(hash('sha256', $publicKeyB64u), 0, 24);
}

/** a device key as it travels: 32 bytes, base64url; null otherwise */
function gw_public_key($v): ?string
{
    $raw = gw_b64u_decode($v, 43);
    return $raw !== null && strlen($raw) === SODIUM_CRYPTO_SIGN_PUBLICKEYBYTES ? $v : null;
}

/**
 * Counts one request in a bucket and says whether the bucket is over its limit this minute. Two requests at the same
 * instant may be counted as one: the limit is a brake, not an account.
 */
function gw_over_limit(GwDb $db, string $bucket, int $limit, int $now, bool $count = true, int $windowMs = 60000): bool
{
    // the start of the window in milliseconds (a minute unless the caller names another length)
    $window = intdiv($now, $windowMs) * $windowMs;
    $row = $db->one('SELECT window_start, hits FROM gw_rate WHERE bucket = ?', [$bucket]);
    $hits = $row && (int) $row['window_start'] === $window ? (int) $row['hits'] : 0;
    if ($count) {
        if (!$row) {
            try {
                $db->run('INSERT INTO gw_rate (bucket, window_start, hits) VALUES (?, ?, 1)', [$bucket, $window]);
            } catch (PDOException $e) {
                if (!$db->isDuplicate($e)) throw $e;
            }
        } else {
            $db->run('UPDATE gw_rate SET window_start = ?, hits = ? WHERE bucket = ?', [$window, $hits + 1, $bucket]);
        }
    }
    return $hits >= $limit;
}

function gw_cleanup(GwDb $db, array $config, int $now): array
{
    // devices of licences that ended long ago: with everything held for them
    foreach ($db->all('SELECT device_id FROM gw_devices WHERE licence_id IN (SELECT licence_id FROM gw_licences WHERE valid_until < ?)', [$now - 30 * 86400000]) as $d) gw_forget_device($db, $d['device_id']);
    return [
        'mail' => gw_mail_expire($db, $config, $now),
        'nonces' => $db->run('DELETE FROM gw_nonces WHERE seen_at < ?', [$now - 3 * GW_TIME_WINDOW_MS])->rowCount(),
        'rate' => $db->run('DELETE FROM gw_rate WHERE window_start < ?', [$now - 2 * 86400000])->rowCount(),
        'log' => $db->run('DELETE FROM gw_log WHERE at < ?', [$now - 30 * 86400000])->rowCount(),
        'platform' => pf_cleanup($db, $config, $now),
        // a licence whose last answer ran out 30 days ago is gone with its devices (plan, O-H5)
        'devices' => $db->run('DELETE FROM gw_devices WHERE licence_id IN (SELECT licence_id FROM gw_licences WHERE valid_until < ?)', [$now - 30 * 86400000])->rowCount(),
        'licences' => $db->run('DELETE FROM gw_licences WHERE valid_until < ?', [$now - 30 * 86400000])->rowCount(),
        'checks' => gl_cleanup($db, $now),
        'whatsapp' => gwa_cleanup($db, $config, $now),
    ];
}

/** the request as received */
function gw_request(): array
{
    $uri = (string) ($_SERVER['REQUEST_URI'] ?? '/');
    // Meta's webhook deliveries may be up to 3 MB (whatsapp.php)
    $limit = parse_url($uri, PHP_URL_PATH) === '/v1/wa/webhook' ? 3 * GW_BODY_LIMIT : GW_BODY_LIMIT;
    $length = (int) ($_SERVER['CONTENT_LENGTH'] ?? 0);
    if ($length > $limit) throw new GwError(413, 'too_large', 'The request is too large.');
    $body = (string) file_get_contents('php://input', false, null, 0, $limit + 1);
    if (strlen($body) > $limit) throw new GwError(413, 'too_large', 'The request is too large.');
    return [
        'method' => strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET')),
        'uri' => $uri,
        'path' => (string) parse_url($uri, PHP_URL_PATH),
        'body' => $body,
        'address' => (string) ($_SERVER['REMOTE_ADDR'] ?? ''),
        'device' => (string) ($_SERVER['HTTP_X_AB_DEVICE'] ?? ''),
        'time' => (string) ($_SERVER['HTTP_X_AB_TIME'] ?? ''),
        'nonce' => (string) ($_SERVER['HTTP_X_AB_NONCE'] ?? ''),
        'signature' => (string) ($_SERVER['HTTP_X_AB_SIGNATURE'] ?? ''),
        'ticket' => (string) ($_SERVER['HTTP_X_AB_TICKET'] ?? ''),
    ];
}

function gw_json_body(array $req): array
{
    $v = json_decode($req['body'], true, 16);
    if (!is_array($v)) throw new GwError(400, 'bad_request', 'The request body must be JSON.');
    return $v;
}

function gw_signed_text(array $config, array $req): string
{
    return implode("\n", ['appbuilder-gateway-v1', $config['audience'], $req['method'], $req['uri'], $req['time'], $req['nonce'], hash('sha256', $req['body'])]);
}

/**
 * Who signed this request. $keyOfNewDevice: at registration the key comes with the request (the device is not known
 * yet); it must be the key the device id was made from. Returns the device row (for a new device: only id and key).
 */
function gw_authenticate(GwDb $db, array $config, array $req, int $now, ?string $keyOfNewDevice = null): array
{
    if (!preg_match('/^dev_[0-9a-f]{24}$/', $req['device']) || !preg_match('/^[0-9]{9,11}$/', $req['time']) || !preg_match('/^[A-Za-z0-9_-]{16,64}$/', $req['nonce'])) {
        throw new GwError(401, 'unsigned', 'This request is not signed.');
    }
    $signature = gw_b64u_decode($req['signature'], 86);
    if ($signature === null || strlen($signature) !== SODIUM_CRYPTO_SIGN_BYTES) throw new GwError(401, 'unsigned', 'This request is not signed.');
    if (abs($now - ((int) $req['time']) * 1000) > GW_TIME_WINDOW_MS) throw new GwError(401, 'clock', 'The time of this request is too far from the gateway\'s time. Check the device\'s clock.');

    if ($keyOfNewDevice !== null) {
        if (gw_device_id($keyOfNewDevice) !== $req['device']) throw new GwError(401, 'bad_signature', 'The signature of this request is not valid.');
        $device = ['device_id' => $req['device'], 'public_key' => $keyOfNewDevice, 'licence_id' => null, 'kind' => null, 'name' => null];
    } else {
        $device = $db->one('SELECT device_id, licence_id, kind, name, public_key FROM gw_devices WHERE device_id = ?', [$req['device']]);
        // an unknown device gets the same answer as a wrong signature: the gateway does not say which devices exist
        if (!$device) throw new GwError(401, 'bad_signature', 'The signature of this request is not valid.');
    }
    $key = gw_b64u_decode($device['public_key'], 43);
    if ($key === null || !sodium_crypto_sign_verify_detached($signature, gw_signed_text($config, $req), $key)) {
        throw new GwError(401, 'bad_signature', 'The signature of this request is not valid.');
    }
    if (gw_over_limit($db, 'd:' . $device['device_id'], (int) $config['rate_device'], $now)) throw new GwError(429, 'rate_limited', 'Too many requests. Try again in a minute.');
    try {
        $db->run('INSERT INTO gw_nonces (device_id, nonce, seen_at) VALUES (?, ?, ?)', [$device['device_id'], $req['nonce'], $now]);
    } catch (PDOException $e) {
        if ($db->isDuplicate($e)) throw new GwError(401, 'replayed', 'This request was already received.');
        throw $e;
    }
    return $device;
}

function gw_limits(array $config, ?string $plan): array
{
    $p = is_string($plan) && isset($config['plans'][$plan]) && is_array($config['plans'][$plan]) ? $config['plans'][$plan] : [];
    return ['cloudFlows' => (int) ($p['cloudFlows'] ?? 0), 'phones' => (int) $config['max_phones']];
}

function gw_licence_view(array $l): array
{
    return ['licenceId' => $l['licence_id'], 'plan' => $l['plan'], 'status' => $l['status'], 'validUntil' => gmdate('Y-m-d\TH:i:s\Z', intdiv((int) $l['valid_until'], 1000))];
}

/**
 * The licence of a known device, usable now; the two calls that repair or end it pass $evenIfEnded. $platform: a plan
 * that may only have an account (the Free edition) is enough; the cloud features ask for a cloud plan themselves.
 */
function gw_licence_of(GwDb $db, array $config, array $device, int $now, bool $evenIfEnded = false, bool $platform = false): array
{
    $l = $db->one('SELECT licence_id, plan, status, install_id, issued_at, valid_until FROM gw_licences WHERE licence_id = ?', [$device['licence_id']]);
    if (!$l) throw new GwError(401, 'bad_signature', 'The signature of this request is not valid.');
    if (!$evenIfEnded) {
        if ($l['status'] !== 'active' || !(isset($config['plans'][$l['plan']]) || ($platform && pf_plan_allowed($config, $l['plan'])))) throw new GwError(403, 'licence_not_active', 'This licence cannot use the cloud features now.');
        if ((int) $l['valid_until'] <= $now) throw new GwError(403, 'licence_check_needed', 'The licence must be checked again: open Appbuilder on the computer while it is online.');
    }
    return $l;
}

function gw_computer_only(array $device): void
{
    if ($device['kind'] !== 'computer') throw new GwError(403, 'computer_only', 'Only the computer can do this.');
}

function gw_route(GwDb $db, array $config, array $req, int $now, array &$seen): array
{
    $m = $req['method'];
    $path = $req['path'];

    if ($path === '/v1/health' && $m === 'GET') {
        $out = ['ok' => true, 'app' => 'appbuilder-gateway', 'v' => 1, 'time' => gmdate('Y-m-d\TH:i:s\Z', intdiv($now, 1000)), 'licences' => gl_key($config) !== null];
        // for the host check: does an "Authorization: Bearer" header reach PHP on this host (licence checks need it)
        if (gl_bearer() !== null) $out['bearerArrives'] = true;
        return [200, $out];
    }

    $licensing = gl_route($db, $config, $req, $now, $seen) ?? gs_route($db, $config, $req, $now, $seen) ?? gp_route($db, $config, $req, $now) ?? gwb_route($db, $config, $req, $now) ?? gwn_route($db, $config, $req, $now) ?? gc_route($db, $config, $req, $now) ?? gk_route($db, $config, $req, $now) ?? gr_route($db, $config, $req, $now) ?? gwa_route($db, $config, $req, $now);
    if ($licensing !== null) return $licensing;

    // reads with a ticket (platform.php): no signature, no nonce
    $read = pf_ticket_route($db, $config, $req, $now, $seen) ?? pc_ticket_route($db, $config, $req, $now, $seen);
    if ($read !== null) return $read;

    if ($path === '/v1/register' && $m === 'POST') {
        $body = gw_json_body($req);
        $key = gw_public_key($body['publicKey'] ?? null);
        if ($key === null) throw new GwError(400, 'bad_request', 'A device key is missing.');
        $device = gw_authenticate($db, $config, $req, $now, $key);
        $seen['device'] = $device['device_id'];
        // also a plan that may only have an account (the Free edition): it registers, and gets no cloud feature
        $p = gw_check_answer($config, $body['answer'] ?? null, $key, $now, false, true);
        $seen['licence'] = $p['licenceId'];
        $name = gw_name($body['name'] ?? null, 'Computer');
        $db->transaction(function () use ($db, $p, $key, $device, $name, $now) {
            $other = $db->one('SELECT licence_id FROM gw_devices WHERE device_id = ?', [$device['device_id']]);
            if ($other && $other['licence_id'] !== $p['licenceId']) throw new GwError(409, 'device_in_use', 'This device key belongs to another licence.');
            $l = $db->one('SELECT install_id, issued_at FROM gw_licences WHERE licence_id = ?', [$p['licenceId']]);
            if ($l && $l['install_id'] !== $p['installId']) {
                // another install of this licence: the licence service decides which one is the active one, and it
                // said "active" to this one later than to the one known here. The old install's devices go.
                if ($p['issuedAtMs'] <= (int) $l['issued_at']) throw new GwError(409, 'install_replaced', 'This licence is used by a newer install.');
                foreach ($db->all('SELECT device_id FROM gw_devices WHERE licence_id = ?', [$p['licenceId']]) as $d) gw_forget_device($db, $d['device_id']);
                $db->run('DELETE FROM gw_devices WHERE licence_id = ?', [$p['licenceId']]);
            } elseif ($l) {
                // the same install with a new key (set up again): the old computer key goes, its phones stay
                foreach ($db->all('SELECT device_id FROM gw_devices WHERE licence_id = ? AND kind = ? AND device_id <> ?', [$p['licenceId'], 'computer', $device['device_id']]) as $d) gw_forget_device($db, $d['device_id']);
                $db->run('DELETE FROM gw_devices WHERE licence_id = ? AND kind = ? AND device_id <> ?', [$p['licenceId'], 'computer', $device['device_id']]);
            }
            if ($l) {
                $db->run('UPDATE gw_licences SET plan = ?, status = ?, install_id = ?, issued_at = ?, valid_until = ?, last_seen = ? WHERE licence_id = ?',
                    [$p['plan'], $p['status'], $p['installId'], max($p['issuedAtMs'], (int) $l['issued_at']), $p['validUntilMs'], $now, $p['licenceId']]);
            } else {
                $db->run('INSERT INTO gw_licences (licence_id, plan, status, install_id, issued_at, valid_until, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                    [$p['licenceId'], $p['plan'], $p['status'], $p['installId'], $p['issuedAtMs'], $p['validUntilMs'], $now, $now]);
            }
            if ($db->one('SELECT device_id FROM gw_devices WHERE device_id = ?', [$device['device_id']])) {
                $db->run('UPDATE gw_devices SET name = ?, last_seen = ? WHERE device_id = ?', [$name, $now, $device['device_id']]);
            } else {
                $db->run('INSERT INTO gw_devices (device_id, licence_id, kind, name, public_key, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?)',
                    [$device['device_id'], $p['licenceId'], 'computer', $name, $key, $now, $now]);
            }
        });
        $l = $db->one('SELECT licence_id, plan, status, valid_until FROM gw_licences WHERE licence_id = ?', [$p['licenceId']]);
        return [200, ['deviceId' => $device['device_id'], 'licence' => gw_licence_view($l), 'limits' => gw_limits($config, $l['plan'])]];
    }

    // everything below: a known device
    $device = gw_authenticate($db, $config, $req, $now);
    $seen['device'] = $device['device_id'];
    $seen['licence'] = $device['licence_id'];

    if ($path === '/v1/licence' && $m === 'POST') {
        gw_computer_only($device);
        $l = gw_licence_of($db, $config, $device, $now, true);
        $p = gw_check_answer($config, gw_json_body($req)['answer'] ?? null, $device['public_key'], $now, true);
        if ($p['licenceId'] !== $l['licence_id'] || $p['installId'] !== $l['install_id']) throw new GwError(403, 'other_licence', 'This answer is for another licence or install.');
        if ($p['issuedAtMs'] <= (int) $l['issued_at']) throw new GwError(409, 'stale_answer', 'A newer licence answer is already known.');
        // also an answer that is not "active" is taken: that is how an ended licence ends here
        $db->run('UPDATE gw_licences SET plan = ?, status = ?, issued_at = ?, valid_until = ?, last_seen = ? WHERE licence_id = ?',
            [$p['plan'] ?? $l['plan'], $p['status'], $p['issuedAtMs'], $p['validUntilMs'], $now, $l['licence_id']]);
        $l = $db->one('SELECT licence_id, plan, status, valid_until FROM gw_licences WHERE licence_id = ?', [$l['licence_id']]);
        return [200, ['licence' => gw_licence_view($l), 'limits' => gw_limits($config, $l['plan'])]];
    }

    if ($path === '/v1/account' && $m === 'DELETE') {
        gw_computer_only($device);
        $db->transaction(function () use ($db, $device) {
            foreach ($db->all('SELECT device_id FROM gw_devices WHERE licence_id = ?', [$device['licence_id']]) as $d) gw_forget_device($db, $d['device_id']);
            $db->run('DELETE FROM gw_devices WHERE licence_id = ?', [$device['licence_id']]);
            $db->run('DELETE FROM gw_licences WHERE licence_id = ?', [$device['licence_id']]);
            $db->run('DELETE FROM gw_log WHERE licence_id = ?', [$device['licence_id']]);
        });
        $seen['licence'] = null; // the log keeps nothing of a deleted account
        $seen['device'] = null;
        return [200, ['deleted' => true]];
    }

    $l = gw_licence_of($db, $config, $device, $now, false, true);
    $db->run('UPDATE gw_devices SET last_seen = ? WHERE device_id = ?', [$now, $device['device_id']]);

    if ($path === '/v1/account' && $m === 'GET') {
        $out = ['device' => ['id' => $device['device_id'], 'kind' => $device['kind'], 'name' => $device['name']], 'licence' => gw_licence_view($l), 'limits' => gw_limits($config, $l['plan'])];
        if ($device['kind'] === 'computer') {
            $out['devices'] = array_map(
                fn (array $d) => ['id' => $d['device_id'], 'kind' => $d['kind'], 'name' => $d['name'], 'lastSeen' => gmdate('Y-m-d\TH:i:s\Z', intdiv((int) $d['last_seen'], 1000))],
                $db->all('SELECT device_id, kind, name, last_seen FROM gw_devices WHERE licence_id = ? ORDER BY created_at, device_id', [$l['licence_id']])
            );
        }
        return [200, $out];
    }

    if ($path === '/v1/devices' && $m === 'POST') {
        gw_computer_only($device);
        $body = gw_json_body($req);
        $key = gw_public_key($body['publicKey'] ?? null);
        if ($key === null) throw new GwError(400, 'bad_request', 'A device key is missing.');
        $id = gw_device_id($key);
        $name = gw_name($body['name'] ?? null, 'Phone');
        $created = $db->transaction(function () use ($db, $config, $l, $id, $key, $name, $now) {
            $known = $db->one('SELECT licence_id, kind FROM gw_devices WHERE device_id = ?', [$id]);
            if ($known) {
                if ($known['licence_id'] !== $l['licence_id'] || $known['kind'] !== 'phone') throw new GwError(409, 'device_in_use', 'This device key is already in use.');
                $db->run('UPDATE gw_devices SET name = ? WHERE device_id = ?', [$name, $id]);
                return false;
            }
            $count = (int) $db->one('SELECT COUNT(*) AS n FROM gw_devices WHERE licence_id = ? AND kind = ?', [$l['licence_id'], 'phone'])['n'];
            if ($count >= (int) $config['max_phones']) throw new GwError(409, 'too_many_phones', 'No more phones can be added. Remove one first.');
            $db->run('INSERT INTO gw_devices (device_id, licence_id, kind, name, public_key, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?)', [$id, $l['licence_id'], 'phone', $name, $key, $now, 0]);
            return true;
        });
        return [$created ? 201 : 200, ['deviceId' => $id, 'name' => $name]];
    }

    if ($m === 'DELETE' && preg_match('#^/v1/devices/(dev_[0-9a-f]{24})$#', $path, $mm)) {
        gw_computer_only($device);
        $gone = $db->run('DELETE FROM gw_devices WHERE device_id = ? AND licence_id = ? AND kind = ?', [$mm[1], $l['licence_id'], 'phone'])->rowCount();
        if (!$gone) throw new GwError(404, 'not_found', 'There is no such phone.');
        gw_forget_device($db, $mm[1]);
        return [200, ['removed' => $mm[1]]];
    }

    $platform = pf_signed_route($db, $config, $req, $now, $device, $l);
    if ($platform !== null) return $platform;

    // from here on: the cloud features, for the plans that have them
    if (!isset($config['plans'][$l['plan']])) throw new GwError(403, 'edition_required', 'The cloud features need the Hero or Super Hero edition.');
    $mail = gw_mail_route($db, $config, $req, $now, $device, $l);
    if ($mail !== null) return $mail;
    $wa = gwa_signed_route($db, $config, $req, $now, $device, $l);
    if ($wa !== null) return $wa;

    throw new GwError(404, 'not_found', 'There is no such call.');
}

function gw_serve(string $configPath): void
{
    $now = gw_now();
    // quiet: a read with a ticket that was answered leaves no log row (it is asked every second)
    $seen = ['device' => null, 'licence' => null, 'quiet' => false];
    $db = null;
    $req = ['method' => '', 'path' => '', 'body' => '', 'address' => ''];
    try {
        if (!function_exists('sodium_crypto_sign_verify_detached') || !extension_loaded('pdo')) throw new GwError(503, 'not_configured', 'The gateway is not set up.');
        $config = gw_config($configPath);
        $req = gw_request();
        try {
            $db = new GwDb($config);
        } catch (PDOException $e) {
            // the driver's number (1045 wrong login, 1044 no right to the database, 2002 no server there) helps the
            // person setting the gateway up and tells nobody else anything they could use
            error_log('appbuilder-gateway: database: ' . $e->getMessage());
            $n = is_array($e->errorInfo ?? null) && isset($e->errorInfo[1]) ? (int) $e->errorInfo[1] : (int) $e->getCode();
            throw new GwError(503, 'database_unavailable', 'The gateway cannot reach its database (' . $n . ').');
        }
        // an address that keeps sending requests which are refused before a device is known is slowed down
        if ($req['path'] !== '/v1/health' && gw_over_limit($db, 'a:' . $req['address'], (int) $config['rate_address'], $now, false)) {
            throw new GwError(429, 'rate_limited', 'Too many requests. Try again in a minute.');
        }
        [$status, $out] = gw_route($db, $config, $req, $now, $seen);
        $code = '';
    } catch (GwError $e) {
        $status = $e->status;
        $code = $e->errorCode;
        $out = ['error' => ['code' => $code, 'message' => $e->getMessage()]];
    } catch (Throwable $e) {
        error_log('appbuilder-gateway: ' . get_class($e) . ': ' . $e->getMessage());
        $status = 500;
        $code = 'internal';
        $out = ['error' => ['code' => 'internal', 'message' => 'The gateway could not handle this request.']];
    }
    $raw = $out instanceof GwRaw ? $out : null;
    $text = $raw ? $raw->body : json_encode($out, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    if ($db && $req['path'] !== '/v1/health' && !($seen['quiet'] && $status < 400)) {
        try {
            if ($status >= 400 && $seen['licence'] === null) gw_over_limit($db, 'a:' . $req['address'], PHP_INT_MAX, $now);
            $db->run('INSERT INTO gw_log (id, at, licence_id, device_id, method, path, status, bytes_in, bytes_out, code) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [bin2hex(random_bytes(12)), $now, $seen['licence'], $seen['device'], substr($req['method'], 0, 8), substr($req['path'], 0, 120), $status, strlen($req['body']), strlen($text), $code]);
            if (random_int(1, 200) === 1) gw_cleanup($db, $config, $now); // hosts where cron does not run
        } catch (Throwable $e) {
            error_log('appbuilder-gateway: log: ' . $e->getMessage());
        }
    }
    http_response_code($status);
    header('Content-Type: ' . ($raw ? $raw->type : 'application/json; charset=utf-8'));
    foreach ($raw ? $raw->headers : [] as $h) header($h);
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    echo $text;
    // the doorbell (realtime.php): after the answer, only for work that was committed
    if (!empty($GLOBALS['pr_queue'])) {
        pr_finish_answer();
        pr_flush($db, $config ?? null);
    }
}
