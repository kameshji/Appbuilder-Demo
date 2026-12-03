/**
 * Community (PA Studio), package C5: working together. The cards of a conversation (a task, a shared template), the
 * two dialogs beside the composer ("Give a task", "Share"), the Tasks tab (for me and from me, read again every 15
 * seconds while it is open), the Public templates tab (search, add to my templates, report) and a person's public
 * templates on their profile. Reporting a public template uses the one report dialog (CommunityReport). The rules are in shareRules; the server decides what is allowed and its words are shown
 * when it refuses. What other people wrote is always shown as plain text.
 * In a channel of a Circle (`ChannelCircle`, set by CommunityCircle around the conversation) "Share" also asks for
 * the term: keep a copy, or use while a member of the Circle. `ChannelTasks` is the list of a tasks channel: every
 * task of the channel, read again every 15 seconds, with "Give a task".
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type FormEvent } from 'react'
import { ClipboardCheck, LayoutTemplate, Search } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { fetchOwnTemplates } from '@/templates/api'
import type { OwnTemplate } from '@/templates/own'
import { Empty, Field, Panel, errMsg, useToast } from '../kit'
import type { Chats } from './CommunityMessages'
import { useReport } from './CommunityReport'
import {
  SEARCH_MAX, dayText, fetchChannelTasks, fetchTasks, findListings, giveTask, installListing, listingsOf, setTaskStatus, shareTemplate,
  type Listing, type MsgAsset, type ShareTerm, type SharedTask, type TaskStatus,
} from './communityApi'
import { ADD_ON_COMPUTER, offered } from './phoneRules'
import { useOnPhone } from './useOnPhone'
import {
  TASK_ACTION_LABEL, TASK_ACTION_STATUS, TASK_DETAILS_MAX, TASK_TITLE_MAX, TERM_LABEL, TERM_MEMBER_LINE, assetKindLabel, bytesText, dueMoment, installsText, shareable,
  sideOfChannelTask, sideOfListed, sortTasks, taskActions, taskProblem, taskStatusLabel, termHint, type TaskAction, type TaskSide,
} from './shareRules'

const REFRESH_MS = 15_000

/** the Circle whose channel the conversation is; null in a conversation of two. Set by CommunityCircle around the channel it shows. */
export const ChannelCircle = createContext<{ id: string; name: string } | null>(null)
const select = 'h-9 w-full rounded-md border border-input bg-background px-3 text-sm'

/* ------------------------------------------------------------------ a task */

const STATUS_STYLE: Record<TaskStatus, string> = {
  open: '',
  done: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  declined: 'text-muted-foreground',
  cancelled: 'text-muted-foreground',
}
export function TaskBadge({ status }: { status: TaskStatus }) {
  return <Badge variant={status === 'open' ? 'secondary' : 'outline'} className={STATUS_STYLE[status]} data-testid="task-status" data-status={status}>{taskStatusLabel(status)}</Badge>
}

/** the buttons the rule allows for one task */
export function TaskButtons({ seq, status, side, busy, onAct, testId = 'task-action' }: { seq: number; status: TaskStatus; side: TaskSide; busy: boolean; onAct(action: TaskAction): void; testId?: string }) {
  const actions = taskActions(status, side)
  if (actions.length === 0) return null
  return (
    <div className="flex flex-wrap gap-1.5">
      {actions.map((a) => (
        <Button key={a} size="xs" variant={a === 'done' ? 'default' : 'outline'} disabled={busy} onClick={() => onAct(a)} data-testid={`${testId}-${a}-${seq}`}>{TASK_ACTION_LABEL[a]}</Button>
      ))}
    </div>
  )
}

