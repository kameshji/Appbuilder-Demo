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
export interface Provider {
  chat(req: { model: string; messages: ChatMessage[]; tools: ToolSpec[]; maxTokens: number }): Promise<ChatResult>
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

/** about how many tokens a text is, when the provider does not say (4 characters a token) */
export const roughTokens = (text: string): number => Math.ceil(text.length / 4)

export function createProvider(o: { baseUrl: string; key: string; fetchImpl?: typeof fetch; timeoutMs?: number; headers?: Record<string, string>; chatExtra?: Record<string, unknown>; toolMode?: ToolMode }): Provider {
  const f = o.fetchImpl ?? fetch
  const base = o.baseUrl.replace(/\/+$/, '')
  async function call(path: string, body?: unknown): Promise<Record<string, unknown>> {
    if (!base) throw new ProviderError('No provider address is set. Open the assistant\'s settings.')
    let res: Response
    try {
      res = await f(base + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { ...o.headers, Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(o.key ? { Authorization: `Bearer ${o.key}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(o.timeoutMs ?? CHAT_TIMEOUT_MS),
      })
    } catch (e) {
      const name = e instanceof Error ? e.name : ''
      throw new ProviderError(name === 'TimeoutError' ? 'The model did not answer in time.' : `The model provider at ${new URL(base).host} cannot be reached. Is it running?`, 0, name === 'TimeoutError')
    }
    const text = await res.text()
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

  return {
    async chat({ model, messages, tools, maxTokens }) {
      const send = (msgs: ChatMessage[], native: boolean) => call('/chat/completions', {
        ...o.chatExtra, model, messages: msgs, max_tokens: maxTokens, stream: false,
        ...(native && tools.length ? { tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: wireSchema(t.parameters) } })) } : {}),
      })
      // native tool calls where the model takes them; otherwise text mode (tools as text, answers as JSON). Only a
      // refusal is answered with the second form: the first call did nothing, so nothing can happen twice
      const which = `${base} ${model}`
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
