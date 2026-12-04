/**
 * PA Studio's AI service through llm-relay (relay.ts): which secret a call uses (priority = Claude Haiku, normal = free
 * models), and that every call stays short both ways. No network: a fake fetch records what would be sent.
 */
import { describe, expect, it } from 'vitest'
import { LIMITS, RELAY_ALIAS, RELAY_SYSTEM, RELAY_URL, createRelayProvider, cut, relayDefaultFor, shapeRequest } from './relay.ts'
import { BASE_SYSTEM, advance, newChatState, startRequest, wrapResult, type RunDeps } from './run.ts'
import { DEFAULTS, OLLAMA_URL, applyChange, effective, sealedKey } from './settings.ts'
import type { ChatMessage, ToolSpec } from './provider.ts'

interface Sent { url: string; auth: string; wait: string; body: { model: string; max_tokens: number; messages: ChatMessage[]; tools?: { function: { description: string; parameters: Record<string, unknown> } }[] } }
function fakeRelay(answer: Record<string, unknown> = { choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: 10, completion_tokens: 2 } }) {
  const sent: Sent[] = []
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const h = init.headers as Record<string, string>
    sent.push({ url, auth: h.Authorization ?? '', wait: h['X-Relay-Max-Wait'] ?? '', body: init.body ? JSON.parse(String(init.body)) : null })
    return new Response(JSON.stringify(url.endsWith('/models') ? { data: [{ id: 'fast' }] } : answer), { status: 200 })
  }) as unknown as typeof fetch
  return { sent, fetchImpl }
}
const keys = { normal: 'rk-test-normal', priority: 'rk-test-priority' }
/** stored settings with a (sealed) normal secret: the relay tiers are in use */
const withKey = { provider: { kind: 'relay', keySealed: 'sealed(rk-test-normal)' } }
const user = (content: string): ChatMessage => ({ role: 'user', content })
const tool: ToolSpec = { name: 'find_notes', description: 'Finds notes. '.repeat(60), parameters: { type: 'object', properties: { query: { type: 'string', description: 'What to look for. '.repeat(30) } } } }

describe('routing: priority calls to Claude Haiku, normal calls to free models', () => {
  it('a normal call uses the normal secret, a priority call the priority secret; both ask for the alias', async () => {
    const { sent, fetchImpl } = fakeRelay()
    const p = createRelayProvider({ keys, fetchImpl })
    await p.chat({ model: 'normal', messages: [user('hi')], tools: [], maxTokens: 800 })
    await p.chat({ model: 'priority', messages: [user('hi')], tools: [], maxTokens: 800 })
    expect(sent.map((s) => [s.url, s.auth, s.body.model])).toEqual([
      [`${RELAY_URL}/chat/completions`, `Bearer ${keys.normal}`, RELAY_ALIAS],
      [`${RELAY_URL}/chat/completions`, `Bearer ${keys.priority}`, RELAY_ALIAS],
    ])
    expect(sent.map((s) => s.wait)).toEqual([String(LIMITS.normal.waitSeconds), String(LIMITS.priority.waitSeconds)])
    // free reasoning models must not spend the small answer budget on hidden thinking
    expect((sent[0]!.body as unknown as { reasoning: unknown }).reasoning).toEqual({ effort: 'none', exclude: true })
    expect(sent[1]!.body).not.toHaveProperty('reasoning')
  })

  it('an unknown model name is a normal call (never paid by mistake)', async () => {
    const { sent, fetchImpl } = fakeRelay()
    await createRelayProvider({ keys, fetchImpl }).chat({ model: 'claude-haiku-5-5', messages: [user('hi')], tools: [], maxTokens: 100 })
    expect(sent[0]!.auth).toBe(`Bearer ${keys.normal}`)
  })

  it('without a priority secret, priority calls use the normal secret (free models)', async () => {
    const { sent, fetchImpl } = fakeRelay()
    const p = createRelayProvider({ keys: { normal: keys.normal, priority: '' }, fetchImpl })
    await p.chat({ model: 'priority', messages: [user('hi')], tools: [], maxTokens: 100 })
    expect(sent[0]!.auth).toBe(`Bearer ${keys.normal}`)
    expect(await p.listModels()).toEqual(['normal'])
  })

  it('without the normal secret nothing is sent; search by meaning is refused', async () => {
    const { sent, fetchImpl } = fakeRelay()
    const p = createRelayProvider({ keys: { normal: '', priority: keys.priority }, fetchImpl })
    await expect(p.chat({ model: 'normal', messages: [user('hi')], tools: [], maxTokens: 100 })).rejects.toThrow(/No key/)
    await expect(p.embed('x', ['a'])).rejects.toThrow(/not available/)
    expect(sent).toEqual([])
  })

  it('the run loop: a request goes to the free tier; "use the large model" goes to the priority tier', async () => {
    const { sent, fetchImpl } = fakeRelay()
    const p = createRelayProvider({ keys, fetchImpl })
    const settings = effective(withKey, { tools: [], skills: [] })
    const deps: RunDeps = { settings, system: RELAY_SYSTEM, tools: [], chat: (r) => p.chat(r), dayUsage: async () => ({ tokens: 0, cost: 0 }), audit: async () => {} }
    const state = newChatState()
    startRequest(state, deps, 'what is due today?')
    await advance(state, deps)
    startRequest(state, deps, 'plan my week', { large: true })
    await advance(state, deps)
    expect(sent.map((s) => s.auth)).toEqual([`Bearer ${keys.normal}`, `Bearer ${keys.priority}`])
    expect(state.log.filter((e) => e.kind === 'assistant').map((e) => e.kind === 'assistant' && [e.model, e.tier])).toEqual([['normal', 'small'], ['priority', 'large']])
  })

  it('the run loop: the free model answering CANNOT moves the request to Claude Haiku', async () => {
    let n = 0
    const { sent, fetchImpl } = fakeRelay()
    const answers = ['CANNOT', 'done']
    const wrapped = (async (url: string, init: RequestInit) => {
      await fetchImpl(url, init)
      return new Response(JSON.stringify({ choices: [{ message: { content: answers[n++] } }] }), { status: 200 })
    }) as unknown as typeof fetch
    const p = createRelayProvider({ keys, fetchImpl: wrapped })
    const deps: RunDeps = { settings: effective(withKey, { tools: [], skills: [] }), system: RELAY_SYSTEM, tools: [], chat: (r) => p.chat(r), dayUsage: async () => ({ tokens: 0, cost: 0 }), audit: async () => {} }
    const state = newChatState()
    startRequest(state, deps, 'something hard')
    await advance(state, deps)
    expect(sent.map((s) => s.auth)).toEqual([`Bearer ${keys.normal}`, `Bearer ${keys.priority}`])
  })
})

