<?php
/**
 * PA Studio platform, part C6 (docs/plan/personal-community-spec.md, sections 9 and 14 C6, C10): reports and what
 * the owner does with them. There is no review before something is shown; there are automatic limits, a report
 * button on everything, and this queue.
 *
 * A REPORT is about one thing: an account, a post, a comment, a public listing, a Circle, or a message. One report
 * per person and thing. A message is sealed, so the gateway cannot read it: the reporter's own device sends the text
 * it opened ("evidence"); the gateway checks only that the reporter is in that conversation and that the message is
 * there and not their own. The evidence is what the reporter says it is, and the queue shows it as that.
 * Enough different reporters (`reports_hide`) hide a post, a comment or a listing until the owner has looked.
 * A report of a post or a comment keeps the words as they were when it was made: editing or deleting afterwards does
 * not change what the owner is shown.
 *
 * An APPEAL: the person whose post, comment or listing is hidden, or whose account is suspended, may say once per
 * decision why that is wrong (10 to 1000 characters; the computer only). It is a row of the same queue (appeal = 1,
 * the text in `evidence`, reporter and target the person), so the owner answers it with the same actions and the
 * person gets the same notices; "dismiss" on an appeal means the decision stays ('moderation-keep-...'). When the
 * thing is shown again or the suspension is lifted, the appeal is of an earlier decision (appeal = 2) and a later
 * decision can be appealed again. It is the one thing a suspended account can still do.
 *
 * The QUEUE is read and worked by the owner's commands (licensing.php: POST /v1/owner and the signed /v1/admin):
 *   mod-queue    { state?: new | done, limit? }     the reports, each with what it is about
 *   mod-resolve  { id, action, note? }              dismiss | hide | restore | suspend | unsuspend
 *   mod-account  { handle }                         one account: how it stands, what was reported about it
 * An action applies to every open report about the same thing, is written to the audit log (lic_audit) and tells the
 * person concerned with a notice. Suspending an account stops everything it does and hides it from search.
 *
 *   signed with the device key:
 *     POST /v1/pf/reports   { kind, ref, reason, evidence? }
 *     GET  /v1/pf/appeals   what of mine is hidden now, and whether I appealed
 *     POST /v1/pf/appeals   { kind: account | post | comment | listing, ref?, text }
 */
declare(strict_types=1);
if (!defined('GW')) { http_response_code(404); exit; }

const PM_KINDS = ['account', 'post', 'comment', 'listing', 'circle', 'message', 'thread', 'reply'];
/** [table, id column, owner column] of what a report of this kind can hide */
const PM_HIDEABLE = ['post' => ['pf_posts', 'post_id', 'shown'], 'comment' => ['pf_comments', 'comment_id', 'shown'], 'listing' => ['pf_listings', 'listing_id', 'listed'],
    // a post and a comment of the topics (forum.php)
    'thread' => ['pf_threads', 'post_id', 'shown'], 'reply' => ['pf_replies', 'comment_id', 'shown']];

/**
 * Files one report (the caller checked that $me may see the thing and found whose it is). Call it inside a
 * transaction. Returns true when this report hid the thing.
 */
function pm_file(GwDb $db, array $config, string $me, string $kind, string $ref, string $target, string $reason, string $evidence, int $now): bool
{
    $db->run('DELETE FROM pf_reports WHERE reporter = ? AND kind = ? AND ref = ? AND state = ? AND appeal = 0', [$me, $kind, $ref, 'new']);
    // a post or a comment is kept as it reads now: an edit afterwards cannot wash what was reported
    if ($evidence === '') $evidence = pm_words($db, $kind, $ref) ?? '';
    $db->run('INSERT INTO pf_reports (id, at, reporter, kind, ref, target, reason, evidence, state, resolution, resolved_at, appeal) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0)', [bin2hex(random_bytes(12)), $now, $me, $kind, $ref, $target, $reason, $evidence, 'new', '']);
    if (!isset(PM_HIDEABLE[$kind])) return false;
    $n = (int) $db->one('SELECT COUNT(DISTINCT reporter) AS n FROM pf_reports WHERE kind = ? AND ref = ? AND state = ? AND appeal = 0', [$kind, $ref, 'new'])['n'];
    if ($n < (int) $config['reports_hide']) return false;
    pm_set_hidden($db, $kind, $ref, true);
    return true;
}

