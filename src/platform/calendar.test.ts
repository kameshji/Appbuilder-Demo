import { describe, expect, it } from 'vitest'
import { addDays, dayKey, inAllDayRow, lanes, layoutDay, monthGrid, occurrences, parseDay, repeatText, startOfWeek, type CalEvent } from './calendar'

const ev = (p: Partial<CalEvent>): CalEvent => ({
  id: 'e1', title: 'Event', start: new Date(2026, 11, 1, 10).toISOString(), end: new Date(2026, 11, 1, 11).toISOString(), allDay: false, color: '', location: '',
  description: '', repeat: '', repeatUntil: null, skip: [], guests: [], inviteFrom: null, createdOn: '', modifiedOn: '', ...p,
})
const days = (list: { start: Date }[]) => list.map((o) => dayKey(o.start))

describe('days', () => {
  it('parses and prints local days, and refuses what is not one', () => {
    expect(dayKey(parseDay('2026-02-28')!)).toBe('2026-02-28')
    for (const bad of ['2026-02-30', '2026-2-3', 'tomorrow', '']) expect(parseDay(bad), bad).toBeNull()
  })
  it('weeks start on Sunday; a month page is 6 weeks from the week of the 1st', () => {
    expect(dayKey(startOfWeek(new Date(2026, 11, 17)))).toBe('2026-12-13')
    const g = monthGrid(new Date(2026, 11, 17))
    expect(g).toHaveLength(42)
    expect(dayKey(g[0]!)).toBe('2026-11-29')
    expect(dayKey(g[41]!)).toBe('2027-01-09')
  })
})

