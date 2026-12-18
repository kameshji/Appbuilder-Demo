<?php
/**
 * PA Studio platform, revision 3 (docs/plan/personal-community-spec.md, section 17): one community of every PA Studio
 * user, in topics. Posts with a title, votes, Hot / New / Top, threaded comments with votes, flair, pinned and locked
 * posts, karma, search, and Pothipath's staff role. Like the posts of C6 nothing here is sealed: it is written to be
 * read by every member, and the gateway must be able to check and take down what is reported (moderation.php, kinds
 * `thread` and `reply`).
 *
 * Every member is a member of every topic. A member who has not chosen a name yet (an account the computer made by
 * itself, platform.php) reads and votes; writing asks for a name first (`name_needed`).
 *
 *   signed with the device key, an account in use:
 *     POST /v1/pf/forum/name                { handle?, name }  the computer: how one appears (the handle once)
 *     GET  /v1/pf/forum                     the topics and my member row
 *     GET  /v1/pf/forum/posts?topic=&sort=hot|new|top&t=day|week|month|year|all&page=N
 *     GET  /v1/pf/forum/search?q=&topic=&sort=new|top
 *     POST /v1/pf/forum/posts               { topic, title, body?, link?, preview?, images?, listing?, flair? }
 *                                           preview (with a link): { kind: page|image|video, title, description?, site?, image? }
 *                                           made on the writer's computer (server/core/community/link-preview.ts); a
 *                                           video (YouTube, Vimeo) is read from the link here, never taken from the computer
 *     GET  /v1/pf/forum/posts/{id}          the post and its comments
 *     POST /v1/pf/forum/posts/{id}/edit     { body?, link?, preview?, flair? }   a changed link drops the old preview
 *     POST /v1/pf/forum/posts/{id}/delete
 *     POST /v1/pf/forum/posts/{id}/comments { body, parent? }
 *     POST /v1/pf/forum/comments/{id}/edit  { body }
 *     POST /v1/pf/forum/comments/{id}/delete
 *     POST /v1/pf/forum/vote                { target, value: 1 | 0 | -1 }
 *     POST /v1/pf/forum/mod                 { target, action, flair? }   staff only
 *     GET  /v1/pf/forum/people/{handle}     a member's karma, posts and comments
 *   the owner's commands (licensing.php hands them over): forum-role, forum-topic
 *
 * What a member sees: every shown post and comment of an account in use, never across a block (a blocked person's
 * comment stays in the tree as a placeholder, so the answers under it keep their place). A writer sees their own
 * hidden or removed post, marked.
 */
declare(strict_types=1);
if (!defined('GW')) { http_response_code(404); exit; }

const FO_POST_RE = '/^thr_[0-9a-f]{24}$/';
const FO_COMMENT_RE = '/^rpl_[0-9a-f]{24}$/';
const FO_TOPIC_RE = '/^[a-z][a-z0-9-]{1,29}$/';
const FO_FLAIR_RE = '/^[a-z][a-z0-9-]{0,29}$/';
const FO_PAGE = 25;
const FO_PAGES_MAX = 40;
const FO_DEPTH_MAX = 8;
const FO_COMMENTS_MAX = 500;
const FO_PINS_MAX = 2;
const FO_TITLE_MAX = 300;
const FO_BODY_MAX = 10000;
const FO_COMMENT_MAX = 4000;
/** hot: seconds from this moment (1 Jan 2025) */
const FO_EPOCH_S = 1735689600;
const FO_SORTS = ['hot', 'new', 'top'];
const FO_TOP_SPANS = ['day' => 86400000, 'week' => 7 * 86400000, 'month' => 30 * 86400000, 'year' => 365 * 86400000, 'all' => 0];
const FO_NAME_DEFAULT = 'PA Studio member';
const FO_PREVIEW_KINDS = ['page', 'image', 'video'];

/**
 * The first topics (section 17.2). A flair: [id, label, who sets it: 'writer' (the writer or staff) | 'staff'].
 * The owner changes them with forum-topic; this list only fills an empty table.
 */
const FO_SEED = [
    ['announcements', 'Announcements', 'News from Pothipath: releases, fixes, events. Only Pothipath posts; everybody comments.', 1, [['release', 'Release', 'staff'], ['event', 'Event', 'staff'], ['notice', 'Notice', 'staff']]],
    ['help', 'Help', 'Stuck? Ask here, and mark the answer that worked.', 0, [['question', 'Question', 'writer'], ['solved', 'Solved', 'writer']]],
    ['billing-gst', 'Billing & GST', 'Bills, invoices, GST, printing and payments.', 0, [['question', 'Question', 'writer'], ['tip', 'Tip', 'writer'], ['solved', 'Solved', 'writer']]],
    ['automations', 'Automations', 'Flows, triggers, and the assistant at work.', 0, [['question', 'Question', 'writer'], ['recipe', 'Recipe', 'writer'], ['solved', 'Solved', 'writer']]],
    ['show-your-app', 'Show your app', 'Apps you built: pictures, a template, what you learnt.', 0, [['app', 'App', 'writer'], ['template', 'Template', 'writer'], ['wip', 'Work in progress', 'writer']]],
    ['ideas', 'Ideas', 'What PA Studio should do next. Vote for what you want.', 0, [['idea', 'Idea', 'writer'], ['planned', 'Planned', 'staff'], ['shipped', 'Shipped', 'staff'], ['not-now', 'Not now', 'staff']]],
    ['phone', 'Phone & devices', 'The phone app, printers, scanners and other devices.', 0, [['question', 'Question', 'writer'], ['tip', 'Tip', 'writer'], ['solved', 'Solved', 'writer']]],
    ['introductions', 'Introductions', 'Say hello: your trade, your town, what you run on PA Studio.', 0, []],
    ['lounge', 'Chai corner', 'Small talk among people who run a business alone.', 0, []],
];

/* ------------------------------------------------------------------ members and topics */

/** my member row; made on first use (an account of before revision 3 chose its handle when it joined: named) */
function fo_member(GwDb $db, array $account, int $now): array
{
    $id = $account['account_id'];
    $m = $db->one('SELECT account_id, named, role, post_karma, comment_karma, created_at FROM pf_forum_members WHERE account_id = ?', [$id]);
    if ($m) return $m;
    try {
        $db->run('INSERT INTO pf_forum_members (account_id, named, role, post_karma, comment_karma, created_at) VALUES (?, 1, ?, 0, 0, ?)', [$id, '', $now]);
    } catch (PDOException $e) {
        if (!$db->isDuplicate($e)) throw $e;
    }
    return $db->one('SELECT account_id, named, role, post_karma, comment_karma, created_at FROM pf_forum_members WHERE account_id = ?', [$id]);
}

/** an account made by the computer without asking anything (platform.php, inside its transaction): not named, not listed */
function fo_auto_member(GwDb $db, string $accountId, int $now): void
{
    $db->run('INSERT INTO pf_forum_members (account_id, named, role, post_karma, comment_karma, created_at) VALUES (?, 0, ?, 0, 0, ?)', [$accountId, '', $now]);
    $db->run('UPDATE pf_profiles SET listed = 0 WHERE account_id = ?', [$accountId]);
    pp_index($db, $accountId);
}

/** a handle nobody has, for an account the computer made by itself */
function fo_auto_handle(GwDb $db): string
{
    $letters = 'abcdefghijkmnpqrstuvwxyz23456789';
    for ($i = 0; $i < 20; $i++) {
        $h = 'member_';
        for ($j = 0; $j < 6; $j++) $h .= $letters[random_int(0, strlen($letters) - 1)];
        if (!$db->one('SELECT account_id FROM pf_accounts WHERE handle = ?', [$h])) return $h;
    }
    throw new GwError(503, 'busy', 'Try again in a moment.');
}

function fo_is_staff(array $member): bool
{
    return $member['role'] === 'admin' || $member['role'] === 'mod';
}

