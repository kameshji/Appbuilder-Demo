/**
 * Choosing a tool the same way on every model (toolcall.ts, run.ts rule 6, provider.ts text mode): both answer formats,
 * repairs, refusals, a model that ignores tools, a model without native tools, timeouts and the order of fallbacks.
 * No network: scripted models and a fake fetch.
 */
import { describe, expect, it } from 'vitest'
import { createProvider, ProviderError, type ChatMessage, type ChatResult, type ToolSpec } from './provider.ts'
import { advance, newChatState, startRequest, type RunDeps, type ToolDef } from './run.ts'
import { effective } from './settings.ts'
import { extractJsonObject, normalizeResult, repairArgs, textToolCall, toTextMode, toolSignature, toolsUnsupported } from './toolcall.ts'

const strict = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false })
const SEARCH: ToolSpec = { name: 'search_notes', description: 'Search the notes by words.', parameters: strict({ query: { type: 'string', maxLength: 50 }, top: { type: 'integer', minimum: 1, maximum: 12 } }, ['query']) }
const TASK: ToolSpec = { name: 'create_task', description: 'Create a task.', parameters: strict({ subject: { type: 'string' }, done: { type: 'boolean' } }, ['subject']) }
const SPECS = [SEARCH, TASK]
const KNOWN = SPECS.map((t) => t.name)
const res = (r: Partial<ChatResult>): ChatResult => ({ text: '', toolCalls: [], tokensIn: 1, tokensOut: 1, ...r })

describe('one tool call from either format', () => {
  it('a JSON answer becomes the same call as a native one', () => {
    const native = normalizeResult(res({ toolCalls: [{ id: 'c1', name: 'search_notes', args: '{"query":"milk"}' }] }), SPECS)
    const text = normalizeResult(res({ text: '{"tool": "search_notes", "args": {"query": "milk"}}' }), SPECS)
    expect(native.toolCalls[0]).toMatchObject({ name: 'search_notes', args: '{"query":"milk"}' })
    expect(text.toolCalls).toEqual([{ id: 'call_text_0', name: 'search_notes', args: '{"query":"milk"}' }])
    expect([native.fromText, text.fromText, text.text]).toEqual([false, true, ''])
  })

  it('the shapes models use: name/arguments, a function object, method, arguments as text, flat fields', () => {
    for (const t of [
      '{"name":"search_notes","arguments":{"query":"milk"}}',
      '{"function":{"name":"search_notes","arguments":"{\\"query\\":\\"milk\\"}"}}',
      '{"tool":"notes","method":"search_notes","params":{"query":"milk"}}',
      '{"tool":"search_notes","query":"milk"}',
      '{"tool":"search_notes","input":{"query":"milk"}}',
    ]) expect(textToolCall(t, KNOWN), t).toMatchObject({ name: 'search_notes', args: expect.stringContaining('milk') })
  })

  it('repairs: code fences, prose before a fenced call, text after the object, trailing commas', () => {
    for (const t of [
      '```json\n{"tool":"search_notes","args":{"query":"milk"}}\n```',
      'Sure, I will search.\n```\n{"tool":"search_notes","args":{"query":"milk"}}\n```',
      '{"tool":"search_notes","args":{"query":"milk"}} I will now search your notes.',
      '{"tool":"search_notes","args":{"query":"milk",},}',
    ]) expect(normalizeResult(res({ text: t }), SPECS).toolCalls, t).toEqual([expect.objectContaining({ name: 'search_notes', args: '{"query":"milk"}' })])
  })

  it('repairs arguments: numbers and true/false written as text, fenced or JSON-in-a-string arguments', () => {
    expect(repairArgs('{"query":"milk","top":"5"}', SEARCH.parameters)).toBe('{"query":"milk","top":5}')
    expect(repairArgs('{"subject":"x","done":"TRUE"}', TASK.parameters)).toBe('{"subject":"x","done":true}')
    expect(repairArgs('```json\n{"query":"milk"}\n```', SEARCH.parameters)).toBe('{"query":"milk"}')
    expect(repairArgs('"{\\"query\\":\\"milk\\"}"', SEARCH.parameters)).toBe('{"query":"milk"}')
    expect(repairArgs('', SEARCH.parameters)).toBe('{}')
    // no arguments as [] or null (seen live on Claude Haiku through llm-relay)
    expect(repairArgs('[]', SEARCH.parameters)).toBe('{}')
    expect(repairArgs('null', SEARCH.parameters)).toBe('{}')
    expect(repairArgs('[1]', SEARCH.parameters)).toBe('[1]')
    // nothing else is guessed: a number for a text field stays a number (the check refuses it), broken JSON stays broken
    expect(repairArgs('{"query":5}', SEARCH.parameters)).toBe('{"query":5}')
    expect(repairArgs('{not json', SEARCH.parameters)).toBe('{not json')
  })

  it('broken JSON that starts like a call to a known tool is a call with bad arguments, never an answer (seen live)', () => {
    const t = '{"tool":"search_notes","args":{"query":["milk","eggs"}}'
    const n = normalizeResult(res({ text: t }), SPECS)
    expect(n.text).toBe('')
    expect(n.toolCalls).toEqual([expect.objectContaining({ name: 'search_notes', args: '{"query":["milk","eggs"}}' })])
    expect(() => JSON.parse(n.toolCalls[0]!.args)).toThrow()
    // an unknown tool name, or prose first: still an answer
    for (const x of ['{"tool":"nope","args":{"a":[}}', 'I think {"tool":"search_notes","args":{']) expect(normalizeResult(res({ text: x }), SPECS).toolCalls, x).toEqual([])
  })

  it('an answer is not a call: prose, an example inside prose, JSON without a tool name', () => {
    for (const t of ['You need milk and eggs.', 'Write it like {"tool":"search_notes"} if you want.', '{"answer": "milk"}', '[1,2]']) {
      const n = normalizeResult(res({ text: t }), SPECS)
      expect(n.toolCalls, t).toEqual([])
      expect(n.text).toBe(t)
    }
    // no tools offered: text is always an answer
    expect(normalizeResult(res({ text: '{"tool":"search_notes","args":{}}' }), []).toolCalls).toEqual([])
    expect(extractJsonObject('{"a": "}{"}')).toEqual({ a: '}{' })
  })
})

