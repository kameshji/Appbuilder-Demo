/**
 * The assistant's chat elements (Appbuilder Personal P6), shared by the server (run loop, routes) and the page. Pure:
 * no React, DOM or network. Every element comes from a structured answer that is checked here, never from free text,
 * and an element that does not pass the check falls back to plain text: nothing is run because of it.
 *
 *  - Ask: the model asks the person with the ask_person tool: a choice (buttons or chips, one or several) or a small
 *    form (text, number, date, time, a pick from a list). The answer is checked against the element, once.
 *  - Approval: a change the model wants (a task, a note, a row, a clip, a message) as an item with its fields; the
 *    person may edit the fields this file allows for the tool, and the edit is checked again on the server.
 *  - Confirm: deletes and sends (the tools with a confirm word) with their consequence in one line.
 *  - Receipt: after a change ran, a short line that links to where it is.
 *  - Answers: short markdown (ANSWER_MAX characters shown, the rest behind "Show all"), links as chips: a help topic
 *    of this app (only from HELP_TOPICS, never made up) or an external web address.
 */

import { ACTIVITY_PRIORITIES, ACTIVITY_STATUSES } from './system-tables.ts'

/* ------------------------------------------------------------------ ask: choice and small forms */

export const ASK_TOOL = 'ask_person'
export const ASK_LIMITS = { question: 300, options: 8, option: 80, detail: 160, fields: 8, label: 60, selectOptions: 20, text: 1000, longText: 4000, placeholder: 80, unit: 12 } as const
/**
 * text: one line; longtext: a few lines; number; date; time; select: a dropdown; radio: one of a few, as chips;
 * multi: several of a few, as chips; slider: a number between min and max (step, unit); yesno: a yes or no switch
 */
export type AskFieldType = 'text' | 'longtext' | 'number' | 'date' | 'time' | 'select' | 'radio' | 'multi' | 'slider' | 'yesno'
export const ASK_FIELD_TYPES: AskFieldType[] = ['text', 'longtext', 'number', 'date', 'time', 'select', 'radio', 'multi', 'slider', 'yesno']
const WITH_OPTIONS: AskFieldType[] = ['select', 'radio', 'multi']
export interface AskField {
  name: string; label: string; type: AskFieldType; options?: string[]; optional?: boolean
  /** slider: the range and the step (default 0 to 10, step 1), and a unit shown after the value (₹, %, km) */
  min?: number; max?: number; step?: number; unit?: string
  /** the grey example in an empty text field */
  placeholder?: string
}
export type AskElement =
  /** details: a short line under each option (same order); other: a "Something else" box for an answer in own words */
  | { kind: 'choice'; question: string; options: string[]; multiple: boolean; details?: string[]; other?: boolean }
  | { kind: 'form'; question: string; fields: AskField[] }
/**
 * a choice: the picked option(s), or the person's own words when other is on; a form: values by field name ('' for an
 * optional field left empty; a list for multi; "Yes" or "No" for yesno)
 */
export type AskAnswer = string | string[] | Record<string, string | number | string[]>

/** the tool the model asks with; its arguments are checked by the run loop (argsProblem), then by parseAsk */
export const ASK_SPEC = {
  name: ASK_TOOL,
  description: 'Asks the person and waits for the answer: use it when you need something from them to go on, instead of asking in prose. kind "choice" (one question): options (2-8 short texts, or {"label","detail"} for a short line under each), multiple true to pick several, other true (default) for a "Something else" box. kind "form" (several things at once, up to 8 fields): each {"label", "type", "optional": true}; type text (one line), longtext (a few lines), number, date, time, select (a dropdown, "options"), radio (one of a few, "options"), multi (several of a few, "options"), slider ("min","max","step","unit", for an amount, a budget or a rating), yesno; "placeholder" shows an example. Ask only what you cannot find yourself. Not for approving a change: changes are shown to the person anyway.',
  parameters: {
    type: 'object', additionalProperties: false, required: ['kind', 'question'],
    properties: {
      kind: { type: 'string', enum: ['choice', 'form'] },
      question: { type: 'string', maxLength: ASK_LIMITS.question },
      options: { type: 'array' },
      multiple: { type: 'boolean' },
      other: { type: 'boolean' },
      fields: { type: 'array' },
    },
  } as Record<string, unknown>,
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() && v.trim().length <= max ? v.trim() : null)

