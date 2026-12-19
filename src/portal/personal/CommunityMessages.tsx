/**
 * Community (PA Studio), package C3: the Messages tab. `useChats` keeps what the page shares about conversations: the
 * list (for the tab and its unread number), the conversation that is open, and the ways into one (from a connection,
 * from the list, from a notice). `MessagesTab` shows the list, or the open conversation in its place
 * (CommunityConversation). The list has no timer of its own: it is read when the page and the tab open, when a
 * conversation is left, and when a notice about a new message arrives.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { BellOff, MessagesSquare } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { backgroundMessages, setBackgroundMessages } from '../../phone/app-bridge'
import { cn } from '@/lib/utils'
import { Empty, Panel, errMsg, useToast } from '../kit'
import { ConversationView } from './CommunityConversation'
import { Avatar } from './CommunityPicture'
import { fetchConversations, openConversation, type ListedConversation, type OpenConversation } from './communityApi'
import { isClosed, listTime, previewText, sortConversations, totalUnread } from './communityChat'

export interface Chats {
  /** newest first; null until it was read once */
  list: ListedConversation[] | null
  error: string
  /** unread messages in all conversations */
  unread: number
  reload(): void
  /** the conversation that is open; null: the list is shown */
  current: OpenConversation | null
  /** the handle or conversation being opened; '' when none */
  opening: string
  openWith(who: { handle: string }): void
  openListed(c: ListedConversation): void
  openById(id: string): void
  /** ends the open conversation and reads the list again */
  close(): void
  /** the open conversation was read: its unread number goes without waiting for the list */
  seen(id: string): void
}

/** a conversation from the list, as it is to be shown: asked for again, and readable but closed when no longer connected */
async function fromListed(c: ListedConversation): Promise<OpenConversation> {
  const closed: OpenConversation = { id: c.id, with: c.with, open: false, locked: false, lastSeq: c.lastSeq, readSeq: c.readSeq, muted: c.muted }
  if (c.open === false) return closed
  try {
    return (await openConversation(c.with.handle)).conversation
  } catch (e) {
    if (isClosed(e)) return closed
    throw e
  }
}

/** `newest`: the newest notice about a message; `showTab` brings the Messages tab to the front */
export function useChats(newest: number, showTab: () => void): Chats {
  const { toast, fail } = useToast()
  const [list, setList] = useState<ListedConversation[] | null>(null)
  const [error, setError] = useState('')
  const [current, setCurrent] = useState<OpenConversation | null>(null)
  const [opening, setOpening] = useState('')
  const loadNo = useRef(0)

  const load = useCallback(async (): Promise<ListedConversation[] | null> => {
    const no = ++loadNo.current
    try {
      const l = sortConversations((await fetchConversations()).conversations.filter((c) => c.with))
      if (no === loadNo.current) { setList(l); setError('') }
      return l
    } catch (e) {
      if (no === loadNo.current) setError(errMsg(e))
      return null
    }
  }, [])
  const reload = useCallback(() => { void load() }, [load])
  useEffect(() => { reload() }, [reload, newest])

  const enter = async (key: string, find: () => Promise<OpenConversation | null>) => {
    if (opening) return
    setOpening(key)
    try {
      const c = await find()
      if (c) { setCurrent(c); showTab() }
    } catch (e) {
      fail(e)
    } finally {
      setOpening('')
    }
  }
  const seen = useCallback((id: string) => setList((l) => (l ? l.map((c) => (c.id === id && c.unread ? { ...c, unread: 0 } : c)) : l)), [])

  return {
    list, error, unread: totalUnread(list), reload, current, opening, seen,
    openWith: (who) => void enter(who.handle, async () => (await openConversation(who.handle)).conversation),
    openListed: (c) => void enter(c.with.handle, () => fromListed(c)),
    openById: (id) => void enter(id, async () => {
      const c = list?.find((x) => x.id === id) ?? (await load())?.find((x) => x.id === id)
      if (!c) { toast('This is not in your direct messages. A channel message is in its Circle: open the Circles tab.', 'info'); return null }
      return fromListed(c)
    }),
    close: () => { if (current) { setCurrent(null); reload() } },
  }
}

