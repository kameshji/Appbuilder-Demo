/**
 * Undo on a receipt (AI first, phase 2: docs/plan/ai-first-restructure.md). A change the assistant made can be taken
 * back from the chat: what it made is deleted, the values it replaced are put back, or a row it deleted comes back from the
 * Trash. The plan comes from the tool
 * itself when it ran (tools.ts UndoPlan, kept in the chat's state, never sent to the model or the page), so the page
 * only says which change; it cannot say what to change. A row that was changed again since is not overwritten.
 */
import { HttpError, type UserContext } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import type { QueryValue } from '../../../src/platform/http.ts'
import { APP_NOTE, type ChatState } from './run.ts'
import type { UndoPlan } from './tools.ts'
import { removeAutomation } from './automate.ts'
import { undoApp } from './apps.ts'
import { removeEvent } from '../calendar/index.ts'
import { undoBusiness } from '../business/service.ts'
import { deleteSkill } from './skills.ts'
import { undoSaveLink } from './links.ts'
import type { AppDef } from '../../../src/contracts.ts'

export class UndoProblem extends Error {}

const isPlan = (v: unknown): v is UndoPlan => {
  if (!v || typeof v !== 'object') return false
  const p = v as Record<string, unknown>
  if (typeof p.table !== 'string' || typeof p.id !== 'string') return false
  if (p.op === 'app') return typeof p.modifiedOn === 'string' && (p.before === null || (!!p.before && typeof p.before === 'object'))
  if (p.op === 'undelete') return typeof p.batch === 'string' && !!p.batch
  if (p.op === 'business') return ['party', 'item', 'staff', 'pay', 'payment', 'bill', 'gst'].includes(p.table) && (p.payment === undefined || typeof p.payment === 'string')
  if (p.op === 'link') return p.before === null || (!!p.before && typeof p.before === 'object' && typeof (p.before as Record<string, unknown>).title === 'string' && typeof (p.before as Record<string, unknown>).description === 'string')
  return p.op === 'delete' || p.op === 'flow' || p.op === 'event' || p.op === 'skill' || (p.op === 'restore' && !!p.values && typeof p.values === 'object' && typeof p.modifiedOn === 'string')
}

async function tableOf(services: CoreServices, id: string) {
  const t = (await services.meta.tables.list()).find((x) => x.id === id)
  if (!t) throw new UndoProblem('The table of this change is not there any more.')
  return t
}

/** takes back the change of one tool call of this chat; what the chat says afterwards */
export async function undoCall(state: ChatState, services: CoreServices, user: UserContext, callId: string, now = new Date()): Promise<string> {
  const entry = state.log.find((e) => e.kind === 'tool' && e.callId === callId)
  if (!entry || entry.kind !== 'tool' || entry.outcome !== 'ok') throw new UndoProblem('There is no change to undo here.')
  if (entry.undo === 'done') throw new UndoProblem('This change was already undone.')
  const plan = state.undo?.[callId]
  if (entry.undo !== 'can' || !isPlan(plan)) throw new UndoProblem('This change cannot be undone from the chat.')
  try {
    if (plan.op === 'flow') {
      await removeAutomation(services, user, plan.id)
    } else if (plan.op === 'event') {
      const d = services.state.db
      if (!d || !(await removeEvent(services, d, plan.id))) throw new UndoProblem('It is not there any more, so there is nothing to undo.')
    } else if (plan.op === 'skill') {
      const d = services.state.db
      if (!d) throw new UndoProblem('The database is not there.')
      try {
        await deleteSkill(d, plan.id)
      } catch {
        throw new UndoProblem('It is not there any more, so there is nothing to undo.')
      }
    } else if (plan.op === 'link') {
      const d = services.state.db
      if (!d) throw new UndoProblem('The database is not there.')
      if (!(await undoSaveLink(d, plan.id, plan.before))) throw new UndoProblem('It is not there any more, so there is nothing to undo.')
    } else if (plan.op === 'business') {
      const d = services.state.db
      if (!d) throw new UndoProblem('The database is not there.')
      try {
        await undoBusiness(d, { kind: plan.table, id: plan.id, payment: plan.payment }, user.user.id)
      } catch (e) {
        throw new UndoProblem(e instanceof Error ? e.message : 'It could not be undone.')
      }
    } else if (plan.op === 'app') {
      try {
        await undoApp(services, user, plan.id, plan.before as AppDef | null, plan.modifiedOn)
      } catch (e) {
        throw new UndoProblem(e instanceof Error ? e.message : 'It could not be undone.')
      }
    } else if (plan.op === 'undelete') {
      // a row deleted into the Trash: its batch comes back (the same id and values); already restored or purged: said
      const t = await tableOf(services, plan.table)
      await services.data.restore(user, t, { batch: plan.batch })
    } else if (plan.op === 'delete') {
      const t = await tableOf(services, plan.table)
      const n = await services.data.delete(user, t, [plan.id])
      if (!n) throw new UndoProblem('It is not there any more, so there is nothing to undo.')
    } else {
      const t = await tableOf(services, plan.table)
      await services.data.update(user, t, plan.id, plan.values as Record<string, QueryValue>, { ifModifiedOn: plan.modifiedOn })
    }
  } catch (e) {
    if (e instanceof UndoProblem) throw e
    const msg = e instanceof Error ? e.message : ''
    // changed again since (on its page, or by another change): a version conflict, never overwritten
    if (e instanceof HttpError && e.status === 409) throw new UndoProblem(plan.op === 'undelete' ? e.message : 'It was changed again since, so it was not undone. Change it on its page.')
    throw new UndoProblem(msg || 'It could not be undone.')
  }
  entry.undo = 'done'
  delete state.undo![callId]
  // the model reads it with the result of that call: the change is no longer in effect
  const result = state.messages.findLast((m) => m.role === 'tool' && m.tool_call_id === callId)
  if (result) result.content = `${result.content}\n${APP_NOTE} the person undid this change afterwards; it is no longer in effect.`
  const text = `Undone: ${entry.link?.title ?? entry.title}.`
  state.log.push({ kind: 'notice', text, at: now.toISOString() })
  return text
}
