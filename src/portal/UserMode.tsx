import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { AppWindow, ChevronDown, Clock, ExternalLink, LayoutGrid, Minimize2, MonitorPlay, PanelTop, Play, Smartphone, Tablet, X } from 'lucide-react'
import { usePlatform, type AppMeta } from '@/platform'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { RunApp } from '@/runtime/RunApp'
import { deviceOf } from '@/runtime/sizes'
import { go } from '@/router'
import { setAppManifest } from '@/phone/pwa'
import { OpenOnPhone } from '@/phone/QrCode'
import { AddToHome } from '@/phone/AddToHome'
import { Empty, PageHeader, Screen, fmtRelative, useToast } from './kit'
import { matches, useSearch } from './Shell'
import { canRun, closeAppTab, openAppTab, openAppWindow, useWorkspace } from './workspace'
import { PinnedTiles } from './dashboards/PinnedTiles'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { ShareToChatButton } from '@/chat/share'
import { useOnePerson } from '@/portal/personal/onePerson'
import { AppChatButton, AppChatPane, useAppChat } from '@/portal/personal/AppChat'
import { PhoneAppTile } from '@/portal/personal/PhoneAppTile'

/* ------------------------------------------------------------------ helpers */

export function DeviceIcon({ app, className }: { app: Pick<AppMeta, 'width' | 'height'>; className?: string }) {
  const d = deviceOf(app.width, app.height)
  const Icon = d === 'Phone' ? Smartphone : d === 'Tablet' ? Tablet : AppWindow
  return <Icon className={className} aria-hidden />
}

/** the apps the signed-in user may run (role app access), reactive to sign-in and role changes */
export function useRunnableApps(): AppMeta[] {
  const apps = usePlatform((s) => s.apps)
  const session = usePlatform((s) => s.session)
  const roles = usePlatform((s) => s.roles)
  const current = usePlatform((s) => s.currentUserId)
  return useMemo(() => apps.filter((a) => canRun(a.id)), [apps, session, roles, current]) // eslint-disable-line react-hooks/exhaustive-deps
}

/** open in a new window, falling back to a tab (with a hint) when the browser blocks pop-ups */
export function useOpenInWindow() {
  const { toast } = useToast()
  return (id: string) => {
    if (!openAppWindow(id)) {
      openAppTab(id)
      toast('The browser blocked the new window, so the app opened as a tab. Allow pop-ups for this site to use new windows.', 'info')
    }
  }
}

