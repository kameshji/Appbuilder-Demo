<?php
/**
 * PA Studio platform, part C4 (docs/plan/personal-community-spec.md, section 6): the Circle. ONE class; every Circle
 * is a row with its own settings, its members and its channels. A channel is a conversation (conversation.php) whose
 * members are the Circle's members, so posting, reading, sealing and deleting are written once, there.
 *
 * Roles: owner (one), admin, member. States of a row in pf_circle_members: member, invited (by a member who may
 * invite), requested (the person asked to join a listed Circle), banned.
 * Who may do what:
 *   everyone with an account     make a Circle (when the plan allows), look for listed Circles, ask to join one
 *   the invited person           accept, decline
 *   a member                     read, write where the channel allows, leave, invite when the Circle lets members
 *   an admin (and the owner)     settings, invite, approve, reject, remove a member, ban, unban, channels
 *   the owner only               make or unmake an admin, remove an admin, hand the Circle over, delete it
 * The owner cannot leave or be removed. Somebody who is not in a private Circle gets the same answer as for a Circle
 * that does not exist.
 * Leaving (or being removed or banned) takes the person out of every channel at once and marks each channel for a
 * new key, so they can open nothing that is written afterwards. Every change leaves a row in pf_audit.
 *
 * An INVITATION CODE lets somebody with an account join without being a connection of anybody: an admin makes it, it
 * is shown once and only its SHA-256 is kept, it ends on a day and after a number of uses, and an admin can end it
 * before. Whoever types it becomes a member, or (when the Circle asks for approval) somebody who asked to join; never
 * past a ban, never past the limits of the Circle's or the person's plan. Trying codes has a brake of its own.
 * An ARCHIVED Circle (the owner archives it and brings it back) is read only: nothing is written in any channel,
 * nobody is invited, let in or joins. Its members still read, and can leave.
 * When somebody JOINS or LEAVES, the owner and the admins get a notice ('member', "joined:<circle>:<handle>" or
 * "left:..."); in a Circle of at most circle_tell_all_max members every member gets it.
 * A channel has a TYPE: 'chat', or 'tasks' (it takes only messages of kind task: share.php, px_check_message).
 *
 *   signed with the device key (changes: the computer only, except accept, decline, request and leave):
 *     GET  /v1/pf/circles                      mine, my invitations, what I asked to join
 *     GET  /v1/pf/circles?q=                   listed Circles by name or description
 *     POST /v1/pf/circles                      { name, about?, visibility?, invite?, approval? }
 *     POST /v1/pf/circles/join                 { code } -> { circle: { id, name }, state: member | requested }   (a phone too)
 *     GET  /v1/pf/circles/{id}                 a member: everything; an invited person or a listed Circle: its card
 *     POST /v1/pf/circles/{id}                 { name?, about?, visibility?, invite?, approval? }
 *     POST /v1/pf/circles/{id}/delete
 *     POST /v1/pf/circles/{id}/invite          { handle } a connection of the caller
 *     POST /v1/pf/circles/{id}/accept | decline | request | leave
 *     POST /v1/pf/circles/{id}/approve | reject | remove | ban | unban   { handle }
 *     POST /v1/pf/circles/{id}/role            { handle, role: admin | member }
 *     POST /v1/pf/circles/{id}/owner           { handle }
 *     POST /v1/pf/circles/{id}/code            { days?, uses? } -> the Circle and, once, { code: { id, code, expiresAt, uses } }
 *     POST /v1/pf/circles/{id}/endcode         { id }
 *     POST /v1/pf/circles/{id}/archive | unarchive          the owner
 *     POST /v1/pf/circles/{id}/channels        { name, post?, type? }
 *     POST /v1/pf/circles/{id}/channels/{conversation}   { name?, post?, archived? }
 */
declare(strict_types=1);
if (!defined('GW')) { http_response_code(404); exit; }

const CI_ID_RE = '/^cir_[0-9a-f]{24}$/';
const CI_CHANNEL_RE = '/^[a-z0-9][a-z0-9-]{0,29}$/';
const CI_CODE_ID_RE = '/^cic_[0-9a-f]{24}$/';
/** the letters of a code: no I, L, O, 0 or 1, so it can be read out and typed by hand */
const CI_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CI_CODE_LENGTH = 20;
const CI_CHANNEL_TYPES = ['chat', 'tasks'];

/** [circles the person may be in, circles the person may own, members of a circle the person owns] by the plan */
function ci_limits(GwDb $db, array $config, string $accountId): array
{
    $r = $db->one('SELECT l.plan FROM pf_accounts a JOIN gw_licences l ON l.licence_id = a.licence_id WHERE a.account_id = ?', [$accountId]);
    $l = $r ? ($config['circle_limits'][$r['plan']] ?? null) : null;
    return is_array($l) && count($l) === 3 ? array_map('intval', array_values($l)) : [0, 0, 0];
}

function ci_gone(): GwError
{
    return new GwError(404, 'not_found', 'There is no such Circle.');
}

function ci_row(GwDb $db, string $id, bool $forUpdate = false): ?array
{
    return preg_match(CI_ID_RE, $id) ? $db->one('SELECT circle_id, name, about, visibility, invite, owner, approval, archived, created_at FROM pf_circles WHERE circle_id = ?' . ($forUpdate ? $db->forUpdate() : ''), [$id]) : null;
}

function ci_member(GwDb $db, string $circleId, string $accountId): ?array
{
    return $db->one('SELECT circle_id, account_id, role, state, by_account, at FROM pf_circle_members WHERE circle_id = ? AND account_id = ?', [$circleId, $accountId]);
}

function ci_is_member(?array $m): bool
{
    return $m !== null && $m['state'] === 'member';
}

function ci_is_admin(?array $m): bool
{
    return ci_is_member($m) && ($m['role'] === 'owner' || $m['role'] === 'admin');
}