/** the words of a post (with its link) or a comment as they read now; null for another kind or when it is gone */
function pm_words(GwDb $db, string $kind, string $ref): ?string
{
    if ($kind === 'post') {
        $p = $db->one('SELECT body, link FROM pf_posts WHERE post_id = ?', [$ref]);
        return $p ? $p['body'] . ($p['link'] !== '' ? "\n" . $p['link'] : '') : null;
    }
    if ($kind === 'comment') {
        $c = $db->one('SELECT body FROM pf_comments WHERE comment_id = ?', [$ref]);
        return $c ? $c['body'] : null;
    }
    if ($kind === 'thread') {
        $p = $db->one('SELECT title, body, link FROM pf_threads WHERE post_id = ?', [$ref]);
        return $p ? $p['title'] . "\n" . $p['body'] . ($p['link'] !== '' ? "\n" . $p['link'] : '') : null;
    }
    if ($kind === 'reply') {
        $c = $db->one('SELECT body FROM pf_replies WHERE comment_id = ?', [$ref]);
        return $c ? $c['body'] : null;
    }
    return null;
}

function pm_set_hidden(GwDb $db, string $kind, string $ref, bool $hidden): void
{
    [$table, $col, $shown] = PM_HIDEABLE[$kind];
    $was = $db->one("SELECT status FROM $table WHERE $col = ?", [$ref]);
    if (!$was || ($was['status'] === 'hidden') === $hidden) return;
    // what the writer deleted, or staff removed, is not shown again by an answer to a report
    if (!$hidden && $was['status'] !== 'hidden') return;
    if ($hidden && in_array($was['status'], ['deleted', 'removed'], true)) return;
    $db->run("UPDATE $table SET status = ? WHERE $col = ?", [$hidden ? 'hidden' : $shown, $ref]);
    // shown again: an appeal belonged to the decision that ended here
    if (!$hidden) $db->run('UPDATE pf_reports SET appeal = 2 WHERE kind = ? AND ref = ? AND appeal = 1', [$kind, $ref]);
    // a post counts only the comments that are shown
    if ($kind === 'comment') {
        $c = $db->one('SELECT post_id FROM pf_comments WHERE comment_id = ?', [$ref]);
        if ($c) $db->run('UPDATE pf_posts SET comments = (SELECT COUNT(*) FROM pf_comments WHERE post_id = ? AND status = ?) WHERE post_id = ?', [$c['post_id'], 'shown', $c['post_id']]);
    }
    if ($kind === 'reply') {
        $c = $db->one('SELECT post_id FROM pf_replies WHERE comment_id = ?', [$ref]);
        if ($c) fo_recount($db, $c['post_id']);
    }
}

/**
 * Who hid a hidden thing: true when we looked and decided (no report about it waits any more), false while the
 * reports alone hide it and nobody has looked yet. An appeal that waits does not count: it is about a decision.
 */
function pm_decided(GwDb $db, string $kind, string $ref): bool
{
    return $db->one('SELECT id FROM pf_reports WHERE kind = ? AND ref = ? AND state = ? AND appeal = 0', [$kind, $ref, 'new']) === null;
}

/** an account goes (platform.php: pf_forget_account): its own reports go; reports about it stay as a record without it */
function pm_forget_account(GwDb $db, string $accountId): void
{
    $db->run('DELETE FROM pf_reports WHERE reporter = ?', [$accountId]);
    $db->run('UPDATE pf_reports SET state = ?, resolution = ?, target = ? WHERE target = ? AND state = ?', ['done', 'account deleted', '', $accountId, 'new']);
    $db->run('DELETE FROM gw_rate WHERE bucket IN (?, ?)', ['pr:' . $accountId, 'pa:' . $accountId]);
}

/**
 * The appeals (platform.php asks here BEFORE it refuses a suspended account: sending an appeal is the one call such
 * an account has). Null when the request is not one of them.
 */
