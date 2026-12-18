<?php
/**
 * PA Studio platform, part C3 (docs/plan/personal-community-spec.md, sections 5.3 and 5.4): the conversation. ONE
 * class for a direct message (two people who are connected) and, later, a Circle's channel.
 *
 * The gateway cannot read a message. Each conversation has a key that only its members' devices hold:
 *  - every device registers a second public key, for encryption only ("box key": ECDH P-256), signed with its
 *    identity key, so another device can check that it belongs to that device;
 *  - the device that starts a conversation makes the conversation key and hands it to each member device sealed for
 *    that device's box key (pf_conv_keys). A device that comes later gets it from any device that has it;
 *  - a message is sealed with the conversation key on the sending device (server/core/community/seal.ts).
 * What the gateway keeps: who is in a conversation, the order, the times, the sizes, and sealed bytes.
 * What this does NOT give: the list of a person's devices comes from the gateway. Somebody who controls the gateway
 * itself could add a device of their own and be handed the key. Sealing protects what is stored; it is not a
 * protection against us. What people have against it: every device has a short code made from its identity key
 * (public_key, given with the devices of a conversation), and two people can compare the codes. The computer works
 * the codes out, remembers the devices it has seen and says when a new one appears (server/core/community/
 * conversations.ts: deviceCode). The gateway neither makes nor checks a code.
 *
 *   signed with the device key:
 *     POST /v1/pf/boxkey                              { key, signature } this device's encryption key
 *     GET  /v1/pf/conversations                       my conversations, newest first, each with its last message
 *     POST /v1/pf/conversations                       { handle } the conversation with a connection (made when new)
 *     GET  /v1/pf/conversations/{id}/keys[?epoch=N]   my sealed conversation key, and the member devices
 *     POST /v1/pf/conversations/{id}/keys             { epoch, create?, keys: { device: sealed } }
 *     POST /v1/pf/conversations/{id}/messages         { clientId, epoch, body } -> { seq, at, stored }
 *     POST /v1/pf/conversations/{id}/read             { upTo }
 *     POST /v1/pf/conversations/{id}/messages/{seq}/delete   my own message: its sealed text goes
 *     POST /v1/pf/conversations/{id}/messages/{seq}/edit     { epoch, body } my own plain message, for a while after sending
 *     POST /v1/pf/conversations/{id}/mute             { muted } no notice for new messages there, for this account
 *   with a ticket (reads only; this is what an open conversation asks once a second):
 *     GET  /v1/pf/conversations/{id}/messages?after=N[&rev=R]  the messages after N, oldest first
 *     GET  /v1/pf/conversations/{id}/messages?before=N  the page before N (history)
 *
 * Changing a message. Its writer may put new sealed content in the place of the old one: only a plain message that
 * is not deleted, and only for message_edit_ms after it was sent. The message keeps its number and its own id, so the
 * seal still says which conversation, whose, and which message (seal.ts); it is sealed with the conversation's
 * current key and stored with that epoch. The time of the change is kept and shown ("edited").
 * How an open conversation learns of it without a write per read: the conversation counts its changes (rev: edits
 * and deletions) and a changed message carries the number it got. The repeated read answers the conversation's rev;
 * a reader that says which rev it knows (rev=R) is also given the messages changed since, in `changed`.
 * The same read answers, in a direct message, how far the other person has read (peerRead: the number the other's
 * own "read" call stored), whether this account muted the conversation, and how long a message may be changed.
 *
 * Exactly once: the sender gives each message an id of its own (clientId). Sent twice (the answer was lost), it is
 * stored once and answered with the number it already has.
 * A channel (C4, circle.php) is the same conversation with the Circle's members. A member reads nothing from before
 * joining. When a member leaves, the gateway marks the conversation (rekey) and takes no message until a member device
 * has made the next key, so whoever left holds no key for anything new.
 * Telling the others: a message raises an event for a member only when that member has none waiting for this
 * conversation, so a long exchange is one event, not hundreds.
 */
declare(strict_types=1);
if (!defined('GW')) { http_response_code(404); exit; }

