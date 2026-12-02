<?php
/**
 * Appbuilder Personal cloud gateway, part G2: the mailbox (docs/plan/personal-gateway-spec.md, section 5).
 *
 * Store and forward between the computer and its phones. The gateway carries sealed text it cannot read: a body is
 * encrypted on the sending device with a key the gateway never gets (server/core/cloud/mail-seal.ts).
 *
 *   POST /v1/mail/{to}      { seq, body }   put one piece of mail down for a device of the same licence
 *   GET  /v1/mail                           the mail waiting for the caller, oldest first per sender
 *   POST /v1/mail/ack       { from, upTo }  the caller has taken everything from that sender up to this number
 *   GET  /v1/mail/status                    for the caller as sender: how far each receiver has got
 *
 * Order and "exactly once": the sender numbers its mail to one receiver 1, 2, 3, ... The gateway takes number n only
 * right after n-1; a number it already has is answered as "already here", with whether the piece here is the same
 * one (a sender that lost the answer sends the same piece again and nothing doubles); a number further ahead is refused with the one expected. Mail stays until the receiver
 * confirms it and is handed out again until then, so the receiver keeps the highest number it has applied and skips
 * what it has seen. Mail not confirmed within the keeping time (30 days) is dropped; both sides are told up to which
 * number.
 *
 * A computer and a phone exchange mail; two phones do not.
 */
declare(strict_types=1);
if (!defined('GW')) { http_response_code(404); exit; }

/** everything the gateway holds about a device besides its row: nonces, its brake, its mail in both directions */
function gw_forget_device(GwDb $db, string $deviceId): void
{
    $db->run('DELETE FROM gw_nonces WHERE device_id = ?', [$deviceId]);
    $db->run('DELETE FROM gw_rate WHERE bucket = ?', ['d:' . $deviceId]);
    $db->run('DELETE FROM gw_mail WHERE to_device = ? OR from_device = ?', [$deviceId, $deviceId]);
    $db->run('DELETE FROM gw_mail_pairs WHERE to_device = ? OR from_device = ?', [$deviceId, $deviceId]);
    pf_forget_device($db, $deviceId);
}

/** mail older than the keeping time goes; the pair remembers up to which number, so both sides can be told */
function gw_mail_expire(GwDb $db, array $config, int $now): int
{
    $before = $now - (int) $config['mail_keep_ms'];
    $gone = 0;
    foreach ($db->all('SELECT to_device, from_device, MAX(seq) AS m FROM gw_mail WHERE created_at < ? GROUP BY to_device, from_device', [$before]) as $r) {
        $gone += $db->transaction(function () use ($db, $r, $before) {
            $n = $db->run('DELETE FROM gw_mail WHERE to_device = ? AND from_device = ? AND seq <= ? AND created_at < ?', [$r['to_device'], $r['from_device'], (int) $r['m'], $before])->rowCount();
            $pair = $db->one('SELECT dropped_seq FROM gw_mail_pairs WHERE to_device = ? AND from_device = ?' . $db->forUpdate(), [$r['to_device'], $r['from_device']]);
            if ($pair && (int) $r['m'] > (int) $pair['dropped_seq']) $db->run('UPDATE gw_mail_pairs SET dropped_seq = ? WHERE to_device = ? AND from_device = ?', [(int) $r['m'], $r['to_device'], $r['from_device']]);
            return $n;
        });
    }
    return $gone;
}

function gw_mail_pair_view(array $pair): array
{
    return ['lastSeq' => (int) $pair['last_seq'], 'ackedSeq' => (int) $pair['acked_seq'], 'droppedUpTo' => (int) $pair['dropped_seq']];
}

