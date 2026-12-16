/**
 * The model provider of the assistant (Appbuilder Personal P6): one client for the OpenAI-compatible chat API, which
 * Ollama on this device speaks too (/v1/chat/completions, /v1/embeddings, /v1/models). Our own thin client: no agent
 * framework. The key, when there is one, goes only to the configured address; redirects are not followed, so it can
 * never be carried to another host. Nothing here logs a request or an answer.
 */
import { toTextMode, toolsUnsupported } from './toolcall.ts'

export interface ToolCall { id: string; name: string; args: string }
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[]
  tool_call_id?: string
}
export interface ToolSpec { name: string; description: string; parameters: Record<string, unknown> }
/** thinking: the model's own reasoning when it shows it (<think> blocks, or a reasoning field); never sent back to it */
export interface ChatResult { text: string; toolCalls: ToolCall[]; tokensIn: number; tokensOut: number; thinking?: string }

/** the reasoning a model writes in <think>...</think> (Qwen, DeepSeek and others on Ollama) taken out of its answer */
export function splitThinking(raw: string): { text: string; thinking: string } {
  const parts: string[] = []
  let text = raw.replace(/<think(?:ing)?>([\s\S]*?)<\/think(?:ing)?>/gi, (_m, t: string) => { parts.push(t.trim()); return '' })
  // an answer cut off while still thinking: everything after the open tag is thinking
  const open = /<think(?:ing)?>/i.exec(text)
  if (open) {
    parts.push(text.slice(open.index + open[0].length).trim())
    text = text.slice(0, open.index)
  }
  // some models leave out the opening tag and send only </think>
  const close = /<\/think(?:ing)?>/i.exec(text)
  if (close) {
    parts.push(text.slice(0, close.index).trim())
    text = text.slice(close.index + close[0].length)
  }
  return { text: text.trim(), thinking: parts.filter(Boolean).join('\n\n') }
}
/** a piece of the answer as it arrives (a streamed call): text for the person, or the model's thinking */
export interface ChatDelta { text?: string; thinking?: string }
export interface ChatRequest {
  model: string; messages: ChatMessage[]; tools: ToolSpec[]; maxTokens: number
  /**
   * given: the answer is streamed (stream: true) and its pieces come here as they arrive; the result is the same as
   * without it. Text pieces are not sent in text tool mode (the answer there is a JSON tool call). A provider that does
   * not stream (the relay) ignores it.
   */
  onDelta?(d: ChatDelta): void
}
export interface Provider {
  chat(req: ChatRequest): Promise<ChatResult>
  embed(model: string, texts: string[]): Promise<number[][]>
  listModels(): Promise<string[]>
}

/** status: the provider's HTTP status (0 = no answer); timeout: the call ran out of time (it is not repeated) */
export class ProviderError extends Error {
  readonly status: number
  readonly timeout: boolean
  constructor(message: string, status = 0, timeout = false) {
    super(message)
    this.status = status
    this.timeout = timeout
  }
}

/** models (by address and name) that refused native tools: they get text mode at once (toolcall.ts); at most 200 kept */
const noNativeTools = new Set<string>()

/**
 * how tools go to the model: 'native' = the API's tools field, text mode only after a refusal; 'text' = always text mode
 * (tools as short signatures, the answer a JSON {"tool", "args"}): about a third of the input tokens, so the free tier
 * of PA Studio AI uses it (owner, 4 Dec 2026)
 */
/**
 * A tool's argument schema as it is sent: empty "properties" and "required" left out (still the same schema). Seen
 * live: a hop on the way (llm-relay) turns an empty {} into [], and Claude refuses the call with "properties: Input
 * should be an object" for a tool that takes no arguments.
 */
export function wireSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'properties' && v && typeof v === 'object' && !Array.isArray(v)) {
      const props = Object.entries(v as Record<string, unknown>)
      if (!props.length) continue
      out[k] = Object.fromEntries(props.map(([n, p]) => [n, p && typeof p === 'object' && !Array.isArray(p) ? wireSchema(p as Record<string, unknown>) : p]))
    } else if (k === 'required' && Array.isArray(v) && !v.length) continue
    else if (k === 'items' && v && typeof v === 'object' && !Array.isArray(v)) out[k] = wireSchema(v as Record<string, unknown>)
    else out[k] = v
  }
  return out
}

export type ToolMode = 'native' | 'text'

export const CHAT_TIMEOUT_MS = 180_000
/** the most of a model's thinking that is kept and shown */
export const THINKING_MAX = 8000
/** an answer larger than this is not read (a model answer is a few KB) */
const MAX_ANSWER_BYTES = 8 * 1024 * 1024

