<?php
/**
 * PA Studio platform, part C6 (docs/plan/personal-community-spec.md, section 9): what people show each other in the
 * open. Unlike messages, a post is NOT sealed: it is written to be read by many, and the gateway must be able to
 * check and take down what is reported.
 *
 *  - PICTURES (pf_uploads): a profile photo or a picture of a post (a post has at most 4). The type is decided by the content (JPEG, PNG
 *    or WebP, nothing else), the size and the dimensions are limited, the bytes are kept in the database (not in the
 *    web folder) and given out only as data with the type the gateway found, never as a file the browser would run.
 *  - POSTS: text, optionally one https link (shown as text, never fetched), one of the writer's public listings as a
 *    card, one picture. For everybody or for connections. Likes and comments. No HTML is ever taken or given.
 *  - The FEED: my own posts and those of my connections; or the newest public posts.
 *  - EDITING: only the writer; the text, the link and who sees it; the pictures and the card stay. The post says when
 *    it was edited. Not while it is hidden. (A report keeps the words as they were when it was made: moderation.php.)
 *  - MENTIONS: "@handle" in a post or a comment, at most 5 in one text. The person gets one notice, only when they
 *    can see that post (the same rule as everywhere), never across a block, never for oneself; a daily number of them.
 *    The text stays text: the screens draw the handle as a UI component.
 *  - A LIKE tells the writer once: one notice per post until the writer has looked at it again.
 *  - A REPOST is a post that points at another PUBLIC post, with words of one's own or none. It carries the original
 *    as its reader may see it now, or says that it is no longer available. A repost of a repost points at the original.
 *  - NEW ACCOUNTS (younger than `new_account_ms`) post, comment and ask for connections less per day.
 *  - Reports and what the owner does with them are in moderation.php.
 * A post is seen by: its writer; everybody for a public one; connections for the other kind; never across a block,
 * never of a suspended account, never while hidden (its writer still sees it, marked).
 *
 *   signed with the device key:
 *     POST /v1/pf/uploads                  { kind: photo | post, data } base64 -> { upload }
 *     GET  /v1/pf/uploads/{id}             { mime, data }
 *     POST /v1/pf/photo                    { upload | null } my profile photo
 *     POST /v1/pf/posts                    { body, link?, listing?, image? | images? (at most 4), visibility? }
 *                                          or a repost: { repost: post id, body?, visibility? }
 *     POST /v1/pf/posts/{id}/edit          { body, link?, visibility? } mine, while it is shown
 *     GET  /v1/pf/feed[?scope=public][&before=N]
 *     GET  /v1/pf/posts?of=handle[&before=N]
 *     GET  /v1/pf/posts/{id}               the post and its comments
 *     POST /v1/pf/posts/{id}/delete | like | unlike
 *     POST /v1/pf/posts/{id}/comments      { body }
 *     POST /v1/pf/comments/{id}/delete     mine, or on my post
 */
declare(strict_types=1);
if (!defined('GW')) { http_response_code(404); exit; }

const PO_POST_RE = '/^pst_[0-9a-f]{24}$/';
const PO_COMMENT_RE = '/^cmt_[0-9a-f]{24}$/';
const PO_UPLOAD_RE = '/^upl_[0-9a-f]{24}$/';
/** a picture as bytes */
const PO_IMAGE_MAX = 400000;
const PO_IMAGE_SIDE_MAX = 4096;
const PO_PAGE = 20;
const PO_IMAGES_MAX = 4;
const PO_MENTIONS_MAX = 5;
/** an @handle in a text: not inside a word or an address */
const PO_MENTION_RE = '/(?<![A-Za-z0-9_@.])@([A-Za-z][A-Za-z0-9_]{2,29})(?![A-Za-z0-9_])/';

/** is this account still new (fewer posts, comments and requests a day) */
function po_is_new(array $config, array $account, int $now): bool
{
    return $now - (int) $account['created_at'] < (int) $config['new_account_ms'];
}

/** the profile photo of an account, or null */
function po_photo(GwDb $db, string $accountId): ?string
{
    $r = $db->one('SELECT upload_id FROM pf_photos WHERE account_id = ?', [$accountId]);
    return $r ? $r['upload_id'] : null;
}

