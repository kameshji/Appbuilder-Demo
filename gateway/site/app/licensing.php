<?php
/**
 * The licence service of Appbuilder Personal, on the same host as the gateway (decision D90). It answers exactly as
 * the Node licence service does (server/licence-service/service.ts, server/core/licence/answer.ts), so the product's
 * licence client needs no change:
 *
 *   POST /v1/licence/check   Authorization: Bearer <install key>; body { v:1, licenceId, installId, version, nonce, seats }
 *                            -> 200 { alg:'ed25519', keyId, payload: base64 of the JSON, signature: base64 }
 *                            An unknown key, a revoked key and a key of another licence get the SAME signed "refused"
 *                            answer, so the service tells nobody which keys or licences exist.
 *   POST /v1/admin           the owner's commands (scripts/licence/admin.mjs), signed like a device request with a key
 *                            listed in 'admin_public_keys'. See gl_admin().
 *
 * The signing key: 'licence_signing_seed' in config.php (32 bytes, base64), made on the owner's computer by
 * scripts/licence/keygen.mjs. Its public half goes into every build (server/core/licence/licence-keys.json), and the
 * gateway trusts it for cloud calls without a separate setting.
 *
 * Times are milliseconds (BIGINT), as everywhere in the gateway. Nothing from an install is stored but its licence id,
 * install id, version and the outcome; no address, no person (the sign-up's e-mail address lives in signup.php).
 */
declare(strict_types=1);
if (!defined('GW')) { http_response_code(404); exit; }

const GL_DAY_MS = 86400000;
/** the answer is valid this long after it was issued (server/core/licence/answer.ts PERSONAL_GRACE_MS / GRACE_MS) */
const GL_GRACE_PERSONAL_MS = 7 * GL_DAY_MS;
const GL_GRACE_MS = 72 * 3600000;
/** two installs seen within a day alternate; after 7 days of that the older one gets "duplicate" */
const GL_DUPLICATE_WINDOW_MS = GL_DAY_MS;
const GL_DUPLICATE_GRACE_MS = 7 * GL_DAY_MS;
const GL_SPKI_HEAD = '302a300506032b6570032100';
const GL_PLANS = ['personal-free', 'personal-hero', 'personal-superhero'];
const GL_STAMP_PRODUCT = 'appbuilder-personal';

final class GlKey
{
    public string $secret;
    public string $public;
    public string $keyId;
    public function __construct(string $seed)
    {
        $pair = sodium_crypto_sign_seed_keypair($seed);
        $this->secret = sodium_crypto_sign_secretkey($pair);
        $this->public = sodium_crypto_sign_publickey($pair);
        $this->keyId = substr(hash('sha256', hex2bin(GL_SPKI_HEAD) . $this->public), 0, 16);
    }
}

/** the licence signing key of this host, or null when none is set */
function gl_key(array $config): ?GlKey
{
    $seed = is_string($config['licence_signing_seed'] ?? null) ? base64_decode($config['licence_signing_seed'], true) : false;
    return $seed !== false && strlen($seed) === SODIUM_CRYPTO_SIGN_SEEDBYTES ? new GlKey($seed) : null;
}

/** the public key as the product writes it (SPKI PEM) */
function gl_public_pem(GlKey $k): string
{
    return "-----BEGIN PUBLIC KEY-----\n" . base64_encode(hex2bin(GL_SPKI_HEAD) . $k->public) . "\n-----END PUBLIC KEY-----\n";
}

/** an ISO time exactly as JavaScript's toISOString() writes it */
function gl_iso(int $ms): string
{
    return gmdate('Y-m-d\TH:i:s', intdiv($ms, 1000)) . sprintf('.%03dZ', $ms % 1000);
}

/** { alg, keyId, payload, signature }: Ed25519 over the UTF-8 bytes of the JSON (answer.ts signAnswer, stamp.ts) */
function gl_sign(array $payload, GlKey $k): array
{
    $bytes = json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    return ['alg' => 'ed25519', 'keyId' => $k->keyId, 'payload' => base64_encode($bytes), 'signature' => base64_encode(sodium_crypto_sign_detached($bytes, $k->secret))];
}

function gl_random_id(string $prefix, int $bytes): string
{
    return $prefix . bin2hex(random_bytes($bytes));
}

/** a new install key: shown once (inside the licence file), stored only as its SHA-256 */
function gl_new_install_key(): string
{
    return 'abl_' . gw_b64u(random_bytes(32));
}

function gl_hash_key(string $key): string
{
    return hash('sha256', $key);
}

