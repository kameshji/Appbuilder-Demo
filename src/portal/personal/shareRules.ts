/**
 * Community (PA Studio), package C5: the rules of working together as plain functions, with nothing drawn. What may
 * be done with a task and by whom (the server decides; the screen only offers what the server would take), the
 * wording of a task's status and of a shared template, which of my templates may be shared, and where a template
 * stands: private, shared or public.
 */
import { OWN_KIND_LABEL, type OwnTemplate, type OwnTemplateKind } from '@/templates/own'
import type { Msg, ShareTerm, SharedTask, TaskStatus, TemplateSharing } from './communityApi'

/* ------------------------------------------------------------------ tasks */

export type TaskAction = 'done' | 'decline' | 'reopen' | 'cancel'
export const TASK_ACTION_LABEL: Record<TaskAction, string> = { done: 'Done', decline: 'Decline', reopen: 'Open again', cancel: 'Cancel' }
/** the status a press asks the server for */
export const TASK_ACTION_STATUS: Record<TaskAction, TaskStatus> = { done: 'done', decline: 'declined', reopen: 'open', cancel: 'cancelled' }
export const TASK_STATUS_LABEL: Record<TaskStatus, string> = { open: 'Open', done: 'Done', declined: 'Declined', cancelled: 'Cancelled' }
export const taskStatusLabel = (status: string): string => TASK_STATUS_LABEL[status as TaskStatus] ?? status

/** how I stand to a task: it is for me, I gave it, or (in a channel) neither */
export interface TaskSide { forMe: boolean; fromMe: boolean }
/** a task in a conversation: mine to do when I am its assignee, mine to cancel when I wrote the message */
export const sideOfMessage = (m: Pick<Msg, 'mine' | 'task'>, myAccountId: string): TaskSide => ({ forMe: !!myAccountId && m.task?.assignee === myAccountId, fromMe: m.mine })
/** a task in the list of a tasks channel: for me, from me (by my handle), or neither */
export const sideOfChannelTask = (t: Pick<SharedTask, 'mine' | 'from'>, myHandle: string): TaskSide => ({ forMe: t.mine, fromMe: !!myHandle && t.from.handle === myHandle })
/** a task in the Tasks tab: for me, or from me */
export const sideOfListed = (t: Pick<SharedTask, 'mine'>): TaskSide => ({ forMe: t.mine, fromMe: !t.mine })

/**
 * What I may do with a task. The person it is for finishes it, declines it, or opens it again; once it is cancelled
 * they can do nothing. Whoever gave it cancels it, or opens it again. Somebody else: nothing.
 */
export function taskActions(status: TaskStatus, side: TaskSide): TaskAction[] {
  const out: TaskAction[] = []
  if (side.forMe && status === 'open') out.push('done', 'decline')
  if (side.forMe && (status === 'done' || status === 'declined')) out.push('reopen')
  if (side.fromMe && status !== 'open' && !out.includes('reopen')) out.push('reopen')
  if (side.fromMe && (status === 'open' || status === 'declined')) out.push('cancel')
  return out
}

export const TASK_TITLE_MAX = 200
export const TASK_DETAILS_MAX = 2000
/** what stops giving a task; '' when the form can go */
export function taskProblem(t: { assignee: string; title: string; details: string }): string {
  if (!t.assignee) return 'Choose who the task is for.'
  const title = t.title.trim().length
  if (title < 1) return 'Type a title for the task.'
  if (title > TASK_TITLE_MAX) return `A title is at most ${TASK_TITLE_MAX} characters.`
  return t.details.trim().length > TASK_DETAILS_MAX ? `The details are at most ${TASK_DETAILS_MAX} characters.` : ''
}
/** the statuses of the tasks that are shown, by message: what the 15-second read puts on the cards */
export function taskStatuses(tasks: Pick<SharedTask, 'conversation' | 'seq' | 'status'>[], conversation: string): Map<number, TaskStatus> {
  return new Map(tasks.filter((t) => t.conversation === conversation).map((t) => [t.seq, t.status]))
}
/** the messages with the statuses the server has now; the same list when nothing changed */
export function withTaskStatuses<T extends { seq: number | null; task?: Msg['task'] }>(list: T[], statuses: Map<number, TaskStatus>): T[] {
  let changed = false
  const out = list.map((m) => {
    const now = m.seq !== null && m.task ? statuses.get(m.seq) : undefined
    if (!now || !m.task || now === m.task.status) return m
    changed = true
    return { ...m, task: { ...m.task, status: now } }
  })
  return changed ? out : list
}
/** open ones first, then the newest change first */
export function sortTasks<T extends Pick<SharedTask, 'status' | 'updatedAt'>>(list: T[]): T[] {
  const time = (iso: string): number => { const t = new Date(iso).getTime(); return Number.isNaN(t) ? 0 : t }
  return [...list].sort((a, b) => Number(b.status === 'open') - Number(a.status === 'open') || time(b.updatedAt) - time(a.updatedAt))
}