/** what the person reads when an element cannot be shown: the question and its options as plain lines */
export function askAsText(args: unknown): string {
  // arguments that are not JSON: only the question is taken from them, never the options
  const q1 = typeof args === 'string' ? /"question"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(args)?.[1] : undefined
  const a = isObj(args) ? args : q1 !== undefined ? { question: q1.replace(/\\(["\\/])/g, '$1').replace(/\\n/g, ' ') } : {}
  const q = typeof a.question === 'string' ? a.question.trim().slice(0, ASK_LIMITS.question) : ''
  const opts = Array.isArray(a.options) ? a.options.filter((o): o is string => typeof o === 'string' && !!o.trim()).slice(0, ASK_LIMITS.options).map((o) => `- ${o.trim().slice(0, ASK_LIMITS.option)}`) : []
  const fields = Array.isArray(a.fields) ? a.fields.map((f) => (isObj(f) && typeof f.label === 'string' ? `- ${f.label.trim().slice(0, ASK_LIMITS.label)}` : '')).filter(Boolean) : []
  return [q || 'The assistant has a question it could not show. Say again what you need.', ...opts, ...fields].join('\n')
}

/** the element the model asked for, checked; or the problem (then it is shown as plain text, nothing runs) */
export function parseAsk(args: unknown): { ok: true; element: AskElement } | { ok: false; problem: string } {
  if (!isObj(args)) return { ok: false, problem: 'the arguments are not an object' }
  const question = text(args.question, ASK_LIMITS.question)
  if (!question) return { ok: false, problem: 'question is missing or too long' }
  if (args.kind === 'choice') {
    if (!Array.isArray(args.options)) return { ok: false, problem: 'options must be a list' }
    // an option is a text, or {label, detail}
    const options = args.options.map((o) => text(isObj(o) ? o.label ?? o.text : o, ASK_LIMITS.option))
    if (options.some((o) => o === null)) return { ok: false, problem: `every option must be a text of at most ${ASK_LIMITS.option} characters` }
    if (options.length < 2 || options.length > ASK_LIMITS.options) return { ok: false, problem: `give 2 to ${ASK_LIMITS.options} options` }
    if (new Set(options.map((o) => o!.toLowerCase())).size !== options.length) return { ok: false, problem: 'two options are the same' }
    if (args.fields !== undefined) return { ok: false, problem: 'a choice has no fields' }
    if (args.multiple !== undefined && typeof args.multiple !== 'boolean') return { ok: false, problem: 'multiple must be true or false' }
    if (args.other !== undefined && typeof args.other !== 'boolean') return { ok: false, problem: 'other must be true or false' }
    const details = args.options.map((o) => (isObj(o) && typeof o.detail === 'string' ? o.detail.trim().slice(0, ASK_LIMITS.detail) : ''))
    return { ok: true, element: { kind: 'choice', question, options: options as string[], multiple: args.multiple === true, ...(details.some(Boolean) ? { details } : {}), ...(args.other !== false ? { other: true } : {}) } }
  }
  if (args.kind === 'form') {
    if (!Array.isArray(args.fields) || !args.fields.length || args.fields.length > ASK_LIMITS.fields) return { ok: false, problem: `give 1 to ${ASK_LIMITS.fields} fields` }
    if (args.options !== undefined || args.multiple !== undefined) return { ok: false, problem: 'a form has fields, not options' }
    const fields: AskField[] = []
    for (const [i, f] of args.fields.entries()) {
      if (!isObj(f)) return { ok: false, problem: `field ${i + 1} is not an object` }
      // "(optional)" in the label: the card says it already
      const label = text(typeof f.label === 'string' ? f.label.replace(/\s*\(optional\)\s*$/i, '') : f.label, ASK_LIMITS.label)
      if (!label) return { ok: false, problem: `field ${i + 1} needs a label of at most ${ASK_LIMITS.label} characters` }
      const type = f.type === undefined ? 'text' : f.type
      if (!ASK_FIELD_TYPES.includes(type as AskFieldType)) return { ok: false, problem: `field "${label}" has an unknown type` }
      for (const k of Object.keys(f)) if (!['name', 'label', 'type', 'options', 'optional', 'min', 'max', 'step', 'unit', 'placeholder'].includes(k)) return { ok: false, problem: `field "${label}" has an unknown part "${k}"` }
      let options: string[] | undefined
      if (WITH_OPTIONS.includes(type as AskFieldType)) {
        if (!Array.isArray(f.options)) return { ok: false, problem: `field "${label}" needs options` }
        const o = f.options.map((x) => text(x, ASK_LIMITS.option))
        if (!o.length || o.length > ASK_LIMITS.selectOptions || o.some((x) => x === null)) return { ok: false, problem: `field "${label}" needs 1 to ${ASK_LIMITS.selectOptions} short options` }
        options = o as string[]
      } else if (f.options !== undefined) return { ok: false, problem: `field "${label}" is not a select, radio or multi, so it has no options` }
      const range: Pick<AskField, 'min' | 'max' | 'step' | 'unit'> = {}
      if (type === 'slider') {
        const nr = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)
        const min = nr(f.min, 0), max = nr(f.max, 10), step = nr(f.step, 1)
        if (!(max > min) || !(step > 0) || (max - min) / step > 100_000) return { ok: false, problem: `field "${label}": the slider needs min below max and a step above 0` }
        Object.assign(range, { min, max, step }, typeof f.unit === 'string' && f.unit.trim() ? { unit: f.unit.trim().slice(0, ASK_LIMITS.unit) } : {})
      } else if (f.min !== undefined || f.max !== undefined || f.step !== undefined || f.unit !== undefined) return { ok: false, problem: `field "${label}" is not a slider, so it has no min, max, step or unit` }
      const placeholder = typeof f.placeholder === 'string' && f.placeholder.trim() ? f.placeholder.trim().slice(0, ASK_LIMITS.placeholder) : ''
      if (f.optional !== undefined && typeof f.optional !== 'boolean') return { ok: false, problem: `field "${label}": optional must be true or false` }
      // the name the answer uses: the one given, or the label as a key; unique
      const name = (typeof f.name === 'string' && /^[A-Za-z][\w]{0,39}$/.test(f.name) ? f.name : label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40)) || `field_${i + 1}`
      if (fields.some((x) => x.name === name)) return { ok: false, problem: `two fields are called "${name}"` }
      fields.push({ name, label, type: type as AskFieldType, ...(options ? { options } : {}), ...range, ...(placeholder ? { placeholder } : {}), ...(f.optional === true ? { optional: true } : {}) })
    }
    return { ok: true, element: { kind: 'form', question, fields } }
  }
  return { ok: false, problem: 'kind must be "choice" or "form"' }
}

const validDate = (s: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(s + 'T00:00:00Z')
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

/** the person's answer, checked against the element: the clean answer, or what is wrong with it */
export function checkAnswer(el: AskElement, answer: unknown): { ok: true; answer: AskAnswer } | { ok: false; problem: string } {
  if (el.kind === 'choice') {
    const picked = Array.isArray(answer) ? answer : [answer]
    // the person's own words in the "Something else" box: one text that is not an option
    const own = picked.filter((p) => typeof p === 'string' && !el.options.includes(p))
    if (el.other && own.length === 1 && typeof own[0] === 'string' && own[0].trim()) {
      const w = own[0].trim()
      if (w.length > ASK_LIMITS.text) return { ok: false, problem: `Write at most ${ASK_LIMITS.text} characters.` }
      const rest = picked.filter((p) => p !== own[0]) as string[]
      if (!el.multiple && rest.length) return { ok: false, problem: 'Pick one option.' }
      return { ok: true, answer: el.multiple ? [...rest, w] : w }
    }
    if (!picked.length || picked.some((p) => typeof p !== 'string' || !el.options.includes(p))) return { ok: false, problem: 'Pick one of the options.' }
    if (new Set(picked).size !== picked.length) return { ok: false, problem: 'An option is picked twice.' }
    if (!el.multiple && picked.length !== 1) return { ok: false, problem: 'Pick one option.' }
    return { ok: true, answer: el.multiple ? (picked as string[]) : (picked[0] as string) }
  }
  if (!isObj(answer)) return { ok: false, problem: 'Fill in the form.' }
  for (const k of Object.keys(answer)) if (!el.fields.some((f) => f.name === k)) return { ok: false, problem: `"${k}" is not a field of this form.` }
  const out: Record<string, string | number | string[]> = {}
  for (const f of el.fields) {
    const v = answer[f.name]
    const empty = v === undefined || v === null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length)
    if (empty) {
      if (!f.optional) return { ok: false, problem: `Fill in ${f.label}.` }
      out[f.name] = ''
      continue
    }
    if (f.type === 'multi') {
      const list = Array.isArray(v) ? v : [v]
      if (list.some((x) => typeof x !== 'string' || !f.options!.includes(x)) || new Set(list).size !== list.length) return { ok: false, problem: `Pick ${f.label} from the list.` }
      out[f.name] = f.options!.filter((o) => list.includes(o))
      continue
    }
    if (f.type === 'slider') {
      const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
      if (!Number.isFinite(n) || n < f.min! || n > f.max!) return { ok: false, problem: `${f.label} must be between ${f.min} and ${f.max}.` }
      out[f.name] = n
      continue
    }
    if (f.type === 'yesno') {
      const y = v === true || v === 'Yes' || v === 'yes' ? 'Yes' : v === false || v === 'No' || v === 'no' ? 'No' : ''
      if (!y) return { ok: false, problem: `Answer ${f.label} with yes or no.` }
      out[f.name] = y
      continue
    }
    if (f.type === 'number') {
      const n = typeof v === 'number' ? v : typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v) ? Number(v) : NaN
      if (!Number.isFinite(n)) return { ok: false, problem: `${f.label} must be a number.` }
      out[f.name] = n
      continue
    }
    if (typeof v !== 'string') return { ok: false, problem: `${f.label} must be text.` }
    const s = v.trim()
    if (f.type === 'date' && !validDate(s)) return { ok: false, problem: `${f.label} must be a date (YYYY-MM-DD).` }
    if (f.type === 'time' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(s)) return { ok: false, problem: `${f.label} must be a time (HH:MM).` }
    if ((f.type === 'select' || f.type === 'radio') && !f.options!.includes(s)) return { ok: false, problem: `Pick ${f.label} from the list.` }
    const most = f.type === 'longtext' ? ASK_LIMITS.longText : ASK_LIMITS.text
    if (s.length > most) return { ok: false, problem: `${f.label} has more than ${most} characters.` }
    out[f.name] = s
  }
  return { ok: true, answer: out }
}

/** one answered field in words: a list joined, a slider with its unit; '' when left empty */
export function fieldValue(f: AskField, v: string | number | string[] | undefined): string {
  if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) return ''
  if (Array.isArray(v)) return v.join(', ')
  if (f.type === 'slider' && f.unit) return /^[₹$€£]$/.test(f.unit) ? `${f.unit}${v}` : f.unit.startsWith('%') ? `${v}${f.unit}` : `${v} ${f.unit}`
  return String(v)
}