describe('text mode, for a model without native tool calls', () => {
  it('tools become short signatures; calls and results become plain messages', () => {
    expect(toolSignature(SEARCH)).toBe('- search_notes(query: string, top?: integer) - Search the notes by words.')
    const m: ChatMessage[] = [
      { role: 'system', content: 'RULES' }, { role: 'user', content: 'find milk' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'search_notes', arguments: '{"query":"milk"}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: '<tool_result tool="search_notes" trust="data">\nmilk\n</tool_result>' },
    ]
    const t = toTextMode(m, SPECS)
    expect(t[0]!.content).toMatch(/^RULES\n\nTo use a tool, answer with ONLY this JSON[\s\S]*- create_task\(subject: string, done\?: boolean\)/)
    expect(t[2]).toEqual({ role: 'assistant', content: '{"tool":"search_notes","args":{"query":"milk"}}' })
    expect(t[3]).toMatchObject({ role: 'user', content: expect.stringMatching(/^Tool result \(c1\):\n<tool_result/) })
    expect(t.every((x) => !x.tool_calls && x.role !== 'tool')).toBe(true)
  })

  it('which refusals mean "no native tools"', () => {
    expect(toolsUnsupported(404, 'No endpoints found that support tool use.')).toBe(true)
    expect(toolsUnsupported(400, 'tools are not supported by this model')).toBe(true)
    expect(toolsUnsupported(400, 'max_tokens is too large')).toBe(false)
    expect(toolsUnsupported(500, 'tool use not supported')).toBe(false)
  })

  it('the provider asks again in text mode only after such a refusal, and remembers it for that model', async () => {
    const sent: { tools: boolean; system: string }[] = []
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const b = JSON.parse(String(init.body)) as { tools?: unknown; messages: ChatMessage[] }
      sent.push({ tools: !!b.tools, system: b.messages[0]!.content })
      if (b.tools) return new Response(JSON.stringify({ error: { message: 'No endpoints found that support tool use.' } }), { status: 404 })
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"tool":"search_notes","args":{"query":"milk"}}' } }] }), { status: 200 })
    }) as unknown as typeof fetch
    const p = createProvider({ baseUrl: 'http://127.0.0.1:9/v1', key: '', fetchImpl })
    const req = { model: 'no-tools-1', messages: [{ role: 'system' as const, content: 'RULES' }, { role: 'user' as const, content: 'find milk' }], tools: SPECS, maxTokens: 100 }
    const r = await p.chat(req)
    expect(normalizeResult(r, SPECS).toolCalls).toEqual([expect.objectContaining({ name: 'search_notes' })])
    await p.chat(req)
    expect(sent.map((s) => s.tools)).toEqual([true, false, false])
    expect(sent[1]!.system).toMatch(/Tools:\n- search_notes/)
  })

  it('any other refusal and a timeout are not repeated', async () => {
    let n = 0
    const refuse = (async () => { n++; return new Response(JSON.stringify({ error: { message: 'Invalid key' } }), { status: 401 }) }) as unknown as typeof fetch
    await expect(createProvider({ baseUrl: 'http://127.0.0.1:9/v1', key: 'k', fetchImpl: refuse }).chat({ model: 'm', messages: [], tools: SPECS, maxTokens: 10 })).rejects.toMatchObject({ status: 401 })
    expect(n).toBe(1)
    const slow = (async () => { n++; const e = new Error('timed out'); e.name = 'TimeoutError'; throw e }) as unknown as typeof fetch
    await expect(createProvider({ baseUrl: 'http://127.0.0.1:9/v1', key: '', fetchImpl: slow }).chat({ model: 'm', messages: [], tools: SPECS, maxTokens: 10 })).rejects.toMatchObject({ timeout: true, message: /did not answer in time/ })
    expect(n).toBe(2)
  })
})

