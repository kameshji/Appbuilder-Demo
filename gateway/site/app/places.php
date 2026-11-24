<?php
/**
 * Founding places (the owner, 22 Nov 2026): 300 Free, 200 Hero and 100 Super Hero at the founding prices; after that,
 * a monthly subscription from March 2027. The people who take them are recorded, so they can be treated better.
 *
 *   GET  /v1/places                    the counts, for the PA Studio site (readable from 'site_origin' only)
 *   GET  /reserve?edition=hero          the reservation form (the site has the same form on its edition cards)
 *   POST /reserve                       edition, name, email, note -> mails a confirmation link
 *   GET  /reserve/confirm?t=...         a page with one button (mail scanners that open links do not use it up)
 *   POST /reserve/confirm               t=... -> the place is held if one is left; the person and the owner are told
 *
 * A reservation counts only when its address is confirmed, so robots cannot use up places. One held place per address
 * and edition. The caps are checked inside the transaction that holds the place. Free places are the licences the
 * sign-up has given out (signup.php refuses the 301st). Caps: 'cap_free', 'cap_hero', 'cap_superhero'.
 * Nobody pays here: the owner writes to each person with how to pay (no checkout yet).
 */
declare(strict_types=1);
if (!defined('GW')) { http_response_code(404); exit; }

const GP_EDITIONS = ['hero' => 'Hero', 'superhero' => 'Super Hero'];

function gp_caps(array $config): array
{
    return ['free' => (int) ($config['cap_free'] ?? 300), 'hero' => (int) ($config['cap_hero'] ?? 200), 'superhero' => (int) ($config['cap_superhero'] ?? 100)];
}

/**
 * Inside a transaction: wait for the edition's lock row, so the last places are given one at a time (counting with
 * FOR UPDATE over the rows themselves could deadlock two confirmations on MariaDB).
 */
function gp_lock(GwDb $db, string $edition): void
{
    if (!$db->one('SELECT edition FROM lic_places WHERE edition = ?', [$edition])) {
        try { $db->run('INSERT INTO lic_places (edition) VALUES (?)', [$edition]); } catch (PDOException $e) { if (!$db->isDuplicate($e)) throw $e; }
    }
    $db->one('SELECT edition FROM lic_places WHERE edition = ?' . $db->forUpdate(), [$edition]);
}

/** places taken: Free licences given by the sign-up; held (confirmed) reservations of the paid editions */
function gp_taken(GwDb $db, string $edition): int
{
    // Free places: sign-up addresses whose licence is Free (a buyer of a paid edition holds no Free place)
    if ($edition === 'free') return (int) ($db->one("SELECT COUNT(*) AS n FROM lic_signups s JOIN lic_licences l ON l.licence_id = s.licence_id WHERE l.plan = 'personal-free'")['n'] ?? 0);
    return (int) ($db->one('SELECT COUNT(*) AS n FROM lic_reservations WHERE edition = ? AND confirmed_at IS NOT NULL', [$edition])['n'] ?? 0);
}

function gp_counts(GwDb $db, array $config): array
{
    $out = [];
    foreach (gp_caps($config) as $edition => $cap) {
        $taken = gp_taken($db, $edition);
        $out[$edition] = ['cap' => $cap, 'taken' => min($taken, $cap), 'left' => max(0, $cap - $taken)];
    }
    return $out;
}

function gp_form(array $config, string $edition, string $note = ''): array
{
    $name = GP_EDITIONS[$edition];
    return gs_page(200, "Reserve a founding $name place", ($note ? '<p>' . gs_h($note) . '</p>' : '')
        . "<p>Founding places are limited. Leave your name and e-mail address; we send a link to confirm it, then we write to you with how to pay. Nothing is charged here.</p>"
        . '<form method="post" action="/reserve"><input type="hidden" name="edition" value="' . gs_h($edition) . '">'
        . '<label for="name">Your name</label><input id="name" name="name" required maxlength="120" autocomplete="name" style="width:100%;box-sizing:border-box;padding:.6rem;font:inherit;border:1px solid #b8c0cc;border-radius:6px">'
        . '<label for="email">E-mail address</label><input id="email" name="email" type="email" required maxlength="254" autocomplete="email">'
        . '<label for="note">What will you build? (optional)</label><input id="note" name="note" maxlength="500" style="width:100%;box-sizing:border-box;padding:.6rem;font:inherit;border:1px solid #b8c0cc;border-radius:6px">'
        . '<label class="hp" for="website">Leave this empty</label><input class="hp" id="website" name="website" tabindex="-1" autocomplete="off">'
        . '<label class="check"><input type="checkbox" name="agree" value="1" required> <span>I agree that my name and e-mail address are kept to hold my place and to write to me about it.</span></label>'
        . '<button type="submit">Reserve my place</button></form>');
}

