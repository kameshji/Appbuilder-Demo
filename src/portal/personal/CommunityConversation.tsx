/**
 * Community (PA Studio), package C3: one conversation with a connection. The header, the messages by day (mine on the
 * right), "Load earlier messages", and the composer. `useActiveRule` is the active conversation rule of communityChat
 * with a clock: while the conversation is open and active it asks for new messages once a second, one request at a
 * time and never while the window is hidden; after two minutes without activity it pauses until the person continues.
 * Leaving the view (Back, End conversation, another tab or page) ends it and clears the timer. What the other person
 * wrote is shown as plain text only.
 * A channel of a Circle (package C4) is the same view with a few things said differently (`ChannelLook`): its own
 * heading, no Back of its own, the writer's name on every message of somebody else, and a line in place of the
 * composer where the person may read but not write.
 * Working together (package C5): a task and a shared template are messages drawn as cards (CommunityShare). The read
 * once a second brings only new messages, so the statuses of the task cards are read again every 15 seconds. Where the
 * person may write, "Give a task" and "Share" stand under the composer.
 * Reports (package C6): a message of somebody else has a small "Report"; this computer sends its text with the report.
 * Changing a message: "Edit" on a plain message of mine, for as long as the server says; its text goes into the composer
 * and "Save" puts it back. The read once a second also brings what others changed or deleted, how far the other person
 * of a direct message has read ("Read" under my last message they have read), and nothing is asked or written for it.
 * "Mute": no notice for new messages here (a direct message or a channel); the unread number still counts.
 * Device codes (a direct message): a line says when the other person uses a device that was not there before, with
 * "Seen" (on the computer), and a panel lists my devices' codes and theirs so two people can compare them. It only tells:
 * a new device gets the key without waiting for this.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { ArrowLeft, Bell, BellOff, ClipboardCheck, KeyRound, LayoutTemplate, Send } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useBackClose } from '@/phone/back'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { BarBack, ConfirmDialog, Panel, PhoneBar, errMsg, usePageBar, useToast } from '../kit'
import { useReport } from './CommunityReport'
import { AssetCard, GiveTaskDialog, ShareTemplateDialog, TaskCard, type TaskPerson } from './CommunityShare'
import {
  deleteMessage, devicesSeen, editMessage, fetchDeviceCodes, fetchMessages, fetchTasks, markRead, muteConversation, sendMessage, setTaskStatus, takeShared,
  type DeviceCodes, type DeviceLine, type MessagePage, type OpenConversation,
} from './communityApi'
import {
  COUNTER_FROM, EDITED_TEXT, MESSAGE_MAX, READ_TEXT, applyChanged, atBottom, canEdit, chatPhase, dayLabel, groupByDay, isClosed, isTooFast, markDeleted, markEdited, markSent,
  mergeMessages, messageText, newClientId, newDeviceLine, newDevices, newestSeq, noteActivity, noteAsked, oldestSeq, pendingMessage, readMark, readTarget, sendable, shouldAsk,
  startChat, timeText, withState, type ChatMessage, type ChatPhase,
} from './communityChat'
import { offered } from './phoneRules'
import { useAwayFromHome, useOnPhone } from './useOnPhone'
import { TASK_ACTION_STATUS, sideOfMessage, taskStatuses, withTaskStatuses, type TaskAction } from './shareRules'

/** how often the rule is looked at; a request still starts at most once a second */
const LOOK_EVERY_MS = 250
/** how often the statuses of the task cards are read again */
const TASKS_EVERY_MS = 15_000
const linkButton = 'text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline'

/**
 * The active conversation rule while `on`. `ask` fetches what is new and answers whether the other person wrote
 * (that is an activity); it never throws. `touch` notes any other activity and is what "Continue" does.
 */