function pm_appeal_route(GwDb $db, array $config, array $req, int $now, array $device, array $account): ?array
{
    if ($req['path'] !== '/v1/pf/appeals' || ($req['method'] !== 'POST' && $req['method'] !== 'GET')) return null;
    $me = $account['account_id'];
    $suspended = $account['status'] !== 'active';
    gw_computer_only($device);
    $appealed = function (string $kind, string $ref) use ($db): ?array {
        return $db->one('SELECT state FROM pf_reports WHERE kind = ? AND ref = ? AND appeal = 1', [$kind, $ref]);
    };
    $short = fn (string $text): string => mb_strlen($text, 'UTF-8') > 120 ? mb_substr($text, 0, 120, 'UTF-8') . '...' : $text;

    if ($req['method'] === 'GET') {
        if ($suspended) throw new GwError(403, 'account_suspended', 'This account cannot be used now.');
        if (gw_over_limit($db, 'pk:' . $me, (int) $config['rate_feed'], $now)) throw new GwError(429, 'rate_limited', 'Too many requests. Try again in a minute.');
        $items = [];
        $add = function (string $kind, string $ref, string $text) use (&$items, $appealed, $short) {
            $a = $appealed($kind, $ref);
            $items[] = ['kind' => $kind, 'ref' => $ref, 'text' => $short($text), 'appealed' => $a !== null, 'answered' => $a !== null && $a['state'] === 'done'];
        };
        foreach ($db->all('SELECT post_id, body FROM pf_posts WHERE account_id = ? AND status = ? ORDER BY created_at DESC LIMIT 50', [$me, 'hidden']) as $r) $add('post', $r['post_id'], $r['body']);
        foreach ($db->all('SELECT comment_id, body FROM pf_comments WHERE account_id = ? AND status = ? ORDER BY created_at DESC LIMIT 50', [$me, 'hidden']) as $r) $add('comment', $r['comment_id'], $r['body']);
        foreach ($db->all('SELECT listing_id, name FROM pf_listings WHERE account_id = ? AND status = ? LIMIT 50', [$me, 'hidden']) as $r) $add('listing', $r['listing_id'], $r['name']);
        foreach ($db->all('SELECT post_id, title FROM pf_threads WHERE account_id = ? AND status = ? ORDER BY created_at DESC LIMIT 50', [$me, 'hidden']) as $r) $add('thread', $r['post_id'], $r['title']);
        foreach ($db->all('SELECT comment_id, body FROM pf_replies WHERE account_id = ? AND status = ? ORDER BY created_at DESC LIMIT 50', [$me, 'hidden']) as $r) $add('reply', $r['comment_id'], $r['body']);
        return [200, ['appeals' => $items]];
    }

    $b = gw_json_body($req);
    $kind = $b['kind'] ?? null;
    $text = po_body($b['text'] ?? null, 1000);
    if ($text === null || mb_strlen($text, 'UTF-8') < 10) throw new GwError(400, 'bad_request', 'Say why the decision is wrong, in 10 to 1000 characters.');
    $gone = new GwError(404, 'not_found', 'There is nothing like that to appeal.');
    if ($kind === 'account') {
        if (!$suspended) throw new GwError(400, 'bad_request', 'Your account is not suspended.');
        $ref = $me;
    } else {
        // a suspended account appeals its suspension and nothing else
        if ($suspended) throw new GwError(403, 'account_suspended', 'This account cannot be used now.');
        $ref = $b['ref'] ?? null;
        if (!is_string($kind) || !isset(PM_HIDEABLE[$kind]) || !is_string($ref) || !preg_match('/^[a-z]{3}_[0-9a-f]{24}$/', $ref)) throw new GwError(400, 'bad_request', 'Say what the appeal is about.');
    }
    if (gw_over_limit($db, 'pa:' . $me, (int) ($config['appeals_per_day'] ?? 10), $now, true, 86400000)) throw new GwError(429, 'rate_limited', 'That is enough appeals for today.');
    $db->transaction(function () use ($db, $me, $device, $kind, $ref, $text, $gone, $appealed, $now) {
        // one after the other for one account: "once" holds when two requests come at the same moment
        $db->one('SELECT account_id FROM pf_accounts WHERE account_id = ?' . $db->forUpdate(), [$me]);
        if ($kind !== 'account') {
            [$table, $col] = PM_HIDEABLE[$kind];
            $mine = $db->one("SELECT status FROM $table WHERE $col = ? AND account_id = ?", [$ref, $me]);
            if (!$mine || $mine['status'] !== 'hidden') throw $gone;
        }
        if ($appealed($kind, $ref)) throw new GwError(409, 'already', 'You have appealed this decision already. It can be appealed once.');
        $db->run('INSERT INTO pf_reports (id, at, reporter, kind, ref, target, reason, evidence, state, resolution, resolved_at, appeal) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1)', [bin2hex(random_bytes(12)), $now, $me, $kind, $ref, $me, 'Appeal', $text, 'new', '']);
        pf_audit($db, $me, $device['device_id'], 'appeal', $kind . ' ' . $ref, $now);
    });
    return [201, ['ok' => true]];
}

