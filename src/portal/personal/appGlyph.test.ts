import { describe, expect, it } from 'vitest'
import { GLYPH_COLOR, glyphOf } from './appGlyph'
import { appColor } from './appColors'

describe('app glyphs', () => {
  it('guesses the kind from the name', () => {
    expect(glyphOf('Bills')).toBe('bill')
    expect(glyphOf('GST invoice')).toBe('bill')
    expect(glyphOf('Stock register')).toBe('stock')
    expect(glyphOf('Customers')).toBe('people')
    expect(glyphOf('Salon bookings')).toBe('calendar')
    expect(glyphOf('Daily expenses')).toBe('money')
    expect(glyphOf('Repair jobs')).toBe('tasks')
    expect(glyphOf('Shop')).toBe('shop')
    expect(glyphOf('Site diary')).toBe('notes')
  })
  it('falls back to a plain app', () => {
    expect(glyphOf('Untitled')).toBe('app')
    expect(glyphOf('')).toBe('app')
  })
  it('takes only colours the pages already have', () => {
    for (const key of Object.values(GLYPH_COLOR)) expect(appColor(key)).toBeDefined()
  })
})
