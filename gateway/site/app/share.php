<?php
/**
 * PA Studio platform, part C5 (docs/plan/personal-community-spec.md, sections 7 and 8): working together.
 *
 * A TASK and an ASSET are messages of a special kind in a conversation (conversation.php), so who may send, read and
 * delete them is the conversation's rule and is written once, there. This file adds only what the gateway must know
 * without reading anything:
 *  - a task: who it is for and how it stands (pf_tasks: open, done, declined, cancelled). Its text is in the sealed
 *    message. The assignee sets open, done or declined; the sender cancels or opens it again. A channel of a Circle
 *    of type 'tasks' (circle.php) takes nothing but tasks: the gateway knows the kind of a message without reading
 *    it. In an archived Circle a task no longer changes.
 *  - an asset: one sealed package (pf_packages) that belongs to a conversation and is fetched by its members. Its key
 *    travels inside the sealed message, so the gateway holds bytes it cannot open. Sharing into a Circle's channel
 *    needs a plan that allows it (share_plans); between two connected people every plan may.
 *  - a PUBLIC listing (pf_listings): an app or other asset its maker chose to show everybody. This one the gateway
 *    can read, and checks: it must be a package of the right shape and size. It is found by search, shown per person,
 *    counted when fetched, and hidden when enough different people report it.
 * Nothing private is ever listed: a listing exists only because its maker sent it with POST /v1/pf/listings.
 *
 *   signed with the device key:
 *     POST /v1/pf/conversations/{id}/packages              { body } sealed -> { package }
 *     GET  /v1/pf/packages/{id}                            a member of its conversation
 *     POST /v1/pf/conversations/{id}/messages/{seq}/status { status }
 *     GET  /v1/pf/tasks                                    tasks for me and from me, newest change first
 *     GET  /v1/pf/conversations/{id}/tasks                 every task of a conversation I am in, since I joined
 *     GET  /v1/pf/listings                                 mine, and how many I may have
 *     GET  /v1/pf/listings?q=   |  ?of=handle              search  |  one person's
 *     POST /v1/pf/listings                                 { kind, name, summary?, body }       (the computer)
 *     POST /v1/pf/listings/{id}                            { name?, summary?, body? }           (the computer)
 *     POST /v1/pf/listings/{id}/delete
 *     GET  /v1/pf/listings/{id}/package                    the readable package
 *     POST /v1/pf/listings/{id}/report                     { reason }
 */
declare(strict_types=1);
if (!defined('GW')) { http_response_code(404); exit; }

const PX_PACKAGE_RE = '/^pkg_[0-9a-f]{24}$/';
const PX_LISTING_RE = '/^lst_[0-9a-f]{24}$/';
const PX_KINDS = ['text', 'task', 'asset'];
const PX_ASSET_KINDS = ['app', 'table', 'flow', 'dashboard', 'printTemplate', 'whiteboard', 'note'];
const PX_STATUSES = ['open', 'done', 'declined', 'cancelled'];
/** a package as text (base64url of the sealed or the packed bytes) */
const PX_PACKAGE_MAX = 900000;
/** a listing unpacked: at most this many bytes of JSON */
const PX_UNPACKED_MAX = 5000000;

/* ------------------------------------------------------------------ hooks of the conversation */

/**
 * Before a message is stored (conversation.php, inside its transaction): what the kind needs. Returns [kind, ref]:
 * ref is the assignee's account for a task, the package for an asset, '' for text.
 */
function px_check_message(GwDb $db, string $me, array $conv, array $body): array
{
    $kind = $body['kind'] ?? 'text';
    if (!in_array($kind, PX_KINDS, true)) throw new GwError(400, 'bad_request', 'kind is text, task or asset.');
    // a tasks channel of a Circle takes tasks only
    if ($kind !== 'task' && $conv['kind'] === 'channel' && ci_channel_type($db, $conv['conv_id']) === 'tasks') throw new GwError(400, 'bad_request', 'This channel takes tasks only.');
    if ($kind === 'text') return ['text', ''];
    if ($kind === 'task') {
        $h = is_string($body['assignee'] ?? null) ? strtolower(ltrim(trim($body['assignee']), '@')) : '';
        $to = preg_match(PF_HANDLE_RE, $h) ? $db->one(
            'SELECT a.account_id FROM pf_accounts a JOIN pf_conv_members m ON m.account_id = a.account_id AND m.conv_id = ? WHERE a.handle = ? AND a.status = ?',
            [$conv['conv_id'], $h, 'active']
        ) : null;
        if (!$to || $to['account_id'] === $me) throw new GwError(400, 'bad_request', 'A task is for somebody else in this conversation.');
        return ['task', $to['account_id']];
    }
    $pkg = $body['package'] ?? null;
    $row = is_string($pkg) && preg_match(PX_PACKAGE_RE, $pkg) ? $db->one('SELECT package_id, used FROM pf_packages WHERE package_id = ? AND conv_id = ? AND account_id = ?', [$pkg, $conv['conv_id'], $me]) : null;
    if (!$row || (int) $row['used'] !== 0) throw new GwError(400, 'bad_request', 'An asset needs its package, sent first.');
    return ['asset', $pkg];
}

