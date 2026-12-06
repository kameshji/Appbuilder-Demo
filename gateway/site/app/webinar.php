<?php
/**
 * Webinar booking and the newsletter list (the owner, 5 Dec 2026), in the look of pothipath.com.
 *
 *   GET  /webinar[?slot=en|hi]        the landing page with the booking form
 *   POST /webinar                     slot, name, email, whatsapp, newsletter, agree -> booked: the page and an e-mail
 *                                     with the Google Meet link, a calendar link and the WhatsApp community link
 *   GET  /newsletter/unsubscribe?t=   a page with one button (mail scanners that open links do not use it up)
 *   POST /newsletter/unsubscribe      t=... -> off the list
 *   GET  /webinar/count?k=            the owner's page: bookings per session, names and times (no e-mail or phone).
 *                                     The key is kept outside the repo; only its SHA-256 is here. A wrong key is a 404.
 *
 * A booking needs no e-mail confirmation (the session is tomorrow): the confirmation itself goes to the address given.
 * Booking the same slot again with the same address sends the confirmation again and keeps one row. The owner
 * ('sales_email') is told of each booking. Subscribers are only those who ticked the newsletter box.
 *
 * Settings (config.php may override): 'webinar_slots', 'whatsapp_community_url'.
 */
declare(strict_types=1);
if (!defined('GW')) { http_response_code(404); exit; }

const GWB_SLOTS = [
    'en' => ['label' => 'English', 'when' => 'Sunday 6 December, 2:00 to 3:00 pm IST', 'start' => '2026-12-06T14:00:00+05:30', 'end' => '2026-12-06T15:00:00+05:30', 'meet' => 'https://meet.google.com/yew-ukzm-pzb'],
    'hi' => ['label' => 'Hinglish', 'when' => 'Sunday 6 December, 4:00 to 5:00 pm IST', 'start' => '2026-12-06T16:00:00+05:30', 'end' => '2026-12-06T17:00:00+05:30', 'meet' => 'https://meet.google.com/shj-kuxu-hgt'],
];
/** the WhatsApp community invite link; empty until the owner has made the community */
const GWB_COUNT_KEY_HASH = '347a84b8e57ecc32f8ee77c227a648dfbdcd807ecf78852c76548fa4775d7124';
const GWB_WHATSAPP = 'https://chat.whatsapp.com/Hiz9ORa0RkFHurHuV6jX5M';

function gwb_slots(array $config): array
{
    return is_array($config['webinar_slots'] ?? null) ? $config['webinar_slots'] : GWB_SLOTS;
}

function gwb_whatsapp(array $config): string
{
    $u = is_string($config['whatsapp_community_url'] ?? null) ? $config['whatsapp_community_url'] : GWB_WHATSAPP;
    return preg_match('#^https://(chat\.whatsapp\.com|whatsapp\.com/channel)/[A-Za-z0-9]+$#', $u) ? $u : '';
}

function gwb_ms(string $iso): int
{
    return (int) ((new DateTimeImmutable($iso))->format('U')) * 1000;
}

/** a link that opens Google Calendar with the session filled in */
function gwb_calendar_link(array $slot): string
{
    $f = fn (string $iso) => (new DateTimeImmutable($iso))->setTimezone(new DateTimeZone('UTC'))->format('Ymd\THis\Z');
    return 'https://calendar.google.com/calendar/render?' . http_build_query([
        'action' => 'TEMPLATE', 'text' => 'PA Studio live webinar (' . $slot['label'] . ')', 'dates' => $f($slot['start']) . '/' . $f($slot['end']),
        'details' => "Join on Google Meet: {$slot['meet']}\n\nA free live hour with Pothipath: a real app built in PA Studio, then your questions.", 'location' => $slot['meet'],
    ]);
}

/** an Indian number of 10 digits gets +91; others must be given with their country code */
function gwb_phone(string $raw): ?string
{
    $d = preg_replace('/[\s().-]+/', '', trim($raw)) ?? '';
    if (preg_match('/^0?([6-9]\d{9})$/', $d, $m)) return '+91' . $m[1];
    if (preg_match('/^(\+|00)([1-9]\d{7,14})$/', $d, $m)) return '+' . $m[2];
    return null;
}

