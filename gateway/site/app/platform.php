<?php
/**
 * PA Studio platform, part C1 (docs/plan/personal-community-spec.md, section 5): the account, its devices, the short
 * read ticket, the event log and the pending flag. Everything later (profiles, connections, conversations, Circles)
 * is built from these.
 *
 * One licence is one person is one account. The account's devices are the licence's devices (gw_devices): a device
 * proves itself with the key it already has, so there is no password and no second key.
 *
 *   signed with the device key (bootstrap.php), licence usable:
 *     POST   /v1/pf/account         the computer: { handle, name, headline? } makes the account of this licence
 *     GET    /v1/pf/account         the caller's account, with its pending flag
 *     POST   /v1/pf/profile         the computer: the profile (people.php)
 *     people, connections, blocks   people.php
 *     DELETE /v1/pf/account         the computer: delete the account and all it holds here
 *     POST   /v1/pf/ticket          a ticket for the reads below (10 minutes, this device only)
 *     POST   /v1/pf/events/seen     { upTo }: this device has taken the events up to that number
 *   with a ticket (header X-Ab-Ticket), reads only:
 *     GET    /v1/pf/pulse           { pending, lastEvent, seen }: one read, asked every few seconds by an idle device
 *     GET    /v1/pf/events?after=N  the events after that number, oldest first
 *
 * Why a ticket: a signed request stores its nonce (one row each) and is written to the log, which is right for a
 * change and wasteful for a question asked every second. A ticket is an HMAC by the gateway over the device, the
 * account and an end time: nothing is stored, it cannot be made or lengthened by anyone else, it only reads, and it
 * stops working as soon as the device or the account is gone. Reads with a ticket are braked per device (rate_ticket)
 * and leave no log row unless they fail.
 *
 * The pending flag is kept per DEVICE: the account has the number of its newest event, each device the number it has
 * taken. pending = the first is greater than the second. One yes/no for the account would be cleared by the phone
 * before the computer saw it.
 */
declare(strict_types=1);
if (!defined('GW')) { http_response_code(404); exit; }

const PF_HANDLE_RE = '/^[a-z][a-z0-9_]{2,29}$/';
/** handles nobody gets: they would look like us, or like a part of the product */
const PF_RESERVED = ['admin', 'administrator', 'support', 'help', 'pastudio', 'pa_studio', 'appbuilder', 'official', 'staff', 'team', 'moderator', 'security', 'system', 'root', 'null', 'everyone', 'here', 'circle', 'circles'];
const PF_EVENT_KINDS = ['notice', 'message', 'task', 'connection', 'invite', 'asset', 'post', 'forum'];

/** text people typed, on one line: no control characters, trimmed, at most $max characters; null when it is not text */
function pf_text($v, int $max): ?string
{
    if (!is_string($v) || !mb_check_encoding($v, 'UTF-8')) return null;
    $s = trim(preg_replace('/[\x00-\x1F\x7F\s]+/u', ' ', $v) ?? '');
    return mb_substr($s, 0, $max, 'UTF-8');
}

function pf_iso(int $ms): string
{
    return gmdate('Y-m-d\TH:i:s\Z', intdiv($ms, 1000));
}

/** may this plan have an account (every Personal edition by default; the owner's settings can say otherwise) */
function pf_plan_allowed(array $config, ?string $plan): bool
{
    return is_string($plan) && in_array($plan, $config['platform_plans'], true);
}

function pf_account_of_licence(GwDb $db, string $licenceId, bool $forUpdate = false): ?array
{
    return $db->one('SELECT account_id, licence_id, handle, name, headline, status, last_event, created_at FROM pf_accounts WHERE licence_id = ?' . ($forUpdate ? $db->forUpdate() : ''), [$licenceId]);
}

function pf_seen(GwDb $db, string $deviceId, string $accountId): int
{
    $r = $db->one('SELECT seen FROM pf_seen WHERE device_id = ? AND account_id = ?', [$deviceId, $accountId]);
    return $r ? (int) $r['seen'] : 0;
}

function pf_account_view(array $a, int $seen): array
{
    $last = (int) $a['last_event'];
    return ['id' => $a['account_id'], 'handle' => $a['handle'], 'name' => $a['name'], 'headline' => $a['headline'], 'status' => $a['status'], 'createdAt' => pf_iso((int) $a['created_at']), 'lastEvent' => $last, 'seen' => min($seen, $last), 'pending' => $last > $seen];
}

/**
 * One thing the account's person must learn about. Call it INSIDE a transaction: the number and the row belong
 * together. Returns the event's number.
 */
