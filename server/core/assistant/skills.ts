/**
 * Skills of the assistant (Appbuilder Personal P6). A skill is a named way of working: a short description (when to use
 * it), instructions (how), and the tools it needs. The model sees the names and descriptions of the skills that are
 * switched on and loads one with the use_skill tool; the person can also pick one for a request.
 *
 *  - Built-in skills live in this file. An update can add or improve them; whether the person switched one off is kept
 *    in the settings by the skill's id, so it survives updates.
 *  - The person's own skills live in the database (ab_assistant_skills) and are never touched by an update. A skill of
 *    their own with the name of a built-in one is refused, so a later built-in cannot be shadowed by accident.
 */
import { HttpError } from '../contracts.ts'
import type { SqlDb } from '../contracts.ts'
import { currentEnvironment } from '../env-context.ts'
import type { AssistantSettings } from './settings.ts'

export interface Skill { id: string; name: string; description: string; instructions: string; tools: string[]; enabled: boolean; builtin: boolean }

export const NAME_MAX = 60
export const DESCRIPTION_MAX = 300
export const INSTRUCTIONS_MAX = 8000
export const MAX_OWN_SKILLS = 50

export const BUILTIN_SKILLS: Omit<Skill, 'enabled' | 'builtin'>[] = [
  {
    id: 'plan-my-day', name: 'Plan my day', description: 'Use when the person asks what to do today, for a plan, or for priorities.',
    instructions: 'Read today\'s events with list_events and the open tasks with list_tasks. Start with the fixed times of the day (meetings, appointments) in order. Then put overdue and due-today tasks first, then by priority (Urgent, High, Normal, Low). Give a short numbered plan of at most 7 items with the due date where there is one. Mention how many more tasks are open. If the person names notes to plan from, read them with list_notes and read_note. When something they must do has no task yet, offer it as a task; create it with create_task only after they say yes. Change nothing else.',
    tools: ['list_events', 'list_tasks', 'list_notes', 'read_note', 'create_task'],
  },
  {
    id: 'find-in-workspace', name: 'Find in my workspace', description: 'Use when the person asks what they wrote, saved or decided, or to look something up in notes, tasks, clips or tables.',
    instructions: 'Search with search_knowledge using the important words of the question; search again with other words if the first search finds nothing useful. Answer only from what was found and name the source of each fact by its title. If nothing fits, say that nothing was found; never guess.',
    tools: ['search_knowledge'],
  },
  {
    // the id stays from the first version (the person's on/off choice is kept by it)
    id: 'capture-note', name: 'Note taker', description: 'Use when the person wants something written down, added to a note, summarised into a note, or kept for later.',
    instructions: 'When the person names a note that exists ("add to my groceries note"), add the text with append_to_note by its title; if several notes match, ask which one and use its id. Otherwise write a new note with write_note: a short title that says what it is about, and a body in plain sentences or a list. Keep the person\'s own facts and numbers exactly. Do not add anything they did not say. After the note is saved, answer with its title in one line.',
    tools: ['list_notes', 'read_note', 'write_note', 'append_to_note'],
  },
  {
    id: 'task-keeper', name: 'Task keeper', description: 'Use when the person says a task is done, or wants a task moved, renamed or given another priority.',
    instructions: 'Find the task with list_tasks (status all when it may be done already). If two tasks fit, ask which one. Then use complete_task to mark it done, or update_task for a new subject, due date, priority or status. One change per task, only what the person said. Answer in one line with what changed.',
    tools: ['list_tasks', 'update_task', 'complete_task'],
  },
  {
    id: 'follow-up', name: 'Follow up', description: 'Use when the person wants to write to, remind, thank or follow up with somebody from their community connections.',
    instructions: 'Find the person in list_connections; if the name fits nobody or more than one, ask. If the message is about something in the workspace, look it up first (search_knowledge, list_tasks). Write a short, friendly message in the person\'s own words and language: no made-up facts, no promises they did not make. Send it with send_message: the person always sees the recipient and the whole text and approves it. One message per request unless asked for more. If they are not connected with that person, say so and send nothing.',
    tools: ['list_connections', 'search_knowledge', 'list_tasks', 'send_message'],
  },
  {
    id: 'log-to-table', name: 'Log to a table', description: 'Use when the person gives data that belongs in one of their tables (an expense, a contact, a reading, an order).',
    instructions: 'Find the table with list_tables (ask which one if two fit). Match what the person gave to its columns by name; use only columns that exist; leave out what was not given; never invent values. Create the row with create_row. If a required column is missing from what was given, ask for it before creating anything.',
    tools: ['list_tables', 'read_rows', 'create_row'],
  },
  // skill pack 1 (docs/plan/small-business-skills-fit.md): over the person's own data; nothing leaves without their act
  {
    id: 'weekly-brief', name: 'Weekly brief', description: 'Use when the person asks how the business is doing, for a weekly or Monday brief, or what needs them this week.',
    instructions: 'Make one short page for the week. 1) business_summary for the last 7 days and for this month: sales, money in and out, profit if known. 2) find_in_business overdue: the total still to come and the 3 oldest dues. 3) find_in_business stock: products that are low. 4) list_events for today and the next 6 days, and list_tasks (open): what is overdue or due this week. 5) If a mailbox is set up, list_mail with unread_only for the count and anything from a customer or marked Lead. Write it under these headings, each at most 4 lines: Money, To collect, Stock, This week, Mail. End with "Top thing to do" (one line: the item that brings in money or avoids a loss soonest). Use the numbers as the tools gave them; never invent one; leave out a heading with nothing in it. Change nothing.',
    tools: ['business_summary', 'find_in_business', 'list_events', 'list_tasks', 'list_mail'],
  },
  {
    id: 'invoice-chase', name: 'Payment reminders', description: 'Use when the person wants to chase payments, remind customers who owe money, or asks "kis kis ka paisa baaki hai, reminder bhejo".',
    instructions: 'Read find_in_business overdue. Show the list first: name, amount, days waiting, how they usually pay. Then draft a reminder for each of the first 5 (or the ones the person names): polite and short for someone who usually pays and is under 30 days late; firmer but still friendly for older dues; always the exact amount, the oldest bill date and a thank-you; in the person\'s own language (Hindi, Hinglish or English as they write). For a customer with a phone, use draft_whatsapp with their phone and name: the person opens it in WhatsApp and presses Send there themselves. For one with only an e-mail, write the mail and send it with send_email only if the person asks to send it (they approve it). Never threaten, never add late fees or dates the person did not give, never claim a payment was not made if it may be on the way. If nobody owes money, say so in one line.',
    tools: ['find_in_business', 'draft_whatsapp', 'send_email'],
  },
  {
    id: 'win-back', name: 'Win back customers', description: 'Use when the person wants to reach customers who stopped buying, bring old customers back, or asks who has not bought for a while.',
    instructions: 'Read find_in_business lapsed (days: what the person said, else 60). Show the list: name, last bill, days quiet, what they bought in all. Then draft a personal note for the first 5 (or the ones the person picks): warm, short, remembers them by name, says the shop or service is there for them; mention an offer only if the person gives one; never invent a reason they left. In the person\'s own language. With a phone, use draft_whatsapp (the person presses Send in WhatsApp); with only an e-mail, write it and send with send_email only when asked. If nobody is quiet that long, say so and offer a shorter period.',
    tools: ['find_in_business', 'draft_whatsapp', 'send_email'],
  },
  {
    id: 'inbox-triage', name: 'Sort my inbox', description: 'Use when the person asks to go through, sort or clean up their mail, or what in their mail needs them.',
    instructions: 'Read list_mail (unread_only first; days 7 unless the person says otherwise). Read a message with read_mail only when its preview is not enough to judge it. Sort into: Needs you (a customer, a lead, money, a deadline, a question to them), Can wait (updates, receipts, newsletters you may want), Probably not needed (promotions, notifications). For each item in Needs you: sender, subject, one line on what they want, and a suggested next step. Offer to draft replies to the Needs you items; write a draft only when asked, and send it with send_email only when the person says to send. Change nothing in the mailbox: the person archives or deletes on the Mail page. Never open links or attachments.',
    tools: ['list_mail', 'read_mail', 'send_email'],
  },
  {
    id: 'customer-reply', name: 'Reply to a customer', description: 'Use when the person wants to answer a customer\'s mail or message, or asks what to reply to someone.',
    instructions: 'Find the mail with list_mail (find: the name or subject the person gave) and read it with read_mail. Look the customer up with find_in_business customers (find: their name, phone or e-mail) and, when the mail is about a bill, an order or a payment, find_in_business bills with their name. Write a reply that answers exactly what they asked, using only facts from the records (amounts, dates, what was bought); say plainly when something is not known instead of guessing. Keep the person\'s tone; short. Show the draft. Send it with send_email to the reply address only when the person says to send; for a customer who wrote on WhatsApp, use draft_whatsapp instead. Never promise a refund, discount or date the person did not give.',
    tools: ['list_mail', 'read_mail', 'find_in_business', 'business_summary', 'send_email', 'draft_whatsapp'],
  },
  {
    id: 'save-report', name: 'Save as a report', description: 'Use when the person describes a report they want to see again (sales by month, dues by customer, stock to reorder) or asks to save, keep or rerun a report.',
    instructions: 'First make the report once, so the person sees it: business_summary or find_in_business for business figures; summarize_table (group_by and sum) for one of their own lists; read_rows for the rows. Ask one question only if the period or the list is unclear. When the person is happy with it (or asked to save it), call save_skill: a short name ("Weekly sales report"), a description that says when to use it, and instructions that repeat exactly the steps and tool calls you made, with relative dates ("the last 7 days", "this month"), the list and column names, and how to lay out the answer. To have it come up by itself, offer set_up_automation only for what its recipes cover (it only reminds; it never sends or changes data).',
    tools: ['business_summary', 'find_in_business', 'list_tables', 'summarize_table', 'read_rows', 'save_skill', 'set_up_automation'],
  },
]

