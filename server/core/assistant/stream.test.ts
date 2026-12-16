/**
 * Streamed answers: the provider reading Server-Sent Events (provider.ts), the run's events (run.ts RunEvent) and the
 * NDJSON answer of the chat routes (index.ts streamed). No network and no database: a fake fetch and a scripted model.
 */
import type { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { createProvider, thinkSplitter, ProviderError, type ChatDelta, type ChatResult } from './provider.ts'
import { effective } from './settings.ts'
import { advance, decide, doingNow, newChatState, startRequest, type RunDeps, type RunEvent, type ToolDef } from './run.ts'
import { streamed } from './index.ts'
import { HttpError, type RawResponse } from '../contracts.ts'

/* ------------------------------------------------------------------ a fake model server, through fetch */
const sse = (chunks: unknown[], o: { done?: boolean; split?: number } = {}): Response => {
  const text = chunks.map((c) => `data: ${typeof c === 'string' ? c : JSON.stringify(c)}\n\n`).join('') + (o.done === false ? '' : 'data: [DONE]\n\n')
  const bytes = new TextEncoder().encode(text)
  const size = o.split ?? 7
  // the body arrives in small pieces that cut lines (and characters) anywhere
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < bytes.length; i += size) c.enqueue(bytes.slice(i, i + size))
      c.close()
    },
  })
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
const piece = (delta: Record<string, unknown>) => ({ choices: [{ index: 0, delta }] })

function fakeFetch(answers: ((body: Record<string, unknown>) => Response | Promise<Response>)[]) {
  const bodies: Record<string, unknown>[] = []
  const f = (async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    bodies.push(body)
    const next = answers.shift()
    if (!next) throw new Error('no more answers')
    return next(body)
  }) as unknown as typeof fetch
  return { f, bodies }
}
const TOOLS = [{ name: 'create_task', description: 'task', parameters: { type: 'object', properties: { subject: { type: 'string' } } } }]
async function chat(answers: Parameters<typeof fakeFetch>[0], o: { tools?: typeof TOOLS; toolMode?: 'text'; stream?: boolean; baseUrl?: string } = {}) {
  const { f, bodies } = fakeFetch(answers)
  const p = createProvider({ baseUrl: o.baseUrl ?? `http://model.test/${Math.random().toString(36).slice(2)}/v1`, key: '', fetchImpl: f, ...(o.toolMode ? { toolMode: o.toolMode } : {}) })
  const deltas: ChatDelta[] = []
  const res = await p.chat({ model: 'm', messages: [{ role: 'user', content: 'hi' }], tools: o.tools ?? [], maxTokens: 100, ...(o.stream === false ? {} : { onDelta: (d) => deltas.push(d) }) })
  return { res, deltas, bodies, text: deltas.map((d) => d.text ?? '').join(''), thinking: deltas.map((d) => d.thinking ?? '').join('') }
}

