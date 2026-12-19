/**
 * Community (PA Studio; #u-community): the person's account on the platform (docs/plan/personal-community-spec.md,
 * packages C1 to C7 and revision 3). Every activated copy is a member: this computer's own server makes the account
 * by itself (server/core/community), and the person chooses how they appear when they want to write. Nothing of the
 * workspace goes there. The page has eight sections (a quiet list on the left in a wide window, a row of underlined
 * tabs on a phone or a narrow one): Home with the topics (CommunityForum), the person's own profile (CommunityProfile),
 * People: connections and finding people, with a person's profile (CommunityPeople), Circles (CommunityCircles),
 * messages with connections (CommunityMessages), tasks given
 * to and by the person and the templates people made public (both in CommunityShare, package C5) and the notices
 * that arrived. The rules of the page and the calls are in communityApi.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Bell, CircleDot, CircleUserRound, Ellipsis, Hash, LayoutTemplate, ListChecks, MessageSquare, Power, RefreshCw, Search, Smartphone, UsersRound, type LucideIcon,
} from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Avatar } from './CommunityPicture'
import { useCommunityUnread, usePhoneWidth } from './PhoneNav'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/lib/utils'
import { Empty, PageHeader, Panel, Segmented, errMsg } from '../kit'
import { CirclesTab, useCircles } from './CommunityCircles'
import { HomeTab } from './CommunityForum'
import { MessagesTab, useChats } from './CommunityMessages'
import { ConnectionsTab, FindTab, PersonPanel, usePeople } from './CommunityPeople'
import { ProfileTab } from './CommunityProfile'
import { PublicTab, TasksTab } from './CommunityShare'
import {
  checkNow, circleEvent, dayText, eventOpensConnections, eventText, fetchView, messageEvent, newestCircleEvent,
  newestConnectionEvent, newestMessageEvent, newestTaskEvent, taskEvent, turnCommunityOn,
  type CommunityAccount, type CommunityView,
} from './communityApi'
import { JOIN_ON_COMPUTER, asTab, communityTabs, firstTab, type CommunityTab } from './phoneRules'
import { forumEvent } from './forumRules'
import { postEvent } from './postRules'
import { AWAY_LINE } from './communityTransport'
import { useAwayFromHome, useOnPhone } from './useOnPhone'

const TAB_LABEL: Record<CommunityTab, string> = { home: 'Home', profile: 'Profile', people: 'People', circles: 'Circles', messages: 'Messages', tasks: 'Tasks', public: 'Public templates', notices: 'Notices' }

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

/** how often the page reads its own server's view: with the doorbell live, and without */
export const LIVE_LOOK_MS = 2000
export const LOOK_MS = 15_000