/** an https link as people may post it: no login part, a host, not too long; null when it is not one */
function po_link($v): ?string
{
    if (!is_string($v) || strlen($v) > 300 || preg_match('/[\x00-\x20<>"\'\\\\]/', $v)) return null;
    $u = parse_url($v);
    if (!is_array($u) || ($u['scheme'] ?? '') !== 'https' || !isset($u['host']) || isset($u['user']) || isset($u['pass']) || !preg_match('/^[a-z0-9.-]+\.[a-z]{2,}$/i', $u['host'])) return null;
    return $v;
}

/** post text: several lines allowed, no control characters, trimmed; null when it is not text */
function po_body($v, int $max): ?string
{
    if (!is_string($v) || !mb_check_encoding($v, 'UTF-8')) return null;
    $s = trim(preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', str_replace("\r\n", "\n", $v)) ?? '');
    $s = preg_replace('/\n{3,}/', "\n\n", $s) ?? '';
    return mb_strlen($s, 'UTF-8') > $max ? null : $s;
}

const PO_POST_SELECT = 'SELECT p.post_id, p.account_id, p.body, p.link, p.listing_id, p.image, p.visibility, p.status, p.likes, p.comments, p.created_at, p.edited_at, p.repost_of, p.like_notified, a.handle, a.name, a.status AS a_status,'
    . ' ph.upload_id AS photo, l.name AS l_name, l.kind AS l_kind, l.status AS l_status, k.account_id AS liked'
    . ' FROM pf_posts p JOIN pf_accounts a ON a.account_id = p.account_id LEFT JOIN pf_photos ph ON ph.account_id = p.account_id'
    . ' LEFT JOIN pf_listings l ON l.listing_id = p.listing_id LEFT JOIN pf_post_likes k ON k.post_id = p.post_id AND k.account_id = ?';

/** what makes a post of somebody else visible to $me (the same words in every list; four parameters, each of them $me) */
const PO_VISIBLE = " p.status = 'shown' AND a.status = 'active'"
    . ' AND NOT EXISTS (SELECT 1 FROM pf_blocks b WHERE (b.blocker = ? AND b.blocked = p.account_id) OR (b.blocker = p.account_id AND b.blocked = ?))'
    . " AND (p.visibility = 'public' OR EXISTS (SELECT 1 FROM pf_connections c WHERE c.state = 'accepted' AND ((c.a = ? AND c.b = p.account_id) OR (c.a = p.account_id AND c.b = ?))))";

/** the handles a text mentions, each once, in small letters; null when there are more than a text may have */
function po_mentions(string $text): ?array
{
    preg_match_all(PO_MENTION_RE, $text, $m);
    $handles = array_values(array_unique(array_map('strtolower', $m[1])));
    return count($handles) > PO_MENTIONS_MAX ? null : $handles;
}

/**
 * Tells the people a text mentions (inside the caller's transaction). $post is the post the text is in or under;
 * $skip are accounts that are told another way or were told before. Nobody learns of a post they cannot see.
 */
function po_tell_mentioned(GwDb $db, array $config, string $me, bool $new, string $postId, array $handles, array $skip, int $now): void
{
    $limit = (int) ($config[$new ? 'mentions_per_day_new' : 'mentions_per_day'] ?? ($new ? 10 : 50));
    foreach ($handles as $h) {
        $a = $db->one('SELECT account_id FROM pf_accounts WHERE handle = ? AND status = ?', [$h, 'active']);
        if (!$a || $a['account_id'] === $me || in_array($a['account_id'], $skip, true)) continue;
        // never across a block between the two (under somebody else's post the rule for the post does not cover it)
        if (pp_blocked($db, $me, $a['account_id'])) continue;
        try {
            po_post_for($db, $a['account_id'], $postId);
        } catch (GwError $e) {
            continue;
        }
        if (gw_over_limit($db, 'pn:' . $me, $limit, $now, true, 86400000)) return;
        pf_event($db, $a['account_id'], 'post', 'mention:' . $postId, $now);
    }
}

/** the pictures of a post row (one column, ids with commas between) */
function po_images(string $column): array
{
    return $column === '' ? [] : explode(',', $column);
}

function po_post_view(array $r, string $me): array
{
    $mine = $r['account_id'] === $me;
    $images = po_images($r['image']);
    return [
        'id' => $r['post_id'], 'by' => ['handle' => $r['handle'], 'name' => $r['name'], 'photo' => $r['photo']], 'body' => $r['body'], 'link' => $r['link'] === '' ? null : $r['link'],
        'listing' => $r['listing_id'] !== '' && $r['l_name'] !== null && $r['l_status'] === 'listed' ? ['id' => $r['listing_id'], 'name' => $r['l_name'], 'kind' => $r['l_kind']] : null,
        'image' => $images[0] ?? null, 'images' => $images, 'edited' => (int) $r['edited_at'] > 0 ? pf_iso((int) $r['edited_at']) : null, 'visibility' => $r['visibility'], 'likes' => (int) $r['likes'], 'liked' => $r['liked'] !== null, 'comments' => (int) $r['comments'],
        'at' => pf_iso((int) $r['created_at']), 'stamp' => (int) $r['created_at'], 'mine' => $mine,
    ] + ($mine && $r['status'] !== 'shown' ? ['hidden' => true] : []);
}

/**
 * Posts as $me sees them. A repost carries its original: as $me may see it now, or the word that it is not available
 * (deleted, hidden, for connections only now, its writer blocked or suspended).
 */
function po_views(GwDb $db, array $rows, string $me): array
{
    $ids = array_values(array_unique(array_filter(array_map(fn (array $r) => $r['repost_of'], $rows), fn (string $v) => $v !== '')));
    $originals = [];
    if ($ids) {
        $in = implode(', ', array_fill(0, count($ids), '?'));
        $found = $db->all(PO_POST_SELECT . " WHERE p.post_id IN ($in) AND p.status = 'shown' AND a.status = 'active' AND (p.account_id = ? OR (" . PO_VISIBLE . '))', array_merge([$me], $ids, [$me, $me, $me, $me, $me]));
        foreach ($found as $o) $originals[$o['post_id']] = po_post_view($o, $me);
    }
    return array_map(function (array $r) use ($db, $originals, $me) {
        $v = po_post_view($r, $me);
        // my own hidden post says who hid it: the reports alone, or we after looking (moderation.php)
        if (isset($v['hidden']) && pm_decided($db, 'post', $r['post_id'])) $v['decided'] = true;
        if ($r['repost_of'] !== '') $v['repost'] = isset($originals[$r['repost_of']]) ? ['available' => true, 'post' => $originals[$r['repost_of']]] : ['available' => false];
        return $v;
    }, $rows);
}

/** the writer has looked at these posts: the next like tells them again */
function po_likes_seen(GwDb $db, string $me, array $rows): void
{
    foreach ($rows as $r) {
        if ($r['account_id'] === $me && (int) $r['like_notified'] === 1) $db->run('UPDATE pf_posts SET like_notified = 0 WHERE post_id = ?', [$r['post_id']]);
    }
}

/** one post as $me may see it, or the refusal that says nothing */
function po_post_for(GwDb $db, string $me, string $id): array
{
    $r = preg_match(PO_POST_RE, $id) ? $db->one(PO_POST_SELECT . ' WHERE p.post_id = ? AND (p.account_id = ? OR (' . PO_VISIBLE . '))', [$me, $id, $me, $me, $me, $me, $me]) : null;
    if (!$r) throw new GwError(404, 'not_found', 'There is no such post.');
    return $r;
}

function po_delete_post(GwDb $db, string $postId): void
{
    $p = $db->one('SELECT image FROM pf_posts WHERE post_id = ?', [$postId]);
    foreach ($p ? po_images($p['image']) : [] as $image) $db->run('DELETE FROM pf_uploads WHERE upload_id = ?', [$image]);
    $db->run('DELETE FROM pf_post_likes WHERE post_id = ?', [$postId]);
    $db->run('DELETE FROM pf_comments WHERE post_id = ?', [$postId]);
    $db->run('DELETE FROM pf_posts WHERE post_id = ?', [$postId]);
}

/** an account goes (platform.php: pf_forget_account) */
function po_forget_account(GwDb $db, string $accountId): void
{
    foreach ($db->all('SELECT post_id FROM pf_posts WHERE account_id = ?', [$accountId]) as $p) po_delete_post($db, $p['post_id']);
    // what the account liked and wrote under other people's posts
    foreach ($db->all('SELECT post_id FROM pf_post_likes WHERE account_id = ?', [$accountId]) as $l) $db->run('UPDATE pf_posts SET likes = likes - 1 WHERE post_id = ? AND likes > 0', [$l['post_id']]);
    $db->run('DELETE FROM pf_post_likes WHERE account_id = ?', [$accountId]);
    foreach ($db->all('SELECT post_id FROM pf_comments WHERE account_id = ? AND status = ?', [$accountId, 'shown']) as $c) $db->run('UPDATE pf_posts SET comments = comments - 1 WHERE post_id = ? AND comments > 0', [$c['post_id']]);
    $db->run('DELETE FROM pf_comments WHERE account_id = ?', [$accountId]);
    $db->run('DELETE FROM pf_photos WHERE account_id = ?', [$accountId]);
    $db->run('DELETE FROM pf_uploads WHERE account_id = ?', [$accountId]);
    $db->run('DELETE FROM gw_rate WHERE bucket IN (?, ?, ?, ?, ?)', ['po:' . $accountId, 'pk:' . $accountId, 'pu:' . $accountId, 'pd:' . $accountId, 'pn:' . $accountId]);
}

/** pictures that were sent but never used */
function po_cleanup(GwDb $db, int $now): int
{
    return $db->run('DELETE FROM pf_uploads WHERE used = 0 AND created_at < ?', [$now - 86400000])->rowCount();
}

/** the calls of this part for an account in use; null when the request is not one of them */
function po_route(GwDb $db, array $config, array $req, int $now, array $device, array $account): ?array
{
    $m = $req['method'];
    $path = $req['path'];
    $me = $account['account_id'];
    $new = po_is_new($config, $account, $now);
    $brake = function (string $bucket, string $setting, int $windowMs = 60000) use ($db, $config, $me, $now, $new) {
        $limit = (int) ($new && isset($config[$setting . '_new']) ? $config[$setting . '_new'] : $config[$setting]);
        if (gw_over_limit($db, $bucket . ':' . $me, $limit, $now, true, $windowMs)) {
            throw new GwError(429, 'rate_limited', $windowMs > 60000 ? ($new ? 'A new account does a little less each day. Try again tomorrow.' : 'That is enough for today. Try again tomorrow.') : 'Too many requests. Try again in a minute.');
        }
    };
    parse_str((string) parse_url($req['uri'], PHP_URL_QUERY), $q);
    $before = is_string($q['before'] ?? null) && preg_match('/^[0-9]{1,15}$/', $q['before']) ? (int) $q['before'] : PHP_INT_MAX;

    /* ---- pictures ---- */
    if ($path === '/v1/pf/uploads' && $m === 'POST') {
        $brake('pu', 'rate_upload');
        $body = gw_json_body($req);
        $kind = $body['kind'] ?? null;
        $raw = is_string($body['data'] ?? null) && strlen($body['data']) <= PO_IMAGE_MAX * 2 ? base64_decode($body['data'], true) : false;
        $bad = new GwError(400, 'bad_image', 'A picture is a JPEG, PNG or WebP file of at most 400 KB.');
        if (($kind !== 'photo' && $kind !== 'post') || $raw === false || strlen($raw) < 32 || strlen($raw) > PO_IMAGE_MAX) throw $bad;
        // the content decides what it is, never a name or a type the sender gives
        $info = @getimagesizefromstring($raw);
        $types = [IMAGETYPE_JPEG => 'image/jpeg', IMAGETYPE_PNG => 'image/png', IMAGETYPE_WEBP => 'image/webp'];
        if (!is_array($info) || !isset($types[$info[2]]) || $info[0] < 1 || $info[1] < 1 || $info[0] > PO_IMAGE_SIDE_MAX || $info[1] > PO_IMAGE_SIDE_MAX) throw $bad;
        if ((int) $db->one('SELECT COUNT(*) AS n FROM pf_uploads WHERE account_id = ?', [$me])['n'] >= (int) $config['uploads_max']) throw new GwError(409, 'limit_reached', 'You have as many pictures here as fit. Delete a post with a picture first.');
        $id = 'upl_' . bin2hex(random_bytes(12));
        $db->run('INSERT INTO pf_uploads (upload_id, account_id, kind, mime, bytes, body, used, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)', [$id, $me, $kind, $types[$info[2]], strlen($raw), base64_encode($raw), $now]);
        return [201, ['upload' => $id, 'mime' => $types[$info[2]], 'width' => $info[0], 'height' => $info[1]]];
    }
    if ($m === 'GET' && preg_match('#^/v1/pf/uploads/([^/]{1,40})$#', $path, $mm)) {
        $brake('pu', 'rate_image');
        $r = preg_match(PO_UPLOAD_RE, $mm[1]) ? $db->one('SELECT account_id, mime, body, used FROM pf_uploads WHERE upload_id = ?', [$mm[1]]) : null;
        if (!$r || ($r['account_id'] !== $me && ((int) $r['used'] !== 1 || pp_blocked($db, $me, $r['account_id'])))) throw new GwError(404, 'not_found', 'There is no such picture.');
        return [200, ['mime' => $r['mime'], 'data' => $r['body']]];
    }
    if ($path === '/v1/pf/photo' && $m === 'POST') {
        $up = gw_json_body($req)['upload'] ?? null;
        $db->transaction(function () use ($db, $me, $up) {
            if ($up !== null && !(is_string($up) && preg_match(PO_UPLOAD_RE, $up) && $db->one('SELECT upload_id FROM pf_uploads WHERE upload_id = ? AND account_id = ? AND kind = ? AND used = 0', [$up, $me, 'photo']))) {
                throw new GwError(400, 'bad_request', 'Send the picture first.');
            }
            $old = po_photo($db, $me);
            if ($old !== null) $db->run('DELETE FROM pf_uploads WHERE upload_id = ?', [$old]);
            $db->run('DELETE FROM pf_photos WHERE account_id = ?', [$me]);
            if ($up === null) return;
            $db->run('INSERT INTO pf_photos (account_id, upload_id) VALUES (?, ?)', [$me, $up]);
            $db->run('UPDATE pf_uploads SET used = 1 WHERE upload_id = ?', [$up]);
        });
        return [200, ['photo' => $up]];
    }

    /* ---- the feed and one person's posts ---- */
    if ($path === '/v1/pf/feed' && $m === 'GET') {
        $brake('pk', 'rate_feed');
        if (($q['scope'] ?? '') === 'public') {
            $rows = $db->all(PO_POST_SELECT . " WHERE p.created_at < ? AND p.visibility = 'public' AND (p.account_id = ? OR (" . PO_VISIBLE . ')) ORDER BY p.created_at DESC, p.post_id LIMIT ' . (PO_PAGE + 1), [$me, $before, $me, $me, $me, $me, $me]);
        } else {
            // my own, and my connections' (what they wrote for everybody and for connections)
            $rows = $db->all(
                PO_POST_SELECT . " WHERE p.created_at < ? AND (p.account_id = ? OR (p.status = 'shown' AND a.status = 'active'"
                . " AND EXISTS (SELECT 1 FROM pf_connections c WHERE c.state = 'accepted' AND ((c.a = ? AND c.b = p.account_id) OR (c.a = p.account_id AND c.b = ?)))"
                . ' AND NOT EXISTS (SELECT 1 FROM pf_blocks b WHERE (b.blocker = ? AND b.blocked = p.account_id) OR (b.blocker = p.account_id AND b.blocked = ?))))'
                . ' ORDER BY p.created_at DESC, p.post_id LIMIT ' . (PO_PAGE + 1),
                [$me, $before, $me, $me, $me, $me, $me]
            );
        }
        $more = count($rows) > PO_PAGE;
        $rows = array_slice($rows, 0, PO_PAGE);
        po_likes_seen($db, $me, $rows);
        return [200, ['posts' => po_views($db, $rows, $me), 'more' => $more]];
    }
    if ($path === '/v1/pf/posts' && $m === 'GET') {
        $brake('pk', 'rate_feed');
        $found = pp_find($db, $me, $q['of'] ?? null);
        $rows = $db->all(PO_POST_SELECT . ' WHERE p.account_id = ? AND p.created_at < ? AND (p.account_id = ? OR (' . PO_VISIBLE . ')) ORDER BY p.created_at DESC, p.post_id LIMIT ' . (PO_PAGE + 1), [$me, $found['account']['account_id'], $before, $me, $me, $me, $me, $me]);
        $more = count($rows) > PO_PAGE;
        $rows = array_slice($rows, 0, PO_PAGE);
        po_likes_seen($db, $me, $rows);
        return [200, ['posts' => po_views($db, $rows, $me), 'more' => $more]];
    }

    /* ---- writing ---- */
    if ($path === '/v1/pf/posts' && $m === 'POST') {
        $b = gw_json_body($req);
        $repost = $b['repost'] ?? '';
        if ($repost !== '' && !(is_string($repost) && preg_match(PO_POST_RE, $repost))) throw new GwError(404, 'not_found', 'There is no such post.');
        // a repost may come without words of one's own
        $text = po_body($b['body'] ?? ($repost !== '' ? '' : null), 2000);
        if ($text === null || ($text === '' && $repost === '')) throw new GwError(400, 'bad_request', 'A post needs text, at most 2000 characters.');
        $mentions = po_mentions($text);
        if ($mentions === null) throw new GwError(400, 'bad_request', 'A post mentions at most ' . PO_MENTIONS_MAX . ' people.');
        if ($repost !== '' && (($b['link'] ?? '') !== '' || ($b['listing'] ?? '') !== '' || ($b['image'] ?? '') !== '' || ($b['images'] ?? []) !== [])) throw new GwError(400, 'bad_request', 'A repost carries your own words and nothing else.');
        $link = '';
        if (($b['link'] ?? null) !== null && $b['link'] !== '') {
            $link = po_link($b['link']);
            if ($link === null) throw new GwError(400, 'bad_link', 'A link starts with https:// and is at most 300 characters.');
        }
        $visibility = $b['visibility'] ?? 'public';
        if ($visibility !== 'public' && $visibility !== 'connections') throw new GwError(400, 'bad_request', 'visibility is public or connections.');
        $listing = $b['listing'] ?? '';
        // one picture the old way ("image"), or up to four ("images")
        $images = $b['images'] ?? (($b['image'] ?? '') === '' ? [] : [$b['image']]);
        if (!is_array($images) || array_values($images) !== $images || count($images) > PO_IMAGES_MAX) throw new GwError(400, 'bad_request', 'A post has at most ' . PO_IMAGES_MAX . ' pictures.');
        foreach ($images as $image) if (!is_string($image) || !preg_match(PO_UPLOAD_RE, $image)) throw new GwError(400, 'bad_request', 'Send the picture first.');
        if (count(array_unique($images)) !== count($images)) throw new GwError(400, 'bad_request', 'A picture is in a post once.');
        $brake('po', 'posts_per_day', 86400000);
        $id = 'pst_' . bin2hex(random_bytes(12));
        $db->transaction(function () use ($db, $config, $me, $new, $id, $text, $link, $visibility, $listing, $images, $repost, $mentions, $now) {
            $original = '';
            if ($repost !== '') {
                $o = po_post_for($db, $me, $repost);
                // a repost of a repost points at the original
                if ($o['repost_of'] !== '') $o = po_post_for($db, $me, $o['repost_of']);
                if ($o['status'] !== 'shown') throw new GwError(404, 'not_found', 'There is no such post.');
                if ($o['visibility'] !== 'public') throw new GwError(400, 'bad_request', 'Only a post for everybody can be reposted.');
                $original = $o['post_id'];
            }
            if ($listing !== '' && !(is_string($listing) && $db->one('SELECT listing_id FROM pf_listings WHERE listing_id = ? AND account_id = ? AND status = ?', [$listing, $me, 'listed']))) throw new GwError(400, 'bad_request', 'The card is one of your own public templates.');
            foreach ($images as $image) {
                if (!$db->one('SELECT upload_id FROM pf_uploads WHERE upload_id = ? AND account_id = ? AND kind = ? AND used = 0', [$image, $me, 'post'])) throw new GwError(400, 'bad_request', 'Send the picture first.');
                $db->run('UPDATE pf_uploads SET used = 1 WHERE upload_id = ?', [$image]);
            }
            $db->run('INSERT INTO pf_posts (post_id, account_id, body, link, listing_id, image, visibility, status, likes, comments, created_at, edited_at, repost_of, like_notified) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 0, ?, 0)', [$id, $me, $text, $link, $listing, implode(',', $images), $visibility, 'shown', $now, $original]);
            po_tell_mentioned($db, $config, $me, $new, $id, $mentions, [], $now);
        });
        return [201, ['post' => po_views($db, [po_post_for($db, $me, $id)], $me)[0]]];
    }

    if ($m === 'POST' && preg_match('#^/v1/pf/comments/([^/]{1,40})/delete$#', $path, $mm)) {
        $out = $db->transaction(function () use ($db, $me, $mm) {
            $c = preg_match(PO_COMMENT_RE, $mm[1]) ? $db->one('SELECT c.comment_id, c.post_id, c.account_id, c.status, p.account_id AS post_owner FROM pf_comments c JOIN pf_posts p ON p.post_id = c.post_id WHERE c.comment_id = ?', [$mm[1]]) : null;
            if (!$c || ($c['account_id'] !== $me && $c['post_owner'] !== $me)) throw new GwError(404, 'not_found', 'There is no such comment of yours.');
            $db->run('DELETE FROM pf_comments WHERE comment_id = ?', [$c['comment_id']]);
            if ($c['status'] === 'shown') $db->run('UPDATE pf_posts SET comments = comments - 1 WHERE post_id = ? AND comments > 0', [$c['post_id']]);
            return $c['comment_id'];
        });
        return [200, ['deleted' => $out]];
    }

    if (!preg_match('#^/v1/pf/posts/([^/]{1,40})(/[a-z]+)?$#', $path, $mm)) return null;
    $rest = $mm[2] ?? '';

    if ($rest === '' && $m === 'GET') {
        $brake('pk', 'rate_feed');
        $p = po_post_for($db, $me, $mm[1]);
        po_likes_seen($db, $me, [$p]);
        $rows = $db->all(
            'SELECT c.comment_id, c.account_id, c.body, c.created_at, a.handle, a.name, ph.upload_id AS photo FROM pf_comments c JOIN pf_accounts a ON a.account_id = c.account_id LEFT JOIN pf_photos ph ON ph.account_id = c.account_id'
            . " WHERE c.post_id = ? AND c.status = 'shown' AND a.status = 'active'"
            . ' AND NOT EXISTS (SELECT 1 FROM pf_blocks b WHERE (b.blocker = ? AND b.blocked = c.account_id) OR (b.blocker = c.account_id AND b.blocked = ?)) ORDER BY c.created_at, c.comment_id LIMIT 200',
            [$p['post_id'], $me, $me]
        );
        return [200, ['post' => po_views($db, [$p], $me)[0], 'comments' => array_map(fn (array $c) => [
            'id' => $c['comment_id'], 'by' => ['handle' => $c['handle'], 'name' => $c['name'], 'photo' => $c['photo']], 'body' => $c['body'], 'at' => pf_iso((int) $c['created_at']),
            'mine' => $c['account_id'] === $me, 'canDelete' => $c['account_id'] === $me || $p['account_id'] === $me,
        ], $rows)]];
    }
    if ($m !== 'POST') return null;

    if ($rest === '/delete') {
        $own = preg_match(PO_POST_RE, $mm[1]) ? $db->one('SELECT post_id FROM pf_posts WHERE post_id = ? AND account_id = ?', [$mm[1], $me]) : null;
        if (!$own) throw new GwError(404, 'not_found', 'There is no such post of yours.');
        $db->transaction(fn () => po_delete_post($db, $own['post_id']));
        return [200, ['deleted' => $own['post_id']]];
    }
    if ($rest === '/edit') {
        $brake('pk', 'rate_feed');
        $b = gw_json_body($req);
        $own = preg_match(PO_POST_RE, $mm[1]) ? $db->one('SELECT post_id FROM pf_posts WHERE post_id = ? AND account_id = ?', [$mm[1], $me]) : null;
        if (!$own) throw new GwError(404, 'not_found', 'There is no such post of yours.');
        $db->transaction(function () use ($db, $config, $me, $new, $own, $b, $now) {
            $p = $db->one('SELECT body, link, visibility, status, repost_of FROM pf_posts WHERE post_id = ?' . $db->forUpdate(), [$own['post_id']]);
            if (!$p) throw new GwError(404, 'not_found', 'There is no such post of yours.');
            // what was hidden after reports stays as it was reported, until we have looked
            if ($p['status'] !== 'shown') throw new GwError(403, 'forbidden', 'This post is hidden. It cannot be changed now.');
            $text = po_body($b['body'] ?? null, 2000);
            if ($text === null || ($text === '' && $p['repost_of'] === '')) throw new GwError(400, 'bad_request', 'A post needs text, at most 2000 characters.');
            $mentions = po_mentions($text);
            if ($mentions === null) throw new GwError(400, 'bad_request', 'A post mentions at most ' . PO_MENTIONS_MAX . ' people.');
            $link = $p['link'];
            if (array_key_exists('link', $b)) {
                $link = $b['link'] === null || $b['link'] === '' ? '' : po_link($b['link']);
                if ($link === null) throw new GwError(400, 'bad_link', 'A link starts with https:// and is at most 300 characters.');
                if ($link !== '' && $p['repost_of'] !== '') throw new GwError(400, 'bad_request', 'A repost carries your own words and nothing else.');
            }
            $visibility = $b['visibility'] ?? $p['visibility'];
            if ($visibility !== 'public' && $visibility !== 'connections') throw new GwError(400, 'bad_request', 'visibility is public or connections.');
            if ($text === $p['body'] && $link === $p['link'] && $visibility === $p['visibility']) return;
            $db->run('UPDATE pf_posts SET body = ?, link = ?, visibility = ?, edited_at = ? WHERE post_id = ?', [$text, $link, $visibility, $now, $own['post_id']]);
            // only the people the text names now and did not name before are told
            $before = po_mentions($p['body']) ?? [];
            po_tell_mentioned($db, $config, $me, $new, $own['post_id'], array_values(array_diff($mentions, $before)), [], $now);
        });
        return [200, ['post' => po_views($db, [po_post_for($db, $me, $own['post_id'])], $me)[0]]];
    }
    if ($rest === '/like' || $rest === '/unlike') {
        $brake('pk', 'rate_feed');
        $likes = $db->transaction(function () use ($db, $me, $mm, $rest, $now) {
            $p = po_post_for($db, $me, $mm[1]);
            $has = $db->one('SELECT post_id FROM pf_post_likes WHERE post_id = ? AND account_id = ?', [$p['post_id'], $me]) !== null;
            if ($rest === '/like' && !$has) {
                $db->run('INSERT INTO pf_post_likes (post_id, account_id, at) VALUES (?, ?, ?)', [$p['post_id'], $me, $now]);
                $db->run('UPDATE pf_posts SET likes = likes + 1 WHERE post_id = ?', [$p['post_id']]);
                // the writer is told once, and again only after they have looked at the post
                if ($p['account_id'] !== $me && $db->run('UPDATE pf_posts SET like_notified = 1 WHERE post_id = ? AND like_notified = 0', [$p['post_id']])->rowCount() === 1) pf_event($db, $p['account_id'], 'post', 'like:' . $p['post_id'], $now);
            } elseif ($rest === '/unlike' && $has) {
                $db->run('DELETE FROM pf_post_likes WHERE post_id = ? AND account_id = ?', [$p['post_id'], $me]);
                $db->run('UPDATE pf_posts SET likes = likes - 1 WHERE post_id = ? AND likes > 0', [$p['post_id']]);
            }
            return (int) $db->one('SELECT likes FROM pf_posts WHERE post_id = ?', [$p['post_id']])['likes'];
        });
        return [200, ['likes' => $likes, 'liked' => $rest === '/like']];
    }
    if ($rest === '/comments') {
        $text = po_body(gw_json_body($req)['body'] ?? null, 500);
        if ($text === null || $text === '') throw new GwError(400, 'bad_request', 'A comment needs text, at most 500 characters.');
        $mentions = po_mentions($text);
        if ($mentions === null) throw new GwError(400, 'bad_request', 'A comment mentions at most ' . PO_MENTIONS_MAX . ' people.');
        // its own count for the day ('pk' counts requests by the minute)
        $brake('pd', 'comments_per_day', 86400000);
        $id = 'cmt_' . bin2hex(random_bytes(12));
        $db->transaction(function () use ($db, $config, $me, $new, $mm, $id, $text, $mentions, $now) {
            $p = po_post_for($db, $me, $mm[1]);
            $db->run('INSERT INTO pf_comments (comment_id, post_id, account_id, body, status, created_at) VALUES (?, ?, ?, ?, ?, ?)', [$id, $p['post_id'], $me, $text, 'shown', $now]);
            $db->run('UPDATE pf_posts SET comments = comments + 1 WHERE post_id = ?', [$p['post_id']]);
            if ($p['account_id'] !== $me) pf_event($db, $p['account_id'], 'post', $p['post_id'], $now);
            // the post's writer has the notice of the comment already
            po_tell_mentioned($db, $config, $me, $new, $p['post_id'], $mentions, [$p['account_id']], $now);
        });
        return [201, ['comment' => $id]];
    }
    return null;
}
