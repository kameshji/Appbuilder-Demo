/**
 * Tool calls that work the same on every model (Claude, free OpenRouter models, Ollama): most model calls exist to pick
 * which tool to run with which arguments. No network here.
 *
 *  - Two formats, one result. A model's native tool calls, or a JSON answer {"tool": "<name>", "args": {...}} (also
 *    "name"/"arguments"/"parameters"/"input", and "method" for the tool name). Either becomes the same ToolCall.
 *  - Small faults are repaired here, before the run loop checks the arguments against the tool's schema (run.ts
 *    argsProblem, strict: unknown arguments are refused): code fences, text after the JSON, trailing commas, numbers
 *    and true/false written as text. Nothing else is guessed: a call that still does not fit is refused, never run.
 *  - Text mode, for a model or route without native tool calling: the tools go into the system text as short
 *    signatures, and the conversation's tool calls and results are written as plain messages.
 */
import type { ChatMessage, ChatResult, ToolCall, ToolSpec } from './provider.ts'

type Json = Record<string, unknown>
const isObj = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v)

/** the JSON object that starts at text[start] ('{'), by counting braces outside strings; its end index or -1 */
function objectEnd(text: string, start: number): number {
  let depth = 0
  let inString = false
  for (let i = start; i < text.length; i++) {
    const c = text[i]
    if (inString) {
      if (c === '\\') i++
      else if (c === '"') inString = false
    } else if (c === '"') inString = true
    else if (c === '{') depth++
    else if (c === '}' && --depth === 0) return i
  }
  return -1
}

const parse = (s: string): unknown => {
  try {
    return JSON.parse(s)
  } catch {
    // trailing commas are the most common fault of small models
    try {
      return JSON.parse(s.replace(/,\s*([}\]])/g, '$1'))
    } catch {
      return undefined
    }
  }
}

/**
 * The JSON object a model meant: the whole text, or the first {...} of it, or the first fenced block. `strict`: only
 * when the text (without a fence) starts with '{' or the object is in a fenced block, so an example in a prose
 * answer is never taken for a call.
 */
export function extractJsonObject(text: string, o: { strict?: boolean } = {}): Json | null {
  const fenced = /```(?:json|JSON)?\s*\n?([\s\S]*?)```/.exec(text)
  const candidates: string[] = []
  if (fenced) candidates.push(fenced[1]!.trim())
  const t = text.trim()
  if (!o.strict || t.startsWith('{')) candidates.push(t)
  for (const c of candidates) {
    const start = c.indexOf('{')
    if (start < 0 || (o.strict && start > 0)) continue
    const end = objectEnd(c, start)
    const v = parse(end < 0 ? c.slice(start) : c.slice(start, end + 1))
    if (isObj(v)) return v
  }
  return null
}

const NAME_KEYS = ['tool', 'name', 'tool_name', 'method'] as const
const ARGS_KEYS = ['args', 'arguments', 'parameters', 'input', 'params'] as const

/**
 * JSON that does not parse but starts like a call to a known tool ({"tool": "ask_person", "args": {... broken): a call
 * whose arguments are the raw text after "args", so the run loop's check refuses it (seen live: a free model wrote
 * "options": [","A","B"]). Never shown to the person as raw JSON, never run.
 */
function brokenCall(text: string, known: string[], id: string): ToolCall | null {
  const fenced = /```(?:json|JSON)?\s*\n?([\s\S]*?)(?:```|$)/.exec(text)
  const t = (fenced ? fenced[1]! : text).trim()
  if (!t.startsWith('{')) return null
  const m = new RegExp(`^\\{\\s*"(?:${NAME_KEYS.join('|')})"\\s*:\\s*"([^"]+)"`).exec(t)
  const name = m?.[1]?.trim()
  if (!name || !known.includes(name)) return null
  const a = new RegExp(`"(?:${ARGS_KEYS.join('|')})"\\s*:\\s*`).exec(t)
  return { id, name, args: a ? t.slice(a.index + a[0].length) : t }
}

/** a tool call written as text ({"tool": ..., "args": {...}}), or null when the text is an answer */
export function textToolCall(text: string, known: string[], id = 'call_text_0'): ToolCall | null {
  const obj = extractJsonObject(text, { strict: true })
  if (!obj) return brokenCall(text, known, id)
  const fn = isObj(obj.function) ? obj.function : obj
  // {"tool": "x", "method": "y"}: the known one of the two is the tool
  const names = NAME_KEYS.map((k) => fn[k]).filter((v): v is string => typeof v === 'string' && v.trim() !== '').map((v) => v.trim())
  if (!names.length) return null
  const name = names.find((n) => known.includes(n)) ?? names[0]!
  const argKey = ARGS_KEYS.find((k) => fn[k] !== undefined)
  let args: unknown = argKey ? fn[argKey] : {}
  if (!argKey) {
    // {"tool": "search_notes", "query": "milk"}: the other fields are the arguments
    const rest: Json = {}
    for (const [k, v] of Object.entries(fn)) if (!(NAME_KEYS as readonly string[]).includes(k) && k !== 'function') rest[k] = v
    args = rest
  }
  return { id, name, args: typeof args === 'string' ? args : JSON.stringify(args ?? {}) }
}