/** the mailbox calls; null when the request is not one of them */
function gw_mail_route(GwDb $db, array $config, array $req, int $now, array $device, array $licence): ?array
{
    $m = $req['method'];
    $path = $req['path'];
    $me = $device['device_id'];

    if ($m === 'POST' && preg_match('#^/v1/mail/(dev_[0-9a-f]{24})$#', $path, $mm)) {
        $to = $mm[1];
        $body = gw_json_body($req);
        $seq = $body['seq'] ?? null;
        $sealed = $body['body'] ?? null;
        if (!is_int($seq) || $seq < 1) throw new GwError(400, 'bad_request', 'The number of the mail is missing.');
        if (!is_string($sealed) || $sealed === '' || !preg_match('/^[A-Za-z0-9_-]+$/', $sealed)) throw new GwError(400, 'bad_request', 'The body of the mail is missing.');
        if (strlen($sealed) > (int) $config['mail_message_bytes']) throw new GwError(413, 'too_large', 'This piece of mail is too large.');
        $peer = $db->one('SELECT kind FROM gw_devices WHERE device_id = ? AND licence_id = ?', [$to, $licence['licence_id']]);
        // a device of another licence is as unknown as one that does not exist
        if (!$peer || $to === $me) throw new GwError(404, 'no_such_device', 'There is no such device.');
        if ($peer['kind'] === $device['kind']) throw new GwError(403, 'not_a_pair', 'Mail goes between the computer and a phone.');
        return $db->transaction(function () use ($db, $config, $licence, $me, $to, $seq, $sealed, $now) {
            $pair = $db->one('SELECT last_seq, acked_seq, dropped_seq FROM gw_mail_pairs WHERE to_device = ? AND from_device = ?' . $db->forUpdate(), [$to, $me]);
            if (!$pair) {
                $db->run('INSERT INTO gw_mail_pairs (to_device, from_device, licence_id, last_seq, acked_seq, dropped_seq) VALUES (?, ?, ?, 0, 0, 0)', [$to, $me, $licence['licence_id']]);
                $pair = ['last_seq' => 0, 'acked_seq' => 0, 'dropped_seq' => 0];
            }
            $last = (int) $pair['last_seq'];
            if ($seq <= $last) {
                // same: is the piece under this number the one sent now? true / false; null when the receiver has
                // collected it already. A sender that lost its count learns from `false` that it must not go on
                // from this number (its piece is NOT here).
                $have = $db->one('SELECT body FROM gw_mail WHERE to_device = ? AND from_device = ? AND seq = ?', [$to, $me, $seq]);
                return [200, ['stored' => false, 'same' => $have ? hash_equals($have['body'], $sealed) : null] + gw_mail_pair_view($pair)];
            }
            if ($seq !== $last + 1) return [409, ['error' => ['code' => 'out_of_order', 'message' => 'This is not the next number for this receiver.'], 'expected' => $last + 1]];
            $held = (int) ($db->one('SELECT COALESCE(SUM(bytes), 0) AS n FROM gw_mail WHERE licence_id = ?', [$licence['licence_id']])['n'] ?? 0);
            if ($held + strlen($sealed) > (int) $config['mail_total_bytes']) throw new GwError(413, 'mailbox_full', 'The mailbox is full: the other device has to collect its mail first.');
            $db->run('INSERT INTO gw_mail (to_device, from_device, seq, licence_id, body, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [$to, $me, $seq, $licence['licence_id'], $sealed, strlen($sealed), $now]);
            $db->run('UPDATE gw_mail_pairs SET last_seq = ? WHERE to_device = ? AND from_device = ?', [$seq, $to, $me]);
            $pair['last_seq'] = $seq;
            return [201, ['stored' => true] + gw_mail_pair_view($pair)];
        });
    }

    if ($path === '/v1/mail' && $m === 'GET') {
        $rows = $db->all('SELECT from_device, seq, body, bytes, created_at FROM gw_mail WHERE to_device = ? ORDER BY from_device, seq LIMIT 51', [$me]);
        $mail = [];
        $bytes = 0;
        $more = false;
        foreach ($rows as $r) {
            // one answer stays small enough for any host: at most 50 pieces and about 600 KB (always at least one)
            if (count($mail) >= 50 || ($mail && $bytes + (int) $r['bytes'] > 600000)) { $more = true; break; }
            $bytes += (int) $r['bytes'];
            $mail[] = ['from' => $r['from_device'], 'seq' => (int) $r['seq'], 'body' => $r['body'], 'at' => gmdate('Y-m-d\TH:i:s\Z', intdiv((int) $r['created_at'], 1000))];
        }
        $dropped = [];
        foreach ($db->all('SELECT from_device, dropped_seq FROM gw_mail_pairs WHERE to_device = ? AND dropped_seq > acked_seq ORDER BY from_device', [$me]) as $p) $dropped[] = ['from' => $p['from_device'], 'upTo' => (int) $p['dropped_seq']];
        return [200, ['mail' => $mail, 'more' => $more, 'dropped' => $dropped]];
    }

    if ($path === '/v1/mail/ack' && $m === 'POST') {
        $body = gw_json_body($req);
        $from = $body['from'] ?? null;
        $upTo = $body['upTo'] ?? null;
        if (!is_string($from) || !preg_match('/^dev_[0-9a-f]{24}$/', $from) || !is_int($upTo) || $upTo < 0) throw new GwError(400, 'bad_request', 'Say whose mail, and up to which number.');
        return $db->transaction(function () use ($db, $me, $from, $upTo) {
            $pair = $db->one('SELECT last_seq, acked_seq, dropped_seq FROM gw_mail_pairs WHERE to_device = ? AND from_device = ?' . $db->forUpdate(), [$me, $from]);
            if (!$pair) throw new GwError(404, 'no_such_device', 'There is no mail from that device.');
            // nobody can confirm mail that was never sent
            $acked = max((int) $pair['acked_seq'], min($upTo, (int) $pair['last_seq']));
            $db->run('DELETE FROM gw_mail WHERE to_device = ? AND from_device = ? AND seq <= ?', [$me, $from, $acked]);
            $db->run('UPDATE gw_mail_pairs SET acked_seq = ? WHERE to_device = ? AND from_device = ?', [$acked, $me, $from]);
            $pair['acked_seq'] = $acked;
            return [200, gw_mail_pair_view($pair)];
        });
    }

    if ($path === '/v1/mail/status' && $m === 'GET') {
        $out = [];
        foreach ($db->all('SELECT to_device, last_seq, acked_seq, dropped_seq FROM gw_mail_pairs WHERE from_device = ? ORDER BY to_device', [$me]) as $p) $out[] = ['to' => $p['to_device']] + gw_mail_pair_view($p);
        return [200, ['receivers' => $out]];
    }

    return null;
}