/**
 * In the phone app only: "New messages when the app is closed" (phone/android Background.java). The app keeps a quiet
 * notification while it is on; Android asks for notifications when it is turned on.
 */
export function BackgroundSwitch() {
  const [state, setState] = useState(backgroundMessages)
  useEffect(() => {
    const again = () => setState(backgroundMessages())
    window.addEventListener('appbuilder-background', again)
    return () => window.removeEventListener('appbuilder-background', again)
  }, [])
  if (state === null || state === 'unavailable') return null
  return (
    <label className="mb-3 flex items-center gap-3 rounded-xl border border-border px-4 py-3 text-sm" data-testid="community-background">
      <span className="min-w-0 flex-1">New messages when the app is closed<span className="block text-xs text-muted-foreground">A quiet notification stays while this is on.</span></span>
      <Switch checked={state === 'on'} onCheckedChange={(v) => setBackgroundMessages(v)} aria-label="New messages when the app is closed" />
    </label>
  )
}

export function MessagesTab({ chats, myId }: { chats: Chats; myId: string }) {
  const { list, error, current, opening, reload } = chats
  useEffect(() => { reload() }, [reload]) // when the tab opens
  if (current) return <ConversationView key={current.id} conversation={current} onClose={chats.close} onRead={chats.seen} myId={myId} />
  if (!list) {
    return error
      ? <div><p className="text-sm text-destructive" role="alert" data-testid="community-conversations-error">{error}</p><Button size="sm" variant="outline" className="mt-3" onClick={reload}>Try again</Button></div>
      : <Spinner />
  }
  const now = Date.now()
  return (
    <div data-testid="community-conversations">
      <h2 className="mb-2 text-sm font-semibold max-sm:sr-only">Messages</h2>
      <BackgroundSwitch />
      {error && <p className="mb-3 text-sm text-destructive" role="alert" data-testid="community-conversations-error">{error}</p>}
      {list.length === 0 ? <div data-testid="community-no-conversations"><Empty icon={MessagesSquare} title="No conversations yet" description="Open one from a connection." /></div> : (
        <Panel className="divide-y divide-border max-sm:-mx-4 max-sm:rounded-none max-sm:border-x-0 max-sm:border-y-0 max-sm:divide-border/60 max-sm:bg-transparent max-sm:shadow-none">
          {list.map((c) => (
            <button
              key={c.id} type="button" disabled={opening !== ''} onClick={() => chats.openListed(c)} data-testid={`community-conversation-${c.with.handle}`}
              className="flex w-full items-center gap-3 px-4 py-3 text-left outline-none first:rounded-t-xl last:rounded-b-xl hover:bg-accent/50 focus-visible:bg-accent/50 active:bg-accent/60 disabled:opacity-70 max-sm:first:rounded-none max-sm:last:rounded-none"
            >
              <Avatar photo={null} name={c.with.name} className={cn('size-11 text-sm', c.unread > 0 && 'ring-2 ring-primary/30 ring-offset-2 ring-offset-background')} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span className={cn('truncate text-sm', c.unread > 0 ? 'font-semibold' : 'font-medium')}>{c.with.name}</span>
                  <span className="truncate text-xs text-muted-foreground">@{c.with.handle}</span>
                  {c.muted && <BellOff className="size-3 shrink-0 text-muted-foreground" aria-label="Muted" data-testid={`community-muted-${c.with.handle}`} />}
                </div>
                <div className={cn('mt-0.5 truncate text-sm', c.unread > 0 ? 'text-foreground' : 'text-muted-foreground')} data-testid={`community-preview-${c.with.handle}`}>{previewText(c.last)}</div>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <time className={cn('text-xs', c.unread > 0 ? 'font-medium text-primary' : 'text-muted-foreground')} dateTime={c.lastAt}>{listTime(c.lastAt, now)}</time>
                {opening === c.with.handle ? <Spinner /> : c.unread > 0 && <Badge className="h-5 min-w-5 justify-center rounded-full px-1.5 tabular-nums" aria-label={`${c.unread} unread ${c.unread === 1 ? 'message' : 'messages'}`} data-testid={`community-unread-${c.with.handle}`}>{c.unread}</Badge>}
              </div>
            </button>
          ))}
        </Panel>
      )}
    </div>
  )
}