/** the Pothipath logo mark (as on pothipath.com), inside the page: the gateway serves no files of its own */
function gwb_logo(): string
{
    static $uri = null;
    return $uri ??= 'data:image/webp;base64,' . base64_encode((string) file_get_contents(__DIR__ . '/logo-mark.webp'));
}

function gwb_page(int $status, string $title, string $body, bool $wide = false, string $tag = 'PA Studio live webinar'): array
{
    $css = ':root{--paper:#FCFAF5;--parchment:#F6F1E7;--sepia:#E3D9C6;--ink:#141A2E;--ink-soft:#3A415A;--saffron:#C8791B;--ochre:#9A5A12;--soft:#F1B24A;--card:#FFFDF9}'
        . '*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}body{margin:0;background:var(--paper);color:var(--ink);font:17px/1.6 Inter,"Helvetica Neue",Arial,system-ui,sans-serif}'
        . 'a{color:var(--ochre)}a:focus-visible,button:focus-visible,input:focus-visible{outline:3px solid var(--soft);outline-offset:2px}'
        . '.top{border-bottom:1px solid var(--sepia);background:var(--paper)}.top div{max-width:1120px;margin:0 auto;padding:1rem 1.25rem;display:flex;justify-content:space-between;align-items:center}'
        . '.brand{display:inline-flex;align-items:center;gap:.6rem;color:var(--ink);text-decoration:none}.brand img{display:block;height:46px;width:auto}'
        . '.brand b{display:flex;flex-direction:column;line-height:1;font-family:Fraunces,Georgia,"Times New Roman",serif;font-size:1.45rem;font-weight:600;letter-spacing:-.01em}'
        . '.brand b span{font-family:Inter,Arial,sans-serif;font-size:.6rem;font-weight:600;letter-spacing:.34em;text-transform:uppercase;color:var(--ink-soft);margin-top:.3rem}.top small{color:var(--ink-soft);text-align:right}'
        . '.wrap{max-width:' . ($wide ? '1120px' : '640px') . ';margin:0 auto;padding:3rem 1.25rem 4rem}'
        . '.grid{display:grid;gap:3rem;align-items:start}@media(min-width:900px){.grid{grid-template-columns:1.1fr .9fr}}'
        . 'h1,h2{font-family:Fraunces,Georgia,"Times New Roman",serif;font-weight:600;letter-spacing:-.02em;line-height:1.12;margin:0 0 1rem}h1{font-size:clamp(2.1rem,1.4rem + 3vw,3.4rem)}h2{font-size:1.5rem}'
        . '.when{display:inline-block;margin-bottom:1.2rem;padding:.3rem .8rem;border-radius:999px;background:var(--parchment);border:1px solid var(--sepia);color:var(--ochre);font-weight:600;font-size:.92rem}'
        . '.lead{font-size:1.2rem;color:var(--ink-soft);max-width:34rem}ul.see{padding:0;margin:1.6rem 0;list-style:none}ul.see li{padding:.55rem 0 .55rem 1.9rem;position:relative;border-bottom:1px solid var(--sepia)}'
        . 'ul.see li:before{content:"";position:absolute;left:.2rem;top:1.05rem;width:.7rem;height:.7rem;border-radius:50%;background:var(--soft);box-shadow:0 0 0 3px #F1B24A33}'
        . '.need{margin:1.6rem 0;padding:1.1rem 1.3rem;border-left:4px solid var(--saffron);background:var(--parchment);border-radius:0 12px 12px 0}.need p{margin:0}'
        . '.gift{display:flex;gap:.9rem;align-items:center;margin-top:1.2rem;color:var(--ink-soft)}.gift svg{flex:none;width:2.2rem;height:2.2rem;color:var(--saffron)}'
        . '.card{background:var(--card);border:1px solid var(--sepia);border-radius:22px;padding:1.8rem;box-shadow:0 30px 60px -40px rgba(20,26,46,.35)}'
        . 'fieldset{border:0;margin:0 0 .4rem;padding:0}legend{font-weight:600;margin-bottom:.6rem}.slot{display:block;margin-bottom:.6rem}.slot input{position:absolute;opacity:0}'
        . '.slot span{display:block;padding:.85rem 1rem;border:1.5px solid var(--sepia);border-radius:14px;cursor:pointer;background:var(--paper)}.slot b{display:block}.slot small{color:var(--ink-soft)}'
        . '.slot input:checked+span{border-color:var(--saffron);background:#FBF1E1;box-shadow:inset 0 0 0 1px var(--saffron)}.slot input:focus-visible+span{outline:3px solid var(--soft);outline-offset:2px}.slot.closed span{opacity:.5;cursor:not-allowed}'
        . 'label.f{display:block;font-weight:600;font-size:.92rem;margin:1rem 0 .35rem}input.t{width:100%;padding:.8rem .95rem;font:inherit;border:1.5px solid var(--sepia);border-radius:12px;background:#fff;color:var(--ink)}input.t:focus{border-color:var(--saffron)}'
        . '.hint{font-size:.84rem;color:var(--ink-soft);margin:.3rem 0 0}.check{display:flex;gap:.6rem;align-items:flex-start;margin-top:1rem;font-size:.92rem;color:var(--ink-soft)}.check input{margin-top:.3rem;accent-color:var(--saffron);width:1.05rem;height:1.05rem;flex:none}'
        . 'button,.btn{display:inline-flex;justify-content:center;align-items:center;gap:.5rem;width:100%;margin-top:1.4rem;padding:1rem 1.2rem;font:inherit;font-weight:600;color:var(--paper);background:var(--ink);border:0;border-radius:999px;text-decoration:none;cursor:pointer}button:hover,.btn:hover{background:#2A3354}'
        . '.btn.alt{background:transparent;color:var(--ink);border:1.5px solid var(--ink)}.btn.alt:hover{background:var(--parchment)}.btn.wa{background:#1F7A4D}.btn.wa:hover{background:#18633E}'
        . '.note{padding:.8rem 1rem;border-radius:12px;background:#FBEDEA;border:1px solid #EBC3B8;color:#7A2E1C;margin-bottom:1rem}.small{font-size:.86rem;color:var(--ink-soft)}.hp{position:absolute;left:-10000px}'
        . '.done{font-size:1.05rem}.done .meet{font-size:1.1rem;font-weight:600;word-break:break-all}footer{border-top:1px solid var(--sepia);color:var(--ink-soft);font-size:.86rem}footer div{max-width:1120px;margin:0 auto;padding:1.4rem 1.25rem}';
    $html = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
        . '<title>' . gs_h($title) . ' · Pothipath</title><meta name="description" content="A free live webinar on PA Studio by Pothipath: watch a real app being built, then ask anything.">'
        . '<style>' . $css . '</style></head><body><header class="top"><div><a class="brand" href="https://pothipath.com/" aria-label="Pothipath Studio"><img src="' . gwb_logo() . '" alt="" width="29" height="46"><b>pothipath<span>Studio</span></b></a><small>' . gs_h($tag) . '</small></div></header>'
        . '<main class="wrap">' . $body . '</main><footer><div>Pothipath Studio · <a href="https://pastudio.pothipath.com/">PA Studio</a> · <a href="https://pothipath.com/">pothipath.com</a></div></footer></body></html>';
    return [$status, new GwRaw('text/html; charset=utf-8', $html, [
        "Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
        'Referrer-Policy: no-referrer', 'X-Frame-Options: DENY', 'Cache-Control: no-store',
    ])];
}