/* ------------------------------------------------------------------ the run loop with these models */

type Step = Partial<ChatResult> | Error
function world(script: Step[], o: { large?: boolean } = {}) {
  const ran: string[] = []
  const tools: ToolDef[] = [
    { ...SEARCH, title: 'Search notes', class: 'read', run: async (a) => { ran.push(`search:${JSON.stringify(a)}`); return ['milk'] } },
    { ...TASK, title: 'Create a task', class: 'write', run: async (a) => { ran.push(`task:${JSON.stringify(a)}`); return { ok: true } } },
  ]
  const settings = effective({ provider: { kind: 'openai' }, models: { small: { id: 'free-1' }, large: { id: o.large === false ? '' : 'haiku-1' } }, tools: { create_task: { alwaysAllow: true } } }, { tools: tools.map((t) => ({ name: t.name, write: t.class === 'write' })), skills: [] })
  const models: string[] = []
  const deps: RunDeps = {
    settings, system: 'SYSTEM', tools,
    chat: async (req) => {
      models.push(req.model)
      const s = script.shift()
      if (!s) throw new Error('the script has no more answers')
      if (s instanceof Error) throw s
      return res(s)
    },
    dayUsage: async () => ({ tokens: 0, cost: 0 }), audit: async () => {},
  }
  const state = newChatState()
  return {
    state, models, ran,
    ask: async (text: string) => { startRequest(state, deps, text); await advance(state, deps) },
    notices: () => state.log.filter((e) => e.kind === 'notice').map((e) => (e as { text: string }).text),
    answers: () => state.log.filter((e) => e.kind === 'assistant').map((e) => (e as { text: string }).text),
  }
}
const nat = (name: string, args: string) => ({ toolCalls: [{ id: `c_${Math.random().toString(36).slice(2, 7)}`, name, args }] })