/** the Circle and the caller's row in it, for a member; everybody else is told it does not exist */
function ci_mine(GwDb $db, string $me, string $id, bool $forUpdate = false): array
{
    $c = ci_row($db, $id, $forUpdate);
    $m = $c ? ci_member($db, $c['circle_id'], $me) : null;
    if (!ci_is_member($m)) throw ci_gone();
    return [$c, $m];
}

function ci_need_admin(array $m): void
{
    if (!ci_is_admin($m)) throw new GwError(403, 'forbidden', 'Only an admin of this Circle can do this.');
}

function ci_need_owner(array $m): void
{
    if ($m['role'] !== 'owner') throw new GwError(403, 'forbidden', 'Only the owner of this Circle can do this.');
}

function ci_count(GwDb $db, string $circleId, array $states): int
{
    $in = implode(',', array_fill(0, count($states), '?'));
    return (int) $db->one("SELECT COUNT(*) AS n FROM pf_circle_members WHERE circle_id = ? AND state IN ($in)", array_merge([$circleId], $states))['n'];
}

/** the circles the person is in */
function ci_joined(GwDb $db, string $accountId): int
{
    return (int) $db->one('SELECT COUNT(*) AS n FROM pf_circle_members WHERE account_id = ? AND state = ?', [$accountId, 'member'])['n'];
}

/** room for one more person (members and open invitations count), by the owner's plan */
function ci_need_room(GwDb $db, array $config, array $circle): void
{
    if (ci_count($db, $circle['circle_id'], ['member', 'invited']) >= ci_limits($db, $config, $circle['owner'])[2]) throw new GwError(409, 'circle_full', 'This Circle is full.');
}

function ci_need_join_room(GwDb $db, array $config, string $accountId, bool $self): void
{
    if (ci_joined($db, $accountId) >= ci_limits($db, $config, $accountId)[0]) throw new GwError(409, 'limit_reached', $self ? 'Your edition does not allow more Circles. Leave one first.' : 'This person cannot join more Circles.');
}

/** may the caller write in this channel (conversation.php: pc_open_for) */
function ci_can_post(GwDb $db, string $me, array $conv): bool
{
    $ch = $db->one('SELECT h.circle_id, h.post, h.archived, c.archived AS circle_archived FROM pf_channels h JOIN pf_circles c ON c.circle_id = h.circle_id WHERE h.conv_id = ?', [$conv['conv_id']]);
    // an archived channel, and every channel of an archived Circle, is read only
    if (!$ch || (int) $ch['archived'] === 1 || (int) $ch['circle_archived'] === 1) return false;
    $m = ci_member($db, $ch['circle_id'], $me);
    return ci_is_member($m) && ($ch['post'] === 'everyone' || ci_is_admin($m));
}

/** the type of a Circle's channel ('chat' or 'tasks'); null for a conversation that is not a channel (share.php) */
function ci_channel_type(GwDb $db, string $convId): ?string
{
    $r = $db->one('SELECT type FROM pf_channels WHERE conv_id = ?', [$convId]);
    return $r ? (string) $r['type'] : null;
}

/** is this conversation a channel of an archived Circle (share.php: a task there no longer changes) */
function ci_conv_archived(GwDb $db, string $convId): bool
{
    $r = $db->one('SELECT c.archived FROM pf_channels h JOIN pf_circles c ON c.circle_id = h.circle_id WHERE h.conv_id = ?', [$convId]);
    return $r !== null && (int) $r['archived'] === 1;
}

function ci_need_live(array $circle): void
{
    if ((int) $circle['archived'] === 1) throw new GwError(409, 'archived', 'This Circle is archived. Nobody joins it until its owner brings it back.');
}

/**
 * Somebody joined or left (inside the transaction): the owner and the admins are told, and every member when the
 * Circle is small. Never the person themself, never whoever did it ($skip).
 */
function ci_tell(GwDb $db, array $config, string $circleId, string $what, string $who, array $skip, int $now): void
{
    $h = $db->one('SELECT handle FROM pf_accounts WHERE account_id = ?', [$who]);
    $all = ci_count($db, $circleId, ['member']) <= (int) $config['circle_tell_all_max'];
    foreach ($db->all('SELECT account_id, role FROM pf_circle_members WHERE circle_id = ? AND state = ?', [$circleId, 'member']) as $m) {
        if ($m['account_id'] === $who || in_array($m['account_id'], $skip, true) || (!$all && $m['role'] === 'member')) continue;
        pf_event($db, $m['account_id'], 'member', $what . ':' . $circleId . ':' . ($h['handle'] ?? ''), $now);
    }
}

/** a new code as it is shown, once: 20 letters and digits in groups of five (about 99 bits) */
function ci_new_code(): string
{
    $c = '';
    for ($i = 0; $i < CI_CODE_LENGTH; $i++) $c .= CI_CODE_ALPHABET[random_int(0, strlen(CI_CODE_ALPHABET) - 1)];
    return implode('-', str_split($c, 5));
}

/** what is kept of a code, from what somebody typed (spaces, hyphens and small letters do not matter); null when it cannot be one */
function ci_code_hash($typed): ?string
{
    $c = is_string($typed) && strlen($typed) <= 60 ? strtoupper((string) preg_replace('/[\s-]+/', '', $typed)) : '';
    return strlen($c) === CI_CODE_LENGTH && strspn($c, CI_CODE_ALPHABET) === CI_CODE_LENGTH ? hash('sha256', $c) : null;
}

/** the codes of a Circle that still work: never the code itself, which the gateway does not have */
function ci_codes(GwDb $db, string $circleId, int $now): array
{
    $rows = $db->all(
        'SELECT k.code_id, k.expires_at, k.uses, k.used, k.created_at, a.handle, a.name FROM pf_circle_codes k LEFT JOIN pf_accounts a ON a.account_id = k.by_account'
        . ' WHERE k.circle_id = ? AND k.ended = 0 AND k.expires_at > ? AND k.used < k.uses ORDER BY k.created_at, k.code_id',
        [$circleId, $now]
    );
    return array_map(fn (array $r) => [
        'id' => $r['code_id'], 'createdAt' => pf_iso((int) $r['created_at']), 'expiresAt' => pf_iso((int) $r['expires_at']), 'uses' => (int) $r['uses'], 'used' => (int) $r['used'],
        'by' => $r['handle'] !== null ? ['handle' => $r['handle'], 'name' => $r['name']] : null,
    ], $rows);
}