const PC_ID_RE = '/^cnv_[0-9a-f]{24}$/';
/** a sealed message as text: base64url, at most this long (about 16,000 bytes of sealed content) */
const PC_BODY_MAX = 22000;
/** a P-256 public key, uncompressed (65 bytes), base64url */
const PC_BOX_KEY_RE = '/^B[A-Za-z0-9_-]{86}$/';

function pc_b64u($v, int $min, int $max): bool
{
    return is_string($v) && strlen($v) >= $min && strlen($v) <= $max && preg_match('/^[A-Za-z0-9_-]+$/', $v) === 1;
}

/** what the signature of a box key covers (seal.ts: boxKeyText) */
function pc_box_text(string $deviceId, string $boxKey): string
{
    return "pf-box-v1\n" . $deviceId . "\n" . $boxKey;
}

/** the devices of the conversation's members, each with its keys and whether it holds the conversation key */
function pc_devices(GwDb $db, string $convId, int $epoch): array
{
    $rows = $db->all(
        'SELECT d.device_id, d.public_key, a.account_id, k.box_key, k.signature, ck.device_id AS has_key FROM pf_conv_members m'
        . ' JOIN pf_accounts a ON a.account_id = m.account_id JOIN gw_devices d ON d.licence_id = a.licence_id'
        . ' LEFT JOIN pf_device_keys k ON k.device_id = d.device_id'
        . ' LEFT JOIN pf_conv_keys ck ON ck.conv_id = m.conv_id AND ck.epoch = ? AND ck.device_id = d.device_id'
        . ' WHERE m.conv_id = ? ORDER BY d.device_id',
        [$epoch, $convId]
    );
    return array_map(fn (array $r) => ['id' => $r['device_id'], 'account' => $r['account_id'], 'publicKey' => $r['public_key'], 'boxKey' => $r['box_key'], 'boxSignature' => $r['signature'], 'hasKey' => $r['has_key'] !== null], $rows);
}

function pc_message_view(array $r): array
{
    $kind = $r['kind'] ?? 'text';
    $out = ['seq' => (int) $r['seq'], 'sender' => $r['sender'], 'clientId' => $r['client_id'], 'epoch' => (int) $r['epoch'], 'body' => $r['body'], 'at' => pf_iso((int) $r['at']), 'deleted' => (int) $r['deleted'] === 1, 'kind' => $kind];
    // changed by its writer after it was sent: when
    if ((int) ($r['edited_at'] ?? 0) > 0 && (int) $r['deleted'] !== 1) $out['edited'] = pf_iso((int) $r['edited_at']);
    // what the gateway knows about a task or an asset without reading it (share.php)
    if ($kind === 'task') $out['task'] = ['assignee' => $r['ref'], 'status' => $r['task_status'] ?? 'cancelled'];
    if ($kind === 'asset') $out['package'] = $r['ref'];
    return $out;
}

/** the conversation as a member sees it, or the same refusal as for one that does not exist */
/** the doorbell (realtime.php): the other members' copies read what they have open (muted ones too: a ring makes no notice) */
function pc_ring_others(GwDb $db, string $convId, string $me): void
{
    pr_ring(array_column($db->all('SELECT account_id FROM pf_conv_members WHERE conv_id = ? AND account_id <> ?', [$convId, $me]), 'account_id'));
}

function pc_mine(GwDb $db, string $me, string $convId, bool $forUpdate = false): array
{
    $c = preg_match(PC_ID_RE, $convId) ? $db->one(
        'SELECT c.conv_id, c.kind, c.pair, c.circle_id, c.epoch, c.rekey, c.last_seq, c.last_at, c.rev, m.read_seq, m.joined_at, m.muted FROM pf_conversations c JOIN pf_conv_members m ON m.conv_id = c.conv_id AND m.account_id = ? WHERE c.conv_id = ?' . ($forUpdate ? $db->forUpdate() : ''),
        [$me, $convId]
    ) : null;
    if (!$c) throw new GwError(404, 'not_found', 'There is no such conversation.');
    return $c;
}

/** the other person of a direct message */
function pc_other(GwDb $db, string $me, string $convId): ?array
{
    return $db->one('SELECT a.account_id, a.handle, a.name, a.headline, a.status FROM pf_conv_members m JOIN pf_accounts a ON a.account_id = m.account_id WHERE m.conv_id = ? AND m.account_id <> ?', [$convId, $me]);
}

