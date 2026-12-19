import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  Boxes, ChevronRight, Cloud, Cable, Database, FileSpreadsheet, Hammer, Home, HardDrive, LayoutGrid, Menu, Moon, Search, Shapes, ShieldCheck, Sun, Table2, X,
} from 'lucide-react'
import { platform, usePlatform } from '@/platform'
import { go, type Route } from '@/router'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { ChatButton } from '@/chat/ChatDock'
import { openChat } from '@/chat/open'
import { ProfileAvatar, SettingsEntry } from './Profile'
import { EnvironmentPicker, EnvironmentStripe } from './EnvironmentPicker'
import { RestoreNotice } from './RestoreNotice'
import { ReadOnlyBanner } from './ReadOnlyBanner'
import { LicenceBanner } from './LicenceBanner'
import { UpdateBanner } from './personal/updates'
import { PaStudioIcon } from './personal/PaStudioIcon'
import { useCaps } from './security'
import { useTheme } from './theme'
import { modulesFor, moduleRoute, type ModuleEntry, type ShellMode } from './modules'
import { SoonBadge } from './ComingSoon'
import { AppTabPanes, TabStrip } from './UserMode'
import { useWorkspace } from './workspace'
import { LiveIndicator, NotificationBell } from './Notifications'
import { QuickNoteButton } from '@/notes/QuickNote'
import { EDITION_LABEL, navIsActive, personalNav, type Edition } from './personal/nav'
import { useBusiness } from './personal/business'
import { WelcomeSetup } from './personal/WelcomeSetup'
import { QuickAssistant } from './quick/QuickAssistant'
import { PhoneLinkBar } from './personal/PhoneLink'
import { ClipboardSync } from './personal/ClipboardSync'
import { PinButton, clickedEmpty, usePeek, usePinned } from './fold'
import { AppLauncher } from './personal/AppLauncher'
import { inLauncher, recordAppUse } from './personal/launcher'
import { useSocialUnread } from './personal/socials'
import { LiquidMark } from './liquid'
import { AiSplit, announceAiChange, focusOfRoute, useHash, type AiFocus } from './personal/AiSplit'
import { PhoneNav, usePhoneWidth } from './personal/PhoneNav'
import { Narration } from './personal/Narration'
import { onWidgetOpen } from '@/phone/widgetOpen'
import { runQuickAction } from './quick/actions'
import { useToast } from './kit'
import { useBackClose } from '@/phone/back'
// the person's chat look (accent, background colours) applies from the start, on every page
import './personal/chat/look'

/* ------------------------------------------------------------------ search context */

const SearchCtx = createContext<{ q: string; setQ(q: string): void }>({ q: '', setQ: () => undefined })
export const useSearch = () => useContext(SearchCtx).q
export function SearchProvider({ children }: { children: ReactNode }) {
  const [q, setQ] = useState('')
  return <SearchCtx.Provider value={{ q, setQ }}>{children}</SearchCtx.Provider>
}
export const matches = (q: string, ...fields: (string | undefined)[]) => {
  const n = q.trim().toLowerCase()
  return !n || fields.some((f) => f?.toLowerCase().includes(n))
}

/* ------------------------------------------------------------------ shell */

/** the portal's routes (the shared router's) */
export type PortalRoute = Route
export const DATAFILES_HASH = '#datafiles'
export function goPortal(page: 'home' | 'apps' | 'tables' | 'roles' | 'solutions' | 'connections' | 'datafiles') {
  go({ page })
}

type NavItem = { page: 'home' | 'apps' | 'tables' | 'roles' | 'solutions' | 'connections' | 'datafiles'; label: string; icon: typeof Home; need?: 'maker' | 'admin' }
const NAV: NavItem[] = [
  { page: 'home', label: 'Home', icon: Home },
  { page: 'apps', label: 'Apps', icon: LayoutGrid },
  { page: 'tables', label: 'Tables', icon: Table2, need: 'maker' },
  { page: 'datafiles', label: 'Data files', icon: FileSpreadsheet, need: 'maker' },
  { page: 'roles', label: 'Security roles', icon: ShieldCheck, need: 'admin' },
  { page: 'solutions', label: 'Solutions', icon: Boxes, need: 'maker' },
  { page: 'connections', label: 'Connections', icon: Cable, need: 'maker' },
]

