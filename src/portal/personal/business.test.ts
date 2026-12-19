import { describe, expect, it } from 'vitest'
import { EMPTY_PROFILE, examplesFor, jobsFor, type BusinessProfile } from './business'
import { columnName, dueToday, waitingChats, waitingLine } from './TodayHome'
import type { TaskItem } from '@/platform/collab-api'

const p = (o: Partial<BusinessProfile>): BusinessProfile => ({ ...EMPTY_PROFILE, ...o })

describe('Today: jobs for the business (AI first, phase 1)', () => {
  it('a shop gets stock, bills and customers, then a daily job the assistant does', () => {
    const jobs = jobsFor(p({ type: 'shop' }))
    expect(jobs.map((j) => j.id)).toEqual(['kit-stock', 'kit-bills', 'kit-customers', 'today'])
    expect(jobs.at(-1)!.kind).toBe('ask')
  })
  it('the chosen focus comes first; a list the person already has is left out', () => {
    expect(jobsFor(p({ type: 'shop', focus: ['staff'] })).map((j) => j.id)).toEqual(['kit-staff', 'kit-stock', 'kit-bills', 'today'])
    expect(jobsFor(p({ type: 'shop' }), ['stock', 'Bills']).map((j) => j.id)).toEqual(['kit-customers', 'today', 'remember'])
  })
  it('rentals and delivery rounds are offered their ready-made app, unless it is already there', () => {
    expect(jobsFor(p({ type: 'rentals' }))[0]).toMatchObject({ kind: 'sample', sample: 'rentals' })
    expect(jobsFor(p({ type: 'delivery' }))[0]).toMatchObject({ kind: 'sample', sample: 'daily-rounds' })
    expect(jobsFor(p({ type: 'rentals' }), ['Rentals']).some((j) => j.kind === 'sample')).toBe(false)
  })
  it('nothing answered still gives useful jobs; the ask jobs and examples use the chosen language', () => {
    expect(jobsFor(EMPTY_PROFILE).length).toBe(4)
    const hinglish = jobsFor(p({ language: 'hinglish' }), ['customers', 'bills', 'stock'])
    expect(hinglish[0]).toMatchObject({ kind: 'ask', ask: 'Aaj mujhe kya kya karna hai?' })
    expect(examplesFor(p({ language: 'hi' }))[0]).toBe('आज क्या-क्या करना है?')
    expect(examplesFor(EMPTY_PROFILE)[0]).toBe('What do I have to do today?')
  })
  it('every kit column becomes a safe column name', () => {
    expect(columnName('Buy more at')).toBe('Buy_more_at')
    expect(columnName('Next follow-up')).toBe('Next_follow_up')
    expect(columnName('  ')).toBe('Column')
  })
})

describe('Today: due today and late, from real tasks', () => {
  const now = new Date(2026, 11, 7, 15, 0)
  const t = (id: string, DueOn: string | null, Status = 'Open', Type = 'Task') => ({ id, Subject: id, Type, Status, Priority: null, DueOn, AssignedTo: null, AssignedTeam: null }) as unknown as TaskItem
  it('open tasks due by tonight, late first; done ones, later ones and notes are left out', () => {
    const local = (d: number, h: number) => new Date(2026, 11, d, h, 0).toISOString()
    const r = dueToday([
      t('tomorrow', local(8, 10)), t('today 5pm', local(7, 17)), t('late', local(5, 9)), t('done', local(7, 9), 'Done'),
      t('no date', null), t('a note', local(7, 9), 'Open', 'Note'), t('dated today', '2026-12-07T00:00:00.000Z'),
    ], now)
    expect(r.map((x) => [x.item.id, x.overdue])).toEqual([['late', true], ['dated today', false], ['today 5pm', false]])
  })
})

describe('Waiting for your OK on Today', () => {
  it('counts the chats that stop at an OK or a question, newest first as listed', () => {
    const list = waitingChats([
      { id: 'a', title: 'Rent reminder', waiting: 'approve' },
      { id: 'b', title: 'Hello', waiting: '' },
      { id: 'c', title: 'Review day', waiting: 'answer' },
      { id: 'd', title: 'Old chat' },
    ])
    expect(list.map((c) => c.id)).toEqual(['a', 'c'])
    expect(waitingLine(list)).toBe('"Rent reminder" and 1 more')
    expect(waitingLine([list[1]!])).toBe('A question in "Review day"')
    expect(waitingLine([])).toBe('Nothing waiting for you')
  })
})