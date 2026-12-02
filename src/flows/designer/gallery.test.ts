import { describe, expect, it } from 'vitest'
import { TEMPLATES, galleryTemplates } from './Gallery'

describe('the "New flow" gallery', () => {
  it('offers every flow template in the suite and none in PA Studio (no built-in templates for now)', () => {
    expect(TEMPLATES.length).toBeGreaterThan(0)
    expect(galleryTemplates(false)).toBe(TEMPLATES)
    expect(galleryTemplates(true)).toEqual([])
  })
})
