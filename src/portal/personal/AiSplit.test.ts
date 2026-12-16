/**
 * Build with AI (AiSplit.tsx): which pages of the Shell get the chat on their left, and what they are building.
 */
import { describe, expect, it } from 'vitest'
import { clampW, focusOfRoute } from './AiSplit'

describe('the pages that get the Build with AI layout', () => {
  it('a list in the table designer, an automation, an open dashboard', () => {
    expect(focusOfRoute({ page: 'table', id: 'tbl_1' }, '#table-tbl_1')).toEqual({ kind: 'table', id: 'tbl_1' })
    expect(focusOfRoute({ page: 'flow', id: 'flw_1' }, '#flow-flw_1')).toEqual({ kind: 'flow', id: 'flw_1' })
    expect(focusOfRoute({ page: 'u', id: 'dashboards' }, '#u-dashboards?d=dsh_9')).toEqual({ kind: 'dashboard', id: 'dsh_9' })
  })
  it('not the lists of things, a new automation not saved yet, or other pages', () => {
    expect(focusOfRoute({ page: 'u', id: 'dashboards' }, '#u-dashboards')).toBeNull()
    expect(focusOfRoute({ page: 'flow', id: 'new' }, '#flow-new')).toBeNull()
    expect(focusOfRoute({ page: 'tables' }, '#tables')).toBeNull()
    expect(focusOfRoute({ page: 'u', id: 'tasks' }, '#u-tasks')).toBeNull()
  })
  it('keeps the chat between 320 and 640 pixels wide', () => {
    expect(clampW(100)).toBe(320)
    expect(clampW(455.6)).toBe(456)
    expect(clampW(2000)).toBe(640)
  })
})