/** POST /v1/pf/reports; null when the request is not it */
function pm_route(GwDb $db, array $config, array $req, int $now, array $device, array $account): ?array
{
    if ($req['path'] !== '/v1/pf/reports' || $req['method'] !== 'POST') return null;
    $me = $account['account_id'];
    $b = gw_json_body($req);
    $kind = $b['kind'] ?? null;
    $ref = $b['ref'] ?? null;
    if (!in_array($kind, PM_KINDS, true) || !is_string($ref) || $ref === '' || strlen($ref) > 80) throw new GwError(400, 'bad_request', 'Say what the report is about.');
    $reason = pf_text($b['reason'] ?? null, 300);
    if ($reason === null || mb_strlen($reason, 'UTF-8') < 5) throw new GwError(400, 'bad_request', 'Say in a few words what is wrong with it.');
    if (gw_over_limit($db, 'pr:' . $me, (int) $config['reports_per_day'], $now, true, 86400000)) throw new GwError(429, 'rate_limited', 'That is enough reports for today.');
    $evidence = '';
    $gone = new GwError(404, 'not_found', 'There is nothing like that to report.');

    // whose it is, found the way the reporter may see it (what one cannot see, one cannot report)
    switch ($kind) {
        case 'account':
            $target = pp_find($db, $me, $ref)['account']['account_id'];
            $ref = $target;
            break;
        case 'post':
            $target = po_post_for($db, $me, $ref)['account_id'];
            break;
        case 'comment':
            $c = preg_match(PO_COMMENT_RE, $ref) ? $db->one('SELECT account_id, post_id, body FROM pf_comments WHERE comment_id = ? AND status = ?', [$ref, 'shown']) : null;
            if (!$c) throw $gone;
            po_post_for($db, $me, $c['post_id']);
            $target = $c['account_id'];
            break;
        case 'listing':
            $target = px_listing_for($db, $me, $ref)['account_id'];
            break;
        case 'thread':
            $t = fo_post_for($db, $me, $ref);
            if ($t['status'] !== 'shown') throw $gone;
            $target = $t['account_id'];
            break;
        case 'reply':
            $c = preg_match(FO_COMMENT_RE, $ref) ? $db->one('SELECT account_id, post_id FROM pf_replies WHERE comment_id = ? AND status = ?', [$ref, 'shown']) : null;
            if (!$c || $c['account_id'] === '') throw $gone;
            fo_post_for($db, $me, $c['post_id']);
            if ($c['account_id'] !== $me && pp_blocked($db, $me, $c['account_id'])) throw $gone;
            $target = $c['account_id'];
            break;
        case 'circle':
            $c = ci_row($db, $ref);
            $mine = $c ? ci_member($db, $c['circle_id'], $me) : null;
            if (!$c || (!ci_is_member($mine) && ($mine['state'] ?? null) !== 'invited' && $c['visibility'] !== 'listed')) throw $gone;
            $target = $c['owner'];
            break;
        default: // a message: "<conversation>:<number>", with the text as the reporter's device opened it
            if (!preg_match('/^(cnv_[0-9a-f]{24}):([0-9]{1,15})$/', $ref, $mm)) throw $gone;
            $conv = pc_mine($db, $me, $mm[1]);
            $g = $db->one('SELECT sender FROM pf_messages WHERE conv_id = ? AND seq = ? AND deleted = 0 AND at >= ?', [$conv['conv_id'], (int) $mm[2], (int) $conv['joined_at']]);
            if (!$g || $g['sender'] === '') throw $gone;
            $target = $g['sender'];
            $evidence = po_body($b['evidence'] ?? null, 4000);
            if ($evidence === null || $evidence === '') throw new GwError(400, 'bad_request', 'The message itself is needed: we cannot read it.');
    }
    if ($target === $me) throw new GwError(400, 'bad_request', 'This is your own.');
    $hidden = $db->transaction(fn () => pm_file($db, $config, $me, $kind, $ref, $target, $reason, $evidence, $now));
    return [200, ['ok' => true] + ($hidden ? ['hidden' => true] : [])];
}

/* ------------------------------------------------------------------ the owner's commands */

