/**
 * The assistant's answers as JSON (docs/plan/assistant-answer-format.md). The model writes one JSON object that says
 * which UI element shows it ("ui") and what is in it; this file is the decoder, shared by the server (which checks and
 * stores the answer in one clean shape) and the page (which shows it, also while it is still coming in).
 *
 *   { "ui": "rich", "blocks": [ { "type": "heading", "text": "Today" }, { "type": "bullets", "items": ["..."] } ] }
 *
 * "rich" (the default) is a board of formatted text: headings, paragraphs, lists, tables, facts, figures, notes. Other
 * elements come later; an answer whose "ui" this version does not know is shown as rich when it has blocks.
 * Inline formatting inside any text: **bold**, *italic*, `code`, [label](link) (inlineMd in assistant-ui.ts).
 *
 * Nothing here trusts the model: unknown block types and fields are dropped, sizes are capped, and an answer that is
 * not JSON at all is kept as the text it is (older answers are markdown or simple HTML, and still shown as before).
 */

export const ANSWER_UIS = ['rich'] as const
export type AnswerUi = (typeof ANSWER_UIS)[number]

export type Tone = 'info' | 'success' | 'warning' | 'danger'
export interface ListItem { text: string; items?: string[] }
export type RichBlock =
  | { type: 'heading'; text: string; level: 1 | 2 | 3 }
  | { type: 'paragraph'; text: string }
  | { type: 'bullets'; items: ListItem[] }
  | { type: 'numbered'; items: ListItem[] }
  | { type: 'checklist'; items: { text: string; done: boolean }[] }
  /** show: only the first rows in the answer (the most important, sorted by the model); the rest open with "See all" */
  | { type: 'table'; columns: string[]; rows: string[][]; caption?: string; show?: number }
  | { type: 'facts'; items: { label: string; value: string }[] }
  /** change: against the last period ("+12%"); good: whether that change is good news (sales up yes, costs up no) */
  | { type: 'stats'; items: StatItem[] }
  | { type: 'callout'; tone: Tone; title?: string; text: string }
  | { type: 'quote'; text: string; by?: string }
  | { type: 'code'; text: string; language?: string }
  | { type: 'divider' }
  /** next steps the person can take with one click: each sends its words to the assistant as their message */
  | { type: 'actions'; items: { label: string; say: string }[] }
export type BlockType = RichBlock['type']
export interface StatItem { label: string; value: string; note?: string; change?: string; good?: boolean }
export const BLOCK_TYPES: BlockType[] = ['heading', 'paragraph', 'bullets', 'numbered', 'checklist', 'table', 'facts', 'stats', 'callout', 'quote', 'code', 'divider', 'actions']

export interface AnswerDoc { ui: AnswerUi; blocks: RichBlock[] }

export const ANSWER_LIMITS = { blocks: 40, text: 4000, items: 40, subItems: 12, columns: 8, rows: 200, cell: 300, label: 120, code: 8000 } as const
const TONES: Tone[] = ['info', 'success', 'warning', 'danger']

/* ------------------------------------------------------------------ reading the model's text */

/** the text without a code fence around it (```json ... ```), trimmed */
function unfence(text: string): string {
  const t = text.trim()
  const m = /^```[a-zA-Z]*\s*\n?([\s\S]*?)(?:\n?```\s*)?$/.exec(t)
  return m ? m[1]!.trim() : t
}

/** the answer is JSON, or the start of it: an object that opens with "ui" or "blocks" */
export function looksJsonAnswer(text: string): boolean {
  const head = unfence(text).slice(0, 40).replace(/\s+/g, '')
  if (!head.startsWith('{')) return false
  return ['{"ui"', '{"blocks"'].some((k) => head.startsWith(k) || k.startsWith(head))
}

/**
 * JSON that is still being written, closed where it stopped: an open string is ended, a half-written key or value
 * dropped, open arrays and objects closed. Returns undefined when nothing parses yet.
 */
