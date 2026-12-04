/**
 * Community (PA Studio; #u-community): the person's account on the platform (docs/plan/personal-community-spec.md,
 * packages C1 to C6). Joining makes the account (handle, name, headline) at PA Studio's server through this
 * computer's own server (server/core/community); nothing of the workspace goes there. While joined, the page has
 * nine sections (a quiet list on the left in a wide window, a row of underlined tabs on a phone or a narrow one): the feed of posts (CommunityFeed, package C6), the person's own profile (CommunityProfile), finding people and connections with a person's profile
 * (both in CommunityPeople), Circles (CommunityCircles), messages with connections (CommunityMessages), tasks given
 * to and by the person and the templates people made public (both in CommunityShare, package C5) and the notices
 * that arrived. The rules of the page and the calls are in communityApi.
 */
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import {
  AtSign, Bell, CircleDot, CircleUserRound, LayoutTemplate, ListChecks, MessageSquare, Newspaper, RefreshCw, Search, Smartphone, UserCheck, UsersRound, type LucideIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'
import { usePlatform } from '@/platform'
import { Empty, Field, PageHeader, Panel, errMsg } from '../kit'
import { CirclesTab, useCircles } from './CommunityCircles'
import { FeedTab } from './CommunityFeed'
import { MessagesTab, useChats } from './CommunityMessages'
import { ConnectionsTab, FindTab, PersonPanel, usePeople } from './CommunityPeople'
import { ProfileTab } from './CommunityProfile'
import { PublicTab, TasksTab } from './CommunityShare'
import {
  checkNow, circleEvent, dayText, eventOpensConnections, eventText, fetchView, handleFromName, joinCommunity, joinProblem, messageEvent, newestCircleEvent,
  newestConnectionEvent, newestMessageEvent, newestTaskEvent, taskEvent, tidyHandle,
  type CommunityAccount, type CommunityView,
} from './communityApi'
import { JOIN_ON_COMPUTER, asTab, communityTabs, firstTab, type CommunityTab } from './phoneRules'
import { postEvent } from './postRules'
import { AWAY_LINE } from './communityTransport'
import { useAwayFromHome, useOnPhone } from './useOnPhone'

const TAB_LABEL: Record<CommunityTab, string> = { feed: 'Feed', profile: 'Profile', people: 'Find people', connections: 'Connections', circles: 'Circles', messages: 'Messages', tasks: 'Tasks', public: 'Public templates', notices: 'Notices' }

/** on a phone the page keeps to the width it is given, and its buttons and tabs are tall enough for a finger */
const PHONE_ROOT = 'min-w-0 max-w-full [overflow-wrap:anywhere] [&_[data-slot=button]]:min-h-10 [&_[data-slot=tabs-trigger]]:min-h-10'

/** the root of the page; the session of a paired phone is marked around it */
function Root({ onPhone, className, children }: { onPhone: boolean; className?: string; children: ReactNode }) {
  const away = useAwayFromHome()
  // below 640 px a joined page is a full-height column (Joined); the rest keeps the 16 px sides of the Shell
  const page = <div data-testid="community-page" className={cn(className, 'max-sm:flex max-sm:h-full max-sm:min-h-0 max-sm:flex-col')}>{children}</div>
  if (!onPhone) return page
  return (
    <div data-testid="community-on-phone" className={cn(PHONE_ROOT, 'max-sm:flex max-sm:h-full max-sm:min-h-0 max-sm:flex-col [&>[data-testid=community-page]]:max-sm:min-h-0 [&>[data-testid=community-page]]:max-sm:flex-1')}>
      {away && <p className="mb-2 border-b border-border pb-1.5 text-xs text-muted-foreground max-sm:mb-0 max-sm:px-4 max-sm:pt-1.5" role="status" data-testid="community-away">{AWAY_LINE}</p>}
      {page}
    </div>
  )
}

export function CommunityPage() {
  const onPhone = useOnPhone()
  const myName = usePlatform((s) => s.session?.user.name ?? '')
  const [view, setView] = useState<CommunityView | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [handle, setHandle] = useState('')
  const [name, setName] = useState(myName)
  const [headline, setHeadline] = useState('')

  useEffect(() => {
    let alive = true
    const look = () => fetchView().then((v) => { if (alive) setView(v) }, (e) => { if (alive) setError(errMsg(e)) })
    void look()
    // the server asks the community by itself; the page shows what it found
    const t = window.setInterval(() => { void look() }, 15_000)
    return () => { alive = false; window.clearInterval(t) }
  }, [])
  useEffect(() => { if (!handle && myName) setHandle(handleFromName(myName)) }, [myName]) // eslint-disable-line react-hooks/exhaustive-deps

  const join = async (e: FormEvent) => {
    e.preventDefault()
    const p = joinProblem(handle, name)
    if (p) { setError(p); return }
    setBusy(true)
    setError('')
    try {
      setView(await joinCommunity(handle, name.trim(), headline.trim()))
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }

  const header = <PageHeader icon={UsersRound} title="Community" subtitle="Your account among other professionals who use PA Studio. Your apps, tables, files and notes stay on this computer." />
  if (!view) return <Root onPhone={onPhone}>{header}{error ? <p className="text-sm text-destructive" role="alert">{error}</p> : <Spinner />}</Root>
  if (!view.available) {
    return <Root onPhone={onPhone}>{header}<Empty icon={UsersRound} title="Not available in this copy" description="This copy of PA Studio has no address for the community. Update PA Studio to use it." /></Root>
  }

  if (!view.joined || !view.account) {
    // joining makes the account: that is done on the computer
    if (onPhone) return <Root onPhone className="max-w-2xl">{header}<div data-testid="community-join-on-computer"><Empty icon={Smartphone} title="Not joined yet" description={JOIN_ON_COMPUTER} /></div></Root>
    return (
      <Root onPhone={false} className="max-w-2xl">
        {header}
        <Panel className="p-5">
          <form onSubmit={(e) => void join(e)} className="grid gap-4" data-testid="community-join" autoComplete="off">
            <div className="text-sm text-muted-foreground">
              <p>Joining makes an account at PA Studio&apos;s server with the three things below. Other people can find it.</p>
              <p className="mt-1">Nothing else leaves this computer: no table, file, note or password. You can leave at any time; that deletes the account.</p>
            </div>
            <Field label="Your name" htmlFor="cm-name"><Input id="cm-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} data-testid="community-name" /></Field>
            <Field label="Handle" htmlFor="cm-handle" hint="How people find you: small letters, digits and _. It cannot be changed later.">
              <div className="relative">
                <AtSign className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input id="cm-handle" value={handle} spellCheck={false} className="pl-8" onChange={(e) => setHandle(tidyHandle(e.target.value))} data-testid="community-handle" />
              </div>
            </Field>
            <Field label="Headline (optional)" htmlFor="cm-headline" hint="One line about what you do."><Input id="cm-headline" value={headline} maxLength={160} onChange={(e) => setHeadline(e.target.value)} data-testid="community-headline" /></Field>
            {error && <p className="text-sm text-destructive" role="alert" data-testid="community-error">{error}</p>}
            <Button type="submit" className="justify-self-start" disabled={busy} data-testid="community-join-submit">{busy && <Spinner />} Join the community</Button>
          </form>
        </Panel>
      </Root>
    )
  }

  return <Root onPhone={onPhone} className="max-w-5xl">{header}<Joined view={view} account={view.account} onView={setView} /></Root>
}

/** the page of somebody who joined: the nine tabs, and one person's profile in place of a tab while it is open */
function Joined({ view, account, onView }: { view: CommunityView; account: CommunityAccount; onView(v: CommunityView): void }) {
  const onPhone = useOnPhone()
  // away from home the tabs are the same: the phone app brings the feed too
  const away = useAwayFromHome()
  const tabs = communityTabs(onPhone, away)
  const [tab, setTab] = useState<CommunityTab>(() => firstTab(onPhone))
  const [person, setPerson] = useState<string | null>(null)
  // a post of mine that a notice named: the Feed tab shows it on top with its comments open
  const [focusPost, setFocusPost] = useState<string | null>(null)
  // a conversation is opened from a connection, from the list or from a notice: each brings the Messages tab forward
  const chats = useChats(newestMessageEvent(view.events), useCallback(() => { setPerson(null); setTab('messages') }, []))
  const people = usePeople(setPerson, chats.openWith)
  // a Circle is opened from the list or from a notice; a notice brings the Circles tab forward
  const circles = useCircles(newestCircleEvent(view.events), useCallback(() => { setPerson(null); chats.close(); setTab('circles') }, [chats]))
  const { reloadLists } = people
  const requests = people.lists?.incoming.length ?? 0
  const newest = newestConnectionEvent(view.events)

  // the lists of people are read when the page opens, when the Connections tab opens and when a notice about a
  // connection arrives (and after every action, in usePeople); never on a timer
  useEffect(() => { reloadLists() }, [reloadLists, newest])
  useEffect(() => { if (tab === 'connections') reloadLists() }, [reloadLists, tab])

  // leaving the Messages or the Circles tab, or choosing it again, ends the conversation or the Circle that is open
  const open = (t: CommunityTab, post: string | null = null) => { setPerson(null); chats.close(); circles.close(); setFocusPost(post); setTab(t) }
  // the row of tabs tells only when ANOTHER tab is chosen, so the tab that is shown listens for its own press
  const sameAgain = (t: CommunityTab) => { if (t === tab) open(t) }
  const shown = (body: ReactNode) => (person ? <PersonPanel key={person} handle={person} people={people} onBack={() => setPerson(null)} /> : body)
  // a wide window: the sections as a quiet list on the left, like the main menu; a phone or a narrow window: one row
  // of underlined tabs that moves sideways
  const wide = useWide() && !onPhone
  // a phone width: the tab row is the strip on top, the section scrolls under it; a conversation takes the whole screen
  const inConversation = tab === 'messages' && !!chats.current
  const count = (t: CommunityTab) => {
    const n = t === 'connections' ? requests : t === 'circles' ? circles.count : t === 'messages' ? chats.unread : 0
    if (n <= 0) return null
    const label = t === 'connections' ? `${n} ${n === 1 ? 'request' : 'requests'} to you` : t === 'circles' ? `${n} new in your Circles` : `${n} unread ${n === 1 ? 'message' : 'messages'}`
    const id = t === 'connections' ? 'community-requests-count' : t === 'circles' ? 'community-circles-count' : 'community-unread-count'
    return <span className="ml-auto min-w-5 rounded-full bg-primary px-1.5 text-center text-[11px] font-medium leading-5 text-primary-foreground tabular-nums" aria-label={label} data-testid={id}>{n}</span>
  }
  const trigger = (t: CommunityTab) => (
    <TabsTrigger
      key={t} value={t} data-testid={`community-tab-${t}`}
      className={wide ? NAV_ITEM : ROW_ITEM}
      onMouseDown={(e) => { if (e.button === 0 && !e.ctrlKey) sameAgain(t) }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') sameAgain(t) }}
    >
      {wide && (() => { const Icon = TAB_ICON[t]; return <Icon aria-hidden /> })()}
      <span className="truncate">{TAB_LABEL[t]}</span>
      {count(t)}
    </TabsTrigger>
  )
  return (
    <>
      <Tabs
        value={tab} onValueChange={(v) => open(asTab(v, onPhone, 'profile', away))}
        orientation={wide ? 'vertical' : 'horizontal'}
        className={wide ? 'grid grid-cols-[11.5rem_minmax(0,1fr)] items-start gap-10' : 'gap-5 max-sm:min-h-0 max-sm:flex-1 max-sm:gap-0'}
        data-screen=""
      >
        {wide ? (
          <TabsList aria-label="Community" className="sticky top-0 grid h-auto w-full gap-px bg-transparent p-0 text-muted-foreground" data-testid="community-sections">
            {TAB_GROUPS.map((g, gi) => {
              const items = g.tabs.filter((t) => tabs.includes(t))
              if (!items.length) return null
              return (
                <div key={gi} className={cn('grid gap-px', gi > 0 && 'mt-4')}>
                  {g.label && <div aria-hidden className="px-2.5 pb-1 text-xs font-medium text-muted-foreground/80">{g.label}</div>}
                  {items.map(trigger)}
                </div>
              )
            })}
          </TabsList>
        ) : (
          <TabsList aria-label="Community" data-screen-strip="" className={cn('flex h-auto w-full max-w-full flex-nowrap justify-start gap-1 overflow-x-auto overscroll-x-contain rounded-none border-b border-border bg-transparent p-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden max-sm:shrink-0 max-sm:bg-background max-sm:px-2', inConversation && 'max-sm:hidden')}>
            {tabs.map(trigger)}
          </TabsList>
        )}
        <div
          data-screen-body="" data-pad={inConversation ? undefined : ''}
          className={cn('min-w-0 max-w-2xl max-sm:min-h-0 max-sm:max-w-none max-sm:flex-1 max-sm:overscroll-contain', inConversation ? 'max-sm:flex max-sm:flex-col max-sm:overflow-hidden [&>[data-state=active]]:max-sm:min-h-0 [&>[data-state=active]]:max-sm:flex-1' : 'max-sm:overflow-y-auto max-sm:px-4 max-sm:py-4')}
        >
          {tabs.includes('feed') && <TabsContent value="feed">{shown(<FeedTab focus={focusPost} onOpenPerson={setPerson} />)}</TabsContent>}
          <TabsContent value="profile"><ProfileTab account={account} profile={view.profile} onView={onView} /></TabsContent>
          <TabsContent value="people">{shown(<FindTab people={people} />)}</TabsContent>
          <TabsContent value="connections">{shown(<ConnectionsTab people={people} />)}</TabsContent>
          <TabsContent value="circles"><CirclesTab circles={circles} myId={account.id} connections={people.lists?.connections ?? null} /></TabsContent>
          <TabsContent value="messages"><MessagesTab chats={chats} myId={account.id} /></TabsContent>
          <TabsContent value="tasks"><TasksTab chats={chats} newest={newestTaskEvent(view.events)} /></TabsContent>
          {tabs.includes('public') && <TabsContent value="public"><PublicTab myHandle={account.handle} /></TabsContent>}
          <TabsContent value="notices"><NoticesTab view={view} handle={account.handle} onView={onView} onOpenConnections={() => open('connections')} onOpenTasks={() => open('tasks')} onOpenPost={(id) => open('feed', id)} onOpenConversation={chats.openById} onOpenCircle={circles.openFromNotice} /></TabsContent>
        </div>
      </Tabs>
      {people.dialogs}
    </>
  )
}

/** the sections of a wide window, in groups; the order of a phone is its own (phoneRules) */
const TAB_GROUPS: { label?: string; tabs: CommunityTab[] }[] = [
  { tabs: ['feed', 'notices'] },
  { label: 'People', tabs: ['messages', 'connections', 'people', 'circles'] },
  { label: 'Shared', tabs: ['tasks', 'public'] },
  { label: 'You', tabs: ['profile'] },
]
const TAB_ICON: Record<CommunityTab, LucideIcon> = {
  feed: Newspaper, notices: Bell, messages: MessageSquare, connections: UserCheck, people: Search, circles: CircleDot, tasks: ListChecks, public: LayoutTemplate, profile: CircleUserRound,
}
/** an entry of the list on the left: the same quiet rows as the main menu, the chosen one on a light indigo ground */
const NAV_ITEM = 'h-8 w-full flex-none justify-start gap-2.5 rounded-md px-2.5 text-sm font-normal text-muted-foreground shadow-none hover:bg-muted hover:text-foreground data-[state=active]:bg-accent data-[state=active]:font-medium data-[state=active]:text-foreground data-[state=active]:shadow-none data-[state=active]:[&>svg]:text-primary [&_svg]:size-4 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring/50'
/** a tab of the row: text with a line under the chosen one */
const ROW_ITEM = '-mb-px h-9 flex-none rounded-none border-b-2 border-transparent px-2.5 text-sm font-normal text-muted-foreground shadow-none hover:text-foreground data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:font-medium data-[state=active]:text-foreground data-[state=active]:shadow-none'

/** whether the window is wide enough for the list of sections beside the content */
function useWide(): boolean {
  const query = '(min-width: 1100px)'
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia?.(query).matches === true)
  useEffect(() => {
    const m = window.matchMedia?.(query)
    if (!m) return
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return wide
}

function NoticesTab({ view, handle, onView, onOpenConnections, onOpenTasks, onOpenPost, onOpenConversation, onOpenCircle }: { view: CommunityView; handle: string; onView(v: CommunityView): void; onOpenConnections(): void; onOpenTasks(): void; onOpenPost?: (id: string) => void; onOpenConversation(id: string): void; onOpenCircle(id: string): void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const check = async () => {
    setBusy(true)
    setError('')
    try {
      onView(await checkNow())
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div>
      <div className="mb-2 flex items-center gap-2">
        <h2 className="flex-1 text-sm font-semibold">Notices</h2>
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => void check()} data-testid="community-check"><RefreshCw /> Check now</Button>
      </div>
      {view.lastCheck?.error && <p className="mb-2 text-xs text-muted-foreground" data-testid="community-check-error">{view.lastCheck.error}</p>}
      {error && <p className="mb-2 text-sm text-destructive" role="alert" data-testid="community-error">{error}</p>}
      {view.events.length === 0
        ? <Empty icon={Bell} title="Nothing yet" description="Notices about your account, your connections, your Circles, tasks, your posts and new messages show up here." />
        : (
          <Panel className="divide-y divide-border" data-testid="community-events">
            {view.events.map((e) => {
              const conversation = messageEvent(e)
              const circle = circleEvent(e)
              const post = postEvent(e)
              const openIt = post ? (onOpenPost ? () => onOpenPost(post) : null) : conversation ? () => onOpenConversation(conversation) : circle ? () => onOpenCircle(circle) : taskEvent(e) ? onOpenTasks : eventOpensConnections(e) ? onOpenConnections : null
              return (
                <div key={e.seq} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-4 py-3 text-sm" data-testid={`community-event-${e.seq}`}>
                  <Bell className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">{eventText(e, handle)}</div>
                  {openIt && <Button size="xs" variant="ghost" className="-my-0.5 text-primary hover:text-primary" onClick={openIt} data-testid={`community-event-open-${e.seq}`}>Open</Button>}
                  <time className="shrink-0 text-xs text-muted-foreground" dateTime={e.at}>{dayText(e.at)}</time>
                </div>
              )
            })}
          </Panel>
        )}
    </div>
  )
}
