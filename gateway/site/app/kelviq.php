<?php
/**
 * Paid editions sold through Kelviq (the merchant of record): Kelviq tells this server about each order, and the
 * buyer gets a Hero or Super Hero licence without anyone doing anything by hand (the owner, 24 Nov 2026).
 *
 *   POST /v1/kelviq/webhook     Kelviq's signed events (docs.kelviq.com/guides/webhooks)
 *
 * Signature: HMAC-SHA256 with the endpoint's secret ('kelviq_webhook_secret', kq_whsec_...) over
 * "<webhook-id>.<webhook-timestamp>.<raw body>", hex, in "webhook-signature: v1,<hex>" (several may be listed);
 * a timestamp more than 5 minutes away is refused. Each event is handled once (lic_kelviq_events).
 *
 * order.created (paid): the buyer's address gets the plan of the order. An address that already has a licence (a Free
 *   sign-up, or an earlier purchase) is upgraded, never downgraded; otherwise a new licence is made. The founding place
 *   is held (a confirmed reservation; one is made if the buyer did not reserve). The buyer is mailed a link to the
 *   licence file and the download (the sign-up's own link, 24 hours; later ones from /signup), the owner is told.
 * order.refunded (in full): the licence goes back to Free unless another paid order still covers it, and the place a
 *   purchase took is released. A partial refund only tells the owner.
 *
 * Plans: 'kelviq_plans' maps Kelviq plan identifiers to editions (default hero -> hero, super-hero -> superhero).
 */
declare(strict_types=1);
if (!defined('GW')) { http_response_code(404); exit; }

const GK_PLANS = ['hero' => 'hero', 'super-hero' => 'superhero', 'superhero' => 'superhero'];
const GK_LICENCE_PLAN = ['hero' => 'personal-hero', 'superhero' => 'personal-superhero'];
const GK_RANK = ['personal-free' => 0, 'personal-hero' => 1, 'personal-superhero' => 2];
const GK_TOLERANCE_S = 300;

/** is the request signed by Kelviq with this secret? */
function gk_verify(string $secret, string $id, string $timestamp, string $body, string $signatures, int $nowS): bool
{
    if ($secret === '' || $id === '' || !preg_match('/^\d{1,12}$/', $timestamp) || abs($nowS - (int) $timestamp) > GK_TOLERANCE_S) return false;
    $expected = hash_hmac('sha256', $id . '.' . $timestamp . '.' . $body, $secret);
    foreach (preg_split('/\s+/', trim($signatures)) ?: [] as $s) {
        if (str_starts_with($s, 'v1,') && hash_equals($expected, strtolower(substr($s, 3)))) return true;
    }
    return false;
}

/** the edition for a Kelviq plan identifier, or null */
function gk_edition(array $config, string $identifier): ?string
{
    $map = is_array($config['kelviq_plans'] ?? null) ? $config['kelviq_plans'] : GK_PLANS;
    $e = $map[strtolower($identifier)] ?? null;
    return isset(GK_LICENCE_PLAN[$e]) ? $e : null;
}

function gk_route(GwDb $db, array $config, array $req, int $now): ?array
{
    if ($req['path'] !== '/v1/kelviq/webhook') return null;
    if ($req['method'] !== 'POST') throw new GwError(405, 'method_not_allowed', 'POST only.');
    $secret = is_string($config['kelviq_webhook_secret'] ?? null) ? $config['kelviq_webhook_secret'] : '';
    // no secret yet: 401, which Kelviq's "Verify endpoint" counts as reachable (the secret is shown only after adding it)
    if ($secret === '') throw new GwError(401, 'not_set_up', 'Kelviq is not set up on this server yet.');
    $body = $req['body'];
    $id = (string) ($_SERVER['HTTP_WEBHOOK_ID'] ?? '');
    if (!gk_verify($secret, $id, (string) ($_SERVER['HTTP_WEBHOOK_TIMESTAMP'] ?? ''), $body, (string) ($_SERVER['HTTP_WEBHOOK_SIGNATURE'] ?? ''), intdiv($now, 1000))) {
        throw new GwError(400, 'bad_signature', 'The signature does not match.');
    }
    $event = json_decode($body, true);
    if (!is_array($event) || !is_string($event['type'] ?? null)) throw new GwError(400, 'bad_request', 'Not an event.');
    $eventId = (string) ($event['id'] ?? $id);
    if ($db->one('SELECT id FROM lic_kelviq_events WHERE id = ?', [$eventId])) return [200, ['received' => true, 'duplicate' => true]];
    $object = is_array($event['data']['object'] ?? null) ? $event['data']['object'] : [];
    $test = ($event['test'] ?? false) === true;

    $result = match ($event['type']) {
        'order.created' => $test ? 'test' : gk_order($db, $config, $object, $now),
        'order.refunded' => $test ? 'test' : gk_refund($db, $config, $object, $now),
        default => 'ignored',
    };
    $db->run('INSERT INTO lic_kelviq_events (id, type, result, received_at) VALUES (?, ?, ?, ?)', [mb_substr($eventId, 0, 64), mb_substr($event['type'], 0, 40), $result, $now]);
    return [200, ['received' => true, 'result' => $result]];
}

