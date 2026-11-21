/**
 * The tables of the assistant (Appbuilder Personal P6; index.ts). CREATE ... IF NOT EXISTS: idempotent, run on every
 * start. Everything the assistant keeps is in the device database: settings, the person's own skills, chats, the list
 * of every model call and tool call, and the knowledge index.
 */
export const ASSISTANT_TABLES = ['ab_assistant_settings', 'ab_assistant_skills', 'ab_assistant_chats', 'ab_assistant_audit', 'ab_assistant_chunks']

export function assistantEnvironmentDdl(schema: string): string[] {
  const s = `"${schema}"`
  return [
    // one row: what the person set, as JSON. Only what differs from the defaults is stored (settings.ts), so an
    // update that brings new options, tools or skills shows them with their defaults and keeps every choice made here
    `CREATE TABLE IF NOT EXISTS ${s}."ab_assistant_settings" (
      id text PRIMARY KEY,
      data text NOT NULL,
      modified_on timestamptz NOT NULL DEFAULT now()
    )`,
    `CREATE TABLE IF NOT EXISTS ${s}."ab_assistant_skills" (
      id text PRIMARY KEY,
      name text NOT NULL,
      description text NOT NULL,
      instructions text NOT NULL,
      tools text NOT NULL DEFAULT '[]',
      enabled boolean NOT NULL DEFAULT true,
      created_on timestamptz NOT NULL DEFAULT now(),
      modified_on timestamptz NOT NULL DEFAULT now()
    )`,
    `CREATE UNIQUE INDEX IF NOT EXISTS "ab_assistant_skills_name" ON ${s}."ab_assistant_skills" (lower(name))`,
    // state: the conversation as the model gets it, what the page shows, and a tool call that waits for the person
    `CREATE TABLE IF NOT EXISTS ${s}."ab_assistant_chats" (
      id text PRIMARY KEY,
      title text NOT NULL,
      state text NOT NULL,
      owner_id text NULL,
      created_on timestamptz NOT NULL DEFAULT now(),
      modified_on timestamptz NOT NULL DEFAULT now()
    )`,
    `CREATE TABLE IF NOT EXISTS ${s}."ab_assistant_audit" (
      id bigserial PRIMARY KEY,
      at timestamptz NOT NULL DEFAULT now(),
      chat_id text NULL,
      kind text NOT NULL,
      provider text NOT NULL DEFAULT '',
      model text NOT NULL DEFAULT '',
      tokens_in integer NOT NULL DEFAULT 0,
      tokens_out integer NOT NULL DEFAULT 0,
      cost numeric(14, 6) NOT NULL DEFAULT 0,
      tool text NOT NULL DEFAULT '',
      args text NOT NULL DEFAULT '',
      decision text NOT NULL DEFAULT '',
      outcome text NOT NULL DEFAULT '',
      result_bytes integer NOT NULL DEFAULT 0
    )`,
    `CREATE INDEX IF NOT EXISTS "ab_assistant_audit_at" ON ${s}."ab_assistant_audit" (at)`,
    // the knowledge index: pieces of the person's own notes, tasks, clips and chosen tables, searched by words (tsv)
    // and, when an embedding model is set, by meaning (embedding)
    `CREATE TABLE IF NOT EXISTS ${s}."ab_assistant_chunks" (
      id text PRIMARY KEY,
      kind text NOT NULL,
      source_id text NOT NULL,
      part integer NOT NULL,
      title text NOT NULL,
      text text NOT NULL,
      hash text NOT NULL,
      tsv tsvector NOT NULL,
      embedding real[] NULL,
      embed_model text NOT NULL DEFAULT '',
      indexed_on timestamptz NOT NULL DEFAULT now()
    )`,
    `CREATE INDEX IF NOT EXISTS "ab_assistant_chunks_tsv" ON ${s}."ab_assistant_chunks" USING gin (tsv)`,
    `CREATE INDEX IF NOT EXISTS "ab_assistant_chunks_source" ON ${s}."ab_assistant_chunks" (kind, source_id)`,
  ]
}