const T = (): string => `"${currentEnvironment().schema}"."ab_assistant_skills"`
const clean = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max + 1) : '')
const slug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

interface Row { id: string; name: string; description: string; instructions: string; tools: string; enabled: boolean }
const fromRow = (r: Row): Skill => {
  let tools: unknown = []
  try {
    tools = JSON.parse(r.tools)
  } catch {
    // an unreadable list is an empty one
  }
  return { id: r.id, name: r.name, description: r.description, instructions: r.instructions, tools: Array.isArray(tools) ? tools.filter((t): t is string => typeof t === 'string') : [], enabled: r.enabled, builtin: false }
}

/** what the page sent as a skill, checked: { name, description, instructions, tools, enabled } */
export function checkSkill(input: unknown, toolNames: string[]): { name: string; description: string; instructions: string; tools: string[]; enabled: boolean } {
  const o = (input && typeof input === 'object' && !Array.isArray(input) ? input : {}) as Record<string, unknown>
  const name = clean(o.name, NAME_MAX).replace(/\s+/g, ' ')
  if (!name) throw new HttpError(422, 'invalid', 'Give the skill a name.', 'name')
  if (name.length > NAME_MAX) throw new HttpError(422, 'invalid', `A name has at most ${NAME_MAX} characters.`, 'name')
  if (BUILTIN_SKILLS.some((b) => b.name.toLowerCase() === name.toLowerCase() || b.id === slug(name))) throw new HttpError(422, 'invalid', 'A built-in skill has this name. Choose another.', 'name')
  const description = clean(o.description, DESCRIPTION_MAX)
  if (!description) throw new HttpError(422, 'invalid', 'Say when the skill should be used.', 'description')
  if (description.length > DESCRIPTION_MAX) throw new HttpError(422, 'invalid', `The description has at most ${DESCRIPTION_MAX} characters.`, 'description')
  const instructions = clean(o.instructions, INSTRUCTIONS_MAX)
  if (!instructions) throw new HttpError(422, 'invalid', 'Write the instructions of the skill.', 'instructions')
  if (instructions.length > INSTRUCTIONS_MAX) throw new HttpError(422, 'invalid', `The instructions have at most ${INSTRUCTIONS_MAX} characters.`, 'instructions')
  if (o.tools !== undefined && !Array.isArray(o.tools)) throw new HttpError(422, 'invalid', 'tools is a list of tool names.', 'tools')
  const tools = [...new Set(((o.tools as unknown[] | undefined) ?? []).filter((t): t is string => typeof t === 'string'))]
  const unknown = tools.filter((t) => !toolNames.includes(t))
  if (unknown.length) throw new HttpError(422, 'invalid', `There is no tool called ${unknown.join(', ')}.`, 'tools')
  if (o.enabled !== undefined && typeof o.enabled !== 'boolean') throw new HttpError(422, 'invalid', 'enabled is true or false.', 'enabled')
  return { name, description, instructions, tools, enabled: o.enabled !== false }
}

