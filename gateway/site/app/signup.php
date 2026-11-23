<?php
/**
 * Sign-up for PA Studio Free (decision D90): a person gives an e-mail address, confirms it with the link
 * that is mailed to them, and gets their licence file and the download link.
 *
 *   GET  /signup                 the form
 *   POST /signup                 email=...  -> mails a link (the answer is the same whether or not the address is known)
 *   GET  /signup/confirm?t=...   a page with one button (mail scanners that open links do not use up the link)
 *   POST /signup/confirm         t=...      -> the licence file (personal-licence.json) as a download
 *
 * One licence per address: confirming again later gives a NEW licence file for the SAME licence (a lost file, a new
 * computer); the earlier install key stops working, so one licence keeps one install. A link works once, for 24 hours.
 *
 * Kept: the address (lower case), its licence id and times; a link only as its SHA-256. Limits: per address 5 an hour,
 * per e-mail address 3 a day, and 'signup_daily_limit' in all. The texts shown are placeholders until the owner's
 * lawyer has written the privacy notice and terms ('privacy_url', 'terms_url').
 *
 * Mail goes out with PHP's mail() and the host's mail server ('mail_from'). Tests set 'mail_transport' => 'file:<dir>'.
 */
declare(strict_types=1);
if (!defined('GW')) { http_response_code(404); exit; }

const GS_LINK_MS = 24 * 3600000;

/** an answer that is not JSON (gw_serve sends it as it is) */
final class GwRaw
{
    public function __construct(public string $type, public string $body, public array $headers = []) {}
}

