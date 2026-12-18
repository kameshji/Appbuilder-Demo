<?php
/**
 * The gateway's own small database: MariaDB or MySQL on the host, SQLite in tests. The same statements run on all
 * three, so nothing here uses a feature only one of them has. The tables are made on first use (a host reached only
 * by FTP has no other moment for it).
 */
declare(strict_types=1);
if (!defined('GW')) { http_response_code(404); exit; }

final class GwDb
{
    public PDO $pdo;
    private bool $mysql;
    private bool $installed = false;

    public function __construct(array $config)
    {
        $this->pdo = new PDO($config['db_dsn'], $config['db_user'], $config['db_password'], [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ]);
        $this->mysql = $this->pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql';
        if (!$this->mysql) {
            $this->pdo->exec('PRAGMA busy_timeout = 5000');
            $this->pdo->exec('PRAGMA secure_delete = ON'); // deleted rows are overwritten in the file (tests look for leftovers)
        }
    }

    /** the tables. Ids and nonces are compared exactly (binary collation): "aB" and "ab" are two nonces. */
    public static function schema(bool $mysql): array
    {
        $end = $mysql ? ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin' : '';
        return [
            'CREATE TABLE IF NOT EXISTS gw_licences (licence_id VARCHAR(40) NOT NULL PRIMARY KEY, plan VARCHAR(40) NOT NULL, status VARCHAR(20) NOT NULL, install_id VARCHAR(48) NOT NULL, issued_at BIGINT NOT NULL, valid_until BIGINT NOT NULL, created_at BIGINT NOT NULL, last_seen BIGINT NOT NULL)' . $end,
            'CREATE TABLE IF NOT EXISTS gw_devices (device_id VARCHAR(40) NOT NULL PRIMARY KEY, licence_id VARCHAR(40) NOT NULL, kind VARCHAR(10) NOT NULL, name VARCHAR(80) NOT NULL, public_key VARCHAR(43) NOT NULL, created_at BIGINT NOT NULL, last_seen BIGINT NOT NULL)' . $end,
            'CREATE INDEX gw_devices_licence ON gw_devices (licence_id)',
            'CREATE TABLE IF NOT EXISTS gw_nonces (device_id VARCHAR(40) NOT NULL, nonce VARCHAR(64) NOT NULL, seen_at BIGINT NOT NULL, PRIMARY KEY (device_id, nonce))' . $end,
            'CREATE INDEX gw_nonces_seen ON gw_nonces (seen_at)',
            'CREATE TABLE IF NOT EXISTS gw_rate (bucket VARCHAR(90) NOT NULL PRIMARY KEY, window_start BIGINT NOT NULL, hits INT NOT NULL)' . $end,
            'CREATE TABLE IF NOT EXISTS gw_log (id VARCHAR(24) NOT NULL PRIMARY KEY, at BIGINT NOT NULL, licence_id VARCHAR(40) NULL, device_id VARCHAR(40) NULL, method VARCHAR(8) NOT NULL, path VARCHAR(120) NOT NULL, status INT NOT NULL, bytes_in INT NOT NULL, bytes_out INT NOT NULL, code VARCHAR(40) NOT NULL)' . $end,
            'CREATE INDEX gw_log_at ON gw_log (at)',
            'CREATE INDEX gw_log_licence ON gw_log (licence_id)',
            // the mailbox (mail.php): sealed text the gateway cannot read, and how far each sender and receiver have got
            'CREATE TABLE IF NOT EXISTS gw_mail (to_device VARCHAR(40) NOT NULL, from_device VARCHAR(40) NOT NULL, seq BIGINT NOT NULL, licence_id VARCHAR(40) NOT NULL, body ' . ($mysql ? 'MEDIUMTEXT' : 'TEXT') . ' NOT NULL, bytes INT NOT NULL, created_at BIGINT NOT NULL, PRIMARY KEY (to_device, from_device, seq))' . $end,
            'CREATE INDEX gw_mail_licence ON gw_mail (licence_id)',
            'CREATE INDEX gw_mail_from ON gw_mail (from_device)',
            'CREATE INDEX gw_mail_created ON gw_mail (created_at)',
            'CREATE TABLE IF NOT EXISTS gw_mail_pairs (to_device VARCHAR(40) NOT NULL, from_device VARCHAR(40) NOT NULL, licence_id VARCHAR(40) NOT NULL, last_seq BIGINT NOT NULL, acked_seq BIGINT NOT NULL, dropped_seq BIGINT NOT NULL, PRIMARY KEY (to_device, from_device))' . $end,
            'CREATE INDEX gw_mail_pairs_from ON gw_mail_pairs (from_device)',
            // the platform (platform.php): one account per licence, what each device has taken, the events, who changed what
            'CREATE TABLE IF NOT EXISTS pf_accounts (account_id VARCHAR(40) NOT NULL PRIMARY KEY, licence_id VARCHAR(40) NULL UNIQUE, handle VARCHAR(30) NOT NULL UNIQUE, name VARCHAR(80) NOT NULL, headline VARCHAR(160) NOT NULL, status VARCHAR(12) NOT NULL, last_event BIGINT NOT NULL, created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL)' . $end,
            'CREATE TABLE IF NOT EXISTS pf_seen (device_id VARCHAR(40) NOT NULL, account_id VARCHAR(40) NOT NULL, seen BIGINT NOT NULL, PRIMARY KEY (device_id, account_id))' . $end,
            'CREATE TABLE IF NOT EXISTS pf_events (account_id VARCHAR(40) NOT NULL, seq BIGINT NOT NULL, kind VARCHAR(24) NOT NULL, ref VARCHAR(80) NOT NULL, at BIGINT NOT NULL, PRIMARY KEY (account_id, seq))' . $end,
            'CREATE INDEX pf_events_at ON pf_events (at)',
            'CREATE TABLE IF NOT EXISTS pf_audit (id VARCHAR(24) NOT NULL PRIMARY KEY, at BIGINT NOT NULL, account_id VARCHAR(40) NULL, device_id VARCHAR(40) NULL, action VARCHAR(40) NOT NULL, detail VARCHAR(200) NOT NULL)' . $end,
            'CREATE INDEX pf_audit_account ON pf_audit (account_id)',
            // people (people.php): the profile's parts, the search text of listed accounts, connections (a < b), blocks
            'CREATE TABLE IF NOT EXISTS pf_profiles (account_id VARCHAR(40) NOT NULL PRIMARY KEY, about TEXT NOT NULL, about_vis VARCHAR(12) NOT NULL, skills VARCHAR(700) NOT NULL, skills_vis VARCHAR(12) NOT NULL, links VARCHAR(1100) NOT NULL, links_vis VARCHAR(12) NOT NULL, listed INT NOT NULL, updated_at BIGINT NOT NULL)' . $end,
            'CREATE TABLE IF NOT EXISTS pf_search (account_id VARCHAR(40) NOT NULL PRIMARY KEY, words VARCHAR(1000) NOT NULL)' . $end,
            'CREATE TABLE IF NOT EXISTS pf_connections (a VARCHAR(40) NOT NULL, b VARCHAR(40) NOT NULL, state VARCHAR(10) NOT NULL, asked_by VARCHAR(40) NOT NULL, note VARCHAR(300) NOT NULL, created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL, PRIMARY KEY (a, b))' . $end,
            'CREATE INDEX pf_connections_b ON pf_connections (b)',
            'CREATE INDEX pf_connections_asked ON pf_connections (asked_by, state)',
            'CREATE TABLE IF NOT EXISTS pf_blocks (blocker VARCHAR(40) NOT NULL, blocked VARCHAR(40) NOT NULL, at BIGINT NOT NULL, PRIMARY KEY (blocker, blocked))' . $end,
            'CREATE INDEX pf_blocks_blocked ON pf_blocks (blocked)',
            // conversations (conversation.php): a device's encryption key, the conversation (pair: the two accounts of a direct message), its members, the conversation key sealed per device, the sealed messages
            // (rev: the conversation counts its edits and deletions, and a changed message carries the number it got; muted: no notice for new messages there)
            'CREATE TABLE IF NOT EXISTS pf_device_keys (device_id VARCHAR(40) NOT NULL PRIMARY KEY, account_id VARCHAR(40) NOT NULL, box_key VARCHAR(100) NOT NULL, signature VARCHAR(100) NOT NULL, at BIGINT NOT NULL)' . $end,
            'CREATE INDEX pf_device_keys_account ON pf_device_keys (account_id)',
            'CREATE TABLE IF NOT EXISTS pf_conversations (conv_id VARCHAR(40) NOT NULL PRIMARY KEY, kind VARCHAR(10) NOT NULL, pair VARCHAR(90) NULL UNIQUE, circle_id VARCHAR(40) NULL, epoch INT NOT NULL, rekey INT NOT NULL, last_seq BIGINT NOT NULL, last_at BIGINT NOT NULL, created_at BIGINT NOT NULL, rev BIGINT NOT NULL DEFAULT 0)' . $end,
            'CREATE TABLE IF NOT EXISTS pf_conv_members (conv_id VARCHAR(40) NOT NULL, account_id VARCHAR(40) NOT NULL, read_seq BIGINT NOT NULL, notified INT NOT NULL, joined_at BIGINT NOT NULL, muted INT NOT NULL DEFAULT 0, PRIMARY KEY (conv_id, account_id))' . $end,
            'CREATE INDEX pf_conv_members_account ON pf_conv_members (account_id)',
            'CREATE TABLE IF NOT EXISTS pf_conv_keys (conv_id VARCHAR(40) NOT NULL, epoch INT NOT NULL, device_id VARCHAR(40) NOT NULL, sealed VARCHAR(400) NOT NULL, by_device VARCHAR(40) NOT NULL, at BIGINT NOT NULL, PRIMARY KEY (conv_id, epoch, device_id))' . $end,
            'CREATE INDEX pf_conv_keys_device ON pf_conv_keys (device_id)',
            'CREATE TABLE IF NOT EXISTS pf_messages (conv_id VARCHAR(40) NOT NULL, seq BIGINT NOT NULL, sender VARCHAR(40) NOT NULL, client_id VARCHAR(40) NOT NULL, epoch INT NOT NULL, body TEXT NOT NULL, at BIGINT NOT NULL, deleted INT NOT NULL, kind VARCHAR(10) NOT NULL, ref VARCHAR(40) NOT NULL, edited_at BIGINT NOT NULL DEFAULT 0, rev BIGINT NOT NULL DEFAULT 0, PRIMARY KEY (conv_id, seq))' . $end,
            'CREATE INDEX pf_messages_client ON pf_messages (conv_id, sender, client_id)',
            'CREATE INDEX pf_messages_sender ON pf_messages (sender)',
            // Circles (circle.php): the group, who is in it and as what, and its channels (each a conversation)
            'CREATE TABLE IF NOT EXISTS pf_circles (circle_id VARCHAR(40) NOT NULL PRIMARY KEY, name VARCHAR(80) NOT NULL, about VARCHAR(400) NOT NULL, visibility VARCHAR(10) NOT NULL, invite VARCHAR(10) NOT NULL, owner VARCHAR(40) NOT NULL, words VARCHAR(500) NOT NULL, approval INT NOT NULL DEFAULT 0, archived INT NOT NULL DEFAULT 0, created_at BIGINT NOT NULL)' . $end,
            'CREATE INDEX pf_circles_owner ON pf_circles (owner)',
            'CREATE TABLE IF NOT EXISTS pf_circle_members (circle_id VARCHAR(40) NOT NULL, account_id VARCHAR(40) NOT NULL, role VARCHAR(10) NOT NULL, state VARCHAR(10) NOT NULL, by_account VARCHAR(40) NOT NULL, at BIGINT NOT NULL, PRIMARY KEY (circle_id, account_id))' . $end,
            'CREATE INDEX pf_circle_members_account ON pf_circle_members (account_id)',
            'CREATE TABLE IF NOT EXISTS pf_channels (conv_id VARCHAR(40) NOT NULL PRIMARY KEY, circle_id VARCHAR(40) NOT NULL, name VARCHAR(40) NOT NULL, post VARCHAR(10) NOT NULL, type VARCHAR(10) NOT NULL, archived INT NOT NULL, created_at BIGINT NOT NULL)' . $end,
            'CREATE INDEX pf_channels_circle ON pf_channels (circle_id)',
            // invitation codes of a Circle (circle.php): only the hash of a code is kept
            'CREATE TABLE IF NOT EXISTS pf_circle_codes (code_id VARCHAR(40) NOT NULL PRIMARY KEY, circle_id VARCHAR(40) NOT NULL, hash VARCHAR(64) NOT NULL UNIQUE, by_account VARCHAR(40) NOT NULL, expires_at BIGINT NOT NULL, uses INT NOT NULL, used INT NOT NULL, ended INT NOT NULL, created_at BIGINT NOT NULL)' . $end,
            'CREATE INDEX pf_circle_codes_circle ON pf_circle_codes (circle_id)',
            // working together (share.php): how a task stands, sealed packages of conversations, public listings, reports
            'CREATE TABLE IF NOT EXISTS pf_tasks (conv_id VARCHAR(40) NOT NULL, seq BIGINT NOT NULL, sender VARCHAR(40) NOT NULL, assignee VARCHAR(40) NOT NULL, status VARCHAR(12) NOT NULL, updated_at BIGINT NOT NULL, PRIMARY KEY (conv_id, seq))' . $end,
            'CREATE INDEX pf_tasks_assignee ON pf_tasks (assignee)',
            'CREATE INDEX pf_tasks_sender ON pf_tasks (sender)',
            'CREATE TABLE IF NOT EXISTS pf_packages (package_id VARCHAR(40) NOT NULL PRIMARY KEY, conv_id VARCHAR(40) NOT NULL, account_id VARCHAR(40) NOT NULL, seq BIGINT NOT NULL, used INT NOT NULL, bytes INT NOT NULL, body ' . ($mysql ? 'MEDIUMTEXT' : 'TEXT') . ' NOT NULL, created_at BIGINT NOT NULL)' . $end,
            'CREATE INDEX pf_packages_conv ON pf_packages (conv_id, seq)',
            'CREATE INDEX pf_packages_account ON pf_packages (account_id)',
            'CREATE TABLE IF NOT EXISTS pf_listings (listing_id VARCHAR(40) NOT NULL PRIMARY KEY, account_id VARCHAR(40) NOT NULL, kind VARCHAR(20) NOT NULL, name VARCHAR(120) NOT NULL, summary VARCHAR(400) NOT NULL, words VARCHAR(500) NOT NULL, bytes INT NOT NULL, body ' . ($mysql ? 'MEDIUMTEXT' : 'TEXT') . ' NOT NULL, status VARCHAR(10) NOT NULL, installs INT NOT NULL, created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL)' . $end,
            'CREATE INDEX pf_listings_account ON pf_listings (account_id)',
            'CREATE TABLE IF NOT EXISTS pf_reports (id VARCHAR(24) NOT NULL PRIMARY KEY, at BIGINT NOT NULL, reporter VARCHAR(40) NOT NULL, kind VARCHAR(12) NOT NULL, ref VARCHAR(80) NOT NULL, target VARCHAR(40) NOT NULL, reason VARCHAR(400) NOT NULL, evidence TEXT NOT NULL, state VARCHAR(10) NOT NULL, resolution VARCHAR(250) NOT NULL, resolved_at BIGINT NOT NULL, appeal INT NOT NULL DEFAULT 0)' . $end,
            'CREATE INDEX pf_reports_state ON pf_reports (state, at)',
            'CREATE INDEX pf_reports_target ON pf_reports (target)',
            // what people show in the open (posts.php): pictures, the profile photo, posts, likes, comments
            'CREATE TABLE IF NOT EXISTS pf_uploads (upload_id VARCHAR(40) NOT NULL PRIMARY KEY, account_id VARCHAR(40) NOT NULL, kind VARCHAR(10) NOT NULL, mime VARCHAR(20) NOT NULL, bytes INT NOT NULL, body ' . ($mysql ? 'MEDIUMTEXT' : 'TEXT') . ' NOT NULL, used INT NOT NULL, created_at BIGINT NOT NULL)' . $end,
            'CREATE INDEX pf_uploads_account ON pf_uploads (account_id)',
            'CREATE TABLE IF NOT EXISTS pf_photos (account_id VARCHAR(40) NOT NULL PRIMARY KEY, upload_id VARCHAR(40) NOT NULL)' . $end,
            'CREATE TABLE IF NOT EXISTS pf_posts (post_id VARCHAR(40) NOT NULL PRIMARY KEY, account_id VARCHAR(40) NOT NULL, body TEXT NOT NULL, link VARCHAR(300) NOT NULL, listing_id VARCHAR(40) NOT NULL, image VARCHAR(200) NOT NULL, visibility VARCHAR(12) NOT NULL, status VARCHAR(10) NOT NULL, likes INT NOT NULL, comments INT NOT NULL, created_at BIGINT NOT NULL, edited_at BIGINT NOT NULL DEFAULT 0, repost_of VARCHAR(40) NOT NULL DEFAULT \'\', like_notified INT NOT NULL DEFAULT 0)' . $end,
            'CREATE INDEX pf_posts_account ON pf_posts (account_id, created_at)',
            'CREATE INDEX pf_posts_created ON pf_posts (created_at)',
            'CREATE TABLE IF NOT EXISTS pf_post_likes (post_id VARCHAR(40) NOT NULL, account_id VARCHAR(40) NOT NULL, at BIGINT NOT NULL, PRIMARY KEY (post_id, account_id))' . $end,
            'CREATE INDEX pf_post_likes_account ON pf_post_likes (account_id)',
            'CREATE TABLE IF NOT EXISTS pf_comments (comment_id VARCHAR(40) NOT NULL PRIMARY KEY, post_id VARCHAR(40) NOT NULL, account_id VARCHAR(40) NOT NULL, body VARCHAR(600) NOT NULL, status VARCHAR(10) NOT NULL, created_at BIGINT NOT NULL)' . $end,
            'CREATE INDEX pf_comments_post ON pf_comments (post_id, created_at)',
            'CREATE INDEX pf_comments_account ON pf_comments (account_id)',
            'CREATE INDEX pf_reports_ref ON pf_reports (kind, ref)',
            // the community in topics (forum.php, revision 3): topics, members (named, role, karma), posts, comments, votes
            'CREATE TABLE IF NOT EXISTS pf_topics (topic_id VARCHAR(30) NOT NULL PRIMARY KEY, name VARCHAR(60) NOT NULL, about VARCHAR(300) NOT NULL, staff_only INT NOT NULL, flairs VARCHAR(1500) NOT NULL, sort INT NOT NULL, archived INT NOT NULL, created_at BIGINT NOT NULL)' . $end,
            'CREATE TABLE IF NOT EXISTS pf_forum_members (account_id VARCHAR(40) NOT NULL PRIMARY KEY, named INT NOT NULL, role VARCHAR(10) NOT NULL, post_karma INT NOT NULL, comment_karma INT NOT NULL, created_at BIGINT NOT NULL)' . $end,
            'CREATE TABLE IF NOT EXISTS pf_threads (post_id VARCHAR(40) NOT NULL PRIMARY KEY, topic_id VARCHAR(30) NOT NULL, account_id VARCHAR(40) NOT NULL, title VARCHAR(400) NOT NULL, body TEXT NOT NULL, link VARCHAR(300) NOT NULL, images VARCHAR(200) NOT NULL, listing_id VARCHAR(40) NOT NULL, flair VARCHAR(30) NOT NULL, ups INT NOT NULL, downs INT NOT NULL, score INT NOT NULL, hot DOUBLE NOT NULL, comments INT NOT NULL, pinned INT NOT NULL, locked INT NOT NULL, status VARCHAR(10) NOT NULL, created_at BIGINT NOT NULL, edited_at BIGINT NOT NULL)' . $end,
            'CREATE INDEX pf_threads_topic_hot ON pf_threads (topic_id, status, hot)',
            'CREATE INDEX pf_threads_hot ON pf_threads (status, hot)',
            'CREATE INDEX pf_threads_created ON pf_threads (status, created_at)',
            'CREATE INDEX pf_threads_account ON pf_threads (account_id, created_at)',
            'CREATE TABLE IF NOT EXISTS pf_replies (comment_id VARCHAR(40) NOT NULL PRIMARY KEY, post_id VARCHAR(40) NOT NULL, parent_id VARCHAR(40) NOT NULL, depth INT NOT NULL, account_id VARCHAR(40) NOT NULL, body TEXT NOT NULL, ups INT NOT NULL, downs INT NOT NULL, score INT NOT NULL, status VARCHAR(10) NOT NULL, created_at BIGINT NOT NULL, edited_at BIGINT NOT NULL)' . $end,
            'CREATE INDEX pf_replies_post ON pf_replies (post_id, score)',
            'CREATE INDEX pf_replies_parent ON pf_replies (parent_id)',
            'CREATE INDEX pf_replies_account ON pf_replies (account_id, created_at)',
            'CREATE TABLE IF NOT EXISTS pf_votes (account_id VARCHAR(40) NOT NULL, target VARCHAR(40) NOT NULL, value INT NOT NULL, at BIGINT NOT NULL, PRIMARY KEY (account_id, target))' . $end,
            'CREATE INDEX pf_votes_target ON pf_votes (target)',
            'CREATE TABLE IF NOT EXISTS pf_forum_told (account_id VARCHAR(40) NOT NULL, post_id VARCHAR(40) NOT NULL, at BIGINT NOT NULL, PRIMARY KEY (account_id, post_id))' . $end,
            // the preview of a post's link (forum.php): made on the writer's computer, a picture of it among their uploads; video: youtube:ID | vimeo:ID
            'CREATE TABLE IF NOT EXISTS pf_previews (post_id VARCHAR(40) NOT NULL PRIMARY KEY, kind VARCHAR(10) NOT NULL, title VARCHAR(300) NOT NULL, description VARCHAR(500) NOT NULL, site VARCHAR(100) NOT NULL, image VARCHAR(40) NOT NULL, video VARCHAR(40) NOT NULL)' . $end,
            // the licence service (licensing.php): licences, install keys (SHA-256 only), installs seen, checks, the owner's commands
            'CREATE TABLE IF NOT EXISTS lic_licences (licence_id VARCHAR(40) NOT NULL PRIMARY KEY, plan VARCHAR(40) NOT NULL, state VARCHAR(12) NOT NULL, state_since BIGINT NOT NULL, state_notice_days INT NOT NULL, state_message VARCHAR(200) NULL, maintenance_until BIGINT NULL, duplicate_since BIGINT NULL, note VARCHAR(200) NULL, created_at BIGINT NOT NULL)' . $end,
            'CREATE INDEX lic_licences_created ON lic_licences (created_at)',
            'CREATE TABLE IF NOT EXISTS lic_keys (key_id VARCHAR(20) NOT NULL PRIMARY KEY, licence_id VARCHAR(40) NOT NULL, key_hash VARCHAR(64) NOT NULL UNIQUE, created_at BIGINT NOT NULL, revoked_at BIGINT NULL)' . $end,
            'CREATE INDEX lic_keys_licence ON lic_keys (licence_id)',
            'CREATE TABLE IF NOT EXISTS lic_installs (licence_id VARCHAR(40) NOT NULL, install_id VARCHAR(48) NOT NULL, first_seen BIGINT NOT NULL, last_seen BIGINT NOT NULL, version VARCHAR(40) NOT NULL, released INT NOT NULL, PRIMARY KEY (licence_id, install_id))' . $end,
            'CREATE TABLE IF NOT EXISTS lic_checkins (id VARCHAR(24) NOT NULL PRIMARY KEY, at BIGINT NOT NULL, licence_id VARCHAR(40) NULL, install_id VARCHAR(48) NOT NULL, version VARCHAR(40) NOT NULL, outcome VARCHAR(12) NOT NULL)' . $end,
            'CREATE INDEX lic_checkins_licence ON lic_checkins (licence_id, at)',
            'CREATE INDEX lic_checkins_at ON lic_checkins (at)',
            // sign-up (signup.php): one licence per address; a mailed link only as its SHA-256
            'CREATE TABLE IF NOT EXISTS lic_signups (email VARCHAR(254) NOT NULL PRIMARY KEY, licence_id VARCHAR(40) NOT NULL, created_at BIGINT NOT NULL, last_issued_at BIGINT NOT NULL)' . $end,
            'CREATE TABLE IF NOT EXISTS lic_signup_links (token_hash VARCHAR(64) NOT NULL PRIMARY KEY, email VARCHAR(254) NOT NULL, created_at BIGINT NOT NULL, used_at BIGINT NULL)' . $end,
            'CREATE INDEX lic_signup_links_email ON lic_signup_links (email, created_at)',
            'CREATE TABLE IF NOT EXISTS lic_reservations (id VARCHAR(24) NOT NULL PRIMARY KEY, edition VARCHAR(16) NOT NULL, email VARCHAR(254) NOT NULL, name VARCHAR(120) NOT NULL, note VARCHAR(500) NULL, created_at BIGINT NOT NULL, token_hash VARCHAR(64) NOT NULL, confirmed_at BIGINT NULL, place INT NULL)' . $end,
            'CREATE INDEX lic_reservations_email ON lic_reservations (email, edition)',
            'CREATE TABLE IF NOT EXISTS lic_places (edition VARCHAR(16) NOT NULL PRIMARY KEY)' . $end,
            'CREATE INDEX lic_reservations_token ON lic_reservations (token_hash)',
            'CREATE TABLE IF NOT EXISTS lic_messages (id VARCHAR(24) NOT NULL PRIMARY KEY, kind VARCHAR(16) NOT NULL, email VARCHAR(254) NULL, topic VARCHAR(16) NULL, message TEXT NOT NULL, meta TEXT NULL, created_at BIGINT NOT NULL)' . $end,
            'CREATE TABLE IF NOT EXISTS lic_orders (order_id VARCHAR(64) NOT NULL PRIMARY KEY, email VARCHAR(254) NOT NULL, edition VARCHAR(16) NOT NULL, licence_id VARCHAR(40) NOT NULL, reservation_id VARCHAR(24) NULL, reservation_made INT NOT NULL, amount VARCHAR(20) NULL, currency VARCHAR(8) NULL, created_at BIGINT NOT NULL, refunded_at BIGINT NULL)' . $end,
            'CREATE TABLE IF NOT EXISTS lic_kelviq_events (id VARCHAR(64) NOT NULL PRIMARY KEY, type VARCHAR(40) NOT NULL, result VARCHAR(24) NOT NULL, received_at BIGINT NOT NULL)' . $end,
            'CREATE TABLE IF NOT EXISTS lic_rzp_orders (order_id VARCHAR(64) NOT NULL PRIMARY KEY, receipt VARCHAR(40) NOT NULL, email VARCHAR(254) NOT NULL, name VARCHAR(120) NOT NULL, edition VARCHAR(16) NOT NULL, amount INT NOT NULL, currency VARCHAR(8) NOT NULL, created_at BIGINT NOT NULL, payment_id VARCHAR(64) NULL, paid_at BIGINT NULL)' . $end,
            'CREATE INDEX lic_rzp_orders_payment ON lic_rzp_orders (payment_id)',
            // webinar bookings and the newsletter list (webinar.php)
            'CREATE TABLE IF NOT EXISTS web_bookings (id VARCHAR(24) NOT NULL PRIMARY KEY, slot VARCHAR(16) NOT NULL, name VARCHAR(120) NOT NULL, email VARCHAR(254) NOT NULL, phone VARCHAR(20) NOT NULL, newsletter INT NOT NULL, created_at BIGINT NOT NULL)' . $end,
            'CREATE INDEX web_bookings_email ON web_bookings (email, slot)',
            'CREATE TABLE IF NOT EXISTS news_subscribers (email VARCHAR(254) NOT NULL PRIMARY KEY, name VARCHAR(120) NOT NULL, source VARCHAR(20) NOT NULL, created_at BIGINT NOT NULL, token_hash VARCHAR(64) NOT NULL, unsubscribed_at BIGINT NULL)' . $end,
            'CREATE INDEX news_subscribers_token ON news_subscribers (token_hash)',
            'CREATE TABLE IF NOT EXISTS news_sends (issue VARCHAR(40) NOT NULL, email VARCHAR(254) NOT NULL, sent_at BIGINT NOT NULL, PRIMARY KEY (issue, email))' . $end,
            'CREATE TABLE IF NOT EXISTS lic_audit (id VARCHAR(24) NOT NULL PRIMARY KEY, at BIGINT NOT NULL, admin VARCHAR(40) NOT NULL, command VARCHAR(20) NOT NULL, licence_id VARCHAR(40) NULL, details TEXT NULL)' . $end,
            'CREATE TABLE IF NOT EXISTS lic_owner_tokens (id VARCHAR(20) NOT NULL PRIMARY KEY, token_hash VARCHAR(64) NOT NULL, label VARCHAR(60) NOT NULL, created_at BIGINT NOT NULL, last_used_at BIGINT NULL, revoked_at BIGINT NULL)' . $end,
            'CREATE INDEX lic_owner_tokens_hash ON lic_owner_tokens (token_hash)',
            // WhatsApp Business through Meta's Cloud API (whatsapp.php): one connected number per licence, its token sealed
            'CREATE TABLE IF NOT EXISTS gwa_accounts (licence_id VARCHAR(40) NOT NULL PRIMARY KEY, phone_number_id VARCHAR(40) NOT NULL, waba_id VARCHAR(40) NOT NULL, business_id VARCHAR(40) NOT NULL, token_sealed TEXT NOT NULL, display_number VARCHAR(30) NOT NULL, verified_name VARCHAR(120) NOT NULL, quality VARCHAR(20) NOT NULL, limit_tier VARCHAR(30) NOT NULL, status VARCHAR(12) NOT NULL, created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL)' . $end,
            'CREATE INDEX gwa_accounts_phone ON gwa_accounts (phone_number_id)',
            'CREATE INDEX gwa_accounts_waba ON gwa_accounts (waba_id)',
            'CREATE TABLE IF NOT EXISTS gwa_states (state_hash VARCHAR(64) NOT NULL PRIMARY KEY, licence_id VARCHAR(40) NOT NULL, created_at BIGINT NOT NULL, used_at BIGINT NULL)' . $end,
            'CREATE TABLE IF NOT EXISTS gwa_inbox (seq ' . ($mysql ? 'BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY' : 'INTEGER PRIMARY KEY AUTOINCREMENT') . ', licence_id VARCHAR(40) NOT NULL, field VARCHAR(30) NOT NULL, waba_id VARCHAR(40) NOT NULL, body ' . ($mysql ? 'MEDIUMTEXT' : 'TEXT') . ' NOT NULL, created_at BIGINT NOT NULL)' . $end,
            'CREATE INDEX gwa_inbox_licence ON gwa_inbox (licence_id, seq)',
            'CREATE TABLE IF NOT EXISTS gwa_seen (sig_hash VARCHAR(64) NOT NULL PRIMARY KEY, seen_at BIGINT NOT NULL)' . $end,
            'CREATE TABLE IF NOT EXISTS gwa_partners (id VARCHAR(24) NOT NULL PRIMARY KEY, waba_id VARCHAR(40) NOT NULL, business_id VARCHAR(40) NOT NULL, event VARCHAR(30) NOT NULL, at BIGINT NOT NULL)' . $end,
        ];
    }

