<?php
/**
 * PA Studio platform, part C2 (docs/plan/personal-community-spec.md, section 9): the profile, finding people,
 * connections and blocking. All calls are signed by a device of the caller's account (platform.php).
 *
 *     POST /v1/pf/profile                  the computer: { name?, headline?, about?, skills?, links?, visibility?, listed? }
 *     GET  /v1/pf/people?q=text            find people: handle, name, headline and public skills
 *     GET  /v1/pf/people/{handle}          one person's profile, as far as the caller may see it
 *     GET  /v1/pf/connections              my connections, the requests to me, the requests I sent
 *     POST /v1/pf/connections              { handle, note? } ask to connect (or accept, when they asked first)
 *     POST /v1/pf/connections/accept       { handle }
 *     POST /v1/pf/connections/ignore       { handle } the request goes away; the sender is not told
 *     POST /v1/pf/connections/remove       { handle } end a connection, or take back my request
 *     GET  /v1/pf/blocks                   the people I blocked
 *     POST /v1/pf/blocks                   { handle } block: no connection, and neither sees the other from now on
 *     POST /v1/pf/blocks/remove            { handle }
 *
 * WHO SEES WHOM, in one place (pp_visible): an account is seen by itself, by its connections and by people it sent a
 * request to. Everybody else sees it only while it is listed and in use. Two people of whom one blocked the other
 * never see each other. "Not seen" always answers exactly like "there is no such person" (404 not_found), so nobody
 * learns that a hidden or blocking account exists. The search reads pf_search, which holds a row only for listed
 * accounts in use and only their public text: a hidden profile cannot appear there by mistake.
 *
 * A request that was ignored stays "sent" for its sender and cannot be sent again, so ignoring ends it for good and
 * the sender cannot tell an ignored request from one that was not looked at yet.
 */
declare(strict_types=1);
if (!defined('GW')) { http_response_code(404); exit; }

const PP_SKILL_RE = '/^[a-z0-9][a-z0-9 +#.\-]{0,29}$/';
const PP_VISIBILITY = ['public', 'connections'];

/** text of several lines: no control characters but the line break, trimmed, at most $max characters; null: not text */
function pp_lines($v, int $max): ?string
{
    if (!is_string($v) || !mb_check_encoding($v, 'UTF-8')) return null;
    $s = trim(preg_replace('/[^\S\n]+/u', ' ', preg_replace('/[\x00-\x09\x0B-\x1F\x7F]/u', '', str_replace("\r\n", "\n", $v)) ?? '') ?? '');
    return mb_substr(preg_replace('/\n{3,}/', "\n\n", $s) ?? '', 0, $max, 'UTF-8');
}

/** up to 20 skills in small letters, each once; null: not a list of skills */
function pp_skills($v): ?array
{
    if (!is_array($v) || count($v) > 20) return null;
    $out = [];
    foreach ($v as $s) {
        if (!is_string($s)) return null;
        $s = mb_strtolower(trim(preg_replace('/\s+/u', ' ', $s) ?? ''), 'UTF-8');
        if (!preg_match(PP_SKILL_RE, $s)) return null;
        if (!in_array($s, $out, true)) $out[] = $s;
    }
    return $out;
}

/** up to 5 web addresses: https only, a host, no sign-in part; null: not a list of such addresses */
function pp_links($v): ?array
{
    if (!is_array($v) || count($v) > 5) return null;
    $out = [];
    foreach ($v as $u) {
        if (!is_string($u) || strlen($u) > 200 || preg_match('/[\x00-\x20"<>\\\\^`{|}]/', $u)) return null;
        $p = parse_url($u);
        if (!is_array($p) || strtolower((string) ($p['scheme'] ?? '')) !== 'https' || !preg_match('/^[a-z0-9.-]+\.[a-z]{2,}$/i', (string) ($p['host'] ?? '')) || isset($p['user']) || isset($p['pass'])) return null;
        if (!in_array($u, $out, true)) $out[] = $u;
    }
    return $out;
}

