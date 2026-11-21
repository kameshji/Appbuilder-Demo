/**
 * The tables of the clipboard (Appbuilder Personal P4; index.ts). CREATE ... IF NOT EXISTS: idempotent, run on every
 * start. The bytes of an image or file live in the database (ab_clip_blobs), so a backup carries them and deleting a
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
    // the same content again is the same clip (it moves to the top): one row per content, kind and file name
    `CREATE UNIQUE INDEX IF NOT EXISTS "ab_clips_same" ON "${schema}"."ab_clips" (sha256, kind, file_name)`,
    `CREATE TABLE IF NOT EXISTS "${schema}"."ab_clip_blobs" (
      clip_id text PRIMARY KEY REFERENCES "${schema}"."ab_clips"(id) ON DELETE CASCADE,
      data bytea NOT NULL
    )`,
  ]
}