/* ------------------------------------------------------------------ licences */

/** a new licence. Personal licences are lifetime, for one person (seats 1/0/0); Hero: updates for 2 years */
function gl_create_licence(GwDb $db, string $plan, int $now, ?string $note = null): array
{
    if (!in_array($plan, GL_PLANS, true)) throw new GwError(400, 'bad_request', 'The plan must be one of ' . implode(', ', GL_PLANS) . '.');
    $id = gl_random_id('lic_', 6);
    $maintenance = $plan === 'personal-hero' ? $now + 2 * 365 * GL_DAY_MS : null;
    $db->run('INSERT INTO lic_licences (licence_id, plan, state, state_since, state_notice_days, state_message, maintenance_until, duplicate_since, note, created_at) VALUES (?, ?, ?, ?, 0, NULL, ?, NULL, ?, ?)',
        [$id, $plan, 'active', $now, $maintenance, $note === null ? null : mb_substr($note, 0, 200, 'UTF-8'), $now]);
    return gl_licence($db, $id);
}

function gl_licence(GwDb $db, string $id): ?array
{
    return $db->one('SELECT * FROM lic_licences WHERE licence_id = ?', [$id]);
}

/** a new install key for this licence, and the signed licence file that carries it (server/core/personal/stamp.ts) */
function gl_issue_stamp(GwDb $db, GlKey $k, array $licence, int $now): array
{
    $edition = substr($licence['plan'], strlen('personal-'));
    $key = gl_new_install_key();
    $keyId = gl_random_id('key_', 5);
    $db->run('INSERT INTO lic_keys (key_id, licence_id, key_hash, created_at, revoked_at) VALUES (?, ?, ?, ?, NULL)', [$keyId, $licence['licence_id'], gl_hash_key($key), $now]);
    $stamp = gl_sign(['v' => 1, 'product' => GL_STAMP_PRODUCT, 'edition' => $edition, 'licenceId' => $licence['licence_id'], 'installKey' => $key, 'issuedAt' => gl_iso($now)], $k);
    return ['keyId' => $keyId, 'file' => $stamp];
}

/* ------------------------------------------------------------------ the check */

/** strict, as answer.ts parseCheckRequest; null for anything else */
function gl_parse_check(string $body): ?array
{
    $v = json_decode($body, true, 4);
    if (!is_array($v) || ($v['v'] ?? null) !== 1 || !is_array($v['seats'] ?? null)) return null;
    $seats = [];
    foreach (['full', 'operator', 'external'] as $s) {
        $n = $v['seats'][$s] ?? null;
        if (!is_int($n) || $n < 0 || $n > 1000000) return null;
        $seats[$s] = $n;
    }
    $ok = fn ($x, string $re) => is_string($x) && preg_match($re, $x) === 1;
    if (!$ok($v['licenceId'] ?? null, '/^lic_[a-z0-9]{8,32}$/') || !$ok($v['installId'] ?? null, '/^ins_[a-z0-9]{8,40}$/')
        || !$ok($v['nonce'] ?? null, '/^[A-Za-z0-9_-]{16,64}$/') || !$ok($v['version'] ?? null, '/^[0-9A-Za-z.+-]{1,40}$/')) return null;
    return ['licenceId' => $v['licenceId'], 'installId' => $v['installId'], 'version' => $v['version'], 'nonce' => $v['nonce'], 'seats' => $seats];
}

/** service.ts decide() */
function gl_decide(array $l, int $now, bool $duplicateOlder): array
{
    if ($l['state'] === 'suspended' || $l['state'] === 'cancelled') {
        $msg = $l['state_message'] ?: ($l['state'] === 'suspended' ? 'The licence was suspended by the operator.' : 'The licence was cancelled.');
        return [$l['state'], gl_iso((int) $l['state_since'] + (int) $l['state_notice_days'] * GL_DAY_MS), $msg];
    }
    if ($duplicateOlder) return ['duplicate', gl_iso($now), 'Another install uses this licence and this one was set up earlier: it is read-only.'];
    return ['active', null, ''];
}