/** a person becomes a member: the row, and a place in every channel from now on */
function ci_join(GwDb $db, string $circleId, string $accountId, string $role, string $by, int $now): void
{
    $db->run('DELETE FROM pf_circle_members WHERE circle_id = ? AND account_id = ?', [$circleId, $accountId]);
    $db->run('INSERT INTO pf_circle_members (circle_id, account_id, role, state, by_account, at) VALUES (?, ?, ?, ?, ?, ?)', [$circleId, $accountId, $role, 'member', $by, $now]);
    foreach ($db->all('SELECT conv_id, last_seq FROM pf_conversations WHERE circle_id = ?', [$circleId]) as $c) {
        $db->run('INSERT INTO pf_conv_members (conv_id, account_id, read_seq, notified, joined_at) VALUES (?, ?, ?, 0, ?)', [$c['conv_id'], $accountId, (int) $c['last_seq'], $now]);
    }
}

/** a member goes: out of every channel at once, and every channel that has a key needs a new one */
function ci_drop(GwDb $db, string $circleId, string $accountId): void
{
    $devices = array_column($db->all('SELECT d.device_id FROM gw_devices d JOIN pf_accounts a ON a.licence_id = d.licence_id WHERE a.account_id = ?', [$accountId]), 'device_id');
    foreach ($db->all('SELECT conv_id FROM pf_conversations WHERE circle_id = ?', [$circleId]) as $c) {
        $db->run('DELETE FROM pf_conv_members WHERE conv_id = ? AND account_id = ?', [$c['conv_id'], $accountId]);
        // the sealed keys their devices were given go too
        foreach ($devices as $d) $db->run('DELETE FROM pf_conv_keys WHERE conv_id = ? AND device_id = ?', [$c['conv_id'], $d]);
    }
    $db->run('UPDATE pf_conversations SET rekey = 1 WHERE circle_id = ? AND epoch > 0', [$circleId]);
}

function ci_new_channel(GwDb $db, string $circleId, string $name, string $post, int $now, string $type = 'chat'): string
{
    $id = 'cnv_' . bin2hex(random_bytes(12));
    $db->run('INSERT INTO pf_conversations (conv_id, kind, pair, circle_id, epoch, rekey, last_seq, last_at, created_at) VALUES (?, ?, NULL, ?, 0, 0, 0, ?, ?)', [$id, 'channel', $circleId, $now, $now]);
    $db->run('INSERT INTO pf_channels (conv_id, circle_id, name, post, type, archived, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)', [$id, $circleId, $name, $post, $type, $now]);
    foreach ($db->all('SELECT account_id FROM pf_circle_members WHERE circle_id = ? AND state = ?', [$circleId, 'member']) as $m) {
        $db->run('INSERT INTO pf_conv_members (conv_id, account_id, read_seq, notified, joined_at) VALUES (?, ?, 0, 0, ?)', [$id, $m['account_id'], $now]);
    }
    return $id;
}

/** the whole Circle goes: its channels with everything in them, its members */
function ci_delete(GwDb $db, string $circleId): void
{
    foreach ($db->all('SELECT conv_id FROM pf_conversations WHERE circle_id = ?', [$circleId]) as $c) {
        foreach (['pf_messages', 'pf_tasks', 'pf_packages', 'pf_conv_keys', 'pf_conv_members', 'pf_channels', 'pf_conversations'] as $t) $db->run("DELETE FROM $t WHERE conv_id = ?", [$c['conv_id']]);
    }
    $db->run('DELETE FROM pf_circle_members WHERE circle_id = ?', [$circleId]);
    $db->run('DELETE FROM pf_circle_codes WHERE circle_id = ?', [$circleId]);
    $db->run('DELETE FROM pf_circles WHERE circle_id = ?', [$circleId]);
}

/** an account goes (platform.php: pf_forget_account): out of its Circles; one it owns goes to the longest-standing admin, else member, else it ends */
function ci_forget_account(GwDb $db, string $accountId): void
{
    foreach ($db->all('SELECT circle_id, role, state FROM pf_circle_members WHERE account_id = ?', [$accountId]) as $r) {
        if ($r['state'] === 'member') ci_drop($db, $r['circle_id'], $accountId);
        $db->run('DELETE FROM pf_circle_members WHERE circle_id = ? AND account_id = ?', [$r['circle_id'], $accountId]);
        if ($r['role'] !== 'owner') continue;
        $next = $db->one('SELECT account_id FROM pf_circle_members WHERE circle_id = ? AND state = ? ORDER BY CASE WHEN role = ? THEN 0 ELSE 1 END, at, account_id LIMIT 1', [$r['circle_id'], 'member', 'admin']);
        if (!$next) { ci_delete($db, $r['circle_id']); continue; }
        $db->run('UPDATE pf_circle_members SET role = ? WHERE circle_id = ? AND account_id = ?', ['owner', $r['circle_id'], $next['account_id']]);
        $db->run('UPDATE pf_circles SET owner = ? WHERE circle_id = ?', [$next['account_id'], $r['circle_id']]);
    }
    $db->run('DELETE FROM gw_rate WHERE bucket IN (?, ?)', ['ci:' . $accountId, 'cc:' . $accountId]);
}

/** what anybody who may see the Circle sees */
function ci_card(GwDb $db, array $c): array
{
    return ['id' => $c['circle_id'], 'name' => $c['name'], 'about' => $c['about'], 'visibility' => $c['visibility'], 'archived' => (int) ($c['archived'] ?? 0) === 1, 'members' => ci_count($db, $c['circle_id'], ['member'])];
}