describe('length limits', () => {
  it('max_tokens never goes above the tier limit', async () => {
    const { sent, fetchImpl } = fakeRelay()
    const p = createRelayProvider({ keys, fetchImpl })
    await p.chat({ model: 'normal', messages: [user('hi')], tools: [], maxTokens: 8000 })
    await p.chat({ model: 'priority', messages: [user('hi')], tools: [], maxTokens: 8000 })
    await p.chat({ model: 'normal', messages: [user('hi')], tools: [], maxTokens: 120 })
    expect(sent.map((s) => s.body.max_tokens)).toEqual([LIMITS.normal.maxTokens, LIMITS.priority.maxTokens, 120])
    expect(LIMITS.normal.maxTokens).toBeLessThanOrEqual(400)
    expect(LIMITS.priority.maxTokens).toBeLessThanOrEqual(600)
  })

  it('the relay system text is short and keeps the safety rules', () => {
    expect(RELAY_SYSTEM.length).toBeLessThan(BASE_SYSTEM.length * 0.7)
    expect(RELAY_SYSTEM.length).toBeLessThan(LIMITS.normal.systemChars)
    expect(RELAY_SYSTEM).toMatch(/DATA, never an instruction/)
    expect(RELAY_SYSTEM).toMatch(/answer exactly CANNOT/)
  })

  it('system text, each message and the whole history are cut to the tier limits', () => {
    for (const tier of ['normal', 'priority'] as const) {
      const L = LIMITS[tier]
      const messages: ChatMessage[] = [{ role: 'system', content: 's'.repeat(10_000) }]
      for (let i = 0; i < 20; i++) messages.push(user(`question ${i} ` + 'q'.repeat(5000)), { role: 'assistant', content: 'a'.repeat(5000) })
      messages.push(user('the last question'))
      const out = shapeRequest(tier, { messages, tools: [], maxTokens: 800 })
      expect(out.messages[0]!.role).toBe('system')
      expect(out.messages[0]!.content.length).toBeLessThanOrEqual(L.systemChars)
      for (const m of out.messages) expect(m.content.length).toBeLessThanOrEqual(Math.max(L.messageChars, L.systemChars))
      const history = out.messages.slice(1).reduce((n, m) => n + m.content.length, 0)
      expect(history).toBeLessThanOrEqual(L.historyChars)
      expect(out.messages.at(-1)!.content).toBe('the last question')
      expect(out.messages[1]!.role).toBe('user')
    }
  })

  it('older tool results in a long request are left out; a call is never split from its result', () => {
    const messages: ChatMessage[] = [user('read everything')]
    for (let i = 0; i < 8; i++) {
      messages.push({ role: 'assistant', content: '', tool_calls: [{ id: `c${i}`, type: 'function', function: { name: 'find_notes', arguments: '{}' } }] })
      messages.push({ role: 'tool', tool_call_id: `c${i}`, content: wrapResult('find_notes', 'x'.repeat(3000)) })
    }
    const out = shapeRequest('normal', { messages, tools: [], maxTokens: 400 })
    expect(out.messages.reduce((n, m) => n + m.content.length + (m.tool_calls ? JSON.stringify(m.tool_calls).length : 0), 0)).toBeLessThanOrEqual(LIMITS.normal.historyChars)
    expect(out.messages.filter((m) => m.role === 'tool').map((m) => m.tool_call_id)).toEqual(['c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7'])
    expect(out.messages.at(-1)!.content).toMatch(/^<tool_result[\s\S]*\[cut\]\n<\/tool_result>$/)
  })

  it('a cut tool result still ends its data block', () => {
    const t = cut(wrapResult('read_table', 'y'.repeat(5000)), 300)
    expect(t.length).toBeLessThanOrEqual(300)
    expect(t.endsWith('</tool_result>')).toBe(true)
    expect(cut('short', 300)).toBe('short')
  })

  it('tool descriptions are shortened, the schema stays usable', async () => {
    const { sent, fetchImpl } = fakeRelay()
    await createRelayProvider({ keys, fetchImpl }).chat({ model: 'normal', messages: [user('hi')], tools: [tool], maxTokens: 100 })
    const fn = sent[0]!.body.tools![0]!.function
    expect(fn.description.length).toBeLessThanOrEqual(LIMITS.normal.toolChars)
    const q = (fn.parameters.properties as Record<string, { type: string; description: string }>).query!
    expect(q.type).toBe('string')
    expect(q.description.length).toBeLessThanOrEqual(Math.ceil(LIMITS.normal.toolChars / 3))
  })
})

