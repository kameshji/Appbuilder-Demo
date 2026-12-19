/**
 * The tables of the clipboard (Appbuilder Personal P4; index.ts). CREATE ... IF NOT EXISTS: idempotent, run on every
 * start (new columns: ADD COLUMN IF NOT EXISTS). The bytes of an image or file live in the database (ab_clip_blobs), so a backup carries them and deleting a
 * clip removes them in the same statement.
 */
export const CLIPBOARD_TABLES = ['ab_clips', 'ab_clip_blobs']

export function clipboardEnvironmentDdl(schema: string): string[] {
  return [
    `CREATE TABLE IF NOT EXISTS "${schema}"."ab_clips" (
      id text PRIMARY KEY,
      kind text NOT NULL,
      text text NULL,
      file_name text NOT NULL DEFAULT '',
      mime text NOT NULL DEFAULT '',
      bytes bigint NOT NULL,
      sha256 text NOT NULL,
      pinned boolean NOT NULL DEFAULT false,
      private boolean NOT NULL DEFAULT false,
      owner_id text NULL,
      created_on timestamptz NOT NULL DEFAULT now(),
      used_on timestamptz NOT NULL DEFAULT now()
    )`,
    // clipboard v2 (docs/plan/pa-clipboard-v2.md): favourites, where a clip came from, what the person decided, sync
    ...[
      'favourite boolean NOT NULL DEFAULT false',
      // 'pc' or 'phone': the device whose session added it
      "source text NOT NULL DEFAULT 'pc'",
      // how: 'page' (typed, dropped, chosen), 'copy' (watched), 'share' (phone share sheet), 'menu' (Send to, text selection)
      "via text NOT NULL DEFAULT 'page'",
      // false: waiting for the person to decide where it goes
      'sorted boolean NOT NULL DEFAULT true',
      'filed_to text NULL',
      'filed_ref text NULL',
      // kept for the assistant: its knowledge reads it
      'remember boolean NOT NULL DEFAULT false',
      // when it became the newest copy for the other device's clipboard; null: it does not sync
      'sync_on timestamptz NULL',
      // sent to 'pc' or 'phone' (a file, or "Send to"); received_on: that device took it
      'sent_to text NULL',
      'received_on timestamptz NULL',
      // rich text: the copy's HTML as it was copied, next to the plain text (shown sanitized; written back to clipboards)
      'html text NULL',
    ].map((col) => `ALTER TABLE "${schema}"."ab_clips" ADD COLUMN IF NOT EXISTS ${col}`),
    // the same content again is the same clip (it moves to the top): one row per content, kind and file name
    `CREATE UNIQUE INDEX IF NOT EXISTS "ab_clips_same" ON "${schema}"."ab_clips" (sha256, kind, file_name)`,
    `CREATE TABLE IF NOT EXISTS "${schema}"."ab_clip_blobs" (
      clip_id text PRIMARY KEY REFERENCES "${schema}"."ab_clips"(id) ON DELETE CASCADE,
      data bytea NOT NULL
    )`,
  ]
}