function pf_event(GwDb $db, string $accountId, string $kind, string $ref, int $now): int
{
    $db->run('UPDATE pf_accounts SET last_event = last_event + 1 WHERE account_id = ?', [$accountId]);
    $seq = (int) $db->one('SELECT last_event FROM pf_accounts WHERE account_id = ?', [$accountId])['last_event'];
    $db->run('INSERT INTO pf_events (account_id, seq, kind, ref, at) VALUES (?, ?, ?, ?, ?)', [$accountId, $seq, $kind, substr($ref, 0, 80), $now]);
    pr_ring([$accountId]);
    return $seq;
}

function pf_audit(GwDb $db, ?string $accountId, ?string $deviceId, string $action, string $detail, int $now): void
{
    $db->run('INSERT INTO pf_audit (id, at, account_id, device_id, action, detail) VALUES (?, ?, ?, ?, ?, ?)', [bin2hex(random_bytes(12)), $now, $accountId, $deviceId, $action, mb_substr($detail, 0, 200, 'UTF-8')]);
}

/** everything the platform holds for an account (the audit keeps that it was deleted, not what it was) */
function pf_forget_account(GwDb $db, string $accountId): void
{
    $db->run('DELETE FROM pf_events WHERE account_id = ?', [$accountId]);
    $db->run('DELETE FROM pf_seen WHERE account_id = ?', [$accountId]);
    $db->run('DELETE FROM pf_audit WHERE account_id = ?', [$accountId]);
    pm_forget_account($db, $accountId);
    fo_forget_account($db, $accountId);
    po_forget_account($db, $accountId);
    px_forget_account($db, $accountId);
    ci_forget_account($db, $accountId);
    pc_forget_account($db, $accountId);
    pp_forget($db, $accountId);
    $db->run('DELETE FROM pf_accounts WHERE account_id = ?', [$accountId]);
}

/** what the platform holds about a device besides its row (bootstrap.php: gw_forget_device) */
function pf_forget_device(GwDb $db, string $deviceId): void
{
    $db->run('DELETE FROM pf_seen WHERE device_id = ?', [$deviceId]);
    $db->run('DELETE FROM gw_rate WHERE bucket = ?', ['t:' . $deviceId]);
    pc_forget_device($db, $deviceId);
}

function pf_cleanup(GwDb $db, array $config, int $now): int
{
    return $db->run('DELETE FROM pf_events WHERE at < ?', [$now - (int) $config['pf_event_keep_ms']])->rowCount()
        + $db->run('DELETE FROM pf_audit WHERE at < ?', [$now - 365 * 86400000])->rowCount()
        + px_cleanup($db, $now) + po_cleanup($db, $now) + fo_cleanup($db);
}

/* ------------------------------------------------------------------ the ticket */

function pf_ticket_secret(array $config): string
{
    $raw = is_string($config['ticket_secret'] ?? null) ? base64_decode($config['ticket_secret'], true) : false;
    if ($raw === false || strlen($raw) < 32) throw new GwError(503, 'not_configured', 'The gateway is not set up for accounts.');
    return $raw;
}

function pf_ticket_mac(array $config, string $deviceId, string $accountId, int $until): string
{
    return gw_b64u(hash_hmac('sha256', implode('|', ['pf-ticket-v1', $config['audience'], $deviceId, $accountId, $until]), pf_ticket_secret($config), true));
}

function pf_ticket_make(array $config, string $deviceId, string $accountId, int $now): array
{
    $until = $now + (int) $config['ticket_ttl_ms'];
    return ['ticket' => implode('.', ['v1', $deviceId, $accountId, $until, pf_ticket_mac($config, $deviceId, $accountId, $until)]), 'expiresAt' => pf_iso($until), 'ttlMs' => (int) $config['ticket_ttl_ms']];
}

/**
 * The device and account a ticket was made for, or the refusal. Every reason gets the same answer: a caller learns
 * nothing about which devices or accounts exist.
 */
function pf_ticket_read(GwDb $db, array $config, string $ticket, int $now): array
{
    $bad = new GwError(401, 'ticket_invalid', 'Ask for a new ticket.');
    $p = explode('.', $ticket);
    if (strlen($ticket) > 200 || count($p) !== 5 || $p[0] !== 'v1' || !preg_match('/^dev_[0-9a-f]{24}$/', $p[1]) || !preg_match('/^acc_[0-9a-f]{24}$/', $p[2]) || !preg_match('/^[0-9]{13,14}$/', $p[3])) throw $bad;
    if (!hash_equals(pf_ticket_mac($config, $p[1], $p[2], (int) $p[3]), $p[4]) || (int) $p[3] <= $now) throw $bad;
    if (gw_over_limit($db, 't:' . $p[1], (int) $config['rate_ticket'], $now)) throw new GwError(429, 'rate_limited', 'Too many requests. Try again in a minute.');
    // one read: the device still belongs to the account's licence, and the account is in use
    $row = $db->one(
        'SELECT a.account_id, a.last_event, a.status, COALESCE(s.seen, 0) AS seen FROM gw_devices d JOIN pf_accounts a ON a.licence_id = d.licence_id'
        . ' LEFT JOIN pf_seen s ON s.device_id = d.device_id AND s.account_id = a.account_id WHERE d.device_id = ? AND a.account_id = ?',
        [$p[1], $p[2]]
    );
    if (!$row || $row['status'] !== 'active') throw $bad;
    return ['device' => $p[1], 'account' => $row['account_id'], 'lastEvent' => (int) $row['last_event'], 'seen' => (int) $row['seen']];
}