/** the answer as the model reads it */
export function answerText(el: AskElement, a: AskAnswer): string {
  if (el.kind === 'choice') return `The person picked: ${Array.isArray(a) ? a.join(', ') : String(a)}`
  return `The person answered:\n${el.fields.map((f) => `${f.label}: ${fieldValue(f, (a as Record<string, string | number | string[]>)[f.name]) || '(left empty)'}`).join('\n')}`
}

/* ------------------------------------------------------------------ approval: the item and what may be edited */

export type ItemKind = 'task' | 'note' | 'clip' | 'row' | 'lists' | 'message' | 'automation' | 'change'
export interface ItemField { path: string; label: string; value: string; editable: boolean; multiline?: boolean; options?: string[]; kind?: 'text' | 'date' | 'number' }
export interface ApprovalItem { kind: ItemKind; fields: ItemField[] }

interface ToolShape { kind: ItemKind; labels: Record<string, string>; editable: string[]; multiline?: string[]; options?: Record<string, string[]>; dates?: string[]; hidden?: string[]; editValues?: boolean; numbers?: string[]; json?: string[]; words?: Record<string, Record<string, string>> }
/** per changing tool: what the item is, the field labels, which fields the person may edit before approving */
const SHAPES: Record<string, ToolShape> = {
  create_task: { kind: 'task', labels: { subject: 'Subject', due: 'Due', remind_at: 'Remind at', repeat: 'Repeats', priority: 'Priority', description: 'Description' }, editable: ['subject', 'due', 'remind_at', 'repeat', 'priority', 'description'], multiline: ['description'], options: { priority: ACTIVITY_PRIORITIES, repeat: ['daily', 'weekdays', 'weekly', 'monthly'] }, dates: ['due'] },
  update_task: { kind: 'task', labels: { subject: 'Subject', due: 'Due', priority: 'Priority', status: 'Status', description: 'Description' }, editable: ['subject', 'due', 'priority', 'status', 'description'], multiline: ['description'], options: { priority: ACTIVITY_PRIORITIES, status: ACTIVITY_STATUSES }, dates: ['due'], hidden: ['id'] },
  complete_task: { kind: 'task', labels: {}, editable: [], hidden: ['id'] },
  write_note: { kind: 'note', labels: { title: 'Title', text: 'Text' }, editable: ['title', 'text'], multiline: ['text'] },
  append_to_note: { kind: 'note', labels: { title: 'Note', text: 'Text to add' }, editable: ['text'], multiline: ['text'], hidden: ['id'] },
  add_clip: { kind: 'clip', labels: { text: 'Text' }, editable: ['text'], multiline: ['text'] },
  create_row: { kind: 'row', labels: { table: 'Table' }, editable: [], editValues: true },
  update_row: { kind: 'row', labels: { table: 'Table' }, editable: [], editValues: true, hidden: ['id'] },
  delete_row: { kind: 'row', labels: { table: 'Table' }, editable: [], hidden: ['id'] },
  add_to_row: { kind: 'row', labels: { table: 'List', column: 'Column', amount: 'Amount' }, editable: ['amount'], numbers: ['amount'], hidden: ['id'] },
  // edited on its own card (PlanCard): the whole plan comes back as JSON and is checked again on the server
  set_up_lists: { kind: 'lists', labels: { lists: 'Lists' }, editable: ['lists'], json: ['lists'] },
  // the new columns are said in words by the preview
  add_columns: { kind: 'change', labels: { table: 'List' }, editable: [], hidden: ['columns'] },
  // the preview names the dashboard or automation and says the changes; the id and the JSON are not shown
  change_dashboard: { kind: 'change', labels: {}, editable: [], hidden: ['dashboard', 'changes'] },
  change_automation: { kind: 'change', labels: {}, editable: [], hidden: ['automation', 'changes'] },
  send_message: { kind: 'message', labels: { to: 'To', text: 'Message' }, editable: ['text'], multiline: ['text'] },
  set_up_automation: { kind: 'automation', words: { recipe: { dues_reminder: 'Who still owes', new_entry_alert: 'Tell me about new entries', daily_brief: 'Morning brief', totals: 'Totals' } }, labels: { recipe: 'Kind', table: 'List', name_column: 'Named by', amount_column: 'Amount', minus_column: 'Minus', every: 'Every', on: 'On', time: 'Time' }, editable: ['every', 'on', 'time'], options: { every: ['day', 'week', 'month'] } },
  // the changes are said in words by the preview; their JSON is not shown
  make_app: { kind: 'change', labels: { name: 'App', lists: 'Lists', device: 'For' }, editable: ['name'] },
  change_app: { kind: 'change', labels: { app: 'App' }, editable: [], hidden: ['changes'] },
  send_email: { kind: 'message', labels: { from: 'From', to: 'To', subject: 'Subject', text: 'E-mail' }, editable: ['to', 'subject', 'text'], multiline: ['text'] },
}
const show = (v: unknown): string => (v === null || v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v))