function fo_member_view(array $m): array
{
    return ['named' => (int) $m['named'] === 1, 'role' => $m['role'] === '' ? null : $m['role'], 'karma' => ['post' => (int) $m['post_karma'], 'comment' => (int) $m['comment_karma']]];
}

/** the topics, the first list made when there are none */
function fo_topics(GwDb $db, int $now): array
{
    $rows = $db->all('SELECT topic_id, name, about, staff_only, flairs, sort, archived FROM pf_topics ORDER BY sort, topic_id');
    if ($rows) return $rows;
    foreach (FO_SEED as $i => [$id, $name, $about, $staff, $flairs]) {
        try {
            $db->run('INSERT INTO pf_topics (topic_id, name, about, staff_only, flairs, sort, archived, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)', [$id, $name, $about, $staff, json_encode($flairs), ($i + 1) * 10, $now]);
        } catch (PDOException $e) {
            if (!$db->isDuplicate($e)) throw $e;
        }
    }
    return $db->all('SELECT topic_id, name, about, staff_only, flairs, sort, archived FROM pf_topics ORDER BY sort, topic_id');
}

function fo_flairs(string $json): array
{
    $f = json_decode($json, true);
    return is_array($f) ? $f : [];
}

function fo_topic_view(array $t): array
{
    return [
        'id' => $t['topic_id'], 'name' => $t['name'], 'about' => $t['about'], 'staffOnly' => (int) $t['staff_only'] === 1, 'archived' => (int) $t['archived'] === 1,
        'flairs' => array_map(fn (array $f) => ['id' => $f[0], 'label' => $f[1], 'by' => $f[2]], fo_flairs($t['flairs'])),
    ];
}

function fo_topic(GwDb $db, $id, int $now): array
{
    if (is_string($id) && preg_match(FO_TOPIC_RE, $id)) {
        foreach (fo_topics($db, $now) as $t) if ($t['topic_id'] === $id) return $t;
    }
    throw new GwError(404, 'not_found', 'There is no such topic.');
}

/** a flair of the topic that this member may set ('' takes it away); throws for any other */
function fo_flair_for(array $topic, $flair, bool $staff): string
{
    if ($flair === null || $flair === '') return '';
    foreach (fo_flairs($topic['flairs']) as $f) {
        if ($f[0] === $flair) {
            if ($f[2] === 'staff' && !$staff) throw new GwError(403, 'forbidden', 'Only Pothipath sets this flair.');
            return $f[0];
        }
    }
    throw new GwError(400, 'bad_request', 'This topic has no such flair.');
}

/** hot: the score weighed against the age (section 17.3) */
function fo_hot(int $score, int $createdMs): float
{
    $order = log10(max(abs($score), 1));
    $sign = $score > 0 ? 1 : ($score < 0 ? -1 : 0);
    return round($sign * $order + (intdiv($createdMs, 1000) - FO_EPOCH_S) / 45000, 7);
}

/* ------------------------------------------------------------------ reading */

/** a post or a comment of somebody else is not for $me: two parameters, both $me, after the row's own account column */
function fo_block_clause(string $col): string
{
    return " AND NOT EXISTS (SELECT 1 FROM pf_blocks b WHERE (b.blocker = ? AND b.blocked = $col) OR (b.blocker = $col AND b.blocked = ?))";
}

const FO_POST_SELECT = 'SELECT p.post_id, p.topic_id, p.account_id, p.title, p.body, p.link, p.images, p.listing_id, p.flair, p.ups, p.downs, p.score, p.comments, p.pinned, p.locked, p.status, p.created_at, p.edited_at,'
    . ' a.handle, a.name, a.status AS a_status, ph.upload_id AS photo, m.role AS by_role, v.value AS my_vote, l.name AS l_name, l.kind AS l_kind, l.status AS l_status,'
    . ' pv.kind AS pv_kind, pv.title AS pv_title, pv.description AS pv_description, pv.site AS pv_site, pv.image AS pv_image, pv.video AS pv_video'
    . ' FROM pf_threads p LEFT JOIN pf_accounts a ON a.account_id = p.account_id LEFT JOIN pf_photos ph ON ph.account_id = p.account_id'
    . ' LEFT JOIN pf_forum_members m ON m.account_id = p.account_id LEFT JOIN pf_votes v ON v.target = p.post_id AND v.account_id = ?'
    . ' LEFT JOIN pf_listings l ON l.listing_id = p.listing_id LEFT JOIN pf_previews pv ON pv.post_id = p.post_id';

/** the video a link shows, as "youtube:ID" or "vimeo:ID"; null for any other link (the gateway decides, not the computer) */
function fo_video_of(string $link): ?string
{
    $u = parse_url($link);
    if (!is_array($u) || ($u['scheme'] ?? '') !== 'https') return null;
    $host = strtolower(preg_replace('/^(www|m|music)\./', '', (string) ($u['host'] ?? '')));
    $path = (string) ($u['path'] ?? '');
    parse_str((string) ($u['query'] ?? ''), $q);
    $yt = '/^[A-Za-z0-9_-]{11}$/';
    if ($host === 'youtu.be' && preg_match('#^/([A-Za-z0-9_-]{11})/?$#', $path, $m)) return 'youtube:' . $m[1];
    if ($host === 'youtube.com' || $host === 'youtube-nocookie.com') {
        if ($path === '/watch' && is_string($q['v'] ?? null) && preg_match($yt, $q['v'])) return 'youtube:' . $q['v'];
        if (preg_match('#^/(shorts|embed|live|v)/([A-Za-z0-9_-]{11})/?$#', $path, $m)) return 'youtube:' . $m[2];
    }
    if ($host === 'vimeo.com' && preg_match('#^/(?:video/)?([0-9]{1,12})/?$#', $path, $m)) return 'vimeo:' . $m[1];
    if ($host === 'player.vimeo.com' && preg_match('#^/video/([0-9]{1,12})/?$#', $path, $m)) return 'vimeo:' . $m[1];
    return null;
}

/** the preview sent with a link, checked; its picture is taken from the writer's unused uploads (inside the transaction) */
function fo_preview_in(GwDb $db, string $me, string $link, $p): ?array
{
    if ($p === null || $link === '') return null;
    $bad = new GwError(400, 'bad_request', 'The link preview is not one this gateway takes.');
    if (!is_array($p)) throw $bad;
    $video = fo_video_of($link);
    $kind = $video !== null ? 'video' : ($p['kind'] ?? 'page');
    if (!in_array($kind, FO_PREVIEW_KINDS, true) || ($kind === 'video' && $video === null)) throw $bad;
    $line = function ($v, int $max): string {
        if ($v === null) return '';
        if (!is_string($v)) return '';
        $t = trim(preg_replace('/\s+/u', ' ', preg_replace('/[\x00-\x1F\x7F]/u', ' ', $v)));
        return mb_substr($t, 0, $max, 'UTF-8');
    };
    $image = $p['image'] ?? '';
    if ($image !== '' && $image !== null) {
        if (!is_string($image) || !preg_match(PO_UPLOAD_RE, $image) || !$db->one('SELECT upload_id FROM pf_uploads WHERE upload_id = ? AND account_id = ? AND kind = ? AND used = 0', [$image, $me, 'post'])) throw new GwError(400, 'bad_request', 'Send the picture first.');
        $db->run('UPDATE pf_uploads SET used = 1 WHERE upload_id = ?', [$image]);
    } else {
        $image = '';
    }
    if ($kind === 'image' && $image === '') throw $bad;
    return ['kind' => $kind, 'title' => $line($p['title'] ?? '', 300), 'description' => $line($p['description'] ?? '', 500), 'site' => $line($p['site'] ?? '', 100), 'image' => $image, 'video' => $video ?? ''];
}