describe('occurrences', () => {
  const dec = new Date(2026, 11, 1), jan = new Date(2027, 0, 1)
  it('a one-off event is there when it overlaps the range', () => {
    expect(occurrences([ev({})], dec, jan)).toHaveLength(1)
    expect(occurrences([ev({})], new Date(2026, 11, 2), jan)).toHaveLength(0)
    // ends exactly where the range starts: not in it
    expect(occurrences([ev({})], new Date(2026, 11, 1, 11), jan)).toHaveLength(0)
  })
  it('daily, weekly and weekdays keep their time of day', () => {
    const d = occurrences([ev({ repeat: 'daily' })], dec, new Date(2026, 11, 8))
    expect(days(d)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07'])
    expect(d.every((o) => o.start.getHours() === 10 && o.end.getHours() === 11)).toBe(true)
    expect(days(occurrences([ev({ repeat: 'weekly' })], dec, jan))).toEqual(['2026-12-01', '2026-12-08', '2026-12-15', '2026-12-22', '2026-12-29'])
    // 1 Dec 2026 is a Tuesday: Saturday 5 and Sunday 6 are left out
    expect(days(occurrences([ev({ repeat: 'weekdays' })], dec, new Date(2026, 11, 8)))).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07'])
  })
  it('monthly on the 31st skips the months without one; yearly on 29 February comes every 4 years', () => {
    const m = occurrences([ev({ start: new Date(2027, 0, 31, 9).toISOString(), end: new Date(2027, 0, 31, 10).toISOString(), repeat: 'monthly' })], new Date(2027, 0, 1), new Date(2027, 6, 1))
    expect(days(m)).toEqual(['2027-01-31', '2027-03-31', '2027-05-31'])
    const y = occurrences([ev({ start: new Date(2028, 1, 29, 9).toISOString(), end: new Date(2028, 1, 29, 10).toISOString(), repeat: 'yearly' })], new Date(2028, 0, 1), new Date(2037, 0, 1))
    expect(days(y)).toEqual(['2028-02-29', '2032-02-29', '2036-02-29'])
  })
  it('a long series is read from where the range is, not from its start', () => {
    const old = ev({ start: new Date(2000, 0, 3, 8).toISOString(), end: new Date(2000, 0, 3, 9).toISOString(), repeat: 'daily' })
    const r = occurrences([old], new Date(2026, 11, 17), new Date(2026, 11, 19))
    expect(days(r)).toEqual(['2026-12-17', '2026-12-18'])
  })
  it('stops after its last day, and leaves out the occurrences skipped', () => {
    const e = ev({ repeat: 'daily', repeatUntil: '2026-12-03', skip: [new Date(2026, 11, 2, 10).toISOString()] })
    expect(days(occurrences([e], dec, jan))).toEqual(['2026-12-01', '2026-12-03'])
  })
  it('an all-day event of 3 days repeats as 3 whole days, and sits in the all-day row', () => {
    const e = ev({ allDay: true, start: new Date(2026, 11, 1).toISOString(), end: new Date(2026, 11, 4).toISOString(), repeat: 'weekly' })
    const r = occurrences([e], new Date(2026, 11, 7), new Date(2026, 11, 14))
    expect(r).toHaveLength(1)
    expect([dayKey(r[0]!.start), dayKey(r[0]!.end)]).toEqual(['2026-12-08', '2026-12-11'])
    expect(inAllDayRow(r[0]!)).toBe(true)
    expect(inAllDayRow(occurrences([ev({})], dec, jan)[0]!)).toBe(false)
  })
  it('sorts by start, all-day first', () => {
    const r = occurrences([ev({ id: 'timed' }), ev({ id: 'whole', allDay: true, start: new Date(2026, 11, 1).toISOString(), end: new Date(2026, 11, 2).toISOString() })], dec, jan)
    expect(r.map((o) => o.event.id)).toEqual(['whole', 'timed'])
  })
})

describe('events side by side', () => {
  const at = (h: number, m = 0) => new Date(2026, 11, 1, h, m)
  it('overlapping events share the width; one after another take it all', () => {
    const r = layoutDay([{ id: 'a', start: at(9), end: at(10) }, { id: 'b', start: at(9, 30), end: at(11) }, { id: 'c', start: at(12), end: at(13) }])
    const by = Object.fromEntries(r.map((p) => [p.item.id, [p.col, p.cols]]))
    expect(by).toEqual({ a: [0, 2], b: [1, 2], c: [0, 1] })
  })
  it('a free column is used again within a group', () => {
    const r = layoutDay([{ id: 'a', start: at(9), end: at(12) }, { id: 'b', start: at(9), end: at(10) }, { id: 'c', start: at(10), end: at(11) }])
    const by = Object.fromEntries(r.map((p) => [p.item.id, [p.col, p.cols]]))
    expect(by).toEqual({ a: [0, 2], b: [1, 2], c: [1, 2] })
  })
})

describe('bars across a week', () => {
  const week = new Date(2026, 11, 13)
  const d = (n: number) => addDays(week, n)
  it('a bar covers its days, clamped to the week; an end at midnight belongs to the day before', () => {
    const r = lanes([{ start: d(-2), end: d(2) }, { start: d(5), end: d(9) }], week)
    expect(r.map((l) => [l.startCol, l.span])).toEqual([[0, 2], [5, 2]])
  })
  it('bars that meet on a day take different lanes; the longer goes first', () => {
    const r = lanes([{ start: d(1), end: d(2) }, { start: d(1), end: d(4) }, { start: d(2), end: d(3) }], week)
    expect(r.map((l) => [l.startCol, l.span, l.lane])).toEqual([[1, 3, 0], [1, 1, 1], [2, 1, 1]])
  })
})

describe('repeat text', () => {
  it('reads as people say it', () => {
    const tue = new Date(2026, 11, 1, 10)
    expect(repeatText('', tue)).toBe('Does not repeat')
    expect(repeatText('weekly', tue)).toBe('Every week on Tuesday')
    expect(repeatText('monthly', tue)).toBe('Every month on day 1')
    expect(repeatText('daily', tue, '2027-01-15')).toBe('Every day, until 15 Jan 2027')
  })
})