function gs_h(string $s): string
{
    return htmlspecialchars($s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function gs_page(int $status, string $title, string $body): array
{
    // the look of the PA Studio site's reservation screen: a slowly moving gradient and a frosted card
    $ticket = stripos($title, 'place') !== false ? '<svg class="ticket" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2v-2a2 2 0 0 0 0-4z"/><path d="M14 6v2M14 11v2M14 16v2"/></svg>' : '';
    $html = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">'
        . '<meta name="robots" content="noindex"><title>' . gs_h($title) . ' · PA Studio</title><style>:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:4rem 1.2rem;font:16px/1.55 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;color:#fff;background:linear-gradient(125deg,#121022 0%,#2A2470 38%,#4F46E5 68%,#EF6A4B 100%);background-size:260% 260%;animation:g 18s ease-in-out infinite alternate}@keyframes g{from{background-position:0% 30%}to{background-position:100% 70%}}@media (prefers-reduced-motion:reduce){body{animation:none}main{animation:none}}main{width:100%;max-width:30rem;padding:2.2rem;border-radius:22px;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.22);backdrop-filter:blur(18px);box-shadow:0 30px 70px -30px rgba(0,0,0,.55);animation:up .6s cubic-bezier(.25,1,.5,1) both}@keyframes up{from{opacity:0;transform:translateY(14px)}}.brand{display:flex;align-items:center;gap:.5rem;font-weight:600;font-size:.95rem;margin-bottom:1.6rem;color:rgba(255,255,255,.9)}.brand svg{width:1.25rem;height:1.25rem;flex:none}.ticket{display:block;width:2.4rem;height:2.4rem;color:#FFB4A2;margin-bottom:1rem}h1{font-size:1.6rem;line-height:1.2;letter-spacing:-.02em;margin:0 0 .8rem}p{color:rgba(255,255,255,.88);margin:0 0 1rem}b{color:#fff}a{color:#FFD2C6}label{display:block;font-weight:600;font-size:.88rem;margin:1rem 0 .35rem}input:not([type=checkbox]){width:100%!important;padding:.8rem .95rem!important;font:inherit!important;border-radius:12px!important;border:1px solid rgba(255,255,255,.35)!important;background:rgba(255,255,255,.95)!important;color:#16151C!important}button,.button{display:inline-flex;justify-content:center;width:100%;margin-top:1.3rem;padding:.95rem 1.2rem;font:inherit;font-weight:600;color:#16151C;background:#fff;border:0;border-radius:999px;text-decoration:none;cursor:pointer;box-shadow:0 12px 30px -10px rgba(0,0,0,.4)}button:hover,.button:hover{background:#FFF1EC}.small{font-size:.86rem;color:rgba(255,255,255,.72)}.hp{position:absolute;left:-10000px}.check{display:flex;gap:.6rem;align-items:flex-start;margin-top:1rem;font-weight:400}.check input{margin-top:.25rem;accent-color:#EF6A4B}</style></head>'
        . '<body><main><div class="brand"><svg viewBox="20 17 70 70" width="20" height="20" aria-hidden="true"><rect x="20" y="17" width="70" height="70" rx="16" fill="#4F4BC9"/><path fill="#fff" d="M54 30 64 48H44zM38 56h14v14H38z"/><circle cx="65" cy="63" r="8" fill="#fff"/></svg>PA Studio</div>' . $ticket . '<h1>' . gs_h($title) . '</h1>' . $body . '</main></body></html>';
    return [$status, new GwRaw('text/html; charset=utf-8', $html, [
        "Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
        'Referrer-Policy: no-referrer', 'X-Frame-Options: DENY',
    ])];
}

/**
 * The answer to a form. The PA Studio site sends its forms in the background with via=site: it gets a short JSON
 * status it can show in place (and may read it: 'site_origin'); a browser without the site's script gets the page.
 * $state: sent | invalid | full | wait | error.
 */
function gs_answer(array $config, array $form, array $page, string $state, string $message): array
{
    // the program (its Help page, through the person's own server) sends via=app and reads the same short answer
    if (!in_array($form['via'] ?? '', ['site', 'app'], true)) return $page;
    $origin = is_string($config['site_origin'] ?? null) ? $config['site_origin'] : 'https://pastudio.pothipath.com';
    return [$page[0], new GwRaw('application/json; charset=utf-8', json_encode(['state' => $state, 'message' => $message], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), [
        'Access-Control-Allow-Origin: ' . $origin, 'Vary: Origin', 'Cache-Control: no-store',
    ])];
}

function gs_form(array $config, string $note = ''): array
{
    $privacy = is_string($config['privacy_url'] ?? null) ? $config['privacy_url'] : '';
    $terms = is_string($config['terms_url'] ?? null) ? $config['terms_url'] : '';
    $links = $privacy || $terms
        ? 'I agree to the ' . ($terms ? '<a href="' . gs_h($terms) . '">terms</a>' : 'terms') . ' and have read the ' . ($privacy ? '<a href="' . gs_h($privacy) . '">privacy notice</a>' : 'privacy notice') . '.'
        : 'I agree that my e-mail address is kept to send me my licence and messages about it.';
    return gs_page(200, 'Get PA Studio Free', ($note ? '<p>' . gs_h($note) . '</p>' : '')
        . '<p>Enter your e-mail address. We send you a link; it gives you your licence file and the download.</p>'
        . '<form method="post" action="/signup"><label for="email">E-mail address</label><input id="email" name="email" type="email" required maxlength="254" autocomplete="email">'
        . '<label class="hp" for="website">Leave this empty</label><input class="hp" id="website" name="website" tabindex="-1" autocomplete="off">'
        . '<label class="check"><input type="checkbox" name="agree" value="1" required> <span>' . $links . '</span></label>'
        . '<button type="submit">Send me the link</button></form>');
}

function gs_email(string $raw): ?string
{
    $e = strtolower(trim($raw));
    return strlen($e) <= 254 && filter_var($e, FILTER_VALIDATE_EMAIL) !== false && !preg_match('/[\r\n]/', $e) ? $e : null;
}

function gs_send_mail(array $config, string $to, string $subject, string $text, ?string $replyTo = null): bool
{
    // a reply goes to the person who wrote (feedback and support), never to an address with a line break in it
    if ($replyTo !== null && (filter_var($replyTo, FILTER_VALIDATE_EMAIL) === false || preg_match('/[\r\n]/', $replyTo))) $replyTo = null;
    $transport = (string) ($config['mail_transport'] ?? 'mail');
    if (str_starts_with($transport, 'file:')) {
        $dir = substr($transport, 5);
        return file_put_contents($dir . '/' . gw_now() . '-' . bin2hex(random_bytes(4)) . '.txt', "To: $to\n" . ($replyTo ? "Reply-To: $replyTo\n" : '') . "Subject: $subject\n\n$text") !== false;
    }
    $from = is_string($config['mail_from'] ?? null) ? $config['mail_from'] : '';
    if (!filter_var($from, FILTER_VALIDATE_EMAIL)) return false;
    $headers = ['From' => 'PA Studio <' . $from . '>', 'Content-Type' => 'text/plain; charset=utf-8', 'MIME-Version' => '1.0'];
    if ($replyTo) $headers['Reply-To'] = $replyTo;
    return mail($to, '=?UTF-8?B?' . base64_encode($subject) . '?=', $text, $headers, '-f' . $from);
}

/** the sign-up routes; null for other paths */
function gs_route(GwDb $db, array $config, array $req, int $now, array &$seen): ?array
{
    $path = $req['path'];
    if ($path !== '/signup' && $path !== '/signup/confirm') return null;
    $m = $req['method'];
    if (!($config['signup'] ?? false)) return gs_page(404, 'Not open', '<p>Sign-up is not open yet.</p>');
    $form = [];
    if ($m === 'POST') parse_str($req['body'], $form);

    $full = static fn () => gs_page(410, 'All free places are taken', '<p>All ' . gp_caps($config)['free'] . ' founding Free places are taken. From March 2027 PA Studio is sold by monthly subscription.</p>');
    if ($path === '/signup' && $m === 'GET') return gp_taken($db, 'free') >= gp_caps($config)['free'] ? $full() : gs_form($config);
    if ($path === '/signup' && $m === 'POST') {
        $sent = gs_answer($config, $form, gs_page(200, 'Check your e-mail', '<p>If the address can be used, a link is on its way to it. It works once, for 24 hours.</p><p class="small">Nothing there after a few minutes? Look in the spam folder, then try again.</p>'), 'sent', 'A link is on its way.');
        if (($form['website'] ?? '') !== '') return $sent; // filled in by a robot
        $email = gs_email((string) ($form['email'] ?? ''));
        if ($email === null || ($form['agree'] ?? '') !== '1') return gs_answer($config, $form, gs_form($config, 'Please enter a valid e-mail address and agree to the terms.'), 'invalid', 'Please enter a valid e-mail address and tick the box.');
        // a new address when every Free place is given out (an address that has its licence may still get a new file)
        if (gp_taken($db, 'free') >= gp_caps($config)['free'] && !$db->one('SELECT email FROM lic_signups WHERE email = ?', [$email])) return gs_answer($config, $form, $full(), 'full', 'All founding Free places are taken. From March 2027 PA Studio is sold by monthly subscription.');
        if (gw_over_limit($db, 'su:' . $req['address'], (int) ($config['signup_rate_address'] ?? 5), $now, true, 3600000)) {
            return gs_answer($config, $form, gs_page(429, 'Please wait', '<p>Too many sign-ups from here. Try again in an hour.</p>'), 'wait', 'Too many sign-ups from here. Please try again in an hour.');
        }
        $day = intdiv($now, 86400000);
        if (gw_over_limit($db, 'sd:' . $day, (int) ($config['signup_daily_limit'] ?? 500), $now, false, 86400000)) {
            return gs_answer($config, $form, gs_page(503, 'Please try tomorrow', '<p>Sign-up has reached its limit for today. Please try again tomorrow.</p>'), 'wait', 'Sign-up has reached its limit for today. Please try again tomorrow.');
        }
        $sentToday = (int) ($db->one('SELECT COUNT(*) AS n FROM lic_signup_links WHERE email = ? AND created_at > ?', [$email, $now - 86400000])['n'] ?? 0);
        if ($sentToday >= (int) ($config['signup_rate_email'] ?? 3)) return $sent;
        $token = gw_b64u(random_bytes(32));
        $db->run('INSERT INTO lic_signup_links (token_hash, email, created_at, used_at) VALUES (?, ?, ?, NULL)', [hash('sha256', $token), $email, $now]);
        gw_over_limit($db, 'sd:' . $day, PHP_INT_MAX, $now, true, 86400000);
        $link = rtrim($config['audience'], '/') . '/signup/confirm?t=' . $token;
        $ok = gs_send_mail($config, $email, 'Your PA Studio link',
            "Hello,\n\nopen this link to get your PA Studio licence file and the download:\n\n$link\n\nIt works once, for 24 hours. If you did not ask for it, ignore this e-mail: nothing happens.\n");
        if (!$ok) {
            error_log('appbuilder-gateway: signup: the mail could not be handed to the mail server');
            return gs_answer($config, $form, gs_page(503, 'Something went wrong', '<p>The e-mail could not be sent. Please try again later.</p>'), 'error', 'The e-mail could not be sent. Please try again later.');
        }
        return $sent;
    }

    $token = (string) ($m === 'POST' ? ($form['t'] ?? '') : ($_GET['t'] ?? ''));
    $link = preg_match('/^[A-Za-z0-9_-]{43}$/', $token) ? $db->one('SELECT email, created_at, used_at FROM lic_signup_links WHERE token_hash = ?', [hash('sha256', $token)]) : null;
    if (!$link || $link['used_at'] !== null || (int) $link['created_at'] < $now - GS_LINK_MS) {
        return gs_page(410, 'This link cannot be used', '<p>The link was already used or is older than 24 hours.</p><p><a class="button" href="/signup">Ask for a new link</a></p>');
    }
    if ($path === '/signup/confirm' && $m === 'GET') {
        return gs_page(200, 'Your licence is ready', '<p>Download your licence file, then the program. When PA Studio starts for the first time it asks for this file.</p>'
            . '<form method="post" action="/signup/confirm"><input type="hidden" name="t" value="' . gs_h($token) . '"><button type="submit">Download my licence file</button></form>'
            . (is_string($config['download_url'] ?? null) && preg_match('#^https://#', $config['download_url']) ? '<p><a class="button" href="' . gs_h($config['download_url']) . '">Download PA Studio for Windows</a></p>' : '')
            . (is_string($config['android_download_url'] ?? null) && preg_match('#^https://#', $config['android_download_url']) ? '<p class="small">The phone app (Android): open this address on your phone: <a href="' . gs_h($config['android_download_url']) . '">' . gs_h($config['android_download_url']) . '</a></p>' : '')
            . '<p class="small">The link works once. Keep the file: you need it again on a new computer.</p>');
    }
    if ($path === '/signup/confirm' && $m === 'POST') {
        $k = gl_key($config);
        if ($k === null) return gs_page(503, 'Not ready', '<p>Licences cannot be issued at the moment. Please try again later.</p>');
        $file = $db->transaction(function () use ($db, $config, $k, $token, $link, $now) {
            $used = $db->run('UPDATE lic_signup_links SET used_at = ? WHERE token_hash = ? AND used_at IS NULL', [$now, hash('sha256', $token)])->rowCount();
            if ($used !== 1) return null;
            $known = $db->one('SELECT licence_id FROM lic_signups WHERE email = ?' . $db->forUpdate(), [$link['email']]);
            $l = $known ? gl_licence($db, $known['licence_id']) : null;
            if ($l) {
                // a new file for the same licence: the earlier install keys stop working (one licence, one install)
                $db->run('UPDATE lic_keys SET revoked_at = ? WHERE licence_id = ? AND revoked_at IS NULL', [$now, $l['licence_id']]);
                $db->run('UPDATE lic_signups SET last_issued_at = ? WHERE email = ?', [$now, $link['email']]);
            } else {
                // the cap, inside the transaction that gives the licence: the 301st new address gets none
                gp_lock($db, 'free');
                if (gp_taken($db, 'free') >= gp_caps($config)['free']) return 'full';
                $l = gl_create_licence($db, 'personal-free', $now, 'sign-up');
                if ($known) $db->run('UPDATE lic_signups SET licence_id = ?, last_issued_at = ? WHERE email = ?', [$l['licence_id'], $now, $link['email']]);
                else $db->run('INSERT INTO lic_signups (email, licence_id, created_at, last_issued_at) VALUES (?, ?, ?, ?)', [$link['email'], $l['licence_id'], $now, $now]);
            }
            return gl_issue_stamp($db, $k, $l, $now)['file'];
        });
        if ($file === null) return gs_page(410, 'This link cannot be used', '<p>The link was already used.</p>');
        if ($file === 'full') return $full();
        $seen['licence'] = null;
        return [200, new GwRaw('application/json; charset=utf-8', json_encode($file, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES) . "\n", [
            'Content-Disposition: attachment; filename="personal-licence.json"', 'Referrer-Policy: no-referrer',
        ])];
    }
    return gs_page(405, 'Not here', '<p>This page cannot be used like that.</p>');
}
