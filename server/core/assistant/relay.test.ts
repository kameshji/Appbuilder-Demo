/**
 * PA Studio's AI service through llm-relay (relay.ts): which secret a call uses (priority = Claude Haiku, normal = free
 * models), and that every call stays short both ways. No network: a fake fetch records what would be sent.
 */
import { describe, expect, it } from 'vitest'
import { LIMITS, RELAY_ALIAS, RELAY_SYSTEM, RELAY_URL, createRelayProvider, cut, relayDefaultFor, shapeRequest } from './relay.ts'
import { BASE_SYSTEM, advance, newChatState, startRequest, wrapResult, type RunDeps, type ToolDef } from './run.ts'
import { TEXT_MODE_RULE } from './toolcall.ts'
import { DEFAULTS, OLLAMA_URL, PROFILE_LIMITS, applyChange, effective, sealedKey } from './settings.ts'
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
    // room for a JSON answer with a full table, never unbounded
    expect(LIMITS.normal.maxTokens).toBeGreaterThanOrEqual(1500)
    expect(LIMITS.priority.maxTokens).toBeLessThanOrEqual(4000)
  })

  it('the relay system text is short and keeps the safety rules', () => {
    expect(RELAY_SYSTEM.length).toBeLessThan(BASE_SYSTEM.length * 0.7)
    expect(RELAY_SYSTEM.length).toBeLessThan(LIMITS.normal.systemChars)
    // the person's own texts at their longest fit after the rules, on both tiers
    const own = PROFILE_LIMITS.about + PROFILE_LIMITS.story + PROFILE_LIMITS.instructions
    for (const t of ['normal', 'priority'] as const) expect(LIMITS[t].systemChars).toBeGreaterThanOrEqual(RELAY_SYSTEM.length + own + 500)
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
    await createRelayProvider({ keys, fetchImpl }).chat({ model: 'priority', messages: [user('hi')], tools: [tool], maxTokens: 100 })
    const fn = sent[0]!.body.tools![0]!.function
    expect(fn.description.length).toBeLessThanOrEqual(LIMITS.priority.toolChars)
    const q = (fn.parameters.properties as Record<string, { type: string; description: string }>).query!
    expect(q.type).toBe('string')
    expect(q.description.length).toBeLessThanOrEqual(Math.ceil(LIMITS.priority.toolChars / 3))
  })
})