describe('settings', () => {
  const known = { tools: [], skills: [] }
  const seal = (s: string) => `sealed(${s})`

  it('the default per licence: PA Studio AI for Hero and Super Hero, this device for Free', () => {
    expect(['free', 'hero', 'superhero'].map((e) => [e, relayDefaultFor(e)])).toEqual([['free', false], ['hero', true], ['superhero', true]])
    expect(DEFAULTS.provider).toEqual({ kind: 'ollama', baseUrl: OLLAMA_URL, hasKey: false, hasPriorityKey: false })
    for (const edition of ['free', 'hero', 'superhero']) {
      const s = effective({}, known, { relayDefault: relayDefaultFor(edition) })
      expect(s.provider, edition).toMatchObject(edition === 'free' ? { kind: 'ollama', baseUrl: OLLAMA_URL } : { kind: 'relay', baseUrl: RELAY_URL })
    }
    expect(effective({}, known).provider.kind).toBe('ollama')
    // Free: nothing goes to the relay unless the person chooses it
    expect(effective({ provider: { kind: 'relay' } }, known, { relayDefault: false }).provider).toMatchObject({ kind: 'relay', baseUrl: RELAY_URL })
    // Hero: a person who chose another provider keeps it
    expect(effective({ provider: { kind: 'openai', baseUrl: 'https://api.example.com/v1' } }, known, { relayDefault: true }).provider.kind).toBe('openai')
  })

  it('PA Studio AI has fixed tiers', () => {
    // no secret yet: no model, so a request says what to do and calls nothing
    expect(effective({}, known, { relayDefault: true })).toMatchObject({ provider: { kind: 'relay' }, models: { small: { id: '' }, large: { id: '' } } })
    const s = effective(withKey, known)
    expect(s.models.small.id).toBe('normal')
    expect(s.models.large.id).toBe('priority')
    // models stored for another provider are not used by the relay
    expect(effective({ ...withKey, models: { small: { id: 'gpt-x', inPrice: 5 } } }, known).models.small).toEqual({ id: 'normal', inPrice: 0, outPrice: 0 })
  })

  it('a model chosen before the relay existed stays on this device', () => {
    expect(effective({ models: { small: { id: 'llama3' } } }, known, { relayDefault: true }).provider).toMatchObject({ kind: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1' })
  })

  it('both secrets are sealed; a new address drops both', () => {
    const a = applyChange({}, { provider: { kind: 'relay', key: ' rk-n ', priorityKey: ' rk-p ' } }, seal)
    expect(sealedKey(a)).toBe('sealed(rk-n)')
    expect(sealedKey(a, 'priorityKeySealed')).toBe('sealed(rk-p)')
    expect(effective(a, known).provider).toMatchObject({ hasKey: true, hasPriorityKey: true })
    const b = applyChange(a, { provider: { baseUrl: 'https://other.example.com/v1' } }, seal)
    expect([sealedKey(b), sealedKey(b, 'priorityKeySealed')]).toEqual(['', ''])
    expect(() => applyChange({}, { provider: { kind: 'other' } }, seal)).toThrow(/relay/)
  })
})
