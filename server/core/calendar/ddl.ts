/**
 * The table of the calendar (PA Studio; index.ts). CREATE ... IF NOT EXISTS: idempotent, run on every start.
 * A repeating event is one row; its occurrences are worked out when they are read (src/platform/calendar.ts).
 */
export const CALENDAR_TABLES = ['ab_events']

export function calendarEnvironmentDdl(schema: string): string[] {
  return [
    `CREATE TABLE IF NOT EXISTS "${schema}"."ab_events" (
      id text PRIMARY KEY,
      title text NOT NULL,
      starts_at timestamptz NOT NULL,
      ends_at timestamptz NOT NULL,
      all_day boolean NOT NULL DEFAULT false,
      color text NOT NULL DEFAULT '',
      location text NOT NULL DEFAULT '',
      description text NOT NULL DEFAULT '',
      repeat text NOT NULL DEFAULT '',
      repeat_until date NULL,
      skip text[] NOT NULL DEFAULT '{}',
      owner_id text NULL,
      created_on timestamptz NOT NULL DEFAULT now(),
      modified_on timestamptz NOT NULL DEFAULT now()
    )`,
    `CREATE INDEX IF NOT EXISTS "ab_events_starts" ON "${schema}"."ab_events" (starts_at)`,
    // guests (17 Dec 2026): who is invited and their answers; the mailbox the invites went from; the invite's version
    `ALTER TABLE "${schema}"."ab_events" ADD COLUMN IF NOT EXISTS guests jsonb NOT NULL DEFAULT '[]'::jsonb`,
    `ALTER TABLE "${schema}"."ab_events" ADD COLUMN IF NOT EXISTS invite_from text NULL`,
    `ALTER TABLE "${schema}"."ab_events" ADD COLUMN IF NOT EXISTS sequence integer NOT NULL DEFAULT 0`,
  ]
}