/** Dev mode "Run": open as a tab (User mode) or in a new window */
export function RunChoice({ app, size = 'xs', variant = 'ghost' }: { app: AppMeta; size?: 'xs' | 'sm'; variant?: 'ghost' | 'outline' }) {
  const inWindow = useOpenInWindow()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size={size} variant={variant} data-testid={`run-choice-${app.id}`} onClick={(e) => e.stopPropagation()}>
          <MonitorPlay /> Run <ChevronDown className="opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuItem data-testid={`run-tab-${app.id}`} onSelect={() => openAppTab(app.id)}><PanelTop /> Open in a tab</DropdownMenuItem>
        <DropdownMenuItem data-testid={`run-window-${app.id}`} onSelect={() => inWindow(app.id)}><ExternalLink /> Open in new window</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/* ------------------------------------------------------------------ launcher */

function AppTile({ app }: { app: AppMeta }) {
  const inWindow = useOpenInWindow()
  const onePerson = useOnePerson()
  const device = deviceOf(app.width, app.height)
  const portrait = app.height > app.width
  return (
    <div data-testid={`launcher-app-${app.id}`} className="group relative flex flex-col overflow-hidden rounded-xl border border-border bg-card transition-colors hover:border-foreground/20">
      <button
        type="button"
        onClick={() => openAppTab(app.id)}
        aria-label={`Open ${app.name}`}
        data-testid={`launcher-open-${app.id}`}
        className="relative grid h-28 place-items-center bg-muted outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50"
      >
        <div
          className={cn('flex items-start gap-1 rounded-md border border-border bg-background p-1.5', portrait ? 'h-20 flex-col' : 'h-16')}
          style={{ aspectRatio: String(Math.max(1, app.width) / Math.max(1, app.height)) }}
          aria-hidden
        >
          {portrait ? (
            <>
              <div className="h-1.5 w-full rounded-sm bg-primary/40" />
              <div className="h-1.5 w-2/3 rounded-sm bg-muted-foreground/25" />
              <div className="h-1.5 w-3/4 rounded-sm bg-muted-foreground/25" />
              <div className="h-1.5 w-1/2 rounded-sm bg-muted-foreground/25" />
            </>
          ) : (
            <>
              <div className="h-full w-1/4 rounded-sm bg-primary/25" />
              <div className="flex h-full flex-1 flex-col gap-1">
                <div className="h-1.5 w-2/3 rounded-sm bg-muted-foreground/30" />
                <div className="h-full rounded-sm bg-muted" />
              </div>
            </>
          )}
        </div>
        <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-md bg-background/80 px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground backdrop-blur">
          <DeviceIcon app={app} className="size-3" /> {device}
        </span>
      </button>
      <div className="flex items-center gap-1 p-3">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold">{app.name}</div>
          <div className="mt-0.5 truncate text-xs text-muted-foreground">{app.description || `Updated ${fmtRelative(app.modifiedOn)}`}</div>
        </div>
        {!onePerson && <ShareToChatButton target={{ kind: 'app', app: app.id }} title={app.name} size="icon-sm" />}
        <Button size="xs" onClick={() => openAppTab(app.id)}><Play className="fill-current" /> Open</Button>
        <span className="hidden md:inline-flex">
          <Button size="icon-sm" variant="ghost" title="Open in new window" aria-label={`Open ${app.name} in new window`} data-testid={`launcher-window-${app.id}`} onClick={() => inWindow(app.id)}>
            <ExternalLink />
          </Button>
        </span>
        <OpenOnPhone appId={app.id} appName={app.name} />
      </div>
    </div>
  )
}

/** `#u`: My apps */
export function MyApps() {
  const apps = useRunnableApps()
  const recentIds = useWorkspace((s) => s.recent)
  const q = useSearch()
  const list = apps.filter((a) => matches(q, a.name, a.description)).sort((a, b) => a.name.localeCompare(b.name))
  const recent = recentIds.map((id) => apps.find((a) => a.id === id)).filter((a): a is AppMeta => !!a).slice(0, 4)
  // PA Studio below 640 px (a paired phone's start page): full screen, the app tiles edge to edge (docs/plan/personal-phone-fullscreen.md)
  const full = usePlatform((s) => s.product?.kind === 'personal')
  return (
    <div data-testid="page-my-apps" className={cn(full && 'max-sm:h-full')}>
      <PageHeader icon={LayoutGrid} title="My apps" subtitle={`${apps.length} ${apps.length === 1 ? 'app' : 'apps'} you can use`} />
      <Screen pad>
      <AddToHome />
      {!q.trim() && <PinnedTiles />}
      {apps.length === 0 ? (
        <Empty icon={LayoutGrid} title="No apps for you yet" description="Apps appear here when an administrator adds them to one of your security roles." />
      ) : (
        <>
          {!q.trim() && recent.length > 0 && (
            <section aria-label="Recently opened" className="mb-7 max-sm:mb-5">
              <h2 className="mb-2.5 flex items-center gap-1.5 text-sm font-semibold"><Clock className="size-3.5 text-muted-foreground" /> Recently opened</h2>
              <div className="flex flex-wrap gap-2 max-sm:-mx-4 max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:px-4 max-sm:[scrollbar-width:none]" data-testid="recent-opened">
                {recent.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => openAppTab(a.id)}
                    data-testid={`recent-app-${a.id}`}
                    className="flex h-10 shrink-0 items-center gap-2 rounded-lg border max-sm:rounded-full border-border bg-card px-3 text-sm font-medium outline-none transition-colors hover:border-foreground/20 focus-visible:ring-2 focus-visible:ring-ring/40"
                  >
                    <DeviceIcon app={a} className="size-4 text-primary" />
                    <span className="max-w-48 truncate">{a.name}</span>
                  </button>
                ))}
              </div>
            </section>
          )}
          <section aria-label="All apps">
            {!q.trim() && recent.length > 0 && <h2 className="mb-2.5 text-sm font-semibold">All apps</h2>}
            {list.length === 0 ? (
              <Empty icon={LayoutGrid} title="No matching apps" description={`Nothing matches "${q}".`} />
            ) : (
              <>
                <div className={cn('grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-4', full && 'max-sm:hidden')} data-testid="launcher-grid">
                  {list.map((a) => <AppTile key={a.id} app={a} />)}
                </div>
                {/* PA Studio below 640 px: two columns of small tiles, each with its icon and a play button */}
                {full && <div className="grid grid-cols-2 gap-2.5 sm:hidden" data-testid="launcher-grid-phone">{list.map((a) => <PhoneAppTile key={a.id} app={a} />)}</div>}
              </>
            )}
          </section>
        </>
      )}
      </Screen>
    </div>
  )
}

/* ------------------------------------------------------------------ tabs */