describe('how tools are sent: JSON text on the free tier, native on Claude Haiku', () => {
  it('a normal call sends the tools as short text lines, no tools field; a priority call sends native tools', async () => {
    const { sent, fetchImpl } = fakeRelay()
    const p = createRelayProvider({ keys, fetchImpl })
    const msgs = [{ role: 'system' as const, content: RELAY_SYSTEM }, user('find my notes on milk')]
    await p.chat({ model: 'normal', messages: msgs, tools: [tool], maxTokens: 400 })
    await p.chat({ model: 'priority', messages: msgs, tools: [tool], maxTokens: 400 })
    const [normal, priority] = sent
    expect(normal!.body.tools).toBeUndefined()
    const sys = normal!.body.messages[0]!.content
    expect(sys).toContain(TEXT_MODE_RULE)
    expect(sys).toMatch(/^- find_notes\(query\?: string\) - Finds notes\./m)
    // the description in the line is cut to the tier limit too
    expect(sys.split('\n').find((l) => l.startsWith('- find_notes'))!.length).toBeLessThan(LIMITS.normal.toolChars + 40)
    expect(priority!.body.tools).toHaveLength(1)
    expect(priority!.body.messages[0]!.content).not.toContain(TEXT_MODE_RULE)
  })

  it('a normal call without tools is sent as it is', async () => {
    const { sent, fetchImpl } = fakeRelay()
    await createRelayProvider({ keys, fetchImpl }).chat({ model: 'normal', messages: [{ role: 'system', content: RELAY_SYSTEM }, user('hi')], tools: [], maxTokens: 100 })
    expect(sent[0]!.body.messages[0]!.content).toBe(RELAY_SYSTEM)
  })

  /** the run loop on the relay: each call's answer from `answers`, in order; what was sent is kept */
  function relayWorld(answers: Record<string, unknown>[]) {
    const ran: string[] = []
    const sent: Sent[] = []
    const fetchImpl = (async (url: string, init: RequestInit) => {
      const h = init.headers as Record<string, string>
      sent.push({ url, auth: h.Authorization ?? '', wait: '', body: JSON.parse(String(init.body)) })
      const message = answers.shift()
      return new Response(JSON.stringify(message ? { choices: [{ message }] } : { error: 'no more answers' }), { status: message ? 200 : 500 })
    }) as unknown as typeof fetch
    const tools: ToolDef[] = [{
      name: 'search_notes', title: 'Search notes', class: 'read', description: 'Search the notes by words.',
      parameters: { type: 'object', properties: { query: { type: 'string', maxLength: 50 } }, required: ['query'], additionalProperties: false },
      run: async (a) => { ran.push(JSON.stringify(a)); return ['milk, 2 l'] },
    }]
    const p = createRelayProvider({ keys, fetchImpl })
    const deps: RunDeps = { settings: effective(withKey, { tools: [{ name: 'search_notes', write: false }], skills: [] }), system: RELAY_SYSTEM, tools, chat: (r) => p.chat(r), dayUsage: async () => ({ tokens: 0, cost: 0 }), audit: async () => {} }
    const state = newChatState()
    return { sent, ran, state, ask: async (text: string) => { startRequest(state, deps, text); await advance(state, deps) } }
  }

  it('the free model answers with JSON text: the tool runs, and the next call carries the call and its result as plain messages', async () => {
    const w = relayWorld([{ content: '{"tool": "search_notes", "args": {"query": "milk"}}' }, { content: 'You have 2 l of milk.' }])
    await w.ask('do I have milk?')
    expect(w.ran).toEqual(['{"query":"milk"}'])
    expect(w.sent.map((s) => s.auth)).toEqual([`Bearer ${keys.normal}`, `Bearer ${keys.normal}`])
    const second = w.sent[1]!.body
    expect(second.tools).toBeUndefined()
    expect(second.messages.some((m) => m.role === 'tool' || m.tool_calls)).toBe(false)
    expect(second.messages.some((m) => m.role === 'assistant' && m.content.includes('"tool":"search_notes"'))).toBe(true)
    expect(second.messages.some((m) => m.role === 'user' && m.content.startsWith('Tool result') && m.content.includes('milk, 2 l'))).toBe(true)
  })

  it('the same checks and fallback order: a wrong tool twice on the free tier, then Claude Haiku with native tools', async () => {
    const w = relayWorld([
      { content: '{"tool": "delete_notes", "args": {}}' },
      { content: '{"tool": "search_notes", "args": {"text": "milk"}}' },
      { content: '', tool_calls: [{ id: 'h1', type: 'function', function: { name: 'search_notes', arguments: '{"query":"milk"}' } }] },
      { content: 'You have milk.' },
    ])
    await w.ask('do I have milk?')
    expect(w.ran).toEqual(['{"query":"milk"}'])
    expect(w.sent.map((s) => [s.auth === `Bearer ${keys.priority}` ? 'priority' : 'normal', s.body.tools ? 'native' : 'text'])).toEqual([['normal', 'text'], ['normal', 'text'], ['priority', 'native'], ['priority', 'native']])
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

describe('tool schemas on the wire', () => {
  it('a tool without arguments is sent without empty properties or required (seen live: Haiku refused [] for {})', async () => {
    const { wireSchema } = await import('./provider.ts')
    expect(wireSchema({ type: 'object', properties: {}, required: [], additionalProperties: false })).toEqual({ type: 'object', additionalProperties: false })
    const full = { type: 'object', properties: { q: { type: 'string' }, opts: { type: 'array', items: { type: 'object', properties: {}, required: [] } } }, required: ['q'], additionalProperties: false }
    expect(wireSchema(full)).toEqual({ type: 'object', properties: { q: { type: 'string' }, opts: { type: 'array', items: { type: 'object' } } }, required: ['q'], additionalProperties: false })
  })
})