/** a changing tool call as an item with its fields; null when the arguments are not an object */
export function approvalItem(tool: string, args: unknown): ApprovalItem | null {
  if (!isObj(args)) return null
  const s = SHAPES[tool] ?? { kind: 'change', labels: {}, editable: [] }
  const fields: ItemField[] = []
  for (const [k, v] of Object.entries(args)) {
    if (s.hidden?.includes(k)) continue
    if (k === 'values' && isObj(v)) {
      for (const [c, x] of Object.entries(v)) {
        const scalar = x === null || ['string', 'number', 'boolean'].includes(typeof x)
        fields.push({ path: `values.${c}`, label: c, value: show(x), editable: !!s.editValues && scalar && typeof x !== 'boolean', ...(typeof x === 'number' ? { kind: 'number' as const } : {}) })
      }
      continue
    }
    const label = s.labels[k] ?? k
    // a fixed value in plain words (not editable, so the model's own value is never replaced)
    const word = typeof v === 'string' && !s.editable.includes(k) ? s.words?.[k]?.[v] : undefined
    // a list of names (make_app's lists) as words; a list edited as JSON stays JSON
    const words = Array.isArray(v) && v.every((x) => typeof x === 'string') && !s.json?.includes(k) ? v.join(', ') : undefined
    fields.push({ path: k, label, value: word ?? words ?? show(v), editable: s.editable.includes(k) && (typeof v === 'string' || v === undefined || (!!s.numbers?.includes(k) && typeof v === 'number')), ...(s.numbers?.includes(k) ? { kind: 'number' as const } : {}), ...(s.multiline?.includes(k) ? { multiline: true } : {}), ...(s.options?.[k] ? { options: s.options[k] } : {}), ...(s.dates?.includes(k) ? { kind: 'date' as const } : {}) })
  }
  // an editable field the model left out can still be filled in (a due date, a priority)
  for (const k of s.editable) if (!(k in args) && s.labels[k]) fields.push({ path: k, label: s.labels[k]!, value: '', editable: true, ...(s.multiline?.includes(k) ? { multiline: true } : {}), ...(s.options?.[k] ? { options: s.options[k] } : {}), ...(s.dates?.includes(k) ? { kind: 'date' as const } : {}) })
  return { kind: s.kind, fields }
}