/** models (by address and name) whose server refused a streamed call: they are asked without streaming; at most 200 kept */
const noStreaming = new Set<string>()
/** an HTTP answer to a streamed call that may mean "no streaming here": asked again without it */
const STREAM_REFUSED = [400, 404, 405, 406, 415, 422, 501]

/** the opening and closing tags of a model's thinking in its text, as streamed (thinkSplitter) */
const THINK_TAG = /<(\/?)think(?:ing)?>/i
const TAGS = ['<think>', '<thinking>', '</think>', '</thinking>']

/**
 * Splits streamed text live into thinking (<think>...</think>) and answer text, also when a tag is cut between two
 * pieces. The final result still comes from splitThinking on the whole text (a model that sends only </think> is
 * only sorted out there).
 */
export function thinkSplitter(out: (d: ChatDelta) => void): { push(piece: string): void; end(): void } {
  let inThink = false
  let held = ''
  let started = false
  const send = (part: string) => {
    if (!part) return
    if (inThink) out({ thinking: part })
    else {
      // the answer is trimmed: no white space before its first word
      const t = started ? part : part.replace(/^\s+/, '')
      if (!t) return
      started = true
      out({ text: t })
    }
  }
  return {
    push(piece: string) {
      let s = held + piece
      held = ''
      for (;;) {
        const m = THINK_TAG.exec(s)
        if (!m) break
        send(s.slice(0, m.index))
        inThink = m[1] !== '/'
        s = s.slice(m.index + m[0].length)
      }
      // a tag may be cut at the end of this piece: hold back what could be its start
      const lt = s.lastIndexOf('<')
      if (lt >= 0 && TAGS.some((t) => t.startsWith(s.slice(lt).toLowerCase()))) {
        held = s.slice(lt)
        s = s.slice(0, lt)
      }
      send(s)
    },
    end() {
      send(held)
      held = ''
    },
  }
}

/** about how many tokens a text is, when the provider does not say (4 characters a token) */
export const roughTokens = (text: string): number => Math.ceil(text.length / 4)