function gl_payload(array $req, int $now, ?array $l, array $d): array
{
    $t = gl_iso($now);
    $personal = $l !== null && str_starts_with($l['plan'], 'personal-');
    return [
        'v' => 1, 'licenceId' => $req['licenceId'], 'installId' => $req['installId'], 'status' => $d[0],
        'plan' => $l['plan'] ?? null, 'kind' => $l ? 'lifetime' : null,
        'seats' => $l ? ['full' => 1, 'operator' => 0, 'external' => 0] : null,
        'paidUntil' => null,
        'maintenanceUntil' => $l && $l['maintenance_until'] !== null ? gl_iso((int) $l['maintenance_until']) : null,
        'noticeDays' => $l ? ($l['state'] === 'active' ? 14 : (int) $l['state_notice_days']) : 0,
        'readOnlyFrom' => $d[1], 'message' => $d[2], 'issuedAt' => $t,
        'validUntil' => gl_iso($now + ($personal ? GL_GRACE_PERSONAL_MS : GL_GRACE_MS)), 'serverTime' => $t, 'nonce' => $req['nonce'],
    ];
}

/** one check: the payload to sign and its outcome (service.ts check()) */
function gl_check(GwDb $db, ?string $key, array $req, int $now): array
{
    $l = null;
    if ($key !== null && preg_match('/^abl_[A-Za-z0-9_-]{40,64}$/', $key)) {
        $row = $db->one('SELECT licence_id, revoked_at FROM lic_keys WHERE key_hash = ?', [gl_hash_key($key)]);
        if ($row && $row['revoked_at'] === null && hash_equals($row['licence_id'], $req['licenceId'])) $l = gl_licence($db, $row['licence_id']);
    }
    if ($l === null) return [gl_payload($req, $now, null, ['refused', null, 'The licence service did not accept this install key for this licence (unknown, revoked or of another licence).']), 'refused', null];

    $older = $db->transaction(function () use ($db, $l, $req, $now) {
        $l = $db->one('SELECT duplicate_since FROM lic_licences WHERE licence_id = ?' . $db->forUpdate(), [$l['licence_id']]);
        $known = $db->one('SELECT install_id FROM lic_installs WHERE licence_id = ? AND install_id = ?', [$req['licenceId'], $req['installId']]);
        if ($known) {
            $db->run('UPDATE lic_installs SET last_seen = ?, version = ? WHERE licence_id = ? AND install_id = ?', [$now, $req['version'], $req['licenceId'], $req['installId']]);
        } else {
            $db->run('INSERT INTO lic_installs (licence_id, install_id, first_seen, last_seen, version, released) VALUES (?, ?, ?, ?, ?, 0)', [$req['licenceId'], $req['installId'], $now, $now, $req['version']]);
        }
        $recent = $db->all('SELECT install_id FROM lic_installs WHERE licence_id = ? AND released = 0 AND last_seen > ? ORDER BY first_seen DESC, install_id', [$req['licenceId'], $now - GL_DUPLICATE_WINDOW_MS]);
        $since = $l['duplicate_since'] === null ? null : (int) $l['duplicate_since'];
        if (count($recent) >= 2) {
            if ($since === null) {
                $db->run('UPDATE lic_licences SET duplicate_since = ? WHERE licence_id = ?', [$now, $req['licenceId']]);
                $since = $now;
            }
            return $now - $since >= GL_DUPLICATE_GRACE_MS && $recent[0]['install_id'] !== $req['installId'];
        }
        if ($since !== null) $db->run('UPDATE lic_licences SET duplicate_since = NULL WHERE licence_id = ?', [$req['licenceId']]);
        return false;
    });
    $d = gl_decide($l, $now, $older);
    return [gl_payload($req, $now, $l, $d), $d[0], $l['licence_id']];
}