/**
 * The person's edits applied to the model's arguments: only fields this file marks editable for the tool, the value
 * kept in its type. The result is checked again by the server against the tool (argsProblem, preview) before it runs.
 */
export function applyEdits(tool: string, args: unknown, edits: unknown): { ok: true; args: Record<string, unknown> } | { ok: false; problem: string } {
  if (!isObj(args)) return { ok: false, problem: 'This call cannot be edited.' }
  if (!isObj(edits)) return { ok: false, problem: 'The edits are not readable.' }
  const s = SHAPES[tool]
  const out: Record<string, unknown> = { ...args, ...(isObj(args.values) ? { values: { ...args.values } } : {}) }
  for (const [path, v] of Object.entries(edits)) {
    if (typeof v !== 'string' || v.length > 50_000) return { ok: false, problem: `The value for ${path} is not a text.` }
    if (path.startsWith('values.')) {
      const col = path.slice(7)
      const vals = out.values as Record<string, unknown> | undefined
      if (!s?.editValues || !vals || !(col in vals)) return { ok: false, problem: `${col} cannot be edited here.` }
      const before = vals[col]
      if (typeof before === 'boolean') return { ok: false, problem: `${col} cannot be edited here.` }
      if (typeof before === 'number') {
        if (!/^\s*-?\d+(\.\d+)?\s*$/.test(v)) return { ok: false, problem: `${col} must be a number.` }
        vals[col] = Number(v)
      } else vals[col] = v
      continue
    }
    if (s?.json?.includes(path)) {
      let parsed: unknown
      try { parsed = JSON.parse(v) } catch { return { ok: false, problem: `${path} is not readable.` } }
      if (!Array.isArray(parsed)) return { ok: false, problem: `${path} must be a list.` }
      out[path] = parsed
      continue
    }
    if (s?.numbers?.includes(path)) {
      if (!/^\s*-?\d+(\.\d+)?\s*$/.test(v)) return { ok: false, problem: `${s.labels[path] ?? path} must be a number.` }
      out[path] = Number(v)
      continue
    }
    if (!s || !s.editable.includes(path) || (path in args && typeof args[path] !== 'string')) return { ok: false, problem: `${path} cannot be edited here.` }
    // an optional field emptied is left out
    if (!v.trim() && !(path in args)) continue
    if (!v.trim()) delete out[path]
    else out[path] = v.trim()
  }
  return { ok: true, args: out }
}

/* ------------------------------------------------------------------ receipts, help topics, links */

export interface LinkTo { title: string; href: string }
/** where a change can be seen after it ran: a page of this app; null when there is none */
export function receiptFor(tool: string, result: unknown): LinkTo | null {
  const r = isObj(result) ? result : {}
  const name = (k: string) => (typeof r[k] === 'string' && r[k] ? `: ${String(r[k]).slice(0, 80)}` : '')
  switch (tool) {
    case 'create_task': case 'update_task': case 'complete_task': return { title: `Task${name('subject')}`, href: '#u-tasks' }
    case 'write_note': case 'append_to_note': return { title: `Note${name('title')}`, href: '#u-notes' }
    case 'add_clip': return { title: 'Clipboard', href: '#u-clipboard' }
    case 'create_event': return { title: `Event${name('title')}`, href: '#u-calendar' }
    case 'record_sale': case 'record_payment': return { title: `Bill${name('title')}`, href: '#u-business?tab=bills' }
    case 'add_customer_or_supplier': return { title: `Customer${name('title')}`, href: '#u-business?tab=people' }
    case 'add_product': return { title: `Product${name('title')}`, href: '#u-business?tab=items' }
    case 'add_staff': case 'pay_staff': return { title: `Staff${name('title')}`, href: '#u-business?tab=staff' }
    case 'set_up_lists': return { title: `Lists${name('title')}`, href: '#tables' }
    case 'add_columns': return { title: `List${name('title')}`, href: '#tables' }
    case 'change_dashboard': return { title: `Dashboard${name('title')}`, href: typeof r.id === 'string' ? `#u-dashboards?d=${r.id}` : '#u-dashboards' }
    case 'change_automation': return { title: `Automation${name('title')}`, href: typeof r.id === 'string' ? `#flow-${r.id}` : '#flows' }
    case 'create_row': case 'update_row': case 'delete_row': case 'add_to_row': return { title: `List${name('title') || name('table')}`, href: '#tables' }
    case 'send_message': return { title: `Message${name('to')}`, href: '#u-community' }
    case 'set_up_automation': return { title: `Automation${name('title')}`, href: '#flows' }
    case 'send_email': return { title: `E-mail${name('subject')}`, href: '#u-mail' }
    // a web page the person asked to see: opened in the in-app browser (the page knows http addresses are web pages)
    case 'open_web_page': return typeof r.opened === 'string' && /^https?:\/\//.test(r.opened) ? { title: `Web page${name('host')}`, href: r.opened } : null
    // a link saved for the assistant: the chip opens it
    case 'save_link': return typeof r.address === 'string' && /^https?:\/\//.test(r.address) ? { title: `Link${name('title')}`, href: r.address } : null
    default: return null
  }
}

/* ------------------------------------------------------------------ views: results shown as screens */

