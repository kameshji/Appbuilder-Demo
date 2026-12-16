/**
 * PA Studio, AI first (docs/plan/ai-first-restructure.md, phase 5): automations from a sentence. The model never writes a
 * flow: it picks one of a few ready recipes and fills in the list, the columns and when; this file turns that into a real
 * flow definition (src/platform/flows.ts) that the flow designer could have made, and saves it through the same route as
 * the designer (its validation, owner and audit). Every automation only tells the person (the bell): nothing is sent out
 * and no data is changed by it.
 */
import type { Ctx, Handler, UserContext } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import type { ApiRouter } from '../router.ts'
import { DEFAULT_SETTINGS } from '../../../src/platform/flows.ts'
import { flowRoutes } from '../flows/routes.ts'
import { currentEnvironment } from '../env-context.ts'

export const RECIPES = ['dues_reminder', 'new_entry_alert', 'daily_brief', 'totals'] as const
export type Recipe = (typeof RECIPES)[number]
export const EVERY = ['day', 'week', 'month'] as const
export type Every = (typeof EVERY)[number]
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const WEEKDAY_TITLE = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

export interface AutoPlan {
  recipe: Recipe
  /** when (not for new_entry_alert, which runs on each new entry) */
  every: Every
  weekday: number
  day: number
  time: string
  timeZone: string
  /** who is told: the person who asked */
  userId: string
  /** the list (all recipes but daily_brief: there, the tasks table) */
  table: { name: string; title: string }
  nameCol?: { name: string; title: string }
  amountCol?: { name: string; title: string }
  minusCol?: { name: string; title: string }
}

/** "monday", "mon", "Somvar"? only English names and 0..6; a day of the month 1..28 (every month has it) */
export function weekdayOf(v: string): number {
  const k = v.trim().toLowerCase()
  if (/^[0-6]$/.test(k)) return Number(k)
  const i = WEEKDAYS.findIndex((d) => k.length >= 3 && d.startsWith(k))
  if (i < 0) throw new Error(`"${v.slice(0, 20)}" is not a day of the week. Use monday to sunday.`)
  return i
}
export function timeOf(v: string): string {
  const m = /^([01]?[0-9]|2[0-3]):([0-5][0-9])$/.exec(v.trim())
  if (!m) throw new Error('time is HH:MM (24 hours), for example 09:00.')
  return `${m[1]!.padStart(2, '0')}:${m[2]}`
}

const q = (s: string): string => `"${s.replace(/"/g, '""')}"`

function cron(p: AutoPlan): string {
  const [hh, mm] = p.time.split(':').map(Number)
  return p.every === 'day' ? `${mm} ${hh} * * *` : p.every === 'week' ? `${mm} ${hh} * * ${p.weekday}` : `${mm} ${hh} ${p.day} * *`
}
function whenText(p: AutoPlan): string {
  return p.every === 'day' ? `Every day at ${p.time}` : p.every === 'week' ? `Every ${WEEKDAY_TITLE[p.weekday]} at ${p.time}` : `Every month on day ${p.day} at ${p.time}`
}

/** the automation in plain words, as the person reads it before Approve */
export function automationText(p: AutoPlan): string {
  const list = p.table.title
  switch (p.recipe) {
    case 'dues_reminder': return `${whenText(p)}: tell you who still owes in ${list} (${p.amountCol!.title}${p.minusCol ? ` minus ${p.minusCol.title}` : ''}, by ${p.nameCol!.title}), and the total. Only you are told; nothing is sent to anyone.`
    case 'new_entry_alert': return `Each time something is added to ${list}: tell you, with its ${p.nameCol!.title}.`
    case 'daily_brief': return `${whenText(p)}: tell you which tasks are due today or late.`
    case 'totals': return `${whenText(p)}: tell you how many entries were added to ${list} in the last ${p.every}${p.amountCol ? `, and the total of ${p.amountCol.title}` : ''}.`
  }
}

/** a short name for the Automations page */
export function automationName(p: AutoPlan): string {
  switch (p.recipe) {
    case 'dues_reminder': return `Still due in ${p.table.title}`
    case 'new_entry_alert': return `New in ${p.table.title}`
    case 'daily_brief': return 'Morning brief: tasks due today'
    case 'totals': return `${p.every === 'day' ? 'Daily' : p.every === 'week' ? 'Weekly' : 'Monthly'} total of ${p.table.title}`
  }
}