/** may the caller write into this conversation now: a direct message only between people who are connected; a channel by its Circle's rules */
function pc_open_for(GwDb $db, string $me, array $conv): bool
{
    if ($conv['kind'] === 'channel') return ci_can_post($db, $me, $conv);
    if ($conv['kind'] !== 'dm') return false;
    $other = pc_other($db, $me, $conv['conv_id']);
    if (!$other || $other['status'] !== 'active' || pp_blocked($db, $me, $other['account_id'])) return false;
    $c = pp_connection($db, $me, $other['account_id']);
    return $c !== null && $c['state'] === 'accepted';
}

function pc_view(GwDb $db, string $me, array $conv): array
{
    $other = $conv['kind'] === 'dm' ? pc_other($db, $me, $conv['conv_id']) : null;
    return [
        'id' => $conv['conv_id'], 'kind' => $conv['kind'], 'epoch' => (int) $conv['epoch'], 'lastSeq' => (int) $conv['last_seq'], 'readSeq' => (int) $conv['read_seq'],
        'with' => $other ? ['handle' => $other['handle'], 'name' => $other['name'], 'headline' => $other['headline']] : null,
        'open' => pc_open_for($db, $me, $conv), 'muted' => (int) ($conv['muted'] ?? 0) === 1,
        // a member left: nothing is taken until a member device has made the next key
        'rekey' => (int) $conv['rekey'] === 1,
    ];
}

/** what this part holds about a device (mail.php: gw_forget_device) */
function pc_forget_device(GwDb $db, string $deviceId): void
{
    $db->run('DELETE FROM pf_device_keys WHERE device_id = ?', [$deviceId]);
    $db->run('DELETE FROM pf_conv_keys WHERE device_id = ?', [$deviceId]);
}

/** an account goes (platform.php: pf_forget_account): it leaves its conversations, and the sealed text it wrote goes */
function pc_forget_account(GwDb $db, string $accountId): void
{
    $convs = array_column($db->all('SELECT conv_id FROM pf_conv_members WHERE account_id = ?', [$accountId]), 'conv_id');
    $db->run('UPDATE pf_messages SET body = ?, deleted = 1, sender = ? WHERE sender = ?', ['', '', $accountId]);
    $db->run('DELETE FROM pf_conv_members WHERE account_id = ?', [$accountId]);
    $db->run('DELETE FROM pf_device_keys WHERE account_id = ?', [$accountId]);
    $db->run('DELETE FROM gw_rate WHERE bucket = ?', ['pm:' . $accountId]);
    foreach ($convs as $id) {
        // a direct message with nobody left on one side is over: what the other wrote stays for them to read
        if ((int) $db->one('SELECT COUNT(*) AS n FROM pf_conv_members WHERE conv_id = ?', [$id])['n'] > 0) continue;
        $db->run('DELETE FROM pf_messages WHERE conv_id = ?', [$id]);
        $db->run('DELETE FROM pf_conv_keys WHERE conv_id = ?', [$id]);
        $db->run('DELETE FROM pf_conversations WHERE conv_id = ?', [$id]);
    }
}

/* ------------------------------------------------------------------ reads with a ticket */