/**
 * What a tool's result looks like in the chat (AI first, phase 2: docs/plan/ai-first-restructure.md): a table of rows,
 * a card for one record, or a bar chart. Built here from the tool's OWN result (data the workspace returned), never
 * from text the model wrote: the model cannot put a number or a row on screen that the workspace did not give.
 */
export type View =
  | { type: 'table'; title: string; columns: string[]; rows: string[][]; more: boolean; href?: string }
  | { type: 'card'; title: string; fields: [string, string][]; href?: string }
  | { type: 'chart'; title: string; labels: string[]; values: number[]; measure: string; total?: number; href?: string }
  /** lists just made (set_up_lists): their columns, and the button that makes an app for them */
  | { type: 'lists'; title: string; lists: { table: string; title: string; columns: string[] }[] }
  /** an app the assistant made or changed (make_app, change_app): what was done, and the button that opens it */
  | { type: 'app'; title: string; app: string; made: boolean; changes: string[] }
  /** a WhatsApp message drafted for the person to send themselves (draft_whatsapp): nothing leaves until they tap */
  | { type: 'share'; title: string; text: string; phone: string; to: string }
  /** a bill made from a list's entries or the items said (make_bill): printed or shared by the person */
  | { type: 'bill'; title: string; from: string; to: string; date: string; lines: BillLine[]; total: number; paid: number | null; due: number | null; note: string; phone: string }
export const VIEW_LIMITS = { rows: 20, columns: 8, cell: 80, fields: 10, bars: 12 } as const

const cell = (v: unknown): string => {
  if (v === null || v === undefined) return ''
  const t = typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v)
  // a date-time as the date (most cells hold a date; the time is noise in a table)
  const d = /^(\d{4}-\d{2}-\d{2})T00:00:00(\.000)?Z$/.exec(t)
  const s = d ? d[1]! : t
  return s.length > VIEW_LIMITS.cell ? s.slice(0, VIEW_LIMITS.cell - 1) + '…' : s
}
const strOf = (v: unknown): string => (typeof v === 'string' ? v : '')

export interface BillLine { item: string; qty: number | null; rate: number | null; amount: number }
const money = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 })
/** a bill as plain text, for WhatsApp or an e-mail */
export function billText(b: Extract<View, { type: 'bill' }>): string {
  const out = [`Bill from ${b.from} to ${b.to}, ${b.date}`]
  for (const l of b.lines) out.push(`- ${l.item}${l.qty !== null && l.rate !== null ? ` (${money(l.qty)} x ${money(l.rate)})` : l.qty !== null && l.qty !== 1 ? ` x ${money(l.qty)}` : ''}: ${money(l.amount)}`)
  out.push(`Total: ${money(b.total)}`)
  if (b.paid !== null) out.push(`Paid: ${money(b.paid)}`, `Due: ${money(b.due ?? b.total - b.paid)}`)
  if (b.note) out.push('', b.note)
  return out.join(String.fromCharCode(10))
}
export const WHATSAPP_MAX = 2000
/**
 * A phone number as WhatsApp's link wants it: digits with the country code. A 10-digit Indian mobile number (or one
 * written with a leading 0) gets 91; anything that is not 8 to 15 digits is no number ('': the person picks the chat).
 */