function pp_profile_row(GwDb $db, string $accountId): array
{
    return $db->one('SELECT about, about_vis, skills, skills_vis, links, links_vis, listed FROM pf_profiles WHERE account_id = ?', [$accountId])
        ?? ['about' => '', 'about_vis' => 'public', 'skills' => '', 'skills_vis' => 'public', 'links' => '', 'links_vis' => 'public', 'listed' => 1];
}

function pp_list(string $stored): array
{
    return $stored === '' ? [] : explode("\n", $stored);
}

/** the person's own profile, with what each part is shown to */
function pp_own(GwDb $db, string $accountId): array
{
    $p = pp_profile_row($db, $accountId);
    return ['photo' => po_photo($db, $accountId), 'about' => $p['about'], 'skills' => pp_list($p['skills']), 'links' => pp_list($p['links']), 'listed' => (int) $p['listed'] === 1,
        'visibility' => ['about' => $p['about_vis'], 'skills' => $p['skills_vis'], 'links' => $p['links_vis']]];
}

/**
 * The search row of an account: there only while the account is listed and in use, and only its public text. Call it
 * inside the transaction that changed the account or its profile.
 */
function pp_index(GwDb $db, string $accountId): void
{
    $db->run('DELETE FROM pf_search WHERE account_id = ?', [$accountId]);
    $a = $db->one('SELECT handle, name, headline, status FROM pf_accounts WHERE account_id = ?', [$accountId]);
    if (!$a || $a['status'] !== 'active') return;
    $p = pp_profile_row($db, $accountId);
    if ((int) $p['listed'] !== 1) return;
    $text = implode("\n", [$a['handle'], $a['name'], $a['headline'], $p['skills_vis'] === 'public' ? $p['skills'] : '']);
    $db->run('INSERT INTO pf_search (account_id, words) VALUES (?, ?)', [$accountId, mb_substr(mb_strtolower($text, 'UTF-8'), 0, 1000, 'UTF-8')]);
}

/** a new account: its profile with nothing in it, listed (platform.php, inside the creating transaction) */
function pp_create(GwDb $db, string $accountId, int $now): void
{
    $db->run('INSERT INTO pf_profiles (account_id, about, about_vis, skills, skills_vis, links, links_vis, listed, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)', [$accountId, '', 'public', '', 'public', '', 'public', $now]);
    pp_index($db, $accountId);
}

/** everything this part holds for an account (platform.php: pf_forget_account) */
function pp_forget(GwDb $db, string $accountId): void
{
    $db->run('DELETE FROM pf_search WHERE account_id = ?', [$accountId]);
    $db->run('DELETE FROM pf_profiles WHERE account_id = ?', [$accountId]);
    $db->run('DELETE FROM pf_connections WHERE a = ? OR b = ?', [$accountId, $accountId]);
    $db->run('DELETE FROM pf_blocks WHERE blocker = ? OR blocked = ?', [$accountId, $accountId]);
    $db->run('DELETE FROM gw_rate WHERE bucket IN (?, ?, ?)', ['ps:' . $accountId, 'pv:' . $accountId, 'pc:' . $accountId]);
}