/** the reads with a ticket; null when the request is not one of them. No signature, no nonce, no log row. */
function pf_ticket_route(GwDb $db, array $config, array $req, int $now, array &$seen): ?array
{
    $path = $req['path'];
    if ($path !== '/v1/pf/pulse' && $path !== '/v1/pf/events') return null;
    if ($req['method'] !== 'GET') throw new GwError(405, 'method_not_allowed', 'This call only answers GET.');
    $t = pf_ticket_read($db, $config, (string) ($req['ticket'] ?? ''), $now);
    $seen['device'] = $t['device'];
    $seen['quiet'] = true;
    if ($path === '/v1/pf/pulse') return [200, ['pending' => $t['lastEvent'] > $t['seen'], 'lastEvent' => $t['lastEvent'], 'seen' => $t['seen']]];

    parse_str((string) parse_url($req['uri'], PHP_URL_QUERY), $q);
    $after = isset($q['after']) && is_string($q['after']) && preg_match('/^[0-9]{1,15}$/', $q['after']) ? (int) $q['after'] : $t['seen'];
    $rows = $db->all('SELECT seq, kind, ref, at FROM pf_events WHERE account_id = ? AND seq > ? ORDER BY seq LIMIT 101', [$t['account'], $after]);
    $more = count($rows) > 100;
    return [200, [
        'events' => array_map(fn (array $r) => ['seq' => (int) $r['seq'], 'kind' => $r['kind'], 'ref' => $r['ref'], 'at' => pf_iso((int) $r['at'])], array_slice($rows, 0, 100)),
        'more' => $more, 'lastEvent' => $t['lastEvent'],
    ]];
}

/* ------------------------------------------------------------------ signed calls of a known device */