/** keep the tab list consistent with the route and the workspace: the routed app is open, gone apps are dropped */
export function useTabSync(activeId: string | null) {
  const apps = usePlatform((s) => s.apps)
  const tabs = useWorkspace((s) => s.tabs)
  useEffect(() => {
    if (activeId && apps.some((a) => a.id === activeId) && !tabs.includes(activeId)) useWorkspace.getState().openTab(activeId)
  }, [activeId, apps, tabs])
  useEffect(() => {
    const ids = new Set(apps.map((a) => a.id))
    useWorkspace.getState().prune((id) => ids.has(id))
  }, [apps])
}

/**
 * the strip under the top bar: the launcher (fixed first tab) and one tab per open app. away: shown on a page that is
 * neither My apps nor an app (PA Studio keeps its open apps in sight everywhere), so no tab is the current one.
 */
export function TabStrip({ activeId, away = false }: { activeId: string | null; away?: boolean }) {
  const tabs = useWorkspace((s) => s.tabs)
  const apps = usePlatform((s) => s.apps)
  const inWindow = useOpenInWindow()
  // closing an app asks first: close it, or minimise it (it keeps running in its tab) and go Home
  const [closing, setClosing] = useState<string | null>(null)
  const askClose = (id: string) => setClosing(id)
  const onePerson = useOnePerson()
  return (
    <>
    <CloseAppDialog id={closing} activeId={activeId} onDone={() => setClosing(null)} />
    <PhoneTabSwitcher activeId={activeId} onClose={askClose} />
    <div role="tablist" aria-label="Open apps" data-testid="tab-strip" className="hidden h-10 shrink-0 items-center gap-1 overflow-x-auto border-b border-border bg-background px-2 md:flex">
      <button
        type="button"
        role="tab"
        aria-selected={activeId === null && !away}
        data-testid="tab-launcher"
        onClick={() => go({ page: 'u' })}
        className={cn(
          'flex h-7 shrink-0 items-center gap-1.5 rounded-md px-3 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
          activeId === null && !away ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
        )}
      >
        <LayoutGrid className="size-3.5" /> My apps
      </button>
      {tabs.map((id) => {
        const app = apps.find((a) => a.id === id)
        const active = id === activeId
        const name = app?.name ?? 'App'
        return (
          <div
            key={id}
            role="tab"
            tabIndex={0}
            aria-selected={active}
            data-testid={`app-tab-${id}`}
            title={name}
            onClick={() => go({ page: 'u', id })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                go({ page: 'u', id })
              } else if (e.key === 'Delete') askClose(id)
            }}
            onMouseDown={(e) => {
              if (e.button === 1) e.preventDefault() // no autoscroll on middle-click
            }}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.preventDefault()
                askClose(id)
              }
            }}
            className={cn(
              'group flex h-7 min-w-0 max-w-56 shrink-0 cursor-default items-center gap-1.5 rounded-md pl-3 pr-1 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
              active ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            {app ? <DeviceIcon app={app} className="size-3.5 shrink-0" /> : <AppWindow className="size-3.5 shrink-0" />}
            <span className="min-w-0 flex-1 truncate">{name}</span>
            <button
              type="button"
              title="Open in new window"
              aria-label={`Open ${name} in new window`}
              data-testid={`app-tab-window-${id}`}
              onClick={(e) => {
                e.stopPropagation()
                inWindow(id)
              }}
              className={cn('grid size-5 shrink-0 place-items-center rounded hover:bg-muted hover:text-foreground', active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100')}
            >
              <ExternalLink className="size-3" />
            </button>
            <button
              type="button"
              title="Close tab (middle-click)"
              aria-label={`Close ${name}`}
              data-testid={`app-tab-close-${id}`}
              onClick={(e) => {
                e.stopPropagation()
                askClose(id)
              }}
              className="grid size-5 shrink-0 place-items-center rounded hover:bg-muted hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          </div>
        )
      })}
      {onePerson && activeId && <AppChatButton className="ml-auto" />}
    </div>
    </>
  )
}

