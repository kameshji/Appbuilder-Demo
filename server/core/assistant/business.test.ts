/** The business profile of the first-run questions (AI first, phase 1: docs/plan/ai-first-restructure.md). */
import { describe, expect, it } from 'vitest'
import { HttpError } from '../contracts.ts'
import { DEFAULTS, applyChange, businessOf, businessPrompt, effective } from './settings.ts'

const known = { tools: [], skills: [] }
const seal = (s: string) => `sealed:${s}`

describe('assistant settings: the business profile', () => {
  it('starts unanswered, at the Ask level', () => {
    expect(DEFAULTS.business).toEqual({ type: '', focus: [], language: '', level: 'ask', setupDone: false })
    expect(effective(undefined, known).business).toEqual(DEFAULTS.business)
  })
  it('is stored as a change like the other parts, and every value is checked when read', () => {
    const stored = applyChange({}, { business: { type: 'shop', focus: ['stock', 'stock', 'nonsense'], language: 'hinglish', level: 'build', setupDone: true } }, seal)
    expect(effective(stored, known).business).toEqual({ type: 'shop', focus: ['stock'], language: 'hinglish', level: 'build', setupDone: true })
    // a later change keeps what it does not name
    expect(effective(applyChange(stored, { business: { level: 'ask' } }, seal), known).business).toMatchObject({ type: 'shop', level: 'ask', setupDone: true })
    expect(businessOf({ type: 'spaceship', language: 'fr', level: 'admin', setupDone: 'yes' })).toEqual(DEFAULTS.business)
    expect(() => applyChange({}, { business: 'shop' }, seal)).toThrow(HttpError)
  })
  it('tells the model the business and the language in a line or two; nothing when unanswered', () => {
    expect(businessPrompt(DEFAULTS.business)).toBe('')
    const t = businessPrompt({ ...DEFAULTS.business, type: 'clinic', focus: ['appointments'], language: 'hinglish' })
    expect(t).toContain('runs a clinic and wants help first with: appointments')
    expect(t).toContain('plain business words')
    expect(t).toContain('Hinglish')
    expect(businessPrompt({ ...DEFAULTS.business, language: 'hi' })).toContain('Devanagari')
  })
})