/** GET .../messages with a ticket; null when the request is not it. One read: the messages, only for a member. */
function pc_ticket_route(GwDb $db, array $config, array $req, int $now, array &$seen): ?array
{
    if ($req['method'] !== 'GET' || !preg_match('#^/v1/pf/conversations/(cnv_[0-9a-f]{24})/messages$#', $req['path'], $mm)) return null;
    $t = pf_ticket_read($db, $config, (string) ($req['ticket'] ?? ''), $now);
    $seen['device'] = $t['device'];
    $seen['quiet'] = true;
    parse_str((string) parse_url($req['uri'], PHP_URL_QUERY), $q);
    $num = fn ($v) => is_string($v) && preg_match('/^[0-9]{1,15}$/', $v) ? (int) $v : null;
    $before = $num($q['before'] ?? null);
    $after = $num($q['after'] ?? null) ?? 0;
    $base = 'SELECT g.seq, g.sender, g.client_id, g.epoch, g.body, g.at, g.deleted, g.kind, g.ref, g.edited_at, g.rev, t.status AS task_status FROM pf_messages g JOIN pf_conv_members m ON m.conv_id = g.conv_id AND m.account_id = ? LEFT JOIN pf_tasks t ON t.conv_id = g.conv_id AND t.seq = g.seq WHERE g.conv_id = ? AND g.at >= m.joined_at';
    $rows = $before !== null
        ? array_reverse($db->all($base . ' AND g.seq < ? ORDER BY g.seq DESC LIMIT 51', [$t['account'], $mm[1], $before]))
        : $db->all($base . ' AND g.seq > ? ORDER BY g.seq LIMIT 101', [$t['account'], $mm[1], $after]);
    $limit = $before !== null ? 50 : 100;
    $more = count($rows) > $limit;
    if ($more) $rows = $before !== null ? array_slice($rows, 1) : array_slice($rows, 0, $limit);
    $out = ['messages' => array_map('pc_message_view', $rows), 'more' => $more];
    // about the conversation, for a member, in the same answer (one more read, never a write)
    $mine = $db->one(
        'SELECT c.kind, c.rev, m.muted, (SELECT MAX(o.read_seq) FROM pf_conv_members o WHERE o.conv_id = c.conv_id AND o.account_id <> m.account_id) AS peer_read'
        . ' FROM pf_conversations c JOIN pf_conv_members m ON m.conv_id = c.conv_id AND m.account_id = ? WHERE c.conv_id = ?',
        [$t['account'], $mm[1]]
    );
    if (!$mine) return [200, $out];
    $rev = (int) $mine['rev'];
    $known = $num($q['rev'] ?? null);
    $changed = [];
    if ($known !== null && $known < $rev) {
        // what was edited or deleted since the reader's rev; a long list is given in parts, the oldest changes first
        $changed = $db->all($base . ' AND g.rev > ? ORDER BY g.rev LIMIT 101', [$t['account'], $mm[1], $known]);
        if (count($changed) > 100) {
            $changed = array_slice($changed, 0, 100);
            $rev = (int) $changed[99]['rev'];
        }
    }
    return [200, $out + [
        'rev' => $rev, 'changed' => array_map('pc_message_view', $changed),
        // how far the other person has read: only between two people
        'peerRead' => $mine['kind'] === 'dm' ? (int) ($mine['peer_read'] ?? 0) : null,
        'muted' => (int) $mine['muted'] === 1, 'editMs' => (int) $config['message_edit_ms'],
    ]];
}

/* ------------------------------------------------------------------ signed calls */