function useActiveRule(on: boolean, ask: () => Promise<boolean>, live: { current: boolean }): { phase: ChatPhase; touch(): void } {
  const [phase, setPhase] = useState<ChatPhase>('active')
  const asker = useRef(ask)
  asker.current = ask
  const toucher = useRef<() => void>(() => undefined)
  const inFlight = useRef(false) // one request at a time, whatever happens to this effect

  useEffect(() => {
    if (!on) return
    let alive = true
    let timer: number | null = null
    let chat = startChat(Date.now())
    const stop = () => { if (timer !== null) { window.clearInterval(timer); timer = null } }
    const look = () => {
      if (!alive) return
      const now = Date.now()
      if (chatPhase(chat, now, live.current) === 'paused') { stop(); setPhase('paused'); return }
      if (!shouldAsk(chat, now, document.hidden, inFlight.current, live.current)) return
      chat = noteAsked(chat, now)
      inFlight.current = true
      void asker.current().then((wrote) => { inFlight.current = false; if (wrote) toucher.current() }, () => { inFlight.current = false })
    }
    const touch = () => {
      if (!alive) return
      const now = Date.now()
      const wasPaused = timer === null || chatPhase(chat, now, live.current) === 'paused'
      chat = noteActivity(chat, now, live.current)
      if (!wasPaused) return
      if (timer === null) timer = window.setInterval(look, LOOK_EVERY_MS)
      setPhase('active')
      look()
    }
    const shown = () => { if (!document.hidden) look() }
    toucher.current = touch
    setPhase('active')
    timer = window.setInterval(look, LOOK_EVERY_MS)
    look()
    document.addEventListener('visibilitychange', shown)
    return () => { alive = false; stop(); document.removeEventListener('visibilitychange', shown); toucher.current = () => undefined }
  }, [on])

  return { phase, touch: useCallback(() => toucher.current(), []) }
}

/** is the window shown (not hidden behind another tab or minimised) */
function useShown(): boolean {
  const [shown, setShown] = useState(() => !document.hidden)
  useEffect(() => {
    const on = () => setShown(!document.hidden)
    document.addEventListener('visibilitychange', on)
    return () => document.removeEventListener('visibilitychange', on)
  }, [])
  return shown
}

/** what a channel of a Circle shows differently from a conversation of two; without it nothing changes */
export interface ChannelLook {
  title: string
  subtitle?: string
  /** the name of whoever wrote a message, by the account that sent it */
  senderName(sender: string | undefined): string
  /** the person reads here but does not write: this line stands in place of the composer, and new messages still arrive */
  readOnly?: string
  /** said when nothing more is written here at all */
  closedText?: string
  /** the people of the Circle a task can be given to (not me) */
  people?: TaskPerson[]
}