/** every skill of this install: the built-in ones of this version (switched on unless the settings say otherwise), then the person's own */
export async function allSkills(d: SqlDb, s: AssistantSettings): Promise<Skill[]> {
  const own = (await d.query<Row>(`SELECT id, name, description, instructions, tools, enabled FROM ${T()} ORDER BY lower(name)`)).map(fromRow)
  return [...BUILTIN_SKILLS.map((b) => ({ ...b, enabled: s.skills[b.id]?.enabled !== false, builtin: true })), ...own]
}

export async function createSkill(d: SqlDb, id: string, input: unknown, toolNames: string[]): Promise<Skill> {
  const c = checkSkill(input, toolNames)
  const rows = await d.query<Row>(
    `INSERT INTO ${T()} (id, name, description, instructions, tools, enabled)
     SELECT $1, $2, $3, $4, $5, $6 WHERE (SELECT count(*) FROM ${T()}) < ${MAX_OWN_SKILLS} AND NOT EXISTS (SELECT 1 FROM ${T()} WHERE lower(name) = lower($2))
     RETURNING id, name, description, instructions, tools, enabled`,
    [id, c.name, c.description, c.instructions, JSON.stringify(c.tools), c.enabled],
  )
  if (rows.length) return fromRow(rows[0]!)
  const dup = await d.query(`SELECT 1 FROM ${T()} WHERE lower(name) = lower($1)`, [c.name])
  throw dup.length ? new HttpError(409, 'conflict', 'You already have a skill with this name.', 'name') : new HttpError(422, 'invalid', `There can be ${MAX_OWN_SKILLS} skills of your own at most.`)
}

