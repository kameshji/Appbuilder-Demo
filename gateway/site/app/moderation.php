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
 */
declare(strict_types=1);
if (!defined('GW')) { http_response_code(404); exit; }

const PM_KINDS = ['account', 'post', 'comment', 'listing', 'circle', 'message'];
/** [table, id column, owner column] of what a report of this kind can hide */
const PM_HIDEABLE = ['post' => ['pf_posts', 'post_id', 'shown'], 'comment' => ['pf_comments', 'comment_id', 'shown'], 'listing' => ['pf_listings', 'listing_id', 'listed']];

/**
 * Files one report (the caller checked that $me may see the thing and found whose it is). Call it inside a
 * transaction. Returns true when this report hid the thing.
 */
function pm_file(GwDb $db, array $config, string $me, string $kind, string $ref, string $target, string $reason, string $evidence, int $now): bool
{
    $db->run('DELETE FROM pf_reports WHERE reporter = ? AND kind = ? AND ref = ? AND state = ?', [$me, $kind, $ref, 'new']);
    $db->run('INSERT INTO pf_reports (id, at, reporter, kind, ref, target, reason, evidence, state, resolution, resolved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)', [bin2hex(random_bytes(12)), $now, $me, $kind, $ref, $target, $reason, $evidence, 'new', '']);
    if (!isset(PM_HIDEABLE[$kind])) return false;
    $n = (int) $db->one('SELECT COUNT(DISTINCT reporter) AS n FROM pf_reports WHERE kind = ? AND ref = ? AND state = ?', [$kind, $ref, 'new'])['n'];
    if ($n < (int) $config['reports_hide']) return false;
    pm_set_hidden($db, $kind, $ref, true);
    return true;
}

function pm_set_hidden(GwDb $db, string $kind, string $ref, bool $hidden): void
{
    [$table, $col, $shown] = PM_HIDEABLE[$kind];
    $was = $db->one("SELECT status FROM $table WHERE $col = ?", [$ref]);
    if (!$was || ($was['status'] === 'hidden') === $hidden) return;
    $db->run("UPDATE $table SET status = ? WHERE $col = ?", [$hidden ? 'hidden' : $shown, $ref]);
    // a post counts only the comments that are shown
    if ($kind === 'comment') {
        $c = $db->one('SELECT post_id FROM pf_comments WHERE comment_id = ?', [$ref]);
        if ($c) $db->run('UPDATE pf_posts SET comments = (SELECT COUNT(*) FROM pf_comments WHERE post_id = ? AND status = ?) WHERE post_id = ?', [$c['post_id'], 'shown', $c['post_id']]);
    }
}

