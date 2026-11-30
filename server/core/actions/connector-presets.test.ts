/** The connection presets of the portal (src/portal/connectorPresets.ts) pass the HTTP connector's own checks. */
import { describe, expect, it } from 'vitest'
import { checkCustomAction, checkHttpSettings } from './http.ts'
import { CONNECTOR_PRESETS, presetActionDef, urlFromKey } from '../../../src/portal/connectorPresets.ts'

describe('connector presets against the HTTP connector', () => {
  it.each(CONNECTOR_PRESETS.filter((p) => p.connector === 'http').map((p) => [p.key, p] as const))('%s: settings and ready actions are accepted', (_k, p) => {
    const base = p.settings.baseUrl ?? (p.secret.kind === 'url' ? urlFromKey(p, 'https://example.invalid/x').baseUrl : p.ownAddress ?? '')
    const st: Record<string, string> = { ...p.settings, baseUrl: base }
    if (p.secret.kind === 'url') st.allowedHosts = `${st.allowedHosts}, example.invalid`
    // what the person types next to the key: the user name of basic sign-in, the OAuth client id
    if (p.settings.authMode === 'basic') st.username ||= 'typed-by-the-person'
    if (p.settings.authMode === 'oauth2cc') st.clientId = 'typed-by-the-person'
    expect(checkHttpSettings(st, undefined)).toEqual([])
    expect(st.allowPrivateNetwork).toBeUndefined()
    for (const a of p.actions ?? []) expect(checkCustomAction(presetActionDef(a)).problems).toEqual([])
  })

  it('a pasted key makes a base address the connector accepts', () => {
    const tg = CONNECTOR_PRESETS.find((p) => p.key === 'telegram-bot')!
    const u = urlFromKey(tg, '123456:not-a-real-token')
    expect(checkHttpSettings({ ...tg.settings, ...u }, undefined)).toEqual([])
  })
})