/** a task as a message of a conversation; `forName`: who it is for, as it is said here ("you", or a name) */
export function TaskCard({ seq, task, side, forName, busy, onAct }: {
  seq: number; task: { title: string; details: string; due: string | null; status: TaskStatus }; side: TaskSide; forName: string; busy: boolean; onAct(action: TaskAction): void
}) {
  const due = dayText(task.due)
  return (
    <div className="w-80 max-w-[80%] rounded-xl border border-border bg-card p-3 text-left text-sm" data-testid={`task-card-${seq}`} data-status={task.status}>
      <div className="flex items-start gap-2">
        <ClipboardCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]"><span className="sr-only">Task: </span>{task.title}</div>
        <TaskBadge status={task.status} />
      </div>
      {task.details && <p className="mt-1.5 whitespace-pre-wrap text-sm text-muted-foreground [overflow-wrap:anywhere]">{task.details}</p>}
      <div className="mt-1.5 text-xs text-muted-foreground">
        <span data-testid={`task-for-${seq}`}>For {forName}.</span>
        {due && <span data-testid={`task-due-${seq}`}> Due {due}.</span>}
      </div>
      {taskActions(task.status, side).length > 0 && <div className="mt-2"><TaskButtons seq={seq} status={task.status} side={side} busy={busy} onAct={onAct} /></div>}
    </div>
  )
}

/* ------------------------------------------------------------------ a shared template */

