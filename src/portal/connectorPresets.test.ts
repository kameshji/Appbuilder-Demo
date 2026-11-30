import { describe, expect, it } from 'vitest'
import { CONNECTOR_PRESETS, PRESET_CATEGORIES, PRESET_CONNECTORS, presetSecretHeaders, searchPresets, urlFromKey, findPreset } from './connectorPresets'

const isHttps = (u: string) => { try { return new URL(u).protocol === 'https:' } catch { return false } }
/** settings names that hold a secret in the HTTP connector: presets must never carry them */
const SECRET_SETTING = /^(apiKey|token|password|clientSecret|secret|accessToken|appSecret|verifyToken)$/i
/** looks like a real key: long runs of letters and digits, or well-known key prefixes */
const KEYISH = /(sk-[A-Za-z0-9]{8,}|sk_(live|test)_[A-Za-z0-9]{4,}|rzp_(live|test)_[A-Za-z0-9]{4,}|ghp_[A-Za-z0-9]{8,}|xox[bpa]-|AIza[0-9A-Za-z_-]{10,}|[A-Za-z0-9]{32,})/

describe('connector presets', () => {
  it('has unique keys and the services asked for', () => {
    const keys = CONNECTOR_PRESETS.map((p) => p.key)
    expect(new Set(keys).size).toBe(keys.length)
    for (const k of ['openai', 'anthropic', 'gemini', 'ollama', 'groq', 'mistral', 'slack-webhook', 'teams-webhook', 'discord-webhook', 'telegram-bot', 'whatsapp',
      'smtp-gmail', 'smtp-outlook', 'smtp-zoho', 'sendgrid', 'brevo', 'mailgun', 'resend', 'razorpay', 'stripe', 'paypal', 'google-sheets', 'notion', 'airtable',
      'trello', 'todoist', 'github', 'gitlab', 'rest-bearer', 'rest-apikey', 'hubspot', 'zoho-crm', 'shopify', 'woocommerce', 'twilio', 'dropbox']) expect(keys).toContain(k)
  })

  it.each(CONNECTOR_PRESETS.map((p) => [p.key, p] as const))('%s: known type and category, https base, links, no secrets', (_k, p) => {
    expect(PRESET_CONNECTORS).toContain(p.connector)
    expect(PRESET_CATEGORIES.map((c) => c.key)).toContain(p.category)
    expect(p.name.trim()).not.toBe('')
    expect(p.description.trim()).not.toBe('')
    expect(isHttps(p.keyUrl)).toBe(true)
    expect(isHttps(p.docsUrl)).toBe(true)
    // never a secret, never the private-network switch
    for (const [k, v] of Object.entries(p.settings)) {
      expect(SECRET_SETTING.test(k)).toBe(false)
      expect(KEYISH.test(v)).toBe(false)
    }
    expect(p.settings.allowPrivateNetwork).toBeUndefined()
    expect(JSON.stringify(p)).not.toMatch(/sk-[A-Za-z0-9]{8,}|sk_(live|test)_[A-Za-z0-9]|rzp_(live|test)_[A-Za-z0-9]{6,}|ghp_[A-Za-z0-9]{8,}/)
    if (p.connector !== 'http') return
    const base = p.settings.baseUrl
    if (p.key === 'ollama') {
      expect(base).toBe('http://127.0.0.1:11434')
      expect(p.note).toMatch(/Allow private network addresses/)
    } else if (p.secret.kind === 'url') {
      expect(base).toBeUndefined() // made from the pasted key
      expect(p.settings.allowedHosts).toBeTruthy()
    } else if (p.ownAddress) {
      expect(base).toBeUndefined()
      expect(isHttps(p.ownAddress)).toBe(true)
    } else {
      expect(isHttps(base ?? '')).toBe(true)
    }
  })

  it('makes the address from a key in the address and narrows the allowed hosts', () => {
    const tg = findPreset('telegram-bot')!
    expect(urlFromKey(tg, ' 123:abc ')).toEqual({ baseUrl: 'https://api.telegram.org/bot123:abc', allowedHosts: 'api.telegram.org' })
    const teams = findPreset('teams-webhook')!
    expect(urlFromKey(teams, 'https://contoso.webhook.office.com/webhookb2/x').allowedHosts).toBe('contoso.webhook.office.com')
    // another host keeps the preset's list (the server then refuses the base address)
    expect(urlFromKey(teams, 'https://evil.example.com/x').allowedHosts).toBe(teams.settings.allowedHosts)
  })

  it('puts a header key after its prefix', () => {
    expect(presetSecretHeaders(findPreset('zoho-crm')!, ' t0k ')).toEqual({ Authorization: 'Zoho-oauthtoken t0k' })
    expect(presetSecretHeaders(findPreset('zoho-crm')!, ' ')).toBeUndefined()
    expect(presetSecretHeaders(findPreset('openai')!, 'x')).toBeUndefined()
  })

  it('searches by name and category', () => {
    expect(searchPresets('claude').map((p) => p.key)).toEqual(['anthropic'])
    expect(searchPresets('payments').map((p) => p.key)).toEqual(['razorpay', 'stripe', 'paypal'])
    expect(searchPresets('').length).toBe(CONNECTOR_PRESETS.length)
  })
})
