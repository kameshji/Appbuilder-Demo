/**
 * Community (PA Studio), package C4: one Circle. Its header (name, description, private or listed, how many people),
 * and under it three parts: the channels (the list on the left, the open channel on the right), the people, and for
 * admins the settings (both in CommunityCirclePanels). A channel is a conversation of the members, so the open channel
 * is the conversation view of package C3 with the writer's name on every message: it asks once a second while it is
 * open, pauses after two minutes, and ends on "End conversation", another channel, another part or leaving the Circle.
 * The Circle itself is read again every 15 seconds and after each action. The server decides what is allowed; the
 * screen offers only that (circleRules). Everybody but the owner can report the Circle (package C6).
 * A tasks channel shows its task list first (CommunityShare: ChannelTasks) and its messages, which are the same
 * tasks as they were given, under it; nothing but a task is written there. An archived Circle says so, and every
 * channel of it is read only. The channel that is shown knows its Circle (ChannelCircle), so that "Share" can offer
 * the term "use while a member".
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ClipboardCheck, Megaphone } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'
import { ConfirmDialog, Panel, errMsg, useToast } from '../kit'
import { PeoplePanel, SettingsPanel } from './CommunityCirclePanels'
import { ConversationView } from './CommunityConversation'
import { reportLink, useReport } from './CommunityReport'
import { ChannelCircle, ChannelTasks } from './CommunityShare'
import { answerCircle, fetchCircle, type CircleChannel, type CircleFull, type ConnectionLists, type OpenConversation } from './communityApi'
import { isClosed } from './communityChat'
import { circleParts, offered } from './phoneRules'
import { useOnPhone } from './useOnPhone'
import { ARCHIVED_WORD, ROLE_WORD, TASKS_ONLY_NOTE, VISIBILITY_WORD, canManage, channelNote, firstChannel, isTasksChannel, peopleOf, senderName, sortChannels } from './circleRules'

const REFRESH_MS = 15_000
const PARTS = ['channels', 'people', 'settings'] as const
type Part = (typeof PARTS)[number]

/** does an action on the Circle and shows what the server answered; throws what the server refused */
export type CircleApply = (work: () => Promise<{ circle: CircleFull }>, done: string) => Promise<void>

