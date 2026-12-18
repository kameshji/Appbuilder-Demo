/** The business profile of the first-run questions (AI first, phase 1: docs/plan/ai-first-restructure.md). */
import { describe, expect, it } from 'vitest'
import { HttpError } from '../contracts.ts'
import { DEFAULTS, applyChange, businessOf, businessPrompt, effective } from './settings.ts'

const known = { tools: [], skills: [] }
const seal = (s: string) => `sealed:${s}`

describe('assistant settings: the business profile', () => {
  it('starts unanswered, at the Ask level', () => {
    expect(DEFAULTS.business).toEqual({ type: '', focus: [], language: '', level: 'ask', setupDone: false, guideDone: false, about: '', story: '', instructions: '' })
    expect(effective(undefined, known).business).toEqual(DEFAULTS.business)
  })
  it("the person's own texts: stored, sent to the model as theirs, and refused when too long", () => {
    const stored = applyChange({}, { business: { about: ' I am Asha. ', story: 'AC repair in Bhopal.', instructions: 'Answer in Hinglish.' } }, seal)
    const b = effective(stored, known).business
    expect(b).toMatchObject({ about: 'I am Asha.', story: 'AC repair in Bhopal.', instructions: 'Answer in Hinglish.' })
    const prompt = businessPrompt(b)
    expect(prompt).toContain('About the person, in their words:\nI am Asha.')
    expect(prompt).toContain('Their business, in their words:\nAC repair in Bhopal.')
    expect(prompt).toMatch(/standing instructions[^\n]*except where they would break the rules[^\n]*\nAnswer in Hinglish\./)
    expect(businessPrompt(DEFAULTS.business)).toBe('')
    expect(() => applyChange({}, { business: { about: 'x'.repeat(1501) } }, seal)).toThrow(/at most 1500/)
    expect(() => applyChange({}, { business: { story: 5 } }, seal)).toThrow(/must be text/)
  })
  it('is stored as a change like the other parts, and every value is checked when read', () => {
    const stored = applyChange({}, { business: { type: 'shop', focus: ['stock', 'stock', 'nonsense'], language: 'hinglish', level: 'build', setupDone: true } }, seal)
    expect(effective(stored, known).business).toEqual({ type: 'shop', focus: ['stock'], language: 'hinglish', level: 'build', setupDone: true, guideDone: false, about: '', story: '', instructions: '' })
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