function activeNav(route: PortalRoute): string {
  if (route.page === 'table') return 'tables'
  if (route.page === 'solution') return 'solutions'
  if (route.page === 'flow') return 'flows'
  if (route.page === 'printtemplate') return 'printtemplates'
  if (route.page === 'soon') return `soon-${route.id}`
  // built-in User mode pages light up their menu entry (#u-approvals -> Approvals); app tabs keep "My apps"
  if (route.page === 'u') return 'id' in route ? ({ approvals: 'approvals', tasks: 'tasks', mentions: 'mentions', reports: 'myreports', dashboards: 'dashboards', notes: 'notes', accounts: 'accounts', whiteboards: 'whiteboards', clipboard: 'clipboard', calendar: 'calendar', mail: 'mail', business: 'business', socials: 'socials', browser: 'browser', assistant: 'assistant', phonesync: 'phonesync', help: 'help', community: 'community' } as Record<string, string>)[route.id] ?? 'u' : 'u'
  if (route.page === 'admin') return 'admin'
  return route.page
}

/** may the signed-in user open this page? (UX only; the server enforces) */
export function pageAllowed(page: PortalRoute['page'], caps: { isAdmin: boolean; isMaker: boolean }): boolean {
  if (page === 'roles' || page === 'admin') return caps.isAdmin
  if (['tables', 'table', 'datafiles', 'solutions', 'solution', 'connections', 'datamodel', 'flows', 'flow', 'printtemplates', 'printtemplate', 'templates', 'marketplace'].includes(page)) return caps.isMaker
  return true
}

/** pages that belong to Dev mode (the maker portal) */
export const DEV_PAGES: ReadonlySet<PortalRoute['page']> = new Set(['home', 'apps', 'tables', 'table', 'datafiles', 'roles', 'solutions', 'solution', 'connections', 'studio', 'admin', 'datamodel', 'reports', 'flows', 'flow', 'printtemplates', 'printtemplate', 'templates', 'marketplace'])

const allowedEntry = (m: ModuleEntry, caps: { isAdmin: boolean; isMaker: boolean }) => !m.need || (m.need === 'admin' ? caps.isAdmin : caps.isMaker)

/**
 * rail: the main menu is folded to its icons (from 900 px; the drawer below that always shows the names). Folded or
 * open, every entry keeps its place: the icon sits where it was and only the name fades in beside it, so the pointer
 * stays on the entry it rested on while the menu opens.
 * liquid: the selected entry's mark is the menu's one LiquidMark (liquid.tsx), not its own background.
 */
const RAIL_HIDE = 'min-[900px]:opacity-0'
/** PA Studio's island: the middle of its cradle, from the island's top left (px); the striker rests there (useStriker) */
const DOCK = { x: 36, y: 0 }
function NavButton({ active, onClick, icon: Icon, label, testId, soon, dense, rail, color, className, liquid, count }: { active: boolean; onClick(): void; icon: typeof Home; label: string; testId: string; soon?: boolean; dense?: boolean; rail?: boolean; color?: string; className?: string; liquid?: boolean; count?: number }) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      title={rail ? label : undefined}
      className={cn(
        'relative flex shrink-0 items-center gap-2.5 overflow-hidden whitespace-nowrap rounded-md px-2 text-left text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/40',
        dense ? 'h-8' : 'h-9',
        active ? cn('font-medium', liquid ? 'text-foreground' : 'bg-accent text-accent-foreground') : 'text-muted-foreground hover:bg-muted hover:text-foreground',
        className,
      )}
    >
      {/* the primary marks where you are; the other icons stay quiet (one accent, no colour per page) */}
      <Icon className={cn('size-4 shrink-0', active && !color && 'text-primary')} style={color ? { color } : undefined} />
      <span className={cn('min-w-0 flex-1 truncate transition-opacity duration-300 ease-fluid', rail && RAIL_HIDE)}>{label}</span>
      {soon && <span className={cn('flex shrink-0 transition-opacity duration-300 ease-fluid', rail && RAIL_HIDE)}><SoonBadge /></span>}
      {/* unread chats (Socials): a number beside the name, a dot on the icon in the rail */}
      {!!count && (rail
        ? <span aria-hidden className="absolute left-5 top-1.5 size-2 rounded-full bg-primary" />
        : <span className="shrink-0 rounded-full bg-primary px-1.5 text-[11px] font-medium leading-5 text-primary-foreground tabular-nums" data-testid={`${testId}-count`}>{count > 99 ? '99+' : count}</span>)}
      {!!count && <span className="sr-only">, {count} unread</span>}
    </button>
  )
}