/** a template somebody shared, as a message of a conversation; `state`: what happened to it here */
export function AssetCard({ seq, asset, mine, state, onTake }: { seq: number; asset: MsgAsset; mine: boolean; state: 'idle' | 'taking' | 'taken'; onTake(): void }) {
  const takes = offered('takeTemplate', useOnPhone())
  return (
    <div className="w-80 max-w-[80%] rounded-xl border border-border bg-card p-3 text-left text-sm" data-testid={`asset-card-${seq}`}>
      <div className="flex items-start gap-2">
        <LayoutTemplate className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="font-medium [overflow-wrap:anywhere]"><span className="sr-only">Shared template: </span>{asset.name}</div>
          <div className="text-xs text-muted-foreground">{assetKindLabel(asset.kind)}, {bytesText(asset.bytes)}</div>
        </div>
      </div>
      {asset.description && <p className="mt-1.5 whitespace-pre-wrap text-sm text-muted-foreground [overflow-wrap:anywhere]">{asset.description}</p>}
      {asset.term === 'member' && <p className="mt-1.5 text-xs text-muted-foreground" data-testid={`asset-term-${seq}`}>{TERM_MEMBER_LINE}</p>}
      {asset.contains.length > 0 && <ul className="mt-1.5 text-xs text-muted-foreground" data-testid={`asset-contains-${seq}`}>{asset.contains.map((c, i) => <li key={`${i}-${c}`} className="truncate">{c}</li>)}</ul>}
      <div className="mt-2">
        {mine ? <span className="text-xs text-muted-foreground" data-testid={`asset-mine-${seq}`}>You shared this</span>
          : state === 'taken' ? <span className="text-xs text-muted-foreground" data-testid={`asset-taken-${seq}`}>Added to your templates</span>
            : !takes ? <span className="text-xs text-muted-foreground" data-testid={`asset-on-computer-${seq}`}>{ADD_ON_COMPUTER}</span>
            : <Button size="xs" disabled={state === 'taking'} onClick={onTake} data-testid={`asset-take-${seq}`}>{state === 'taking' && <Spinner />} Add to my templates</Button>}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ the dialogs beside the composer */

export interface TaskPerson { handle: string; name: string }

/** `people`: who the task can be for; one person and `fixed` in a direct message */
export function GiveTaskDialog({ open, conversation, people, fixed, onClose, onGiven }: { open: boolean; conversation: string; people: TaskPerson[]; fixed: boolean; onClose(): void; onGiven(): void }) {
  const [assignee, setAssignee] = useState('')
  const [title, setTitle] = useState('')
  const [details, setDetails] = useState('')
  const [due, setDue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const first = people[0]?.handle ?? ''
  useEffect(() => { if (open) { setAssignee(fixed ? first : ''); setTitle(''); setDetails(''); setDue(''); setError('') } }, [open, fixed, first])
  const send = async (e: FormEvent) => {
    e.preventDefault()
    const p = taskProblem({ assignee, title, details })
    if (p) { setError(p); return }
    setBusy(true)
    setError('')
    try {
      const when = dueMoment(due)
      await giveTask(conversation, { assignee, title: title.trim(), ...(details.trim() ? { details: details.trim() } : {}), ...(when ? { due: when } : {}) })
      onGiven()
      onClose()
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onClose() }}>
      <DialogContent data-testid="give-task-dialog">
        <DialogHeader>
          <DialogTitle>Give a task</DialogTitle>
          <DialogDescription>The task is sent as a sealed message. It shows up in their Tasks, and you see when it is done or declined.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void send(e)} className="grid gap-4">
          <Field label="Who it is for" htmlFor="cm-task-for">
            {fixed ? <div id="cm-task-for" className="text-sm" data-testid="give-task-for">{people[0]?.name} <span className="text-muted-foreground">@{first}</span></div> : people.length === 0 ? <p className="text-sm text-muted-foreground">Nobody else is in this Circle yet.</p> : (
              <select id="cm-task-for" className={select} value={assignee} onChange={(e) => setAssignee(e.target.value)} data-testid="give-task-for">
                <option value="">Choose a person</option>
                {people.map((p) => <option key={p.handle} value={p.handle}>{p.name} (@{p.handle})</option>)}
              </select>
            )}
          </Field>
          <Field label="Title" htmlFor="cm-task-title"><Input id="cm-task-title" value={title} maxLength={TASK_TITLE_MAX} onChange={(e) => setTitle(e.target.value)} data-testid="give-task-title" /></Field>
          <Field label="Details (optional)" htmlFor="cm-task-details"><Textarea id="cm-task-details" rows={3} maxLength={TASK_DETAILS_MAX} value={details} onChange={(e) => setDetails(e.target.value)} data-testid="give-task-details" /></Field>
          <Field label="Due date (optional)" htmlFor="cm-task-due"><Input id="cm-task-due" type="date" className="w-44 max-w-full" value={due} onChange={(e) => setDue(e.target.value)} data-testid="give-task-due" /></Field>
          {error && <p className="text-sm text-destructive" role="alert" data-testid="give-task-error">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy} data-testid="give-task-send">{busy && <Spinner />} Give task</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** shares one of my own templates into the conversation */
export function ShareTemplateDialog({ open, conversation, onClose, onShared }: { open: boolean; conversation: string; onClose(): void; onShared(): void }) {
  const [list, setList] = useState<OwnTemplate[] | null>(null)
  const [pick, setPick] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // in a channel of a Circle the sender also picks the term; between two people a shared template is always kept
  const circle = useContext(ChannelCircle)
  const [term, setTerm] = useState<ShareTerm>('copy')
  useEffect(() => {
    if (!open) return
    let alive = true
    setList(null); setPick(''); setError(''); setTerm('copy')
    void fetchOwnTemplates().then(
      (all) => { if (!alive) return; const mine = shareable(all); setList(mine); setPick(mine[0]?.id ?? '') },
      (e) => { if (alive) { setList([]); setError(errMsg(e)) } },
    )
    return () => { alive = false }
  }, [open])
  const chosen = list?.find((t) => t.id === pick) ?? null
  const send = async (e: FormEvent) => {
    e.preventDefault()
    if (!chosen) return
    setBusy(true)
    setError('')
    try {
      await shareTemplate(conversation, chosen.id, circle && term === 'member' ? { circle: circle.id } : undefined)
      onShared()
      onClose()
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onClose() }}>
      <DialogContent data-testid="share-dialog">
        <DialogHeader>
          <DialogTitle>Share a template</DialogTitle>
          <DialogDescription>Its definition is sealed and sent. Rows and passwords never travel.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void send(e)} className="grid gap-4">
          {!list ? <Spinner /> : list.length === 0 ? (!error && <p className="text-sm text-muted-foreground" data-testid="share-none">You have no template to share. A template can be shared when you made it yourself and it is published.</p>) : (
            <Field label="Template" htmlFor="cm-share-template" hint={chosen ? `${assetKindLabel(chosen.kind)}${chosen.contains.length ? `: ${chosen.contains.join(', ')}` : ''}` : undefined}>
              <select id="cm-share-template" className={select} value={pick} onChange={(e) => setPick(e.target.value)} data-testid="share-template">
                {list.map((t) => <option key={t.id} value={t.id}>{t.name} ({assetKindLabel(t.kind)})</option>)}
              </select>
            </Field>
          )}
          {circle && list && list.length > 0 && (
            <fieldset className="grid gap-1.5" data-testid="share-term">
              <legend className="mb-1 text-sm font-medium">How it may be used</legend>
              {(['copy', 'member'] as const).map((t) => (
                <label key={t} className="flex items-start gap-2 text-sm">
                  <input type="radio" name="cm-share-term" className="mt-1" checked={term === t} onChange={() => setTerm(t)} data-testid={`share-term-${t}`} />
                  <span>{t === 'member' ? `Use while a member of ${circle.name}` : TERM_LABEL[t]}<span className="block text-xs text-muted-foreground">{termHint(t, circle.name)}</span></span>
                </label>
              ))}
            </fieldset>
          )}
          {error && <p className="text-sm text-destructive" role="alert" data-testid="share-error">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy || !chosen} data-testid="share-send">{busy && <Spinner />} Share</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/* ------------------------------------------------------------------ the list of a tasks channel */

/**
 * Every task of one channel, the open ones first: who it is from and for, how it stands, and what the rule lets me
 * do with it. `canGive`: I may write in the channel, so "Give a task" is offered. `people`: who a task can be for.
 */
export function ChannelTasks({ conversation, people, myHandle, canGive, onChanged }: { conversation: string; people: TaskPerson[]; myHandle: string; canGive: boolean; onChanged?(): void }) {
  const { fail } = useToast()
  const [tasks, setTasks] = useState<SharedTask[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(0)
  const [giving, setGiving] = useState(false)
  const loadNo = useRef(0)
  const alive = useRef(true)
  const load = useCallback(() => {
    const no = ++loadNo.current
    void fetchChannelTasks(conversation).then(
      (r) => { if (alive.current && no === loadNo.current) { setTasks(r.tasks); setError('') } },
      (e) => { if (alive.current && no === loadNo.current) setError(errMsg(e)) },
    )
  }, [conversation])
  useEffect(() => {
    alive.current = true
    load()
    const t = window.setInterval(() => { if (!document.hidden) load() }, REFRESH_MS)
    return () => { alive.current = false; window.clearInterval(t) }
  }, [load])
  const act = async (t: SharedTask, action: TaskAction) => {
    setBusy(t.seq)
    try {
      const r = await setTaskStatus(t.conversation, t.seq, TASK_ACTION_STATUS[action])
      loadNo.current++ // what the server just answered is not overwritten by an older read
      if (alive.current) setTasks((l) => (l ? l.map((x) => (x.seq === t.seq ? { ...x, status: r.status, updatedAt: r.updatedAt } : x)) : l))
    } catch (e) {
      fail(e)
    } finally {
      if (alive.current) { setBusy(0); load() }
    }
  }
  const list = tasks ? sortTasks(tasks) : []
  const open = list.filter((t) => t.status === 'open').length
  return (
    <section className="mb-4" data-testid="channel-tasks">
      <div className="mb-2 flex items-center gap-2">
        <h3 className="flex-1 text-sm font-semibold">Tasks{tasks && <span className="ml-1.5 font-normal text-muted-foreground" data-testid="channel-tasks-count">{open} open of {list.length}</span>}</h3>
        {canGive && <Button size="xs" variant="outline" onClick={() => setGiving(true)} data-testid="channel-give-task"><ClipboardCheck /> Give a task</Button>}
      </div>
      {error && <p className="mb-2 text-xs text-muted-foreground" data-testid="channel-tasks-error">The tasks could not be read: {error}</p>}
      {!tasks ? (!error && <Spinner />) : list.length === 0 ? <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground" data-testid="channel-tasks-none">No tasks here yet.</p> : (
        <Panel className="divide-y divide-border">
          {list.map((t) => {
            const due = dayText(t.due)
            return (
              <div key={t.seq} className="px-4 py-3" data-testid={`channel-task-${t.seq}`} data-status={t.status}>
                <div className="flex items-start gap-2">
                  <div className={cn('min-w-0 flex-1 text-sm font-medium [overflow-wrap:anywhere]', t.unreadable && 'font-normal italic text-muted-foreground', t.status !== 'open' && !t.unreadable && 'text-muted-foreground')}>{t.unreadable ? 'This task cannot be opened on this computer.' : t.title}</div>
                  <TaskBadge status={t.status} />
                </div>
                {t.details && <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground [overflow-wrap:anywhere]">{t.details}</p>}
                <div className="mt-1 text-xs text-muted-foreground">For {t.mine ? 'you' : `${t.to.name} (@${t.to.handle})`}, from {t.from.handle === myHandle ? 'you' : `${t.from.name} (@${t.from.handle})`}.{due && ` Due ${due}.`}</div>
                {taskActions(t.status, sideOfChannelTask(t, myHandle)).length > 0 && <div className="mt-2"><TaskButtons seq={t.seq} status={t.status} side={sideOfChannelTask(t, myHandle)} busy={busy === t.seq} onAct={(a) => void act(t, a)} testId="channel-task-action" /></div>}
              </div>
            )
          })}
        </Panel>
      )}
      <GiveTaskDialog open={giving && canGive} conversation={conversation} people={people} fixed={false} onClose={() => setGiving(false)} onGiven={() => { load(); onChanged?.() }} />
    </section>
  )
}

/* ------------------------------------------------------------------ the Tasks tab */

/** `newest`: the newest notice about a task; when it moves the lists are read at once */
export function TasksTab({ chats, newest }: { chats: Chats; newest: number }) {
  const { fail } = useToast()
  const [tasks, setTasks] = useState<SharedTask[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const loadNo = useRef(0)
  const alive = useRef(true)
  const { reload: reloadChats } = chats

  const load = useCallback(() => {
    const no = ++loadNo.current
    void fetchTasks().then(
      (r) => { if (alive.current && no === loadNo.current) { setTasks(r.tasks); setError('') } },
      (e) => { if (alive.current && no === loadNo.current) setError(errMsg(e)) },
    )
  }, [])
  useEffect(() => {
    alive.current = true
    load()
    const t = window.setInterval(() => { if (!document.hidden) load() }, REFRESH_MS)
    return () => { alive.current = false; window.clearInterval(t) }
  }, [load, newest])
  useEffect(() => { reloadChats() }, [reloadChats]) // which of the conversations are direct messages

  const act = async (t: SharedTask, action: TaskAction) => {
    const key = `${t.conversation}:${t.seq}`
    setBusy(key)
    try {
      const r = await setTaskStatus(t.conversation, t.seq, TASK_ACTION_STATUS[action])
      loadNo.current++ // what the server just answered is not overwritten by an older read
      if (alive.current) setTasks((l) => (l ? l.map((x) => (x.conversation === t.conversation && x.seq === t.seq ? { ...x, status: r.status, updatedAt: r.updatedAt } : x)) : l))
    } catch (e) {
      fail(e)
    } finally {
      if (alive.current) { setBusy(''); load() }
    }
  }

  if (!tasks) {
    return error
      ? <div><p className="text-sm text-destructive" role="alert" data-testid="community-tasks-error">{error}</p><Button size="sm" variant="outline" className="mt-3" onClick={load}>Try again</Button></div>
      : <Spinner />
  }
  const section = (title: string, list: SharedTask[], empty: string, testId: string) => (
    <section className="mb-6" data-testid={testId}>
      <h2 className="mb-2 text-sm font-semibold">{title}{list.length > 0 && <span className="ml-1.5 font-normal text-muted-foreground">{list.length}</span>}</h2>
      {list.length === 0 ? <p className="text-sm text-muted-foreground">{empty}</p> : (
        <Panel className="divide-y divide-border">
          {list.map((t) => {
            const key = `${t.conversation}:${t.seq}`
            const who = t.mine ? t.from : t.to
            const due = dayText(t.due)
            const direct = chats.list ? chats.list.some((c) => c.id === t.conversation) : null
            return (
              <div key={key} className="px-4 py-3" data-testid={`community-task-${t.conversation}-${t.seq}`} data-status={t.status}>
                <div className="flex items-start gap-2">
                  <div className={cn('min-w-0 flex-1 text-sm font-medium [overflow-wrap:anywhere]', t.unreadable && 'font-normal italic text-muted-foreground')}>{t.unreadable ? 'This task cannot be opened on this computer.' : t.title}</div>
                  <TaskBadge status={t.status} />
                </div>
                {t.details && <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground [overflow-wrap:anywhere]">{t.details}</p>}
                <div className="mt-1 text-xs text-muted-foreground">
                  {t.mine ? 'From' : 'For'} {who.name} (@{who.handle}).{due && ` Due ${due}.`}{t.localTask && <span data-testid={`community-task-local-${t.seq}`}> In your Tasks.</span>}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <TaskButtons seq={t.seq} status={t.status} side={sideOfListed(t)} busy={busy === key} onAct={(a) => void act(t, a)} />
                  {direct === true && <Button size="xs" variant="ghost" className="ml-auto" disabled={chats.opening !== ''} onClick={() => chats.openById(t.conversation)} data-testid={`community-task-open-${t.conversation}-${t.seq}`}>Open conversation</Button>}
                  {direct === false && <span className="ml-auto text-xs text-muted-foreground">In a Circle channel</span>}
                </div>
              </div>
            )
          })}
        </Panel>
      )}
    </section>
  )
  return (
    <div data-testid="community-tasks">
      {error && <p className="mb-3 text-xs text-muted-foreground" data-testid="community-tasks-error">The tasks could not be read again: {error}</p>}
      {tasks.length === 0 && <div className="mb-6"><Empty icon={ClipboardCheck} title="No tasks yet" description="Give a task in a conversation or a Circle channel. A task for you also shows up in your own Tasks." /></div>}
      {tasks.length > 0 && section('For me', sortTasks(tasks.filter((t) => t.mine)), 'Nobody has given you a task.', 'community-tasks-for-me')}
      {tasks.length > 0 && section('From me', sortTasks(tasks.filter((t) => !t.mine)), 'You have given no task.', 'community-tasks-from-me')}
    </div>
  )
}

/* ------------------------------------------------------------------ public templates */

/** adding a public template to mine, and reporting one: shared by the tab and by a person's profile */
function useListingActions() {
  const { toast, fail } = useToast()
  const [busy, setBusy] = useState('')
  const [added, setAdded] = useState<Set<string>>(new Set())
  const reporting = useReport()
  const install = async (l: Listing) => {
    setBusy(l.id)
    try {
      await installListing(l.id)
      setAdded((s) => new Set(s).add(l.id))
      toast('Added to your templates', 'success')
    } catch (e) {
      fail(e)
    } finally {
      setBusy('')
    }
  }
  return { busy, added, install, report: (l: Listing) => reporting.report({ kind: 'listing', ref: l.id, name: l.name }), dialog: reporting.dialog }
}

function ListingRows({ listings, myHandle, actions, showBy = true }: { listings: Listing[]; myHandle: string; actions: ReturnType<typeof useListingActions>; showBy?: boolean }) {
  const takes = offered('takeTemplate', useOnPhone())
  return (
    <Panel className="divide-y divide-border" data-testid="public-results">
      {listings.map((l) => {
        const mine = l.by.handle === myHandle
        return (
          <div key={l.id} className="flex flex-wrap items-start gap-3 px-4 py-3" data-testid={`listing-${l.id}`}>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium [overflow-wrap:anywhere]">{l.name}</span>
                <Badge variant="outline">{assetKindLabel(l.kind)}</Badge>
              </div>
              <div className="text-xs text-muted-foreground">{showBy && <>by @{l.by.handle}, </>}{installsText(l.installs)}, {bytesText(l.bytes)}</div>
              {l.summary && <p className="mt-1 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{l.summary}</p>}
            </div>
            {mine ? <span className="shrink-0 text-xs text-muted-foreground">Yours</span> : (
              <div className="flex shrink-0 items-center gap-2">
                {actions.added.has(l.id)
                  ? <span className="text-xs text-muted-foreground" data-testid={`listing-added-${l.id}`}>Added to your templates</span>
                  : !takes ? <span className="text-xs text-muted-foreground" data-testid={`listing-on-computer-${l.id}`}>{ADD_ON_COMPUTER}</span>
                  : <Button size="sm" disabled={actions.busy === l.id} onClick={() => void actions.install(l)} data-testid={`listing-install-${l.id}`}>{actions.busy === l.id && <Spinner />} Add to my templates</Button>}
                <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" onClick={() => actions.report(l)} data-testid={`listing-report-${l.id}`}>Report</button>
              </div>
            )}
          </div>
        )
      })}
    </Panel>
  )
}

export function PublicTab({ myHandle }: { myHandle: string }) {
  const [q, setQ] = useState('')
  const [found, setFound] = useState<Listing[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const searchNo = useRef(0)
  const actions = useListingActions()
  /** `quiet`: the first look when the tab opens says nothing when it fails */
  const go = useCallback((text: string, quiet = false) => {
    const no = ++searchNo.current
    if (!quiet) { setBusy(true); setError('') }
    void findListings(text.trim()).then(
      (r) => { if (no === searchNo.current) { setFound(r.listings); setBusy(false) } },
      (e) => { if (no === searchNo.current) { setBusy(false); if (!quiet) setError(errMsg(e)) } },
    )
  }, [])
  useEffect(() => { go('', true) }, [go])
  return (
    <div data-testid="community-public">
      <form role="search" className="mb-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); go(q) }}>
        <label htmlFor="cm-public-search" className="sr-only">Search public templates</label>
        <Input id="cm-public-search" type="search" value={q} maxLength={SEARCH_MAX} placeholder="Name or what it is for" onChange={(e) => setQ(e.target.value)} data-testid="public-search" />
        <Button type="submit" disabled={busy} data-testid="public-search-go">{busy ? <Spinner /> : <Search />} Search</Button>
      </form>
      <p className="mb-4 text-xs text-muted-foreground">Templates other people made public. Adding one puts a copy among your templates. It brings a definition only, never rows or passwords.</p>
      {error && <p className="mb-3 text-sm text-destructive" role="alert" data-testid="public-error">{error}</p>}
      {!found ? <Empty icon={LayoutTemplate} title="Public templates" description="Search by name or by what a template is for." />
        : found.length === 0 ? <div data-testid="public-none"><Empty icon={LayoutTemplate} title="No template found" description="Try other words. You can make one of your own templates public on the Templates page." /></div>
          : <ListingRows listings={found} myHandle={myHandle} actions={actions} />}
      {actions.dialog}
    </div>
  )
}

/** the public templates of one person, on their profile; nothing is drawn when they have none or they cannot be read */
export function PersonListings({ handle, own }: { handle: string; own: boolean }) {
  const [list, setList] = useState<Listing[]>([])
  const actions = useListingActions()
  // a phone does not read public templates (the server refuses it)
  const reads = offered('publicTemplates', useOnPhone())
  useEffect(() => {
    if (!reads) { setList([]); return }
    let alive = true
    void listingsOf(handle).then((r) => { if (alive) setList(r.listings) }, () => { if (alive) setList([]) })
    return () => { alive = false }
  }, [handle, reads])
  if (list.length === 0) return null
  return (
    <section className="mt-5" data-testid="community-person-listings">
      <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">Public templates</h3>
      <ListingRows listings={list} myHandle={own ? handle : ''} actions={actions} showBy={false} />
      {actions.dialog}
    </section>
  )
}
