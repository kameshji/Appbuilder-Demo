/**
 * Limits on what can be created (Appbuilder Personal: the Free licence; personal/edition.ts sets them, the suite has
 * none). Enforced where things are stored, so every way of creating one is covered: the Tables page, the data model
 * designer, templates, solution imports, auto apps.
 *
 *   tables: counted per environment, without the system tables of the core data model
 *   flows:  counted per environment (flows/store.ts insert)
 *   people: sign-ins of persons in the install (service accounts of flows do not count); Personal allows one
 *
 * Counting and storing are two steps, and two creations at the same moment would both count the rows from before the
 * other one (also when both steps are one statement). So every limited creation runs in a transaction that first takes
 * creationLock: the second one waits until the first is stored, then counts.
 */
import type { MetaStore, SqlDb } from './contracts.ts'
import { HttpError } from './contracts.ts'
import { currentEnvironment } from './env-context.ts'
import { isSystemTableId } from '../../src/platform/system-tables.ts'

export interface CreationLimits { tables: number | null; flows: number | null; people?: number | null }

export const limitMessage = (what: 'tables' | 'flows' | 'whiteboards', max: number): string =>
  `This licence allows ${max} ${what}. Delete one you no longer need, or upgrade the licence, to add another.`

/**
 * One limited creation of a kind at a time (per environment when `scope` is its schema). Call it inside a transaction,
 * before the count: the lock is held until that transaction ends.
 */
export async function creationLock(db: SqlDb, what: 'tables' | 'flows' | 'whiteboards' | 'people', scope = ''): Promise<void> {
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`ab.limit:${scope}:${what}`])
}

/** refuses a NEW table beyond the limit; changes to existing tables and system tables always pass */
export function withTableLimit(meta: MetaStore, limit: () => number | null, db: SqlDb): MetaStore {
  const upsert = meta.tables.upsert.bind(meta.tables)
  meta.tables.upsert = async (t) => {
    const max = limit()
    if (max === null || isSystemTableId(t.id) || (await meta.tables.list()).some((x) => x.id === t.id)) return upsert(t)
    return db.tx(async (d) => {
      await creationLock(d, 'tables', currentEnvironment().schema)
      const all = await meta.tables.list()
      if (!all.some((x) => x.id === t.id) && all.filter((x) => !isSystemTableId(x.id)).length >= max) throw new HttpError(403, 'limit_reached', limitMessage('tables', max))
      return upsert(t)
    })
  }
  return meta
}

/** refuses a NEW person beyond the limit (Appbuilder Personal: one); service accounts always pass */
export function withPeopleLimit(meta: MetaStore, limit: () => number | null, db: SqlDb): MetaStore {
  const insert = meta.users.insert.bind(meta.users)
  meta.users.insert = async (u) => {
    const max = limit()
    if (max === null || u.kind === 'service') return insert(u)
    return db.tx(async (d) => {
      await creationLock(d, 'people')
      const people = (await meta.users.list()).filter((x) => x.kind !== 'service').length
      if (people >= max) throw new HttpError(403, 'limit_reached', max === 1 ? 'PA Studio is for one person: it has one sign-in.' : `This licence allows ${max} people.`)
      return insert(u)
    })
  }
  return meta
}
