/**
 * The tables of PA Studio Mail (D93; index.ts). CREATE ... IF NOT EXISTS: idempotent, run on every start. The mail
 * here is a copy of what is on the mail servers (the newest messages of INBOX and Sent); deleting an account removes
 * its copy, never mail on the server. The password is in `secret_sealed`, sealed with the workspace key.
 */
export const MAIL_TABLES = ['ab_mail_accounts', 'ab_mail_folders', 'ab_mail_messages']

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
  ]
}
