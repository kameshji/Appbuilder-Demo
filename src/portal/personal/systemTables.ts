/**
 * PA Studio is one person per install (./onePerson.ts): the system tables that only several people need are not
 * listed (table list, lookup targets, data model). Presentation only: the tables themselves stay in the core data
 * model (src/platform/system-tables.ts), and the suite lists all of them.
 */
import type { TableDef } from '@/platform/contracts'

/** whole groups: people and organisation, the install's own chat, approvals */
const GROUPS = new Set<string>(['people', 'communication', 'approvals'])
/** single tables of the other groups, by their stable id: sharing, mentions, follows, sign-ins and the audit trail */
const IDS = new Set<string>(['sys_shares', 'sys_activity_shares', 'sys_mentions', 'sys_follows', 'sys_sign_in_log', 'sys_audit_entries'])

type T = Pick<TableDef, 'id' | 'system' | 'systemGroup'>

/** a system table about other people (not shown in PA Studio) */
export const isSeveralPeopleTable = (t: T): boolean => t.system === true && (GROUPS.has(t.systemGroup ?? '') || IDS.has(t.id))

/** the tables to list: all of them in the suite, without the several-people system tables in PA Studio */
export const onePersonTables = <X extends T>(tables: X[], onePerson: boolean): X[] => (onePerson ? tables.filter((t) => !isSeveralPeopleTable(t)) : tables)

/** the system columns about people ("Created by", "Owner"): not listed or offered in PA Studio (they stay in the data) */
export const isPeopleColumn = (name: string): boolean => name === 'createdBy' || name === 'owner'