function fo_preview_save(GwDb $db, string $postId, ?array $pv): void
{
    if ($pv === null) return;
    $db->run('INSERT INTO pf_previews (post_id, kind, title, description, site, image, video) VALUES (?, ?, ?, ?, ?, ?, ?)', [$postId, $pv['kind'], $pv['title'], $pv['description'], $pv['site'], $pv['image'], $pv['video']]);
}

/** the preview of a post goes, and its picture */
function fo_preview_drop(GwDb $db, string $postId): void
{
    $pv = $db->one('SELECT image FROM pf_previews WHERE post_id = ?', [$postId]);
    if (!$pv) return;
    if ($pv['image'] !== '') $db->run('DELETE FROM pf_uploads WHERE upload_id = ?', [$pv['image']]);
    $db->run('DELETE FROM pf_previews WHERE post_id = ?', [$postId]);
}

/** what makes a post shown to $me in a list (a writer's own hidden post is only on their profile and by its link) */
function fo_listed_clause(): string
{
    return " p.status = 'shown' AND a.status = 'active'" . fo_block_clause('p.account_id');
}

function fo_by(array $r): ?array
{
    if ($r['account_id'] === '' || $r['handle'] === null) return null;
    return ['handle' => $r['handle'], 'name' => $r['name'], 'photo' => $r['photo']] + (in_array($r['by_role'] ?? '', ['admin', 'mod'], true) ? ['staff' => true] : []);
}

function fo_post_view(array $r, string $me): array
{
    $mine = $r['account_id'] === $me;
    $deleted = $r['status'] === 'deleted';
    $images = $r['images'] === '' ? [] : explode(',', $r['images']);
    $v = [
        'id' => $r['post_id'], 'topic' => $r['topic_id'], 'title' => $r['title'], 'by' => $deleted ? null : fo_by($r),
        'body' => $r['body'], 'link' => $r['link'] === '' ? null : $r['link'], 'images' => $images,
        'listing' => $r['listing_id'] !== '' && $r['l_name'] !== null && $r['l_status'] === 'listed' ? ['id' => $r['listing_id'], 'name' => $r['l_name'], 'kind' => $r['l_kind']] : null,
        'flair' => $r['flair'] === '' ? null : $r['flair'], 'score' => (int) $r['score'], 'myVote' => $r['my_vote'] === null ? 0 : (int) $r['my_vote'],
        'preview' => $deleted || ($r['pv_kind'] ?? null) === null ? null : [
            'kind' => $r['pv_kind'], 'title' => $r['pv_title'], 'description' => $r['pv_description'], 'site' => $r['pv_site'],
            'image' => $r['pv_image'] === '' ? null : $r['pv_image'],
            'video' => $r['pv_video'] === '' ? null : ['provider' => explode(':', $r['pv_video'])[0], 'id' => explode(':', $r['pv_video'])[1] ?? ''],
        ],
        'comments' => (int) $r['comments'], 'pinned' => (int) $r['pinned'] === 1, 'locked' => (int) $r['locked'] === 1,
        'at' => pf_iso((int) $r['created_at']), 'edited' => (int) $r['edited_at'] > 0 ? pf_iso((int) $r['edited_at']) : null, 'mine' => $mine,
    ];
    if ($deleted) $v['deleted'] = true;
    if ($r['status'] === 'removed') $v['removed'] = true;
    if ($r['status'] === 'hidden') $v['hidden'] = true;
    return $v;
}

/** one post as $me may open it: shown, or their own; a deleted one with comments too. Throws the refusal that says nothing. */
function fo_post_for(GwDb $db, string $me, $id, bool $forUpdate = false): array
{
    $r = is_string($id) && preg_match(FO_POST_RE, $id) ? $db->one(FO_POST_SELECT . ' WHERE p.post_id = ?' . ($forUpdate ? $db->forUpdate() : ''), [$me, $id]) : null;
    $gone = new GwError(404, 'not_found', 'There is no such post.');
    if (!$r) throw $gone;
    if ($r['account_id'] === $me) return $r;
    if ($r['status'] === 'deleted') return $r;
    if ($r['status'] !== 'shown' || $r['a_status'] !== 'active' || pp_blocked($db, $me, $r['account_id'])) throw $gone;
    return $r;
}

function fo_comment_view(array $r, string $me, bool $staff): array
{
    $mine = $r['account_id'] === $me;
    $v = [
        'id' => $r['comment_id'], 'parent' => $r['parent_id'] === '' ? null : $r['parent_id'], 'depth' => (int) $r['depth'],
        'by' => null, 'body' => '', 'score' => (int) $r['score'], 'myVote' => $r['my_vote'] === null ? 0 : (int) $r['my_vote'],
        'at' => pf_iso((int) $r['created_at']), 'edited' => (int) $r['edited_at'] > 0 ? pf_iso((int) $r['edited_at']) : null, 'mine' => $mine,
    ];
    $state = $r['status'];
    if ($state === 'shown' && $r['account_id'] !== '' && $r['a_status'] !== 'active') $state = 'removed';
    if ($state === 'deleted') return $v + ['deleted' => true];
    if ($state !== 'shown' && !$mine) return $v + ['removed' => true];
    if (!$mine && (int) $r['blocked'] === 1) return $v + ['blocked' => true];
    $v['by'] = fo_by($r);
    $v['body'] = $r['body'];
    if ($state === 'removed') $v['removed'] = true;
    if ($state === 'hidden') $v['hidden'] = true;
    return $v;
}

/** the comments of a post as $me sees them (all of them, the best first; the screen builds the tree); `$one`: only that comment */
function fo_comments(GwDb $db, string $me, string $postId, bool $staff, ?string $one = null): array
{
    $rows = $db->all(
        'SELECT c.comment_id, c.parent_id, c.depth, c.account_id, c.body, c.score, c.status, c.created_at, c.edited_at, a.handle, a.name, a.status AS a_status, ph.upload_id AS photo, m.role AS by_role, v.value AS my_vote,'
        . ' CASE WHEN EXISTS (SELECT 1 FROM pf_blocks b WHERE (b.blocker = ? AND b.blocked = c.account_id) OR (b.blocker = c.account_id AND b.blocked = ?)) THEN 1 ELSE 0 END AS blocked'
        . ' FROM pf_replies c LEFT JOIN pf_accounts a ON a.account_id = c.account_id LEFT JOIN pf_photos ph ON ph.account_id = c.account_id'
        . ' LEFT JOIN pf_forum_members m ON m.account_id = c.account_id LEFT JOIN pf_votes v ON v.target = c.comment_id AND v.account_id = ?'
        . ' WHERE c.post_id = ?' . ($one === null ? '' : ' AND c.comment_id = ?') . ' ORDER BY c.score DESC, c.created_at, c.comment_id LIMIT ' . FO_COMMENTS_MAX,
        array_merge([$me, $me, $me, $postId], $one === null ? [] : [$one])
    );
    return array_map(fn (array $r) => fo_comment_view($r, $me, $staff), $rows);
}