export function parsePartialJson(text: string): unknown {
  try { return JSON.parse(text) } catch { /* still coming in, or a small fault */ }
  // where the structure is, outside strings: the places the text may be cut back to
  const cuts: number[] = []
  let inString = false
  let escaped = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (inString) {
      if (escaped) escaped = false
      else if (c === '\\') escaped = true
      else if (c === '"') inString = false
      continue
    }
    if (c === '"') inString = true
    else if (c === '{' || c === '[') cuts.push(i + 1)
    else if (c === ',' || c === '}' || c === ']') cuts.push(c === ',' ? i : i + 1)
  }
  const close = (s: string): string => {
    const stack: string[] = []
    let str = false
    let esc = false
    for (const c of s) {
      if (str) {
        if (esc) esc = false
        else if (c === '\\') esc = true
        else if (c === '"') str = false
        continue
      }
      if (c === '"') str = true
      else if (c === '{') stack.push('}')
      else if (c === '[') stack.push(']')
      else if (c === '}' || c === ']') stack.pop()
    }
    let out = s
    if (str) out += esc ? '\\"' : '"'
    out = out.replace(/,\s*$/, '')
    return out + stack.reverse().join('')
  }
  // first the whole text closed (an open string keeps what it has so far), then cut back step by step
  const tries = [text.length, ...cuts.reverse()]
  for (const at of tries.slice(0, 60)) {
    try { return JSON.parse(close(text.slice(0, at))) } catch { /* cut further back */ }
  }
  return undefined
}

/* ------------------------------------------------------------------ checking it */

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown, max: number): string => {
  if (typeof v === 'string') return v.slice(0, max)
  if (typeof v === 'number' && Number.isFinite(v)) return String(v)
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  return ''
}
const listOf = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : [])

function listItems(v: unknown): ListItem[] {
  return listOf(v, ANSWER_LIMITS.items).map((x): ListItem | null => {
    if (isObj(x)) {
      const text = str(x.text ?? x.label ?? x.title, ANSWER_LIMITS.text)
      const items = listOf(x.items, ANSWER_LIMITS.subItems).map((y) => str(isObj(y) ? y.text : y, ANSWER_LIMITS.text)).filter(Boolean)
      return text || items.length ? { text, ...(items.length ? { items } : {}) } : null
    }
    const text = str(x, ANSWER_LIMITS.text)
    return text ? { text } : null
  }).filter((x): x is ListItem => !!x)
}