export function waPhone(raw: string): string {
  let d = raw.replace(/[^0-9]/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  if (d.length === 11 && d.startsWith('0') && /^[6-9]/.test(d.slice(1))) d = d.slice(1)
  if (d.length === 10 && /^[6-9]/.test(d)) d = '91' + d
  return d.length >= 8 && d.length <= 15 ? d : ''
}
/** the link that opens WhatsApp with the text written (the person still presses send there) */
export const whatsappLink = (text: string, phone = ''): string => `https://wa.me/${waPhone(phone)}?text=${encodeURIComponent(text.slice(0, WHATSAPP_MAX))}`

/** the view of a tool's result, or null (nothing to show beyond the receipt) */
export function viewFor(tool: string, result: unknown): View | null {
  if (tool === 'list_tasks' && Array.isArray(result)) {
    const rows = result.filter(isObj)
    if (!rows.length) return null
    return { type: 'table', title: 'Tasks', columns: ['Task', 'Due', 'Status', 'Priority'], rows: rows.slice(0, VIEW_LIMITS.rows).map((r) => [cell(r.subject), cell(r.due), cell(r.status), cell(r.priority)]), more: rows.length > VIEW_LIMITS.rows, href: '#u-tasks' }
  }
  if (!isObj(result)) return null
  // what a search of the person's own notes and lists found: where, what, when, how well it fits
  if (tool === 'search_knowledge' && Array.isArray(result.results)) {
    const rows = result.results.filter(isObj)
    if (!rows.length) return null
    const where = (v: unknown) => { const w = strOf(v); return w.charAt(0).toUpperCase() + w.slice(1) }
    return { type: 'table', title: 'Found in your notes and lists', columns: ['In', 'Title', 'Date', 'Fit'], rows: rows.slice(0, VIEW_LIMITS.rows).map((r) => [where(r.source), cell(r.title), cell(r.date), r.fit === 'strong' ? 'Strong' : 'Weak']), more: false }
  }
  const r = result
  if (tool === 'read_rows' && Array.isArray(r.rows) && Array.isArray(r.columns)) {
    const cols = r.columns.filter(isObj).slice(0, VIEW_LIMITS.columns)
    const rows = r.rows.filter(isObj)
    if (!rows.length || !cols.length) return null
    return {
      type: 'table', title: strOf(r.title) || strOf(r.table), columns: cols.map((c) => strOf(c.title) || strOf(c.name)),
      rows: rows.slice(0, VIEW_LIMITS.rows).map((row) => cols.map((c) => cell(row[strOf(c.name)]))), more: r.more === true || rows.length > VIEW_LIMITS.rows, href: '#tables',
    }
  }
  if (tool === 'list_events' && Array.isArray(r.events)) {
    const rows = r.events.filter(isObj)
    if (!rows.length) return null
    return { type: 'table', title: 'Calendar', columns: ['Event', 'When', 'Place'], rows: rows.slice(0, VIEW_LIMITS.rows).map((e) => [cell(e.title), cell(e.when), cell(e.place)]), more: rows.length > VIEW_LIMITS.rows, href: '#u-calendar' }
  }
  if (tool === 'summarize_table' && Array.isArray(r.groups)) {
    const g = r.groups.filter(isObj).filter((x) => typeof x.value === 'number' && Number.isFinite(x.value)).slice(0, VIEW_LIMITS.bars)
    if (!g.length) return null
    return { type: 'chart', title: strOf(r.title) || strOf(r.table), labels: g.map((x) => cell(x.label) || '(empty)'), values: g.map((x) => x.value as number), measure: strOf(r.measure) || 'Count', ...(typeof r.total === 'number' && Number.isFinite(r.total) ? { total: r.total } : {}), href: '#tables' }
  }
  if (tool === 'set_up_lists' && Array.isArray(r.lists)) {
    const lists = r.lists.filter(isObj).filter((l) => typeof l.table === 'string' && l.table).slice(0, 6)
      .map((l) => ({ table: strOf(l.table), title: cell(l.title) || strOf(l.table), columns: (Array.isArray(l.columns) ? l.columns : []).slice(0, 12).map(cell) }))
    if (!lists.length) return null
    return { type: 'lists', title: lists.length === 1 ? 'New list' : `${lists.length} new lists`, lists }
  }
  if ((tool === 'make_app' || tool === 'change_app') && typeof r.app === 'string' && r.app) {
    const changes = (Array.isArray(r.changes) ? r.changes : []).filter((x): x is string => typeof x === 'string').slice(0, 20).map((x) => (x.length > 160 ? x.slice(0, 159) + '…' : x))
    return { type: 'app', title: cell(r.title) || 'App', app: r.app, made: tool === 'make_app', changes }
  }
  if (tool === 'make_bill' && Array.isArray(r.lines) && typeof r.total === 'number') {
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
    const lines = r.lines.filter(isObj).slice(0, 30).map((l) => ({ item: cell(l.item), qty: num(l.qty), rate: num(l.rate), amount: num(l.amount) ?? 0 }))
    if (!lines.length) return null
    return { type: 'bill', title: strOf(r.title) || 'Bill', from: cell(r.from), to: cell(r.to), date: strOf(r.date), lines, total: r.total, paid: num(r.paid), due: num(r.due), note: strOf(r.note).slice(0, 500), phone: waPhone(strOf(r.phone)) }
  }
  if (tool === 'draft_whatsapp' && typeof r.text === 'string' && r.text) {
    const to = strOf(r.to)
    return { type: 'share', title: to ? `WhatsApp to ${to}` : 'WhatsApp message', text: r.text.slice(0, WHATSAPP_MAX), phone: waPhone(strOf(r.phone)), to }
  }
  if (Array.isArray(r.record)) {
    const fields = r.record.filter((f): f is [string, unknown] => Array.isArray(f) && f.length === 2 && typeof f[0] === 'string').slice(0, VIEW_LIMITS.fields).map(([k, v]) => [k, cell(v)] as [string, string])
    if (!fields.length) return null
    const link = receiptFor(tool, result)
    return { type: 'card', title: strOf(r.title) || (tool.includes('task') ? 'Task' : 'Row'), fields, ...(link ? { href: link.href } : {}) }
  }
  return null
}

/** the help topics an answer may link to: pages of this app that exist (never a made-up address) */
export interface HelpTopic extends LinkTo { words: string[] }
export const HELP_TOPICS: HelpTopic[] = [
  { title: 'Tasks', href: '#u-tasks', words: ['task', 'tasks', 'todo', 'to-do', 'due', 'reminder', 'reminders', 'repeating'] },
  { title: 'Calendar', href: '#u-calendar', words: ['calendar', 'event', 'events', 'meeting', 'meetings', 'appointment', 'appointments', 'schedule'] },
  { title: 'Notes', href: '#u-notes', words: ['note', 'notes', 'notebook', 'journal'] },
  { title: 'Clipboard', href: '#u-clipboard', words: ['clipboard', 'clip', 'clips', 'copied', 'paste'] },
  { title: 'Whiteboards', href: '#u-whiteboards', words: ['whiteboard', 'whiteboards', 'sketch', 'drawing'] },
  { title: 'Assistant settings', href: '#u-assistant', words: ['assistant', 'model', 'models', 'ollama', 'skill', 'skills', 'tokens', 'budget', 'ai'] },
  { title: 'Tables', href: '#tables', words: ['table', 'tables', 'column', 'columns', 'row', 'rows'] },
  { title: 'Apps', href: '#apps', words: ['app', 'apps', 'screen', 'screens', 'studio'] },
  { title: 'Automations', href: '#flows', words: ['automation', 'automations', 'flow', 'flows', 'trigger', 'schedule'] },
  { title: 'Dashboards', href: '#u-dashboards', words: ['dashboard', 'dashboards', 'chart', 'charts', 'report', 'reports'] },
  { title: 'Phone', href: '#u-phonesync', words: ['phone', 'mobile', 'android', 'sync'] },
  { title: 'Community', href: '#u-community', words: ['community', 'connection', 'connections', 'message', 'messages', 'circle', 'circles'] },
  { title: 'Backups', href: '#settings-backups', words: ['backup', 'backups', 'restore'] },
  { title: 'Help & feedback', href: '#u-help', words: ['help', 'support', 'feedback', 'licence', 'license', 'install', 'update'] },
]

/** the help topic a question is about: the one most of its words point to; null when none does */
export function helpFor(question: string): LinkTo | null {
  const words = new Set(question.toLowerCase().match(/[a-z][a-z-]*/g) ?? [])
  let best: HelpTopic | null = null
  let score = 0
  for (const t of HELP_TOPICS) {
    const n = t.words.filter((w) => words.has(w)).length
    if (n > score) { best = t; score = n }
  }
  return best ? { title: best.title, href: best.href } : null
}

/** a link in an answer: a help topic of this app, an external web address, or not a link (shown as text) */
export function linkKind(href: string): 'internal' | 'external' | null {
  const h = href.trim()
  if (HELP_TOPICS.some((t) => t.href === h)) return 'internal'
  try {
    const u = new URL(h)
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password ? 'external' : null
  } catch {
    return null
  }
}

/* ------------------------------------------------------------------ answers: a small, safe markdown */

/** characters of an answer shown before "Show all" */
export const ANSWER_MAX = 600

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'strong'; v: string }
  | { t: 'em'; v: string }
  | { t: 'code'; v: string }
  | { t: 'link'; text: string; href: string; kind: 'internal' | 'external' }