/* ------------------------------------------------------------------ shared and public templates */

/** "App", "Table", "Automation"...; a kind this copy does not know is a "Template" */
export const assetKindLabel = (kind: string): string => OWN_KIND_LABEL[kind as OwnTemplateKind] ?? 'Template'
/** "812 bytes", "1.4 KB", "2.3 MB" */
export function bytesText(bytes: number): string {
  const n = Number.isFinite(bytes) && bytes > 0 ? Math.round(bytes) : 0
  if (n < 1024) return `${n} ${n === 1 ? 'byte' : 'bytes'}`
  const kb = n / 1024
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`
  const mb = kb / 1024
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`
}
export const installsText = (n: number): string => `${n} ${n === 1 ? 'install' : 'installs'}`

/** may this template of mine be shared or made public: published, made by me, and never a connection */
export const mayShare = (t: Pick<OwnTemplate, 'status' | 'origin' | 'kind'>): boolean => t.status === 'published' && !t.origin && t.kind !== 'connection'
/** the templates I may share */
export const shareable = <T extends Pick<OwnTemplate, 'status' | 'origin' | 'kind'>>(templates: T[]): T[] => templates.filter(mayShare)

/* ------------------------------------------------------------------ the term of a template shared into a Circle */

export const TERM_LABEL: Record<ShareTerm, string> = { copy: 'Keep a copy', member: 'Use while a member of this Circle' }
/** what the sender is honestly told about each term */
export function termHint(term: ShareTerm, circle: string): string {
  return term === 'copy'
    ? 'Whoever adds it keeps it, also after leaving the Circle.'
    : `Whoever adds it has it while they are a member of ${circle}. After that their own PA Studio removes it from their templates. What they already made from it stays with them.`
}
/** the line on a template I took under the term "member" */
export const lentLine = (circle: string): string => `Yours while you are a member of ${circle || 'its Circle'}`
/** the line on the card of a template shared under the term "member" */
export const TERM_MEMBER_LINE = 'To use while a member of this Circle.'

export type SharingState = 'private' | 'shared' | 'public' | 'hidden'
export const SHARING_LABEL: Record<SharingState, string> = { private: 'Private', shared: 'Shared', public: 'Public', hidden: 'Hidden after reports' }
/** where one of my templates stands; no entry: private. Public wins over shared. */
export function sharingState(entry: TemplateSharing | undefined | null): SharingState {
  if (entry?.listing) return entry.listing.status === 'hidden' ? 'hidden' : 'public'
  return entry && entry.shared > 0 ? 'shared' : 'private'
}
/** the words for where it stands. A hidden one says who hid it: the reports alone, or we after looking at one. */
export const HIDDEN_DECIDED = 'Hidden after we looked'
export function sharingLabel(entry: TemplateSharing | undefined | null): string {
  const state = sharingState(entry)
  return state === 'hidden' && entry?.listing?.decided ? HIDDEN_DECIDED : SHARING_LABEL[state]
}

export const REPORT_MIN = 5
export const REPORT_MAX = 300
export const SUMMARY_MAX = 300
/** what stops a report; '' when it can go */
export function reportProblem(reason: string): string {
  const n = reason.trim().length
  return n < REPORT_MIN ? `Say in at least ${REPORT_MIN} characters what is wrong.` : n > REPORT_MAX ? `A reason is at most ${REPORT_MAX} characters.` : ''
}
/** the day typed in the form ('2026-12-24') as the moment that is sent: noon on that day here, so it reads as the same day elsewhere; undefined for none */
export function dueMoment(day: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined
  const d = new Date(`${day}T12:00:00`)
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString()
}