function ModuleNav({ mode, active, caps, rail }: { mode: ShellMode; active: string; caps: { isAdmin: boolean; isMaker: boolean }; rail?: boolean }) {
  const entries = modulesFor(mode).filter((m) => allowedEntry(m, caps))
  // live modules sit with the other pages; planned ones under "Coming soon"
  const live = entries.filter((m) => m.status === 'live')
  const soon = entries.filter((m) => m.status !== 'live')
  return (
    <>
      {live.map((m) => (
        <NavButton key={m.key} rail={rail} testId={`nav-${m.key}`} active={active === m.key} icon={m.icon} label={m.label} onClick={() => (m.action === 'chat' ? openChat() : go(moduleRoute(m)))} />
      ))}
      {mode === 'dev' && soon.length > 0 && <div className={cn('mb-1 mt-5 px-2.5 text-xs font-medium text-muted-foreground', rail && 'min-[900px]:mx-2 min-[900px]:mb-2 min-[900px]:h-px min-[900px]:overflow-hidden min-[900px]:bg-border min-[900px]:p-0 min-[900px]:text-transparent')}>Coming soon</div>}
      {soon.map((m) => (
        <NavButton
          key={m.key}
          dense={mode === 'dev'}
          rail={rail}
          testId={`nav-soon-${m.key}`}
          active={active === `soon-${m.key}`}
          icon={m.icon}
          label={m.label}
          soon={m.status === 'soon'}
          onClick={() => (m.action === 'chat' ? openChat() : go(moduleRoute(m)))}
        />
      ))}
    </>
  )
}

/**
 * Appbuilder Personal: one list for one person (personal/nav.ts) instead of the Dev mode and User mode menus. At the
 * Ask level (the business profile, personal/business.ts) the builder and the less used pages are one line each that
 * opens; the person's choice to open one is kept on this device, and a group holding the page in view is open.
 */
