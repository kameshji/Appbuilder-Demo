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
