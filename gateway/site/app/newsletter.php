<?php
/**
 * The Pothipath newsletter (the owner, 5 Dec 2026): every two weeks, AI and PA Studio articles, sent by this server's mail.
 *
 *   GET  /newsletter                  a sign-up form (name, e-mail)
 *   POST /newsletter                  -> an e-mail with a confirmation link (nobody is put on the list by someone else)
 *   GET  /newsletter/confirm?e=&t=    a page with one button (mail scanners that open links do not sign anyone up)
 *   POST /newsletter/confirm          -> on the list
 *
 * Issues are plain text files in gateway/site/issues/ (deployed with the gateway, never served: every request goes
 * to index.php). A file starts with headers, then a blank line, then the text:
 *
 *   Subject: Three things AI did for small shops this fortnight
 *   Send-after: 2026-12-20T10:00:00+05:30
 *
 *   Hello {name}, ...
 *
 * cron.php (once a minute) sends the oldest issue that is due to every subscriber who has not had it, at most
 * 'newsletter_per_run' (default 20) mails a run, so a shared host's hourly mail limit is not hit. Each mail ends with
 * the subscriber's own unsubscribe link (webinar.php). A file whose name starts with "_" is a draft and never sent.
 */
declare(strict_types=1);
if (!defined('GW')) { http_response_code(404); exit; }

function gwn_route(GwDb $db, array $config, array $req, int $now): ?array
{
    $path = $req['path'];
    $m = $req['method'];
    if ($path === '/newsletter/confirm') return gwn_confirm($db, $config, $req, $now);
    // "/newsletter/" too: the CDN kept a redirect there from when a folder had that name (5 Dec 2026)
    if ($path !== '/newsletter' && $path !== '/newsletter/') return null;
    if ($m === 'GET') return gwn_form();
    if ($m !== 'POST') return gwn_page(405, 'Not here', '<p>This page cannot be used like that.</p>');
    parse_str($req['body'], $f);
    $sent = gwn_page(200, 'Check your e-mail', '<div class="card"><h1>Check your e-mail</h1><p>A link to confirm is on its way. Nothing there after a few minutes? Look in the spam folder.</p></div>');
    if (($f['website'] ?? '') !== '') return $sent; // a robot
    $name = trim(preg_replace('/[\x00-\x1F\x7F]+/u', ' ', (string) ($f['name'] ?? '')) ?? '');
    $email = gs_email((string) ($f['email'] ?? ''));
    if ($name === '' || mb_strlen($name) > 120) return gwn_form($f, 'Please give your name.');
    if ($email === null) return gwn_form($f, 'Please give an e-mail address you can open.');
    if (gw_over_limit($db, 'nl:' . $req['address'], (int) ($config['webinar_rate_address'] ?? 12), $now, true, 3600000)
        || gw_over_limit($db, 'nl:' . $email, 3, $now, true, 86400000)) {
        return gwn_form($f, 'Too many tries just now. Please try again in an hour.');
    }
    $link = rtrim((string) $config['audience'], '/') . '/newsletter/confirm?e=' . gw_b64u($email . "\n" . $name) . '&t=' . gwn_confirm_token($config, $email, $name);
    gs_send_mail($config, $email, 'Confirm: the Pothipath newsletter',
        "Hello $name,\n\nplease confirm that you want the Pothipath newsletter (every two weeks: AI and PA Studio articles):\n$link\n\nIf you did not ask for it, do nothing and you will hear nothing more.\n\nKamesh, Pothipath\n");
    return $sent;
}

function gwn_confirm_token(array $config, string $email, string $name): string
{
    return gw_b64u(hash_hmac('sha256', "newsletter-confirm:$email\n$name", (string) ($config['licence_signing_seed'] ?? ''), true));
}

function gwn_form(array $f = [], string $note = ''): array
{
    $v = static fn (string $k) => gs_h((string) ($f[$k] ?? ''));
    return gwn_page(200, 'The Pothipath newsletter', '<form method="post" action="/newsletter" class="card" novalidate>' . ($note ? '<p class="note" role="alert">' . gs_h($note) . '</p>' : '')
        . '<h1>The Pothipath newsletter</h1><p>Every two weeks: what AI can do for a small business, and new things in PA Studio. Short, and no selling of your address.</p>'
        . '<label class="f" for="name">Your name</label><input class="t" id="name" name="name" required maxlength="120" autocomplete="name" value="' . $v('name') . '">'
        . '<label class="f" for="email">E-mail address</label><input class="t" id="email" name="email" type="email" required maxlength="254" autocomplete="email" value="' . $v('email') . '">'
        . '<label class="hp" for="website">Leave this empty</label><input class="hp" id="website" name="website" tabindex="-1" autocomplete="off">'
        . '<button type="submit">Subscribe</button><p class="small" style="margin-top:.8rem">We send a link to confirm first. Every issue has a link to stop it.</p></form>');
}