/** the founding-places routes; null for other paths */
function gp_route(GwDb $db, array $config, array $req, int $now): ?array
{
    $path = $req['path'];
    $m = $req['method'];
    if ($path === '/v1/places' && $m === 'GET') {
        $origin = is_string($config['site_origin'] ?? null) ? $config['site_origin'] : 'https://pastudio.pothipath.com';
        return [200, new GwRaw('application/json; charset=utf-8', json_encode(['places' => gp_counts($db, $config), 'subscriptionFrom' => '2027-03'], JSON_UNESCAPED_SLASHES), [
            'Access-Control-Allow-Origin: ' . $origin, 'Vary: Origin', 'Cache-Control: public, max-age=60',
        ])];
    }
    if ($path !== '/reserve' && $path !== '/reserve/confirm') return null;
    if (!($config['reservations'] ?? true)) return gs_page(404, 'Not open', '<p>Reservations are not open yet.</p>');
    $form = [];
    if ($m === 'POST') parse_str($req['body'], $form);

    if ($path === '/reserve' && $m === 'GET') {
        $edition = (string) ($_GET['edition'] ?? 'hero');
        return isset(GP_EDITIONS[$edition]) ? gp_form($config, $edition) : gs_page(404, 'Not here', '<p>There is no such edition.</p>');
    }
    if ($path === '/reserve' && $m === 'POST') {
        $edition = (string) ($form['edition'] ?? '');
        if (!isset(GP_EDITIONS[$edition])) return gs_answer($config, $form, gs_page(400, 'Not here', '<p>There is no such edition.</p>'), 'invalid', 'There is no such edition.');
        $sent = gs_answer($config, $form, gs_page(200, 'Check your e-mail', '<p>We sent a link to confirm your address. Your place is held when you open it (it works once, for 24 hours).</p><p class="small">Nothing there after a few minutes? Look in the spam folder.</p>'), 'sent', 'A link to confirm your address is on its way.');
        if (($form['website'] ?? '') !== '') return $sent; // filled in by a robot
        $email = gs_email((string) ($form['email'] ?? ''));
        $name = trim(preg_replace('/[\x00-\x1F\x7F]+/u', ' ', (string) ($form['name'] ?? '')) ?? '');
        $note = trim(preg_replace('/[\x00-\x1F\x7F]+/u', ' ', (string) ($form['note'] ?? '')) ?? '');
        if ($email === null || $name === '' || mb_strlen($name) > 120 || mb_strlen($note) > 500 || ($form['agree'] ?? '') !== '1') {
            return gs_answer($config, $form, gp_form($config, $edition, 'Please give your name, a valid e-mail address, and agree to the text below.'), 'invalid', 'Please give your name and a valid e-mail address, and tick the box.');
        }
        $caps = gp_caps($config);
        if (gp_taken($db, $edition) >= $caps[$edition]) {
            return gs_answer($config, $form, gs_page(410, 'All places are taken', '<p>All ' . $caps[$edition] . ' founding ' . GP_EDITIONS[$edition] . ' places are taken. From March 2027 PA Studio is sold by monthly subscription.</p>'), 'full', 'All ' . $caps[$edition] . ' founding ' . GP_EDITIONS[$edition] . ' places are taken. From March 2027 PA Studio is sold by monthly subscription.');
        }
        if (gw_over_limit($db, 'rs:' . $req['address'], (int) ($config['reserve_rate_address'] ?? 5), $now, true, 3600000)) {
            return gs_answer($config, $form, gs_page(429, 'Please wait', '<p>Too many reservations from here. Try again in an hour.</p>'), 'wait', 'Too many reservations from here. Please try again in an hour.');
        }
        $held = $db->one('SELECT place FROM lic_reservations WHERE email = ? AND edition = ? AND confirmed_at IS NOT NULL', [$email, $edition]);
        if ($held) {
            // the page answers the same (an address is not revealed); the mail tells its owner the place is theirs
            gs_send_mail($config, $email, 'Your founding PA Studio ' . GP_EDITIONS[$edition] . ' place',
                "Hello,\n\nthis address already holds founding " . GP_EDITIONS[$edition] . ' place ' . (int) $held['place'] . ' of ' . $caps[$edition] . ". There is nothing more to do; we write to you with how to pay.\n");
            return $sent;
        }
        $recent = (int) ($db->one('SELECT COUNT(*) AS n FROM lic_reservations WHERE email = ? AND created_at > ?', [$email, $now - 86400000])['n'] ?? 0);
        if ($recent >= 3) return $sent;
        $token = gw_b64u(random_bytes(32));
        $db->run('INSERT INTO lic_reservations (id, edition, email, name, note, created_at, token_hash, confirmed_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)',
            ['rsv_' . bin2hex(random_bytes(6)), $edition, $email, $name, $note === '' ? null : $note, $now, hash('sha256', $token)]);
        $link = rtrim($config['audience'], '/') . '/reserve/confirm?t=' . $token;
        $ok = gs_send_mail($config, $email, 'Confirm your PA Studio ' . GP_EDITIONS[$edition] . ' place',
            "Hello $name,\n\nopen this link to confirm your address and hold your founding " . GP_EDITIONS[$edition] . " place:\n\n$link\n\nIt works once, for 24 hours. We then write to you with how to pay. If you did not ask for it, ignore this e-mail: nothing happens.\n");
        if (!$ok) {
            error_log('appbuilder-gateway: reserve: the mail could not be handed to the mail server');
            return gs_answer($config, $form, gs_page(503, 'Something went wrong', '<p>The e-mail could not be sent. Please try again later.</p>'), 'error', 'The e-mail could not be sent. Please try again later.');
        }
        return $sent;
    }

    $token = (string) ($m === 'POST' ? ($form['t'] ?? '') : ($_GET['t'] ?? ''));
    $r = preg_match('/^[A-Za-z0-9_-]{43}$/', $token) ? $db->one('SELECT * FROM lic_reservations WHERE token_hash = ?', [hash('sha256', $token)]) : null;
    if (!$r || $r['confirmed_at'] !== null || (int) $r['created_at'] < $now - GS_LINK_MS) {
        return gs_page(410, 'This link cannot be used', '<p>The link was already used or is older than 24 hours.</p>');
    }
    $edition = (string) $r['edition'];
    if ($path === '/reserve/confirm' && $m === 'GET') {
        return gs_page(200, 'Hold your place', '<p>One step: confirm, and your founding ' . gs_h(GP_EDITIONS[$edition] ?? '') . ' place is held for ' . gs_h((string) $r['email']) . '.</p>'
            . '<form method="post" action="/reserve/confirm"><input type="hidden" name="t" value="' . gs_h($token) . '"><button type="submit">Hold my place</button></form>');
    }
    if ($path === '/reserve/confirm' && $m === 'POST') {
        $cap = gp_caps($config)[$edition] ?? 0;
        $result = $db->transaction(function () use ($db, $r, $edition, $cap, $now) {
            $mine = $db->one('SELECT id, confirmed_at FROM lic_reservations WHERE id = ?' . $db->forUpdate(), [$r['id']]);
            if (!$mine || $mine['confirmed_at'] !== null) return ['used'];
            $already = $db->one('SELECT id FROM lic_reservations WHERE email = ? AND edition = ? AND confirmed_at IS NOT NULL', [$r['email'], $edition]);
            if ($already) return ['already'];
            // one confirmation at a time per edition, so two cannot both get the last place
            gp_lock($db, $edition);
            $taken = gp_taken($db, $edition);
            if ($taken >= $cap) return ['full'];
            $db->run('UPDATE lic_reservations SET confirmed_at = ?, place = ? WHERE id = ?', [$now, $taken + 1, $r['id']]);
            return ['held', $taken + 1];
        });
        $name = GP_EDITIONS[$edition];
        if ($result[0] === 'used') return gs_page(410, 'This link cannot be used', '<p>The link was already used.</p>');
        if ($result[0] === 'already') return gs_page(200, 'Your place is already held', "<p>This address already holds a founding $name place. We write to you with how to pay.</p>");
        if ($result[0] === 'full') return gs_page(410, 'All places are taken', "<p>Sorry: the last founding $name place was taken a moment ago. From March 2027 PA Studio is sold by monthly subscription.</p>");
        $place = $result[1];
        $owner = is_string($config['sales_email'] ?? null) ? $config['sales_email'] : '';
        if (filter_var($owner, FILTER_VALIDATE_EMAIL)) {
            gs_send_mail($config, $owner, "Founding $name place $place of $cap: {$r['name']}",
                "A founding $name place was held.\n\nPlace: $place of $cap\nName: {$r['name']}\nE-mail: {$r['email']}\nWhat they will build: " . ($r['note'] ?? '-') . "\nReservation: {$r['id']}\n\nWrite to them with how to pay; then make their licence with scripts/licence/admin.mjs.\n");
        }
        gs_send_mail($config, (string) $r['email'], "Your founding PA Studio $name place",
            "Hello {$r['name']},\n\nyour founding $name place is held: number $place of $cap. We write to you soon with how to pay; then you get your licence file.\n\nThank you for being one of the first.\n");
        return gs_page(200, 'Your place is held', "<p>Founding $name place <b>$place of $cap</b> is yours. We write to you soon with how to pay; then you get your licence file.</p><p class=\"small\">Thank you for being one of the first.</p>");
    }
    return gs_page(405, 'Not here', '<p>This page cannot be used like that.</p>');
}