/** a list of posts: the topic (or all), sorted, one page */
function fo_list(GwDb $db, string $me, array $q, int $now): array
{
    $sort = in_array($q['sort'] ?? 'hot', FO_SORTS, true) ? ($q['sort'] ?? 'hot') : 'hot';
    $span = is_string($q['t'] ?? null) && isset(FO_TOP_SPANS[$q['t']]) ? $q['t'] : 'week';
    $page = is_string($q['page'] ?? null) && preg_match('/^[0-9]{1,3}$/', $q['page']) ? max(0, min(FO_PAGES_MAX, (int) $q['page'])) : 0;
    $topic = ($q['topic'] ?? '') === '' ? null : fo_topic($db, $q['topic'], $now)['topic_id'];
    $where = fo_listed_clause();
    $params = [$me, $me, $me];
    if ($topic !== null) { $where .= ' AND p.topic_id = ?'; $params[] = $topic; }
    if ($sort === 'top' && FO_TOP_SPANS[$span] > 0) { $where .= ' AND p.created_at >= ?'; $params[] = $now - FO_TOP_SPANS[$span]; }
    // pinned first under Hot: in a topic its own pins, on Home the pins of Announcements
    $pinFirst = $sort === 'hot' ? ($topic !== null ? 'p.pinned DESC, ' : "CASE WHEN p.pinned = 1 AND p.topic_id = 'announcements' THEN 1 ELSE 0 END DESC, ") : '';
    $order = ['hot' => 'p.hot DESC', 'new' => 'p.created_at DESC', 'top' => 'p.score DESC, p.created_at DESC'][$sort];
    $rows = $db->all(FO_POST_SELECT . ' WHERE' . $where . ' ORDER BY ' . $pinFirst . $order . ', p.post_id LIMIT ' . (FO_PAGE + 1) . ' OFFSET ' . ($page * FO_PAGE), $params);
    $more = count($rows) > FO_PAGE && $page < FO_PAGES_MAX;
    return ['posts' => array_map(fn (array $r) => fo_post_view($r, $me), array_slice($rows, 0, FO_PAGE)), 'more' => $more, 'page' => $page, 'sort' => $sort] + ($sort === 'top' ? ['t' => $span] : []);
}

/* ------------------------------------------------------------------ writing */

/** a member who writes must have chosen a name */
function fo_writer(array $member): void
{
    if ((int) $member['named'] !== 1) throw new GwError(403, 'name_needed', 'Choose how you appear in the community first.');
}

/** a vote, its change of score and of the karma of the writer (inside a transaction) */
function fo_vote(GwDb $db, string $me, string $target, int $value, int $now): array
{
    $isPost = (bool) preg_match(FO_POST_RE, $target);
    if ($isPost) {
        $t = fo_post_for($db, $me, $target, true);
        $row = ['table' => 'pf_threads', 'col' => 'post_id', 'karma' => 'post_karma'];
    } else {
        $c = preg_match(FO_COMMENT_RE, $target) ? $db->one('SELECT comment_id, post_id, account_id, status FROM pf_replies WHERE comment_id = ?' . $db->forUpdate(), [$target]) : null;
        if (!$c) throw new GwError(404, 'not_found', 'There is no such comment.');
        fo_post_for($db, $me, $c['post_id']);
        if ($c['account_id'] !== '' && $c['account_id'] !== $me && pp_blocked($db, $me, $c['account_id'])) throw new GwError(404, 'not_found', 'There is no such comment.');
        $t = $c;
        $row = ['table' => 'pf_replies', 'col' => 'comment_id', 'karma' => 'comment_karma'];
    }
    if ($t['account_id'] === $me) throw new GwError(400, 'bad_request', 'You cannot vote on your own.');
    if ($t['status'] !== 'shown') throw new GwError(409, 'gone', 'This can no longer be voted on.');
    $was = $db->one('SELECT value FROM pf_votes WHERE account_id = ? AND target = ?', [$me, $target]);
    $old = $was ? (int) $was['value'] : 0;
    if ($old !== $value) {
        if ($value === 0) $db->run('DELETE FROM pf_votes WHERE account_id = ? AND target = ?', [$me, $target]);
        elseif ($was) $db->run('UPDATE pf_votes SET value = ?, at = ? WHERE account_id = ? AND target = ?', [$value, $now, $me, $target]);
        else $db->run('INSERT INTO pf_votes (account_id, target, value, at) VALUES (?, ?, ?, ?)', [$me, $target, $value, $now]);
        fo_apply_vote($db, $row, $target, $t['account_id'], $old, $value);
    }
    $s = $db->one("SELECT score FROM {$row['table']} WHERE {$row['col']} = ?", [$target]);
    return ['target' => $target, 'score' => (int) $s['score'], 'myVote' => $value];
}

/** a vote changed from $old to $new: the counts, the score, hot, and the writer's karma */
function fo_apply_vote(GwDb $db, array $row, string $target, string $writer, int $old, int $new): void
{
    $ups = ($new === 1 ? 1 : 0) - ($old === 1 ? 1 : 0);
    $downs = ($new === -1 ? 1 : 0) - ($old === -1 ? 1 : 0);
    $db->run("UPDATE {$row['table']} SET ups = ups + ?, downs = downs + ?, score = score + ? WHERE {$row['col']} = ?", [$ups, $downs, $new - $old, $target]);
    if ($row['table'] === 'pf_threads') {
        $p = $db->one('SELECT score, created_at FROM pf_threads WHERE post_id = ?', [$target]);
        $db->run('UPDATE pf_threads SET hot = ? WHERE post_id = ?', [fo_hot((int) $p['score'], (int) $p['created_at']), $target]);
    }
    if ($writer !== '') $db->run("UPDATE pf_forum_members SET {$row['karma']} = {$row['karma']} + ? WHERE account_id = ?", [$new - $old, $writer]);
}

/** the comments a post counts: the ones shown */
function fo_recount(GwDb $db, string $postId): void
{
    $db->run('UPDATE pf_threads SET comments = (SELECT COUNT(*) FROM pf_replies WHERE post_id = ? AND status = ?) WHERE post_id = ?', [$postId, 'shown', $postId]);
}

/** the votes on a thing go, and the karma they gave its writer with them */
function fo_drop_votes(GwDb $db, string $target, string $writer, string $karma): void
{
    $sum = (int) ($db->one('SELECT COALESCE(SUM(value), 0) AS s FROM pf_votes WHERE target = ?', [$target])['s'] ?? 0);
    if ($sum !== 0 && $writer !== '') $db->run("UPDATE pf_forum_members SET $karma = $karma - ? WHERE account_id = ?", [$sum, $writer]);
    $db->run('DELETE FROM pf_votes WHERE target = ?', [$target]);
}

/** a post and everything under it go */
function fo_drop_post(GwDb $db, string $postId): void
{
    $p = $db->one('SELECT account_id, images FROM pf_threads WHERE post_id = ?', [$postId]);
    if (!$p) return;
    foreach ($db->all('SELECT comment_id, account_id FROM pf_replies WHERE post_id = ?', [$postId]) as $c) fo_drop_votes($db, $c['comment_id'], $c['account_id'], 'comment_karma');
    fo_drop_votes($db, $postId, $p['account_id'], 'post_karma');
    foreach ($p['images'] === '' ? [] : explode(',', $p['images']) as $image) $db->run('DELETE FROM pf_uploads WHERE upload_id = ?', [$image]);
    fo_preview_drop($db, $postId);
    $db->run('DELETE FROM pf_replies WHERE post_id = ?', [$postId]);
    $db->run('DELETE FROM pf_threads WHERE post_id = ?', [$postId]);
}

/** the writer deletes a post: without comments it goes; with comments its title and comments stay, "[deleted]" */
function fo_delete_post(GwDb $db, string $postId): void
{
    if ((int) $db->one('SELECT COUNT(*) AS n FROM pf_replies WHERE post_id = ?', [$postId])['n'] === 0) { fo_drop_post($db, $postId); return; }
    $p = $db->one('SELECT account_id, images FROM pf_threads WHERE post_id = ?', [$postId]);
    fo_drop_votes($db, $postId, $p['account_id'], 'post_karma');
    foreach ($p['images'] === '' ? [] : explode(',', $p['images']) as $image) $db->run('DELETE FROM pf_uploads WHERE upload_id = ?', [$image]);
    fo_preview_drop($db, $postId);
    $db->run("UPDATE pf_threads SET account_id = '', body = '', link = '', images = '', listing_id = '', ups = 0, downs = 0, score = 0, status = 'deleted', pinned = 0 WHERE post_id = ?", [$postId]);
    $p2 = $db->one('SELECT created_at FROM pf_threads WHERE post_id = ?', [$postId]);
    $db->run('UPDATE pf_threads SET hot = ? WHERE post_id = ?', [fo_hot(0, (int) $p2['created_at']), $postId]);
}

