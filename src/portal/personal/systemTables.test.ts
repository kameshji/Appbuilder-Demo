import { describe, expect, it } from 'vitest'
import { SYSTEM_TABLES, systemTableDef } from '@/platform/system-tables'
import type { TableDef } from '@/platform/contracts'
import { isSeveralPeopleTable, onePersonTables } from './systemTables'

const system = SYSTEM_TABLES.map((s) => systemTableDef(s, '2026-01-01T00:00:00.000Z'))
const own: TableDef = { id: 'tbl_1', name: 'Users', displayName: 'Users', primaryColumn: 'Name', columns: [], createdOn: '', modifiedOn: '' }

describe('system tables in PA Studio (one person)', () => {
  it('the suite lists every table', () => {
    expect(onePersonTables([...system, own], false)).toHaveLength(system.length + 1)
  })
  it('leaves out people, sharing, mentions, follows, chat, approvals, sign-ins and the audit trail', () => {
    expect(onePersonTables(system, true).map((t) => t.name)).toEqual([
      'Activities', 'Comments', 'Tags', 'TagLinks', 'Notifications',
      'Documents', 'DocumentVersions', 'AttachmentLinks',
      'JobRuns', 'EventRuns', 'FlowRuns', 'AssistantFeedback',
      'Currencies', 'UnitsOfMeasure', 'Countries', 'States', 'Calendars', 'Holidays', 'NumberSequences', 'Settings',
    ])
  })
  it("never hides a person's own table, whatever its name", () => {
    expect(isSeveralPeopleTable(own)).toBe(false)
    expect(onePersonTables([own], true)).toEqual([own])
  })
})