/** after the message has its number (same transaction). Returns the accounts that were told already. */
function px_after_message(GwDb $db, string $me, array $conv, int $seq, string $kind, string $ref, int $now): array
{
    if ($kind === 'task') {
        $db->run('INSERT INTO pf_tasks (conv_id, seq, sender, assignee, status, updated_at) VALUES (?, ?, ?, ?, ?, ?)', [$conv['conv_id'], $seq, $me, $ref, 'open', $now]);
        // the person it is for is told every time, not once per stretch of unread messages
        pf_event($db, $ref, 'task', $conv['conv_id'], $now);
        return [$ref];
    }
    if ($kind === 'asset') $db->run('UPDATE pf_packages SET used = 1, seq = ? WHERE package_id = ?', [$seq, $ref]);
    return [];
}

/** a message was deleted by its sender: its task and its package go with it */
function px_message_deleted(GwDb $db, string $convId, int $seq): void
{
    $db->run('DELETE FROM pf_tasks WHERE conv_id = ? AND seq = ?', [$convId, $seq]);
    $db->run('DELETE FROM pf_packages WHERE conv_id = ? AND seq = ?', [$convId, $seq]);
}

/** an account goes (platform.php: pf_forget_account) */
function px_forget_account(GwDb $db, string $accountId): void
{
    $db->run('DELETE FROM pf_tasks WHERE sender = ? OR assignee = ?', [$accountId, $accountId]);
    $db->run('DELETE FROM pf_packages WHERE account_id = ?', [$accountId]);
    $db->run('DELETE FROM pf_listings WHERE account_id = ?', [$accountId]);
    $db->run('DELETE FROM gw_rate WHERE bucket IN (?, ?)', ['px:' . $accountId, 'pl:' . $accountId]);
}

/** packages that were sent but never became a message (the sending stopped half way) */
function px_cleanup(GwDb $db, int $now): int
{
    return $db->run('DELETE FROM pf_packages WHERE used = 0 AND created_at < ?', [$now - 86400000])->rowCount();
}

/* ------------------------------------------------------------------ listings */

function px_plan(GwDb $db, string $accountId): ?string
{
    $r = $db->one('SELECT l.plan FROM pf_accounts a JOIN gw_licences l ON l.licence_id = a.licence_id WHERE a.account_id = ?', [$accountId]);
    return $r ? $r['plan'] : null;
}

/** the automatic check of a public package: base64 of gzip of a JSON package of the known shape, not too large unpacked */
function px_check_listing_body($body): int
{
    $bad = new GwError(400, 'bad_package', 'This is not a package PA Studio made, or it is too large.');
    if (!is_string($body) || strlen($body) < 40 || strlen($body) > PX_PACKAGE_MAX) throw $bad;
    $raw = base64_decode($body, true);
    $json = $raw === false ? false : @gzdecode($raw, PX_UNPACKED_MAX + 1);
    if ($json === false || strlen($json) > PX_UNPACKED_MAX) throw $bad;
    try {
        $d = json_decode($json, true, 64, JSON_THROW_ON_ERROR);
    } catch (JsonException $e) {
        throw $bad;
    }
    if (!is_array($d) || ($d['format'] ?? null) !== 'appbuilder/own-template' || ($d['formatVersion'] ?? null) !== 1 || !is_array($d['tables'] ?? null) || !is_array($d['item'] ?? null)) throw $bad;
    return strlen($json);
}

function px_listing_card(array $r): array
{
    return [
        'id' => $r['listing_id'], 'kind' => $r['kind'], 'name' => $r['name'], 'summary' => $r['summary'], 'bytes' => (int) $r['bytes'], 'installs' => (int) $r['installs'],
        'updatedAt' => pf_iso((int) $r['updated_at']), 'by' => ['handle' => $r['handle'], 'name' => $r['owner_name']],
    ];
}