/** the install key from the Authorization header (some hosts hand it to PHP only under another name; see .htaccess) */
function gl_bearer(): ?string
{
    $h = (string) ($_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
    return preg_match('/^Bearer\s+(\S+)$/i', $h, $m) ? $m[1] : null;
}

/* ------------------------------------------------------------------ the owner's commands */

/**
 * POST /v1/admin { cmd, ... }, signed with an admin key (the same four headers as a device; X-Ab-Device is
 * "adm_" + the first 24 hex of SHA-256 over the key, and the key must be listed in 'admin_public_keys').
 *
 *   create   { plan, note? }            a licence; answers it and its licence file (a new install key inside)
 *   stamp    { licenceId }              another licence file for this licence (a new install key; the old ones stay)
 *   plan     { licenceId, plan }        another edition (an upgrade); Hero gets 2 years of updates from now if it had none
 *   updates  { licenceId, until|null }  updates included until (ms) or for life (null)
 *   suspend | cancel { licenceId, noticeDays?, message? }; resume { licenceId }
 *   revoke   { licenceId, keyId? }      install keys (all of the licence without keyId)
 *   release  { licenceId, installId }   an install no longer counts for duplicates
 *   delete   { licenceId }              the licence and everything kept for it (a mistake, or the person asked for it)
 *   show     { licenceId }              the licence, its keys (ids only), installs and last 20 checks
 *   list     { limit? }                 the latest licences
 */
function gl_admin(GwDb $db, array $config, array $req, int $now, array &$seen): array
{
    $keys = array_values(array_filter((array) ($config['admin_public_keys'] ?? []), fn ($k) => gw_public_key($k) !== null));
    $key = null;
    foreach ($keys as $k) if (hash_equals('adm_' . substr(hash('sha256', $k), 0, 24), $req['device'])) $key = $k;
    if ($key === null) throw new GwError(401, 'unknown_device', 'This key may not give commands here.');
    gl_verify_signed($db, $config, $req, $now, $key);
    $seen['device'] = $req['device'];
    return gl_command($db, $config, gw_json_body($req), $now, $req['device'], true);
}

/** the commands themselves: /v1/admin (signed, $full) and /v1/owner (an owner token: everything but managing tokens) */
function gl_command(GwDb $db, array $config, array $b, int $now, string $actor, bool $full): array
{
    $cmd = is_string($b['cmd'] ?? null) ? $b['cmd'] : '';
    if (!$full && str_starts_with($cmd, 'token-')) throw new GwError(403, 'forbidden', 'Owner tokens are managed only with the signed admin key.');
    $need = function () use ($db, $b): array {
        $l = is_string($b['licenceId'] ?? null) ? gl_licence($db, $b['licenceId']) : null;
        if (!$l) throw new GwError(404, 'not_found', 'There is no such licence.');
        return $l;
    };
    $signing = fn () => gl_key($config) ?? throw new GwError(503, 'not_configured', 'This host has no licence signing key.');
    $out = function (string $what, ?string $licence, array $details, array $answer) use ($db, $actor, $now) {
        $db->run('INSERT INTO lic_audit (id, at, admin, command, licence_id, details) VALUES (?, ?, ?, ?, ?, ?)', [bin2hex(random_bytes(12)), $now, $actor, $what, $licence, json_encode($details, JSON_UNESCAPED_SLASHES)]);
        return [200, $answer];
    };
    switch ($cmd) {
        case 'create':
            $k = $signing();
            $l = gl_create_licence($db, (string) ($b['plan'] ?? ''), $now, is_string($b['note'] ?? null) ? $b['note'] : null);
            $s = gl_issue_stamp($db, $k, $l, $now);
            return $out('create', $l['licence_id'], ['plan' => $l['plan'], 'keyId' => $s['keyId']], ['licence' => gl_view($l), 'keyId' => $s['keyId'], 'licenceFile' => $s['file']]);
        case 'stamp':
            $l = $need();
            $s = gl_issue_stamp($db, $signing(), $l, $now);
            return $out('stamp', $l['licence_id'], ['keyId' => $s['keyId']], ['licence' => gl_view($l), 'keyId' => $s['keyId'], 'licenceFile' => $s['file']]);
        case 'plan':
            $l = $need();
            $plan = (string) ($b['plan'] ?? '');
            if (!in_array($plan, GL_PLANS, true)) throw new GwError(400, 'bad_request', 'The plan must be one of ' . implode(', ', GL_PLANS) . '.');
            $until = $l['maintenance_until'];
            if ($plan === 'personal-hero' && $until === null) $until = $now + 2 * 365 * GL_DAY_MS;
            if ($plan === 'personal-superhero') $until = null;
            $db->run('UPDATE lic_licences SET plan = ?, maintenance_until = ? WHERE licence_id = ?', [$plan, $until, $l['licence_id']]);
            return $out('plan', $l['licence_id'], ['from' => $l['plan'], 'to' => $plan], ['licence' => gl_view(gl_licence($db, $l['licence_id']))]);
        case 'updates':
            $l = $need();
            $until = $b['until'] ?? null;
            if ($until !== null && (!is_int($until) || $until < 0)) throw new GwError(400, 'bad_request', '"until" is a time in milliseconds, or null for life.');
            $db->run('UPDATE lic_licences SET maintenance_until = ? WHERE licence_id = ?', [$until, $l['licence_id']]);
            return $out('updates', $l['licence_id'], ['until' => $until], ['licence' => gl_view(gl_licence($db, $l['licence_id']))]);
        case 'suspend':
        case 'cancel':
            $l = $need();
            $notice = $b['noticeDays'] ?? 0;
            if (!is_int($notice) || $notice < 0 || $notice > 365) throw new GwError(400, 'bad_request', '"noticeDays" is 0 to 365.');
            $msg = is_string($b['message'] ?? null) ? mb_substr(preg_replace('/[\r\n]+/', ' ', $b['message']), 0, 200, 'UTF-8') : null;
            $db->run('UPDATE lic_licences SET state = ?, state_since = ?, state_notice_days = ?, state_message = ? WHERE licence_id = ?', [$cmd === 'suspend' ? 'suspended' : 'cancelled', $now, $notice, $msg, $l['licence_id']]);
            return $out($cmd, $l['licence_id'], ['noticeDays' => $notice], ['licence' => gl_view(gl_licence($db, $l['licence_id']))]);
        case 'resume':
            $l = $need();
            $db->run('UPDATE lic_licences SET state = ?, state_since = ?, state_notice_days = 0, state_message = NULL WHERE licence_id = ?', ['active', $now, $l['licence_id']]);
            return $out('resume', $l['licence_id'], ['was' => $l['state']], ['licence' => gl_view(gl_licence($db, $l['licence_id']))]);
        case 'revoke':
            $l = $need();
            $n = is_string($b['keyId'] ?? null)
                ? $db->run('UPDATE lic_keys SET revoked_at = ? WHERE licence_id = ? AND key_id = ? AND revoked_at IS NULL', [$now, $l['licence_id'], $b['keyId']])->rowCount()
                : $db->run('UPDATE lic_keys SET revoked_at = ? WHERE licence_id = ? AND revoked_at IS NULL', [$now, $l['licence_id']])->rowCount();
            return $out('revoke', $l['licence_id'], ['revoked' => $n], ['revoked' => $n]);
        case 'release':
            $l = $need();
            $n = $db->run('UPDATE lic_installs SET released = 1 WHERE licence_id = ? AND install_id = ?', [$l['licence_id'], (string) ($b['installId'] ?? '')])->rowCount();
            if (!$n) throw new GwError(404, 'not_found', 'There is no such install on this licence.');
            $db->run('UPDATE lic_licences SET duplicate_since = NULL WHERE licence_id = ?', [$l['licence_id']]);
            return $out('release', $l['licence_id'], ['installId' => $b['installId']], ['released' => true]);
        case 'delete':
            $l = $need();
            $db->transaction(function () use ($db, $l) {
                // with the sign-up of this licence: its address and the links mailed to it
                $email = $db->one('SELECT email FROM lic_signups WHERE licence_id = ?', [$l['licence_id']]);
                if ($email) $db->run('DELETE FROM lic_signup_links WHERE email = ?', [$email['email']]);
                foreach (['lic_signups', 'lic_checkins', 'lic_installs', 'lic_keys', 'lic_licences'] as $t) $db->run("DELETE FROM $t WHERE licence_id = ?", [$l['licence_id']]);
                // and what the gateway keeps for it: its community account (posts, comments, votes, messages) and its devices
                foreach ($db->all('SELECT account_id FROM pf_accounts WHERE licence_id = ?', [$l['licence_id']]) as $a) pf_forget_account($db, $a['account_id']);
                foreach ($db->all('SELECT device_id FROM gw_devices WHERE licence_id = ?', [$l['licence_id']]) as $d) gw_forget_device($db, $d['device_id']);
                foreach (['gw_devices', 'gw_licences', 'gw_log'] as $t) $db->run("DELETE FROM $t WHERE licence_id = ?", [$l['licence_id']]);
            });
            return $out('delete', $l['licence_id'], [], ['deleted' => true]);
        case 'show':
            $l = $need();
            return [200, [
                'licence' => gl_view($l),
                'keys' => $db->all('SELECT key_id, created_at, revoked_at FROM lic_keys WHERE licence_id = ? ORDER BY created_at', [$l['licence_id']]),
                'installs' => $db->all('SELECT install_id, first_seen, last_seen, version, released FROM lic_installs WHERE licence_id = ? ORDER BY first_seen', [$l['licence_id']]),
                'checks' => $db->all('SELECT at, install_id, version, outcome FROM lic_checkins WHERE licence_id = ? ORDER BY at DESC LIMIT 20', [$l['licence_id']]),
            ]];
        case 'unreserve':
            // a held founding place given back (a refund, a mistake, a test): the place is free for the next person
            $id = is_string($b['reservationId'] ?? null) ? $b['reservationId'] : '';
            $r = $id !== '' ? $db->one('SELECT id, edition, place, email FROM lic_reservations WHERE id = ?', [$id]) : null;
            if (!$r) throw new GwError(404, 'not_found', 'There is no such reservation.');
            $db->run('DELETE FROM lic_reservations WHERE id = ?', [$id]);
            return $out('unreserve', null, ['reservation' => $id, 'edition' => $r['edition'], 'place' => $r['place'], 'email' => $r['email']], ['removed' => $id, 'places' => gp_counts($db, $config)]);
        case 'reservations':
            return [200, ['places' => gp_counts($db, $config), 'reservations' => $db->all('SELECT id, edition, place, name, email, note, created_at, confirmed_at FROM lic_reservations WHERE confirmed_at IS NOT NULL ORDER BY edition, place')]];
        case 'orders':
            return [200, ['orders' => $db->all('SELECT order_id, email, edition, licence_id, amount, currency, created_at, refunded_at FROM lic_orders ORDER BY created_at DESC LIMIT 500')]];
        case 'delete-order':
            // an order record removed (a test payment): its licence and place are not touched, free those with delete and unreserve
            $id = is_string($b['orderId'] ?? null) ? $b['orderId'] : '';
            $o = $id !== '' ? $db->one('SELECT order_id, email, edition, licence_id FROM lic_orders WHERE order_id = ?', [$id]) : null;
            if (!$o) throw new GwError(404, 'not_found', 'There is no such order.');
            $db->run('DELETE FROM lic_orders WHERE order_id = ?', [$id]);
            return $out('delete-order', null, ['order' => $id, 'email' => $o['email'], 'edition' => $o['edition'], 'licence' => $o['licence_id']], ['deleted' => $id]);
        case 'messages':
            $limit = is_int($b['limit'] ?? null) ? max(1, min(500, $b['limit'])) : 50;
            return [200, ['messages' => $db->all('SELECT id, kind, email, topic, message, meta, created_at FROM lic_messages ORDER BY created_at DESC LIMIT ' . $limit)]];
        case 'stats':
            // the dashboard: totals now, and one row per day (in the owner's time zone) for the last `days` days
            $days = is_int($b['days'] ?? null) ? max(1, min(90, $b['days'])) : 30;
            $tz = (is_int($b['tzOffsetMinutes'] ?? null) ? max(-720, min(840, $b['tzOffsetMinutes'])) : 330) * 60000;
            $today = intdiv($now + $tz, GL_DAY_MS);
            $from = ($today - $days + 1) * GL_DAY_MS - $tz;
            $series = [];
            for ($d = $today - $days + 1; $d <= $today; $d++) $series[$d] = ['day' => gmdate('Y-m-d', $d * GL_DAY_MS / 1000), 'signups' => 0, 'licences' => 0, 'orders' => 0, 'revenue' => 0.0, 'refunds' => 0, 'activeInstalls' => 0, 'checks' => 0, 'messages' => 0];
            $day = fn ($at) => intdiv((int) $at + $tz, GL_DAY_MS);
            foreach ($db->all('SELECT created_at FROM lic_signups WHERE created_at >= ?', [$from]) as $r) $series[$day($r['created_at'])]['signups']++;
            foreach ($db->all('SELECT created_at FROM lic_licences WHERE created_at >= ?', [$from]) as $r) $series[$day($r['created_at'])]['licences']++;
            foreach ($db->all('SELECT created_at, amount FROM lic_orders WHERE created_at >= ?', [$from]) as $r) { $s = &$series[$day($r['created_at'])]; $s['orders']++; $s['revenue'] += (float) $r['amount']; unset($s); }
            foreach ($db->all('SELECT refunded_at FROM lic_orders WHERE refunded_at >= ?', [$from]) as $r) $series[$day($r['refunded_at'])]['refunds']++;
            foreach ($db->all('SELECT created_at FROM lic_messages WHERE created_at >= ?', [$from]) as $r) $series[$day($r['created_at'])]['messages']++;
            $seenOn = [];
            foreach ($db->all('SELECT at, install_id FROM lic_checkins WHERE at >= ?', [$from]) as $r) { $d = $day($r['at']); $series[$d]['checks']++; $seenOn[$d][$r['install_id']] = true; }
            foreach ($seenOn as $d => $ids) $series[$d]['activeInstalls'] = count($ids);
            $count = fn (string $sql, array $p = []) => (int) ($db->one($sql, $p)['n'] ?? 0);
            $plans = [];
            foreach ($db->all('SELECT plan, state, COUNT(*) AS n FROM lic_licences GROUP BY plan, state') as $r) $plans[] = ['plan' => $r['plan'], 'state' => $r['state'], 'count' => (int) $r['n']];
            $revenue = [];
            foreach ($db->all('SELECT currency, COUNT(*) AS n, amount FROM lic_orders WHERE refunded_at IS NULL GROUP BY currency, amount') as $r) $revenue[$r['currency'] ?? ''] = ($revenue[$r['currency'] ?? ''] ?? 0) + (int) $r['n'] * (float) $r['amount'];
            return [200, [
                'at' => $now,
                'places' => gp_counts($db, $config),
                'totals' => [
                    'licences' => $count('SELECT COUNT(*) AS n FROM lic_licences'),
                    'signups' => $count('SELECT COUNT(*) AS n FROM lic_signups'),
                    'orders' => $count('SELECT COUNT(*) AS n FROM lic_orders WHERE refunded_at IS NULL'),
                    'refunded' => $count('SELECT COUNT(*) AS n FROM lic_orders WHERE refunded_at IS NOT NULL'),
                    'installsActive7d' => $count('SELECT COUNT(DISTINCT install_id) AS n FROM lic_checkins WHERE at >= ?', [$now - 7 * GL_DAY_MS]),
                    'installsActive30d' => $count('SELECT COUNT(DISTINCT install_id) AS n FROM lic_checkins WHERE at >= ?', [$now - 30 * GL_DAY_MS]),
                    'messages' => $count('SELECT COUNT(*) AS n FROM lic_messages'),
                ],
                'revenue' => array_map(fn ($c, $v) => ['currency' => $c, 'amount' => round($v, 2)], array_keys($revenue), array_values($revenue)),
                'plans' => $plans,
                'daily' => array_values($series),
            ]];
        case 'audit':
            $limit = is_int($b['limit'] ?? null) ? max(1, min(500, $b['limit'])) : 50;
            return [200, ['audit' => $db->all('SELECT at, admin, command, licence_id, details FROM lic_audit ORDER BY at DESC LIMIT ' . $limit)]];
        case 'token-new':
            // an owner token for /v1/owner (the PA Studio connection): answered once, only its SHA-256 is kept
            $label = is_string($b['label'] ?? null) ? mb_substr(trim($b['label']), 0, 60) : '';
            $token = 'abo_' . gw_b64u(random_bytes(32));
            $id = 'tok_' . bin2hex(random_bytes(6));
            $db->run('INSERT INTO lic_owner_tokens (id, token_hash, label, created_at, last_used_at, revoked_at) VALUES (?, ?, ?, ?, NULL, NULL)', [$id, hash('sha256', $token), $label, $now]);
            return $out('token-new', null, ['token' => $id, 'label' => $label], ['id' => $id, 'label' => $label, 'token' => $token]);
        case 'token-list':
            return [200, ['tokens' => $db->all('SELECT id, label, created_at, last_used_at, revoked_at FROM lic_owner_tokens ORDER BY created_at DESC')]];
        case 'token-revoke':
            $id = is_string($b['tokenId'] ?? null) ? $b['tokenId'] : '';
            if ($db->run('UPDATE lic_owner_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL', [$now, $id])->rowCount() === 0) throw new GwError(404, 'not_found', 'There is no such token, or it is already revoked.');
            return $out('token-revoke', null, ['token' => $id], ['revoked' => $id]);
        case 'list':
            $limit = is_int($b['limit'] ?? null) ? max(1, min(500, $b['limit'])) : 50;
            return [200, ['licences' => array_map('gl_view', $db->all('SELECT * FROM lic_licences ORDER BY created_at DESC LIMIT ' . $limit))]];
    }
    // the moderation queue of the platform (moderation.php)
    $mod = pm_command($db, $b, $now) ?? fo_command($db, $b, $now);
    if ($mod !== null) return $mod[2] === null ? [$mod[0], $mod[1]] : $out($mod[2], null, $mod[3], $mod[1]);
    throw new GwError(400, 'bad_request', 'Unknown command.');
}

function gl_view(array $l): array
{
    return ['licenceId' => $l['licence_id'], 'plan' => $l['plan'], 'state' => $l['state'], 'updatesUntil' => $l['maintenance_until'] === null ? null : gl_iso((int) $l['maintenance_until']),
        'duplicateSince' => $l['duplicate_since'] === null ? null : gl_iso((int) $l['duplicate_since']), 'note' => $l['note'], 'createdAt' => gl_iso((int) $l['created_at'])];
}

/** the signature of a request by this key (the same rules as a device's: 5 minutes, each nonce once) */
function gl_verify_signed(GwDb $db, array $config, array $req, int $now, string $keyB64u): void
{
    if (!preg_match('/^[0-9]{9,11}$/', $req['time']) || !preg_match('/^[A-Za-z0-9_-]{16,64}$/', $req['nonce'])) throw new GwError(401, 'unsigned', 'This request is not signed.');
    if (abs((int) $req['time'] * 1000 - $now) > GW_TIME_WINDOW_MS) throw new GwError(401, 'clock', 'The request time is too far from the gateway\'s time.');
    $sig = gw_b64u_decode($req['signature'], 88);
    if ($sig === null || strlen($sig) !== SODIUM_CRYPTO_SIGN_BYTES || !sodium_crypto_sign_verify_detached($sig, gw_signed_text($config, $req), (string) gw_b64u_decode($keyB64u, 43))) {
        throw new GwError(401, 'bad_signature', 'The signature does not match.');
    }
    try {
        $db->run('INSERT INTO gw_nonces (device_id, nonce, seen_at) VALUES (?, ?, ?)', [$req['device'], $req['nonce'], $now]);
    } catch (PDOException $e) {
        if ($db->isDuplicate($e)) throw new GwError(401, 'replayed', 'This request was already received.');
        throw $e;
    }
}

/* ------------------------------------------------------------------ routes */

/** the licence routes; null for every other path */
function gl_route(GwDb $db, array $config, array $req, int $now, array &$seen): ?array
{
    if ($req['path'] === '/v1/licence/check') {
        if ($req['method'] !== 'POST') throw new GwError(405, 'method', 'Use POST.');
        $k = gl_key($config);
        if ($k === null) throw new GwError(503, 'not_configured', 'This host does not answer licence checks.');
        if (gw_over_limit($db, 'lc:' . $req['address'], (int) ($config['rate_licence_address'] ?? 30), $now)) throw new GwError(429, 'rate_limited', 'Too many requests. Try again in a minute.');
        if (strlen($req['body']) > 4096) throw new GwError(413, 'too_large', 'The request is too large.');
        $r = gl_parse_check($req['body']);
        if ($r === null) throw new GwError(400, 'bad_request', 'This is not a licence check request.');
        $key = gl_bearer();
        if (gw_over_limit($db, 'lk:' . substr(gl_hash_key($key ?? 'none'), 0, 40), (int) ($config['rate_licence_key'] ?? 10), $now)) throw new GwError(429, 'rate_limited', 'Too many requests. Try again in a minute.');
        [$p, $outcome, $licenceId] = gl_check($db, $key, $r, $now);
        $db->run('INSERT INTO lic_checkins (id, at, licence_id, install_id, version, outcome) VALUES (?, ?, ?, ?, ?, ?)', [bin2hex(random_bytes(12)), $now, $licenceId, $r['installId'], $r['version'], $outcome]);
        $seen['licence'] = $licenceId;
        return [200, gl_sign($p, $k)];
    }
    if ($req['path'] === '/v1/admin') {
        if ($req['method'] !== 'POST') throw new GwError(405, 'method', 'Use POST.');
        return gl_admin($db, $config, $req, $now, $seen);
    }
    if ($req['path'] === '/v1/owner') {
        // the owner's commands with an owner token (X-Ab-Owner-Token; the PA Studio connection), made by token-new
        if ($req['method'] !== 'POST') throw new GwError(405, 'method', 'Use POST.');
        if (gw_over_limit($db, 'ow:' . $req['address'], 10, $now, false)) throw new GwError(429, 'rate_limited', 'Too many requests. Try again in a minute.');
        $token = (string) ($_SERVER['HTTP_X_AB_OWNER_TOKEN'] ?? '');
        $row = preg_match('/^abo_[A-Za-z0-9_-]{43}$/', $token) ? $db->one('SELECT id FROM lic_owner_tokens WHERE token_hash = ? AND revoked_at IS NULL', [hash('sha256', $token)]) : null;
        if (!$row) {
            gw_over_limit($db, 'ow:' . $req['address'], 10, $now); // ten wrong tokens a minute per address
            throw new GwError(401, 'unknown_token', 'This token may not give commands here.');
        }
        if (strlen($req['body']) > 65536) throw new GwError(413, 'too_large', 'The request is too large.');
        $db->run('UPDATE lic_owner_tokens SET last_used_at = ? WHERE id = ?', [$now, $row['id']]);
        $seen['device'] = $row['id'];
        return gl_command($db, $config, gw_json_body($req), $now, $row['id'], false);
    }
    return null;
}

/** cleanup (cron.php and now and then): check-ins older than a year */
function gl_cleanup(GwDb $db, int $now): int
{
    return $db->run('DELETE FROM lic_checkins WHERE at < ?', [$now - 365 * GL_DAY_MS])->rowCount();
}