/**
 * Arguments as the run loop gets them: JSON text, with small faults repaired against the tool's schema (fences, text
 * after the object, trailing commas, "5" for a number, "true" for a boolean, [] or null for no arguments). Text that is
 * not JSON stays as it was, so the check says so.
 */
export function repairArgs(argsText: string, schema: Json): string {
  let v: unknown = argsText.trim() === '' ? {} : parse(argsText)
  if (v === undefined) v = extractJsonObject(argsText) ?? undefined
  // arguments sent as JSON inside a JSON string
  if (typeof v === 'string') v = extractJsonObject(v) ?? v
  // no arguments sent as [] or null (seen live: a hop on the way turns an empty {} into [])
  if (v === null || (Array.isArray(v) && !v.length)) v = {}
  if (!isObj(v)) return v === undefined ? argsText : JSON.stringify(v)
  const props = isObj(schema.properties) ? schema.properties : {}
  const out: Json = {}
  for (const [k, x] of Object.entries(v)) {
    const p = props[k]
    const type = isObj(p) ? p.type : undefined
    if (typeof x === 'string' && (type === 'integer' || type === 'number') && /^\s*-?\d+(\.\d+)?\s*$/.test(x)) out[k] = Number(x)
    else if (typeof x === 'string' && type === 'boolean' && /^\s*(true|false)\s*$/i.test(x)) out[k] = /true/i.test(x)
    else out[k] = x
  }
  return JSON.stringify(out)
}

/** a model answer in one shape whatever the model: a JSON tool call in the text becomes a tool call; arguments repaired */
export function normalizeResult(res: ChatResult, tools: ToolSpec[]): ChatResult & { fromText: boolean } {
  const known = tools.map((t) => t.name)
  let toolCalls = res.toolCalls
  let text = res.text
  let fromText = false
  if (!toolCalls.length && tools.length && text.trim()) {
    const c = textToolCall(text, known)
    if (c) {
      toolCalls = [c]
      text = ''
      fromText = true
    }
  }
  toolCalls = toolCalls.map((c) => {
    const t = tools.find((x) => x.name === c.name)
    return t ? { ...c, args: repairArgs(c.args, t.parameters) } : c
  })
  return { ...res, text, toolCalls, fromText }
}

/* ------------------------------------------------------------------ text mode */

const typeOf = (p: unknown): string => {
  if (!isObj(p)) return 'any'
  if (Array.isArray(p.enum)) return p.enum.map((e) => JSON.stringify(e)).join('|')
  return typeof p.type === 'string' ? p.type : 'any'
}
/** one line per tool: name(arg: type, optional?: type) - description */
export function toolSignature(t: ToolSpec, descChars = 100): string {
  const props = isObj(t.parameters.properties) ? t.parameters.properties : {}
  const required = Array.isArray(t.parameters.required) ? (t.parameters.required as string[]) : []
  const args = Object.entries(props).map(([k, p]) => `${k}${required.includes(k) ? '' : '?'}: ${typeOf(p)}`).join(', ')
  const d = t.description.length > descChars ? t.description.slice(0, descChars - 3) + '...' : t.description
  return `- ${t.name}(${args}) - ${d}`
}

export const TEXT_MODE_RULE = 'To use a tool, answer with ONLY this JSON and nothing else: {"tool": "<name>", "args": {<arguments>}}. One tool per answer. Otherwise answer the person normally.'

/** the tools as text, for a model without native tool calling */
export function textToolsPrompt(tools: ToolSpec[], descChars = 100): string {
  return `${TEXT_MODE_RULE}\nTools:\n${tools.map((t) => toolSignature(t, descChars)).join('\n')}`
}

/** a conversation for a model without native tool calling: the tools in the system text, calls and results as plain messages */
export function toTextMode(messages: ChatMessage[], tools: ToolSpec[]): ChatMessage[] {
  const out: ChatMessage[] = []
  const rule = textToolsPrompt(tools)
  let systemDone = false
  for (const m of messages) {
    if (m.role === 'system') {
      out.push({ role: 'system', content: systemDone ? m.content : `${m.content}\n\n${rule}` })
      systemDone = true
    } else if (m.role === 'assistant' && m.tool_calls?.length) {
      const calls = m.tool_calls.map((c) => JSON.stringify({ tool: c.function.name, args: parse(c.function.arguments) ?? c.function.arguments }))
      out.push({ role: 'assistant', content: [m.content, ...calls].filter(Boolean).join('\n') })
    } else if (m.role === 'tool') {
      out.push({ role: 'user', content: `Tool result (${m.tool_call_id ?? 'call'}):\n${m.content}` })
    } else out.push({ role: m.role, content: m.content })
  }
  if (!systemDone) out.unshift({ role: 'system', content: rule })
  return out
}

/** a provider refusal that means "this model or route cannot take native tools" (then text mode is tried once) */
export const toolsUnsupported = (status: number, message: string): boolean =>
  [400, 404, 422].includes(status) && /tool|function/i.test(message) && /support|not allowed|unsupported|unknown|invalid|no endpoints/i.test(message)