function ci_people(GwDb $db, string $circleId, string $state): array
{
    $rows = $db->all(
        'SELECT a.account_id, a.handle, a.name, a.headline, m.role, m.at FROM pf_circle_members m JOIN pf_accounts a ON a.account_id = m.account_id WHERE m.circle_id = ? AND m.state = ?'
        . ' ORDER BY CASE m.role WHEN ? THEN 0 WHEN ? THEN 1 ELSE 2 END, a.name, a.handle LIMIT 500',
        [$circleId, $state, 'owner', 'admin']
    );
    return array_map(fn (array $r) => ['id' => $r['account_id'], 'handle' => $r['handle'], 'name' => $r['name'], 'headline' => $r['headline'], 'role' => $r['role'], 'since' => pf_iso((int) $r['at'])], $rows);
}

function ci_channels(GwDb $db, string $circleId, string $me, bool $admin, bool $frozen = false): array
{
    $rows = $db->all(
        'SELECT h.conv_id, h.name, h.post, h.type, h.archived, c.last_seq, c.last_at, m.read_seq FROM pf_channels h JOIN pf_conversations c ON c.conv_id = h.conv_id'
        . ' JOIN pf_conv_members m ON m.conv_id = h.conv_id AND m.account_id = ? WHERE h.circle_id = ? ORDER BY h.created_at, h.conv_id',
        [$me, $circleId]
    );
    return array_map(fn (array $r) => [
        'id' => $r['conv_id'], 'name' => $r['name'], 'post' => $r['post'], 'type' => $r['type'], 'archived' => (int) $r['archived'] === 1,
        'lastSeq' => (int) $r['last_seq'], 'readSeq' => (int) $r['read_seq'], 'unread' => max(0, (int) $r['last_seq'] - (int) $r['read_seq']), 'lastAt' => pf_iso((int) $r['last_at']),
        'open' => !$frozen && (int) $r['archived'] === 0 && ($r['post'] === 'everyone' || $admin),
    ], $rows);
}

/** everything a member sees */
function ci_view(GwDb $db, array $config, array $c, array $m): array
{
    $admin = ci_is_admin($m);
    $frozen = (int) $c['archived'] === 1;
    $out = ci_card($db, $c) + [
        'invite' => $c['invite'], 'approval' => (int) $c['approval'] === 1, 'createdAt' => pf_iso((int) $c['created_at']), 'memberLimit' => ci_limits($db, $config, $c['owner'])[2],
        'me' => ['state' => 'member', 'role' => $m['role'], 'canInvite' => !$frozen && ($admin || $c['invite'] === 'members')],
        'people' => ci_people($db, $c['circle_id'], 'member'),
        'channels' => ci_channels($db, $c['circle_id'], $m['account_id'], $admin, $frozen),
    ];
    if ($admin) $out += ['codes' => ci_codes($db, $c['circle_id'], (int) round(microtime(true) * 1000)), 'invited' => ci_people($db, $c['circle_id'], 'invited'), 'requested' => ci_people($db, $c['circle_id'], 'requested'), 'banned' => ci_people($db, $c['circle_id'], 'banned')];
    return $out;
}

/** the row of somebody in this Circle, by handle (members see each other whatever their profile says) */
function ci_target(GwDb $db, string $circleId, $handle): array
{
    $h = is_string($handle) ? strtolower(ltrim(trim($handle), '@')) : '';
    $r = preg_match(PF_HANDLE_RE, $h) ? $db->one(
        'SELECT m.circle_id, m.account_id, m.role, m.state, m.by_account, m.at, a.handle FROM pf_accounts a JOIN pf_circle_members m ON m.account_id = a.account_id AND m.circle_id = ? WHERE a.handle = ?',
        [$circleId, $h]
    ) : null;
    if (!$r) throw new GwError(404, 'not_found', 'There is no such person in this Circle.');
    return $r;
}

/** name, about, visibility and who may invite, from a request body; `all`: a new Circle (what is left out gets its default) */
function ci_settings(array $body, bool $all): array
{
    $bad = fn (string $m) => new GwError(400, 'bad_request', $m);
    $out = [];
    if ($all || array_key_exists('name', $body)) {
        $name = pf_text($body['name'] ?? null, 60);
        if ($name === null || mb_strlen($name, 'UTF-8') < 2) throw $bad('A Circle needs a name of 2 to 60 characters.');
        $out['name'] = $name;
    }
    if ($all || array_key_exists('about', $body)) {
        $about = pf_text($body['about'] ?? '', 300);
        if ($about === null) throw $bad('The description is text.');
        $out['about'] = $about;
    }
    foreach (['visibility' => ['private', 'listed'], 'invite' => ['admins', 'members']] as $k => $values) {
        if (!$all && !array_key_exists($k, $body)) continue;
        $v = $body[$k] ?? $values[0];
        if (!in_array($v, $values, true)) throw $bad("$k is " . implode(' or ', $values) . '.');
        $out[$k] = $v;
    }
    // whoever joins with a code waits for an admin
    if ($all || array_key_exists('approval', $body)) {
        $v = $body['approval'] ?? false;
        if (!is_bool($v)) throw $bad('approval is true or false.');
        $out['approval'] = $v ? 1 : 0;
    }
    return $out;
}

/** the text a listed Circle is found by; nothing for a private one */
function ci_words(array $c): string
{
    return $c['visibility'] === 'listed' ? mb_substr(mb_strtolower($c['name'] . ' ' . $c['about'], 'UTF-8'), 0, 500, 'UTF-8') : '';
}