/** POST /v1/pf/profile: only what was sent changes */
function pp_profile_update(GwDb $db, array $account, array $body, string $deviceId, int $now): void
{
    $bad = fn (string $what) => new GwError(400, 'bad_request', $what);
    $id = $account['account_id'];
    $name = array_key_exists('name', $body) ? pf_text($body['name'], 80) : $account['name'];
    $headline = array_key_exists('headline', $body) ? pf_text($body['headline'], 160) : $account['headline'];
    if ($name === null || mb_strlen($name, 'UTF-8') < 2 || $headline === null) throw $bad('A name (2 characters or more) and a headline as text.');
    $p = pp_profile_row($db, $id);
    if (array_key_exists('about', $body)) {
        $about = pp_lines($body['about'], 2000);
        if ($about === null) throw $bad('"About" is text.');
        $p['about'] = $about;
    }
    if (array_key_exists('skills', $body)) {
        $skills = pp_skills($body['skills']);
        if ($skills === null) throw $bad('Skills: at most 20, each up to 30 characters (letters, digits, space and + # . -).');
        $p['skills'] = implode("\n", $skills);
    }
    if (array_key_exists('links', $body)) {
        $links = pp_links($body['links']);
        if ($links === null) throw $bad('Links: at most 5 addresses that start with https://.');
        $p['links'] = implode("\n", $links);
    }
    if (array_key_exists('visibility', $body)) {
        $v = $body['visibility'];
        if (!is_array($v)) throw $bad('visibility names who sees each part.');
        foreach (['about', 'skills', 'links'] as $part) {
            if (!array_key_exists($part, $v)) continue;
            if (!in_array($v[$part], PP_VISIBILITY, true)) throw $bad('A part is shown to "public" or to "connections".');
            $p[$part . '_vis'] = $v[$part];
        }
    }
    if (array_key_exists('listed', $body)) {
        if (!is_bool($body['listed'])) throw $bad('listed is true or false.');
        $p['listed'] = $body['listed'] ? 1 : 0;
    }
    $db->transaction(function () use ($db, $id, $name, $headline, $p, $deviceId, $now) {
        $db->run('UPDATE pf_accounts SET name = ?, headline = ?, updated_at = ? WHERE account_id = ?', [$name, $headline, $now, $id]);
        $db->run('DELETE FROM pf_profiles WHERE account_id = ?', [$id]);
        $db->run('INSERT INTO pf_profiles (account_id, about, about_vis, skills, skills_vis, links, links_vis, listed, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [$id, $p['about'], $p['about_vis'], $p['skills'], $p['skills_vis'], $p['links'], $p['links_vis'], (int) $p['listed'], $now]);
        pp_index($db, $id);
        pf_audit($db, $id, $deviceId, 'account.profile', '', $now);
    });
}

/* ------------------------------------------------------------------ who sees whom */

function pp_pair(string $x, string $y): array
{
    return strcmp($x, $y) < 0 ? [$x, $y] : [$y, $x];
}

function pp_connection(GwDb $db, string $x, string $y, bool $forUpdate = false): ?array
{
    [$a, $b] = pp_pair($x, $y);
    return $db->one('SELECT a, b, state, asked_by, note, created_at, updated_at FROM pf_connections WHERE a = ? AND b = ?' . ($forUpdate ? $db->forUpdate() : ''), [$a, $b]);
}

function pp_blocked(GwDb $db, string $x, string $y): bool
{
    return $db->one('SELECT blocker FROM pf_blocks WHERE (blocker = ? AND blocked = ?) OR (blocker = ? AND blocked = ?)', [$x, $y, $y, $x]) !== null;
}

/** how $me stands to the other: self, blocked, connected, incoming (they asked me), outgoing (I asked them), none */
function pp_relation(string $me, string $other, ?array $conn, bool $blocked): string
{
    if ($me === $other) return 'self';
    if ($blocked) return 'blocked';
    if (!$conn) return 'none';
    if ($conn['state'] === 'accepted') return 'connected';
    $mine = $conn['asked_by'] === $me;
    if ($conn['state'] === 'pending') return $mine ? 'outgoing' : 'incoming';
    // ignored: still "sent" for the one who asked; gone for the one who ignored. closed: the sender took it back after that
    return $mine && $conn['state'] === 'ignored' ? 'outgoing' : 'none';
}

/** THE rule: may the caller know that this account exists */
function pp_visible(array $other, bool $listed, string $relation): bool
{
    if ($relation === 'self') return true;
    if ($relation === 'blocked' || $other['status'] !== 'active') return false;
    // somebody who asked me shows me who they are; my connections do
    if ($relation === 'connected' || $relation === 'incoming') return true;
    return $listed;
}

/** the account behind a handle as the caller may see it, or the same refusal as for a handle nobody has */
function pp_find(GwDb $db, string $me, $handle): array
{
    $gone = new GwError(404, 'not_found', 'There is no such person.');
    $h = is_string($handle) ? strtolower(ltrim(trim($handle), '@')) : '';
    if (!preg_match(PF_HANDLE_RE, $h)) throw $gone;
    $other = $db->one('SELECT account_id, handle, name, headline, status FROM pf_accounts WHERE handle = ?', [$h]);
    if (!$other) throw $gone;
    $id = $other['account_id'];
    $conn = $id === $me ? null : pp_connection($db, $me, $id);
    $relation = pp_relation($me, $id, $conn, $id !== $me && pp_blocked($db, $me, $id));
    $profile = pp_profile_row($db, $id);
    if (!pp_visible($other, (int) $profile['listed'] === 1, $relation)) throw $gone;
    return ['account' => $other, 'profile' => $profile, 'relation' => $relation, 'conn' => $conn];
}

function pp_card(array $account, string $relation): array
{
    return ['handle' => $account['handle'], 'name' => $account['name'], 'headline' => $account['headline'], 'relation' => $relation];
}

/** a profile as the caller may see it: the parts "for connections" only for a connection (and the person) */
function pp_profile_view(array $found): array
{
    $out = pp_card($found['account'], $found['relation']);
    $close = $found['relation'] === 'self' || $found['relation'] === 'connected';
    $p = $found['profile'];
    $out['about'] = $close || $p['about_vis'] === 'public' ? $p['about'] : '';
    $out['skills'] = $close || $p['skills_vis'] === 'public' ? pp_list($p['skills']) : [];
    $out['links'] = $close || $p['links_vis'] === 'public' ? pp_list($p['links']) : [];
    if ($found['relation'] === 'connected') $out['since'] = pf_iso((int) $found['conn']['updated_at']);
    if ($found['relation'] === 'incoming') $out['note'] = $found['conn']['note'];
    return $out;
}

/* ------------------------------------------------------------------ the calls */

/** the people calls of an account in use; null when the request is not one of them */
function pp_route(GwDb $db, array $config, array $req, int $now, array $device, array $account): ?array
{
    $m = $req['method'];
    $path = $req['path'];
    $me = $account['account_id'];
    $brake = function (string $bucket, string $setting, int $windowMs = 60000) use ($db, $config, $me, $now): void {
        if (gw_over_limit($db, $bucket . ':' . $me, (int) $config[$setting], $now, true, $windowMs)) throw new GwError(429, 'rate_limited', 'Too many requests. Try again later.');
    };

    if ($path === '/v1/pf/people' && $m === 'GET') {
        $brake('ps', 'rate_search');
        parse_str((string) parse_url($req['uri'], PHP_URL_QUERY), $query);
        $q = is_string($query['q'] ?? null) ? pf_text($query['q'], 60) : null;
        $q = $q === null ? '' : mb_strtolower(ltrim($q, '@'), 'UTF-8');
        if (mb_strlen($q, 'UTF-8') < 2) throw new GwError(400, 'bad_request', 'Type at least 2 characters.');
        // the text is matched as typed: the marks of LIKE mean nothing here
        $like = str_replace(['!', '%', '_'], ['!!', '!%', '!_'], $q);
        $rows = $db->all(
            'SELECT a.account_id, a.handle, a.name, a.headline FROM pf_search s JOIN pf_accounts a ON a.account_id = s.account_id'
            . ' WHERE a.status = ? AND a.account_id <> ? AND s.words LIKE ? ESCAPE \'!\''
            . ' AND NOT EXISTS (SELECT 1 FROM pf_blocks k WHERE (k.blocker = ? AND k.blocked = a.account_id) OR (k.blocker = a.account_id AND k.blocked = ?))'
            . ' ORDER BY (a.handle = ?) DESC, (a.handle LIKE ? ESCAPE \'!\') DESC, a.handle LIMIT 21',
            ['active', $me, '%' . $like . '%', $me, $me, $q, $like . '%']
        );
        $more = count($rows) > 20;
        $rows = array_slice($rows, 0, 20);
        // how I stand to each of them: one read for all
        $states = [];
        if ($rows) {
            $ids = array_column($rows, 'account_id');
            $marks = implode(',', array_fill(0, count($ids), '?'));
            foreach ($db->all("SELECT a, b, state, asked_by FROM pf_connections WHERE (a = ? AND b IN ($marks)) OR (b = ? AND a IN ($marks))", array_merge([$me], $ids, [$me], $ids)) as $c) {
                $states[$c['a'] === $me ? $c['b'] : $c['a']] = $c;
            }
        }
        return [200, ['people' => array_map(fn (array $r) => pp_card($r, pp_relation($me, $r['account_id'], $states[$r['account_id']] ?? null, false)), $rows), 'more' => $more]];
    }

    if ($m === 'GET' && preg_match('#^/v1/pf/people/([^/]{1,40})$#', $path, $mm)) {
        $brake('pv', 'rate_profile');
        $found = pp_find($db, $me, rawurldecode($mm[1]));
        return [200, ['person' => pp_profile_view($found) + ['photo' => po_photo($db, $found['account']['account_id'])]]];
    }

    if ($path === '/v1/pf/connections' && $m === 'GET') {
        $out = ['connections' => [], 'incoming' => [], 'outgoing' => []];
        $rows = $db->all(
            'SELECT c.state, c.asked_by, c.note, c.created_at, c.updated_at, o.account_id, o.handle, o.name, o.headline, o.status, COALESCE(p.listed, 1) AS listed FROM pf_connections c'
            . ' JOIN pf_accounts o ON o.account_id = CASE WHEN c.a = ? THEN c.b ELSE c.a END LEFT JOIN pf_profiles p ON p.account_id = o.account_id'
            . ' WHERE (c.a = ? OR c.b = ?) ORDER BY c.updated_at DESC, o.handle LIMIT 2000',
            [$me, $me, $me]
        );
        foreach ($rows as $r) {
            $relation = pp_relation($me, $r['account_id'], $r, false);
            if (!pp_visible($r, (int) $r['listed'] === 1, $relation)) continue;
            if ($relation === 'connected') $out['connections'][] = pp_card($r, $relation) + ['since' => pf_iso((int) $r['updated_at'])];
            elseif ($relation === 'incoming') $out['incoming'][] = pp_card($r, $relation) + ['note' => $r['note'], 'at' => pf_iso((int) $r['created_at'])];
            elseif ($relation === 'outgoing') $out['outgoing'][] = pp_card($r, $relation) + ['at' => pf_iso((int) $r['created_at'])];
        }
        return [200, $out];
    }

    if ($path === '/v1/pf/blocks' && $m === 'GET') {
        $rows = $db->all('SELECT o.handle, o.name, k.at FROM pf_blocks k JOIN pf_accounts o ON o.account_id = k.blocked WHERE k.blocker = ? ORDER BY k.at DESC LIMIT 2000', [$me]);
        return [200, ['blocked' => array_map(fn (array $r) => ['handle' => $r['handle'], 'name' => $r['name'], 'at' => pf_iso((int) $r['at'])], $rows)]];
    }

    $actions = ['/v1/pf/connections' => 'ask', '/v1/pf/connections/accept' => 'accept', '/v1/pf/connections/ignore' => 'ignore', '/v1/pf/connections/remove' => 'remove', '/v1/pf/blocks' => 'block', '/v1/pf/blocks/remove' => 'unblock'];
    if ($m !== 'POST' || !isset($actions[$path])) return null;
    $action = $actions[$path];
    $body = gw_json_body($req);

    if ($action === 'unblock') {
        // somebody I blocked is not visible to me, so this one finds them by the block itself
        $h = is_string($body['handle'] ?? null) ? strtolower(ltrim(trim($body['handle']), '@')) : '';
        $row = $db->one('SELECT k.blocked FROM pf_blocks k JOIN pf_accounts o ON o.account_id = k.blocked WHERE k.blocker = ? AND o.handle = ?', [$me, $h]);
        if (!$row) throw new GwError(404, 'not_found', 'There is no such person.');
        $db->run('DELETE FROM pf_blocks WHERE blocker = ? AND blocked = ?', [$me, $row['blocked']]);
        return [200, ['unblocked' => $h]];
    }

    $found = pp_find($db, $me, $body['handle'] ?? null);
    $other = $found['account']['account_id'];
    if ($found['relation'] === 'self') throw new GwError(400, 'bad_request', 'That is you.');
    [$a, $b] = pp_pair($me, $other);
    $handle = $found['account']['handle'];

    if ($action === 'block') {
        $db->transaction(function () use ($db, $me, $other, $a, $b, $device, $handle, $now) {
            try {
                $db->run('INSERT INTO pf_blocks (blocker, blocked, at) VALUES (?, ?, ?)', [$me, $other, $now]);
            } catch (PDOException $e) {
                if (!$db->isDuplicate($e)) throw $e;
            }
            $db->run('DELETE FROM pf_connections WHERE a = ? AND b = ?', [$a, $b]);
            pf_audit($db, $me, $device['device_id'], 'people.block', '@' . $handle, $now);
        });
        return [200, ['blocked' => $handle]];
    }

    if ($action === 'ask') {
        $note = pf_text($body['note'] ?? '', 300);
        if ($note === null) throw new GwError(400, 'bad_request', 'The note is text.');
        if ($found['relation'] === 'connected' || $found['relation'] === 'outgoing') return [200, ['relation' => $found['relation']]];
        if ($found['relation'] === 'incoming') $action = 'accept';
        else {
            $conn = $found['conn'];
            // asked before and ignored, then taken back: it is "sent" again for the sender, and the other is not told again
            if ($conn && $conn['asked_by'] === $me) {
                $db->run('UPDATE pf_connections SET state = ? WHERE a = ? AND b = ? AND state = ?', ['ignored', $a, $b, 'closed']);
                return [200, ['relation' => 'outgoing']];
            }
            $brake('pc', po_is_new($config, $account, $now) ? 'connect_per_day_new' : 'connect_per_day', 86400000);
            $waiting = (int) $db->one('SELECT COUNT(*) AS n FROM pf_connections WHERE asked_by = ? AND state = ?', [$me, 'pending'])['n'];
            if ($waiting >= (int) $config['connect_pending_max']) throw new GwError(409, 'too_many_requests', 'Too many requests are waiting for an answer. Take some back first.');
            $myHandle = $account['handle'];
            $db->transaction(function () use ($db, $a, $b, $me, $other, $note, $conn, $myHandle, $now) {
                // a row is left when I once ignored THEIR request: my asking now is a new request from me
                if ($conn) $db->run('DELETE FROM pf_connections WHERE a = ? AND b = ?', [$a, $b]);
                $db->run('INSERT INTO pf_connections (a, b, state, asked_by, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [$a, $b, 'pending', $me, $note, $now, $now]);
                pf_event($db, $other, 'connection', 'request:' . $myHandle, $now);
            });
            return [201, ['relation' => 'outgoing']];
        }
    }

    if ($action === 'accept') {
        if ($found['relation'] === 'connected') return [200, ['relation' => 'connected']];
        if ($found['relation'] !== 'incoming') throw new GwError(404, 'not_found', 'There is no request from this person.');
        $myHandle = $account['handle'];
        $db->transaction(function () use ($db, $a, $b, $other, $myHandle, $now) {
            $n = $db->run('UPDATE pf_connections SET state = ?, updated_at = ? WHERE a = ? AND b = ? AND state = ?', ['accepted', $now, $a, $b, 'pending'])->rowCount();
            if ($n) pf_event($db, $other, 'connection', 'accepted:' . $myHandle, $now);
        });
        return [200, ['relation' => 'connected']];
    }

    if ($action === 'ignore') {
        if ($found['relation'] !== 'incoming') throw new GwError(404, 'not_found', 'There is no request from this person.');
        $db->run('UPDATE pf_connections SET state = ?, updated_at = ? WHERE a = ? AND b = ? AND state = ?', ['ignored', $now, $a, $b, 'pending']);
        return [200, ['relation' => 'none']];
    }

    // remove: end a connection (either side), or take back my own request
    if ($found['relation'] === 'connected') {
        $db->run('DELETE FROM pf_connections WHERE a = ? AND b = ?', [$a, $b]);
    } elseif ($found['relation'] === 'outgoing') {
        // one that was ignored is kept, closed: asking again must not reach the other person a second time
        $db->run('DELETE FROM pf_connections WHERE a = ? AND b = ? AND state = ?', [$a, $b, 'pending']);
        $db->run('UPDATE pf_connections SET state = ? WHERE a = ? AND b = ? AND state = ?', ['closed', $a, $b, 'ignored']);
    } else {
        throw new GwError(404, 'not_found', 'You are not connected with this person.');
    }
    return [200, ['relation' => 'none']];
}