function gwb_form(array $config, int $now, array $f = [], string $note = ''): array
{
    $slots = gwb_slots($config);
    $pick = (string) ($f['slot'] ?? ($_GET['slot'] ?? ''));
    $open = array_filter($slots, fn ($s) => gwb_ms($s['end']) > $now);
    if (!isset($open[$pick])) $pick = (string) array_key_first($open);
    $v = fn (string $k) => gs_h((string) ($f[$k] ?? ''));
    $radios = '';
    foreach ($slots as $id => $s) {
        $closed = !isset($open[$id]);
        $radios .= '<label class="slot' . ($closed ? ' closed' : '') . '"><input type="radio" name="slot" value="' . gs_h($id) . '"' . ($id === $pick ? ' checked' : '') . ($closed ? ' disabled' : '') . ' required>'
            . '<span><b>' . gs_h($s['label']) . ' session</b><small>' . gs_h($s['when']) . ($closed ? ' · over' : '') . '</small></span></label>';
    }
    $gift = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7M7.5 8a2.5 2.5 0 0 1 0-5C11 3 12 8 12 8s1-5 4.5-5a2.5 2.5 0 0 1 0 5"/></svg>';
    $form = $open
        ? '<form method="post" action="/webinar" class="card" novalidate>' . ($note ? '<p class="note" role="alert">' . gs_h($note) . '</p>' : '')
            . '<h2>Book your seat</h2><fieldset><legend>Choose a session</legend>' . $radios . '</fieldset>'
            . '<label class="f" for="name">Your name</label><input class="t" id="name" name="name" required maxlength="120" autocomplete="name" value="' . $v('name') . '">'
            . '<label class="f" for="email">E-mail address</label><input class="t" id="email" name="email" type="email" required maxlength="254" autocomplete="email" value="' . $v('email') . '">'
            . '<label class="f" for="whatsapp">WhatsApp number</label><input class="t" id="whatsapp" name="whatsapp" type="tel" required maxlength="20" autocomplete="tel" inputmode="tel" placeholder="98765 43210" value="' . $v('whatsapp') . '">'
            . '<p class="hint">Indian numbers can be 10 digits; others with their country code, for example +44 7700 900123.</p>'
            . '<label class="hp" for="website">Leave this empty</label><input class="hp" id="website" name="website" tabindex="-1" autocomplete="off">'
            . '<label class="check"><input type="checkbox" name="newsletter" value="1"' . (($f['newsletter'] ?? '') === '1' ? ' checked' : '') . '><span>Also send me the Pothipath newsletter every two weeks: AI and PA Studio articles. Unsubscribe any time.</span></label>'
            . '<label class="check"><input type="checkbox" name="agree" value="1" required' . (($f['agree'] ?? '') === '1' ? ' checked' : '') . '><span>Pothipath may keep my name, e-mail address and WhatsApp number to send me the webinar details.</span></label>'
            . '<button type="submit">Book my seat</button><p class="small" style="margin-top:.8rem">Free. The joining link comes on this page and by e-mail straight away.</p></form>'
        : '<div class="card"><h2>Booking has closed</h2><p>Both sessions are over. Thank you for your interest; the recordings and the next dates will be on <a href="https://pastudio.pothipath.com/">pastudio.pothipath.com</a>.</p></div>';
    return gwb_page(200, 'Free live webinar: build an app in one sitting', '<div class="grid"><section>'
        . '<span class="when">Free · live on Google Meet · Sunday 6 December</span>'
        . '<h1>From a stock sheet to an app on your phone, in one sitting.</h1>'
        . '<p class="lead">A free live hour with Pothipath. Watch a real app being built in PA Studio, start to finish, then ask anything.</p>'
        . '<ul class="see"><li>A real app built live, with no code</li><li>Stock counted on an Android phone</li><li>An alert that tells you when stock runs low</li><li>Your own questions, answered live</li></ul>'
        . '<div class="need"><p><b>All you need:</b> an open mind, and the willingness to take things into your own hands.</p></div>'
        . '<p class="gift">' . $gift . '<span>A surprise gift for everyone who joins live.</span></p>'
        . '<p class="small">Two sessions with the same content: English at 2 pm, Hinglish at 4 pm (IST). PA Studio runs on your own Windows computer, and your data stays with you.</p>'
        . '</section>' . $form . '</div>', true);
}