export function createProvider(o: { baseUrl: string; key: string; fetchImpl?: typeof fetch; timeoutMs?: number; headers?: Record<string, string>; chatExtra?: Record<string, unknown>; toolMode?: ToolMode }): Provider {
  const f = o.fetchImpl ?? fetch
  const base = o.baseUrl.replace(/\/+$/, '')
  const unreachable = (e: unknown): ProviderError => {
    const name = e instanceof Error ? e.name : ''
    return new ProviderError(name === 'TimeoutError' ? 'The model did not answer in time.' : `The model provider at ${new URL(base).host} cannot be reached. Is it running?`, 0, name === 'TimeoutError')
  }
  const request = (path: string, body: unknown, accept: string): Promise<Response> => {
    if (!base) throw new ProviderError('No provider address is set. Open the assistant\'s settings.')
    return f(base + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...o.headers, Accept: accept, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(o.key ? { Authorization: `Bearer ${o.key}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(o.timeoutMs ?? CHAT_TIMEOUT_MS),
    })
  }
  async function call(path: string, body?: unknown): Promise<Record<string, unknown>> {
    let res: Response
    try {
      res = await request(path, body, 'application/json')
    } catch (e) {
      if (e instanceof ProviderError) throw e
      throw unreachable(e)
    }
    return answerOf(res, await res.text())
  }
  /** a whole answer (JSON) read: its data, or the provider's own complaint as a ProviderError */
  function answerOf(res: Response, text: string): Record<string, unknown> {
    if (text.length > MAX_ANSWER_BYTES) throw new ProviderError('The provider sent an answer that is too large.')
    let data: unknown = null
    try {
      data = JSON.parse(text)
    } catch {
      // handled below
    }
    if (!res.ok) {
      const err = (data as { error?: { message?: unknown } | string } | null)?.error
      const said = typeof err === 'string' ? err : typeof err?.message === 'string' ? err.message : ''
      // what the provider says is shown to the person, shortened; it never contains our key
      throw new ProviderError(`The model provider answered ${res.status}${said ? `: ${said.slice(0, 300)}` : ''}.`, res.status)
    }
    if (!data || typeof data !== 'object') throw new ProviderError('The provider did not send a JSON answer. Check its address (it usually ends in /v1).')
    return data as Record<string, unknown>
  }

  /**
   * A streamed chat call (stream: true; Server-Sent Events, one `data: {...}` line per piece, `data: [DONE]` at the
   * end): the pieces go to onDelta as they arrive, and the answer is put together into the same shape as a whole one
   * (choices[0].message with content, reasoning and tool_calls, and usage when sent). null: nothing arrived (no
   * answer); 'refused': the server answered with an error that may mean it does not stream. In both the caller asks
   * again without streaming. A server that ignores stream and answers whole is read as a whole answer.
   */
  async function stream(body: Record<string, unknown>, onDelta: (d: ChatDelta) => void, textMode: boolean): Promise<Record<string, unknown> | 'refused' | null> {
    let res: Response
    try {
      res = await request('/chat/completions', { ...body, stream: true, stream_options: { include_usage: true } }, 'text/event-stream, application/json')
    } catch (e) {
      if (e instanceof ProviderError) throw e
      // out of time: not asked again; not reached: once more without streaming
      if (e instanceof Error && e.name === 'TimeoutError') throw unreachable(e)
      return null
    }
    if (!res.ok) {
      let complaint: ProviderError
      try {
        answerOf(res, await res.text())
        complaint = new ProviderError(`The model provider answered ${res.status}.`, res.status)
      } catch (e) {
        if (!(e instanceof ProviderError)) throw e
        complaint = e
      }
      // a refusal of native tools is answered by the caller (text mode); another refusal may be of streaming itself
      if (toolsUnsupported(complaint.status, complaint.message) || !STREAM_REFUSED.includes(res.status)) throw complaint
      return 'refused'
    }
    const type = res.headers.get('content-type') ?? ''
    if (!/text\/event-stream/i.test(type) || !res.body) return answerOf(res, await res.text())
    let content = ''
    let reasoning = ''
    let usage: unknown
    const calls: { id: string; name: string; args: string }[] = []
    const think = thinkSplitter((d) => {
      if (d.thinking) onDelta(d)
      else if (d.text && !textMode) onDelta(d)
    })
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let bytes = 0
    let buf = ''
    let done = false
    const line = (raw: string): void => {
      const l = raw.replace(/\r$/, '')
      if (!l.startsWith('data:')) return
      const payload = l.slice(5).trim()
      if (!payload) return
      if (payload === '[DONE]') { done = true; return }
      let chunk: Record<string, unknown>
      try {
        chunk = JSON.parse(payload) as Record<string, unknown>
      } catch {
        return
      }
      const err = chunk.error as { message?: unknown } | string | undefined
      if (err) throw new ProviderError(`The model provider stopped: ${(typeof err === 'string' ? err : typeof err.message === 'string' ? err.message : 'an error').slice(0, 300)}.`)
      if (chunk.usage && typeof chunk.usage === 'object') usage = chunk.usage
      const delta = (chunk.choices as { delta?: Record<string, unknown> }[] | undefined)?.[0]?.delta
      if (!delta) return
      const r = typeof delta.reasoning_content === 'string' ? delta.reasoning_content : typeof delta.reasoning === 'string' ? delta.reasoning : ''
      if (r) {
        reasoning += r
        onDelta({ thinking: r })
      }
      if (typeof delta.content === 'string' && delta.content) {
        content += delta.content
        think.push(delta.content)
      }
      for (const [i, c] of (Array.isArray(delta.tool_calls) ? delta.tool_calls as Record<string, unknown>[] : []).entries()) {
        const at = typeof c.index === 'number' ? c.index : i
        const slot = (calls[at] ??= { id: '', name: '', args: '' })
        if (typeof c.id === 'string' && c.id) slot.id = c.id
        const fn = c.function as { name?: unknown; arguments?: unknown } | undefined
        if (typeof fn?.name === 'string' && fn.name) slot.name = fn.name
        if (typeof fn?.arguments === 'string') slot.args += fn.arguments
        else if (fn?.arguments && typeof fn.arguments === 'object') slot.args += JSON.stringify(fn.arguments)
      }
    }
    try {
      while (!done) {
        const { value, done: end } = await reader.read()
        if (end) break
        bytes += value.byteLength
        if (bytes > MAX_ANSWER_BYTES) throw new ProviderError('The provider sent an answer that is too large.')
        buf += decoder.decode(value, { stream: true })
        let nl: number
        while (!done && (nl = buf.indexOf('\n')) >= 0) {
          line(buf.slice(0, nl))
          buf = buf.slice(nl + 1)
        }
      }
      if (!done && buf) line(buf + decoder.decode())
    } catch (e) {
      if (e instanceof ProviderError) throw e
      const name = e instanceof Error ? e.name : ''
      throw new ProviderError(name === 'TimeoutError' ? 'The model did not answer in time.' : 'The model\'s answer broke off. Try again.', 0, name === 'TimeoutError')
    } finally {
      reader.cancel().catch(() => {})
    }
    think.end()
    const toolCalls = calls.filter(Boolean).map((c) => ({ ...(c.id ? { id: c.id } : {}), type: 'function', function: { name: c.name, arguments: c.args } }))
    return { choices: [{ message: { role: 'assistant', content, ...(reasoning ? { reasoning_content: reasoning } : {}), ...(toolCalls.length ? { tool_calls: toolCalls } : {}) } }], ...(usage ? { usage } : {}) }
  }

  return {
    async chat({ model, messages, tools, maxTokens, onDelta }) {
      const which = `${base} ${model}`
      const send = async (msgs: ChatMessage[], native: boolean) => {
        const body = {
          ...o.chatExtra, model, messages: msgs, max_tokens: maxTokens, stream: false,
          ...(native && tools.length ? { tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: wireSchema(t.parameters) } })) } : {}),
        }
        // streamed when asked for and the server streams; otherwise (or when nothing arrived) the whole answer at once
        if (!onDelta || noStreaming.has(which)) return call('/chat/completions', body)
        const data = await stream(body, onDelta, !native && tools.length > 0)
        if (data && data !== 'refused') return data
        const whole = await call('/chat/completions', body)
        // the same call worked without streaming: this server does not stream, so it is not asked to again
        if (data === 'refused') {
          if (noStreaming.size >= 200) noStreaming.clear()
          noStreaming.add(which)
        }
        return whole
      }
      // native tool calls where the model takes them; otherwise text mode (tools as text, answers as JSON). Only a
      // refusal is answered with the second form: the first call did nothing, so nothing can happen twice
      let data: Record<string, unknown>
      if (tools.length && (o.toolMode === 'text' || noNativeTools.has(which))) data = await send(toTextMode(messages, tools), false)
      else {
        try {
          data = await send(messages, true)
        } catch (e) {
          if (!(e instanceof ProviderError) || !tools.length || !toolsUnsupported(e.status, e.message)) throw e
          if (noNativeTools.size >= 200) noNativeTools.clear()
          noNativeTools.add(which)
          data = await send(toTextMode(messages, tools), false)
        }
      }
      const msg = (data.choices as { message?: { content?: unknown; tool_calls?: unknown } }[] | undefined)?.[0]?.message
      if (!msg) throw new ProviderError('The provider sent an answer without a message.')
      const raw = typeof msg.content === 'string' ? msg.content : ''
      const split = splitThinking(raw)
      const text = split.text
      // a reasoning field (OpenRouter: reasoning; DeepSeek and vLLM: reasoning_content)
      const field = (msg as { reasoning?: unknown; reasoning_content?: unknown })
      const thinking = [typeof field.reasoning_content === 'string' ? field.reasoning_content : typeof field.reasoning === 'string' ? field.reasoning : '', split.thinking].map((t) => t.trim()).filter(Boolean).join('\n\n')
      const toolCalls: ToolCall[] = []
      for (const [i, c] of (Array.isArray(msg.tool_calls) ? msg.tool_calls : []).entries()) {
        const fn = (c as { function?: { name?: unknown; arguments?: unknown } })?.function
        if (!fn || typeof fn.name !== 'string') continue
        // the API gives the arguments as JSON text; some servers give an object
        const args = typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments ?? {})
        const id = typeof (c as { id?: unknown }).id === 'string' && (c as { id: string }).id ? (c as { id: string }).id : `call_${i}`
        toolCalls.push({ id, name: fn.name, args })
      }
      const usage = data.usage as { prompt_tokens?: unknown; completion_tokens?: unknown } | undefined
      const count = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : fallback)
      return {
        text, toolCalls, ...(thinking ? { thinking: thinking.slice(0, THINKING_MAX) } : {}),
        // a provider that does not count is counted roughly, so budgets still hold
        tokensIn: count(usage?.prompt_tokens, roughTokens(JSON.stringify(messages))),
        tokensOut: count(usage?.completion_tokens, roughTokens(text + toolCalls.map((t) => t.args).join(''))),
      }
    },
    async embed(model, texts) {
      const data = await call('/embeddings', { model, input: texts })
      const rows = Array.isArray(data.data) ? (data.data as { embedding?: unknown; index?: unknown }[]) : []
      const out: number[][] = []
      for (const [i, r] of rows.entries()) {
        const at = typeof r.index === 'number' ? r.index : i
        if (Array.isArray(r.embedding) && r.embedding.every((n) => typeof n === 'number' && Number.isFinite(n))) out[at] = r.embedding as number[]
      }
      if (out.length !== texts.length || out.some((v) => !v || !v.length)) throw new ProviderError('The embedding model did not answer for every text.')
      return out
    },
    async listModels() {
      const data = await call('/models')
      return (Array.isArray(data.data) ? (data.data as { id?: unknown }[]) : []).map((m) => m.id).filter((id): id is string => typeof id === 'string').slice(0, 500)
    },
  }
}
