/** The table of whiteboards (Appbuilder Personal P3; index.ts). CREATE ... IF NOT EXISTS: idempotent, run on every start. */
export const WHITEBOARD_TABLES = ['ab_whiteboards']

export function whiteboardsEnvironmentDdl(schema: string): string[] {
  return [
    `CREATE TABLE IF NOT EXISTS "${schema}"."ab_whiteboards" (
      id text PRIMARY KEY,
      name text NOT NULL,
      scene text NOT NULL,
      version integer NOT NULL DEFAULT 1,
      owner_id text NULL,
      created_on timestamptz NOT NULL DEFAULT now(),
      modified_on timestamptz NOT NULL DEFAULT now()
    )`,
  ]
}

