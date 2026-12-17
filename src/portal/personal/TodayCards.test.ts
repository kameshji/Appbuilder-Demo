import { describe, expect, it } from 'vitest'
import type { TaskItem } from '@/platform/collab-api'
import { openTasks } from './TodayCards'

const task = (id: string, p: Partial<TaskItem> = {}): TaskItem => ({
  id, Subject: id, Type: 'Task', Status: 'Open', Priority: 'Normal', DueOn: null, AssignedTo: null, AssignedTeam: null, regardingTable: null, regardingId: null, createdOn: `2026-12-01T00:00:0${id.length}Z`, createdBy: null, ...p,
})

describe('my tasks on the Today page', () => {
  it('open ones only, late first, then today, tomorrow, later, then those without a day; urgent first within a day', () => {
    const now = new Date(2026, 11, 17, 12)
    const lines = openTasks([
      task('nodate'),
      task('done', { Status: 'Done', DueOn: '2026-12-10T00:00:00Z' }),
      task('later', { DueOn: '2026-12-24T00:00:00Z' }),
      task('today', { DueOn: '2026-12-17T00:00:00Z' }),
      task('urgent', { DueOn: '2026-12-17T00:00:00Z', Priority: 'Urgent', Status: 'In progress' }),
      task('late', { DueOn: '2026-12-12T00:00:00Z' }),
      task('tomorrow', { DueOn: '2026-12-18T00:00:00Z' }),
    ], now)
    expect(lines.map((l) => l.task.id)).toEqual(['late', 'urgent', 'today', 'tomorrow', 'later', 'nodate'])
    expect(lines.map((l) => l.due?.tone ?? null)).toEqual(['late', 'today', 'today', 'soon', 'later', null])
    expect(lines[0]!.due!.text).toMatch(/^Late, 12 Dec$/)
    expect(lines[4]!.due!.text).toMatch(/^By 24 Dec$/)
  })
})
