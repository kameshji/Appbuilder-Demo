<?php
/**
 * Feedback and support requests (the owner, 23 Nov 2026), from the program (its Help page, through the person's own
 * PA Studio server) and from the PA Studio site.
 *
 *   GET  /contact?kind=support|feedback   a plain form (for a browser without the site's script)
 *   POST /contact                         kind, email, topic, rating, message, version, edition, from
 *
 * Each message is kept (lic_messages, so none is lost when mail fails) and mailed to 'support_email' (else
 * 'sales_email') with Reply-To the person, so the owner answers with his mail program. A support request with an
 * address gets a short receipt with its reference. Feedback may be sent without an address. Robots: the hidden
 * 'website' field; at most 'contact_rate_address' (10) messages an hour from one network address.
 * The owner lists them: node scripts/licence/admin.mjs messages.
 */
declare(strict_types=1);
if (!defined('GW')) { http_response_code(404); exit; }

const GC_TOPICS = ['install' => 'Installing or updating', 'licence' => 'Licence or payment', 'phone' => 'The phone app', 'data' => 'My data or backups', 'other' => 'Something else'];
const GC_MESSAGE_MAX = 4000;

/** text from a form field: no control characters except line breaks, trimmed */
function gc_text(mixed $v, int $max): ?string
{
    $s = trim(preg_replace('/[\x00-\x09\x0B\x0C\x0E-\x1F\x7F]+/u', ' ', str_replace("\r\n", "\n", (string) ($v ?? ''))) ?? '');
    return mb_strlen($s) <= $max ? $s : null;
}

function gc_form(string $kind, string $note = ''): array
{
    $support = $kind === 'support';
    $topics = '';
    foreach (GC_TOPICS as $k => $label) $topics .= '<option value="' . $k . '">' . gs_h($label) . '</option>';
    $field = 'style="width:100%;box-sizing:border-box;padding:.6rem;font:inherit;border:1px solid #b8c0cc;border-radius:6px"';
    return gs_page(200, $support ? 'Ask for help' : 'Send feedback', ($note ? '<p>' . gs_h($note) . '</p>' : '')
        . ($support ? '<p>Tell us what happened. We answer by e-mail.</p>' : '<p>What do you like, what is missing, what gets in your way? We read every message.</p>')
        . '<form method="post" action="/contact"><input type="hidden" name="kind" value="' . $kind . '"><input type="hidden" name="from" value="web">'
        . ($support ? '<label for="topic">About</label><select id="topic" name="topic" ' . $field . '>' . $topics . '</select>' : '')
        . '<label for="message">' . ($support ? 'What happened?' : 'Your feedback') . '</label><textarea id="message" name="message" required maxlength="' . GC_MESSAGE_MAX . '" rows="6" ' . $field . '></textarea>'
        . '<label for="email">E-mail address' . ($support ? '' : ' (optional, if you want an answer)') . '</label><input id="email" name="email" type="email" maxlength="254" autocomplete="email"' . ($support ? ' required' : '') . '>'
        . '<label class="hp" for="website">Leave this empty</label><input class="hp" id="website" name="website" tabindex="-1" autocomplete="off">'
        . '<button type="submit">' . ($support ? 'Send my request' : 'Send feedback') . '</button></form>');
}