/** one block as the model wrote it, checked; null when nothing of it can be shown */
export function checkBlock(b: unknown): RichBlock | null {
  if (typeof b === 'string') return b.trim() ? { type: 'paragraph', text: b.slice(0, ANSWER_LIMITS.text) } : null
  if (!isObj(b)) return null
  const type = String(b.type ?? '').toLowerCase()
  const text = str(b.text, ANSWER_LIMITS.text)
  switch (type) {
    case 'heading': case 'title': case 'h1': case 'h2': case 'h3': {
      const n = Number(b.level ?? (type.startsWith('h') && type.length === 2 ? type[1] : 2))
      return text ? { type: 'heading', text: text.slice(0, 200), level: n === 1 ? 1 : n === 3 ? 3 : 2 } : null
    }
    case 'paragraph': case 'text': case 'p':
      return text ? { type: 'paragraph', text } : null
    case 'bullets': case 'list': case 'ul': case 'numbered': case 'ol': {
      const items = listItems(b.items)
      if (!items.length) return null
      return { type: type === 'numbered' || type === 'ol' || b.ordered === true ? 'numbered' : 'bullets', items }
    }
    case 'checklist': case 'todo': {
      const items = listOf(b.items, ANSWER_LIMITS.items).map((x) => (isObj(x) ? { text: str(x.text ?? x.label, ANSWER_LIMITS.text), done: x.done === true || x.checked === true } : { text: str(x, ANSWER_LIMITS.text), done: false })).filter((x) => x.text)
      return items.length ? { type: 'checklist', items } : null
    }
    case 'table': {
      let columns = listOf(b.columns ?? b.headers, ANSWER_LIMITS.columns).map((c) => str(isObj(c) ? c.label ?? c.name : c, ANSWER_LIMITS.label))
      // rows as arrays, or as objects keyed by column
      const raw = listOf(b.rows, ANSWER_LIMITS.rows)
      if (!columns.length && isObj(raw[0])) columns = Object.keys(raw[0]).slice(0, ANSWER_LIMITS.columns)
      if (!columns.length) return null
      const rows = raw.map((r) => (Array.isArray(r) ? columns.map((_, i) => str(r[i], ANSWER_LIMITS.cell)) : isObj(r) ? columns.map((c) => str(r[c], ANSWER_LIMITS.cell)) : null)).filter((r): r is string[] => !!r)
      const caption = str(b.caption ?? b.title, 200)
      const show = Math.floor(Number(b.show ?? b.preview ?? b.top))
      return { type: 'table', columns, rows, ...(caption ? { caption } : {}), ...(show >= 1 && show < rows.length ? { show } : {}) }
    }
    case 'facts': case 'keyvalue': case 'fields': {
      const src = Array.isArray(b.items) ? b.items : isObj(b.items) ? Object.entries(b.items).map(([label, value]) => ({ label, value })) : []
      const items = src.slice(0, ANSWER_LIMITS.items).map((x) => (isObj(x) ? { label: str(x.label ?? x.name ?? x.key, ANSWER_LIMITS.label), value: str(x.value, ANSWER_LIMITS.text) } : null)).filter((x): x is { label: string; value: string } => !!x && !!x.label)
      return items.length ? { type: 'facts', items } : null
    }
    case 'stats': case 'figures': case 'metrics': {
      const items = listOf(b.items, 8).map((x): StatItem | null => {
        if (!isObj(x)) return null
        const label = str(x.label ?? x.name, ANSWER_LIMITS.label)
        const value = str(x.value, 60)
        if (!label || !value) return null
        const note = str(x.note, 120)
        const change = str(x.change ?? x.delta, 30)
        // good news or not: as the model says, else from the sign (a rise is good unless it says otherwise)
        const good = typeof x.good === 'boolean' ? x.good : change ? !/^\s*[-−↓]/.test(change) : undefined
        return { label, value, ...(note ? { note } : {}), ...(change ? { change } : {}), ...(change && good !== undefined ? { good } : {}) }
      }).filter((x): x is StatItem => !!x)
      return items.length ? { type: 'stats', items } : null
    }
    case 'callout': case 'note': case 'alert': case 'tip': case 'warning': {
      const tone = TONES.includes(b.tone as Tone) ? (b.tone as Tone) : type === 'warning' ? 'warning' : type === 'tip' ? 'success' : 'info'
      const title = str(b.title, 200)
      return text || title ? { type: 'callout', tone, text, ...(title ? { title } : {}) } : null
    }
    case 'quote': {
      const by = str(b.by ?? b.author, 120)
      return text ? { type: 'quote', text, ...(by ? { by } : {}) } : null
    }
    case 'code': {
      const code = str(b.text ?? b.code, ANSWER_LIMITS.code)
      const language = str(b.language, 30)
      return code ? { type: 'code', text: code, ...(language ? { language } : {}) } : null
    }
    case 'divider': case 'hr': case 'separator':
      return { type: 'divider' }
    case 'actions': case 'buttons': case 'suggestions': case 'next': {
      const items = listOf(b.items, 3).map((x) => {
        const label = str(isObj(x) ? x.label ?? x.text : x, 60)
        const say = str(isObj(x) ? x.say ?? x.message ?? x.label ?? x.text : x, 500)
        return label && say ? { label, say } : null
      }).filter((x): x is { label: string; say: string } => !!x)
      return items.length ? { type: 'actions', items } : null
    }
    default:
      // a block of a type this version does not know: its text, if it has any, as a paragraph
      return text ? { type: 'paragraph', text } : null
  }
}