describe('the run loop: never a guessed tool', () => {
  it('a JSON answer runs the tool like a native call', async () => {
    const w = world([{ text: '```json\n{"tool":"search_notes","args":{"query":"milk","top":"3"}}\n```' }, { text: 'You have milk.' }])
    await w.ask('milk?')
    expect(w.ran).toEqual(['search:{"query":"milk","top":3}'])
    expect(w.answers()).toEqual(['You have milk.'])
    expect(w.models).toEqual(['free-1', 'free-1'])
  })

  it('a model that ignores the tools and answers in prose: that is its answer, nothing runs', async () => {
    const w = world([{ text: 'I think you have milk.' }])
    await w.ask('milk?')
    expect(w.ran).toEqual([])
    expect(w.answers()).toEqual(['I think you have milk.'])
  })

  it('malformed JSON, then a wrong tool: told why, then the large model; its good call runs', async () => {
    const w = world([nat('search_notes', '{"query": milk'), { text: '{"tool":"delete_everything","args":{}}' }, nat('search_notes', '{"query":"milk"}'), { text: 'Done.' }])
    await w.ask('milk?')
    expect(w.models).toEqual(['free-1', 'free-1', 'haiku-1', 'haiku-1'])
    expect(w.ran).toEqual(['search:{"query":"milk"}'])
    expect(w.notices()).toEqual([expect.stringMatching(/not valid twice/)])
  })

  it('a missing argument or an unknown field is refused, never run with a guess', async () => {
    const w = world([nat('create_task', '{}'), nat('create_task', '{"subject":"x","priority":"high"}'), nat('create_task', '{"title":"x"}'), nat('create_task', '{"subject":5}')])
    await w.ask('add a task')
    expect(w.ran).toEqual([])
    expect(w.models).toEqual(['free-1', 'free-1', 'haiku-1', 'haiku-1'])
    expect(w.notices()).toEqual([expect.stringMatching(/not valid twice/), expect.stringMatching(/could not decide which tool to run \(arguments\.subject must be text\.\)\. Nothing was run/)])
    expect(w.state.request).toBeNull()
    expect(w.state.pending).toBeNull()
  })

  it('one model only: two bad calls end the request with "could not decide"; later calls of that answer do not run', async () => {
    const w = world([nat('search_notes', '{"query":1}'), { toolCalls: [{ id: 'a', name: 'nope', args: '{}' }, { id: 'b', name: 'create_task', args: '{"subject":"x"}' }] }], { large: false })
    await w.ask('go')
    expect(w.models).toEqual(['free-1', 'free-1'])
    expect(w.ran).toEqual([])
    expect(w.notices()).toEqual([expect.stringMatching(/could not decide.*There is no tool called "nope"/)])
    // every call of the conversation has its result, so the next request is valid for any provider
    const ids = w.state.messages.flatMap((m) => m.tool_calls?.map((c) => c.id) ?? [])
    expect(ids.every((id) => w.state.messages.some((m) => m.role === 'tool' && m.tool_call_id === id))).toBe(true)
  })

  it('fallback order: a timeout on the free model moves to the large model (a new call), the answer comes from there', async () => {
    const w = world([new ProviderError('The model did not answer in time.', 0, true), nat('search_notes', '{"query":"milk"}'), { text: 'Milk.' }])
    await w.ask('milk?')
    expect(w.models).toEqual(['free-1', 'haiku-1', 'haiku-1'])
    expect(w.notices()).toEqual([expect.stringMatching(/small model failed \(The model did not answer in time\)\. Continuing with the large model/)])
    expect(w.answers()).toEqual(['Milk.'])
  })

  it('fallback order: a failure on the large model ends the request; nothing is tried a third time', async () => {
    const w = world([new ProviderError('The model provider answered 502.', 502), new ProviderError('The model did not answer in time.', 0, true)])
    await w.ask('milk?')
    expect(w.models).toEqual(['free-1', 'haiku-1'])
    expect(w.notices()).toEqual([expect.stringMatching(/small model failed/), 'The model did not answer in time.'])
    expect(w.ran).toEqual([])
    expect(w.state.request).toBeNull()
  })
})