    private function install(): void
    {
        foreach (self::schema($this->mysql) as $sql) {
            try {
                $this->pdo->exec($sql);
            } catch (PDOException $e) {
                // an index that is already there (another request made the tables at the same moment)
                if (stripos($sql, 'CREATE INDEX') !== 0) throw $e;
            }
        }
        $this->installed = true;
    }

    private static function tableMissing(PDOException $e): bool
    {
        return (string) $e->getCode() === '42S02' || stripos($e->getMessage(), 'no such table') !== false;
    }

    /** to end a SELECT inside a transaction whose row is changed next (MariaDB locks it; SQLite locks the file anyway) */
    public function forUpdate(): string
    {
        return $this->mysql ? ' FOR UPDATE' : '';
    }

    public function isDuplicate(PDOException $e): bool
    {
        return (string) $e->getCode() === '23000';
    }

    public function run(string $sql, array $params = []): PDOStatement
    {
        try {
            $st = $this->pdo->prepare($sql);
            $st->execute($params);
            return $st;
        } catch (PDOException $e) {
            if ($this->installed || !self::tableMissing($e) || $this->pdo->inTransaction()) throw $e;
            $this->install();
            $st = $this->pdo->prepare($sql);
            $st->execute($params);
            return $st;
        }
    }

    public function one(string $sql, array $params = []): ?array
    {
        $row = $this->run($sql, $params)->fetch();
        return $row === false ? null : $row;
    }

    public function all(string $sql, array $params = []): array
    {
        return $this->run($sql, $params)->fetchAll();
    }

    /** all of it or none of it */
    public function transaction(callable $work)
    {
        $this->pdo->beginTransaction();
        // rings queued by this work (realtime.php) go only when it is committed
        $rings = function_exists('pr_mark') ? pr_mark() : null;
        try {
            $out = $work();
            $this->pdo->commit();
            return $out;
        } catch (Throwable $e) {
            if ($this->pdo->inTransaction()) $this->pdo->rollBack();
            if ($rings !== null) pr_restore($rings);
            // a table of a newer part is not there yet (the gateway was updated): make the tables, then do the work again
            if ($this->installed || !($e instanceof PDOException) || !self::tableMissing($e)) throw $e;
            $this->install();
            return $this->transaction($work);
        }
    }
}
