<?php
/**
 * Paid editions bought with Razorpay Standard Checkout (the owner, 27 Nov 2026; Razorpay's integration steps:
 * razorpay.com/docs/payments/payment-gateway/web-integration/standard/integration-steps).
 *
 *   GET  /buy?edition=hero|superhero   the form: name, e-mail address, agreement
 *   POST /buy                          makes a Razorpay order (POST /v1/orders) and shows the page that opens
 *                                      Razorpay's payment window for it (checkout.js)
 *   POST /buy/verify                   razorpay_payment_id, razorpay_order_id, razorpay_signature: the signature is
 *                                      HMAC-SHA256("<order id>|<payment id>", key secret), hex. Only when it matches,
 *                                      and Razorpay says the payment is captured for the order's amount, is the
 *                                      licence issued (kelviq.php gk_order: licence, founding place, the mailed link)
 *   POST /v1/razorpay/webhook          optional second way in (a buyer who closed the window too early) and refunds:
 *                                      order.paid, refund.processed; X-Razorpay-Signature is HMAC-SHA256(raw body,
 *                                      'razorpay_webhook_secret'), hex; each event once (x-razorpay-event-id)
 *
 * Settings: 'razorpay_key_id', 'razorpay_key_secret' (never sent to a page), 'razorpay_prices' (per edition: amount
 * in the smallest unit and currency; default USD 2999 and 6999), 'razorpay_webhook_secret'.
 * With test keys (rzp_test_...) nobody pays real money, so only the addresses in 'razorpay_test_allow' may buy: a
 * test payment gives a real licence.
 */
declare(strict_types=1);
if (!defined('GW')) { http_response_code(404); exit; }

const GR_DEFAULT_PRICES = ['hero' => ['amount' => 2999, 'currency' => 'USD'], 'superhero' => ['amount' => 6999, 'currency' => 'USD']];

function gr_keys(array $config): ?array
{
    $id = is_string($config['razorpay_key_id'] ?? null) ? $config['razorpay_key_id'] : '';
    $secret = is_string($config['razorpay_key_secret'] ?? null) ? $config['razorpay_key_secret'] : '';
    return preg_match('/^rzp_(test|live)_[A-Za-z0-9]+$/', $id) && $secret !== '' ? ['id' => $id, 'secret' => $secret, 'test' => str_starts_with($id, 'rzp_test_')] : null;
}

function gr_price(array $config, string $edition): ?array
{
    $p = (is_array($config['razorpay_prices'] ?? null) ? $config['razorpay_prices'] : GR_DEFAULT_PRICES)[$edition] ?? null;
    if (!is_array($p) || !is_int($p['amount'] ?? null) || $p['amount'] < 100 || !preg_match('/^[A-Z]{3}$/', (string) ($p['currency'] ?? ''))) return null;
    return ['amount' => $p['amount'], 'currency' => $p['currency']];
}

/** "29.99 USD" from 2999 */
function gr_money(int $amount, string $currency): string
{
    return number_format($amount / 100, 2, '.', ',') . ' ' . $currency;
}

/** a call to Razorpay's API with the key (Basic auth): [status, decoded body or null] */
function gr_api(array $config, array $keys, string $method, string $path, ?array $body = null): array
{
    $base = rtrim(is_string($config['razorpay_api'] ?? null) ? $config['razorpay_api'] : 'https://api.razorpay.com', '/');
    $headers = ['Authorization: Basic ' . base64_encode($keys['id'] . ':' . $keys['secret']), 'Content-Type: application/json', 'Accept: application/json'];
    $payload = $body === null ? null : json_encode($body, JSON_UNESCAPED_SLASHES);
    if (function_exists('curl_init')) {
        $c = curl_init($base . $path);
        curl_setopt_array($c, [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_HTTPHEADER => $headers, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 20, CURLOPT_FOLLOWLOCATION => false]);
        if ($payload !== null) curl_setopt($c, CURLOPT_POSTFIELDS, $payload);
        $out = curl_exec($c);
        $status = (int) curl_getinfo($c, CURLINFO_RESPONSE_CODE);
        curl_close($c);
    } else {
        $ctx = stream_context_create(['http' => ['method' => $method, 'header' => implode("\r\n", $headers), 'content' => $payload ?? '', 'timeout' => 20, 'ignore_errors' => true]]);
        $out = @file_get_contents($base . $path, false, $ctx);
        $status = isset($http_response_header[0]) && preg_match('/\s(\d{3})\s/', $http_response_header[0], $m) ? (int) $m[1] : 0;
    }
    $json = is_string($out) ? json_decode($out, true) : null;
    return [$status, is_array($json) ? $json : null];
}