/** a parsed object as an answer: null when it is not one */
export function checkAnswerDoc(v: unknown): AnswerDoc | null {
  if (!isObj(v)) return null
  const raw = Array.isArray(v.blocks) ? v.blocks : typeof v.text === 'string' ? [{ type: 'paragraph', text: v.text }] : null
  if (!raw) return null
  const blocks = raw.slice(0, ANSWER_LIMITS.blocks).map(checkBlock).filter((b): b is RichBlock => !!b)
  return { ui: 'rich', blocks }
}

/**
 * The model's text as an answer document. partial: the text is still coming in (closed where it stopped). Null when
 * the text is not a JSON answer: it is then shown as the text it is.
 */
export function decodeAnswer(text: string, o: { partial?: boolean } = {}): AnswerDoc | null {
  if (!looksJsonAnswer(text)) return null
  const t = unfence(text)
  const v = o.partial ? parsePartialJson(t) : (() => { try { return JSON.parse(t) } catch { return parsePartialJson(t) } })()
  return checkAnswerDoc(v)
}

/** what the server stores: the answer in one clean JSON shape, or the text as it was when it is not a JSON answer */
export function normalizeAnswerText(text: string): string {
  const doc = decodeAnswer(text)
  return doc && doc.blocks.length ? JSON.stringify(doc) : text
}

/* ------------------------------------------------------------------ as plain text (copy, titles, notifications) */

const plainInline = (s: string) => s.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')

export function blockText(b: RichBlock): string {
  switch (b.type) {
    case 'heading': case 'paragraph': return plainInline(b.text)
    case 'bullets': return b.items.map((i) => `- ${plainInline(i.text)}${(i.items ?? []).map((x) => `\n  - ${plainInline(x)}`).join('')}`).join('\n')
    case 'numbered': return b.items.map((i, n) => `${n + 1}. ${plainInline(i.text)}${(i.items ?? []).map((x) => `\n   - ${plainInline(x)}`).join('')}`).join('\n')
    case 'checklist': return b.items.map((i) => `[${i.done ? 'x' : ' '}] ${plainInline(i.text)}`).join('\n')
    case 'table': return [b.caption ?? '', b.columns.join('\t'), ...b.rows.map((r) => r.map(plainInline).join('\t'))].filter(Boolean).join('\n')
    case 'facts': return b.items.map((i) => `${i.label}: ${plainInline(i.value)}`).join('\n')
    case 'stats': return b.items.map((i) => `${i.label}: ${i.value}${i.change ? ` ${i.change}` : ''}${i.note ? ` (${i.note})` : ''}`).join('\n')
    case 'callout': return [b.title, plainInline(b.text)].filter(Boolean).join(': ')
    case 'quote': return `"${plainInline(b.text)}"${b.by ? ` - ${b.by}` : ''}`
    case 'code': return b.text
    case 'divider': return '---'
    case 'actions': return ''
  }
}

/** an answer as plain text: a JSON answer read out block by block, any other text as it is */
export function answerPlainText(text: string): string {
  const doc = decodeAnswer(text)
  return doc ? doc.blocks.map(blockText).filter(Boolean).join('\n\n') : text
}

/* ------------------------------------------------------------------ what the model is told */