/** an account goes (platform.php: pf_forget_account): its own reports go; reports about it stay as a record without it */
function pm_forget_account(GwDb $db, string $accountId): void
{
    $db->run('DELETE FROM pf_reports WHERE reporter = ?', [$accountId]);
    $db->run('UPDATE pf_reports SET state = ?, resolution = ?, target = ? WHERE target = ? AND state = ?', ['done', 'account deleted', '', $accountId, 'new']);
    $db->run('DELETE FROM gw_rate WHERE bucket = ?', ['pr:' . $accountId]);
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
            $p = $db->one('SELECT body, link, status FROM pf_posts WHERE post_id = ?', [$r['ref']]);
            return $p ? ['text' => $p['body'] . ($p['link'] !== '' ? "\n" . $p['link'] : ''), 'hidden' => $p['status'] === 'hidden'] : ['text' => '(deleted)', 'hidden' => false];
        case 'comment':
            $c = $db->one('SELECT body, status FROM pf_comments WHERE comment_id = ?', [$r['ref']]);
            return $c ? ['text' => $c['body'], 'hidden' => $c['status'] === 'hidden'] : ['text' => '(deleted)', 'hidden' => false];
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
    return [
        'id' => $r['id'], 'at' => pf_iso((int) $r['at']), 'kind' => $r['kind'], 'ref' => $r['ref'], 'reason' => $r['reason'], 'state' => $r['state'], 'resolution' => $r['resolution'],
        'reporter' => pm_person($db, $r['reporter']), 'target' => pm_person($db, $r['target']), 'content' => pm_content($db, $r),
        'reports' => (int) $db->one('SELECT COUNT(DISTINCT reporter) AS n FROM pf_reports WHERE kind = ? AND ref = ?', [$r['kind'], $r['ref']])['n'],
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
        $rows = $db->all('SELECT id, at, reporter, kind, ref, target, reason, evidence, state, resolution FROM pf_reports WHERE state = ? ORDER BY at ' . ($state === 'new' ? 'ASC' : 'DESC') . ' LIMIT ' . $limit, [$state]);
        return [200, ['reports' => array_map(fn (array $r) => pm_report_view($db, $r), $rows), 'waiting' => (int) $db->one('SELECT COUNT(*) AS n FROM pf_reports WHERE state = ?', ['new'])['n']], null, null];
    }
    if ($cmd === 'mod-account') {
        $h = is_string($b['handle'] ?? null) ? strtolower(ltrim(trim($b['handle']), '@')) : '';
        $a = $db->one('SELECT account_id FROM pf_accounts WHERE handle = ?', [$h]);
        if (!$a) throw new GwError(404, 'not_found', 'There is no such account.');
        $id = $a['account_id'];
        $count = fn (string $sql) => (int) $db->one($sql, [$id])['n'];
        return [200, ['account' => pm_person($db, $id), 'posts' => $count('SELECT COUNT(*) AS n FROM pf_posts WHERE account_id = ?'), 'listings' => $count('SELECT COUNT(*) AS n FROM pf_listings WHERE account_id = ?'),
            'reportsAbout' => $count('SELECT COUNT(*) AS n FROM pf_reports WHERE target = ?'), 'reportsBy' => $count('SELECT COUNT(*) AS n FROM pf_reports WHERE reporter = ?')], null, null];
    }
    if ($cmd !== 'mod-resolve') return null;

    $action = $b['action'] ?? null;
    if (!in_array($action, ['dismiss', 'hide', 'restore', 'suspend', 'unsuspend'], true)) throw new GwError(400, 'bad_request', 'action is dismiss, hide, restore, suspend or unsuspend.');
    $note = pf_text($b['note'] ?? '', 200) ?? '';
    $r = is_string($b['id'] ?? null) ? $db->one('SELECT id, kind, ref, target, state FROM pf_reports WHERE id = ?', [$b['id']]) : null;
    if (!$r) throw new GwError(404, 'not_found', 'There is no such report.');
    if (($action === 'hide' || $action === 'restore') && !isset(PM_HIDEABLE[$r['kind']])) throw new GwError(400, 'bad_request', 'Only a post, a comment or a listing can be hidden. An account is suspended.');
    if (($action === 'suspend' || $action === 'unsuspend') && $r['target'] === '') throw new GwError(409, 'gone', 'This account no longer exists.');
    $db->transaction(function () use ($db, $r, $action, $note, $now) {
        if ($action === 'hide' || $action === 'restore') pm_set_hidden($db, $r['kind'], $r['ref'], $action === 'hide');
        // dismissed: what the reports alone had hidden is shown again
        if ($action === 'dismiss' && isset(PM_HIDEABLE[$r['kind']])) pm_set_hidden($db, $r['kind'], $r['ref'], false);
        if ($action === 'suspend' || $action === 'unsuspend') {
            $db->run('UPDATE pf_accounts SET status = ? WHERE account_id = ?', [$action === 'suspend' ? 'suspended' : 'active', $r['target']]);
            // the search row follows the account's state (people.php)
            pp_index($db, $r['target']);
        }
        // one decision for every open report about the same thing
        $db->run('UPDATE pf_reports SET state = ?, resolution = ?, resolved_at = ? WHERE kind = ? AND ref = ? AND state = ?', ['done', trim($action . ' ' . $note), $now, $r['kind'], $r['ref'], 'new']);
        if ($r['target'] !== '' && $action !== 'dismiss') pf_event($db, $r['target'], 'notice', 'moderation-' . $action . '-' . $r['kind'], $now);
    });
    return [200, ['report' => $r['id'], 'action' => $action], 'mod-' . $action, ['report' => $r['id'], 'kind' => $r['kind'], 'ref' => $r['ref'], 'target' => $r['target'], 'note' => $note]];
}