/** the platform calls of a device whose signature and licence were checked; null when the request is not one of them */
function pf_signed_route(GwDb $db, array $config, array $req, int $now, array $device, array $licence): ?array
{
    $m = $req['method'];
    $path = $req['path'];
    if (strncmp($path, '/v1/pf/', 7) !== 0) return null;
    if (!pf_plan_allowed($config, $licence['plan'])) throw new GwError(403, 'edition_required', 'This licence cannot have an account here.');
    $me = $device['device_id'];
    $account = pf_account_of_licence($db, $licence['licence_id']);

    if ($path === '/v1/pf/account' && $m === 'POST') {
        gw_computer_only($device);
        $body = gw_json_body($req);
        // revision 3: every activated copy is a member. The computer makes the account by itself, with nothing personal
        // in it: a neutral handle and name, not listed, until the person chooses how they appear (forum.php)
        if (($body['auto'] ?? false) === true) {
            if ($account) return [200, ['account' => pf_account_view($account, pf_seen($db, $me, $account['account_id']))]];
            $id = 'acc_' . bin2hex(random_bytes(12));
            try {
                $db->transaction(function () use ($db, $id, $licence, $me, $now) {
                    $handle = fo_auto_handle($db);
                    $db->run('INSERT INTO pf_accounts (account_id, licence_id, handle, name, headline, status, last_event, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)', [$id, $licence['licence_id'], $handle, FO_NAME_DEFAULT, '', 'active', $now, $now]);
                    pp_create($db, $id, $now);
                    fo_auto_member($db, $id, $now);
                    pf_event($db, $id, 'notice', 'welcome', $now);
                    pf_audit($db, $id, $me, 'account.auto', '@' . $handle, $now);
                });
            } catch (PDOException $e) {
                if (!$db->isDuplicate($e)) throw $e;
                // a second copy of the same licence at the same moment: its account is the one
            }
            return [201, ['account' => pf_account_view(pf_account_of_licence($db, $licence['licence_id']), 0)]];
        }
        $handle = is_string($body['handle'] ?? null) ? strtolower(trim($body['handle'])) : '';
        if (!preg_match(PF_HANDLE_RE, $handle)) throw new GwError(400, 'bad_handle', 'A handle is 3 to 30 characters: small letters, digits and _, starting with a letter.');
        if (in_array($handle, PF_RESERVED, true)) throw new GwError(409, 'handle_taken', 'This handle is taken. Choose another.');
        $name = pf_text($body['name'] ?? null, 80);
        if ($name === null || mb_strlen($name, 'UTF-8') < 2) throw new GwError(400, 'bad_request', 'Your name is missing.');
        $headline = pf_text($body['headline'] ?? '', 160);
        if ($headline === null) throw new GwError(400, 'bad_request', 'The headline is not text.');
        if ($account) throw new GwError(409, 'account_exists', 'This licence already has an account.');
        $id = 'acc_' . bin2hex(random_bytes(12));
        try {
            $db->transaction(function () use ($db, $id, $licence, $handle, $name, $headline, $me, $now) {
                $db->run('INSERT INTO pf_accounts (account_id, licence_id, handle, name, headline, status, last_event, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)', [$id, $licence['licence_id'], $handle, $name, $headline, 'active', $now, $now]);
                pp_create($db, $id, $now);
                pf_event($db, $id, 'notice', 'welcome', $now);
                pf_audit($db, $id, $me, 'account.create', '@' . $handle, $now);
            });
        } catch (PDOException $e) {
            if (!$db->isDuplicate($e)) throw $e;
            // the handle, or a second create of the same licence at the same moment
            throw pf_account_of_licence($db, $licence['licence_id']) ? new GwError(409, 'account_exists', 'This licence already has an account.') : new GwError(409, 'handle_taken', 'This handle is taken. Choose another.');
        }
        return [201, ['account' => pf_account_view(pf_account_of_licence($db, $licence['licence_id']), 0)]];
    }

    if (!$account) throw new GwError(404, 'no_account', 'This licence has no account yet.');
    $id = $account['account_id'];

    if ($path === '/v1/pf/account' && $m === 'GET') return [200, ['account' => pf_account_view($account, pf_seen($db, $me, $id)), 'profile' => pp_own($db, $id)]];

    if ($path === '/v1/pf/account' && $m === 'DELETE') {
        gw_computer_only($device);
        $db->transaction(function () use ($db, $id) { pf_forget_account($db, $id); });
        return [200, ['deleted' => true]];
    }

    // the one call a suspended account still has: an appeal (moderation.php decides what it may say)
    if ($path === '/v1/pf/appeals' && ($appeal = pm_appeal_route($db, $config, $req, $now, $device, $account)) !== null) return $appeal;

    if ($account['status'] !== 'active') throw new GwError(403, 'account_suspended', 'This account cannot be used now.');

    if ($path === '/v1/pf/profile' && $m === 'POST') {
        gw_computer_only($device);
        pp_profile_update($db, $account, gw_json_body($req), $me, $now);
        return [200, ['account' => pf_account_view(pf_account_of_licence($db, $licence['licence_id']), pf_seen($db, $me, $id)), 'profile' => pp_own($db, $id)]];
    }

    if ($path === '/v1/pf/ticket' && $m === 'POST') return [200, pf_ticket_make($config, $me, $id, $now)];
    // the doorbell's short token (realtime.php)
    if (($rt = pr_route($config, $req, $now, $account)) !== null) return $rt;

    if ($path === '/v1/pf/events/seen' && $m === 'POST') {
        $upTo = gw_json_body($req)['upTo'] ?? null;
        if (!is_int($upTo) || $upTo < 0) throw new GwError(400, 'bad_request', 'upTo is a number.');
        $seen = $db->transaction(function () use ($db, $me, $id, $upTo) {
            $a = $db->one('SELECT last_event FROM pf_accounts WHERE account_id = ?' . $db->forUpdate(), [$id]);
            $to = min($upTo, (int) $a['last_event']);
            $row = $db->one('SELECT seen FROM pf_seen WHERE device_id = ? AND account_id = ?', [$me, $id]);
            if (!$row) $db->run('INSERT INTO pf_seen (device_id, account_id, seen) VALUES (?, ?, ?)', [$me, $id, $to]);
            elseif ($to > (int) $row['seen']) $db->run('UPDATE pf_seen SET seen = ? WHERE device_id = ? AND account_id = ?', [$to, $me, $id]);
            return max($to, $row ? (int) $row['seen'] : 0);
        });
        $last = (int) $db->one('SELECT last_event FROM pf_accounts WHERE account_id = ?', [$id])['last_event'];
        return [200, ['seen' => $seen, 'lastEvent' => $last, 'pending' => $last > $seen]];
    }

    // the profile's parts, finding people, connections and blocking (people.php); conversations (conversation.php)
    $people = fo_route($db, $config, $req, $now, $device, $account) ?? pp_route($db, $config, $req, $now, $device, $account) ?? pc_route($db, $config, $req, $now, $device, $account) ?? ci_route($db, $config, $req, $now, $device, $account) ?? px_route($db, $config, $req, $now, $device, $account) ?? po_route($db, $config, $req, $now, $device, $account) ?? pm_route($db, $config, $req, $now, $device, $account);
    if ($people !== null) return $people;

    throw new GwError(404, 'not_found', 'There is no such call.');
}