function gr_form(array $config, string $edition, array $price, bool $test, string $note = '', array $old = []): array
{
    $name = GP_EDITIONS[$edition];
    $privacy = is_string($config['privacy_url'] ?? null) ? $config['privacy_url'] : '';
    $terms = is_string($config['terms_url'] ?? null) ? $config['terms_url'] : '';
    $agree = 'I agree to the ' . ($terms ? '<a href="' . gs_h($terms) . '">terms</a>' : 'terms') . ' and have read the ' . ($privacy ? '<a href="' . gs_h($privacy) . '">privacy notice</a>' : 'privacy notice') . '.';
    return gs_page(200, "Buy PA Studio $name", ($note ? '<p>' . gs_h($note) . '</p>' : '')
        . ($test ? '<p class="small"><b>Test mode.</b> No real money is taken; only the owner\'s test addresses can buy.</p>' : '')
        . '<p>' . gs_h($name) . ', paid once: <b>' . gs_h(gr_money($price['amount'], $price['currency'])) . '</b>. Your licence file and the download come by e-mail right after the payment.</p>'
        . '<form method="post" action="/buy"><input type="hidden" name="edition" value="' . gs_h($edition) . '">'
        . '<label for="name">Your name</label><input id="name" name="name" required maxlength="120" autocomplete="name" value="' . gs_h((string) ($old['name'] ?? '')) . '">'
        . '<label for="email">E-mail address (your licence is sent here)</label><input id="email" name="email" type="email" required maxlength="254" autocomplete="email" value="' . gs_h((string) ($old['email'] ?? '')) . '">'
        . '<label class="hp" for="website">Leave this empty</label><input class="hp" id="website" name="website" tabindex="-1" autocomplete="off">'
        . '<label class="check"><input type="checkbox" name="agree" value="1" required> <span>' . $agree . '</span></label>'
        . '<button type="submit">Continue to payment</button></form>'
        . '<p class="small">Payments are processed securely by Razorpay. We never see your card or bank details.</p>');
}

/** the page that opens Razorpay's payment window for an order; its script comes from Razorpay and one inline block */
function gr_pay_page(array $keys, array $order, string $editionName): array
{
    [$status, $raw] = gs_page(200, 'Complete your payment', '<p>PA Studio ' . gs_h($editionName) . ': <b>' . gs_h(gr_money((int) $order['amount'], (string) $order['currency'])) . '</b></p>'
        . '<p id="state" class="small">The payment window opens by itself. If it does not, choose Pay now.</p>'
        . '<button type="button" id="pay">Pay now</button>'
        . '<form id="done" method="post" action="/buy/verify"><input type="hidden" name="razorpay_payment_id"><input type="hidden" name="razorpay_order_id"><input type="hidden" name="razorpay_signature"></form>'
        . '<noscript><p>This page needs JavaScript for the payment window.</p></noscript>');
    $nonce = gw_b64u(random_bytes(16));
    $options = json_encode([
        'key' => $keys['id'], 'order_id' => $order['order_id'], 'amount' => (int) $order['amount'], 'currency' => $order['currency'],
        'name' => 'PA Studio', 'description' => "PA Studio $editionName, paid once",
        'prefill' => ['name' => $order['name'], 'email' => $order['email']], 'theme' => ['color' => '#5B21D6'],
    ], JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT);
    $script = '<script nonce="' . $nonce . '" src="https://checkout.razorpay.com/v1/checkout.js"></script><script nonce="' . $nonce . '">(function(){'
        . 'var o=' . $options . ',s=document.getElementById("state"),f=document.getElementById("done");'
        . 'o.handler=function(r){s.textContent="Payment received. Confirming…";f.razorpay_payment_id.value=r.razorpay_payment_id;f.razorpay_order_id.value=r.razorpay_order_id;f.razorpay_signature.value=r.razorpay_signature;f.submit()};'
        . 'o.modal={ondismiss:function(){s.textContent="The payment window was closed. Nothing was charged. Choose Pay now to try again."}};'
        . 'function open(){if(!window.Razorpay){s.textContent="The payment window could not be loaded. Check your connection and reload this page.";return}'
        . 'var z=new Razorpay(o);z.on("payment.failed",function(e){s.textContent="The payment did not go through: "+((e.error&&e.error.description)||"please try again or use another method.")});z.open()}'
        . 'document.getElementById("pay").addEventListener("click",open);open()})();</script>';
    $raw->body = str_replace('</main></body>', '</main>' . $script . '</body>', $raw->body);
    $raw->headers = [
        "Content-Security-Policy: default-src 'none'; script-src 'nonce-$nonce' https://checkout.razorpay.com; frame-src https://api.razorpay.com https://checkout.razorpay.com; connect-src https://api.razorpay.com https://lumberjack.razorpay.com https://lumberjack-cx.razorpay.com; img-src https: data:; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
        'Referrer-Policy: no-referrer', 'X-Frame-Options: DENY', 'Cache-Control: no-store',
    ];
    return [$status, $raw];
}

