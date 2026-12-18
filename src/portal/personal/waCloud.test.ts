import { afterEach, describe, expect, it, vi } from 'vitest'
import { approveDraft, fillTemplate, windowWords, type WaDraft } from './waCloud'

const draft: WaDraft = { id: 'wad_1', to: '+910000000002', kind: 'text', preview: 'Ji, abhi bhejta hoon.', cost: 'A reply inside the 24-hour window.', customer: 'Ramesh', expiresAt: '' }
const g = globalThis as unknown as { window?: Record<string, unknown> }

describe('WhatsApp Business (official API) in the page', () => {
  afterEach(() => { delete g.window })

  it('the desktop shell asks with its own dialog; the page dialog is not used', async () => {
    const call = vi.fn(async () => ({ ok: true, approved: true }))
    g.window = { appbuilderDesktop: { browser: { call } } }
    const page = vi.fn(async () => false)
    expect(await approveDraft(draft, page)).toBe(true)
    expect(call).toHaveBeenCalledWith('approveSend', { to: '+910000000002', customer: 'Ramesh', kind: 'text', preview: 'Ji, abhi bhejta hoon.', cost: draft.cost })
    expect(page).not.toHaveBeenCalled()
  })
  it('a shell No is a No; anything but an explicit yes sends nothing', async () => {
    g.window = { appbuilderDesktop: { browser: { call: async () => ({ ok: true, approved: false }) } } }
    expect(await approveDraft(draft, async () => true)).toBe(false)
    g.window = { appbuilderDesktop: { browser: { call: async () => ({ ok: true }) } } }
    expect(await approveDraft(draft, async () => true)).toBe(false)
  })
  it('outside the desktop app (or an older shell) the page asks', async () => {
    g.window = {}
    expect(await approveDraft(draft, async () => true)).toBe(true)
    g.window = { appbuilderDesktop: { browser: { call: async () => ({ ok: false, problem: 'Unknown call' }) } } }
    expect(await approveDraft(draft, async () => false)).toBe(false)
  })
  it('the 24-hour window in words', () => {
    const now = Date.UTC(2026, 11, 18, 10, 0)
    expect(windowWords(new Date(now + 3 * 3600_000 + 5 * 60_000).toISOString(), now)).toBe('You can reply freely for 3 h 5 min more.')
    expect(windowWords(null, now)).toMatch(/only an approved template/)
    expect(windowWords(new Date(now - 1).toISOString(), now)).toMatch(/only an approved template/)
  })
  it('a template shows the values typed so far', () => {
    expect(fillTemplate('Namaste {{1}}, Rs {{2}} is due.', ['Ramesh', ' '])).toBe('Namaste Ramesh, Rs {{2}} is due.')
  })
})