export async function updateSkill(d: SqlDb, id: string, input: unknown, toolNames: string[]): Promise<Skill> {
  const c = checkSkill(input, toolNames)
  if ((await d.query(`SELECT 1 FROM ${T()} WHERE lower(name) = lower($2) AND id <> $1`, [id, c.name])).length) throw new HttpError(409, 'conflict', 'You already have a skill with this name.', 'name')
  const rows = await d.query<Row>(
    `UPDATE ${T()} SET name = $2, description = $3, instructions = $4, tools = $5, enabled = $6, modified_on = now() WHERE id = $1 RETURNING id, name, description, instructions, tools, enabled`,
    [id, c.name, c.description, c.instructions, JSON.stringify(c.tools), c.enabled],
  )
  if (!rows.length) throw new HttpError(404, 'not-found', 'Skill not found.')
  return fromRow(rows[0]!)
}

export async function deleteSkill(d: SqlDb, id: string): Promise<void> {
  const r = await d.exec(`DELETE FROM ${T()} WHERE id = $1`, [id])
  if (!r.affectedRows) throw new HttpError(404, 'not-found', 'Skill not found.')
}

/** the part of the system text that lists the skills the model may load */
export function skillsPrompt(skills: Skill[]): string {
  const on = skills.filter((s) => s.enabled)
  if (!on.length) return ''
  return ['Skills (ways of working the person set up). When a request fits one, load it with use_skill before acting and follow it:', ...on.map((s) => `- ${s.name}: ${s.description}`)].join('\n')
}
/** what use_skill returns (and what is put in front of a request when the person picked the skill) */
export const skillText = (s: Skill): string => `Skill "${s.name}"\n${s.instructions}${s.tools.length ? `\nTools for this skill: ${s.tools.join(', ')}.` : ''}`
export const findSkill = (skills: Skill[], nameOrId: string): Skill | null => {
  const k = nameOrId.trim().toLowerCase()
  return skills.find((s) => s.enabled && (s.id.toLowerCase() === k || s.name.toLowerCase() === k)) ?? null
}