function ci_channel_fields(array $body, bool $all): array
{
    $out = [];
    if ($all || array_key_exists('name', $body)) {
        $name = is_string($body['name'] ?? null) ? strtolower(trim($body['name'])) : '';
        if (!preg_match(CI_CHANNEL_RE, $name)) throw new GwError(400, 'bad_request', 'A channel name is 1 to 30 small letters, digits and -.');
        $out['name'] = $name;
    }
    if ($all || array_key_exists('post', $body)) {
        $post = $body['post'] ?? 'everyone';
        if (!in_array($post, ['everyone', 'admins'], true)) throw new GwError(400, 'bad_request', 'post is everyone or admins.');
        $out['post'] = $post;
    }
    if ($all) {
        $type = $body['type'] ?? 'chat';
        if (!in_array($type, CI_CHANNEL_TYPES, true)) throw new GwError(400, 'bad_request', 'type is chat or tasks.');
        $out['type'] = $type;
    } elseif (array_key_exists('type', $body)) {
        throw new GwError(400, 'bad_request', 'The type of a channel is chosen when it is made.');
    }
    if (!$all && array_key_exists('archived', $body)) {
        if (!is_bool($body['archived'])) throw new GwError(400, 'bad_request', 'archived is true or false.');
        $out['archived'] = $body['archived'] ? 1 : 0;
    }
    return $out;
}