/** what a report is about, as text for the queue (never more than the owner needs to decide) */
function pm_content(GwDb $db, array $r): array
{
    switch ($r['kind']) {
        case 'post':
        case 'comment':
        case 'thread':
        case 'reply':
            [$table, $col] = PM_HIDEABLE[$r['kind']];
            $row = $db->one("SELECT status FROM $table WHERE $col = ?", [$r['ref']]);
            $now = pm_words($db, $r['kind'], $r['ref']);
            // a report shows the words as they were reported; `now` only when they read differently today
            $then = (int) ($r['appeal'] ?? 0) === 0 && $r['evidence'] !== '' ? $r['evidence'] : null;
            return ['text' => $then ?? $now ?? '(deleted)', 'hidden' => $row !== null && $row['status'] === 'hidden']
                + ($then !== null && $now === null ? ['deleted' => true] : []) + ($then !== null && $now !== null && $now !== $then ? ['now' => $now] : []);
        case 'listing':
            $l = $db->one('SELECT name, summary, kind, status FROM pf_listings WHERE listing_id = ?', [$r['ref']]);
            return $l ? ['text' => $l['name'] . ' (' . $l['kind'] . ')' . ($l['summary'] !== '' ? "\n" . $l['summary'] : ''), 'hidden' => $l['status'] === 'hidden'] : ['text' => '(deleted)', 'hidden' => false];
        case 'circle':
            $c = $db->one('SELECT name, about FROM pf_circles WHERE circle_id = ?', [$r['ref']]);
            return ['text' => $c ? $c['name'] . ($c['about'] !== '' ? "\n" . $c['about'] : '') : '(deleted)', 'hidden' => false];
        case 'message':
            return ['text' => $r['evidence'], 'hidden' => false, 'asGivenByReporter' => true];
    }
    $p = $db->one('SELECT a.name, a.headline, p.about FROM pf_accounts a LEFT JOIN pf_profiles p ON p.account_id = a.account_id WHERE a.account_id = ?', [$r['ref']]);
    return ['text' => $p ? trim($p['name'] . "\n" . $p['headline'] . "\n" . ($p['about'] ?? '')) : '(deleted)', 'hidden' => false];
}

function pm_person(GwDb $db, string $accountId): ?array
{
    $a = $accountId === '' ? null : $db->one('SELECT account_id, handle, name, status, created_at FROM pf_accounts WHERE account_id = ?', [$accountId]);
    return $a ? ['id' => $a['account_id'], 'handle' => $a['handle'], 'name' => $a['name'], 'status' => $a['status'], 'createdAt' => pf_iso((int) $a['created_at'])] : null;
}

function pm_report_view(GwDb $db, array $r): array
{
    $appeal = (int) $r['appeal'] !== 0;
    return [
        // an appeal: `reason` is what the person concerned wrote
        'id' => $r['id'], 'at' => pf_iso((int) $r['at']), 'kind' => $r['kind'], 'ref' => $r['ref'], 'reason' => $appeal ? $r['evidence'] : $r['reason'], 'state' => $r['state'], 'resolution' => $r['resolution'], 'appeal' => $appeal,
        'reporter' => pm_person($db, $r['reporter']), 'target' => pm_person($db, $r['target']), 'content' => pm_content($db, $r),
        'reports' => (int) $db->one('SELECT COUNT(DISTINCT reporter) AS n FROM pf_reports WHERE kind = ? AND ref = ? AND appeal = 0', [$r['kind'], $r['ref']])['n'],
    ];
}

/**
 * The moderation commands of the owner (licensing.php: gl_command hands over what it does not know). Returns
 * [status, answer, audit command, audit details] or null when the command is not one of these.
 */