/** the question when an open app is closed: close it, minimise it and go Home (it stays open in its tab), or keep it */
function CloseAppDialog({ id, activeId, onDone }: { id: string | null; activeId: string | null; onDone(): void }) {
  const apps = usePlatform((s) => s.apps)
  const name = (id && apps.find((a) => a.id === id)?.name) || 'this app'
  return (
    <AlertDialog open={id !== null} onOpenChange={(o) => { if (!o) onDone() }}>
      <AlertDialogContent className="sm:max-w-lg" data-testid="close-app-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>Close {name}?</AlertDialogTitle>
          <AlertDialogDescription>
            Closing it ends what you were doing in it. Minimise it instead to keep it as it is in its tab, and go Home.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2 sm:justify-between">
          <AlertDialogCancel data-testid="close-app-cancel">Keep open</AlertDialogCancel>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button variant="outline" data-testid="close-app-minimise" onClick={() => { onDone(); go({ page: 'home' }) }}>
              <Minimize2 /> Minimise and go Home
            </Button>
            <Button variant="destructive" data-testid="close-app-confirm" onClick={() => { if (id) closeAppTab(id, activeId); onDone() }}>
              <X /> Close app
            </Button>
          </div>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/**
 * P2-A phones (below md): the tab strip becomes one row with a switcher: the shown app's name opens a list of the open
 * apps (and My apps), each with a close button. The apps stay mounted as with tabs.
 */
function PhoneTabSwitcher({ activeId, onClose }: { activeId: string | null; onClose(id: string): void }) {
  const tabs = useWorkspace((s) => s.tabs)
  const apps = usePlatform((s) => s.apps)
  const current = activeId ? apps.find((a) => a.id === activeId) : null
  const onePerson = useOnePerson()
  if (tabs.length === 0 && !activeId) return null
  return (
    <div className="flex h-11 shrink-0 items-center gap-1 border-b border-border bg-muted/50 px-2 md:hidden" data-testid="tab-switcher">
      <Button variant="ghost" size="sm" className="h-9 px-2" onClick={() => go({ page: 'u' })} aria-label="My apps" data-testid="tab-switcher-home">
        <LayoutGrid />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className="h-9 min-w-0 flex-1 justify-between" data-testid="tab-switcher-button">
            <span className="flex min-w-0 items-center gap-1.5">
              {current ? <DeviceIcon app={current} className="size-4 shrink-0" /> : <LayoutGrid className="size-4 shrink-0" />}
              <span className="truncate">{current?.name ?? 'My apps'}</span>
            </span>
            <span className="flex items-center gap-1 text-xs text-muted-foreground">{tabs.length} open <ChevronDown className="size-3.5" /></span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-[min(20rem,calc(100vw-1rem))]">
          <DropdownMenuItem className="min-h-11" onSelect={() => go({ page: 'u' })}><LayoutGrid /> My apps</DropdownMenuItem>
          {tabs.map((id) => {
            const app = apps.find((a) => a.id === id)
            const name = app?.name ?? 'App'
            return (
              <DropdownMenuItem key={id} className="min-h-11" onSelect={() => go({ page: 'u', id })} data-testid={`tab-switcher-item-${id}`}>
                {app ? <DeviceIcon app={app} className="size-4" /> : <AppWindow className="size-4" />}
                <span className="min-w-0 flex-1 truncate">{name}</span>
                <button
                  type="button"
                  aria-label={`Close ${name}`}
                  className="grid size-9 place-items-center rounded hover:bg-muted"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    onClose(id)
                  }}
                >
                  <X className="size-4" />
                </button>
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      {onePerson && activeId && <AppChatButton compact className="h-9" />}
    </div>
  )
}

/**
 * One mounted RunApp per open tab, each with its own app store. Inactive tabs are hidden (not unmounted), so every
 * app keeps its state while you switch tabs, modes or open the Studio.
 */
export function AppTabPanes({ activeId }: { activeId: string | null }) {
  const tabs = useWorkspace((s) => s.tabs)
  // P2-A: "Add to Home screen" while an app is shown adds that app (its own manifest)
  useEffect(() => setAppManifest(activeId), [activeId])
  // PA Studio: "Change with AI" beside the shown app, in the Build with AI layout (src/portal/personal/AiSplit.tsx): the
  // chat on the left at its remembered width, the app running on the right
  const onePerson = useOnePerson()
  const chatOpen = useAppChat((s) => s.open)
  const width = useAppChat((s) => s.width)
  const chat = onePerson && !!activeId && chatOpen
  const w = { '--ai-w': `${width}px` } as CSSProperties
  return (
    <>
      {tabs.map((id) => (
        <div key={id} role="tabpanel" data-testid={`tab-pane-${id}`} aria-hidden={id !== activeId} style={w} className={cn('absolute inset-y-0 right-0', chat ? 'left-0 md:left-[var(--ai-w)]' : 'left-0', id === activeId ? 'block' : 'hidden', chat && 'max-md:hidden')}>
          <ErrorBoundary scope={`app-tab:${id}`} resetKeys={[activeId]}><RunApp appId={id} embedded onBack={() => go({ page: 'u' })} /></ErrorBoundary>
        </div>
      ))}
      {chat && activeId && <div style={w} className="absolute inset-y-0 left-0 z-10 w-full md:w-[var(--ai-w)]"><AppChatPane appId={activeId} /></div>}
    </>
  )
}
