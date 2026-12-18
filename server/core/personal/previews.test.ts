/** PA Studio: held features (previews.ts) are off for end users and on only where PA_PREVIEWS names them */
import { describe, expect, it } from 'vitest'
import { HELD, featureOn, previewsOn } from './previews.ts'

describe('held features', () => {
  it('WhatsApp Business is held, so it is off unless PA_PREVIEWS names it', () => {
    expect(HELD).toContain('whatsapp-business')
    expect(featureOn('whatsapp-business', {})).toBe(false)
    expect(featureOn('whatsapp-business', { PA_PREVIEWS: 'something-else' })).toBe(false)
    expect(featureOn('whatsapp-business', { PA_PREVIEWS: ' whatsapp-business , x' })).toBe(true)
    expect(previewsOn({})).toEqual([])
    expect(previewsOn({ PA_PREVIEWS: 'whatsapp-business' })).toEqual(['whatsapp-business'])
  })
  it('a feature that is not held is simply on', () => {
    expect(featureOn('mail', {})).toBe(true)
  })
})