export function CircleView({ id, myId, connections, onClose, onRead }: {
  id: string; myId: string; connections: ConnectionLists['connections'] | null; onClose(): void
  /** a channel was read: so many unread messages fewer in this Circle */
  onRead(by: number): void
}) {
  const { toast } = useToast()
  const [circle, setCircle] = useState<CircleFull | null>(null)
  const [error, setError] = useState('')
  const [part, setPart] = useState<Part>('channels')
  // the channel that is open, with where it stood when it was opened
  const [picked, setPicked] = useState<{ id: string; lastSeq: number; readSeq: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [ask, setAsk] = useState<'leave' | 'delete' | null>(null)
  const reporting = useReport()
  const onPhone = useOnPhone()
  const loadNo = useRef(0)
  const alive = useRef(true)
  const chose = useRef(false) // the first channel opens by itself once; after that the person chooses
  const now = useRef<CircleFull | null>(null)
  now.current = circle
  const leaving = useRef(onClose)
  leaving.current = onClose

  /** what the server said last wins: an answer to an action is never overwritten by an older read */
  const put = useCallback((c: CircleFull) => { loadNo.current++; setCircle(c); setError('') }, [])
  const load = useCallback(() => {
    const no = ++loadNo.current
    void fetchCircle(id).then(
      (r) => {
        if (!alive.current || no !== loadNo.current) return
        if (r.circle.me.state === 'member') { setCircle(r.circle as CircleFull); setError(''); return }
        toast('You are no longer in this Circle.', 'info')
        leaving.current()
      },
      (e) => {
        if (!alive.current || no !== loadNo.current) return
        if (isClosed(e) && now.current) { toast('This Circle is no longer there for you.', 'info'); leaving.current(); return }
        setError(errMsg(e))
      },
    )
  }, [id, toast])
  useEffect(() => {
    alive.current = true
    load()
    const t = window.setInterval(() => { if (!document.hidden) load() }, REFRESH_MS)
    return () => { alive.current = false; window.clearInterval(t) }
  }, [load])

  const pick = (c: CircleChannel) => setPicked({ id: c.id, lastSeq: c.lastSeq, readSeq: c.readSeq })
  useEffect(() => {
    if (!circle || chose.current) return
    chose.current = true
    const first = firstChannel(circle.channels)
    if (first) pick(first)
  }, [circle])

  const apply = useCallback<CircleApply>(async (work, done) => {
    setBusy(true)
    try {
      const r = await work()
      if (!alive.current) return
      put(r.circle)
      toast(done, 'success')
    } finally {
      if (alive.current) setBusy(false)
    }
  }, [put, toast])
  const read = useCallback((channelId: string) => {
    const was = now.current?.channels.find((c) => c.id === channelId)?.unread ?? 0
    if (was > 0) onRead(was)
    setCircle((c) => (c ? { ...c, channels: c.channels.map((ch) => (ch.id === channelId && ch.unread ? { ...ch, unread: 0 } : ch)) } : c))
  }, [onRead])

  const back = <Button size="xs" variant="ghost" className="mb-2" onClick={onClose} data-testid="circle-back"><ArrowLeft /> Back</Button>
  if (!circle) {
    return (
      <div data-testid="community-circle">
        {back}
        {error ? <div><p className="text-sm text-destructive" role="alert" data-testid="circle-error">{error}</p><Button size="sm" variant="outline" className="mt-3" onClick={load}>Try again</Button></div> : <Spinner />}
      </div>
    )
  }

  const me = circle.me
  const manages = canManage(me)
  // on a phone: the channels and the list of people; the Circle itself is changed on the computer
  const parts = circleParts(manages, onPhone)
  const settings = parts.includes('settings')
  const channels = sortChannels(circle.channels)
  const channel = picked ? circle.channels.find((c) => c.id === picked.id) ?? null : null
  const frozen = circle.archived === true
  const closed = frozen || (channel?.archived ?? false)
  const note = channel ? channelNote(channel, frozen) : ''
  const tasksOnly = channel ? isTasksChannel(channel) : false
  const conversation: OpenConversation | null = channel && picked
    ? { id: channel.id, with: { handle: '', name: `# ${channel.name}`, headline: '' }, open: !closed, locked: false, lastSeq: picked.lastSeq, readSeq: picked.readSeq }
    : null
  const others = circle.people.filter((p) => p.id !== myId).map((p) => ({ handle: p.handle, name: p.name }))
  const myHandle = circle.people.find((p) => p.id === myId)?.handle ?? ''
  const waiting = manages && offered('circlePeople', onPhone) ? circle.requested?.length ?? 0 : 0
  return (
    <div data-testid="community-circle">
      {back}
      <Panel className="mb-4 p-4">
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="flex items-center gap-2 text-base font-semibold"><span className="truncate" data-testid="circle-name">{circle.name}</span>{frozen && <Badge variant="outline" data-testid="circle-archived">{ARCHIVED_WORD}</Badge>}</h2>
            <div className="text-xs text-muted-foreground" data-testid="circle-facts">{VISIBILITY_WORD[circle.visibility] ?? circle.visibility}, {peopleOf(circle.members, circle.memberLimit)}. You: {(ROLE_WORD[me.role] ?? me.role).toLowerCase()}.</div>
            {circle.about && <p className="mt-1 whitespace-pre-wrap break-words text-sm" data-testid="circle-about">{circle.about}</p>}
          </div>
          {me.role === 'owner'
            ? offered('deleteCircle', onPhone) && <Button size="xs" variant="ghost" className="text-muted-foreground" disabled={busy} onClick={() => setAsk('delete')} data-testid="circle-delete">Delete Circle</Button>
            : (
              <div className="flex items-center gap-3">
                <button type="button" className={reportLink} onClick={() => reporting.report({ kind: 'circle', ref: circle.id, name: circle.name })} data-testid="circle-report">Report</button>
                <Button size="xs" variant="ghost" className="text-muted-foreground" disabled={busy} onClick={() => setAsk('leave')} data-testid="circle-leave">Leave</Button>
              </div>
            )}
        </div>
      </Panel>
      {frozen && <p className="mb-3 text-sm text-muted-foreground" data-testid="circle-archived-note">{channelNote({ open: false, archived: false, post: 'everyone' }, true)}{me.role === 'owner' ? (settings ? ' You bring it back in Settings.' : ' You bring it back on the computer.') : ''}</p>}
      {error && <p className="mb-3 text-xs text-muted-foreground" data-testid="circle-error">The Circle could not be read again: {error}</p>}

      <Tabs value={parts.includes(part) ? part : 'channels'} onValueChange={(v) => setPart(parts.find((p) => p === v) ?? 'channels')} className="gap-4">
        <TabsList aria-label={circle.name}>
          <TabsTrigger value="channels" data-testid="circle-tab-channels">Channels</TabsTrigger>
          <TabsTrigger value="people" data-testid="circle-tab-people">
            People
            {waiting > 0 && <Badge className="px-1" aria-label={`${waiting} ${waiting === 1 ? 'request' : 'requests'} to join`} data-testid="circle-requests-count">{waiting}</Badge>}
          </TabsTrigger>
          {settings && <TabsTrigger value="settings" data-testid="circle-tab-settings">Settings</TabsTrigger>}
        </TabsList>

        <TabsContent value="channels">
          <div className="grid gap-4 sm:grid-cols-[11rem_minmax(0,1fr)]">
            <div>
              {channels.length === 0 ? <p className="text-sm text-muted-foreground">No channels yet.</p> : (
                <Panel className="divide-y divide-border" data-testid="circle-channels">
                  {channels.map((c) => (
                    <button
                      key={c.id} type="button" onClick={() => pick(c)} aria-current={c.id === picked?.id ? 'true' : undefined} data-testid={`circle-channel-${c.id}`}
                      title={c.archived ? 'Archived: nothing new is written here.' : isTasksChannel(c) ? 'Tasks: this channel takes tasks only.' : c.post === 'admins' ? 'Announcements: only admins write here.' : undefined}
                      className={cn(
                        'flex w-full items-center gap-1.5 px-3 py-2 text-left text-sm outline-none first:rounded-t-xl last:rounded-b-xl hover:bg-accent/50 focus-visible:bg-accent/50',
                        c.id === picked?.id && 'bg-accent font-medium', c.archived && 'text-muted-foreground opacity-60', c.unread > 0 && c.id !== picked?.id && 'font-semibold',
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate"># {c.name}</span>
                      {c.archived && <span className="sr-only">archived</span>}
                      {isTasksChannel(c) && <ClipboardCheck className="size-3.5 shrink-0 text-muted-foreground" aria-label="Tasks" data-testid={`circle-channel-tasks-${c.id}`} />}
                      {c.post === 'admins' && <Megaphone className="size-3.5 shrink-0 text-muted-foreground" aria-label="Announcements" />}
                      {c.unread > 0 && c.id !== picked?.id && <Badge className="px-1.5" aria-label={`${c.unread} unread ${c.unread === 1 ? 'message' : 'messages'}`} data-testid={`circle-channel-unread-${c.id}`}>{c.unread}</Badge>}
                    </button>
                  ))}
                </Panel>
              )}
              <p className="mt-2 text-xs text-muted-foreground" data-testid="circle-sealed">Channels are sealed on your computer. People who join later do not see what was written before.</p>
            </div>
            <div className="min-w-0">
              {conversation && channel ? (
                <ChannelCircle.Provider value={{ id: circle.id, name: circle.name }}>
                  {/* a tasks channel: its task list first; the messages under it are the same tasks as they were given */}
                  {tasksOnly && <ChannelTasks key={`tasks-${channel.id}`} conversation={channel.id} people={others} myHandle={myHandle} canGive={!closed && channel.open} />}
                  <ConversationView
                    key={conversation.id} conversation={conversation} onClose={() => setPicked(null)} onRead={read} myId={myId}
                    channel={{
                      title: `# ${channel.name}`,
                      subtitle: tasksOnly ? 'Tasks' : channel.post === 'admins' ? 'Announcements' : circle.name,
                      senderName: (sender) => senderName(circle.people, sender),
                      people: others,
                      // in a tasks channel nothing is typed: a task is given from the list above
                      readOnly: closed ? undefined : note || (tasksOnly ? TASKS_ONLY_NOTE : undefined),
                      closedText: closed ? note : 'Nothing more can be written here.',
                    }}
                  />
                </ChannelCircle.Provider>
              ) : <p className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground" data-testid="circle-no-channel">{channels.length === 0 ? (settings ? 'Add a channel in Settings.' : manages ? 'Add a channel on the computer.' : 'An admin has to add a channel first.') : 'Choose a channel to read and write.'}</p>}
            </div>
          </div>
        </TabsContent>
        <TabsContent value="people"><PeoplePanel circle={circle} myId={myId} connections={connections} busy={busy} apply={apply} /></TabsContent>
        {settings && <TabsContent value="settings"><SettingsPanel circle={circle} busy={busy} apply={apply} /></TabsContent>}
      </Tabs>

      <ConfirmDialog
        open={ask === 'leave' || (ask === 'delete' && offered('deleteCircle', onPhone))} onOpenChange={(o) => { if (!o) setAsk(null) }}
        title={ask === 'delete' ? `Delete ${circle.name}?` : `Leave ${circle.name}?`} confirmLabel={ask === 'delete' ? 'Delete Circle' : 'Leave'}
        description={ask === 'delete'
          ? <p>Everything written in this Circle is deleted for everybody. This cannot be undone.</p>
          : <p>You are out of every channel at once and read nothing that is written from now on. To come back you have to be invited again{circle.visibility === 'listed' ? ' or ask to join' : ''}.</p>}
        onConfirm={async () => {
          if (!ask) return
          await answerCircle(id, ask)
          toast(ask === 'delete' ? `${circle.name} is deleted.` : `You left ${circle.name}.`, 'success')
          onClose()
        }}
      />
      {reporting.dialog}
    </div>
  )
}