/** `myId`: my account, by which a task says who it is for */
export function ConversationView({ conversation: c, onClose, onRead, channel, myId = '' }: { conversation: OpenConversation; onClose(): void; onRead(id: string): void; channel?: ChannelLook; myId?: string }) {
  const { toast } = useToast()
  // below 640 px a conversation is the whole screen: its name in the Shell's bar, the messages fill the height, the
  // composer is the bottom bar (a Circle's channel keeps its place inside the Circle)
  const full = !!usePageBar() && !channel
  // Android Back leaves the conversation, as the bar's back arrow does
  useBackClose(full, onClose)
  const id = c.id
  const title = channel?.title ?? c.with.name
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [loaded, setLoaded] = useState(c.locked)
  const [attempt, setAttempt] = useState(0)
  const [earlier, setEarlier] = useState(false)
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [error, setError] = useState('')
  const [quiet, setQuiet] = useState('')
  const [open, setOpen] = useState(c.open)
  const [draft, setDraft] = useState('')
  const [toDelete, setToDelete] = useState<number | null>(null)
  const [dialog, setDialog] = useState<'task' | 'share' | null>(null)
  const [taskBusy, setTaskBusy] = useState<number | null>(null)
  const [taking, setTaking] = useState<number | null>(null)
  const [taken, setTaken] = useState<Set<number>>(new Set())
  const reporting = useReport()
  // on a phone a template is neither shared nor taken; a task is given and answered as on the computer
  const onPhone = useOnPhone()
  const shares = offered('shareTemplate', onPhone)
  // away from home the phone app asks in the computer's place: it reads and answers, and does not change, mute or list devices
  const away = useAwayFromHome()
  const isChannel = channel !== undefined
  const [peerRead, setPeerRead] = useState<number | null>(null)
  const [editMs, setEditMs] = useState(0)
  const [editing, setEditing] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [muted, setMuted] = useState(c.muted === true)
  const [muting, setMuting] = useState(false)
  const [codes, setCodes] = useState<DeviceCodes | null>(null)
  const [codesOpen, setCodesOpen] = useState(false)
  const bellLive = useRef(false) // the doorbell is live: the server answers from memory until something rings
  const rev = useRef<number | undefined>(undefined) // the conversation's count of edits and deletions as this view knows it
  const composer = useRef<HTMLTextAreaElement>(null)
  const alive = useRef(true)
  const cursor = useRef(0) // the last message the server handed over; what comes after it is asked for
  const marked = useRef(c.readSeq)
  const box = useRef<HTMLDivElement>(null)
  const stick = useRef(true) // the view is at its newest message and follows new ones
  const heightBefore = useRef<number | null>(null) // set while earlier messages are put on top
  const shown = useShown()
  const live = open && !c.locked && loaded

  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => { setOpen(c.open) }, [c.open]) // a channel is archived or brought back while it is shown

  // the newest page of the conversation when it opens
  useEffect(() => {
    if (c.locked) return
    let on = true
    setError('')
    void fetchMessages(id, { before: c.lastSeq + 1 }).then(
      (page) => { if (!on) return; cursor.current = newestSeq(page.messages); setMessages((m) => mergeMessages(m, page.messages)); setEarlier(page.more); noteMarks(page); if (page.muted !== undefined) setMuted(page.muted); setLoaded(true) },
      (e) => { if (on) setError(errMsg(e)) },
    )
    return () => { on = false }
  }, [id, c.lastSeq, c.locked, attempt])

  /** what a read says besides the messages: what changed since, how far the other person has read, how long a message may be changed */
  const noteMarks = (page: MessagePage) => {
    if (typeof page.rev === 'number') rev.current = Math.max(rev.current ?? 0, page.rev)
    if (page.peerRead !== undefined) setPeerRead(page.peerRead)
    if (page.editMs !== undefined) setEditMs(page.editMs)
    const changed = page.changed
    if (changed?.length) setMessages((m) => applyChanged(m, changed))
  }

  // the device codes of a direct message, read when it opens
  useEffect(() => {
    if (isChannel || c.locked || away) return
    let on = true
    void fetchDeviceCodes(id).then((d) => { if (on) setCodes(d) }, () => undefined)
    return () => { on = false }
  }, [id, isChannel, c.locked, away])
  const fresh = newDevices(codes)
  const showCodes = () => { setCodesOpen(true); void fetchDeviceCodes(id).then((d) => { if (alive.current) setCodes(d) }, (e) => { if (alive.current) setError(errMsg(e)) }) }
  const seenDevices = async () => {
    try {
      const d = await devicesSeen(id, fresh.map((x) => x.id))
      if (alive.current) setCodes(d)
    } catch (e) {
      if (alive.current) setError(errMsg(e))
    }
  }
  const toggleMute = async () => {
    setMuting(true)
    try {
      const r = await muteConversation(id, !muted)
      if (!alive.current) return
      setMuted(r.muted)
      toast(r.muted ? 'Muted. New messages here make no notice.' : 'Notices for new messages here are on again.', 'success')
    } catch (e) {
      if (alive.current) setError(errMsg(e))
    } finally {
      if (alive.current) setMuting(false)
    }
  }

  const ask = async (): Promise<boolean> => {
    try {
      const page = await fetchMessages(id, { after: cursor.current, rev: rev.current })
      if (!alive.current) return false
      bellLive.current = page.live === true
      setQuiet('')
      noteMarks(page)
      if (page.messages.length === 0) return false
      cursor.current = Math.max(cursor.current, newestSeq(page.messages))
      setMessages((m) => mergeMessages(m, page.messages))
      return page.messages.some((m) => !m.mine)
    } catch (e) {
      if (!alive.current || isTooFast(e)) return false
      if (isClosed(e)) setOpen(false)
      setQuiet(errMsg(e))
      return false
    }
  }
  const { phase, touch } = useActiveRule(live, ask, bellLive)

  // read: once per new newest message of the other person, while the person is looking
  useEffect(() => {
    if (!loaded || c.locked || !shown || (live && phase !== 'active')) return
    const upTo = readTarget(messages, marked.current)
    if (upTo === null) return
    const was = marked.current
    marked.current = upTo
    void markRead(id, upTo).then(() => { if (alive.current) onRead(id) }, () => { if (marked.current === upTo) marked.current = was })
  }, [messages, phase, loaded, shown, live, id, c.locked, onRead])

  // the task cards that are shown get the status the server has now, every 15 seconds (only tasks for me or from me are listed)
  const hasTasks = messages.some((m) => m.task && m.seq !== null && !m.deleted)
  useEffect(() => {
    if (!loaded || c.locked || !hasTasks) return
    let busy = false
    const t = window.setInterval(() => {
      if (document.hidden || busy) return
      busy = true
      void fetchTasks().then((r) => { if (alive.current) setMessages((m) => withTaskStatuses(m, taskStatuses(r.tasks, id))) }, () => undefined).finally(() => { busy = false })
    }, TASKS_EVERY_MS)
    return () => window.clearInterval(t)
  }, [loaded, c.locked, hasTasks, id])

  const actOnTask = async (seq: number, action: TaskAction) => {
    setTaskBusy(seq)
    setError('')
    try {
      const r = await setTaskStatus(id, seq, TASK_ACTION_STATUS[action])
      if (alive.current) setMessages((m) => withTaskStatuses(m, new Map([[seq, r.status]])))
    } catch (e) {
      if (alive.current) setError(errMsg(e))
    } finally {
      if (alive.current) setTaskBusy(null)
    }
  }
  const take = async (seq: number) => {
    setTaking(seq)
    setError('')
    try {
      await takeShared(id, seq)
      if (!alive.current) return
      setTaken((s) => new Set(s).add(seq))
      toast('Added to your templates', 'success')
    } catch (e) {
      if (alive.current) setError(errMsg(e))
    } finally {
      if (alive.current) setTaking(null)
    }
  }
  /** a task or a shared template as its card; null for a plain message, a deleted one, or one that is still on its way */
  const cardOf = (m: ChatMessage): ReactNode => {
    if (m.seq === null || m.deleted || m.unreadable) return null
    const seq = m.seq
    if (m.kind === 'task' && m.task) {
      const side = sideOfMessage(m, myId || (channel || m.mine ? '' : m.task.assignee)) // in a direct message a task of the other person is for me
      const forName = side.forMe ? 'you' : channel ? channel.senderName(m.task.assignee) : c.with.name
      return <TaskCard seq={seq} task={m.task} side={side} forName={forName} busy={taskBusy === seq} onAct={(a) => void actOnTask(seq, a)} />
    }
    if (m.kind === 'asset' && m.asset) return <AssetCard seq={seq} asset={m.asset} mine={m.mine} state={taking === seq ? 'taking' : taken.has(seq) ? 'taken' : 'idle'} onTake={() => void take(seq)} />
    return null
  }
  const writes = open && !channel?.readOnly
  const taskPeople: TaskPerson[] = channel ? channel.people ?? [] : [{ handle: c.with.handle, name: c.with.name }]

  // the newest message stays in view unless the person is reading older ones
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    if (heightBefore.current !== null) { el.scrollTop += el.scrollHeight - heightBefore.current; heightBefore.current = null } else if (stick.current) el.scrollTop = el.scrollHeight
  }, [messages, loaded])
  const onScroll = () => {
    const el = box.current
    if (el) stick.current = atBottom(el.scrollHeight, el.scrollTop, el.clientHeight)
    touch()
  }

  const loadEarlier = async () => {
    const first = oldestSeq(messages)
    if (first === null || loadingEarlier) return
    setLoadingEarlier(true)
    try {
      const page = await fetchMessages(id, { before: first })
      if (!alive.current) return
      heightBefore.current = box.current?.scrollHeight ?? null
      setMessages((m) => mergeMessages(m, page.messages))
      setEarlier(page.more)
    } catch (e) {
      if (alive.current) setError(errMsg(e))
    } finally {
      if (alive.current) setLoadingEarlier(false)
    }
  }

  /** sends one of mine under its own id; trying again sends the same id and text, so it is never doubled */
  const deliver = async (clientId: string, text: string) => {
    setError('')
    setMessages((m) => withState(m, clientId, 'sending'))
    try {
      const r = await sendMessage(id, text, clientId)
      if (alive.current) setMessages((m) => markSent(m, clientId, r.seq, r.at))
    } catch (e) {
      if (!alive.current) return
      setMessages((m) => withState(m, clientId, 'failed'))
      if (isClosed(e)) setOpen(false)
      setError(errMsg(e))
    }
  }
  const startEdit = (m: ChatMessage) => { setEditing(m.seq); setDraft(m.text ?? ''); setError(''); composer.current?.focus() }
  const stopEdit = () => { setEditing(null); setDraft('') }
  /** my changed text goes to the server, which decides whether the message still may be changed */
  const saveEdit = async (seq: number, text: string) => {
    if (saving) return
    setSaving(true)
    setError('')
    try {
      const r = await editMessage(id, seq, text)
      if (!alive.current) return
      setMessages((m) => markEdited(m, seq, r.text, r.edited))
      stopEdit()
    } catch (e) {
      if (alive.current) setError(errMsg(e))
    } finally {
      if (alive.current) setSaving(false)
    }
  }
  const send = () => {
    const text = sendable(draft)
    if (!text || !open || channel?.readOnly) return
    if (editing !== null) { touch(); void saveEdit(editing, text); return }
    const mine = pendingMessage(text, newClientId(), new Date().toISOString())
    stick.current = true
    setMessages((m) => mergeMessages(m, [mine]))
    setDraft('')
    touch()
    void deliver(mine.clientId ?? '', text)
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
    e.preventDefault()
    send()
  }
  const leave = (e: MouseEvent) => { e.stopPropagation(); onClose() }

  const now = Date.now()
  const readAt = isChannel ? null : readMark(messages, peerRead)
  const liveDot = live && phase === 'active' && (
    <span role="status" className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground" title="New messages show up by themselves." data-testid="community-live">
      <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden="true" /> Live
    </span>
  )
  const nameBlock = (
    <div className="min-w-0 flex-1">
      <h2 className={cn('truncate font-semibold', full ? 'text-[15px] leading-tight' : 'text-sm')} data-testid="community-conversation-name">{title}</h2>
      <div className="truncate text-xs text-muted-foreground">{channel ? channel.subtitle : `@${c.with.handle}`}</div>
    </div>
  )
  const actions = (
    <>
      {!isChannel && !c.locked && !away && <Button size="xs" variant="ghost" aria-expanded={codesOpen} onClick={() => (codesOpen ? setCodesOpen(false) : showCodes())} data-testid="community-codes-open"><KeyRound /> Device codes</Button>}
      {!c.locked && !away && (
        <Button size="xs" variant="ghost" disabled={muting} aria-pressed={muted} title={muted ? 'New messages here make no notice.' : 'Stop notices for new messages here.'} onClick={() => void toggleMute()} data-testid="community-mute">
          {muted ? <><Bell /> Unmute</> : <><BellOff /> Mute</>}
        </Button>
      )}
      <Button size="xs" variant="outline" onClick={leave} data-testid="community-end">End conversation</Button>
    </>
  )
  const giveAndShare = (
    <>
      <Button type="button" size="xs" variant="outline" onClick={() => setDialog('task')} data-testid="conversation-give-task"><ClipboardCheck /> Give a task</Button>
      {shares && <Button type="button" size="xs" variant="outline" onClick={() => setDialog('share')} data-testid="conversation-share"><LayoutTemplate /> Share</Button>}
    </>
  )
  const side = full ? 'mx-3' : ''
  return (
    <div onClick={touch} data-testid="community-conversation" data-full={full ? '' : undefined} className={cn(full && 'flex h-full min-h-0 flex-col')}>
      {full ? (
        <PhoneBar priority={2}>
          <BarBack onClick={() => onClose()} label="Back to the conversations" testId="community-conversation-back" />
          {nameBlock}
          {liveDot}
        </PhoneBar>
      ) : !channel && <Button size="xs" variant="ghost" className="mb-2" onClick={leave} data-testid="community-conversation-back"><ArrowLeft /> Back</Button>}
      <Panel className={cn('p-4', full && 'flex min-h-0 flex-1 flex-col border-0 bg-transparent p-0')}>
        {full ? (
          // the actions of the conversation: one row under the bar that moves sideways
          <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border bg-background px-2 py-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:shrink-0" data-testid="community-conversation-actions">
            {actions}
            {open && giveAndShare}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {nameBlock}
            {liveDot}
            {actions}
          </div>
        )}
        {fresh.length > 0 && (
          <div role="status" className={cn('mt-3 flex flex-wrap items-center gap-3 rounded-md bg-muted px-3 py-2 text-sm', side)} data-testid="community-new-device">
            <span className="min-w-0 flex-1">{newDeviceLine(c.with.handle, fresh.length)}</span>
            {!codesOpen && <Button size="xs" variant="outline" onClick={showCodes}>Device codes</Button>}
            {!onPhone && <Button size="xs" onClick={() => void seenDevices()} data-testid="community-device-seen">Seen</Button>}
          </div>
        )}
        {codesOpen && codes && (
          <div className={cn('mt-3 rounded-md border border-border p-3', side, full && 'max-h-[45%] shrink-0 overflow-y-auto')} data-testid="community-device-codes">
            <div className="flex items-center gap-2">
              <h3 className="flex-1 text-sm font-semibold">Device codes</h3>
              <Button size="xs" variant="ghost" onClick={() => setCodesOpen(false)}>Close</Button>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">Every device has a code. Ask @{c.with.handle} to open this panel too, on a call or face to face. When you both see the same codes, your messages go to these devices only.</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <CodeList title="Your devices" list={codes.mine} testId="community-codes-mine" />
              <CodeList title={`Devices of @${c.with.handle}`} list={codes.theirs} testId="community-codes-theirs" />
            </div>
          </div>
        )}
        {live && phase === 'paused' && (
          <div role="status" className={cn('mt-3 flex items-center gap-3 rounded-md bg-muted px-3 py-2 text-sm', side)} data-testid="community-paused">
            <span className="flex-1">Paused after 2 minutes without activity.</span>
            <Button size="xs" onClick={touch} data-testid="community-continue">Continue</Button>
          </div>
        )}
        {c.locked ? (
          <p className={cn('mt-4 text-sm text-muted-foreground', side)} data-testid="community-locked">This conversation is locked on this computer. It opens when the other person, or another device of yours, is online with PA Studio.</p>
        ) : !loaded ? (
          <div className={cn('mt-4', side)}>
            {error ? <><p className="text-sm text-destructive" role="alert" data-testid="community-conversation-error">{error}</p><Button size="sm" variant="outline" className="mt-3" onClick={() => setAttempt((n) => n + 1)}>Try again</Button></> : <Spinner />}
          </div>
        ) : (
          <>
            <div
              ref={box} role="log" aria-live="polite" aria-label={channel ? `Messages in ${title}` : `Messages with ${title}`} tabIndex={0} onScroll={onScroll}
              className={cn('overflow-y-auto outline-none focus-visible:ring-2 focus-visible:ring-ring/30', full ? 'min-h-0 flex-1 overscroll-contain px-3 py-2 focus-visible:ring-inset' : 'mt-3 h-[min(28rem,55vh)] rounded-md border border-border bg-background px-3 py-2')} data-testid="community-messages"
            >
              {earlier && <div className="mb-2 text-center"><Button size="xs" variant="ghost" disabled={loadingEarlier} onClick={() => void loadEarlier()} data-testid="community-earlier">{loadingEarlier && <Spinner />} Load earlier messages</Button></div>}
              {messages.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground" data-testid="community-no-messages">{writes ? "No messages yet. Write the first one below." : "Nothing here yet."}</p>}
              {groupByDay(messages).map((g, i) => (
                <div key={`${g.day}-${i}`}>
                  <div className="my-3 flex items-center gap-3 text-[11px] text-muted-foreground"><span className="h-px flex-1 bg-border" />{dayLabel(g.at, now)}<span className="h-px flex-1 bg-border" /></div>
                  {g.items.map((m) => (
                    <Bubble
                      key={m.clientId ? `c${m.clientId}` : `s${m.seq}`} m={m} name={channel && !m.mine ? channel.senderName(m.sender) : c.with.name} named={channel !== undefined}
                      onRetry={open && !channel?.readOnly && m.clientId ? () => void deliver(m.clientId ?? '', m.text ?? '') : undefined}
                      onDelete={m.seq !== null ? () => setToDelete(m.seq) : undefined}
                      onEdit={writes && !away && canEdit(m, now, editMs) ? () => startEdit(m) : undefined}
                      read={readAt !== null && m.seq === readAt}
                      onReport={m.seq !== null && !m.mine ? () => reporting.report({ kind: 'message', conversation: id, seq: m.seq ?? 0, name: channel ? channel.senderName(m.sender) : c.with.name }) : undefined}
                      card={cardOf(m)}
                    />
                  ))}
                </div>
              ))}
            </div>
            {quiet && <p className={cn('mt-2 text-xs text-muted-foreground', side)} data-testid="community-fetch-error">New messages could not be fetched: {quiet}</p>}
            {error && <p className={cn('mt-2 text-sm text-destructive', side)} role="alert" data-testid="community-conversation-error">{error}</p>}
            {!open ? <p className={cn('mt-3 text-sm text-muted-foreground', full && 'mb-3', side)} data-testid="community-closed">{channel?.closedText ?? 'You are no longer connected, so no new messages can be sent.'}</p>
              : channel?.readOnly ? <p className="mt-3 text-sm text-muted-foreground" data-testid="community-read-only">{channel.readOnly}</p> : (
              // a phone: the bottom bar (field and Send, a hairline above), above the keyboard; the assistant button keeps off it
              <form className={cn(full ? 'ab-composer shrink-0 border-t border-border/70 bg-background px-3 py-2' : 'mt-3')} data-fab-avoid={full ? '' : undefined} onSubmit={(e) => { e.preventDefault(); send() }}>
                <label htmlFor="cm-composer" className="sr-only">{editing !== null ? 'Your message, changed' : `Message to ${title}`}</label>
                {editing !== null && (
                  <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground" data-testid="community-editing">
                    <span>Changing your message.</span>
                    <button type="button" className={linkButton} onClick={stopEdit} data-testid="community-edit-cancel">Cancel</button>
                  </div>
                )}
                <div className="flex items-end gap-2">
                  <Textarea
                    id="cm-composer" ref={composer} rows={full ? 1 : 2} value={draft} maxLength={MESSAGE_MAX} placeholder="Write a message" className={cn('max-h-40 resize-none', full && 'min-h-11 rounded-[22px] border-transparent bg-muted px-4 py-2.5 shadow-none focus-visible:border-ring focus-visible:bg-background')}
                    onChange={(e) => { setDraft(e.target.value); touch() }} onKeyDown={onKey} data-testid="community-composer"
                  />
                  {full && editing === null
                    // a phone: a round send button beside the round field
                    ? <Button type="submit" size="icon" disabled={!sendable(draft) || saving} aria-label="Send" title="Send" className="size-11 shrink-0 rounded-full" data-testid="community-send"><Send className="size-[18px]" /></Button>
                    : <Button type="submit" disabled={!sendable(draft) || saving} data-testid="community-send">{editing !== null ? <>{saving && <Spinner />} Save</> : <><Send /> Send</>}</Button>}
                </div>
                {(!full || draft.length > COUNTER_FROM) && (
                  <div className="mt-1 flex gap-3 text-xs text-muted-foreground">
                    {shares && !full && <span>Enter sends. Shift+Enter makes a new line.</span>}
                    {draft.length > COUNTER_FROM && <span className="ml-auto" data-testid="community-counter">{draft.length} of {MESSAGE_MAX} characters</span>}
                  </div>
                )}
                {!full && <div className="mt-2 flex flex-wrap gap-2">{giveAndShare}</div>}
              </form>
            )}
          </>
        )}
      </Panel>
      <ConfirmDialog
        open={toDelete !== null} onOpenChange={(o) => { if (!o) setToDelete(null) }} title="Delete message" confirmLabel="Delete"
        description={<p>Delete this message for {channel ? 'everybody' : 'both of you'}? Its text is removed and cannot be brought back.</p>}
        onConfirm={async () => {
          if (toDelete === null) return
          await deleteMessage(id, toDelete)
          if (!alive.current) return
          setMessages((m) => markDeleted(m, toDelete))
          if (editing === toDelete) stopEdit()
        }}
      />
      {/* what was given or shared arrives as a message with the next read, at most a second later */}
      <GiveTaskDialog open={dialog === 'task' && writes} conversation={id} people={taskPeople} fixed={!channel} onClose={() => setDialog(null)} onGiven={() => { stick.current = true; touch() }} />
      <ShareTemplateDialog open={dialog === 'share' && writes && shares} conversation={id} onClose={() => setDialog(null)} onShared={() => { stick.current = true; touch() }} />
      {reporting.dialog}
    </div>
  )
}