/** the writer deletes a comment: with answers it stays as "[deleted]", without it goes */
function fo_delete_comment(GwDb $db, array $c): void
{
    fo_drop_votes($db, $c['comment_id'], $c['account_id'], 'comment_karma');
    if ($db->one('SELECT comment_id FROM pf_replies WHERE parent_id = ? LIMIT 1', [$c['comment_id']])) {
        $db->run("UPDATE pf_replies SET account_id = '', body = '', ups = 0, downs = 0, score = 0, status = 'deleted' WHERE comment_id = ?", [$c['comment_id']]);
    } else {
        $db->run('DELETE FROM pf_replies WHERE comment_id = ?', [$c['comment_id']]);
    }
    fo_recount($db, $c['post_id']);
    // a deleted post kept only for its comments goes with the last of them
    $p = $db->one('SELECT status FROM pf_threads WHERE post_id = ?', [$c['post_id']]);
    if ($p && $p['status'] === 'deleted' && !$db->one('SELECT comment_id FROM pf_replies WHERE post_id = ? LIMIT 1', [$c['post_id']])) fo_drop_post($db, $c['post_id']);
}

/** deleted posts that no comment keeps any more (from before a comment's delete took its post along) */
function fo_cleanup(GwDb $db): int
{
    $n = 0;
    foreach ($db->all("SELECT p.post_id FROM pf_threads p WHERE p.status = 'deleted' AND NOT EXISTS (SELECT 1 FROM pf_replies r WHERE r.post_id = p.post_id) LIMIT 200") as $p) { fo_drop_post($db, $p['post_id']); $n++; }
    return $n;
}

/** an account goes (platform.php: pf_forget_account): its posts and its votes go; its comments as when it deletes them */
function fo_forget_account(GwDb $db, string $accountId): void
{
    foreach ($db->all('SELECT target, value FROM pf_votes WHERE account_id = ?', [$accountId]) as $v) {
        $isPost = preg_match(FO_POST_RE, $v['target']) === 1;
        $row = $isPost ? ['table' => 'pf_threads', 'col' => 'post_id', 'karma' => 'post_karma'] : ['table' => 'pf_replies', 'col' => 'comment_id', 'karma' => 'comment_karma'];
        $t = $db->one("SELECT account_id FROM {$row['table']} WHERE {$row['col']} = ?", [$v['target']]);
        if ($t) fo_apply_vote($db, $row, $v['target'], $t['account_id'], (int) $v['value'], 0);
    }
    $db->run('DELETE FROM pf_votes WHERE account_id = ?', [$accountId]);
    foreach ($db->all('SELECT post_id FROM pf_threads WHERE account_id = ?', [$accountId]) as $p) fo_drop_post($db, $p['post_id']);
    // the deepest first, so an answer of the same person under it does not keep it
    foreach ($db->all('SELECT comment_id, post_id, account_id FROM pf_replies WHERE account_id = ? ORDER BY depth DESC', [$accountId]) as $c) fo_delete_comment($db, $c);
    $db->run('DELETE FROM pf_forum_members WHERE account_id = ?', [$accountId]);
    $db->run('DELETE FROM gw_rate WHERE bucket IN (?, ?, ?)', ['fo:' . $accountId, 'fc:' . $accountId, 'fv:' . $accountId]);
}

/** one notice per post until its reader looks again (pf_forum_told keeps who was told) */
function fo_tell(GwDb $db, string $accountId, string $postId, int $now): void
{
    try {
        $db->run('INSERT INTO pf_forum_told (account_id, post_id, at) VALUES (?, ?, ?)', [$accountId, $postId, $now]);
    } catch (PDOException $e) {
        if ($db->isDuplicate($e)) return;
        throw $e;
    }
    pf_event($db, $accountId, 'forum', 'reply:' . $postId, $now);
}

/* ------------------------------------------------------------------ the calls */