function pm_command(GwDb $db, array $b, int $now): ?array
{
    $cmd = is_string($b['cmd'] ?? null) ? $b['cmd'] : '';
    if ($cmd === 'mod-queue') {
        $state = ($b['state'] ?? 'new') === 'done' ? 'done' : 'new';
        $limit = is_int($b['limit'] ?? null) ? max(1, min(200, $b['limit'])) : 50;
        $rows = $db->all('SELECT id, at, reporter, kind, ref, target, reason, evidence, state, resolution, appeal FROM pf_reports WHERE state = ? ORDER BY at ' . ($state === 'new' ? 'ASC' : 'DESC') . ' LIMIT ' . $limit, [$state]);
        return [200, ['reports' => array_map(fn (array $r) => pm_report_view($db, $r), $rows), 'waiting' => (int) $db->one('SELECT COUNT(*) AS n FROM pf_reports WHERE state = ?', ['new'])['n']], null, null];
    }
    if ($cmd === 'mod-account') {
        $h = is_string($b['handle'] ?? null) ? strtolower(ltrim(trim($b['handle']), '@')) : '';
        $a = $db->one('SELECT account_id FROM pf_accounts WHERE handle = ?', [$h]);
        if (!$a) throw new GwError(404, 'not_found', 'There is no such account.');
        $id = $a['account_id'];
        $count = fn (string $sql) => (int) $db->one($sql, [$id])['n'];
        return [200, ['account' => pm_person($db, $id), 'posts' => $count('SELECT COUNT(*) AS n FROM pf_posts WHERE account_id = ?'), 'listings' => $count('SELECT COUNT(*) AS n FROM pf_listings WHERE account_id = ?'),
            'reportsAbout' => $count('SELECT COUNT(*) AS n FROM pf_reports WHERE target = ? AND appeal = 0'), 'reportsBy' => $count('SELECT COUNT(*) AS n FROM pf_reports WHERE reporter = ? AND appeal = 0'),
            'appeals' => $count('SELECT COUNT(*) AS n FROM pf_reports WHERE reporter = ? AND appeal <> 0')], null, null];
    }
    if ($cmd !== 'mod-resolve') return null;

    $action = $b['action'] ?? null;
    if (!in_array($action, ['dismiss', 'hide', 'restore', 'suspend', 'unsuspend'], true)) throw new GwError(400, 'bad_request', 'action is dismiss, hide, restore, suspend or unsuspend.');
    $note = pf_text($b['note'] ?? '', 200) ?? '';
    $r = is_string($b['id'] ?? null) ? $db->one('SELECT id, kind, ref, target, state, appeal FROM pf_reports WHERE id = ?', [$b['id']]) : null;
    if (!$r) throw new GwError(404, 'not_found', 'There is no such report.');
    if (($action === 'hide' || $action === 'restore') && !isset(PM_HIDEABLE[$r['kind']])) throw new GwError(400, 'bad_request', 'Only a post, a comment or a listing can be hidden. An account is suspended.');
    if (($action === 'suspend' || $action === 'unsuspend') && $r['target'] === '') throw new GwError(409, 'gone', 'This account no longer exists.');
    $isAppeal = (int) $r['appeal'] !== 0;
    $db->transaction(function () use ($db, $r, $action, $note, $now, $isAppeal) {
        // somebody waits for an answer to an appeal about this
        $waiting = $db->one('SELECT id FROM pf_reports WHERE kind = ? AND ref = ? AND state = ? AND appeal = 1', [$r['kind'], $r['ref'], 'new']) !== null;
        if ($action === 'hide' || $action === 'restore') pm_set_hidden($db, $r['kind'], $r['ref'], $action === 'hide');
        // dismissed: what the reports alone had hidden is shown again. A dismissed APPEAL changes nothing: the decision stays.
        $kept = $isAppeal || !isset(PM_HIDEABLE[$r['kind']]);
        if ($action === 'dismiss' && !$kept) pm_set_hidden($db, $r['kind'], $r['ref'], false);
        if ($action === 'suspend' || $action === 'unsuspend') {
            $db->run('UPDATE pf_accounts SET status = ? WHERE account_id = ?', [$action === 'suspend' ? 'suspended' : 'active', $r['target']]);
            // the search row follows the account's state (people.php)
            pp_index($db, $r['target']);
            if ($action === 'unsuspend') $db->run('UPDATE pf_reports SET appeal = 2 WHERE kind = ? AND ref = ? AND appeal = 1', ['account', $r['target']]);
        }
        // one decision for every open report about the same thing
        $db->run('UPDATE pf_reports SET state = ?, resolution = ?, resolved_at = ? WHERE kind = ? AND ref = ? AND state = ?', ['done', trim($action . ' ' . $note), $now, $r['kind'], $r['ref'], 'new']);
        if ($r['target'] !== '' && $action !== 'dismiss') pf_event($db, $r['target'], 'notice', 'moderation-' . $action . '-' . $r['kind'], $now);
        // a dismissal is told only to somebody who appealed: the decision stays, or the thing is shown again
        if ($r['target'] !== '' && $action === 'dismiss' && $waiting) pf_event($db, $r['target'], 'notice', 'moderation-' . ($kept ? 'keep' : 'restore') . '-' . $r['kind'], $now);
    });
    return [200, ['report' => $r['id'], 'action' => $action], 'mod-' . $action, ['report' => $r['id'], 'kind' => $r['kind'], 'ref' => $r['ref'], 'target' => $r['target'], 'note' => $note] + ($isAppeal ? ['appeal' => true] : [])];
}