export function CommunityPage() {
  const onPhone = useOnPhone()
  const [view, setView] = useState<CommunityView | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  // the server asks the community by itself; the page shows what it found. While the doorbell is live the server
  // learns of a new message at once, so the page looks every 2 s (its own server only, which answers from memory)
  const live = view?.live === true
  useEffect(() => {
    let alive = true
    const look = () => fetchView().then((v) => { if (alive) setView(v) }, (e) => { if (alive) setError(errMsg(e)) })
    void look()
    const t = window.setInterval(() => { void look() }, live ? LIVE_LOOK_MS : LOOK_MS)
    return () => { alive = false; window.clearInterval(t) }
  }, [live])

  const turnOn = async () => {
    setBusy(true)
    setError('')
    try {
      setView(await turnCommunityOn())
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }

  const header = <PageHeader icon={UsersRound} title="Community" subtitle="Everybody who uses PA Studio, in one place: questions, ideas and what worked. Your apps, tables, files and notes stay on this computer." />
  if (!view) return <Root onPhone={onPhone}>{header}{error ? <p className="text-sm text-destructive" role="alert">{error}</p> : <Spinner />}</Root>
  if (!view.available) {
    return <Root onPhone={onPhone}>{header}<Empty icon={UsersRound} title="Not available in this copy" description="This copy of PA Studio has no address for the community. Update PA Studio to use it." /></Root>
  }

  if (view.off) {
    // the person turned it off here; turning it on is done on the computer
    return (
      <Root onPhone={onPhone} className="max-w-2xl">
        {header}
        <div data-testid="community-off">
          <Empty
            icon={Power} title="The community is off on this computer"
            description={onPhone ? 'Turn it on again on the computer.' : 'Turning it on makes a new account at PA Studio\'s server. Nothing of your workspace goes there.'}
            action={onPhone ? undefined : <Button size="sm" disabled={busy} onClick={() => void turnOn()} data-testid="community-turn-on">{busy && <Spinner />} Turn on the community</Button>}
          />
          {error && <p className="mt-2 text-sm text-destructive" role="alert" data-testid="community-error">{error}</p>}
        </div>
      </Root>
    )
  }

  if (!view.joined || !view.account) {
    // the account is made by the computer's server on its own; a phone waits for it
    if (onPhone) return <Root onPhone className="max-w-2xl">{header}<div data-testid="community-join-on-computer"><Empty icon={Smartphone} title="Not set up yet" description={JOIN_ON_COMPUTER} /></div></Root>
    return (
      <Root onPhone={false} className="max-w-2xl">
        {header}
        <div className="flex items-center gap-3 py-6 text-sm text-muted-foreground" data-testid="community-setting-up">
          <Spinner /> Setting up your place in the community…
        </div>
        {view.lastCheck?.error && <p className="text-sm text-muted-foreground" data-testid="community-check-error">{view.lastCheck.error}</p>}
        {error && <p className="text-sm text-destructive" role="alert" data-testid="community-error">{error}</p>}
      </Root>
    )
  }

  return <Root onPhone={onPhone} className="max-w-5xl"><Joined view={view} account={view.account} onView={setView} /></Root>
}

/** the page of somebody who joined: the nine tabs, and one person's profile in place of a tab while it is open */
function Joined({ view, account, onView }: { view: CommunityView; account: CommunityAccount; onView(v: CommunityView): void }) {
  const onPhone = useOnPhone()
  // away from home the topics wait for the computer (phoneRules)
  const away = useAwayFromHome()
  const tabs = communityTabs(onPhone, away)
  const [tab, setTab] = useState<CommunityTab>(() => firstTab(onPhone))
  const [person, setPerson] = useState<string | null>(null)
  // a post that a notice named: the Home tab opens it
  const [focusPost, setFocusPost] = useState<string | null>(null)
  // Home chosen again: the topics start over from the list
  const [homeKey, setHomeKey] = useState(0)
  // a conversation is opened from a connection, from the list or from a notice: each brings the Messages tab forward
  const chats = useChats(newestMessageEvent(view.events), useCallback(() => { setPerson(null); setTab('messages') }, []))
  const people = usePeople(setPerson, chats.openWith)
  // a tap on a phone notification (phone/android Background.java) opens its conversation: #u-community?open=<id>
  const openById = useRef(chats.openById)
  openById.current = chats.openById
  useEffect(() => {
    const take = () => {
      const m = /[?&]open=(cnv_[0-9a-f]{24})(?:&|$)/.exec(location.hash)
      if (!m) return
      history.replaceState(null, '', '#u-community')
      openById.current(m[1])
    }
    take()
    window.addEventListener('hashchange', take)
    return () => window.removeEventListener('hashchange', take)
  }, [])
  // a Circle is opened from the list or from a notice; a notice brings the Circles tab forward
  const circles = useCircles(newestCircleEvent(view.events), useCallback(() => { setPerson(null); chats.close(); setTab('circles') }, [chats]))
  const { reloadLists } = people
  const requests = people.lists?.incoming.length ?? 0
  // the bottom bar's Community count follows the page while it is open
  const setUnread = useCommunityUnread((st) => st.set)
  useEffect(() => { setUnread(chats.unread) }, [chats.unread, setUnread])
  const phone = usePhoneWidth()
  const newest = newestConnectionEvent(view.events)

  // the lists of people are read when the page opens, when the Connections tab opens and when a notice about a
  // connection arrives (and after every action, in usePeople); never on a timer
  useEffect(() => { reloadLists() }, [reloadLists, newest])
  useEffect(() => { if (tab === 'people') reloadLists() }, [reloadLists, tab])

  // leaving the Messages or the Circles tab, or choosing it again, ends the conversation or the Circle that is open
  const open = (t: CommunityTab, post: string | null = null) => { setPerson(null); chats.close(); circles.close(); setFocusPost(post); if (t === 'home' && !post && tab === 'home') setHomeKey((k) => k + 1); setTab(t) }
  // the row of tabs tells only when ANOTHER tab is chosen, so the tab that is shown listens for its own press
  const sameAgain = (t: CommunityTab) => { if (t === tab) open(t) }
  const shown = (body: ReactNode) => (person ? <PersonPanel key={person} handle={person} people={people} onBack={() => setPerson(null)} /> : body)
  // a wide window: the sections as a quiet list on the left, like the main menu; a phone or a narrow window: one row
  // of underlined tabs that moves sideways
  const wide = useWide() && !onPhone
  // a phone width: the tab row is the strip on top, the section scrolls under it; a conversation takes the whole screen
  const inConversation = tab === 'messages' && !!chats.current
  const count = (t: CommunityTab) => {
    const n = t === 'people' ? requests : t === 'circles' ? circles.count : t === 'messages' ? chats.unread : 0
    if (n <= 0) return null
    const label = t === 'people' ? `${n} ${n === 1 ? 'request' : 'requests'} to you` : t === 'circles' ? `${n} new in your Circles` : `${n} unread ${n === 1 ? 'message' : 'messages'}`
    const id = t === 'people' ? 'community-requests-count' : t === 'circles' ? 'community-circles-count' : 'community-unread-count'
    return <span className="ml-auto min-w-5 rounded-full bg-primary px-1.5 text-center text-[11px] font-medium leading-5 text-primary-foreground tabular-nums" aria-label={label} data-testid={id}>{n}</span>
  }
  const trigger = (t: CommunityTab) => (
    <TabsTrigger
      key={t} value={t} data-testid={`community-tab-${t}`}
      className={wide ? NAV_ITEM : phone ? PILL_ITEM : ROW_ITEM}
      onMouseDown={(e) => { if (e.button === 0 && !e.ctrlKey) sameAgain(t) }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') sameAgain(t) }}
    >
      {(wide || phone) && (() => { const Icon = TAB_ICON[t]; return <Icon aria-hidden /> })()}
      <span className="truncate">{phone ? PHONE_LABEL[t] ?? TAB_LABEL[t] : TAB_LABEL[t]}</span>
      {count(t)}
    </TabsTrigger>
  )
  // a phone width: four sections as pill tabs; the others are in the bar's menu, and open with a back arrow
  const pills: CommunityTab[] = PHONE_PILLS.filter((t) => tabs.includes(t))
  const others = tabs.filter((t) => !pills.includes(t))
  const inOther = phone && others.includes(tab)
  const menu = (
    <>
      <Button variant="ghost" size="icon" className="size-10" aria-label="Find people" title="Find people" onClick={() => open('people')} data-testid="community-bar-search"><Search className="size-5" /></Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="relative size-10" aria-label="More" title="More" data-testid="community-bar-menu">
            <Ellipsis className="size-5" />
            {(view.events.length > 0 && tab !== 'notices') && <span aria-hidden className="absolute right-2 top-2 size-1.5 rounded-full bg-primary" />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          {others.filter((t) => t !== 'profile').map((t) => { const Icon = TAB_ICON[t]; return <DropdownMenuItem key={t} onSelect={() => open(t)} data-testid={`community-menu-${t}`}><Icon /> {TAB_LABEL[t]}</DropdownMenuItem> })}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => open('profile')} data-testid="community-menu-profile"><CircleUserRound /> Your profile</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <button type="button" onClick={() => open('profile')} aria-label="Your profile" title={account.name} className="mr-1 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/50" data-testid="community-bar-avatar">
        <Avatar photo={view.profile?.photo} name={account.name} className="size-8" />
      </button>
    </>
  )
  return (
    <>
      <PageHeader
        icon={UsersRound} title={inOther ? TAB_LABEL[tab] : 'Community'}
        subtitle="Everybody who uses PA Studio, in one place: questions, ideas and what worked. Your apps, tables, files and notes stay on this computer."
        onBack={inOther ? () => open(pills[0] ?? firstTab(onPhone)) : undefined} backLabel="Back to Community"
        barActions={inOther ? null : menu}
      />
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
          phone ? (
            <div data-screen-strip="" className={cn('shrink-0 bg-background px-3 pb-2 pt-2.5', (inConversation || inOther) && 'hidden')}>
              <TabsList aria-label="Community" className="grid h-auto w-full grid-cols-4 gap-0.5 rounded-full bg-muted p-1" data-testid="community-pills">
                {pills.map(trigger)}
              </TabsList>
            </div>
          ) : (
            <TabsList aria-label="Community" data-screen-strip="" className={cn('flex h-auto w-full max-w-full flex-nowrap justify-start gap-1 overflow-x-auto overscroll-x-contain rounded-none border-b border-border bg-transparent p-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden max-sm:shrink-0 max-sm:bg-background max-sm:px-2', inConversation && 'max-sm:hidden')}>
              {tabs.map(trigger)}
            </TabsList>
          )
        )}
        <div
          data-screen-body="" data-pad={inConversation ? undefined : ''}
          className={cn('min-w-0 max-w-2xl max-sm:min-h-0 max-sm:max-w-none max-sm:flex-1 max-sm:overscroll-contain', inConversation ? 'max-sm:flex max-sm:flex-col max-sm:overflow-hidden [&>[data-state=active]]:max-sm:min-h-0 [&>[data-state=active]]:max-sm:flex-1' : 'max-sm:overflow-y-auto max-sm:px-4 max-sm:py-4')}
        >
          {tabs.includes('home') && <TabsContent value="home">{shown(<HomeTab key={homeKey} view={view} onView={onView} focus={focusPost} onOpenPerson={setPerson} />)}</TabsContent>}
          <TabsContent value="profile"><ProfileTab account={account} profile={view.profile} named={view.named !== false} onView={onView} /></TabsContent>
          <TabsContent value="people">{shown(<PeopleTab people={people} requests={requests} />)}</TabsContent>
          <TabsContent value="circles"><CirclesTab circles={circles} myId={account.id} connections={people.lists?.connections ?? null} /></TabsContent>
          <TabsContent value="messages"><MessagesTab chats={chats} myId={account.id} /></TabsContent>
          <TabsContent value="tasks"><TasksTab chats={chats} newest={newestTaskEvent(view.events)} /></TabsContent>
          {tabs.includes('public') && <TabsContent value="public"><PublicTab myHandle={account.handle} /></TabsContent>}
          <TabsContent value="notices"><NoticesTab view={view} handle={account.handle} onView={onView} onOpenConnections={() => open('people')} onOpenTasks={() => open('tasks')} onOpenPost={tabs.includes('home') ? (id) => open('home', id) : undefined} onOpenConversation={chats.openById} onOpenCircle={circles.openFromNotice} /></TabsContent>
        </div>
      </Tabs>
      {people.dialogs}
    </>
  )
}

