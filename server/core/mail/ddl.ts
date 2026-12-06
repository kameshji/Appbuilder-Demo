/**
 * The tables of PA Studio Mail (D93; index.ts). CREATE ... IF NOT EXISTS: idempotent, run on every start. The mail
 * here is a copy of what is on the mail servers (the newest messages of INBOX, Sent and Spam); deleting an account removes
 * its copy, never mail on the server. The password is in `secret_sealed`, sealed with the workspace key.
 */
export const MAIL_TABLES = ['ab_mail_accounts', 'ab_mail_folders', 'ab_mail_messages', 'ab_mail_categories', 'ab_mail_thread_categories', 'ab_mail_threads', 'ab_mail_settings']

export function mailEnvironmentDdl(schema: string): string[] {
  const s = `"${schema}"`
  return [
    `CREATE TABLE IF NOT EXISTS ${s}."ab_mail_accounts" (
      id text PRIMARY KEY,
      label text NOT NULL,
      email text NOT NULL,
      from_name text NOT NULL DEFAULT '',
      preset text NOT NULL DEFAULT 'other',
      imap_host text NOT NULL,
      imap_port int NOT NULL,
      imap_security text NOT NULL,
      smtp_host text NOT NULL,
      smtp_port int NOT NULL,
      smtp_security text NOT NULL,
      username text NOT NULL,
      auth text NOT NULL DEFAULT 'password',
      secret_sealed text NOT NULL DEFAULT '',
      sent_copy text NOT NULL DEFAULT 'append',
      sync_enabled boolean NOT NULL DEFAULT true,
      verify_certificate boolean NOT NULL DEFAULT true,
      sort int NOT NULL DEFAULT 0,
      last_sync_on timestamptz NULL,
      last_error text NULL,
      created_on timestamptz NOT NULL DEFAULT now()
    )`,
    `CREATE TABLE IF NOT EXISTS ${s}."ab_mail_folders" (
      account_id text NOT NULL REFERENCES ${s}."ab_mail_accounts"(id) ON DELETE CASCADE,
      role text NOT NULL,
      path text NOT NULL,
      uid_validity bigint NOT NULL DEFAULT 0,
      last_uid bigint NOT NULL DEFAULT 0,
      synced_on timestamptz NULL,
      PRIMARY KEY (account_id, role)
    )`,
    `CREATE TABLE IF NOT EXISTS ${s}."ab_mail_messages" (
      id text PRIMARY KEY,
      account_id text NOT NULL REFERENCES ${s}."ab_mail_accounts"(id) ON DELETE CASCADE,
      role text NOT NULL,
      uid_validity bigint NOT NULL,
      uid bigint NOT NULL,
      message_id text NOT NULL DEFAULT '',
      in_reply_to text NOT NULL DEFAULT '',
      refs text NOT NULL DEFAULT '',
      subject text NOT NULL DEFAULT '',
      from_name text NOT NULL DEFAULT '',
      from_addr text NOT NULL DEFAULT '',
      to_list jsonb NOT NULL DEFAULT '[]',
      cc_list jsonb NOT NULL DEFAULT '[]',
      reply_to jsonb NOT NULL DEFAULT '[]',
      sent_on timestamptz NOT NULL,
      size int NOT NULL DEFAULT 0,
      seen boolean NOT NULL DEFAULT false,
      flagged boolean NOT NULL DEFAULT false,
      answered boolean NOT NULL DEFAULT false,
      flags_dirty boolean NOT NULL DEFAULT false,
      has_attachments boolean NOT NULL DEFAULT false,
      snippet text NOT NULL DEFAULT '',
      body_state text NOT NULL DEFAULT 'full',
      body_text text NOT NULL DEFAULT '',
      body_html text NOT NULL DEFAULT '',
      remote_images int NOT NULL DEFAULT 0,
      attachments jsonb NOT NULL DEFAULT '[]',
      created_on timestamptz NOT NULL DEFAULT now()
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS "ab_mail_messages_uid" ON ${s}."ab_mail_messages" (account_id, role, uid_validity, uid)`,
    `CREATE INDEX IF NOT EXISTS "ab_mail_messages_sent" ON ${s}."ab_mail_messages" (sent_on DESC, id DESC)`,
    // a colour per mailbox (MAIL_COLORS); '' = not chosen yet (the page shows one by its place)
    `ALTER TABLE ${s}."ab_mail_accounts" ADD COLUMN IF NOT EXISTS color text NOT NULL DEFAULT ''`,
    // the conversation a message belongs to: the first Message-ID of References (the start of the thread), else
    // In-Reply-To, else its own Message-ID. Categories and notes hang on this key, so they stay when a message is moved
    // and comes back with a new UID, and they cover the whole conversation across mailboxes
    // (set when a message is stored, service.ts threadKeyOf; messages stored before this column get it here, once)
    `ALTER TABLE ${s}."ab_mail_messages" ADD COLUMN IF NOT EXISTS thread_key text NOT NULL DEFAULT ''`,
    `CREATE INDEX IF NOT EXISTS "ab_mail_messages_thread" ON ${s}."ab_mail_messages" (thread_key)`,
    `UPDATE ${s}."ab_mail_messages" SET thread_key = COALESCE(substring(refs from '<[^<>[:space:]]+>'), substring(in_reply_to from '<[^<>[:space:]]+>'),
      substring(message_id from '<[^<>[:space:]]+>'), 'id:' || id) WHERE thread_key = ''`,
    // categories are PA Studio's own (never written to the mail server): Lead, Partnership, ...
    `CREATE TABLE IF NOT EXISTS ${s}."ab_mail_categories" (
      id text PRIMARY KEY,
      name text NOT NULL,
      color text NOT NULL DEFAULT 'sky',
      important boolean NOT NULL DEFAULT false,
      sort int NOT NULL DEFAULT 0,
      created_on timestamptz NOT NULL DEFAULT now()
    )`,
    `CREATE TABLE IF NOT EXISTS ${s}."ab_mail_thread_categories" (
      thread_key text NOT NULL,
      category_id text NOT NULL REFERENCES ${s}."ab_mail_categories"(id) ON DELETE CASCADE,
      created_on timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (thread_key, category_id)
    )`,
    `CREATE TABLE IF NOT EXISTS ${s}."ab_mail_threads" (
      thread_key text PRIMARY KEY,
      note text NOT NULL DEFAULT '',
      modified_on timestamptz NOT NULL DEFAULT now()
    )`,
    `CREATE TABLE IF NOT EXISTS ${s}."ab_mail_settings" (id text PRIMARY KEY, value text NOT NULL DEFAULT '')`,
    // the first two categories, once: one the person deletes does not come back on the next start
    `INSERT INTO ${s}."ab_mail_categories" (id, name, color, important, sort)
      SELECT v.id, v.name, v.color, true, v.sort FROM (VALUES ('mcat_lead', 'Lead', 'emerald', 1), ('mcat_partnership', 'Partnership', 'violet', 2)) AS v(id, name, color, sort)
      WHERE NOT EXISTS (SELECT 1 FROM ${s}."ab_mail_settings" WHERE id = 'categories-seeded')
      ON CONFLICT (id) DO NOTHING`,
    `INSERT INTO ${s}."ab_mail_settings" (id, value) VALUES ('categories-seeded', '1') ON CONFLICT (id) DO NOTHING`,
  ]
}

/** the quiet palette of mailboxes and categories (the page maps each to its classes) */
export const MAIL_COLORS = ['sky', 'emerald', 'amber', 'violet', 'rose', 'teal', 'orange', 'indigo'] as const
export type MailColor = (typeof MAIL_COLORS)[number]