const PX_LISTING_SELECT = 'SELECT l.listing_id, l.account_id, l.kind, l.name, l.summary, l.bytes, l.installs, l.status, l.updated_at, a.handle, a.name AS owner_name FROM pf_listings l JOIN pf_accounts a ON a.account_id = l.account_id';

/** a listing somebody else may see: listed, of an account in use, and no block between the two */
function px_listing_for(GwDb $db, string $me, string $id): array
{
    $r = preg_match(PX_LISTING_RE, $id) ? $db->one(PX_LISTING_SELECT . ' WHERE l.listing_id = ?', [$id]) : null;
    if (!$r || ($r['account_id'] !== $me && ($r['status'] !== 'listed' || pp_blocked($db, $me, $r['account_id'])))) throw new GwError(404, 'not_found', 'There is no such listing.');
    return $r;
}

function px_listing_fields(array $body, bool $all): array
{
    $out = [];
    if ($all) {
        if (!in_array($body['kind'] ?? null, PX_ASSET_KINDS, true)) throw new GwError(400, 'bad_request', 'kind is one of ' . implode(', ', PX_ASSET_KINDS) . '.');
        $out['kind'] = $body['kind'];
    }
    if ($all || array_key_exists('name', $body)) {
        $name = pf_text($body['name'] ?? null, 100);
        if ($name === null || mb_strlen($name, 'UTF-8') < 2) throw new GwError(400, 'bad_request', 'A listing needs a name of 2 to 100 characters.');
        $out['name'] = $name;
    }
    if ($all || array_key_exists('summary', $body)) {
        $summary = pf_text($body['summary'] ?? '', 300);
        if ($summary === null) throw new GwError(400, 'bad_request', 'The summary is text.');
        $out['summary'] = $summary;
    }
    if ($all || array_key_exists('body', $body)) {
        $out['bytes'] = px_check_listing_body($body['body'] ?? null);
        $out['body'] = $body['body'];
    }
    return $out;
}

function px_words(array $l): string
{
    return mb_substr(mb_strtolower($l['name'] . ' ' . $l['summary'] . ' ' . $l['kind'], 'UTF-8'), 0, 500, 'UTF-8');
}

/* ------------------------------------------------------------------ routes */