/** one message: its text as plain text (line breaks kept, long words wrapped), and under it the time or where it stands */
function Bubble({ m, name, named, onRetry, onDelete, onEdit, onReport, read, card }: { m: ChatMessage; name: string; named?: boolean; onRetry?: () => void; onDelete?: () => void; /** my plain message while it still may be changed */ onEdit?: () => void; onReport?: () => void; /** the other person has read up to this one of mine */ read?: boolean; /** a task or a shared template: drawn in place of the text */ card?: ReactNode }) {
  const gone = m.deleted || m.unreadable === true
  return (
    <div className={cn('mb-2 flex flex-col', m.mine ? 'items-end' : 'items-start')} data-testid={m.seq !== null ? `community-msg-${m.seq}` : 'community-msg-waiting'}>
      {named && !m.mine && <div className="mb-0.5 max-w-[80%] truncate px-1 text-[11px] font-medium text-muted-foreground" aria-hidden="true" data-testid={`community-sender-${m.seq}`}>{name}</div>}
      {card ? <><span className="sr-only">{m.mine ? 'You: ' : `${name}: `}</span>{card}</> : <div className={cn('max-w-[80%] rounded-2xl px-3 py-2 text-sm', gone ? 'border border-dashed border-border italic text-muted-foreground' : m.mine ? 'bg-primary text-primary-foreground' : 'bg-muted')}>
        <span className="sr-only">{m.mine ? 'You: ' : `${name}: `}</span>
        <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{messageText(m)}</span>
      </div>}
      <div className="mt-0.5 flex items-center gap-2 text-[11px] text-muted-foreground">
        {m.state === 'sending' ? <span>Sending...</span>
          : m.state === 'failed' ? <span className="text-destructive" data-testid="community-not-sent">Not sent.{onRetry && <> <button type="button" className="underline underline-offset-2" onClick={onRetry} data-testid="community-retry">Try again</button></>}</span>
            : <time dateTime={m.at}>{timeText(m.at)}</time>}
        {m.edited && !gone && !m.state && <span title={`Changed at ${timeText(m.edited)}`} data-testid={`community-edited-${m.seq}`}>{EDITED_TEXT}</span>}
        {read && !m.state && <span data-testid={`community-read-${m.seq}`}>{READ_TEXT}</span>}
        {m.mine && !gone && !m.state && onEdit && <button type="button" className={linkButton} onClick={onEdit} data-testid={`community-edit-${m.seq}`}>Edit</button>}
        {m.mine && !gone && !m.state && onDelete && <button type="button" className={linkButton} onClick={onDelete} data-testid={`community-delete-${m.seq}`}>Delete</button>}
        {!m.mine && !gone && !m.state && onReport && <button type="button" className={linkButton} onClick={onReport} data-testid={`message-report-${m.seq}`}>Report</button>}
      </div>
    </div>
  )
}

/** the codes of one side's devices, each in a line of its own */
function CodeList({ title, list, testId }: { title: string; list: DeviceLine[]; testId: string }) {
  return (
    <div data-testid={testId}>
      <div className="text-xs font-medium text-muted-foreground">{title}</div>
      {list.length === 0 ? <p className="mt-1 text-xs text-muted-foreground">No device yet.</p> : (
        <ul className="mt-1 space-y-1">
          {list.map((d) => (
            <li key={d.id} className="flex flex-wrap items-baseline gap-2 text-sm">
              <span className="font-mono tabular-nums">{d.code}</span>
              {d.here && <span className="text-xs text-muted-foreground">this computer</span>}
              {d.isNew && <span className="text-xs font-medium">new</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
