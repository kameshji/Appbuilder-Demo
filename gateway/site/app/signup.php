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
        . '<body><main><div class="brand"><svg viewBox="0 0 1024 1024" width="20" height="20" aria-hidden="true"><defs><linearGradient id="pabg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6A2BEA"/><stop offset=".55" stop-color="#2E0A86"/><stop offset="1" stop-color="#16053F"/></linearGradient><linearGradient id="paia" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#A774FF"/><stop offset="1" stop-color="#6526EC"/></linearGradient><linearGradient id="paib" x1="0" y1="0.3" x2="1" y2="0.7"><stop offset="0" stop-color="#A774FF"/><stop offset="1" stop-color="#6526EC"/></linearGradient><linearGradient id="paic" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#A774FF"/><stop offset="1" stop-color="#6526EC"/></linearGradient></defs><rect width="1024" height="1024" rx="228" fill="url(#pabg)"/><g transform="translate(232 237.3) scale(5.6)"><path fill="url(#paia)" d="M81.62 6.92C81.24 6.13 80.86 5.63 80.44 5.07C80.02 4.50 79.61 4.02 79.10 3.53C78.58 3.04 77.95 2.54 77.36 2.14C76.77 1.74 76.15 1.41 75.55 1.13C74.95 0.86 74.41 0.65 73.74 0.47C73.08 0.29 72.36 0.13 71.59 0.06C70.81 -0.02 69.80 -0.02 69.07 0.03C68.35 0.07 67.91 0.14 67.22 0.32C66.53 0.49 65.64 0.77 64.93 1.07C64.23 1.38 63.62 1.72 63.00 2.12C62.37 2.52 62.33 2.52 61.19 3.49C60.05 4.45 57.46 6.86 56.17 7.89C54.88 8.93 54.31 9.16 53.44 9.67C52.56 10.18 52.27 10.40 50.93 10.98C49.58 11.55 48.08 12.28 45.37 13.10C42.67 13.93 37.27 15.21 34.71 15.92C32.16 16.64 31.58 16.86 30.04 17.40C28.51 17.95 27.06 18.49 25.51 19.18C23.95 19.86 22.27 20.65 20.70 21.50C19.14 22.35 17.58 23.30 16.12 24.29C14.67 25.28 13.26 26.36 11.98 27.46C10.70 28.56 9.50 29.74 8.45 30.88C7.40 32.02 6.54 33.09 5.68 34.32C4.82 35.54 3.98 36.89 3.28 38.24C2.58 39.58 1.98 40.94 1.49 42.38C1.00 43.82 0.59 45.73 0.35 46.87C0.11 48.01 0.09 48.66 0.06 49.21C0.03 49.76 0.10 49.98 0.16 50.17C0.22 50.36 0.32 50.36 0.43 50.33C0.55 50.31 0.39 50.67 0.83 50.02C1.26 49.37 2.29 47.53 3.06 46.43C3.82 45.33 4.69 44.28 5.42 43.44C6.14 42.60 6.68 42.07 7.40 41.40C8.12 40.73 8.91 40.05 9.74 39.41C10.57 38.77 11.51 38.12 12.38 37.56C13.25 37.01 14.01 36.57 14.98 36.09C15.95 35.61 17.14 35.11 18.19 34.70C19.25 34.29 19.79 34.03 21.32 33.63C22.86 33.22 25.34 32.60 27.40 32.26C29.46 31.92 31.79 31.70 33.70 31.56C35.61 31.42 35.65 31.33 38.85 31.42C42.06 31.50 49.96 31.96 52.91 32.07C55.86 32.17 55.34 32.10 56.56 32.05C57.79 32.00 59.12 31.89 60.26 31.76C61.41 31.64 62.34 31.52 63.44 31.30C64.53 31.09 65.77 30.79 66.83 30.49C67.89 30.18 68.77 29.88 69.78 29.48C70.79 29.07 71.84 28.62 72.86 28.06C73.89 27.50 75.00 26.79 75.95 26.09C76.89 25.39 77.76 24.66 78.52 23.87C79.29 23.08 79.94 22.25 80.53 21.37C81.12 20.49 81.65 19.51 82.05 18.59C82.44 17.67 82.70 16.81 82.88 15.86C83.07 14.91 83.20 13.92 83.18 12.91C83.15 11.89 82.97 10.78 82.71 9.78C82.45 8.78 82.00 7.70 81.62 6.92Z"/><path fill="url(#paib)" d="M96.97 27.31C96.55 26.59 95.95 25.63 95.41 24.89C94.86 24.15 94.21 23.39 93.71 22.89C93.22 22.39 92.82 22.09 92.42 21.89C92.03 21.70 91.61 21.70 91.34 21.72C91.07 21.74 90.97 21.87 90.82 22.02C90.66 22.16 90.67 21.92 90.42 22.57C90.16 23.22 89.70 24.89 89.29 25.90C88.88 26.91 88.41 27.81 87.94 28.63C87.47 29.46 87.01 30.11 86.46 30.84C85.91 31.56 85.33 32.28 84.64 32.98C83.94 33.68 83.11 34.41 82.29 35.05C81.47 35.69 80.68 36.24 79.74 36.81C78.80 37.37 77.62 37.98 76.65 38.44C75.68 38.90 75.36 39.11 73.92 39.57C72.48 40.03 70.15 40.77 68.02 41.21C65.89 41.65 63.15 41.99 61.15 42.21C59.14 42.43 59.43 42.46 55.99 42.55C52.55 42.63 44.38 42.55 40.48 42.71C36.59 42.86 34.71 43.20 32.64 43.48C30.58 43.75 29.57 44.01 28.11 44.36C26.64 44.70 25.32 45.06 23.88 45.55C22.44 46.03 20.72 46.73 19.47 47.28C18.22 47.82 17.69 48.03 16.39 48.80C15.08 49.57 13.06 50.78 11.63 51.89C10.20 52.99 8.92 54.23 7.82 55.42C6.71 56.61 5.84 57.74 5.00 59.03C4.16 60.32 3.28 62.14 2.77 63.17C2.27 64.21 2.21 64.54 1.99 65.24C1.76 65.95 1.57 66.62 1.41 67.40C1.24 68.18 1.10 69.16 1.02 69.91C0.94 70.67 0.92 71.27 0.93 71.94C0.95 72.61 1.01 73.22 1.11 73.92C1.22 74.62 1.25 75.15 1.57 76.12C1.90 77.10 2.64 78.91 3.06 79.78C3.48 80.65 3.70 80.85 4.09 81.37C4.47 81.88 4.93 82.39 5.37 82.85C5.81 83.31 6.27 83.73 6.74 84.10C7.21 84.47 7.69 84.77 8.19 85.05C8.70 85.32 9.24 85.55 9.78 85.74C10.32 85.92 10.91 86.07 11.45 86.15C12.00 86.24 12.52 86.26 13.04 86.23C13.56 86.21 13.99 86.18 14.58 86.01C15.18 85.84 16.02 85.55 16.61 85.20C17.20 84.85 17.23 85.27 18.13 83.91C19.04 82.54 21.04 78.60 22.04 77.00C23.04 75.41 23.44 75.11 24.13 74.32C24.82 73.52 25.39 72.93 26.17 72.22C26.94 71.51 27.91 70.70 28.77 70.06C29.62 69.41 30.35 68.91 31.28 68.35C32.21 67.79 33.35 67.18 34.36 66.69C35.37 66.20 36.34 65.80 37.36 65.42C38.38 65.04 39.46 64.71 40.48 64.41C41.51 64.12 42.45 63.88 43.52 63.66C44.60 63.43 45.66 63.23 46.92 63.06C48.17 62.89 49.11 62.74 51.06 62.64C53.00 62.54 56.02 62.43 58.59 62.47C61.16 62.51 64.32 62.79 66.48 62.85C68.63 62.92 69.93 62.92 71.50 62.86C73.07 62.81 74.63 62.68 75.90 62.54C77.18 62.39 78.05 62.23 79.16 61.99C80.27 61.74 81.53 61.40 82.56 61.08C83.58 60.76 84.39 60.45 85.33 60.05C86.27 59.64 87.07 59.32 88.19 58.64C89.32 57.95 90.91 56.93 92.07 55.95C93.23 54.97 94.45 53.60 95.18 52.78C95.91 51.95 96.06 51.62 96.45 51.01C96.84 50.40 97.18 49.77 97.51 49.12C97.84 48.47 98.15 47.80 98.43 47.09C98.70 46.39 98.94 45.67 99.15 44.89C99.36 44.11 99.55 43.26 99.68 42.42C99.82 41.59 99.94 40.95 99.95 39.87C99.97 38.78 99.98 37.28 99.79 35.90C99.60 34.52 99.12 32.69 98.81 31.59C98.50 30.48 98.24 29.96 97.94 29.25C97.63 28.54 97.39 28.04 96.97 27.31Z"/><path fill="url(#paic)" d="M86.43 67.03C86.40 66.92 86.32 66.88 86.21 66.86C86.11 66.83 86.75 66.52 85.79 66.90C84.83 67.28 82.14 68.57 80.44 69.14C78.74 69.70 77.23 70.00 75.59 70.28C73.96 70.56 73.09 70.74 70.62 70.82C68.14 70.89 63.63 70.64 60.75 70.71C57.86 70.79 55.15 71.07 53.30 71.25C51.45 71.43 50.86 71.57 49.65 71.80C48.44 72.02 47.10 72.34 46.04 72.61C44.97 72.87 44.26 73.07 43.26 73.40C42.26 73.73 41.15 74.13 40.04 74.61C38.94 75.08 37.67 75.69 36.61 76.28C35.55 76.86 34.59 77.48 33.70 78.14C32.81 78.80 31.95 79.53 31.26 80.24C30.57 80.95 30.05 81.62 29.55 82.38C29.06 83.14 28.61 83.99 28.30 84.80C27.99 85.61 27.79 86.41 27.69 87.22C27.60 88.04 27.61 88.88 27.73 89.69C27.85 90.51 28.15 91.43 28.42 92.11C28.70 92.80 29.01 93.27 29.37 93.79C29.74 94.31 30.15 94.78 30.63 95.23C31.11 95.68 31.68 96.13 32.25 96.48C32.82 96.84 33.44 97.15 34.05 97.39C34.66 97.63 35.26 97.80 35.90 97.91C36.54 98.02 37.21 98.09 37.89 98.07C38.56 98.06 39.29 97.96 39.96 97.81C40.62 97.66 41.27 97.45 41.89 97.18C42.52 96.91 43.10 96.60 43.70 96.20C44.30 95.80 44.56 95.73 45.51 94.79C46.45 93.86 48.31 91.69 49.39 90.57C50.48 89.46 51.21 88.79 52.03 88.09C52.84 87.39 53.47 86.93 54.27 86.37C55.08 85.81 56.07 85.20 56.87 84.73C57.67 84.25 58.19 83.97 59.07 83.55C59.96 83.12 59.62 83.16 62.16 82.19C64.70 81.23 71.86 78.72 74.32 77.77C76.78 76.83 76.07 76.97 76.92 76.50C77.76 76.04 78.56 75.55 79.38 74.98C80.21 74.42 81.05 73.79 81.85 73.09C82.65 72.40 83.47 71.60 84.17 70.79C84.86 69.99 85.65 68.83 86.02 68.28C86.39 67.74 86.33 67.72 86.40 67.51C86.47 67.30 86.46 67.14 86.43 67.03Z"/></g></svg>PA Studio</div>' . $ticket . '<h1>' . gs_h($title) . '</h1>' . $body . '</main></body></html>';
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