/** the sections of a wide window, in groups; the order of a phone is its own (phoneRules) */
const TAB_GROUPS: { label?: string; tabs: CommunityTab[] }[] = [
  { tabs: ['home', 'notices'] },
  { label: 'People', tabs: ['messages', 'people', 'circles'] },
  { label: 'Shared', tabs: ['tasks', 'public'] },
  { label: 'You', tabs: ['profile'] },
]
const TAB_ICON: Record<CommunityTab, LucideIcon> = {
  home: Hash, notices: Bell, messages: MessageSquare, people: UsersRound, circles: CircleDot, tasks: ListChecks, public: LayoutTemplate, profile: CircleUserRound,
}
/** an entry of the list on the left: the same quiet rows as the main menu, the chosen one on a light indigo ground */
const NAV_ITEM = 'h-8 w-full flex-none justify-start gap-2.5 rounded-md px-2.5 text-sm font-normal text-muted-foreground shadow-none hover:bg-muted hover:text-foreground data-[state=active]:bg-accent data-[state=active]:font-medium data-[state=active]:text-foreground data-[state=active]:shadow-none data-[state=active]:[&>svg]:text-primary [&_svg]:size-4 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring/50'
/** a phone width: the four sections shown as pills (the rest are in the bar's menu) and their shorter names */
const PHONE_PILLS = ['messages', 'circles', 'home', 'people'] as const
const PHONE_LABEL: Partial<Record<CommunityTab, string>> = { messages: 'Chats', home: 'Topics' }
/** a pill of the phone's row: icon over the name, the chosen one lifted on the page's own ground */
const PILL_ITEM = 'relative h-12 min-w-0 flex-col gap-0.5 rounded-full px-1 text-[11.5px] font-normal text-muted-foreground shadow-none transition-[background-color,color,box-shadow] duration-300 ease-fluid motion-reduce:transition-none data-[state=active]:bg-background data-[state=active]:font-medium data-[state=active]:text-foreground data-[state=active]:shadow-sm data-[state=active]:[&>svg]:text-primary [&>svg]:size-[18px] [&>[data-testid]]:absolute [&>[data-testid]]:right-[calc(50%-22px)] [&>[data-testid]]:top-0.5 [&>[data-testid]]:ml-0 [&>[data-testid]]:min-w-4 [&>[data-testid]]:px-1 [&>[data-testid]]:text-[10px] [&>[data-testid]]:leading-4'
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
        ? <Empty icon={Bell} title="Nothing yet" description="Notices about your account, comments on your posts, your connections, your Circles, tasks and new messages show up here." />
        : (
          <Panel className="divide-y divide-border" data-testid="community-events">
            {view.events.map((e) => {
              const conversation = messageEvent(e)
              const circle = circleEvent(e)
              const post = postEvent(e) ?? forumEvent(e)?.post ?? null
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

/** People: the connections (and requests to me) first, finding people beside them */
function PeopleTab({ people, requests }: { people: ReturnType<typeof usePeople>; requests: number }) {
  const [part, setPart] = useState<'connections' | 'find'>('connections')
  return (
    <div>
      <div className="mb-4">
        <Segmented label="People" size="sm" value={part} onChange={setPart} options={[{ value: 'connections', label: requests > 0 ? `Connections (${requests} new)` : 'Connections' }, { value: 'find', label: 'Find people' }]} />
      </div>
      {part === 'connections' ? <ConnectionsTab people={people} /> : <FindTab people={people} />}
    </div>
  )
}