/** the part of the system prompt that says how to answer (the guidelines in short) */
export const ANSWER_FORMAT_PROMPT = [
  'Write every answer to the person as ONE JSON object and nothing else (no text before or after, no code fence):',
  '{"ui":"rich","blocks":[...]}',
  'Blocks, in reading order:',
  '{"type":"heading","text":"...","level":2} | {"type":"paragraph","text":"..."} | {"type":"bullets","items":["...",{"text":"...","items":["..."]}]} | {"type":"numbered","items":["..."]} | {"type":"checklist","items":[{"text":"...","done":false}]} | {"type":"table","columns":["..."],"rows":[["..."]],"caption":"...","show":3} | {"type":"facts","items":[{"label":"...","value":"..."}]} | {"type":"stats","items":[{"label":"...","value":"...","change":"+12%","good":true,"note":"..."}]} | {"type":"callout","tone":"info|success|warning|danger","title":"...","text":"..."} | {"type":"quote","text":"...","by":"..."} | {"type":"code","text":"...","language":"..."} | {"type":"divider"} | {"type":"actions","items":[{"label":"...","say":"..."}]}',
  'Inside any text: **bold**, *italic*, `code`, [label](link).',
  'You help a busy business owner act; you never hand them research. Show the result, not the work: never the tables you read along the way, never your method. Work the figures out yourself.',
  'Answer by the kind of question:',
  '1 Who / which / how much (who owes me, whom do I owe, late orders, low stock, best sellers, customers not back in 60 days): stats with the total and the count; then ONE table of the names with the figure that matters, biggest or most urgent first, ALL rows, "show":3; then actions. When no list has exactly what is asked (no paid column, say), answer from the closest list there is (jobs not done with their charge, unpaid orders), say in one line what that leaves out, and offer to keep it properly as an action button. Never answer a question with only a plan for new lists.',
  '2 One record (a customer\'s number, an order\'s status): facts; then actions (call, send the bill).',
  '3 What to do today / this week: one checklist in time order, nothing else.',
  '4 How is it going (this month, this week): stats for sales, costs and profit, each with "change" against the last period and "good"; then one line on why; then at most one callout for what needs attention.',
  '5 Do something (bill, reminder, note, expense): just do it with the tool; afterwards one short line, no repeat of what the change shows.',
  '6 Advice: one line with the answer, then at most 3 bullets.',
  '7 Something only the person can tell you (a choice, missing details, an amount): use the ask_person tool, never a question in prose. One question: a choice (add a detail line to each option when they differ in a way that matters). Several details: one form, with the field that fits each (radio or multi for a few options, select for many, slider for an amount or a rating, yesno, date, longtext).',
  'End with {"type":"actions"} only when there is a clear next step: 1 to 3 buttons, each a short label and "say", the exact request it sends for the person ("Send Sharma a payment reminder for ₹8,000").',
  'How to choose: a short reply is one paragraph, no heading. Several separate points: bullets. Steps in order: numbered. Things to do: checklist. Rows with the same fields (customers, orders, tasks): a table, money and numbers as written, with the currency. One record\'s details: facts. One to four key figures (totals, counts, money owed): stats, before the detail. A warning, a caution or a tip: callout. Use a heading only when the answer has two or more parts.',
  'Lead with the answer, then the detail. Usually under 150 words; longer only when the person asks for it or a table needs the rows. Never repeat tool results in full; say what matters.',
  `This format is for answers to the person only: tool calls, and the bare word CANNOT, stay as they are.`,
].join('\n')

/** the same rules for a model with little room for instructions (the PA Studio AI relay) */
export const ANSWER_FORMAT_SHORT = [
  'Help a busy owner act; no research, no method. "Who owes me" and the like: stats (total, count), then ONE table, biggest first, all rows, "show":3. No exact list: answer from the closest one, say what it leaves out; never only a plan for new lists.',
  'Answer as ONE JSON object only: {"ui":"rich","blocks":[...]}. Blocks: {"type":"paragraph","text"}, {"type":"heading","text"}, {"type":"bullets","items":[...]}, {"type":"numbered","items":[...]}, {"type":"table","columns":[...],"rows":[[...]],"show":3}, {"type":"facts","items":[{"label","value"}]}, {"type":"stats","items":[{"label","value"}]}, {"type":"callout","tone":"warning","text"}.',
  'Text may use **bold**. A short reply is one paragraph. Same-field rows: table. Key figures: stats first. Tool calls and CANNOT stay as they are.',
].join('\n')