function gwb_route(GwDb $db, array $config, array $req, int $now): ?array
{
    $path = $req['path'];
    $m = $req['method'];
    if ($path === '/newsletter/unsubscribe') return gwb_unsubscribe($db, $config, $req, $now);
    if ($path === '/webinar/count') return gwb_count($db, $config, $m);
    if ($path !== '/webinar') return null;
    if ($m === 'GET') return gwb_form($config, $now);
    if ($m !== 'POST') return gwb_page(405, 'Not here', '<p>This page cannot be used like that.</p>');
    parse_str($req['body'], $f);
    if (($f['website'] ?? '') !== '') return gwb_page(200, 'Booked', '<h1>You are booked</h1><p>Check your e-mail.</p>'); // a robot
    $slots = gwb_slots($config);
    $id = (string) ($f['slot'] ?? '');
    $name = trim(preg_replace('/[\x00-\x1F\x7F]+/u', ' ', (string) ($f['name'] ?? '')) ?? '');
    $email = gs_email((string) ($f['email'] ?? ''));
    $phone = gwb_phone((string) ($f['whatsapp'] ?? ''));
    if (!isset($slots[$id]) || gwb_ms($slots[$id]['end']) <= $now) return gwb_form($config, $now, $f, 'Please choose a session that is still open.');
    if ($name === '' || mb_strlen($name) > 120) return gwb_form($config, $now, $f, 'Please give your name.');
    if ($email === null) return gwb_form($config, $now, $f, 'Please give a valid e-mail address.');
    if ($phone === null) return gwb_form($config, $now, $f, 'Please give a WhatsApp number: 10 digits for India, or with the country code.');
    if (($f['agree'] ?? '') !== '1') return gwb_form($config, $now, $f, 'Please tick the box that lets us keep your details for the webinar.');
    if (gw_over_limit($db, 'wb:' . $req['address'], (int) ($config['webinar_rate_address'] ?? 12), $now, true, 3600000)) {
        return gwb_page(429, 'Please wait', '<h1>Please wait a little</h1><p>Too many bookings from here. Try again in an hour.</p>');
    }
    $slot = $slots[$id];
    $news = ($f['newsletter'] ?? '') === '1';
    $old = $db->one('SELECT id FROM web_bookings WHERE email = ? AND slot = ?', [$email, $id]);
    if ($old) {
        $db->run('UPDATE web_bookings SET name = ?, phone = ?, newsletter = ? WHERE id = ?', [$name, $phone, $news ? 1 : 0, $old['id']]);
        $bid = (string) $old['id'];
    } else {
        $bid = 'wb_' . bin2hex(random_bytes(6));
        $db->run('INSERT INTO web_bookings (id, slot, name, email, phone, newsletter, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [$bid, $id, $name, $email, $phone, $news ? 1 : 0, $now]);
    }
    $unsub = '';
    if ($news) {
        $token = gwb_unsub_token($config, $email);
        $sub =$db->one('SELECT email FROM news_subscribers WHERE email = ?', [$email]);
        if ($sub) $db->run('UPDATE news_subscribers SET name = ?, token_hash = ?, unsubscribed_at = NULL WHERE email = ?', [$name, hash('sha256', $token), $email]);
        else $db->run('INSERT INTO news_subscribers (email, name, source, created_at, token_hash, unsubscribed_at) VALUES (?, ?, ?, ?, ?, NULL)', [$email, $name, 'webinar', $now, hash('sha256', $token)]);
        $unsub = rtrim((string) $config['audience'], '/') . '/newsletter/unsubscribe?t=' . $token;
    }
    $cal = gwb_calendar_link($slot);
    $wa = gwb_whatsapp($config);
    $first = preg_split('/\s+/', $name)[0];
    $text = "Hello $first,\n\nyour seat is booked for the PA Studio live webinar.\n\nSession: {$slot['label']}\nWhen: {$slot['when']}\nJoin on Google Meet: {$slot['meet']}\n\n"
        . "Add it to your calendar: $cal\n\n"
        . "The meeting opens a few minutes before the start. Join from a computer or a phone; if Meet asks you to wait, you will be let in.\n"
        . "All you need: an open mind, and the willingness to take things into your own hands. And stay to the end: there is a surprise gift for everyone who joins live.\n\n"
        . ($wa ? "Join the Pothipath WhatsApp community for reminders and daily tips: $wa\n\n" : '')
        . ($news ? "You are also on the Pothipath newsletter (every two weeks, AI and PA Studio). To stop it: $unsub\n\n" : '')
        . "See you on Sunday,\nKamesh, Pothipath\nhttps://pastudio.pothipath.com\n";
    $sent = gs_send_mail($config, $email, 'Booked: PA Studio live webinar, ' . $slot['when'], $text);
    if (!$sent) error_log('appbuilder-gateway: webinar: the confirmation could not be handed to the mail server');
    $owner = is_string($config['sales_email'] ?? null) ? $config['sales_email'] : '';
    if (filter_var($owner, FILTER_VALIDATE_EMAIL)) {
        $count = (int) ($db->one('SELECT COUNT(*) AS n FROM web_bookings WHERE slot = ?', [$id])['n'] ?? 0);
        gs_send_mail($config, $owner, "Webinar booking ({$slot['label']}, $count so far): $name",
            "Session: {$slot['label']} ({$slot['when']})\nName: $name\nE-mail: $email\nWhatsApp: $phone\nNewsletter: " . ($news ? 'yes' : 'no') . "\nBooking: $bid\nBookings for this session so far: $count\n", $email);
    }
    return gwb_page(200, 'You are booked', '<div class="card done"><span class="when">' . gs_h($slot['label']) . ' session · ' . gs_h($slot['when']) . '</span>'
        . '<h1>You are booked, ' . gs_h($first) . '.</h1>'
        . '<p>Here is your joining link. ' . ($sent ? 'We have also sent it to <b>' . gs_h($email) . '</b>.' : 'Keep it: the e-mail could not be sent just now.') . '</p>'
        . '<p class="meet"><a href="' . gs_h($slot['meet']) . '">' . gs_h($slot['meet']) . '</a></p>'
        . '<a class="btn" href="' . gs_h($slot['meet']) . '">Open Google Meet</a>'
        . '<a class="btn alt" href="' . gs_h($cal) . '">Add to Google Calendar</a>'
        . ($wa ? '<a class="btn wa" href="' . gs_h($wa) . '">Join our WhatsApp community</a>' : '')
        . '<p class="small" style="margin-top:1.2rem">The meeting opens a few minutes before the start. Stay to the end for the surprise gift.' . ($news ? ' You are on the newsletter too; every issue has a link to stop it.' : '') . '</p></div>');
}

/** the same unsubscribe link for an address every time (each newsletter issue carries it); kept only as its SHA-256 */
function gwb_unsub_token(array $config, string $email): string
{
    $seed = (string) ($config['licence_signing_seed'] ?? '');
    return $seed === '' ? gw_b64u(random_bytes(32)) : gw_b64u(hash_hmac('sha256', 'newsletter-unsubscribe:' . $email, $seed, true));
}

function gwb_unsubscribe(GwDb $db, array $config, array $req, int $now): array
{
    $form = [];
    if ($req['method'] === 'POST') parse_str($req['body'], $form);
    $token = (string) ($req['method'] === 'POST' ? ($form['t'] ?? '') : ($_GET['t'] ?? ''));
    $r = preg_match('/^[A-Za-z0-9_-]{43}$/', $token) ? $db->one('SELECT email, unsubscribed_at FROM news_subscribers WHERE token_hash = ?', [hash('sha256', $token)]) : null;
    if (!$r) return gwn_page(404, 'Link not found', '<div class="card"><h1>This link is not known</h1><p>It may be from an older e-mail. Write to us and we take you off the list.</p></div>');
    if ($req['method'] === 'GET') {
        if ($r['unsubscribed_at'] !== null) return gwn_page(200, 'Unsubscribed', '<div class="card"><h1>You are off the list</h1><p>' . gs_h((string) $r['email']) . ' gets no more newsletters.</p></div>');
        return gwn_page(200, 'Unsubscribe', '<div class="card"><h1>Stop the newsletter?</h1><p>' . gs_h((string) $r['email']) . ' will get no more Pothipath newsletters.</p>'
            . '<form method="post" action="/newsletter/unsubscribe"><input type="hidden" name="t" value="' . gs_h($token) . '"><button type="submit">Unsubscribe</button></form></div>');
    }
    $db->run('UPDATE news_subscribers SET unsubscribed_at = ? WHERE token_hash = ? AND unsubscribed_at IS NULL', [$now, hash('sha256', $token)]);
    return gwn_page(200, 'Unsubscribed', '<div class="card"><h1>You are off the list</h1><p>' . gs_h((string) $r['email']) . ' gets no more newsletters.</p></div>');
}

/**
 * cron: one reminder to everyone booked, in the hour before their session starts (once each; booked in the last ten
 * minutes means the confirmation is fresh enough). The sends are kept in news_sends as 'remind-<slot>'.
 */
function gwb_send_reminders(GwDb $db, array $config, int $now): int
{
    $sent = 0;
    $max = (int) ($config['webinar_remind_per_run'] ?? 40);
    foreach (gwb_slots($config) as $id => $slot) {
        $start = gwb_ms($slot['start']);
        $from = $start - 3600000;
        if ($now < $from || $now >= $start) continue;
        $key = 'remind-' . $id;
        $rows = $db->all('SELECT b.name, b.email FROM web_bookings b WHERE b.slot = ? AND b.created_at < ? AND NOT EXISTS (SELECT 1 FROM news_sends s WHERE s.issue = ? AND s.email = b.email) ORDER BY b.created_at', [$id, $now - (int) ($config['webinar_remind_min_age'] ?? 600000), $key]);
        foreach ($rows as $r) {
            if ($sent >= $max) return $sent;
            $db->run('INSERT INTO news_sends (issue, email, sent_at) VALUES (?, ?, ?)', [$key, $r['email'], $now]);
            $first = preg_split('/\s+/', trim((string) $r['name']))[0];
            $mins = max(1, (int) round(($start - $now) / 60000));
            $text = "Hello $first,\n\nthe PA Studio live webinar starts in about $mins minutes.\n\nSession: {$slot['label']}\nWhen: {$slot['when']}\nJoin on Google Meet: {$slot['meet']}\n\n"
                . "The meeting opens a few minutes before the start; if Meet asks you to wait, you will be let in.\nStay to the end: there is a surprise gift for everyone who joins live.\n\nSee you soon,\nKamesh, Pothipath\n";
            if (gs_send_mail($config, (string) $r['email'], 'Starting soon: PA Studio live webinar (' . $slot['label'] . ')', $text)) $sent++;
        }
    }
    return $sent;
}

/** the owner's count page; anything but the right key looks like a page that does not exist */
function gwb_count(GwDb $db, array $config, string $method): array
{
    $want = is_string($config['webinar_count_key_hash'] ?? null) ? $config['webinar_count_key_hash'] : GWB_COUNT_KEY_HASH;
    $key = (string) ($_GET['k'] ?? '');
    if ($method !== 'GET' || !preg_match('/^[A-Za-z0-9_-]{43}$/', $key) || !hash_equals($want, hash('sha256', $key))) {
        return gwb_page(404, 'Not found', '<h1>Not found</h1><p>There is no page here.</p>');
    }
    $ist = new DateTimeZone('Asia/Kolkata');
    $body = '<h1>Webinar bookings</h1>';
    $total = 0;
    foreach (gwb_slots($config) as $id => $slot) {
        $rows = $db->all('SELECT name, newsletter, created_at FROM web_bookings WHERE slot = ? ORDER BY created_at', [$id]);
        $total += count($rows);
        $news = count(array_filter($rows, fn($r) => (int) $r['newsletter'] === 1));
        $body .= '<h2>' . gs_h((string) $slot['label']) . ': ' . count($rows) . '</h2><p class="small">' . gs_h((string) $slot['when']) . ' · newsletter: ' . $news . '</p>';
        if ($rows) {
            $body .= '<ul class="see">';
            foreach ($rows as $r) {
                $at = (new DateTimeImmutable('@' . intdiv((int) $r['created_at'], 1000)))->setTimezone($ist)->format('j M, g:i a');
                $body .= '<li>' . gs_h((string) $r['name']) . ' <span class="small">' . $at . '</span></li>';
            }
            $body .= '</ul>';
        }
    }
    $owner = is_string($config['sales_email'] ?? null) ? $config['sales_email'] : '';
    $at = strrpos($owner, '@');
    $hint = $at === false ? 'not set' : substr($owner, 0, 1) . '…' . substr($owner, $at);
    $body .= '<p class="small">Total: ' . $total . '. Booking alerts go to ' . gs_h($hint) . '. Shown at ' . (new DateTimeImmutable('now', $ist))->format('j M, g:i a') . ' IST.</p>';
    return gwb_page(200, 'Bookings', $body);
}