export type Block =
  | { t: 'p'; c: Inline[] }
  | { t: 'h'; c: Inline[] }
  | { t: 'ul' | 'ol'; items: Inline[][] }
  | { t: 'pre'; v: string }
  /** a markdown table (seen live with MiniMax M3): at most 20 rows of 8 cells */
  | { t: 'table'; head: Inline[][]; rows: Inline[][][] }

const TRAIL = /[.,;:!?)\]]+$/
/** one line's inline marks; a link that is not a help topic or a web address stays text */
export function inlineMd(s: string): Inline[] {
  const out: Inline[] = []
  const re = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|_([^_\n]+)_|\[([^\]\n]{1,200})\]\(([^)\s]{1,500})\)|(https?:\/\/[^\s<>"')]+)/g
  let last = 0
  let m: RegExpExecArray | null
  const push = (x: Inline) => {
    const prev = out[out.length - 1]
    if (x.t === 'text' && prev?.t === 'text') prev.v += x.v
    else if (x.t !== 'text' || x.v) out.push(x)
  }
  while ((m = re.exec(s))) {
    push({ t: 'text', v: s.slice(last, m.index) })
    last = m.index + m[0].length
    if (m[1] !== undefined) push({ t: 'code', v: m[1] })
    else if (m[2] !== undefined || m[3] !== undefined || m[4] !== undefined) {
      // a bold or italic span that is only a link is the link (seen live: **https://docs.python.org/3/**)
      const v = (m[2] ?? m[3] ?? m[4])!
      const inner = inlineMd(v.trim())
      if (inner.length === 1 && inner[0]!.t === 'link') push(inner[0]!)
      else push({ t: m[2] !== undefined ? 'strong' : 'em', v })
    }
    else if (m[5] !== undefined) {
      const kind = linkKind(m[6]!)
      push(kind ? { t: 'link', text: m[5], href: m[6]!, kind } : { t: 'text', v: m[5] })
    } else {
      const url = m[7]!.replace(TRAIL, '')
      last -= m[7]!.length - url.length
      const kind = linkKind(url)
      push(kind ? { t: 'link', text: url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''), href: url, kind } : { t: 'text', v: url })
    }
  }
  push({ t: 'text', v: s.slice(last) })
  return out
}

/** an answer as blocks: paragraphs, headings (shown as bold lines), lists, code, tables */
export function parseMd(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n')
  const out: Block[] = []
  let para: string[] = []
  const flush = () => { if (para.length) out.push({ t: 'p', c: inlineMd(para.join(' ')) }); para = [] }
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!
    if (/^\s*```/.test(l)) {
      flush()
      const code: string[] = []
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]!); i++) code.push(lines[i]!)
      out.push({ t: 'pre', v: code.join('\n') })
      continue
    }
    // a table: a | row, then a |---| line
    if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1] ?? '')) {
      flush()
      const cells = (row: string): Inline[][] => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').slice(0, 8).map((c) => inlineMd(c.trim()))
      const head = cells(l)
      const rows: Inline[][][] = []
      for (i += 2; i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]!); i++) if (rows.length < 20) rows.push(cells(lines[i]!))
      i--
      out.push({ t: 'table', head, rows })
      continue
    }
    const h = /^\s{0,3}#{1,6}\s+(.*)$/.exec(l)
    if (h) { flush(); out.push({ t: 'h', c: inlineMd(h[1]!) }); continue }
    const li = /^\s*(?:([-*+])|(\d{1,3})[.)])\s+(.*)$/.exec(l)
    if (li) {
      flush()
      const t = li[1] ? 'ul' : 'ol'
      const prev = out[out.length - 1]
      if (prev && prev.t === t && /^\s*(?:[-*+]|\d{1,3}[.)])\s+/.test(lines[i - 1] ?? '')) prev.items.push(inlineMd(li[3]!))
      else out.push({ t, items: [inlineMd(li[3]!)] })
      continue
    }
    if (!l.trim()) { flush(); continue }
    para.push(l.trim())
  }
  flush()
  return out
}