/** the conversation calls of an account in use; null when the request is not one of them */
function pc_route(GwDb $db, array $config, array $req, int $now, array $device, array $account): ?array
{
    $m = $req['method'];
    $path = $req['path'];
    $me = $account['account_id'];
    $dev = $device['device_id'];

    if ($path === '/v1/pf/boxkey' && $m === 'POST') {
        $body = gw_json_body($req);
        $key = $body['key'] ?? null;
        $sig = is_string($body['signature'] ?? null) ? gw_b64u_decode($body['signature'], 86) : null;
        $edKey = gw_b64u_decode($device['public_key'], 43);
        if (!is_string($key) || !preg_match(PC_BOX_KEY_RE, $key) || $sig === null || strlen($sig) !== SODIUM_CRYPTO_SIGN_BYTES || $edKey === null
            || !sodium_crypto_sign_verify_detached($sig, pc_box_text($dev, $key), $edKey)) {
            throw new GwError(400, 'bad_request', 'An encryption key signed by this device is needed.');
        }
        $db->transaction(function () use ($db, $dev, $me, $key, $body, $now) {
            $old = $db->one('SELECT box_key FROM pf_device_keys WHERE device_id = ?', [$dev]);
            if ($old && $old['box_key'] === $key) return;
            // another key: what was sealed for the old one cannot be opened any more
            $db->run('DELETE FROM pf_conv_keys WHERE device_id = ?', [$dev]);
            $db->run('DELETE FROM pf_device_keys WHERE device_id = ?', [$dev]);
            $db->run('INSERT INTO pf_device_keys (device_id, account_id, box_key, signature, at) VALUES (?, ?, ?, ?, ?)', [$dev, $me, $key, $body['signature'], $now]);
        });
        return [200, ['device' => $dev, 'key' => $key]];
    }

    if ($path === '/v1/pf/conversations' && $m === 'GET') {
        $rows = $db->all(
            'SELECT c.conv_id, c.kind, c.epoch, c.last_seq, c.last_at, m.read_seq, o.account_id AS other_id, o.handle, o.name, o.headline,'
            . ' g.seq, g.sender, g.client_id, g.epoch AS msg_epoch, g.body, g.at, g.deleted, g.kind AS msg_kind, g.ref, g.edited_at, m.muted,'
            // still connected: new messages are taken (the same rule as pc_open_for, for the whole list in one read)
            . ' CASE WHEN EXISTS (SELECT 1 FROM pf_connections x WHERE x.state = ? AND ((x.a = m.account_id AND x.b = o.account_id) OR (x.a = o.account_id AND x.b = m.account_id))) THEN 1 ELSE 0 END AS still_open'
            . ' FROM pf_conv_members m JOIN pf_conversations c ON c.conv_id = m.conv_id'
            . ' JOIN pf_conv_members om ON om.conv_id = c.conv_id AND om.account_id <> m.account_id JOIN pf_accounts o ON o.account_id = om.account_id'
            . ' LEFT JOIN pf_messages g ON g.conv_id = c.conv_id AND g.seq = c.last_seq'
            . ' WHERE m.account_id = ? AND c.kind = ? AND o.status = ?'
            . ' AND NOT EXISTS (SELECT 1 FROM pf_blocks k WHERE (k.blocker = ? AND k.blocked = o.account_id) OR (k.blocker = o.account_id AND k.blocked = ?))'
            . ' ORDER BY c.last_at DESC, c.conv_id LIMIT 200',
            ['accepted', $me, 'dm', 'active', $me, $me]
        );
        return [200, ['conversations' => array_map(fn (array $r) => [
            'id' => $r['conv_id'], 'kind' => $r['kind'], 'epoch' => (int) $r['epoch'], 'lastSeq' => (int) $r['last_seq'], 'readSeq' => (int) $r['read_seq'],
            'unread' => max(0, (int) $r['last_seq'] - (int) $r['read_seq']), 'lastAt' => pf_iso((int) $r['last_at']),
            'with' => ['handle' => $r['handle'], 'name' => $r['name'], 'headline' => $r['headline']], 'open' => (int) $r['still_open'] === 1, 'muted' => (int) $r['muted'] === 1,
            'last' => $r['seq'] === null ? null : pc_message_view(['seq' => $r['seq'], 'sender' => $r['sender'], 'client_id' => $r['client_id'], 'epoch' => $r['msg_epoch'], 'body' => $r['body'], 'at' => $r['at'], 'deleted' => $r['deleted'], 'kind' => $r['msg_kind'], 'ref' => $r['ref'], 'edited_at' => $r['edited_at'], 'task_status' => 'open']),
        ], $rows)]];
    }

    if ($path === '/v1/pf/conversations' && $m === 'POST') {
        $found = pp_find($db, $me, gw_json_body($req)['handle'] ?? null);
        if ($found['relation'] !== 'connected') throw new GwError(403, 'not_connected', 'You can write to people you are connected with.');
        $other = $found['account']['account_id'];
        $pair = implode('|', pp_pair($me, $other));
        $existing = $db->one('SELECT conv_id FROM pf_conversations WHERE pair = ?', [$pair]);
        if (!$existing) {
            $id = 'cnv_' . bin2hex(random_bytes(12));
            try {
                $db->transaction(function () use ($db, $id, $pair, $me, $other, $now) {
                    $db->run('INSERT INTO pf_conversations (conv_id, kind, pair, circle_id, epoch, rekey, last_seq, last_at, created_at) VALUES (?, ?, ?, NULL, 0, 0, 0, ?, ?)', [$id, 'dm', $pair, $now, $now]);
                    foreach ([$me, $other] as $who) $db->run('INSERT INTO pf_conv_members (conv_id, account_id, read_seq, notified, joined_at) VALUES (?, ?, 0, 0, ?)', [$id, $who, $now]);
                });
            } catch (PDOException $e) {
                // both opened it at the same moment: the other one made it
                if (!$db->isDuplicate($e)) throw $e;
            }
            $existing = $db->one('SELECT conv_id FROM pf_conversations WHERE pair = ?', [$pair]);
        }
        return [200, ['conversation' => pc_view($db, $me, pc_mine($db, $me, $existing['conv_id']))]];
    }

    if (!preg_match('#^/v1/pf/conversations/([^/]{1,40})(/.*)$#', $path, $mm)) return null;
    $rest = $mm[2];

    if ($rest === '/keys' && $m === 'GET') {
        $conv = pc_mine($db, $me, $mm[1]);
        // ?epoch=N: the key of an earlier epoch (messages written before a member left), when this device was given it
        parse_str((string) parse_url($req['uri'], PHP_URL_QUERY), $q);
        $epoch = is_string($q['epoch'] ?? null) && preg_match('/^[0-9]{1,9}$/', $q['epoch']) ? min((int) $q['epoch'], (int) $conv['epoch']) : (int) $conv['epoch'];
        $mine = $db->one('SELECT sealed FROM pf_conv_keys WHERE conv_id = ? AND epoch = ? AND device_id = ?', [$conv['conv_id'], $epoch, $dev]);
        return [200, ['conversation' => pc_view($db, $me, $conv), 'epoch' => $epoch, 'mine' => $mine ? $mine['sealed'] : null, 'devices' => pc_devices($db, $conv['conv_id'], $epoch)]];
    }

    if ($rest === '/keys' && $m === 'POST') {
        $body = gw_json_body($req);
        $epoch = $body['epoch'] ?? null;
        $keys = $body['keys'] ?? null;
        $create = ($body['create'] ?? false) === true;
        if (!is_int($epoch) || $epoch < 1 || !is_array($keys) || !$keys || count($keys) > 600) throw new GwError(400, 'bad_request', 'An epoch and the sealed keys are needed.');
        foreach ($keys as $id => $sealed) {
            if (!is_string($id) || !preg_match('/^dev_[0-9a-f]{24}$/', $id) || !pc_b64u($sealed, 100, 400)) throw new GwError(400, 'bad_request', 'A sealed key per device is needed.');
        }
        $stored = $db->transaction(function () use ($db, $me, $dev, $mm, $epoch, $keys, $create, $now) {
            $conv = pc_mine($db, $me, $mm[1], true);
            $current = (int) $conv['epoch'];
            $allowed = array_column(pc_devices($db, $conv['conv_id'], $epoch), 'hasKey', 'id');
            foreach (array_keys($keys) as $id) if (!array_key_exists($id, $allowed)) throw new GwError(400, 'bad_request', 'A key for a device that is not in this conversation.');
            if ($create) {
                // a new key for the conversation: only the next epoch, only once, and its maker keeps a copy
                if ($epoch !== $current + 1) throw new GwError(409, 'epoch_exists', 'This conversation already has a key.');
                if (!isset($keys[$dev])) throw new GwError(400, 'bad_request', 'The maker of a key keeps a copy for itself.');
                $db->run('UPDATE pf_conversations SET epoch = ?, rekey = 0 WHERE conv_id = ?', [$epoch, $conv['conv_id']]);
            } else {
                // handing the key on: only a device that holds it, and only to a device that does not
                if ($epoch !== $current || empty($allowed[$dev])) throw new GwError(403, 'no_key', 'Only a device that holds the key can hand it on.');
            }
            $n = 0;
            foreach ($keys as $id => $sealed) {
                if (!empty($allowed[$id])) continue;
                $db->run('INSERT INTO pf_conv_keys (conv_id, epoch, device_id, sealed, by_device, at) VALUES (?, ?, ?, ?, ?, ?)', [$conv['conv_id'], $epoch, $id, $sealed, $dev, $now]);
                $n++;
            }
            return $n;
        });
        return [200, ['epoch' => $epoch, 'stored' => $stored]];
    }

    if ($rest === '/messages' && $m === 'POST') {
        $body = gw_json_body($req);
        $clientId = $body['clientId'] ?? null;
        $epoch = $body['epoch'] ?? null;
        $sealed = $body['body'] ?? null;
        if (!pc_b64u($clientId, 16, 40) || !is_int($epoch) || !pc_b64u($sealed, 40, PC_BODY_MAX)) throw new GwError(400, 'bad_request', 'A message needs an id of its own, its epoch and its sealed text.');
        if (gw_over_limit($db, 'pm:' . $me, (int) $config['rate_message'], $now)) throw new GwError(429, 'rate_limited', 'Too many messages. Try again in a minute.');
        $out = $db->transaction(function () use ($db, $me, $mm, $clientId, $epoch, $sealed, $body, $now) {
            $conv = pc_mine($db, $me, $mm[1], true);
            // the same message again (the answer got lost): it is here already
            $same = $db->one('SELECT seq, at FROM pf_messages WHERE conv_id = ? AND sender = ? AND client_id = ?', [$conv['conv_id'], $me, $clientId]);
            if ($same) return ['seq' => (int) $same['seq'], 'at' => pf_iso((int) $same['at']), 'stored' => false];
            if (!pc_open_for($db, $me, $conv)) throw new GwError(403, 'not_connected', $conv['kind'] === 'channel' ? 'You cannot write in this channel.' : 'You can write to people you are connected with.');
            if ($epoch !== (int) $conv['epoch'] || $epoch < 1 || (int) $conv['rekey'] === 1) throw new GwError(409, 'epoch_old', 'This conversation has a newer key.');
            // a task or an asset: what its kind needs (share.php)
            [$kind, $ref] = px_check_message($db, $me, $conv, $body);
            $seq = (int) $conv['last_seq'] + 1;
            $db->run('INSERT INTO pf_messages (conv_id, seq, sender, client_id, epoch, body, at, deleted, kind, ref) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)', [$conv['conv_id'], $seq, $me, $clientId, $epoch, $sealed, $now, $kind, $ref]);
            $told = px_after_message($db, $me, $conv, $seq, $kind, $ref, $now);
            $db->run('UPDATE pf_conversations SET last_seq = ?, last_at = ? WHERE conv_id = ?', [$seq, $now, $conv['conv_id']]);
            $db->run('UPDATE pf_conv_members SET read_seq = ? WHERE conv_id = ? AND account_id = ?', [$seq, $conv['conv_id'], $me]);
            pc_ring_others($db, $conv['conv_id'], $me);
            // the others are told once per stretch of unread messages; whoever muted the conversation is not told
            // (the unread number still counts: it is last_seq against read_seq)
            foreach ($db->all('SELECT account_id FROM pf_conv_members WHERE conv_id = ? AND account_id <> ? AND notified = 0 AND muted = 0', [$conv['conv_id'], $me]) as $o) {
                if (in_array($o['account_id'], $told, true)) continue;
                pf_event($db, $o['account_id'], $kind === 'asset' ? 'asset' : 'message', $conv['conv_id'], $now);
                $db->run('UPDATE pf_conv_members SET notified = 1 WHERE conv_id = ? AND account_id = ?', [$conv['conv_id'], $o['account_id']]);
            }
            return ['seq' => $seq, 'at' => pf_iso($now), 'stored' => true];
        });
        return [$out['stored'] ? 201 : 200, $out];
    }

    if ($rest === '/read' && $m === 'POST') {
        $upTo = gw_json_body($req)['upTo'] ?? null;
        if (!is_int($upTo) || $upTo < 0) throw new GwError(400, 'bad_request', 'upTo is a number.');
        $read = $db->transaction(function () use ($db, $me, $mm, $upTo) {
            $conv = pc_mine($db, $me, $mm[1], true);
            $to = max((int) $conv['read_seq'], min($upTo, (int) $conv['last_seq']));
            $db->run('UPDATE pf_conv_members SET read_seq = ?, notified = 0 WHERE conv_id = ? AND account_id = ?', [$to, $conv['conv_id'], $me]);
            // the "Read" mark of a direct message shows at once on the other side (a channel's reads ring nobody)
            if ($to > (int) $conv['read_seq'] && $conv['kind'] !== 'channel') pc_ring_others($db, $conv['conv_id'], $me);
            return $to;
        });
        return [200, ['readSeq' => $read]];
    }

    if ($m === 'POST' && preg_match('#^/messages/([0-9]{1,15})/delete$#', $rest, $sm)) {
        $db->transaction(function () use ($db, $me, $mm, $sm) {
            $conv = pc_mine($db, $me, $mm[1], true);
            // a change of the conversation: whoever has it open learns of it with the next read
            $rev = (int) $conv['rev'] + 1;
            $n = $db->run('UPDATE pf_messages SET body = ?, deleted = 1, rev = ? WHERE conv_id = ? AND seq = ? AND sender = ?', ['', $rev, $conv['conv_id'], (int) $sm[1], $me])->rowCount();
            if (!$n) throw new GwError(404, 'not_found', 'There is no such message of yours.');
            $db->run('UPDATE pf_conversations SET rev = ? WHERE conv_id = ?', [$rev, $conv['conv_id']]);
            px_message_deleted($db, $conv['conv_id'], (int) $sm[1]);
            pc_ring_others($db, $conv['conv_id'], $me);
        });
        return [200, ['deleted' => (int) $sm[1]]];
    }

    if ($m === 'POST' && preg_match('#^/messages/([0-9]{1,15})/edit$#', $rest, $sm)) {
        $body = gw_json_body($req);
        $epoch = $body['epoch'] ?? null;
        $sealed = $body['body'] ?? null;
        if (!is_int($epoch) || !pc_b64u($sealed, 40, PC_BODY_MAX)) throw new GwError(400, 'bad_request', 'A changed message needs its epoch and its sealed text.');
        if (gw_over_limit($db, 'pm:' . $me, (int) $config['rate_message'], $now)) throw new GwError(429, 'rate_limited', 'Too many messages. Try again in a minute.');
        $out = $db->transaction(function () use ($db, $config, $me, $mm, $sm, $epoch, $sealed, $now) {
            $conv = pc_mine($db, $me, $mm[1], true);
            $seq = (int) $sm[1];
            $g = $db->one('SELECT kind, deleted, at FROM pf_messages WHERE conv_id = ? AND seq = ? AND sender = ?', [$conv['conv_id'], $seq, $me]);
            if (!$g || (int) $g['deleted'] === 1) throw new GwError(404, 'not_found', 'There is no such message of yours.');
            // a task or a shared asset is more than its text (share.php): it is not changed here
            if ($g['kind'] !== 'text') throw new GwError(409, 'not_editable', 'Only a plain message can be changed.');
            $window = (int) $config['message_edit_ms'];
            if ($now - (int) $g['at'] > $window) throw new GwError(409, 'edit_closed', 'A message can be changed for ' . max(1, intdiv($window, 60000)) . ' minutes after it was sent.');
            if (!pc_open_for($db, $me, $conv)) throw new GwError(403, 'not_connected', $conv['kind'] === 'channel' ? 'You cannot write in this channel.' : 'You can write to people you are connected with.');
            // sealed with the key the conversation has now, so every member of today can open it
            if ($epoch !== (int) $conv['epoch'] || $epoch < 1 || (int) $conv['rekey'] === 1) throw new GwError(409, 'epoch_old', 'This conversation has a newer key.');
            $rev = (int) $conv['rev'] + 1;
            // the same number and the same id of its own: only the sealed content, its epoch and the marks change
            $db->run('UPDATE pf_messages SET body = ?, epoch = ?, edited_at = ?, rev = ? WHERE conv_id = ? AND seq = ?', [$sealed, $epoch, $now, $rev, $conv['conv_id'], $seq]);
            $db->run('UPDATE pf_conversations SET rev = ? WHERE conv_id = ?', [$rev, $conv['conv_id']]);
            pc_ring_others($db, $conv['conv_id'], $me);
            return ['seq' => $seq, 'edited' => pf_iso($now), 'rev' => $rev];
        });
        return [200, $out];
    }

    if ($rest === '/mute' && $m === 'POST') {
        $muted = gw_json_body($req)['muted'] ?? null;
        if (!is_bool($muted)) throw new GwError(400, 'bad_request', 'muted is true or false.');
        $conv = pc_mine($db, $me, $mm[1]);
        // per account (every device of the person), a direct message or a channel; a phone may do it too
        $db->run('UPDATE pf_conv_members SET muted = ? WHERE conv_id = ? AND account_id = ?', [$muted ? 1 : 0, $conv['conv_id'], $me]);
        return [200, ['muted' => $muted]];
    }

    return null;
}