function gwn_confirm(GwDb $db, array $config, array $req, int $now): array
{
    $form = [];
    if ($req['method'] === 'POST') parse_str($req['body'], $form);
    $src = $req['method'] === 'POST' ? $form : $_GET;
    $raw = gw_b64u_decode((string) ($src['e'] ?? ''), 512);
    $parts = $raw === null ? [] : explode("\n", $raw, 2);
    $email = count($parts) === 2 ? gs_email($parts[0]) : null;
    $name = $parts[1] ?? '';
    $ok = $email !== null && $name !== '' && ($config['licence_signing_seed'] ?? '') !== '' && hash_equals(gwn_confirm_token($config, $email, $name), (string) ($src['t'] ?? ''));
    if (!$ok) return gwn_page(404, 'Link not found', '<div class="card"><h1>This link does not work</h1><p>Please <a href="/newsletter">subscribe again</a>.</p></div>');
    if ($req['method'] === 'GET') {
        return gwn_page(200, 'Confirm', '<div class="card"><h1>One click to finish</h1><p>' . gs_h($email) . ' will get the Pothipath newsletter every two weeks.</p>'
            . '<form method="post" action="/newsletter/confirm"><input type="hidden" name="e" value="' . gs_h((string) $src['e']) . '"><input type="hidden" name="t" value="' . gs_h((string) $src['t']) . '"><button type="submit">Yes, subscribe me</button></form></div>');
    }
    $hash = hash('sha256', gwb_unsub_token($config, $email));
    if ($db->one('SELECT email FROM news_subscribers WHERE email = ?', [$email])) $db->run('UPDATE news_subscribers SET name = ?, token_hash = ?, unsubscribed_at = NULL WHERE email = ?', [$name, $hash, $email]);
    else $db->run('INSERT INTO news_subscribers (email, name, source, created_at, token_hash, unsubscribed_at) VALUES (?, ?, ?, ?, ?, NULL)', [$email, $name, 'site', $now, $hash]);
    return gwn_page(200, 'Subscribed', '<div class="card"><h1>You are on the list</h1><p>The next issue comes to ' . gs_h($email) . '. Every issue has a link to stop it.</p></div>');
}

/** the issues in the folder, oldest due first: [file, subject, due (ms), body] */
function gwn_issues(string $dir): array
{
    $out = [];
    foreach (glob(rtrim($dir, '/') . '/*.txt') ?: [] as $file) {
        if (str_starts_with(basename($file), '_')) continue;
        $text = str_replace("\r\n", "\n", (string) file_get_contents($file));
        [$head, $body] = array_pad(explode("\n\n", $text, 2), 2, '');
        $h = [];
        foreach (explode("\n", $head) as $line) if (preg_match('/^([A-Za-z-]+):\s*(.+)$/', $line, $mm)) $h[strtolower($mm[1])] = trim($mm[2]);
        $due = strtotime($h['send-after'] ?? '');
        if (!isset($h['subject']) || $due === false || trim($body) === '') { error_log('appbuilder-gateway: newsletter: ' . basename($file) . ' needs Subject, Send-after and a text'); continue; }
        $out[] = ['id' => substr(basename($file, '.txt'), 0, 40), 'subject' => $h['subject'], 'due' => $due * 1000, 'body' => rtrim($body) . "\n"];
    }
    usort($out, static fn ($a, $b) => [$a['due'], $a['id']] <=> [$b['due'], $b['id']]);
    return $out;
}

/** cron: send what is due, a few mails a run; returns how many went out */
function gwn_send_due(GwDb $db, array $config, int $now, ?string $dir = null): int
{
    $dir ??= (string) ($config['newsletter_dir'] ?? dirname(__DIR__) . '/issues');
    $budget = max(0, (int) ($config['newsletter_per_run'] ?? 20));
    $base = rtrim((string) $config['audience'], '/');
    $sent = 0;
    foreach (gwn_issues($dir) as $issue) {
        if ($issue['due'] > $now || $budget === 0) break;
        $todo = $db->all('SELECT s.email, s.name FROM news_subscribers s WHERE s.unsubscribed_at IS NULL AND s.created_at <= ? AND NOT EXISTS (SELECT 1 FROM news_sends n WHERE n.issue = ? AND n.email = s.email) ORDER BY s.email LIMIT ' . $budget, [$issue['due'] + 86400000, $issue['id']]);
        foreach ($todo as $s) {
            $email = (string) $s['email'];
            $first = preg_split('/\s+/', (string) $s['name'])[0] ?: 'there';
            $text = str_replace('{name}', $first, $issue['body'])
                . "\n--\nYou get this because you asked for the Pothipath newsletter. To stop it: $base/newsletter/unsubscribe?t=" . gwb_unsub_token($config, $email) . "\n";
            // marked first: a mail server that takes the mail but answers late must not make it go twice
            $db->run('INSERT INTO news_sends (issue, email, sent_at) VALUES (?, ?, ?)', [$issue['id'], $email, $now]);
            if (!gs_send_mail($config, $email, $issue['subject'], $text)) error_log('appbuilder-gateway: newsletter: ' . $issue['id'] . ' could not be handed to the mail server for one address');
            $sent++;
            $budget--;
        }
    }
    return $sent;
}

/** the newsletter's pages: the webinar pages' look, with their own name in the header */
function gwn_page(int $status, string $title, string $body): array
{
    return gwb_page($status, $title, $body, false, 'Pothipath newsletter');
}
