import { describe, expect, it } from 'vitest'
import type { CalEvent } from '@/platform/calendar'
import { todaysEvents } from './TodayEvents'

const ev = (id: string, s: Date, e: Date, p: Partial<CalEvent> = {}): CalEvent => ({
  id, title: id, start: s.toISOString(), end: e.toISOString(), allDay: false, color: '', location: '', description: '', repeat: '', repeatUntil: null, skip: [], guests: [], inviteFrom: null, createdOn: '', modifiedOn: '', ...p,
})
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m)

describe("today's events on the Today page", () => {
  it('only today, all-day first; each one over, on now or to come', () => {
    const now = at(17, 12, 30)
    const lines = todaysEvents([
      ev('call', at(17, 9), at(17, 10)),
      ev('lunch', at(17, 12), at(17, 13)),
      ev('visit', at(17, 16), at(17, 17, 30)),
      ev('tomorrow', at(18, 9), at(18, 10)),
      ev('holiday', at(17, 0), at(18, 0), { allDay: true }),
      ev('standup', at(1, 18), at(1, 18, 15), { repeat: 'daily' }),
    ], now)
    expect(lines.map((l) => [l.occ.event.id, l.state])).toEqual([['holiday', 'now'], ['call', 'past'], ['lunch', 'now'], ['visit', 'later'], ['standup', 'later']])
    expect(lines[0]!.when).toBe('All day')
    expect(lines[3]!.when).toMatch(/^4:00 pm – 5:30 pm$/)
  })
  it('an event from last night or into tomorrow says so', () => {
    const lines = todaysEvents([ev('night', at(16, 22), at(17, 2)), ev('late', at(17, 23), at(18, 1))], at(17, 8))
    expect(lines.map((l) => l.when)).toEqual([expect.stringMatching(/^Until 2:00 am$/), expect.stringMatching(/^11:00 pm – tomorrow$/)])
  })
})

describe('the calendar card on the Today page', () => {
  it("shows what is left of today; with nothing left, the next event of the week", async () => {
    const { comingUp } = await import('./TodayEvents')
    const events = [ev('call', at(17, 9), at(17, 10)), ev('visit', at(19, 11), at(19, 12)), ev('far', at(30, 9), at(30, 10))]
    expect(comingUp(events, at(17, 8)).today.map((l) => l.occ.event.id)).toEqual(['call'])
    const later = comingUp(events, at(17, 11))
    expect(later.today).toEqual([])
    expect(later.next?.event.id).toBe('visit')
    expect(comingUp([events[2]!], at(17, 11)).next).toBeNull()
  })
})