/** the flow of a plan: a definition the flow designer could have made (validated again when it is saved) */
export function automationFlow(p: AutoPlan): Record<string, unknown> {
  const schedule = { type: 'schedule', cron: cron(p), timeZone: p.timeZone }
  const tell = (title: string, body: string, link: string) => ({ id: 'tell', name: 'TellMe', kind: 'notify', to: q(p.userId), title, body, link: q(link), channels: ['inApp'] })
  const base = { name: automationName(p), description: `${automationText(p)} (Made by the assistant.)`, runAs: 'owner', variables: [], settings: { ...DEFAULT_SETTINGS, concurrency: 'singleton' } }
  const list = q(p.table.title)
  switch (p.recipe) {
    case 'dues_reminder': {
      const due = p.minusCol ? `(${p.amountCol!.name} - ${p.minusCol.name})` : p.amountCol!.name
      const owing = `Filter(Steps.Rows.Output, ${due} > 0)`
      return {
        ...base, trigger: schedule,
        steps: [
          { id: 'rows', name: 'Rows', kind: 'data.list', table: p.table.name, top: 500 },
          { id: 'any', name: 'AnyDue', kind: 'condition', if: `CountRows(${owing}) > 0`, then: [
            tell(`"Still due in " & ${list} & ": " & Text(Sum(${owing}, ${due}))`, `Concat(${owing}, ${p.nameCol!.name} & " " & Text(${due}) & "; ")`, '#tables'),
          ], else: [] },
        ],
      }
    }
    case 'new_entry_alert':
      return { ...base, settings: { ...base.settings, concurrency: 'parallel' }, trigger: { type: 'table', table: p.table.name, on: ['create'] }, steps: [tell(`"New in " & ${list} & ": " & Trigger.Record.${p.nameCol!.name}`, `"Added to " & ${list} & "."`, '#tables')] }
    case 'daily_brief':
      return {
        ...base, trigger: schedule,
        steps: [
          { id: 'due', name: 'Due', kind: 'data.list', table: p.table.name, filter: `Type = "Task" && (Status = "Open" || Status = "In progress") && DueOn < DateAdd(Today(), 1, "Days")`, sort: [{ column: 'DueOn' }], top: 50 },
          tell(`"Today: " & Text(CountRows(Steps.Due.Output)) & " tasks due"`, `If(CountRows(Steps.Due.Output) = 0, "Nothing is due today.", Concat(Steps.Due.Output, Subject & "; "))`, '#u-tasks'),
        ],
      }
    case 'totals': {
      const back = p.every === 'day' ? '-1, "Days"' : p.every === 'week' ? '-7, "Days"' : '-1, "Months"'
      const sum = p.amountCol ? ` & ", total " & Text(Sum(Steps.Rows.Output, ${p.amountCol.name}))` : ''
      return {
        ...base, trigger: schedule,
        steps: [
          { id: 'rows', name: 'Rows', kind: 'data.list', table: p.table.name, filter: `createdOn >= DateAdd(Trigger.ScheduledTime, ${back})`, top: 5000 },
          tell(`${list} & ": " & Text(CountRows(Steps.Rows.Output)) & " new in the last ${p.every}"${sum}`, `"Open the list to see them."`, '#tables'),
        ],
      }
    }
  }
}

/* ------------------------------------------------------------------ saved through the designer's own routes */

const routesOf = new WeakMap<CoreServices, Map<string, Handler>>()
/** the flow routes, to call one in-process with the person's own rights; no hooks are registered by this copy */
export function flowHandlers(services: CoreServices): Map<string, Handler> {
  let h = routesOf.get(services)
  if (!h) {
    const map = new Map<string, Handler>()
    const router = { add: (method: string, pattern: string, handler: Handler) => { map.set(`${method} ${pattern.replace(/^\/api\/v1/, '')}`, handler) }, onMutation: () => {} } as unknown as ApiRouter
    flowRoutes(router, services)
    routesOf.set(services, map)
    h = map
  }
  return h
}
export const ctxOf = (services: CoreServices, user: UserContext, body: unknown, params: Record<string, string> = {}) =>
  ({ user, params, body, query: new URLSearchParams(), services, environmentId: currentEnvironment().id }) as unknown as Ctx

/** saves the flow, turned on; its id (the receipt's Undo deletes it) */
export async function makeAutomation(services: CoreServices, user: UserContext, flow: Record<string, unknown>): Promise<{ id: string; name: string }> {
  if (!user.privileges.isMaker) throw new Error('Only someone who may build can make automations. Ask the owner of PA Studio.')
  if (!services.flows) throw new Error('Automations are not available here.')
  const post = flowHandlers(services).get('POST /flows')!
  const r = (await post(ctxOf(services, user, { ...flow, enabled: true }))) as { flow: { id: string; name: string } }
  return { id: r.flow.id, name: r.flow.name }
}
export async function removeAutomation(services: CoreServices, user: UserContext, id: string): Promise<void> {
  const del = flowHandlers(services).get('DELETE /flows/:id')!
  await del(ctxOf(services, user, {}, { id }))
}
