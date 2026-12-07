import { describe, expect, it } from 'vitest'
import { EMPTY_PROFILE, examplesFor, jobsFor, type BusinessProfile } from './business'
import { columnName } from './TodayHome'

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