/** a paid Razorpay order becomes a licence (once): through the same code as every paid order */
function gr_fulfil(GwDb $db, array $config, array $row, string $paymentId, int $now): string
{
    $db->run('UPDATE lic_rzp_orders SET payment_id = ?, paid_at = COALESCE(paid_at, ?) WHERE order_id = ?', [$paymentId, $now, $row['order_id']]);
    return gk_order($db, $config, [
        'via' => 'Razorpay', 'id' => $row['order_id'], 'status' => 'PAID', 'plan' => ['identifier' => $row['edition']],
        'customer' => ['email' => $row['email'], 'name' => $row['name']],
        'amount_total' => number_format(((int) $row['amount']) / 100, 2, '.', ''), 'currency' => $row['currency'],
    ], $now);
}

function gr_route(GwDb $db, array $config, array $req, int $now): ?array
{
    $path = $req['path'];
    $m = $req['method'];
    if ($path === '/v1/razorpay/webhook') return gr_webhook($db, $config, $req, $now);
    if ($path !== '/buy' && $path !== '/buy/verify') return null;
    $keys = gr_keys($config);
    if ($keys === null) return gs_page(404, 'Not open', '<p>Buying is not open here yet.</p>');
    $form = [];
    if ($m === 'POST') parse_str($req['body'], $form);

    if ($path === '/buy') {
        $edition = (string) ($m === 'POST' ? ($form['edition'] ?? '') : ($_GET['edition'] ?? 'hero'));
        $price = isset(GP_EDITIONS[$edition]) ? gr_price($config, $edition) : null;
        if ($price === null) return gs_page(404, 'Not here', '<p>There is no such edition.</p>');
        if ($m === 'GET') return gr_form($config, $edition, $price, $keys['test']);
        if ($m !== 'POST') return gs_page(405, 'Not here', '<p>This page cannot be used like that.</p>');
        if (($form['website'] ?? '') !== '') return gs_page(200, 'Thank you', '<p>Thank you.</p>'); // a robot
        $email = gs_email((string) ($form['email'] ?? ''));
        $name = trim(preg_replace('/[\x00-\x1F\x7F]+/u', ' ', (string) ($form['name'] ?? '')) ?? '');
        if ($email === null || $name === '' || mb_strlen($name) > 120 || ($form['agree'] ?? '') !== '1') {
            return gr_form($config, $edition, $price, $keys['test'], 'Please give your name, a valid e-mail address, and agree to the terms.', $form);
        }
        if ($keys['test']) {
            $allow = array_map('strtolower', array_filter(is_array($config['razorpay_test_allow'] ?? null) ? $config['razorpay_test_allow'] : [], 'is_string'));
            if (!in_array($email, $allow, true)) return gs_page(403, 'Not open yet', '<p>Buying is being tested and is not open yet. Please come back soon.</p>');
        }
        // founding places: a buyer without a held place needs a free one
        $holds = $db->one('SELECT id FROM lic_reservations WHERE email = ? AND edition = ? AND confirmed_at IS NOT NULL', [$email, $edition]);
        $caps = gp_caps($config);
        if (!$holds && gp_taken($db, $edition) >= $caps[$edition]) {
            return gs_page(410, 'All places are taken', '<p>All ' . $caps[$edition] . ' founding ' . GP_EDITIONS[$edition] . ' places are taken. From March 2027 PA Studio is sold by monthly subscription.</p>');
        }
        if (gw_over_limit($db, 'by:' . $req['address'], (int) ($config['buy_rate_address'] ?? 10), $now, true, 3600000)) {
            return gs_page(429, 'Please wait', '<p>Too many tries from here. Please try again in an hour.</p>');
        }
        $receipt = 'pa_' . bin2hex(random_bytes(8));
        [$status, $o] = gr_api($config, $keys, 'POST', '/v1/orders', ['amount' => $price['amount'], 'currency' => $price['currency'], 'receipt' => $receipt, 'notes' => ['edition' => $edition, 'email' => $email]]);
        if ($status === 401) {
            error_log('appbuilder-gateway: razorpay: the API key was refused (401)');
            return gs_page(503, 'Something went wrong', '<p>Payments are not available at the moment. Please try again later.</p>');
        }
        if ($status !== 200 || !is_string($o['id'] ?? null) || !preg_match('/^order_[A-Za-z0-9]+$/', $o['id'])) {
            error_log('appbuilder-gateway: razorpay: order not created (' . $status . ' ' . ($o['error']['description'] ?? '') . ')');
            return gs_page(503, 'Something went wrong', '<p>The payment could not be started. Please try again in a moment.</p>');
        }
        $db->run('INSERT INTO lic_rzp_orders (order_id, receipt, email, name, edition, amount, currency, created_at, payment_id, paid_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)',
            [$o['id'], $receipt, $email, $name, $edition, $price['amount'], $price['currency'], $now]);
        return gr_pay_page($keys, ['order_id' => $o['id'], 'amount' => $price['amount'], 'currency' => $price['currency'], 'name' => $name, 'email' => $email], GP_EDITIONS[$edition]);
    }

    // /buy/verify
    if ($m !== 'POST') return gs_page(405, 'Not here', '<p>This page cannot be used like that.</p>');
    $orderId = (string) ($form['razorpay_order_id'] ?? '');
    $paymentId = (string) ($form['razorpay_payment_id'] ?? '');
    $signature = (string) ($form['razorpay_signature'] ?? '');
    if (!preg_match('/^order_[A-Za-z0-9]+$/', $orderId) || !preg_match('/^pay_[A-Za-z0-9]+$/', $paymentId) || !preg_match('/^[a-f0-9]{64}$/', $signature)) {
        return gs_page(400, 'Payment not confirmed', '<p>The payment details are incomplete. If money was taken, write to us and we sort it out.</p>');
    }
    if (!hash_equals(hash_hmac('sha256', $orderId . '|' . $paymentId, $keys['secret']), $signature)) {
        return gs_page(400, 'Payment not confirmed', '<p>The payment could not be confirmed. Nothing was unlocked. If money was taken, write to us and we sort it out.</p>');
    }
    $row = $db->one('SELECT * FROM lic_rzp_orders WHERE order_id = ?', [$orderId]);
    if (!$row) return gs_page(400, 'Payment not confirmed', '<p>This order is not known here. If money was taken, write to us and we sort it out.</p>');
    // the signature says this payment belongs to this order; Razorpay says whether the money is taken, and how much
    [$status, $p] = gr_api($config, $keys, 'GET', '/v1/payments/' . $paymentId);
    if ($status === 200 && ($p['status'] ?? '') === 'authorized' && ($p['order_id'] ?? '') === $orderId) {
        [$status, $p] = gr_api($config, $keys, 'POST', '/v1/payments/' . $paymentId . '/capture', ['amount' => (int) $row['amount'], 'currency' => $row['currency']]);
    }
    $paid = $status === 200 && ($p['status'] ?? '') === 'captured' && ($p['order_id'] ?? '') === $orderId && (int) ($p['amount'] ?? 0) === (int) $row['amount'] && ($p['currency'] ?? '') === $row['currency'];
    if (!$paid) {
        error_log('appbuilder-gateway: razorpay: signature valid but payment not captured (' . $orderId . ', ' . $status . ' ' . ($p['status'] ?? '') . ')');
        return gs_page(202, 'Payment is being confirmed', '<p>Your payment is being confirmed by the bank. Your licence e-mail follows as soon as it is; nothing more to do. Nothing after an hour? Write to us.</p>');
    }
    gr_fulfil($db, $config, $row, $paymentId, $now);
    $thanks = is_string($config['site_origin'] ?? null) ? rtrim($config['site_origin'], '/') . '/thanks/' : '';
    return gs_page(200, 'Thank you', '<p>Your payment is confirmed. We sent the link to your licence file and the download to <b>' . gs_h($row['email']) . '</b>. It works once, for 24 hours.</p>'
        . '<p class="small">Nothing there after a few minutes? Look in the spam folder.</p>' . ($thanks ? '<p><a class="button" href="' . gs_h($thanks) . '">What happens next</a></p>' : ''));
}