/** the Circle calls of an account in use; null when the request is not one of them */
function ci_route(GwDb $db, array $config, array $req, int $now, array $device, array $account): ?array
{
    $m = $req['method'];
    $path = $req['path'];
    if ($path !== '/v1/pf/circles' && strncmp($path, '/v1/pf/circles/', 15) !== 0) return null;
    $me = $account['account_id'];
    $dev = $device['device_id'];
    $audit = fn (string $action, string $detail) => pf_audit($db, $me, $dev, $action, $detail, $now);
    $brake = function () use ($db, $config, $me, $now) {
        if (gw_over_limit($db, 'ci:' . $me, (int) $config['rate_circle'], $now)) throw new GwError(429, 'rate_limited', 'Too many changes. Try again in a minute.');
    };

    if ($path === '/v1/pf/circles' && $m === 'GET') {
        parse_str((string) parse_url($req['uri'], PHP_URL_QUERY), $q);
        if (array_key_exists('q', $q)) {
            if (gw_over_limit($db, 'cs:' . $me, (int) $config['rate_search'], $now)) throw new GwError(429, 'rate_limited', 'Too many searches. Try again in a minute.');
            $text = is_string($q['q']) ? mb_strtolower(trim($q['q']), 'UTF-8') : '';
            if (mb_strlen($text, 'UTF-8') < 2 || mb_strlen($text, 'UTF-8') > 60) return [200, ['circles' => []]];
            $like = '%' . str_replace(['!', '%', '_'], ['!!', '!%', '!_'], $text) . '%';
            $rows = $db->all(
                'SELECT c.circle_id, c.name, c.about, c.visibility, c.archived, k.state FROM pf_circles c LEFT JOIN pf_circle_members k ON k.circle_id = c.circle_id AND k.account_id = ?'
                . " WHERE c.visibility = ? AND c.archived = 0 AND c.words LIKE ? ESCAPE '!' AND (k.state IS NULL OR k.state <> ?) ORDER BY c.name, c.circle_id LIMIT 30",
                [$me, 'listed', $like, 'banned']
            );
            return [200, ['circles' => array_map(fn (array $r) => ci_card($db, $r) + ['state' => $r['state']], $rows)]];
        }
        $rows = $db->all(
            'SELECT c.circle_id, c.name, c.about, c.visibility, c.archived, k.role, k.state, b.handle AS by_handle, b.name AS by_name,'
            . ' (SELECT COALESCE(SUM(v.last_seq - cm.read_seq), 0) FROM pf_conversations v JOIN pf_conv_members cm ON cm.conv_id = v.conv_id AND cm.account_id = k.account_id WHERE v.circle_id = c.circle_id) AS unread'
            . ' FROM pf_circle_members k JOIN pf_circles c ON c.circle_id = k.circle_id LEFT JOIN pf_accounts b ON b.account_id = k.by_account'
            . ' WHERE k.account_id = ? AND k.state <> ? ORDER BY c.name, c.circle_id LIMIT 300',
            [$me, 'banned']
        );
        $out = ['circles' => [], 'invitations' => [], 'requests' => []];
        foreach ($rows as $r) {
            $card = ci_card($db, $r);
            if ($r['state'] === 'member') $out['circles'][] = $card + ['role' => $r['role'], 'unread' => max(0, (int) $r['unread'])];
            elseif ($r['state'] === 'invited') $out['invitations'][] = $card + ['by' => $r['by_handle'] !== null ? ['handle' => $r['by_handle'], 'name' => $r['by_name']] : null];
            else $out['requests'][] = $card;
        }
        $l = ci_limits($db, $config, $me);
        return [200, $out + ['limits' => ['join' => $l[0], 'own' => $l[1], 'members' => $l[2]]]];
    }

    if ($path === '/v1/pf/circles' && $m === 'POST') {
        gw_computer_only($device);
        $brake();
        $s = ci_settings(gw_json_body($req), true);
        $id = 'cir_' . bin2hex(random_bytes(12));
        $db->transaction(function () use ($db, $config, $me, $id, $s, $now) {
            // one at a time per person, so two at once cannot both pass the count
            $db->one('SELECT account_id FROM pf_accounts WHERE account_id = ?' . $db->forUpdate(), [$me]);
            $l = ci_limits($db, $config, $me);
            $own = (int) $db->one('SELECT COUNT(*) AS n FROM pf_circles WHERE owner = ?', [$me])['n'];
            if ($own >= $l[1]) throw new GwError(403, 'edition_required', $l[1] === 0 ? 'Your edition cannot make a Circle. You can join Circles you are invited to.' : 'Your edition does not allow more Circles of your own.');
            ci_need_join_room($db, $config, $me, true);
            $db->run('INSERT INTO pf_circles (circle_id, name, about, visibility, invite, owner, words, approval, archived, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)', [$id, $s['name'], $s['about'], $s['visibility'], $s['invite'], $me, ci_words($s), $s['approval'], $now]);
            ci_join($db, $id, $me, 'owner', $me, $now);
            ci_new_channel($db, $id, 'general', 'everyone', $now);
        });
        $audit('circle.create', $id);
        [$c, $mine] = ci_mine($db, $me, $id);
        return [201, ['circle' => ci_view($db, $config, $c, $mine)]];
    }

    /* ---- joining with a code (a phone too): the code names the Circle ---- */
    if ($path === '/v1/pf/circles/join' && $m === 'POST') {
        // the brake on trying codes: every try counts, a good one too
        if (gw_over_limit($db, 'cc:' . $me, (int) $config['rate_circle_code'], $now)) throw new GwError(429, 'rate_limited', 'Too many tries. Try again in a minute.');
        $bad = new GwError(404, 'bad_code', 'This code is not valid, or it has ended.');
        $hash = ci_code_hash(gw_json_body($req)['code'] ?? null);
        if ($hash === null) throw $bad;
        $out = $db->transaction(function () use ($db, $config, $me, $hash, $bad, $now) {
            $found = $db->one('SELECT code_id, circle_id FROM pf_circle_codes WHERE hash = ?', [$hash]);
            $c = $found ? ci_row($db, $found['circle_id'], true) : null;
            // read again once the Circle is held, so two people at once cannot both take the last use
            $k = $c ? $db->one('SELECT code_id, by_account, expires_at, uses, used, ended FROM pf_circle_codes WHERE code_id = ?', [$found['code_id']]) : null;
            if (!$k || (int) $k['ended'] === 1 || (int) $k['expires_at'] <= $now || (int) $k['used'] >= (int) $k['uses']) throw $bad;
            $id = $c['circle_id'];
            $state = ci_member($db, $id, $me)['state'] ?? null;
            // never past a ban, and a banned person is not told that the code was a good one
            if ($state === 'banned') throw $bad;
            if ($state === 'member' || $state === 'requested') throw new GwError(409, 'already', $state === 'member' ? 'You are in this Circle.' : 'You have asked already. An admin has to let you in.');
            ci_need_live($c);
            ci_need_join_room($db, $config, $me, true);
            // somebody who is invited has their place already
            if ($state !== 'invited') ci_need_room($db, $config, $c);
            $db->run('UPDATE pf_circle_codes SET used = used + 1 WHERE code_id = ?', [$k['code_id']]);
            if ((int) $c['approval'] === 1 && $state !== 'invited') {
                // by_account: whoever made the code (a request somebody sent to a listed Circle carries their own account)
                $db->run('INSERT INTO pf_circle_members (circle_id, account_id, role, state, by_account, at) VALUES (?, ?, ?, ?, ?, ?)', [$id, $me, 'member', 'requested', $k['by_account'], $now]);
                pf_event($db, $c['owner'], 'invite', $id, $now);
                return [$c, 'requested', $k['code_id']];
            }
            ci_join($db, $id, $me, 'member', $k['by_account'], $now);
            ci_tell($db, $config, $id, 'joined', $me, [], $now);
            return [$c, 'member', $k['code_id']];
        });
        $audit('circle.code.join', $out[0]['circle_id'] . ' ' . $out[2] . ' ' . $out[1]);
        return [200, ['circle' => ['id' => $out[0]['circle_id'], 'name' => $out[0]['name']], 'state' => $out[1]]];
    }

    if (!preg_match('#^/v1/pf/circles/([^/]{1,40})(/.*)?$#', $path, $mm)) return null;
    $id = $mm[1];
    $rest = $mm[2] ?? '';

    if ($rest === '' && $m === 'GET') {
        $c = ci_row($db, $id);
        $mine = $c ? ci_member($db, $c['circle_id'], $me) : null;
        if (ci_is_member($mine)) return [200, ['circle' => ci_view($db, $config, $c, $mine)]];
        $state = $mine['state'] ?? null;
        // not in it: an invited person, and anybody for a listed Circle, see its card; a banned person sees nothing
        // (somebody who asked with a code waits in a private Circle too)
        if (!$c || $state === 'banned' || ($state !== 'invited' && $state !== 'requested' && $c['visibility'] !== 'listed')) throw ci_gone();
        return [200, ['circle' => ci_card($db, $c) + ['me' => ['state' => $state]]]];
    }
    if ($m !== 'POST') return null;
    $body = gw_json_body($req);
    $handle = $body['handle'] ?? null;

    /* ---- what somebody who is not (yet) a member does ---- */
    if ($rest === '/accept' || $rest === '/decline' || $rest === '/request') {
        $brake();
        $db->transaction(function () use ($db, $config, $me, $id, $rest, $now) {
            $c = ci_row($db, $id, true);
            $mine = $c ? ci_member($db, $c['circle_id'], $me) : null;
            $state = $mine['state'] ?? null;
            if ($rest === '/request') {
                if (!$c || $c['visibility'] !== 'listed' || $state === 'banned') throw ci_gone();
                if ($state !== null) throw new GwError(409, 'already', $state === 'member' ? 'You are in this Circle.' : ($state === 'invited' ? 'You are invited: accept the invitation.' : 'You have asked already.'));
                ci_need_live($c);
                ci_need_join_room($db, $config, $me, true);
                $db->run('INSERT INTO pf_circle_members (circle_id, account_id, role, state, by_account, at) VALUES (?, ?, ?, ?, ?, ?)', [$id, $me, 'member', 'requested', $me, $now]);
                pf_event($db, $c['owner'], 'invite', $id, $now);
                return;
            }
            if ($rest === '/decline') {
                if ($state !== 'invited' && $state !== 'requested') throw ci_gone();
                $db->run('DELETE FROM pf_circle_members WHERE circle_id = ? AND account_id = ?', [$id, $me]);
                return;
            }
            if ($state !== 'invited') throw ci_gone();
            ci_need_live($c);
            ci_need_join_room($db, $config, $me, true);
            ci_join($db, $id, $me, 'member', $mine['by_account'], $now);
            ci_tell($db, $config, $id, 'joined', $me, [], $now);
        });
        $audit('circle' . str_replace('/', '.', $rest), $id);
        return [200, ['ok' => true]];
    }

    if ($rest === '/leave') {
        // (an archived Circle can still be left)
        $db->transaction(function () use ($db, $config, $me, $id, $now) {
            [, $mine] = ci_mine($db, $me, $id, true);
            if ($mine['role'] === 'owner') throw new GwError(409, 'owner_stays', 'Hand the Circle over to somebody, or delete it.');
            ci_drop($db, $id, $me);
            $db->run('DELETE FROM pf_circle_members WHERE circle_id = ? AND account_id = ?', [$id, $me]);
            ci_tell($db, $config, $id, 'left', $me, [], $now);
        });
        $audit('circle.leave', $id);
        return [200, ['ok' => true]];
    }

    /* ---- everything else changes the Circle: on the computer ---- */
    $channel = preg_match('#^/channels/(cnv_[0-9a-f]{24})$#', $rest, $cm) ? $cm[1] : null;
    if ($channel === null && !in_array($rest, ['', '/delete', '/invite', '/approve', '/reject', '/remove', '/ban', '/unban', '/role', '/owner', '/channels', '/code', '/endcode', '/archive', '/unarchive'], true)) return null;
    gw_computer_only($device);
    $brake();

    $made = null; // a new code, as it is shown this once
    $out = $db->transaction(function () use ($db, $config, $me, $id, $rest, $channel, $body, $handle, $now, &$made) {
        [$c, $mine] = ci_mine($db, $me, $id, true);

        if ($rest === '/archive' || $rest === '/unarchive') {
            ci_need_owner($mine);
            $to = $rest === '/archive' ? 1 : 0;
            if ((int) $c['archived'] === $to) throw new GwError(409, 'already', $to ? 'This Circle is archived already.' : 'This Circle is not archived.');
            $db->run('UPDATE pf_circles SET archived = ? WHERE circle_id = ?', [$to, $id]);
            return $to ? 'archived' : 'in use';
        }
        if ($rest === '/code') {
            ci_need_admin($mine);
            ci_need_live($c);
            $days = $body['days'] ?? 7;
            $uses = $body['uses'] ?? 25;
            if (!is_int($days) || $days < 1 || $days > 30) throw new GwError(400, 'bad_request', 'A code lasts 1 to 30 days.');
            if (!is_int($uses) || $uses < 1 || $uses > 100) throw new GwError(400, 'bad_request', 'A code is for 1 to 100 people.');
            // codes that no longer work are not kept
            $db->run('DELETE FROM pf_circle_codes WHERE circle_id = ? AND (ended = 1 OR expires_at <= ? OR used >= uses)', [$id, $now]);
            if (count(ci_codes($db, $id, $now)) >= (int) $config['circle_codes_max']) throw new GwError(409, 'limit_reached', 'This Circle has as many open codes as it can have. End one first.');
            $code = ci_new_code();
            $codeId = 'cic_' . bin2hex(random_bytes(12));
            $db->run('INSERT INTO pf_circle_codes (code_id, circle_id, hash, by_account, expires_at, uses, used, ended, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?)', [$codeId, $id, ci_code_hash($code), $me, $now + $days * 86400000, $uses, $now]);
            $made = ['id' => $codeId, 'code' => $code, 'expiresAt' => pf_iso($now + $days * 86400000), 'uses' => $uses];
            return "code $codeId $days $uses";
        }
        if ($rest === '/endcode') {
            ci_need_admin($mine);
            $codeId = $body['id'] ?? null;
            if (!is_string($codeId) || !preg_match(CI_CODE_ID_RE, $codeId) || $db->run('UPDATE pf_circle_codes SET ended = 1 WHERE code_id = ? AND circle_id = ? AND ended = 0', [$codeId, $id])->rowCount() !== 1) throw new GwError(404, 'not_found', 'There is no such open code.');
            return "endcode $codeId";
        }

        if ($rest === '') {
            ci_need_admin($mine);
            $s = ci_settings($body, false);
            if (!$s) throw new GwError(400, 'bad_request', 'Nothing to change.');
            $c = $s + $c;
            $db->run('UPDATE pf_circles SET name = ?, about = ?, visibility = ?, invite = ?, approval = ?, words = ? WHERE circle_id = ?', [$c['name'], $c['about'], $c['visibility'], $c['invite'], (int) $c['approval'], ci_words($c), $id]);
            // private again: nobody who found it listed waits to be let in (somebody who came with a code still does)
            if ($c['visibility'] === 'private') $db->run('DELETE FROM pf_circle_members WHERE circle_id = ? AND state = ? AND by_account = account_id', [$id, 'requested']);
            return implode(',', array_keys($s));
        }
        if ($rest === '/delete') {
            ci_need_owner($mine);
            ci_delete($db, $id);
            return 'gone';
        }
        if ($rest === '/invite') {
            if (!ci_is_admin($mine) && $c['invite'] !== 'members') throw new GwError(403, 'forbidden', 'Only an admin of this Circle can invite.');
            $found = pp_find($db, $me, $handle);
            if ($found['relation'] !== 'connected') throw new GwError(403, 'not_connected', 'You can invite people you are connected with.');
            $other = $found['account']['account_id'];
            $state = ci_member($db, $id, $other)['state'] ?? null;
            if ($state === 'member' || $state === 'invited') throw new GwError(409, 'already', $state === 'member' ? 'This person is in the Circle.' : 'This person is invited already.');
            if ($state === 'banned') throw new GwError(409, 'banned', 'This person is banned from the Circle. An admin can lift the ban.');
            ci_need_live($c);
            ci_need_room($db, $config, $c);
            if ($state === 'requested' && ci_is_admin($mine)) {
                // they asked already: an admin's invitation lets them in
                ci_need_join_room($db, $config, $other, false);
                ci_join($db, $id, $other, 'member', $me, $now);
                ci_tell($db, $config, $id, 'joined', $other, [$me], $now);
            } else {
                $db->run('DELETE FROM pf_circle_members WHERE circle_id = ? AND account_id = ?', [$id, $other]);
                $db->run('INSERT INTO pf_circle_members (circle_id, account_id, role, state, by_account, at) VALUES (?, ?, ?, ?, ?, ?)', [$id, $other, 'member', 'invited', $me, $now]);
            }
            pf_event($db, $other, 'invite', $id, $now);
            return 'invite ' . $other;
        }
        if ($rest === '/channels') {
            ci_need_admin($mine);
            $f = ci_channel_fields($body, true);
            $n = (int) $db->one('SELECT COUNT(*) AS n FROM pf_channels WHERE circle_id = ?', [$id])['n'];
            if ($n >= (int) $config['circle_channels_max']) throw new GwError(409, 'limit_reached', 'This Circle has as many channels as it can have.');
            if ($db->one('SELECT conv_id FROM pf_channels WHERE circle_id = ? AND name = ?', [$id, $f['name']])) throw new GwError(409, 'already', 'There is a channel with this name.');
            return 'channel ' . ci_new_channel($db, $id, $f['name'], $f['post'], $now, $f['type']) . ' ' . $f['type'];
        }
        if ($channel !== null) {
            ci_need_admin($mine);
            $ch = $db->one('SELECT conv_id, name, post, archived FROM pf_channels WHERE conv_id = ? AND circle_id = ?', [$channel, $id]);
            if (!$ch) throw new GwError(404, 'not_found', 'There is no such channel.');
            $f = ci_channel_fields($body, false);
            if (!$f) throw new GwError(400, 'bad_request', 'Nothing to change.');
            if (isset($f['name']) && $f['name'] !== $ch['name'] && $db->one('SELECT conv_id FROM pf_channels WHERE circle_id = ? AND name = ?', [$id, $f['name']])) throw new GwError(409, 'already', 'There is a channel with this name.');
            $ch = $f + $ch;
            $db->run('UPDATE pf_channels SET name = ?, post = ?, archived = ? WHERE conv_id = ?', [$ch['name'], $ch['post'], (int) $ch['archived'], $channel]);
            return 'channel ' . $channel . ' ' . implode(',', array_keys($f));
        }

        // the rest is about one person in the Circle
        if ($rest === '/role' || $rest === '/owner') ci_need_owner($mine); else ci_need_admin($mine);
        $t = ci_target($db, $id, $handle);
        $other = $t['account_id'];
        if ($rest === '/role' || $rest === '/owner') {
            if ($t['state'] !== 'member' || $other === $me) throw new GwError(404, 'not_found', 'There is no such member.');
            if ($rest === '/role') {
                $role = $body['role'] ?? null;
                if ($role !== 'admin' && $role !== 'member') throw new GwError(400, 'bad_request', 'role is admin or member.');
                $db->run('UPDATE pf_circle_members SET role = ? WHERE circle_id = ? AND account_id = ?', [$role, $id, $other]);
                return "role $other $role";
            }
            // the new owner's plan must allow one more Circle of their own, with this many people
            $l = ci_limits($db, $config, $other);
            $own = (int) $db->one('SELECT COUNT(*) AS n FROM pf_circles WHERE owner = ?', [$other])['n'];
            if ($own >= $l[1] || ci_count($db, $id, ['member', 'invited']) > $l[2]) throw new GwError(409, 'limit_reached', 'This person\'s edition cannot own this Circle.');
            $db->run('UPDATE pf_circle_members SET role = ? WHERE circle_id = ? AND account_id = ?', ['admin', $id, $me]);
            $db->run('UPDATE pf_circle_members SET role = ? WHERE circle_id = ? AND account_id = ?', ['owner', $id, $other]);
            $db->run('UPDATE pf_circles SET owner = ? WHERE circle_id = ?', [$other, $id]);
            return "owner $other";
        }
        if ($rest === '/approve') {
            if ($t['state'] !== 'requested') throw new GwError(404, 'not_found', 'This person has not asked to join.');
            ci_need_live($c);
            ci_need_room($db, $config, $c);
            ci_need_join_room($db, $config, $other, false);
            ci_join($db, $id, $other, 'member', $me, $now);
            ci_tell($db, $config, $id, 'joined', $other, [$me], $now);
            pf_event($db, $other, 'invite', $id, $now);
            return "approve $other";
        }
        if ($rest === '/reject') {
            if ($t['state'] !== 'requested' && $t['state'] !== 'invited') throw new GwError(404, 'not_found', 'This person is not waiting.');
            $db->run('DELETE FROM pf_circle_members WHERE circle_id = ? AND account_id = ?', [$id, $other]);
            return "reject $other";
        }
        if ($rest === '/unban') {
            if ($t['state'] !== 'banned') throw new GwError(404, 'not_found', 'This person is not banned.');
            $db->run('DELETE FROM pf_circle_members WHERE circle_id = ? AND account_id = ?', [$id, $other]);
            return "unban $other";
        }
        // remove, ban: never the owner, never oneself; an admin only by the owner
        if ($t['state'] === 'banned' || ($rest === '/remove' && $t['state'] !== 'member')) throw new GwError(404, 'not_found', 'There is no such member.');
        if ($other === $me || $t['role'] === 'owner') throw new GwError(403, 'forbidden', 'The owner stays. To go, hand the Circle over or delete it.');
        if ($t['state'] === 'member' && $t['role'] === 'admin' && $mine['role'] !== 'owner') throw new GwError(403, 'forbidden', 'Only the owner can remove an admin.');
        if ($t['state'] === 'member') ci_drop($db, $id, $other);
        if ($rest === '/remove') {
            $db->run('DELETE FROM pf_circle_members WHERE circle_id = ? AND account_id = ?', [$id, $other]);
            return "remove $other";
        }
        $db->run('UPDATE pf_circle_members SET role = ?, state = ?, by_account = ?, at = ? WHERE circle_id = ? AND account_id = ?', ['member', 'banned', $me, $now, $id, $other]);
        return "ban $other";
    });
    $audit('circle' . ($rest === '' ? '.update' : ($channel !== null ? '.channel' : str_replace('/', '.', $rest))), $id . ' ' . $out);
    if ($out === 'gone') return [200, ['ok' => true]];
    [$c, $mine] = ci_mine($db, $me, $id);
    return [200, ['circle' => ci_view($db, $config, $c, $mine)] + ($made !== null ? ['code' => $made] : [])];
}