/** a paid order: licence, place, mails. Returns what was done. */
function gk_order(GwDb $db, array $config, array $o, int $now): string
{
    $via = (string) ($o['via'] ?? 'Kelviq'); // who took the payment (razorpay.php passes its own orders here)
    $orderId = (string) ($o['id'] ?? '');
    if ($orderId === '' || mb_strlen($orderId) > 64) return 'no-order-id';
    if (!in_array(strtoupper((string) ($o['status'] ?? 'COMPLETE')), ['COMPLETE', 'COMPLETED', 'PAID', 'SUCCEEDED'], true)) return 'not-paid';
    $edition = gk_edition($config, (string) ($o['plan']['identifier'] ?? ''));
    $email = gs_email((string) ($o['customer']['email'] ?? ''));
    if ($edition === null || $email === null) {
        gk_tell_owner($config, $via . ' order not handled: ' . $orderId, "Order $orderId could not be turned into a licence (plan: " . ($o['plan']['identifier'] ?? '?') . ', e-mail: ' . ($o['customer']['email'] ?? '?') . ").\nIssue it by hand with scripts/licence/admin.mjs.\n");
        return $edition === null ? 'unknown-plan' : 'no-email';
    }
    if ($db->one('SELECT order_id FROM lic_orders WHERE order_id = ?', [$orderId])) return 'known';
    $name = trim(preg_replace('/[\x00-\x1F\x7F]+/u', ' ', (string) ($o['customer']['name'] ?? '')) ?? '');
    $plan = GK_LICENCE_PLAN[$edition];
    $token = gw_b64u(random_bytes(32));

    $done = $db->transaction(function () use ($db, $orderId, $edition, $email, $name, $plan, $token, $o, $now, $via) {
        if ($db->one('SELECT order_id FROM lic_orders WHERE order_id = ?' . $db->forUpdate(), [$orderId])) return null;
        $known = $db->one('SELECT licence_id FROM lic_signups WHERE email = ?' . $db->forUpdate(), [$email]);
        $l = $known ? gl_licence($db, $known['licence_id']) : null;
        if ($l) {
            // never down: a Super Hero who buys Hero keeps Super Hero
            if (GK_RANK[$plan] > (GK_RANK[$l['plan']] ?? 0)) {
                $until = $plan === 'personal-superhero' ? null : ($l['maintenance_until'] ?? $now + 2 * 365 * GL_DAY_MS);
                $db->run('UPDATE lic_licences SET plan = ?, maintenance_until = ? WHERE licence_id = ?', [$plan, $until, $l['licence_id']]);
            }
        } else {
            $l = gl_create_licence($db, $plan, $now, $via . ' ' . $orderId);
            if ($known) $db->run('UPDATE lic_signups SET licence_id = ?, last_issued_at = ? WHERE email = ?', [$l['licence_id'], $now, $email]);
            else $db->run('INSERT INTO lic_signups (email, licence_id, created_at, last_issued_at) VALUES (?, ?, ?, ?)', [$email, $l['licence_id'], $now, $now]);
        }
        // the founding place: the buyer's confirmed reservation, or one made now
        $r = $db->one('SELECT id, place FROM lic_reservations WHERE email = ? AND edition = ? AND confirmed_at IS NOT NULL', [$email, $edition]);
        $made = false;
        if (!$r) {
            gp_lock($db, $edition);
            $place = gp_taken($db, $edition) + 1;
            $rid = 'rsv_' . bin2hex(random_bytes(6));
            $db->run('INSERT INTO lic_reservations (id, edition, email, name, note, created_at, token_hash, confirmed_at, place) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [$rid, $edition, $email, $name !== '' ? mb_substr($name, 0, 120) : $email, 'Bought through ' . $via . ', order ' . $orderId, $now, hash('sha256', random_bytes(16)), $now, $place]);
            $r = ['id' => $rid, 'place' => $place];
            $made = true;
        }
        $db->run('INSERT INTO lic_orders (order_id, email, edition, licence_id, reservation_id, reservation_made, amount, currency, created_at, refunded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)',
            [$orderId, $email, $edition, $l['licence_id'], $r['id'], $made ? 1 : 0, mb_substr((string) ($o['amount_total'] ?? ''), 0, 20), mb_substr((string) ($o['currency'] ?? ''), 0, 8), $now]);
        // the link to the licence file: the sign-up's own link (24 hours)
        $db->run('INSERT INTO lic_signup_links (token_hash, email, created_at, used_at) VALUES (?, ?, ?, NULL)', [hash('sha256', $token), $email, $now]);
        return ['licence' => $l['licence_id'], 'place' => (int) $r['place']];
    });
    if ($done === null) return 'known';

    $editionName = GP_EDITIONS[$edition];
    $base = rtrim((string) $config['audience'], '/');
    $sent = gs_send_mail($config, $email, "Your PA Studio $editionName licence",
        'Hello' . ($name !== '' ? " $name" : '') . ",\n\nthank you for buying PA Studio $editionName. You hold founding $editionName place {$done['place']}.\n\n"
        . "Open this link to download your licence file and the program:\n\n$base/signup/confirm?t=$token\n\n"
        . "It works once, for 24 hours. If you already use PA Studio Free with this address, choose Settings > Edition in the program and pick the new file: your data stays.\n\n"
        . "Need the file again later? Ask for a new link at $base/signup with this e-mail address.\n\nYour licence: {$done['licence']}\n");
    if (!$sent) error_log('appbuilder-gateway: kelviq: the licence mail could not be handed to the mail server (' . $orderId . ')');
    gk_tell_owner($config, "Sold: $editionName to $email", "$via order $orderId: $editionName, " . ($o['amount_total'] ?? '?') . ' ' . ($o['currency'] ?? '') . ".\nBuyer: " . ($name !== '' ? "$name, " : '') . "$email\nLicence: {$done['licence']}, founding place {$done['place']}.\nLicence mail " . ($sent ? 'sent' : 'NOT sent: send a link by hand') . ".\n");
    return 'licensed';
}

/** a refund: back to Free in full, the place released */
function gk_refund(GwDb $db, array $config, array $o, int $now): string
{
    $orderId = (string) ($o['id'] ?? '');
    $row = $orderId !== '' ? $db->one('SELECT * FROM lic_orders WHERE order_id = ?', [$orderId]) : null;
    if (!$row) {
        gk_tell_owner($config, 'Refund for an unknown order', "Order $orderId was refunded, but this server has no licence for it.\n");
        return 'unknown-order';
    }
    if (strtoupper((string) ($o['status'] ?? '')) !== 'REFUNDED') {
        gk_tell_owner($config, "Partial refund: $orderId", "Order $orderId ({$row['email']}) was refunded in part. The licence is unchanged.\n");
        return 'partial';
    }
    if ($row['refunded_at'] !== null) return 'known';
    $db->transaction(function () use ($db, $row, $now) {
        $db->run('UPDATE lic_orders SET refunded_at = ? WHERE order_id = ?', [$now, $row['order_id']]);
        // the best plan still paid for on this licence (none: Free)
        $left = $db->all('SELECT edition FROM lic_orders WHERE licence_id = ? AND refunded_at IS NULL', [$row['licence_id']]);
        $plan = 'personal-free';
        foreach ($left as $x) if (GK_RANK[GK_LICENCE_PLAN[$x['edition']]] > GK_RANK[$plan]) $plan = GK_LICENCE_PLAN[$x['edition']];
        $db->run('UPDATE lic_licences SET plan = ?, maintenance_until = ? WHERE licence_id = ?', [$plan, $plan === 'personal-hero' ? $now + 2 * 365 * GL_DAY_MS : null, $row['licence_id']]);
        // the place goes back (the refund policy): the reservation this purchase used
        if ($row['reservation_id']) $db->run('DELETE FROM lic_reservations WHERE id = ?', [$row['reservation_id']]);
    });
    gk_tell_owner($config, "Refunded: {$row['email']}", "Order {$row['order_id']} was refunded in full. Licence {$row['licence_id']} is back to the plan still paid for (Free if none); the founding place is free again.\n");
    return 'refunded';
}

function gk_tell_owner(array $config, string $subject, string $text): void
{
    $owner = is_string($config['sales_email'] ?? null) ? $config['sales_email'] : '';
    if ($owner !== '') gs_send_mail($config, $owner, $subject, $text);
}
