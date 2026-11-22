import { describe, expect, it } from 'vitest'
import { megabytes, notesBlocks, updateWaiting, type UpdatesView } from './updates'

const view = (o: Partial<UpdatesView> = {}): UpdatesView => ({
  available: true, unavailable: null, current: '1.0.0', latest: { version: '1.1.0', releasedAt: '2026-11-22T00:00:00.000Z', notes: '', size: 1, security: false },
  offered: true, reason: null, checkedAt: null, error: null, download: { state: 'idle', version: null, received: 0, total: 0, error: null }, ...o,
})

describe('the update notice', () => {
  it('notes: "- " lines are a list, the others paragraphs; empty lines go', () => {
    expect(notesBlocks('What is new:\n\n- Faster tables\r\n* A pen\nThanks')).toEqual([
      { kind: 'p', text: 'What is new:' }, { kind: 'li', text: 'Faster tables' }, { kind: 'li', text: 'A pen' }, { kind: 'p', text: 'Thanks' },
    ])
  })
  it('the strip shows when a version is offered or ready, not when the licence does not include it or the copy cannot update', () => {
    expect(updateWaiting(view())).toBe(true)
    expect(updateWaiting(view({ offered: false, reason: 'Your updates ended' }))).toBe(false)
    expect(updateWaiting(view({ offered: false, download: { state: 'ready', version: '1.1.0', received: 0, total: 0, error: null } }))).toBe(true)
    expect(updateWaiting(view({ available: false }))).toBe(false)
    expect(updateWaiting(null)).toBe(false)
  })
  it('sizes in megabytes', () => {
    expect(megabytes(182_452_000)).toBe('174 MB')
    expect(megabytes(10)).toBe('1 MB')
  })
})
