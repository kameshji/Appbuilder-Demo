/**
 * Limits on what can be created (Appbuilder Personal: the Free licence; personal/edition.ts sets them, the suite has
 * none). Enforced where things are stored, so every way of creating one is covered: the Tables page, the data model
 * designer, templates, solution imports, auto apps.
 *
 *   tables: counted per environment, without the system tables of the core data model
 *   flows:  counted per environment (flows/store.ts insert)
 */
import type { MetaStore } from './contracts.ts'
import { HttpError } from './contracts.ts'
import { isSystemTableId } from '../../src/platform/system-tables.ts'

export interface CreationLimits { tables: number | null; flows: number | null }

export const limitMessage = (what: 'tables' | 'flows', max: number): string =>
  `This licence allows ${max} ${what}. Delete one you no longer need, or upgrade the licence, to add another.`

/** refuses a NEW table beyond the limit; changes to existing tables and system tables always pass */
export function withTableLimit(meta: MetaStore, limit: () => number | null): MetaStore {
  const upsert = meta.tables.upsert.bind(meta.tables)
  meta.tables.upsert = async (t) => {
    const max = limit()
    if (max !== null && !isSystemTableId(t.id)) {
      const all = await meta.tables.list()
      if (!all.some((x) => x.id === t.id) && all.filter((x) => !isSystemTableId(x.id)).length >= max) throw new HttpError(403, 'limit_reached', limitMessage('tables', max))
    }
    return upsert(t)
  }
  return meta
}