/** the calls of this part for an account in use; null when the request is not one of them */
function fo_route(GwDb $db, array $config, array $req, int $now, array $device, array $account): ?array
{
    $m = $req['method'];
    $path = $req['path'];
    if (strncmp($path, '/v1/pf/forum', 12) !== 0) return null;
    $me = $account['account_id'];
    $member = fo_member($db, $account, $now);
    $staff = fo_is_staff($member);
    $new = po_is_new($config, $account, $now);
    $brake = function (string $bucket, string $setting, int $windowMs = 60000) use ($db, $config, $me, $now, $new) {
        $limit = (int) ($new && isset($config[$setting . '_new']) ? $config[$setting . '_new'] : ($config[$setting] ?? 60));
        if (gw_over_limit($db, $bucket . ':' . $me, $limit, $now, true, $windowMs)) {
            throw new GwError(429, 'rate_limited', $windowMs > 60000 ? ($new ? 'A new account does a little less each day. Try again tomorrow.' : 'That is enough for today. Try again tomorrow.') : 'Too many requests. Try again in a minute.');
        }
    };
    parse_str((string) parse_url($req['uri'], PHP_URL_QUERY), $q);

    if ($path === '/v1/pf/forum' && $m === 'GET') {
        $brake('pk', 'rate_feed');
        return [200, ['topics' => array_map('fo_topic_view', fo_topics($db, $now)), 'me' => fo_member_view($member)]];
    }

    if ($path === '/v1/pf/forum/name' && $m === 'POST') {
        gw_computer_only($device);
        $b = gw_json_body($req);
        $name = pf_text($b['name'] ?? null, 80);
        if ($name === null || mb_strlen($name, 'UTF-8') < 2) throw new GwError(400, 'bad_request', 'Type the name you want to show.');
        $handle = $b['handle'] ?? null;
        if ($handle !== null) {
            $handle = is_string($handle) ? strtolower(ltrim(trim($handle), '@')) : '';
            if (!preg_match(PF_HANDLE_RE, $handle)) throw new GwError(400, 'bad_handle', 'A handle is 3 to 30 characters: small letters, digits and _, starting with a letter.');
            if (in_array($handle, PF_RESERVED, true) || strncmp($handle, 'member_', 7) === 0) throw new GwError(409, 'handle_taken', 'This handle is taken. Choose another.');
        }
        try {
            $db->transaction(function () use ($db, $me, $device, $account, $member, $name, $handle, $now) {
                if ($handle !== null && $handle !== $account['handle']) {
                    if ((int) $member['named'] === 1) throw new GwError(409, 'handle_fixed', 'Your handle was chosen before. It stays as it is.');
                    $db->run('UPDATE pf_accounts SET handle = ? WHERE account_id = ?', [$handle, $me]);
                }
                $db->run('UPDATE pf_accounts SET name = ?, updated_at = ? WHERE account_id = ?', [$name, $now, $me]);
                if ((int) $member['named'] !== 1) {
                    $db->run('UPDATE pf_forum_members SET named = 1 WHERE account_id = ?', [$me]);
                    // choosing a name is choosing to be found, as joining was
                    $db->run('UPDATE pf_profiles SET listed = 1 WHERE account_id = ?', [$me]);
                }
                pp_index($db, $me);
                pf_audit($db, $me, $device['device_id'], 'forum.name', '@' . ($handle ?? $account['handle']), $now);
            });
        } catch (PDOException $e) {
            if (!$db->isDuplicate($e)) throw $e;
            throw new GwError(409, 'handle_taken', 'This handle is taken. Choose another.');
        }
        $a = $db->one('SELECT account_id, handle, name, headline, status, last_event, created_at FROM pf_accounts WHERE account_id = ?', [$me]);
        return [200, ['account' => pf_account_view($a, pf_seen($db, $device['device_id'], $me)), 'me' => fo_member_view(fo_member($db, $a, $now))]];
    }

    if ($path === '/v1/pf/forum/posts' && $m === 'GET') {
        $brake('pk', 'rate_feed');
        return [200, fo_list($db, $me, $q, $now)];
    }

    if ($path === '/v1/pf/forum/search' && $m === 'GET') {
        $brake('fs', 'rate_search');
        $words = pf_text($q['q'] ?? null, 80);
        if ($words === null || mb_strlen($words, 'UTF-8') < 2) throw new GwError(400, 'bad_request', 'Type at least 2 characters.');
        // '!' escapes, as in people.php and circle.php: a backslash in a quoted literal breaks MySQL/MariaDB's parser
        $like = '%' . str_replace(['!', '%', '_'], ['!!', '!%', '!_'], mb_strtolower($words, 'UTF-8')) . '%';
        $where = fo_listed_clause() . " AND (LOWER(p.title) LIKE ? ESCAPE '!' OR LOWER(p.body) LIKE ? ESCAPE '!')";
        $params = [$me, $me, $me, $like, $like];
        if (($q['topic'] ?? '') !== '') { $where .= ' AND p.topic_id = ?'; $params[] = fo_topic($db, $q['topic'], $now)['topic_id']; }
        $order = ($q['sort'] ?? 'top') === 'new' ? 'p.created_at DESC' : 'p.score DESC, p.created_at DESC';
        $rows = $db->all(FO_POST_SELECT . ' WHERE' . $where . ' ORDER BY ' . $order . ', p.post_id LIMIT ' . FO_PAGE, $params);
        return [200, ['posts' => array_map(fn (array $r) => fo_post_view($r, $me), $rows)]];
    }

    if ($path === '/v1/pf/forum/vote' && $m === 'POST') {
        $brake('fv', 'rate_vote');
        $b = gw_json_body($req);
        $target = $b['target'] ?? null;
        $value = $b['value'] ?? null;
        if (!is_string($target) || !(preg_match(FO_POST_RE, $target) || preg_match(FO_COMMENT_RE, $target)) || !in_array($value, [1, 0, -1], true)) throw new GwError(400, 'bad_request', 'A vote is 1, 0 or -1 on a post or a comment.');
        return [200, $db->transaction(fn () => fo_vote($db, $me, $target, $value, $now))];
    }

    if ($path === '/v1/pf/forum/mod' && $m === 'POST') {
        if (!$staff) throw new GwError(403, 'forbidden', 'Only Pothipath moderates.');
        $b = gw_json_body($req);
        $target = $b['target'] ?? null;
        $action = $b['action'] ?? null;
        $isPost = is_string($target) && preg_match(FO_POST_RE, $target) === 1;
        $isComment = is_string($target) && preg_match(FO_COMMENT_RE, $target) === 1;
        $actions = $isPost ? ['remove', 'restore', 'lock', 'unlock', 'pin', 'unpin', 'flair'] : ['remove', 'restore'];
        if ((!$isPost && !$isComment) || !in_array($action, $actions, true)) throw new GwError(400, 'bad_request', 'Say what to do with which post or comment.');
        $out = $db->transaction(function () use ($db, $me, $device, $target, $action, $isPost, $b, $now) {
            $table = $isPost ? 'pf_threads' : 'pf_replies';
            $col = $isPost ? 'post_id' : 'comment_id';
            $r = $db->one("SELECT * FROM $table WHERE $col = ?" . $db->forUpdate(), [$target]);
            if (!$r || $r['status'] === 'deleted') throw new GwError(404, 'not_found', 'There is no such post or comment.');
            $kind = $isPost ? 'thread' : 'reply';
            if ($action === 'remove' || $action === 'restore') {
                $to = $action === 'remove' ? 'removed' : 'shown';
                if ($r['status'] !== $to) {
                    $db->run("UPDATE $table SET status = ? WHERE $col = ?", [$to, $target]);
                    if (!$isPost) fo_recount($db, $r['post_id']);
                    // a removal ends the reports about it: we have looked
                    $db->run('UPDATE pf_reports SET state = ?, resolution = ?, resolved_at = ? WHERE kind = ? AND ref = ? AND state = ? AND appeal = 0', ['done', $action . ' by staff', $now, $kind, $target, 'new']);
                    if ($r['account_id'] !== '' && $r['account_id'] !== $me) pf_event($db, $r['account_id'], 'forum', ($action === 'remove' ? 'removed:' : 'restored:') . $target, $now);
                }
            } elseif ($action === 'lock' || $action === 'unlock') {
                $db->run('UPDATE pf_threads SET locked = ? WHERE post_id = ?', [$action === 'lock' ? 1 : 0, $target]);
            } elseif ($action === 'pin' || $action === 'unpin') {
                if ($action === 'pin' && (int) $r['pinned'] !== 1) {
                    if ((int) $db->one('SELECT COUNT(*) AS n FROM pf_threads WHERE topic_id = ? AND pinned = 1', [$r['topic_id']])['n'] >= FO_PINS_MAX) throw new GwError(409, 'limit_reached', 'A topic has at most ' . FO_PINS_MAX . ' pinned posts. Unpin one first.');
                }
                $db->run('UPDATE pf_threads SET pinned = ? WHERE post_id = ?', [$action === 'pin' ? 1 : 0, $target]);
            } else {
                $flair = fo_flair_for(fo_topic($db, $r['topic_id'], $now), $b['flair'] ?? null, true);
                $db->run('UPDATE pf_threads SET flair = ? WHERE post_id = ?', [$flair, $target]);
            }
            pf_audit($db, $me, $device['device_id'], 'forum.mod.' . $action, $target, $now);
            return ['target' => $target, 'action' => $action];
        });
        return [200, $out];
    }

    if ($m === 'GET' && preg_match('#^/v1/pf/forum/people/([^/]{1,40})$#', $path, $mm)) {
        $brake('pk', 'rate_feed');
        $h = strtolower(ltrim(rawurldecode($mm[1]), '@'));
        $a = preg_match(PF_HANDLE_RE, $h) ? $db->one('SELECT account_id, handle, name, headline, status, created_at FROM pf_accounts WHERE handle = ?', [$h]) : null;
        if (!$a || ($a['account_id'] !== $me && ($a['status'] !== 'active' || pp_blocked($db, $me, $a['account_id'])))) throw new GwError(404, 'not_found', 'There is no such member.');
        $mem = fo_member($db, $a, $now);
        $id = $a['account_id'];
        $own = $id === $me;
        $posts = $db->all(FO_POST_SELECT . ' WHERE p.account_id = ?' . ($own ? '' : " AND p.status = 'shown'") . ' ORDER BY p.created_at DESC, p.post_id LIMIT ' . FO_PAGE, [$me, $id]);
        $comments = $db->all(
            'SELECT c.comment_id, c.post_id, c.body, c.score, c.status, c.created_at, p.title, p.topic_id FROM pf_replies c JOIN pf_threads p ON p.post_id = c.post_id'
            . ' WHERE c.account_id = ?' . ($own ? '' : " AND c.status = 'shown' AND p.status IN ('shown', 'deleted')") . ' ORDER BY c.created_at DESC LIMIT ' . FO_PAGE,
            [$id]
        );
        $conn = $own ? null : pp_connection($db, $me, $id);
        return [200, [
            'member' => ['handle' => $a['handle'], 'name' => $a['name'], 'headline' => $a['headline'], 'photo' => po_photo($db, $id), 'since' => pf_iso((int) $a['created_at']), 'self' => $own,
                'relation' => $own ? 'self' : pp_relation($me, $id, $conn, false)] + fo_member_view($mem) + (fo_is_staff($mem) ? ['staff' => true] : []),
            'posts' => array_map(fn (array $r) => fo_post_view($r, $me), $posts),
            'comments' => array_map(fn (array $c) => ['id' => $c['comment_id'], 'post' => $c['post_id'], 'title' => $c['title'], 'topic' => $c['topic_id'], 'body' => mb_substr($c['body'], 0, 300, 'UTF-8'), 'score' => (int) $c['score'], 'at' => pf_iso((int) $c['created_at'])] + ($c['status'] !== 'shown' ? ['hidden' => true] : []), $comments),
        ]];
    }

    /* ---- a new post ---- */
    if ($path === '/v1/pf/forum/posts' && $m === 'POST') {
        fo_writer($member);
        $b = gw_json_body($req);
        $topic = fo_topic($db, $b['topic'] ?? null, $now);
        if ((int) $topic['archived'] === 1) throw new GwError(403, 'forbidden', 'This topic takes no new posts.');
        if ((int) $topic['staff_only'] === 1 && !$staff) throw new GwError(403, 'forbidden', 'Only Pothipath posts here. Comment under a post instead.');
        $title = pf_text($b['title'] ?? null, FO_TITLE_MAX + 1);
        if ($title === null || mb_strlen($title, 'UTF-8') < 3 || mb_strlen($title, 'UTF-8') > FO_TITLE_MAX) throw new GwError(400, 'bad_request', 'A post needs a title of 3 to 300 characters.');
        $body = po_body($b['body'] ?? '', FO_BODY_MAX);
        if ($body === null) throw new GwError(400, 'bad_request', 'The text is at most 10,000 characters.');
        $link = '';
        if (($b['link'] ?? '') !== '' && $b['link'] !== null) {
            $link = po_link($b['link']);
            if ($link === null) throw new GwError(400, 'bad_link', 'A link starts with https:// and is at most 300 characters.');
        }
        $images = $b['images'] ?? [];
        if (!is_array($images) || array_values($images) !== $images || count($images) > PO_IMAGES_MAX) throw new GwError(400, 'bad_request', 'A post has at most ' . PO_IMAGES_MAX . ' pictures.');
        foreach ($images as $image) if (!is_string($image) || !preg_match(PO_UPLOAD_RE, $image)) throw new GwError(400, 'bad_request', 'Send the picture first.');
        if (count(array_unique($images)) !== count($images)) throw new GwError(400, 'bad_request', 'A picture is in a post once.');
        $listing = $b['listing'] ?? '';
        $preview = $b['preview'] ?? null;
        $flair = fo_flair_for($topic, $b['flair'] ?? null, $staff);
        $brake('fo', 'posts_per_day', 86400000);
        $id = 'thr_' . bin2hex(random_bytes(12));
        $db->transaction(function () use ($db, $me, $id, $topic, $title, $body, $link, $images, $listing, $flair, $now, $preview) {
            if ($listing !== '' && !(is_string($listing) && $db->one('SELECT listing_id FROM pf_listings WHERE listing_id = ? AND account_id = ? AND status = ?', [$listing, $me, 'listed']))) throw new GwError(400, 'bad_request', 'The card is one of your own public templates.');
            foreach ($images as $image) {
                if (!$db->one('SELECT upload_id FROM pf_uploads WHERE upload_id = ? AND account_id = ? AND kind = ? AND used = 0', [$image, $me, 'post'])) throw new GwError(400, 'bad_request', 'Send the picture first.');
                $db->run('UPDATE pf_uploads SET used = 1 WHERE upload_id = ?', [$image]);
            }
            $db->run(
                'INSERT INTO pf_threads (post_id, topic_id, account_id, title, body, link, images, listing_id, flair, ups, downs, score, hot, comments, pinned, locked, status, created_at, edited_at)'
                . ' VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, 0, 0, 0, ?, ?, 0)',
                [$id, $topic['topic_id'], $me, $title, $body, $link, implode(',', $images), is_string($listing) ? $listing : '', $flair, fo_hot(0, $now), 'shown', $now]
            );
            fo_preview_save($db, $id, fo_preview_in($db, $me, $link, $preview));
        });
        return [201, ['post' => fo_post_view(fo_post_for($db, $me, $id), $me)]];
    }

    /* ---- one comment ---- */
    if ($m === 'POST' && preg_match('#^/v1/pf/forum/comments/([^/]{1,40})/(edit|delete)$#', $path, $mm)) {
        $b = $mm[2] === 'edit' ? gw_json_body($req) : [];
        $out = $db->transaction(function () use ($db, $me, $mm, $b, $now, $staff) {
            $c = preg_match(FO_COMMENT_RE, $mm[1]) ? $db->one('SELECT comment_id, post_id, account_id, status FROM pf_replies WHERE comment_id = ?' . $db->forUpdate(), [$mm[1]]) : null;
            if (!$c || $c['account_id'] !== $me) throw new GwError(404, 'not_found', 'There is no such comment of yours.');
            if ($mm[2] === 'delete') { fo_delete_comment($db, $c); return ['deleted' => $c['comment_id']]; }
            if ($c['status'] !== 'shown') throw new GwError(403, 'forbidden', 'This comment is hidden. It cannot be changed now.');
            $p = $db->one('SELECT locked FROM pf_threads WHERE post_id = ?', [$c['post_id']]);
            if ($p && (int) $p['locked'] === 1) throw new GwError(403, 'locked', 'This post is locked.');
            $text = po_body($b['body'] ?? null, FO_COMMENT_MAX);
            if ($text === null || $text === '') throw new GwError(400, 'bad_request', 'A comment needs text, at most 4,000 characters.');
            $db->run('UPDATE pf_replies SET body = ?, edited_at = ? WHERE comment_id = ?', [$text, $now, $c['comment_id']]);
            return ['comment' => fo_comments($db, $me, $c['post_id'], $staff, $c['comment_id'])[0]];
        });
        return [200, $out];
    }

    if (!preg_match('#^/v1/pf/forum/posts/([^/]{1,40})(/[a-z]+)?$#', $path, $mm)) return null;
    $rest = $mm[2] ?? '';

    if ($rest === '' && $m === 'GET') {
        $brake('pk', 'rate_feed');
        $p = fo_post_for($db, $me, $mm[1]);
        // the writer of the post and of comments in it has looked: the next answer tells them again
        $db->run('DELETE FROM pf_forum_told WHERE account_id = ? AND post_id = ?', [$me, $p['post_id']]);
        return [200, ['post' => fo_post_view($p, $me), 'comments' => fo_comments($db, $me, $p['post_id'], $staff)]];
    }
    if ($m !== 'POST') return null;

    if ($rest === '/delete') {
        $out = $db->transaction(function () use ($db, $me, $mm) {
            $own = preg_match(FO_POST_RE, $mm[1]) ? $db->one('SELECT post_id FROM pf_threads WHERE post_id = ? AND account_id = ?' . $db->forUpdate(), [$mm[1], $me]) : null;
            if (!$own) throw new GwError(404, 'not_found', 'There is no such post of yours.');
            fo_delete_post($db, $own['post_id']);
            return $own['post_id'];
        });
        return [200, ['deleted' => $out]];
    }
    if ($rest === '/edit') {
        $b = gw_json_body($req);
        $db->transaction(function () use ($db, $me, $mm, $b, $staff, $now) {
            $p = preg_match(FO_POST_RE, $mm[1]) ? $db->one('SELECT post_id, topic_id, body, link, flair, status, locked FROM pf_threads WHERE post_id = ? AND account_id = ?' . $db->forUpdate(), [$mm[1], $me]) : null;
            if (!$p) throw new GwError(404, 'not_found', 'There is no such post of yours.');
            if ($p['status'] !== 'shown') throw new GwError(403, 'forbidden', 'This post is hidden. It cannot be changed now.');
            if ((int) $p['locked'] === 1) throw new GwError(403, 'locked', 'This post is locked.');
            $body = array_key_exists('body', $b) ? po_body($b['body'] ?? '', FO_BODY_MAX) : $p['body'];
            if ($body === null) throw new GwError(400, 'bad_request', 'The text is at most 10,000 characters.');
            $link = $p['link'];
            if (array_key_exists('link', $b)) {
                $link = $b['link'] === null || $b['link'] === '' ? '' : po_link($b['link']);
                if ($link === null) throw new GwError(400, 'bad_link', 'A link starts with https:// and is at most 300 characters.');
            }
            $flair = $p['flair'];
            if (array_key_exists('flair', $b) && ($b['flair'] ?? '') !== $p['flair']) {
                $topic = fo_topic($db, $p['topic_id'], $now);
                // a flair only staff set (Planned, Shipped) stays when the writer edits
                foreach (fo_flairs($topic['flairs']) as $f) {
                    if ($f[0] === $p['flair'] && $f[2] === 'staff' && !$staff) throw new GwError(403, 'forbidden', 'Only Pothipath changes this flair.');
                }
                $flair = fo_flair_for($topic, $b['flair'], $staff);
            }
            $words = $body !== $p['body'] || $link !== $p['link'];
            if ($link !== $p['link']) {
                // another link: the old preview goes; the new one comes with it, when the computer made one
                fo_preview_drop($db, $p['post_id']);
                fo_preview_save($db, $p['post_id'], fo_preview_in($db, $me, $link, $b['preview'] ?? null));
            }
            if (!$words && $flair === $p['flair']) return;
            $db->run('UPDATE pf_threads SET body = ?, link = ?, flair = ?' . ($words ? ', edited_at = ?' : '') . ' WHERE post_id = ?', array_merge([$body, $link, $flair], $words ? [$now] : [], [$p['post_id']]));
        });
        return [200, ['post' => fo_post_view(fo_post_for($db, $me, $mm[1]), $me)]];
    }
    if ($rest === '/comments') {
        fo_writer($member);
        $b = gw_json_body($req);
        $text = po_body($b['body'] ?? null, FO_COMMENT_MAX);
        if ($text === null || $text === '') throw new GwError(400, 'bad_request', 'A comment needs text, at most 4,000 characters.');
        $parent = $b['parent'] ?? null;
        if ($parent !== null && !(is_string($parent) && preg_match(FO_COMMENT_RE, $parent))) throw new GwError(404, 'not_found', 'There is no such comment.');
        $brake('fc', 'comments_per_day', 86400000);
        $id = 'rpl_' . bin2hex(random_bytes(12));
        $postId = $db->transaction(function () use ($db, $me, $mm, $id, $text, $parent, $now) {
            $p = fo_post_for($db, $me, $mm[1], true);
            if ($p['status'] !== 'shown') throw new GwError(409, 'gone', 'This post takes no new comments.');
            if ((int) $p['locked'] === 1) throw new GwError(403, 'locked', 'This post is locked: it takes no new comments.');
            $depth = 0;
            $parentWriter = '';
            if ($parent !== null) {
                $pc = $db->one('SELECT comment_id, account_id, depth, status FROM pf_replies WHERE comment_id = ? AND post_id = ?', [$parent, $p['post_id']]);
                if (!$pc || $pc['status'] !== 'shown' || ($pc['account_id'] !== '' && $pc['account_id'] !== $me && pp_blocked($db, $me, $pc['account_id']))) throw new GwError(404, 'not_found', 'There is no such comment.');
                $depth = (int) $pc['depth'] + 1;
                if ($depth >= FO_DEPTH_MAX) throw new GwError(400, 'too_deep', 'This thread is as deep as it goes. Answer higher up.');
                $parentWriter = $pc['account_id'];
            }
            $db->run('INSERT INTO pf_replies (comment_id, post_id, parent_id, depth, account_id, body, ups, downs, score, status, created_at, edited_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, 0)', [$id, $p['post_id'], $parent ?? '', $depth, $me, $text, 'shown', $now]);
            fo_recount($db, $p['post_id']);
            // the writer of the post and the writer of the comment answered; never oneself, never across a block
            foreach (array_unique([$p['account_id'], $parentWriter]) as $who) {
                if ($who !== '' && $who !== $me && !pp_blocked($db, $me, $who)) fo_tell($db, $who, $p['post_id'], $now);
            }
            return $p['post_id'];
        });
        return [201, ['comment' => fo_comments($db, $me, $postId, $staff, $id)[0]]];
    }
    return null;
}

