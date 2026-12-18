/** "kal 5 baje", "tomorrow 5pm", "friday": when a task is to be done (when.ts) */
import { describe, expect, it } from 'vitest'
import { parseWhen } from './when'

// Wednesday 16 December 2026, 14:00 local time
const NOW = new Date(2026, 11, 16, 14, 0)
const w = (t: string) => parseWhen(t, NOW)

describe('when a task is to be done', () => {
  it('a day: today, tomorrow, the day after, a weekday, a date', () => {
    expect(w('call Ravi kal')).toEqual({ text: 'call Ravi', date: '2026-12-17', time: null })
    expect(w('tomorrow pay rent')).toEqual({ text: 'pay rent', date: '2026-12-17', time: null })
    expect(w('parso GST file karna')).toEqual({ text: 'GST file karna', date: '2026-12-18', time: null })
    expect(w('aaj bank jaana')).toEqual({ text: 'bank jaana', date: '2026-12-16', time: null })
    expect(w('order stock on friday')).toEqual({ text: 'order stock', date: '2026-12-18', time: null })
    expect(w('meeting next wednesday')).toEqual({ text: 'meeting', date: '2026-12-23', time: null })
    expect(w('somvar ko supplier call')).toEqual({ text: 'supplier call', date: '2026-12-21', time: null })
    expect(w('renew licence 25 dec')).toEqual({ text: 'renew licence', date: '2026-12-25', time: null })
    expect(w('renew licence on jan 5')).toEqual({ text: 'renew licence', date: '2027-01-05', time: null })
    expect(w('pay 10/12')).toEqual({ text: 'pay', date: '2027-12-10', time: null })
    expect(w('pay 2026-12-31')).toEqual({ text: 'pay', date: '2026-12-31', time: null })
  })

  it('a time: am and pm, 24 hours, baje with a part of the day; 1 to 7 alone is the afternoon or evening', () => {
    expect(w('call Ravi kal 5 baje')).toEqual({ text: 'call Ravi', date: '2026-12-17', time: '17:00' })
    expect(w('kal subah 9 baje gym')).toEqual({ text: 'gym', date: '2026-12-17', time: '09:00' })
    expect(w('shaam 6 baje dukaan band')).toEqual({ text: 'dukaan band', date: '2026-12-16', time: '18:00' })
    expect(w('tomorrow 5pm call')).toEqual({ text: 'call', date: '2026-12-17', time: '17:00' })
    expect(w('friday at 10:30 am meeting')).toEqual({ text: 'meeting', date: '2026-12-18', time: '10:30' })
    expect(w('send report 17:45')).toEqual({ text: 'send report', date: '2026-12-16', time: '17:45' })
    expect(w('call mom at 11')).toEqual({ text: 'call mom', date: '2026-12-17', time: '11:00' })
    expect(w('raat 9 baje dawai')).toEqual({ text: 'dawai', date: '2026-12-16', time: '21:00' })
    expect(w('12am backup')).toEqual({ text: 'backup', date: '2026-12-17', time: '00:00' })
  })

  it('no day or time: the text as it is', () => {
    expect(w('buy 2 kg sugar')).toEqual({ text: 'buy 2 kg sugar', date: null, time: null })
    expect(w('  plan the week  ')).toEqual({ text: 'plan the week', date: null, time: null })
    expect(w('call 31/02')).toEqual({ text: 'call 31/02', date: null, time: null })
  })
})