function PersonalNav({ edition, active, rail }: { edition: Edition; active: string; rail?: boolean }) {
  // a paired phone lists what it can use; the server refuses the rest
  const device = usePlatform((s) => s.session?.device === true)
  const level = useBusiness()?.level ?? 'build'
  const [opened, setOpened] = useState<Record<string, boolean>>(() => readOpened())
  const toggle = (key: string, open: boolean) => setOpened((o) => { const n = { ...o, [key]: open }; saveOpened(n); return n })
  const groups = personalNav(edition, device, level)
  const unread = useSocialUnread().total
  const current = groups.flatMap((g) => g.items).find((n) => navIsActive(n, active))
  return (
    <>
      {/* the selected entry's mark: it stretches to the next page's entry and settles there */}
      <LiquidMark selector='[data-testid^="nav-"][aria-current="page"]' selected={current?.key ?? active} color={current ? 'color-mix(in oklch, var(--primary) 11%, transparent)' : undefined} testId="nav-liquid" />
      {groups.map((g, i) => {
        const holdsActive = g.items.some((n) => navIsActive(n, active))
        const open = !g.folded || (opened[g.key] ?? false) || holdsActive
        return (
          // the everyday pages are in the header's app launcher from 768 px; the menu keeps Today and the rest
          <div key={g.key} className={cn('flex flex-col gap-0.5', g.items.every((n) => inLauncher(n.key)) && 'md:hidden')} data-testid={`personal-nav-${g.key}`}>
            {/* a group's heading is the same height folded or open (a line in the rail, its name when open) */}
            {g.folded ? (
              <button
                type="button"
                data-testid={`nav-fold-${g.key}`}
                aria-expanded={open}
                onClick={() => toggle(g.key, !open)}
                title={rail ? g.label : undefined}
                className={cn('mb-1 flex h-5 items-center gap-2.5 overflow-hidden whitespace-nowrap rounded-md px-2 text-left text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40', i > 0 && 'mt-3')}
              >
                <ChevronRight className={cn('size-4 shrink-0 transition-transform duration-300 ease-fluid motion-reduce:transition-none', open && 'rotate-90')} aria-hidden />
                <span className={cn('min-w-0 flex-1 truncate transition-opacity duration-300 ease-fluid', rail && RAIL_HIDE)}>{g.label}</span>
              </button>
            ) : (
              <div className={cn('relative mb-1 flex h-5 items-center overflow-hidden whitespace-nowrap px-2 text-xs font-medium text-muted-foreground', i > 0 && 'mt-3')}>
                <span className={cn('truncate transition-opacity duration-300 ease-fluid', rail && RAIL_HIDE)}>{g.label}</span>
                {i > 0 && <span aria-hidden className={cn('pointer-events-none absolute inset-x-1 top-1/2 hidden h-px bg-border opacity-0 transition-opacity duration-300 ease-fluid min-[900px]:block', rail && 'min-[900px]:opacity-100')} />}
              </div>
            )}
            {/* a folded group slides open and shut (its rows grow from nothing); shut, its entries are out of reach */}
            <div className={cn('grid transition-[grid-template-rows,opacity] duration-300 ease-fluid motion-reduce:transition-none', open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0')} inert={!open} data-testid={`personal-nav-${g.key}-items`}>
              <div className="flex min-h-0 flex-col gap-0.5 overflow-hidden">
                {g.items.map((n) => (
                  <NavButton key={n.key} liquid rail={rail} testId={`nav-${n.key}`} active={navIsActive(n, active)} icon={n.icon} label={n.label} soon={n.soon} count={n.key === 'socials' ? unread : undefined} onClick={() => go(n.route)} className={inLauncher(n.key) ? 'md:hidden' : undefined} />
                ))}
              </div>
            </div>
          </div>
        )
      })}
    </>
  )
}
/** PA Studio: the soft glow is for the two pages where you talk to PA Studio (Today, Chat); every work page sits on a
 *  calm, plain canvas (index.css [data-pa-sky]) */
const SKY_PAGES: ReadonlySet<string> = new Set(['home', 'assistant'])
/** how long a new page takes to fade and rise into place */
const PAGE_IN_MS = 320
const OPENED_KEY = 'pa-nav-opened'
function readOpened(): Record<string, boolean> {
  try {
    const v = JSON.parse(localStorage.getItem(OPENED_KEY) ?? '{}')
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {}
  } catch {
    return {}
  }
}
function saveOpened(v: Record<string, boolean>): void {
  try { localStorage.setItem(OPENED_KEY, JSON.stringify(v)) } catch { /* private window: the choice lasts this page */ }
}

/** Dev mode / User mode switch for makers and admins */
function ModeSwitch({ mode, onChange }: { mode: ShellMode; onChange(m: ShellMode): void }) {
  const opt = (m: ShellMode, label: string, Icon: typeof Home, title: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={mode === m}
      data-testid={`mode-${m}`}
      title={title}
      onClick={() => onChange(m)}
      className={cn(
        'inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-[5px] px-2.5 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/40',
        mode === m ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
      )}
    >
      <Icon className="size-3.5" /> {label}
    </button>
  )
  return (
    <div role="radiogroup" aria-label="Mode" data-testid="mode-switch" className="inline-flex shrink-0 rounded-md bg-muted p-0.5">
      {opt('dev', 'Dev mode', Hammer, 'Build: apps, tables, security and the Studio')}
      {opt('user', 'User mode', LayoutGrid, 'Use: open your apps as tabs')}
    </div>
  )
}

export interface ShellProps {
  route: PortalRoute
  mode: ShellMode
  /** makers and admins may switch modes */
  canSwitch: boolean
  onModeChange(m: ShellMode): void
  /** User mode: the app tab shown (null: the launcher tab) */
  activeTab: string | null
  /** the Studio is open in front: the shell stays mounted (app tabs keep their state) but is hidden */
  hidden?: boolean
  children: ReactNode
}

/** a change the assistant made beside a page: lists are read again (the table designer shows them), and the page is told */
function aiChanged(focus: AiFocus): void {
  void platform.tables.refreshDefs?.().catch(() => {})
  announceAiChange(focus)
}

export function Shell({ route, mode, canSwitch, onModeChange, activeTab, hidden, children }: ShellProps) {
  const { q, setQ } = useContext(SearchCtx)
  const { theme, toggle } = useTheme()
  const storage = usePlatform((s) => s.storage)
  // Appbuilder Personal (the server says so in GET /status): the one-person shell
  const product = usePlatform((s) => s.product)
  const personal = product?.kind === 'personal'
  const phoneSession = usePlatform((s) => s.session?.device === true)
  const caps = useCaps()
  const active = activeNav(route)
  // a new page comes in with a short fade and rise (the two template pills are one page: they keep still)
  const pageRef = useRef<HTMLDivElement>(null)
  const pageKey = route.page === 'printtemplates' ? 'templates' : `${route.page}${'id' in route ? `-${route.id}` : ''}`
  const shownPage = useRef(pageKey)
  useLayoutEffect(() => {
    if (shownPage.current === pageKey) return
    shownPage.current = pageKey
    const el = pageRef.current
    if (!el || typeof el.animate !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    el.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: PAGE_IN_MS, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' })
  }, [pageKey])
  const user = mode === 'user'
  const phone = usePhoneWidth()
  const onToday = route.page === 'home'
  // the phone app's home-screen widgets and pinned app icons open a page, an app or a quick action (widgetOpen.ts)
  const { fail: failQuick } = useToast()
  useEffect(() => {
    if (!personal) return
    return onWidgetOpen((t) => {
      if (t.kind === 'quick') void runQuickAction(t.id, failQuick)
      else location.hash = t.hash
    })
  }, [personal, failQuick])
  const appTab = user && activeTab !== null
  const hash = useHash()
  const focus = personal && !hidden ? focusOfRoute(route as { page: string; id?: string }, hash) : null
  const openTabs = useWorkspace((s) => s.tabs.length)
  const searchable = !appTab && !hidden && ['apps', 'tables', 'roles', 'solutions', 'connections', 'home', 'datafiles', 'u', 'admin'].includes(route.page)

  useEffect(() => { setQ('') }, [route.page, setQ])
  // phone width (below md): the header keeps the essentials (P1-C: approvers answer from their phones). Below 900 px
  // (phones, a tablet held upright, a narrow window) the menu is a drawer behind a button, so no page is wider than the
  // screen; from 900 px up it sits beside the page
  const [navOpen, setNavOpen] = useState(false)
  useEffect(() => { setNavOpen(false) }, [route])
  // the drawer closes with a tap outside it (the scrim), Escape, or the phone's Back gesture
  const closeNav = useCallback(() => setNavOpen(false), [])
  useBackClose(navOpen, closeNav)
  useEffect(() => {
    if (!navOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setNavOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navOpen])
  // from 900 px the menu is a rail of icons; resting the pointer on it opens it over the page, and its pin keeps it
  // open beside the page (kept on this device: fold.tsx)
  const [pinned, setPinned] = usePinned('main-nav')
  const navPeek = usePeek()
  const closePeek = navPeek.close
  useEffect(() => { closePeek() }, [route, closePeek])
  const rail = !pinned && !navPeek.peek
  useEffect(() => { if (personal) recordAppUse(active) }, [personal, active])

  // the page itself (scrolling, with its padding)
  const pageArea = (
    <div ref={pageRef} data-testid="page-area" className={cn('absolute inset-0 overflow-auto', personal && !focus && 'min-[900px]:top-12', appTab && 'hidden')}>
      {/* full-bleed pages (the data model designer's canvas, PA Studio's notes with their side panes, its assistant with the message box at the bottom) fill the area themselves */}
      {/* PA Studio below 640 px: no padding and no max width; a page made of a Screen (kit.tsx) fills it, other
          pages get 16 px sides from phone.css */}
      {route.page === 'datamodel' || (personal && route.page === 'u' && 'id' in route && (route.id === 'notes' || route.id === 'assistant' || route.id === 'calendar'))
        ? <div className="h-full w-full">{children}</div>
        : personal
          ? <div data-page-wrap="" className="mx-auto w-full max-w-[1500px] max-sm:h-full sm:px-4 sm:py-4 md:px-8 md:py-7">{children}</div>
          : <div className="mx-auto w-full max-w-[1500px] px-4 py-4 md:px-8 md:py-7">{children}</div>}
    </div>
  )
  return (
    <div data-testid="portal-root" data-pa-sky={personal && SKY_PAGES.has(active) ? '' : undefined} data-mode={mode} data-product={personal ? 'personal' : undefined} data-edition={personal ? product.edition : undefined} hidden={hidden} className={cn('relative flex h-full flex-col overflow-hidden bg-background text-foreground', personal && 'pa-canvas isolate', hidden && 'hidden')}>
      {/* PA Studio: colour orbs drifting slowly behind the menu, the open apps' strip and every page, blurred (index.css .pa-sky) */}
      {personal && <div aria-hidden className="pa-sky"><i /><i /><i /><i /><i /></div>}
      {/* the header and the menu share one quiet surface, a shade off the page; hairlines part them (index.css) */}
      {personal && <PhoneLinkBar onPhone={phoneSession} />}
      {personal && <ClipboardSync />}
      {/* PA Studio at phone width (below 640 px): this is the one bar of the page. The page's title, back arrow and
          actions come into #page-bar (PageHeader, kit.tsx); the logo, the edition and the avatar give them the room.
          data-fab-top: the assistant button stays below it */}
      {/* PA Studio from 900 px: no bar; its icons stand in the open at the top right of the page */}
      <header data-fab-top="" className={cn('flex h-12 shrink-0 items-center gap-2 border-b border-border bg-background px-2 md:gap-3 md:px-4', personal && 'min-[900px]:absolute min-[900px]:right-3 min-[900px]:top-1.5 min-[900px]:z-40 min-[900px]:h-10 min-[900px]:border-0 min-[900px]:bg-transparent min-[900px]:px-0')}>
        {!appTab && (
          <Button variant="ghost" size="icon-sm" className={cn('min-[900px]:hidden', personal && 'max-sm:hidden')} aria-label="Menu" aria-expanded={navOpen} onClick={() => setNavOpen((v) => !v)} data-testid="nav-toggle">
            <Menu />
          </Button>
        )}
        {/* PA Studio on a phone: no menu button and no logo; the narration tile speaks for the app instead (Narration.tsx).
            On Today it fills the bar; on a page with its own title only its emoji shows. */}
        {personal && phone && <Narration compact={!onToday} />}
        <button type="button" onClick={() => go(user && !personal ? { page: 'u' } : { page: 'home' })} title="Appbuilder home" data-bar-brand="" className={cn('flex shrink-0 items-center gap-2 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/40', personal && 'max-sm:hidden min-[900px]:hidden')} aria-label="Appbuilder home">
          {personal ? <PaStudioIcon className="size-7 shrink-0 rounded-lg" /> : <span className="grid size-7 place-items-center rounded-lg bg-primary text-primary-foreground shadow-xs"><Shapes className="size-4" /></span>}
          <span className="hidden text-[15px] font-semibold tracking-tight sm:inline" data-bar-brand-text={personal ? '' : undefined}>{personal ? 'PA Studio' : 'Appbuilder'}</span>
        </button>
        {personal && (
          <button type="button" data-testid="edition-badge" onClick={() => go({ page: 'settings', id: 'edition' })} title="Edition and cloud features" className="hidden h-6 shrink-0 items-center rounded-md border border-border px-2 text-xs font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 sm:inline-flex min-[900px]:!hidden">
            {EDITION_LABEL[product.edition]}
          </button>
        )}
        {canSwitch && !personal && <div className="hidden min-[900px]:block"><ModeSwitch mode={mode} onChange={onModeChange} /></div>}
        {personal && <div id="page-bar" className={cn('flex h-full min-w-0 items-center sm:hidden', onToday && phone ? 'hidden' : 'flex-1')} data-testid="page-bar" />}
        <div className={cn('relative mx-auto hidden w-full max-w-lg md:block', personal && 'min-[900px]:!hidden')}>
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            disabled={!searchable}
            placeholder={user ? 'Search your apps...' : personal ? 'Search apps, tables...' : 'Search apps, tables, roles...'}
            aria-label="Search the current list"
            data-testid="global-search"
            className="h-8 w-full rounded-md border border-transparent bg-muted pl-8 pr-8 text-sm outline-none transition-colors placeholder:text-muted-foreground focus:border-ring focus:bg-background focus:ring-2 focus:ring-ring/20 disabled:opacity-60 [&::-webkit-search-cancel-button]:hidden"
          />
          {q && (
            <button type="button" aria-label="Clear search" onClick={() => setQ('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground">
              <X className="size-3.5" />
            </button>
          )}
        </div>
        <div className="flex items-center gap-2">
          {!user && !personal && (
            <Tooltip>
              <TooltipTrigger asChild>
                <span data-testid="storage-badge" tabIndex={0} className="flex h-7 max-w-[220px] items-center gap-1.5 rounded-md border border-border px-2 text-xs text-muted-foreground">
                  {storage.kind === 'postgres' ? <Database className="size-3.5 shrink-0" /> : storage.kind === 'local-folder' ? <HardDrive className="size-3.5 shrink-0" /> : <Cloud className="size-3.5 shrink-0" />}
                  <span className="truncate">{storage.kind === 'browser' ? 'Browser storage' : storage.location}</span>
                </span>
              </TooltipTrigger>
              <TooltipContent>
                {storage.kind === 'postgres' ? `Default store: ${storage.location}` : storage.kind === 'local-folder' ? `Workspace folder: ${storage.location}` : 'Demo mode: your workspace is kept in this browser. Run the local server for PostgreSQL, sign-in and server-enforced security.'}
              </TooltipContent>
            </Tooltip>
          )}
          {personal && <AppLauncher />}
          <Button variant="ghost" size="icon-sm" className="hidden md:inline-flex" onClick={toggle} data-testid="portal-theme-toggle" aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} title={theme === 'dark' ? 'Light theme' : 'Dark theme'}>
            {theme === 'dark' ? <Sun /> : <Moon />}
          </Button>
          <LiveIndicator />
          {/* Power Platform order: notifications, chat, environment, account (last) */}
          <QuickNoteButton />
          <NotificationBell />
          {!personal && <div className="hidden items-center gap-2 md:flex"><ChatButton /><EnvironmentPicker /></div>}
          <ProfileAvatar />
        </div>
      </header>
      <EnvironmentStripe />
      <RestoreNotice />
      <ReadOnlyBanner />
      <LicenceBanner />
      {personal && <UpdateBanner />}
      {/* PA Studio: the open apps stay in sight on every page (a minimised app is one click away) */}
      {(user || (personal && openTabs > 0)) && <TabStrip activeId={user ? activeTab : null} away={!user} />}
      <div className="flex min-h-0 flex-1">
        {/* below 900 px the open drawer dims the page; a tap on it closes the drawer */}
        {!appTab && navOpen && <button type="button" aria-label="Close the menu" tabIndex={-1} onClick={closeNav} data-testid="nav-scrim" className="pa-scrim-in fixed inset-x-0 bottom-0 top-12 z-[65] cursor-default bg-foreground/25 min-[900px]:hidden" />}
        {!appTab && (
          <nav
            aria-label="Main" data-testid={personal ? 'personal-nav' : user ? 'user-nav' : 'dev-nav'} data-rail={rail ? 'true' : 'false'} data-pinned={pinned ? 'true' : 'false'}
            {...navPeek.handlers}
            onFocus={(e) => { if (!pinned && (e.target as HTMLElement).matches(':focus-visible')) navPeek.open() }}
            onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) navPeek.close() }}
            onKeyDown={(e) => { if (e.key === 'Escape') navPeek.close() }}
            // a click on the rail's empty space opens it (from 900 px; below that the menu is a drawer that shows the names)
            onClick={(e) => { if (rail && clickedEmpty(e) && window.matchMedia('(min-width: 900px)').matches) navPeek.open() }}
            className={cn('relative z-20 w-56 shrink-0 flex-col border-r border-border bg-background transition-[width] duration-300 ease-fluid motion-reduce:transition-none min-[900px]:flex min-[900px]:border-r-0', !pinned && 'min-[900px]:w-14', personal && (pinned ? 'pa-island-wrap min-[900px]:w-[248px] min-[900px]:bg-transparent' : 'pa-island-wrap min-[900px]:w-[88px] min-[900px]:bg-transparent'), rail && 'min-[900px]:cursor-pointer', navOpen ? 'pa-drawer-in fixed top-12 bottom-0 left-0 z-[70] flex shadow-lg min-[900px]:static min-[900px]:animate-none min-[900px]:shadow-none' : 'hidden')}
          >
            {/* from 900 px the menu's own box: a rail in the nav's room, or opened over the page while the pointer rests on it */}
            {/* PA Studio: an island with a round cradle cut into its top, like the open end of a spanner, where the assistant's
                striker rests (data-fab-dock: useStriker); it keeps 15% of the height clear above and below it (index.css) */}
            <div
              data-fab-dock={personal ? '' : undefined} data-dock-x={personal ? DOCK.x : undefined} data-dock-y={personal ? DOCK.y : undefined}
              className={cn('flex h-full min-h-0 w-full flex-col bg-background min-[900px]:absolute min-[900px]:inset-y-0 min-[900px]:left-0 min-[900px]:border-r min-[900px]:border-border min-[900px]:transition-[width,box-shadow] min-[900px]:duration-300 min-[900px]:ease-fluid motion-reduce:transition-none', rail ? 'min-[900px]:w-14' : 'min-[900px]:w-56', !pinned && navPeek.peek && 'min-[900px]:shadow-xl',
                personal && cn('pa-island min-[900px]:h-auto min-[900px]:left-2 min-[900px]:border-r-0 min-[900px]:bg-card min-[900px]:shadow-none', rail ? 'min-[900px]:w-[72px]' : 'min-[900px]:w-[232px] pa-island-open'))}>
            {/* the entries scroll; the line about where the data is and Settings stay in sight under them */}
            <div className={cn('relative flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overflow-x-hidden p-3 pt-4', personal && 'min-[900px]:px-[19px] min-[900px]:pt-[40px]')}>
            {canSwitch && !personal && <div className="mb-2 min-[900px]:hidden"><ModeSwitch mode={mode} onChange={onModeChange} /></div>}
            {personal ? (
              <PersonalNav edition={product.edition} active={active} rail={rail} />
            ) : user ? (
              <>
                <NavButton testId="nav-my-apps" rail={rail} active={active === 'u'} icon={LayoutGrid} label="My apps" onClick={() => go({ page: 'u' })} />
                <ModuleNav mode="user" active={active} caps={caps} rail={rail} />
              </>
            ) : (
              <>
                {NAV.filter((n) => !n.need || (n.need === 'admin' ? caps.isAdmin : caps.isMaker)).map((n) => (
                  <NavButton key={n.page} rail={rail} testId={`nav-${n.page}`} active={active === n.page} icon={n.icon} label={n.label} onClick={() => goPortal(n.page)} />
                ))}
                <ModuleNav mode="dev" active={active} caps={caps} rail={rail} />
              </>
            )}
            </div>
            <div className={cn('flex min-w-0 shrink-0 flex-col gap-3 overflow-hidden p-3 pt-3', personal && 'min-[900px]:px-[19px]')}>
              {personal && (
                <div className={cn('flex items-start gap-2 px-2.5 text-xs leading-snug text-muted-foreground', rail && 'min-[900px]:hidden')} data-testid="personal-data-note">
                  <HardDrive className="mt-px size-3.5 shrink-0" aria-hidden />
                  <span>Your data is stored on this device.</span>
                </div>
              )}
              {!user && !personal && (
                <div className={cn('px-2.5 text-xs leading-snug text-muted-foreground', rail && 'min-[900px]:hidden')}>
                  {caps.server ? 'Your data lives in the default database of this environment. Data files and device-only connections stay on this machine.' : 'Everything lives in your workspace in this browser. Export a package to share it.'}
                </div>
              )}
              <div className="flex flex-col gap-1 border-t border-border pt-2">
                <SettingsEntry compact={rail} />
              </div>
            </div>
            {!rail && <PinButton pinned={pinned} onToggle={() => { if (pinned) navPeek.open(); setPinned(!pinned) }} label="the menu" className={cn('hidden min-[900px]:grid', personal && 'right-2 top-2')} testId="nav-pin" />}
            </div>
          </nav>
        )}
        {/* the page: one step quieter than the menu; cards sit on it with hairline borders */}
        {/* isolate: the page's own layers (side panes that open over it) stay under the menu when it opens over the page */}
        <main className={cn('relative isolate min-w-0 flex-1 overflow-hidden', personal ? 'bg-transparent' : 'bg-canvas')}>
          {/* PA Studio: a page where something is built has the assistant's chat on its left (Build with AI, AiSplit.tsx) */}
          {focus && !appTab
            ? <div className="absolute inset-0 min-[900px]:top-12"><AiSplit focus={focus} onChange={() => aiChanged(focus)}>{pageArea}</AiSplit></div>
            : pageArea}
          <AppTabPanes activeId={user ? activeTab : null} />
        </main>
      </div>
      {/* PA Studio below 640 px: the bottom bar with the Striker (PhoneNav.tsx) */}
      {personal && !hidden && <PhoneNav active={active} routePage={route.page} routeId={'id' in route ? String(route.id) : undefined} />}
      <QuickAssistant />
      {personal && <WelcomeSetup />}
    </div>
  )
}