/* ------------------------------------------------------------------ the owner's commands */

/** forum-role and forum-topic (licensing.php: gl_command). Returns [status, answer, audit command, audit details] or null. */
function fo_command(GwDb $db, array $b, int $now): ?array
{
    $cmd = is_string($b['cmd'] ?? null) ? $b['cmd'] : '';
    if ($cmd === 'forum-role') {
        $h = is_string($b['handle'] ?? null) ? strtolower(ltrim(trim($b['handle']), '@')) : '';
        $role = $b['role'] ?? null;
        if (!in_array($role, ['admin', 'mod', 'none'], true)) throw new GwError(400, 'bad_request', 'role is admin, mod or none.');
        $a = $db->one('SELECT account_id, handle, name, headline, status, last_event, created_at FROM pf_accounts WHERE handle = ?', [$h]);
        if (!$a) throw new GwError(404, 'not_found', 'There is no such account.');
        fo_member($db, $a, $now);
        $db->run('UPDATE pf_forum_members SET role = ? WHERE account_id = ?', [$role === 'none' ? '' : $role, $a['account_id']]);
        return [200, ['handle' => $a['handle'], 'role' => $role === 'none' ? null : $role], 'forum-role', ['handle' => $a['handle'], 'role' => $role]];
    }
    if ($cmd === 'forum-topic') {
        fo_topics($db, $now);
        $id = $b['id'] ?? null;
        if (!is_string($id) || !preg_match(FO_TOPIC_RE, $id)) throw new GwError(400, 'bad_request', 'id is 2 to 30 small letters, digits and -.');
        $old = $db->one('SELECT * FROM pf_topics WHERE topic_id = ?', [$id]);
        $name = pf_text($b['name'] ?? ($old['name'] ?? null), 60);
        $about = pf_text($b['about'] ?? ($old['about'] ?? ''), 300);
        if ($name === null || mb_strlen($name, 'UTF-8') < 2 || $about === null) throw new GwError(400, 'bad_request', 'A topic needs a name.');
        $flairs = $old ? fo_flairs($old['flairs']) : [];
        if (array_key_exists('flairs', $b)) {
            if (!is_array($b['flairs']) || count($b['flairs']) > 12) throw new GwError(400, 'bad_request', 'flairs is a list of at most 12 [id, label, writer | staff].');
            $flairs = [];
            foreach ($b['flairs'] as $f) {
                if (!is_array($f) || count($f) !== 3 || !is_string($f[0]) || !preg_match(FO_FLAIR_RE, $f[0]) || pf_text($f[1], 30) === null || !in_array($f[2], ['writer', 'staff'], true)) throw new GwError(400, 'bad_request', 'A flair is [id, label, writer | staff].');
                $flairs[] = [$f[0], pf_text($f[1], 30), $f[2]];
            }
        }
        $staffOnly = array_key_exists('staffOnly', $b) ? ($b['staffOnly'] ? 1 : 0) : (int) ($old['staff_only'] ?? 0);
        $archived = array_key_exists('archived', $b) ? ($b['archived'] ? 1 : 0) : (int) ($old['archived'] ?? 0);
        $sort = is_int($b['sort'] ?? null) ? $b['sort'] : (int) ($old['sort'] ?? 1000);
        if ($old) $db->run('UPDATE pf_topics SET name = ?, about = ?, staff_only = ?, flairs = ?, sort = ?, archived = ? WHERE topic_id = ?', [$name, $about, $staffOnly, json_encode($flairs), $sort, $archived, $id]);
        else $db->run('INSERT INTO pf_topics (topic_id, name, about, staff_only, flairs, sort, archived, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [$id, $name, $about, $staffOnly, json_encode($flairs), $sort, $archived, $now]);
        return [200, ['topic' => fo_topic_view($db->one('SELECT * FROM pf_topics WHERE topic_id = ?', [$id]))], 'forum-topic', ['id' => $id]];
    }
    return null;
}