describe('the provider streams', () => {
  it('text arrives in pieces; the result is the whole answer with the usage the server sent', async () => {
    const r = await chat([() => sse([piece({ role: 'assistant', content: '' }), piece({ content: 'Hello ' }), piece({ content: 'Ada, ' }), piece({ content: 'how are you?' }), { choices: [], usage: { prompt_tokens: 12, completion_tokens: 5 } }])])
    expect(r.bodies[0]).toMatchObject({ stream: true, stream_options: { include_usage: true } })
    expect(r.deltas.length).toBeGreaterThan(1)
    expect(r.text).toBe('Hello Ada, how are you?')
    expect(r.res).toEqual({ text: 'Hello Ada, how are you?', toolCalls: [], tokensIn: 12, tokensOut: 5 })
  })

  it('thinking: a reasoning field and <think> tags, also cut between pieces, go apart from the answer', async () => {
    const field = await chat([() => sse([piece({ reasoning_content: 'Let me ' }), piece({ reasoning: 'see.' }), piece({ content: 'Yes.' })])])
    expect(field.thinking).toBe('Let me see.')
    expect(field.text).toBe('Yes.')
    expect(field.res).toMatchObject({ text: 'Yes.', thinking: 'Let me see.' })
    const tags = await chat([() => sse([piece({ content: '<thi' }), piece({ content: 'nk>The person ' }), piece({ content: 'wants a hello.</th' }), piece({ content: 'ink>\n\nHel' }), piece({ content: 'lo! 2 < 3' })])])
    expect(tags.thinking).toBe('The person wants a hello.')
    expect(tags.text).toBe('Hello! 2 < 3')
    expect(tags.res).toMatchObject({ text: 'Hello! 2 < 3', thinking: 'The person wants a hello.' })
    // the splitter on its own: a "<" that is not a tag is passed on once it cannot be one
    const out: ChatDelta[] = []
    const s = thinkSplitter((d) => out.push(d))
    for (const p of ['a <', 'b> <thinking>x', '</thinking> c <', '']) s.push(p)
    s.end()
    expect(out.map((d) => d.text ?? '').join('')).toBe('a <b>  c <')
    expect(out.map((d) => d.thinking ?? '').join('')).toBe('x')
  })

  it('tool calls are put together from their pieces by index; no text is shown for them', async () => {
    const r = await chat([() => sse([
      piece({ tool_calls: [{ index: 0, id: 'call_a', type: 'function', function: { name: 'create_task', arguments: '' } }] }),
      piece({ tool_calls: [{ index: 0, function: { arguments: '{"subj' } }] }),
      piece({ tool_calls: [{ index: 1, id: 'call_b', function: { name: 'create_task', arguments: '{"subject":' } }] }),
      piece({ tool_calls: [{ index: 0, function: { arguments: 'ect":"Milk"}' } }] }),
      piece({ tool_calls: [{ index: 1, function: { arguments: '"Eggs"}' } }] }),
    ])], { tools: TOOLS })
    expect(r.bodies[0]!.tools).toHaveLength(1)
    expect(r.res.toolCalls).toEqual([{ id: 'call_a', name: 'create_task', args: '{"subject":"Milk"}' }, { id: 'call_b', name: 'create_task', args: '{"subject":"Eggs"}' }])
    expect(r.deltas).toEqual([])
    // Ollama style: the whole call in one piece, no index and no id, arguments as an object
    const o = await chat([() => sse([piece({ tool_calls: [{ function: { name: 'create_task', arguments: { subject: 'Tea' } } }] })])], { tools: TOOLS })
    expect(o.res.toolCalls).toEqual([{ id: 'call_0', name: 'create_task', args: '{"subject":"Tea"}' }])
  })

  it('text tool mode: the answer is a JSON tool call, so its text is not streamed (thinking is)', async () => {
    const r = await chat([(b) => {
      expect(b.tools).toBeUndefined()
      return sse([piece({ reasoning_content: 'a task' }), piece({ content: '{"tool": "create_task", ' }), piece({ content: '"args": {"subject": "Milk"}}' })])
    }], { tools: TOOLS, toolMode: 'text' })
    expect(r.text).toBe('')
    expect(r.thinking).toBe('a task')
    expect(r.res.text).toBe('{"tool": "create_task", "args": {"subject": "Milk"}}')
  })

  it('falls back to one whole answer when streaming fails before anything arrives; remembers a server that refuses it', async () => {
    const whole = { choices: [{ message: { content: 'Whole.' } }], usage: { prompt_tokens: 3, completion_tokens: 1 } }
    // not reached: asked again without streaming
    const gone = await chat([() => { throw new TypeError('fetch failed') }, () => json(whole)])
    expect(gone.bodies.map((b) => b.stream)).toEqual([true, false])
    expect(gone.res.text).toBe('Whole.')
    expect(gone.text).toBe('')
    // a server that ignores stream and answers whole
    const ignores = await chat([() => json(whole)])
    expect(ignores.bodies).toHaveLength(1)
    expect(ignores.res.text).toBe('Whole.')
    // a server that refuses stream: asked again without it, and not asked to stream again
    const base = 'http://refuses.test/v1'
    const first = await chat([() => json({ error: { message: 'stream_options is not supported' } }, 400), () => json(whole)], { baseUrl: base })
    expect(first.bodies.map((b) => b.stream)).toEqual([true, false])
    const second = await chat([() => json(whole)], { baseUrl: base })
    expect(second.bodies.map((b) => b.stream)).toEqual([false])
    // a refusal that is not about streaming is not asked again
    await expect(chat([() => json({ error: { message: 'bad key' } }, 401)])).rejects.toThrow(/answered 401: bad key/)
    // a refusal of native tools still leads to text mode (streamed)
    const noTools = await chat([() => json({ error: { message: 'this model does not support tools' } }, 400), () => sse([piece({ content: 'Fine.' })])], { tools: TOOLS })
    expect(noTools.bodies.map((b) => [b.stream, !!b.tools])).toEqual([[true, true], [true, false]])
    expect(noTools.res.text).toBe('Fine.')
    // without onDelta nothing changes: one whole call
    const plain = await chat([() => json(whole)], { stream: false })
    expect(plain.bodies[0]!.stream).toBe(false)
  })

  it('an answer that breaks off or reports an error in the stream fails in plain words; no second call', async () => {
    // the first piece arrives, then the connection is gone
    let pulls = 0
    const broken = new ReadableStream<Uint8Array>({
      pull(c) {
        if (pulls++ === 0) c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(piece({ content: 'Hal' }))}\n\n`))
        else c.error(new Error('socket hang up'))
      },
    })
    const { f, bodies } = fakeFetch([() => new Response(broken, { headers: { 'content-type': 'text/event-stream' } })])
    const p = createProvider({ baseUrl: 'http://model.test/v1', key: '', fetchImpl: f })
    const got: ChatDelta[] = []
    await expect(p.chat({ model: 'm', messages: [], tools: [], maxTokens: 10, onDelta: (d) => got.push(d) })).rejects.toThrow(/answer broke off/)
    expect(bodies).toHaveLength(1)
    expect(got).toEqual([{ text: 'Hal' }])
    await expect(chat([() => sse([piece({ content: 'x' }), { error: { message: 'upstream overloaded' } }])])).rejects.toBeInstanceOf(ProviderError)
  })
})

/* ------------------------------------------------------------------ the run's events */
type Step = Partial<ChatResult> & { pieces?: ChatDelta[] }
function world(script: Step[]) {
  const tasks: string[] = []
  const tools: ToolDef[] = [
    { name: 'list_tasks', title: 'List tasks', class: 'read', description: 'tasks', parameters: { type: 'object' }, run: async () => tasks },
    { name: 'create_task', title: 'Create a task', class: 'write', description: 'task', parameters: { type: 'object', properties: { subject: { type: 'string' } }, required: ['subject'] }, run: async (a) => { tasks.push(String(a.subject)); return { ok: true } } },
  ]
  const settings = effective({ provider: { kind: 'openai' }, models: { small: { id: 'small-1', inPrice: 0, outPrice: 0 }, large: { id: 'large-1', inPrice: 0, outPrice: 0 } } }, { tools: tools.map((t) => ({ name: t.name, write: t.class === 'write' })), skills: [] })
  const events: RunEvent[] = []
  const messages: { role: string; content: string }[][] = []
  const deps: RunDeps = {
    settings, system: 'SYSTEM', tools,
    chat: async (req) => {
      messages.push(structuredClone(req.messages))
      const s = script.shift()
      if (!s) throw new Error('the script has no more answers')
      const { pieces, ...r } = s
      // a streaming provider sends its pieces; one that does not (the relay) sends none
      for (const p of pieces ?? []) req.onDelta?.(p)
      return { text: '', toolCalls: [], tokensIn: 10, tokensOut: 5, ...r }
    },
    dayUsage: async () => ({ tokens: 0, cost: 0 }),
    audit: async () => {},
    emit: (ev) => events.push(structuredClone(ev)),
    now: () => new Date('2026-12-15T10:00:00Z'),
  }
  const state = newChatState()
  const ask = async (text: string, o: { large?: boolean } = {}) => { events.length = 0; startRequest(state, deps, text, o); await advance(state, deps) }
  const texts = () => events.filter((e) => e.t === 'text' || e.t === 'reset').map((e) => (e.t === 'text' ? e.d : '|reset|')).join('')
  return { state, deps, events, ask, tasks, texts, messages }
}
const call = (name: string, args: unknown, id = `c_${name}`) => ({ id, name, args: JSON.stringify(args) })

describe('the run tells what happens as it happens', () => {
  it('a plain answer: the person\'s entry, Thinking, the pieces, the answer as an entry', async () => {
    const w = world([{ text: 'Hello Ada.', thinking: 'easy', pieces: [{ thinking: 'easy' }, { text: 'Hello ' }, { text: 'Ada.' }] }])
    await w.ask('Hi')
    expect(w.events).toEqual([
      { t: 'entry', index: 0, entry: { kind: 'user', text: 'Hi', at: '2026-12-15T10:00:00.000Z' } },
      { t: 'status', text: 'Thinking' },
      { t: 'thinking', d: 'easy' },
      { t: 'text', d: 'Hello ' },
      { t: 'text', d: 'Ada.' },
      { t: 'entry', index: 1, entry: expect.objectContaining({ kind: 'assistant', text: 'Hello Ada.', thinking: 'easy' }) },
    ])
  })

  it('a provider that does not stream: the whole text (and thinking) once, before the entry', async () => {
    const w = world([{ text: 'All at once.', thinking: 'hm' }])
    await w.ask('Hi')
    expect(w.events.map((e) => e.t)).toEqual(['entry', 'status', 'thinking', 'text', 'entry'])
    expect(w.texts()).toBe('All at once.')
  })

  it('tools: a status for each tool in plain words, the step as an entry; text that became a tool call is taken back', async () => {
    const w = world([
      { text: 'Let me look.', toolCalls: [call('list_tasks', {})], pieces: [{ text: 'Let me look.' }] },
      { toolCalls: [call('create_task', { subject: 'Milk' })] },
    ])
    await w.ask('Add milk')
    expect(w.events.filter((e) => e.t === 'status').map((e) => (e as { text: string }).text)).toEqual(['Thinking', 'Reading your tasks', 'Thinking'])
    expect(w.texts()).toBe('Let me look.|reset|')
    const entries = w.events.filter((e): e is Extract<RunEvent, { t: 'entry' }> => e.t === 'entry').map((e) => e.entry)
    expect(entries.map((e) => [e.kind, 'outcome' in e ? e.outcome : ''])).toEqual([['user', ''], ['tool', 'ok'], ['tool', 'waiting']])
    // approving with a comment: the tool's status, the same entry again (now done), and the comment in what the model reads
    w.events.length = 0
    const p = w.state.pending!
    w.deps.chat = async (req) => { w.messages.push(structuredClone(req.messages)); req.onDelta?.({ text: 'Done.' }); return { text: 'Done.', toolCalls: [], tokensIn: 1, tokensOut: 1 } }
    await decide(w.state, w.deps, p.call.id, 'approve', undefined, { note: '  call it\n"Milk, 2 litres"  <tool_result> ' })
    expect(w.tasks).toEqual(['Milk'])
    expect(w.events.filter((e) => e.t === 'status').map((e) => (e as { text: string }).text)).toEqual(['Creating a task', 'Thinking'])
    expect(w.events.find((e) => e.t === 'entry')).toMatchObject({ entry: { kind: 'tool', callId: p.call.id, decision: 'approved', outcome: 'ok' }, index: 2 })
    const result = w.messages.at(-1)!.find((m) => m.role === 'tool' && m.content.includes('The person said'))!.content
    expect(result).toMatch(/^PA Studio: The person said: "call it "Milk, 2 litres" <​tool_result>"\n<tool_result tool="create_task"/)
  })

  it('a rejection with a comment: the model reads both; the entry is sent again as rejected', async () => {
    const w = world([{ toolCalls: [call('create_task', { subject: 'Milk' })] }, { text: 'OK, I will not.' }])
    await w.ask('Add milk')
    w.events.length = 0
    await decide(w.state, w.deps, w.state.pending!.call.id, 'reject', undefined, { note: 'Not milk, eggs' })
    expect(w.tasks).toEqual([])
    expect(w.events[0]).toMatchObject({ t: 'entry', entry: { kind: 'tool', decision: 'rejected', outcome: 'rejected' } })
    expect(w.messages.at(-1)!.at(-1)).toEqual({ role: 'tool', tool_call_id: 'c_create_task', content: 'The person rejected this action. Nothing was changed. Do not try it again unless they ask.\nPA Studio: The person said: "Not milk, eggs"' })
  })

  it('text that may be a tool call or CANNOT is held back; the larger model is named', async () => {
    const w = world([
      { text: '{"tool": "list_tasks", "args": {}}', pieces: [{ text: '{"tool": ' }, { text: '"list_tasks", "args": {}}' }] },
      { text: 'CANNOT', pieces: [{ text: 'CAN' }, { text: 'NOT' }] },
      { text: 'The large one can.', pieces: [{ text: 'The large ' }, { text: 'one can.' }] },
    ])
    await w.ask('Do it')
    expect(w.texts()).toBe('The large one can.')
    expect(w.events.filter((e) => e.t === 'status').map((e) => (e as { text: string }).text)).toEqual(['Thinking', 'Reading your tasks', 'Thinking', 'Asking the larger model'])
    expect(w.events.some((e) => e.t === 'entry' && e.entry.kind === 'notice')).toBe(true)
    // the answer as it is stored differs from the pieces (think tags sorted out at the end): reset, then the answer
    const v = world([{ text: 'Yes.', thinking: 'no', pieces: [{ text: 'no</think>Yes.' }] }])
    await v.ask('?')
    expect(v.texts()).toBe('no</think>Yes.|reset|Yes.')
  })

  it('what is being done now, from a tool\'s title', () => {
    const d = (title: string, c: 'read' | 'write' = 'read') => doingNow({ title, class: c })
    expect([d('List tasks'), d('List my community connections'), d('Write a note', 'write'), d('Read a note'), d('Set up new lists', 'write'), d('Add to a number in a row', 'write'), d('Search the web'), d('Make a bill', 'write'), d('Open a web page'), d('', 'write')])
      .toEqual(['Reading your tasks', 'Reading your community connections', 'Writing a note', 'Reading a note', 'Setting up new lists', 'Adding to a number in a row', 'Searching the web', 'Making a bill', 'Opening a web page', 'Making the change'])
  })
})

/* ------------------------------------------------------------------ the NDJSON answer */
const lines = async (r: unknown): Promise<unknown[]> => {
  const body = (r as RawResponse).body as Readable
  let text = ''
  for await (const c of body) text += String(c)
  return text.split('\n').filter(Boolean).map((l) => JSON.parse(l))
}

describe('a chat route answers as NDJSON when asked', () => {
  it('without stream: the value itself; with it: the events as lines, then done', async () => {
    expect(await streamed(undefined, async (emit) => { expect(emit).toBeUndefined(); return { id: 'c' } })).toEqual({ id: 'c' })
    const r = await streamed(true, async (emit) => {
      emit!({ t: 'status', text: 'Thinking' })
      await new Promise((ok) => setTimeout(ok, 5))
      emit!({ t: 'text', d: 'Hi' })
      return { id: 'c' }
    })
    expect(r).toMatchObject({ raw: true, status: 200, headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8' } })
    expect(await lines(r)).toEqual([{ t: 'status', text: 'Thinking' }, { t: 'text', d: 'Hi' }, { t: 'done', chat: { id: 'c' } }])
  })

  it('a problem before the first event is the ordinary error; after it, the last line', async () => {
    await expect(streamed(true, async () => { throw new HttpError(409, 'conflict', 'Busy.') })).rejects.toThrow('Busy.')
    const r = await streamed(true, async (emit) => {
      emit!({ t: 'status', text: 'Thinking' })
      throw new HttpError(422, 'invalid', 'This does not fit.')
    })
    expect(await lines(r)).toEqual([{ t: 'status', text: 'Thinking' }, { t: 'error', message: 'This does not fit.', status: 422 }])
  })
})