/** the calls of this part for an account in use; null when the request is not one of them */
function px_route(GwDb $db, array $config, array $req, int $now, array $device, array $account): ?array
{
    $m = $req['method'];
    $path = $req['path'];
    $me = $account['account_id'];
    $dev = $device['device_id'];
    $brake = function (string $bucket, string $setting) use ($db, $config, $me, $now) {
        if (gw_over_limit($db, $bucket . ':' . $me, (int) $config[$setting], $now)) throw new GwError(429, 'rate_limited', 'Too many requests. Try again in a minute.');
    };

    /* ---- packages of a conversation ---- */
    if ($m === 'POST' && preg_match('#^/v1/pf/conversations/([^/]{1,40})/packages$#', $path, $mm)) {
        $brake('px', 'rate_package');
        $body = gw_json_body($req)['body'] ?? null;
        if (!pc_b64u($body, 40, PX_PACKAGE_MAX)) throw new GwError(400, 'bad_request', 'A sealed package is needed, at most about 650 KB.');
        $id = 'pkg_' . bin2hex(random_bytes(12));
        $db->transaction(function () use ($db, $config, $me, $mm, $body, $id, $now) {
            $conv = pc_mine($db, $me, $mm[1], true);
            if (!pc_open_for($db, $me, $conv)) throw new GwError(403, 'not_connected', 'You cannot share here.');
            if ($conv['kind'] === 'channel' && !in_array(px_plan($db, $me), $config['share_plans'], true)) throw new GwError(403, 'edition_required', 'Your edition shares with a connection, not into a Circle.');
            $held = (int) $db->one('SELECT COALESCE(SUM(bytes), 0) AS n FROM pf_packages WHERE account_id = ?', [$me])['n'];
            if ($held + strlen($body) > (int) $config['package_total_bytes']) throw new GwError(409, 'limit_reached', 'You have shared as much as fits. Delete an earlier shared asset first.');
            $db->run('INSERT INTO pf_packages (package_id, conv_id, account_id, seq, used, bytes, body, created_at) VALUES (?, ?, ?, 0, 0, ?, ?, ?)', [$id, $conv['conv_id'], $me, strlen($body), $body, $now]);
        });
        return [201, ['package' => $id]];
    }

    if ($m === 'GET' && preg_match('#^/v1/pf/packages/([^/]{1,40})$#', $path, $mm)) {
        $brake('px', 'rate_package');
        // a member of its conversation, and only what was shared since they joined
        $r = preg_match(PX_PACKAGE_RE, $mm[1]) ? $db->one(
            'SELECT p.package_id, p.conv_id, p.seq, p.body, a.handle, a.name FROM pf_packages p JOIN pf_conv_members k ON k.conv_id = p.conv_id AND k.account_id = ? JOIN pf_accounts a ON a.account_id = p.account_id WHERE p.package_id = ? AND p.used = 1 AND p.created_at >= k.joined_at',
            [$me, $mm[1]]
        ) : null;
        if (!$r) throw new GwError(404, 'not_found', 'This asset is no longer shared with you.');
        return [200, ['package' => $r['package_id'], 'conversation' => $r['conv_id'], 'seq' => (int) $r['seq'], 'by' => ['handle' => $r['handle'], 'name' => $r['name']], 'body' => $r['body']]];
    }

    /* ---- tasks ---- */
    if ($m === 'POST' && preg_match('#^/v1/pf/conversations/([^/]{1,40})/messages/([0-9]{1,15})/status$#', $path, $mm)) {
        $status = gw_json_body($req)['status'] ?? null;
        if (!in_array($status, PX_STATUSES, true)) throw new GwError(400, 'bad_request', 'status is ' . implode(', ', PX_STATUSES) . '.');
        $out = $db->transaction(function () use ($db, $me, $mm, $status, $now) {
            $conv = pc_mine($db, $me, $mm[1], true);
            if ($conv['kind'] === 'channel' && ci_conv_archived($db, $conv['conv_id'])) throw new GwError(409, 'archived', 'This Circle is archived. Its tasks no longer change.');
            $t = $db->one('SELECT sender, assignee, status FROM pf_tasks WHERE conv_id = ? AND seq = ?', [$conv['conv_id'], (int) $mm[2]]);
            if (!$t || ($t['sender'] !== $me && $t['assignee'] !== $me)) throw new GwError(404, 'not_found', 'There is no such task of yours.');
            // the assignee says how it stands; the sender takes it back or opens it again
            $mine = $t['assignee'] === $me ? ['open', 'done', 'declined'] : ['cancelled', 'open'];
            if (!in_array($status, $mine, true)) throw new GwError(403, 'forbidden', $t['assignee'] === $me ? 'Only the person who gave the task can cancel it.' : 'Only the person the task is for can finish or decline it.');
            if ($t['status'] === 'cancelled' && $t['assignee'] === $me) throw new GwError(409, 'cancelled', 'This task was cancelled.');
            if ($t['status'] !== $status) {
                $db->run('UPDATE pf_tasks SET status = ?, updated_at = ? WHERE conv_id = ? AND seq = ?', [$status, $now, $conv['conv_id'], (int) $mm[2]]);
                pf_event($db, $t['assignee'] === $me ? $t['sender'] : $t['assignee'], 'task', $conv['conv_id'], $now);
            }
            return ['conversation' => $conv['conv_id'], 'seq' => (int) $mm[2], 'status' => $status, 'updatedAt' => pf_iso($now)];
        });
        return [200, $out];
    }

    $one = $m === 'GET' && preg_match('#^/v1/pf/conversations/([^/]{1,40})/tasks$#', $path, $mm) ? pc_mine($db, $me, $mm[1])['conv_id'] : null;
    if ($one !== null || ($path === '/v1/pf/tasks' && $m === 'GET')) {
        // only in conversations I am still in, and nothing from before I joined; of one conversation every task, otherwise the ones for me and from me
        $rows = $db->all(
            'SELECT t.conv_id, t.seq, t.sender, t.assignee, t.status, t.updated_at, g.client_id, g.epoch, g.body, g.at, g.deleted, g.kind, g.ref,'
            . ' s.handle AS s_handle, s.name AS s_name, a.handle AS a_handle, a.name AS a_name'
            . ' FROM pf_tasks t JOIN pf_conv_members k ON k.conv_id = t.conv_id AND k.account_id = ? JOIN pf_messages g ON g.conv_id = t.conv_id AND g.seq = t.seq'
            . ' JOIN pf_accounts s ON s.account_id = t.sender JOIN pf_accounts a ON a.account_id = t.assignee'
            . ' WHERE ' . ($one !== null ? 't.conv_id = ?' : '(t.assignee = ? OR t.sender = ?)') . ' AND g.at >= k.joined_at AND g.deleted = 0 ORDER BY t.updated_at DESC, t.conv_id, t.seq LIMIT 300',
            $one !== null ? [$me, $one] : [$me, $me, $me]
        );
        return [200, ['tasks' => array_map(fn (array $r) => [
            'conversation' => $r['conv_id'], 'seq' => (int) $r['seq'], 'status' => $r['status'], 'updatedAt' => pf_iso((int) $r['updated_at']), 'mine' => $r['assignee'] === $me,
            'from' => ['id' => $r['sender'], 'handle' => $r['s_handle'], 'name' => $r['s_name']], 'to' => ['id' => $r['assignee'], 'handle' => $r['a_handle'], 'name' => $r['a_name']],
            'message' => pc_message_view(['seq' => $r['seq'], 'sender' => $r['sender'], 'client_id' => $r['client_id'], 'epoch' => $r['epoch'], 'body' => $r['body'], 'at' => $r['at'], 'deleted' => $r['deleted'], 'kind' => $r['kind'], 'ref' => $r['ref'], 'task_status' => $r['status']]),
        ], $rows)]];
    }

    /* ---- public listings ---- */
    if ($path !== '/v1/pf/listings' && strncmp($path, '/v1/pf/listings/', 16) !== 0) return null;

    if ($path === '/v1/pf/listings' && $m === 'GET') {
        parse_str((string) parse_url($req['uri'], PHP_URL_QUERY), $q);
        $visible = ' AND l.status = ? AND a.status = ? AND NOT EXISTS (SELECT 1 FROM pf_blocks k WHERE (k.blocker = ? AND k.blocked = l.account_id) OR (k.blocker = l.account_id AND k.blocked = ?))';
        if (array_key_exists('q', $q)) {
            $brake('pl', 'rate_search');
            $text = is_string($q['q']) ? mb_strtolower(trim($q['q']), 'UTF-8') : '';
            if (mb_strlen($text, 'UTF-8') < 2 || mb_strlen($text, 'UTF-8') > 60) return [200, ['listings' => []]];
            $like = '%' . str_replace(['!', '%', '_'], ['!!', '!%', '!_'], $text) . '%';
            $rows = $db->all(PX_LISTING_SELECT . " WHERE l.words LIKE ? ESCAPE '!'" . $visible . ' ORDER BY l.installs DESC, l.name, l.listing_id LIMIT 30', [$like, 'listed', 'active', $me, $me]);
            return [200, ['listings' => array_map('px_listing_card', $rows)]];
        }
        if (array_key_exists('of', $q)) {
            $brake('pl', 'rate_search');
            $found = pp_find($db, $me, $q['of']);
            $rows = $db->all(PX_LISTING_SELECT . ' WHERE l.account_id = ?' . $visible . ' ORDER BY l.name, l.listing_id LIMIT 100', [$found['account']['account_id'], 'listed', 'active', $me, $me]);
            return [200, ['listings' => array_map('px_listing_card', $rows)]];
        }
        $rows = $db->all(PX_LISTING_SELECT . ' WHERE l.account_id = ? ORDER BY l.name, l.listing_id', [$me]);
        return [200, ['listings' => array_map(fn (array $r) => px_listing_card($r) + px_listing_state($db, $r['listing_id'], $r['status']), $rows), 'limit' => (int) ($config['listing_limits'][px_plan($db, $me)] ?? 0)]];
    }

    if ($path === '/v1/pf/listings' && $m === 'POST') {
        gw_computer_only($device);
        $brake('px', 'rate_package');
        $f = px_listing_fields(gw_json_body($req), true);
        $id = 'lst_' . bin2hex(random_bytes(12));
        $db->transaction(function () use ($db, $config, $me, $f, $id, $now) {
            $db->one('SELECT account_id FROM pf_accounts WHERE account_id = ?' . $db->forUpdate(), [$me]);
            $have = (int) $db->one('SELECT COUNT(*) AS n FROM pf_listings WHERE account_id = ?', [$me])['n'];
            if ($have >= (int) ($config['listing_limits'][px_plan($db, $me)] ?? 0)) throw new GwError(409, 'limit_reached', 'Your edition does not allow more public listings. Take one down first.');
            $db->run('INSERT INTO pf_listings (listing_id, account_id, kind, name, summary, words, bytes, body, status, installs, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)',
                [$id, $me, $f['kind'], $f['name'], $f['summary'], px_words($f), $f['bytes'], $f['body'], 'listed', $now, $now]);
        });
        pf_audit($db, $me, $dev, 'listing.create', $id . ' ' . $f['kind'], $now);
        return [201, ['listing' => px_listing_card($db->one(PX_LISTING_SELECT . ' WHERE l.listing_id = ?', [$id])) + ['status' => 'listed']]];
    }

    if (!preg_match('#^/v1/pf/listings/([^/]{1,40})(/[a-z]+)?$#', $path, $mm)) return null;
    $rest = $mm[2] ?? '';

    if ($rest === '/package' && $m === 'GET') {
        $brake('px', 'rate_package');
        $l = px_listing_for($db, $me, $mm[1]);
        if ($l['account_id'] !== $me) $db->run('UPDATE pf_listings SET installs = installs + 1 WHERE listing_id = ?', [$l['listing_id']]);
        return [200, ['listing' => px_listing_card($l), 'body' => $db->one('SELECT body FROM pf_listings WHERE listing_id = ?', [$l['listing_id']])['body']]];
    }
    if ($m !== 'POST') return null;

    if ($rest === '/report') {
        $brake('pl', 'rate_search');
        $l = px_listing_for($db, $me, $mm[1]);
        if ($l['account_id'] === $me) throw new GwError(400, 'bad_request', 'This is your own listing.');
        $reason = pf_text(gw_json_body($req)['reason'] ?? null, 300);
        if ($reason === null || mb_strlen($reason, 'UTF-8') < 5) throw new GwError(400, 'bad_request', 'Say in a few words what is wrong with it.');
        $db->transaction(function () use ($db, $config, $me, $l, $reason, $now) {
            // one report per person and listing; enough different people hide it until somebody of ours has looked
            pm_file($db, $config, $me, 'listing', $l['listing_id'], $l['account_id'], $reason, '', $now);
        });
        return [200, ['ok' => true]];
    }

    // the rest changes my own listing
    $own = preg_match(PX_LISTING_RE, $mm[1]) ? $db->one('SELECT listing_id, kind, name, summary, status FROM pf_listings WHERE listing_id = ? AND account_id = ?', [$mm[1], $me]) : null;
    if (!$own) throw new GwError(404, 'not_found', 'There is no such listing of yours.');
    if ($rest === '/delete') {
        $db->run('DELETE FROM pf_reports WHERE kind = ? AND ref = ?', ['listing', $own['listing_id']]);
        $db->run('DELETE FROM pf_listings WHERE listing_id = ?', [$own['listing_id']]);
        pf_audit($db, $me, $dev, 'listing.delete', $own['listing_id'], $now);
        return [200, ['ok' => true]];
    }
    if ($rest !== '') return null;
    gw_computer_only($device);
    $brake('px', 'rate_package');
    $f = px_listing_fields(gw_json_body($req), false);
    if (!$f) throw new GwError(400, 'bad_request', 'Nothing to change.');
    $l = $f + $own;
    $db->run('UPDATE pf_listings SET name = ?, summary = ?, words = ?, updated_at = ? WHERE listing_id = ?', [$l['name'], $l['summary'], px_words($l), $now, $own['listing_id']]);
    if (isset($f['body'])) $db->run('UPDATE pf_listings SET body = ?, bytes = ? WHERE listing_id = ?', [$f['body'], $f['bytes'], $own['listing_id']]);
    pf_audit($db, $me, $dev, 'listing.update', $own['listing_id'] . ' ' . implode(',', array_keys($f)), $now);
    // a listing hidden by reports stays hidden when its maker changes it: lifting that is ours to do
    return [200, ['listing' => px_listing_card($db->one(PX_LISTING_SELECT . ' WHERE l.listing_id = ?', [$own['listing_id']])) + px_listing_state($db, $own['listing_id'], $own['status'])]];
}

/** where my own listing stands; a hidden one says who hid it: the reports alone, or we after looking (moderation.php) */
function px_listing_state(GwDb $db, string $id, string $status): array
{
    return ['status' => $status] + ($status === 'hidden' && pm_decided($db, 'listing', $id) ? ['decided' => true] : []);
}