/** Razorpay's webhook: a paid order whose buyer never came back to /buy/verify, and refunds */
function gr_webhook(GwDb $db, array $config, array $req, int $now): array
{
    if ($req['method'] !== 'POST') throw new GwError(405, 'method_not_allowed', 'POST only.');
    $secret = is_string($config['razorpay_webhook_secret'] ?? null) ? $config['razorpay_webhook_secret'] : '';
    if ($secret === '') throw new GwError(401, 'not_set_up', 'The Razorpay webhook is not set up on this server yet.');
    $given = strtolower((string) ($_SERVER['HTTP_X_RAZORPAY_SIGNATURE'] ?? ''));
    if ($given === '' || !hash_equals(hash_hmac('sha256', $req['body'], $secret), $given)) throw new GwError(400, 'bad_signature', 'The signature does not match.');
    $event = json_decode($req['body'], true);
    if (!is_array($event) || !is_string($event['event'] ?? null)) throw new GwError(400, 'bad_request', 'Not an event.');
    $eventId = 'rzp:' . mb_substr((string) ($_SERVER['HTTP_X_RAZORPAY_EVENT_ID'] ?? hash('sha256', $req['body'])), 0, 60);
    if ($db->one('SELECT id FROM lic_kelviq_events WHERE id = ?', [$eventId])) return [200, ['received' => true, 'duplicate' => true]];
    $pay = is_array($event['payload']['payment']['entity'] ?? null) ? $event['payload']['payment']['entity'] : [];
    $result = 'ignored';
    if ($event['event'] === 'order.paid') {
        $orderId = (string) ($event['payload']['order']['entity']['id'] ?? '');
        $row = $orderId !== '' ? $db->one('SELECT * FROM lic_rzp_orders WHERE order_id = ?', [$orderId]) : null;
        $ok = $row && ($pay['status'] ?? '') === 'captured' && (int) ($pay['amount'] ?? 0) === (int) $row['amount'] && ($pay['currency'] ?? '') === $row['currency'];
        $result = $ok ? gr_fulfil($db, $config, $row, (string) ($pay['id'] ?? ''), $now) : ($row ? 'not-paid' : 'unknown-order');
    } elseif ($event['event'] === 'refund.processed') {
        $paymentId = (string) ($event['payload']['refund']['entity']['payment_id'] ?? '');
        $row = $paymentId !== '' ? $db->one('SELECT * FROM lic_rzp_orders WHERE payment_id = ?', [$paymentId]) : null;
        // in full when everything paid has gone back (amount_refunded is the sum of all refunds of the payment)
        $full = $row && (int) ($pay['amount_refunded'] ?? $event['payload']['refund']['entity']['amount'] ?? 0) >= (int) $row['amount'];
        $result = $row ? gk_refund($db, $config, ['id' => $row['order_id'], 'status' => $full ? 'REFUNDED' : 'PARTIAL_REFUND'], $now) : 'unknown-order';
    }
    $db->run('INSERT INTO lic_kelviq_events (id, type, result, received_at) VALUES (?, ?, ?, ?)', [$eventId, mb_substr($event['event'], 0, 40), mb_substr($result, 0, 24), $now]);
    return [200, ['received' => true, 'result' => $result]];
}
