/**
 * The model provider of the assistant (Appbuilder Personal P6): one client for the OpenAI-compatible chat API, which
 * Ollama on this device speaks too (/v1/chat/completions, /v1/embeddings, /v1/models). Our own thin client: no agent
 * framework. The key, when there is one, goes only to the configured address; redirects are not followed, so it can
 * never be carried to another host. Nothing here logs a request or an answer.
 */
export interface ToolCall { id: string; name: string; args: string }
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[]
  tool_call_id?: string
}
export interface ToolSpec { name: string; description: string; parameters: Record<string, unknown> }
export interface ChatResult { text: string; toolCalls: ToolCall[]; tokensIn: number; tokensOut: number }
export interface Provider {
  chat(req: { model: string; messages: ChatMessage[]; tools: ToolSpec[]; maxTokens: number }): Promise<ChatResult>
  embed(model: string, texts: string[]): Promise<number[][]>
  listModels(): Promise<string[]>
}

export class ProviderError extends Error {}

export const CHAT_TIMEOUT_MS = 180_000
/** an answer larger than this is not read (a model answer is a few KB) */
const MAX_ANSWER_BYTES = 8 * 1024 * 1024

/** about how many tokens a text is, when the provider does not say (4 characters a token) */
export const roughTokens = (text: string): number => Math.ceil(text.length / 4)

export function createProvider(o: { baseUrl: string; key: string; fetchImpl?: typeof fetch; timeoutMs?: number; headers?: Record<string, string>; chatExtra?: Record<string, unknown> }): Provider {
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
      throw new ProviderError(name === 'TimeoutError' ? 'The model did not answer in time.' : `The model provider at ${new URL(base).host} cannot be reached. Is it running?`)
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
      throw new ProviderError(`The model provider answered ${res.status}${said ? `: ${said.slice(0, 300)}` : ''}.`)
    }
    if (!data || typeof data !== 'object') throw new ProviderError('The provider did not send a JSON answer. Check its address (it usually ends in /v1).')
    return data as Record<string, unknown>
  }

  return {
    async chat({ model, messages, tools, maxTokens }) {
      const data = await call('/chat/completions', {
        ...o.chatExtra, model, messages, max_tokens: maxTokens, stream: false,
        ...(tools.length ? { tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })) } : {}),
      })
      const msg = (data.choices as { message?: { content?: unknown; tool_calls?: unknown } }[] | undefined)?.[0]?.message
      if (!msg) throw new ProviderError('The provider sent an answer without a message.')
      const text = typeof msg.content === 'string' ? msg.content : ''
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
        text, toolCalls,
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