/** the contact routes; null for other paths */
function gc_route(GwDb $db, array $config, array $req, int $now): ?array
{
    if ($req['path'] !== '/contact') return null;
    if ($req['method'] === 'GET') return gc_form(($_GET['kind'] ?? '') === 'feedback' ? 'feedback' : 'support');
    if ($req['method'] !== 'POST') return gs_page(405, 'Not here', '<p>Not here.</p>');
    $form = [];
    parse_str($req['body'], $form);
    $kind = ($form['kind'] ?? '') === 'feedback' ? 'feedback' : (($form['kind'] ?? '') === 'support' ? 'support' : '');
    if ($kind === '') return gs_answer($config, $form, gs_page(400, 'Not here', '<p>Choose feedback or support.</p>'), 'invalid', 'Choose feedback or support.');
    $support = $kind === 'support';
    $thanks = $support
        ? gs_answer($config, $form, gs_page(200, 'We have your request', '<p>Thank you. We answer by e-mail; a receipt with its reference is on its way.</p>'), 'sent', 'Thank you. We answer by e-mail; a receipt with its reference is on its way.')
        : gs_answer($config, $form, gs_page(200, 'Thank you', '<p>Thank you for your feedback. We read every message.</p>'), 'sent', 'Thank you for your feedback. We read every message.');
    if (($form['website'] ?? '') !== '') return $thanks; // filled in by a robot

    $message = gc_text($form['message'] ?? '', GC_MESSAGE_MAX);
    $rawEmail = trim((string) ($form['email'] ?? ''));
    $email = $rawEmail === '' ? null : gs_email($rawEmail);
    $topic = isset(GC_TOPICS[(string) ($form['topic'] ?? '')]) ? (string) $form['topic'] : 'other';
    $rating = (int) ($form['rating'] ?? 0);
    $from = in_array($form['from'] ?? '', ['app', 'site', 'web'], true) ? (string) $form['from'] : 'web';
    $version = preg_match('/^[0-9A-Za-z.+-]{1,40}$/', (string) ($form['version'] ?? '')) ? (string) $form['version'] : '';
    $edition = in_array($form['edition'] ?? '', ['free', 'hero', 'superhero'], true) ? (string) $form['edition'] : '';
    if ($message === null || $message === '' || ($support && $email === null) || ($rawEmail !== '' && $email === null)) {
        $why = $message === null ? 'Please keep the message under ' . GC_MESSAGE_MAX . ' characters.' : ($message === '' ? 'Please write a message.' : 'Please give a valid e-mail address' . ($support ? ', so we can answer.' : '.'));
        return gs_answer($config, $form, gc_form($kind, $why), 'invalid', $why);
    }
    if (gw_over_limit($db, 'ct:' . $req['address'], (int) ($config['contact_rate_address'] ?? 10), $now, true, 3600000)) {
        return gs_answer($config, $form, gs_page(429, 'Please wait', '<p>Too many messages from here. Try again in an hour, or write to us directly.</p>'), 'wait', 'Too many messages from here. Please try again in an hour.');
    }

    $id = 'msg_' . bin2hex(random_bytes(6));
    $meta = json_encode(['from' => $from, 'version' => $version, 'edition' => $edition, 'rating' => $rating >= 1 && $rating <= 5 ? $rating : null], JSON_UNESCAPED_SLASHES);
    $db->run('INSERT INTO lic_messages (id, kind, email, topic, message, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [$id, $kind, $email, $support ? $topic : null, $message, $meta, $now]);

    $owner = is_string($config['support_email'] ?? null) && $config['support_email'] !== '' ? $config['support_email'] : (string) ($config['sales_email'] ?? '');
    $stars = $rating >= 1 && $rating <= 5 ? str_repeat('*', $rating) . ' ' : '';
    $subject = $support ? 'Support: ' . GC_TOPICS[$topic] . ' (' . ($email ?? '') . ')' : 'Feedback ' . $stars . '(' . ($email ?? 'no address') . ')';
    $details = "Reference: $id\nKind: $kind" . ($support ? "\nAbout: " . GC_TOPICS[$topic] : '') . ($stars ? "\nRating: $rating of 5" : '')
        . "\nFrom: " . ($email ?? 'no address given') . "\nSent from: $from" . ($version ? "\nVersion: $version" : '') . ($edition ? "\nEdition: $edition" : '');
    if ($owner !== '' && !gs_send_mail($config, $owner, $subject, "$details\n\n$message\n", $email)) {
        error_log('appbuilder-gateway: contact: the mail to the owner could not be handed to the mail server (kept as ' . $id . ')');
    }
    if ($support && $email !== null) {
        gs_send_mail($config, $email, 'We have your PA Studio request (' . $id . ')',
            "Hello,\n\nthank you for writing. We have your request about \"" . GC_TOPICS[$topic] . "\" and answer you at this address.\n\nYour reference: $id\n\nYou wrote:\n\n$message\n");
    }
    return $thanks;
}
