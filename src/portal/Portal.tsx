import { setChatLive } from '@/chat/live'
import { NotificationCenter } from './Notifications'
import { useEffect, useRef, useState } from 'react'
import { ShieldAlert } from 'lucide-react'
import { go, routeToHash, type Route } from '@/router'
import { platform, usePlatform } from '@/platform'
import { WhiteboardsPage } from './personal/WhiteboardsPage'
import { ClipboardPage } from './personal/ClipboardPage'
import { CalendarPage } from './calendar/CalendarPage'
import { BusinessPage } from './business/BusinessPage'
import { MailPage } from './personal/MailPage'
import { BrowserPage } from './personal/BrowserPage'
import { SocialsPage } from './personal/WaCloudInbox'
import { useWhatsAppInSocials } from './personal/socials'
import { AssistantPage } from './personal/AssistantPage'
import { PhonePage } from './personal/PhonePage'
import { HelpPage } from './personal/HelpPage'
import { CommunityPage } from './personal/CommunityPage'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ChatDock } from '@/chat/ChatDock'
import { ErrorBoundary } from '@/components/ErrorBoundary'
import { startChatDockSync } from '@/chat/dock'
import { Studio } from '@/studio/Studio'
import { AuthGate } from './Auth'
import { Empty, ToastProvider, errMsg, useToast } from './kit'
import { DEV_PAGES, SearchProvider, Shell, pageAllowed, type PortalRoute } from './Shell'
import { Home } from './Home'
import { Apps } from './Apps'
import { Tables } from './Tables'
import { TableDesigner } from './TableDesigner'
import { Roles } from './Roles'
import { Connections } from './Connections'
import { DataFiles } from './DataFiles'
import { SolutionDetail, Solutions } from './Solutions'
import { ComingSoon } from './ComingSoon'
import { MentionsPage, TasksPage } from './TasksPage'
import { NotesPage } from '@/notes/NotesPage'
import { NotesVaultPage } from '@/portal/personal/notes/NotesVaultPage'
import { AccountsPage } from './accounts/AccountsPage'
import { ApprovalsPage } from '@/approvals/ApprovalsPage'
import { ReportsPage } from './Reports'
import { PrintTemplatesPage } from '@/print/PrintTemplatesPage'
import { AdminConsole, ONE_PERSON_ADMIN } from './Admin'
import { DataModel } from './model/DataModel'
import { FlowsPage } from '@/flows/FlowsPage'
import { SettingsPage } from './Settings'
import { usePrefs } from '@/platform/preferences'
import { referenceOf, rememberErrorReference } from '@/platform/errorMessages'
import { useChatDock } from '@/chat/dock'
import { isChatHash } from '@/chat/deeplink'
import { MyApps, useTabSync } from './UserMode'
import { TodayHome } from './personal/TodayHome'
import { modeOfRoute, moduleByKey, type ShellMode } from './modules'
import { DashboardsPage } from './dashboards/DashboardsPage'
import { TemplatesPage } from '@/templates/TemplatesPage'
import { TemplatesHub } from './personal/TemplatesHub'
import { MarketplacePage } from '@/templates/MarketplacePage'
import { useCaps } from './security'
import { readMode, useUserKey, useWorkspace, useWorkspaceKey, writeMode } from './workspace'

function DevPage({ route }: { route: PortalRoute }) {
  const caps = useCaps()
  // PA Studio: app and print templates are one page with a pill bar
  const personal = usePlatform((s) => s.product?.kind === 'personal')
  if (!pageAllowed(route.page, caps)) {
    return <Empty icon={ShieldAlert} title="Not available for your role" description="Ask an administrator for the Maker or Administrator role if you need this page." />
  }
  switch (route.page) {
    case 'apps': return <Apps />
    case 'tables': return <Tables />
    case 'table': return <TableDesigner tableId={route.id} />
    case 'roles': return <Roles />
    case 'solutions': return <Solutions />
    case 'solution': return <SolutionDetail solutionId={route.id} />
    case 'connections': return <Connections />
    case 'datafiles': return <DataFiles />
    case 'admin': return <AdminConsole section={'id' in route ? route.id : undefined} />
    case 'datamodel': return <DataModel />
    case 'flows': return <FlowsPage />
    case 'flow': return <FlowsPage flowId={route.id} />
    case 'reports': return <ReportsPage />
    case 'printtemplates': return personal ? <TemplatesHub tab="print" /> : <PrintTemplatesPage />
    case 'printtemplate': return <PrintTemplatesPage id={route.id} />
    case 'templates': return personal ? <TemplatesHub tab="apps" /> : <TemplatesPage />
    case 'marketplace': return <MarketplacePage />
    default: return <Home />
  }
}

/** In the desktop app a WhatsApp link opens WhatsApp Web under Socials (or is sent, if switched on); new unread chats get a note. */
function SocialsWatch() {
  const { toast } = useToast()
  const personal = usePlatform((s) => s.product?.kind === 'personal')
  useWhatsAppInSocials(personal, toast)
  return null
}

/** Every rolled-back server write is shown as a toast, wherever it happened. */
function DataErrorToasts() {
  const { toast } = useToast()
  useEffect(
    () => platform.onDataError((e) => {
      const what = e.op === 'create' ? 'add' : e.op === 'update' ? 'save' : 'delete'
      const msg = `Could not ${what} in ${e.table}: ${errMsg(e.error)}`
      rememberErrorReference(msg, referenceOf(e.error))
      toast(msg, 'error')
    }),
    [toast],
  )
  return null
}

const replaceRoute = (r: Route) => {
  try {
    location.replace(location.pathname + location.search + routeToHash(r))
  } catch {
    go(r)
  }
}

export { modeOfRoute }

/**
 * The application shell around every page except the standalone player (#run-<id>) and the chat pop-out (#chat):
 * Dev mode (maker portal and Studio) and User mode (launcher and app tabs), with the chat dock on the right.
 */
function Frame({ route }: { route: Route }) {
  const caps = useCaps()
  const canDev = caps.isAdmin || caps.isMaker
  // Appbuilder Personal: its own pages (whiteboards, clipboard) exist only there
  const personal = usePlatform((s) => s.product?.kind === 'personal')
  const user = useUserKey()
  const wsKey = useWorkspaceKey()
  // the user's preferences first: the start mode below depends on them (first render; later user changes in an effect)
  useState(() => usePrefs.getState().load(user))
  useEffect(() => usePrefs.getState().load(user), [user])
  const startMode = (): ShellMode => {
    const pref = usePrefs.getState().startMode
    return pref === 'last' ? (readMode(user) ?? 'dev') : pref
  }
  const [mode, setMode] = useState<ShellMode>(() => (canDev ? startMode() : 'user'))
  const chatSide = usePrefs((s) => s.chatSide)
  const chatChecked = useRef(false)
  useEffect(() => {
    // Settings > Chat > "Reopen chat at start" off: the dock starts closed
    if (chatChecked.current || !user) return
    chatChecked.current = true
    if (!usePrefs.getState().chatRestore && useChatDock.getState().open) useChatDock.getState().hide()
  }, [user])
  const lastRoute = useRef<Record<ShellMode, Route | null>>({ dev: null, user: null })
  const first = useRef(true)

  useEffect(() => {
    if (canDev) setMode(startMode())
  }, [user, canDev])
  // app tabs belong to the environment: another environment's tabs are closed (unmounted) and its own come back
  useEffect(() => {
    useWorkspace.getState().load(wsKey)
  }, [wsKey])

  // redirects: end users only have User mode; a maker opening the bare address returns to the last mode
  const bare = first.current && (location.hash === '' || location.hash === '#')
  const routed: ShellMode = !canDev ? 'user' : bare ? mode : modeOfRoute(route, mode)
  // PA Studio (one person): these pages of the suite are not there, by address either (a chat link has no dock to take it)
  const gone = personal && (route.page === 'roles' || (route.page === 'u' && 'id' in route && (route.id === 'approvals' || route.id === 'mentions')) || isChatHash(location.hash))
  useEffect(() => {
    first.current = false
    if (gone) {
      replaceRoute({ page: 'home' })
      return
    }
    // PA Studio has no admin console: its pages are sections of Settings
    if (personal && route.page === 'admin') {
      const id = 'id' in route ? route.id : ''
      replaceRoute({ page: 'settings', id: (ONE_PERSON_ADMIN as readonly string[]).includes(id) ? id : 'backups' })
      return
    }
    // PA Studio: Today is everyone's first page, a paired phone's too (TodayHome.tsx keeps the builder's parts to the computer)
    const today = personal && route.page === 'home'
    if (!canDev && !today && (DEV_PAGES.has(route.page) || (route.page === 'soon' && !moduleByKey(route.id)?.modes.includes('user')))) {
      replaceRoute({ page: 'u' })
      return
    }
    if (bare && routed === 'user') replaceRoute(lastRoute.current.user ?? (personal ? { page: 'home' } : { page: 'u' }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route, canDev])

  useEffect(() => {
    if (routed !== mode) setMode(routed)
    if (canDev && user) writeMode(user, routed)
    if (route.page !== 'settings') lastRoute.current[routed] = route
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routed, route, user, canDev])

  // built-in User mode pages of the core data model (P0-N): #u-tasks, #u-mentions (not app tabs)
  // (Approvals and Dashboards are also in the Dev menu and then show in Dev mode: modeOfRoute)
  const builtin = route.page === 'u' && 'id' in route && (route.id === 'tasks' || route.id === 'mentions' || route.id === 'reports' || route.id === 'approvals' || route.id === 'dashboards' || route.id === 'notes' || route.id === 'accounts' || ((route.id === 'whiteboards' || route.id === 'clipboard' || route.id === 'calendar' || route.id === 'business' || route.id === 'mail' || route.id === 'browser' || route.id === 'socials' || route.id === 'assistant' || route.id === 'phonesync' || route.id === 'help' || route.id === 'community') && personal)) ? route.id : null
  const activeTab = routed === 'user' && route.page === 'u' && 'id' in route && !builtin ? route.id : null
  useTabSync(activeTab)

  const switchMode = (m: ShellMode) => {
    if (m === routed) return
    // set the mode itself too: a page both menus list (Approvals, Dashboards) keeps whatever mode is current
    setMode(m)
    const back = lastRoute.current[m]
    go(back ?? (m === 'user' ? { page: 'u' } : { page: 'home' }))
  }

  const studio = route.page === 'studio' ? route.id : null
  const settings = route.page === 'settings'
  let page = null
  if (studio || settings || gone || (personal && route.page === 'admin')) page = null
  else if (route.page === 'soon') page = <ComingSoon moduleKey={route.id} mode={routed} />
  else if (builtin === 'tasks') page = <TasksPage />
  else if (builtin === 'mentions') page = <MentionsPage />
  else if (builtin === 'notes') page = personal ? <NotesVaultPage /> : <NotesPage />
  else if (builtin === 'whiteboards') page = <WhiteboardsPage />
  else if (builtin === 'clipboard') page = <ClipboardPage />
  else if (builtin === 'calendar') page = <CalendarPage />
  else if (builtin === 'business') page = <BusinessPage />
  else if (builtin === 'mail') page = <MailPage />
  else if (builtin === 'browser') page = <BrowserPage key="browser" />
  else if (builtin === 'socials') page = <SocialsPage />
  else if (builtin === 'assistant') page = <AssistantPage />
  else if (builtin === 'phonesync') page = <PhonePage />
  else if (builtin === 'help') page = <HelpPage />
  else if (builtin === 'community') page = <CommunityPage />
  else if (builtin === 'accounts') page = <AccountsPage />
  else if (builtin === 'reports') page = <ReportsPage />
  else if (builtin === 'approvals') page = <ApprovalsPage />
  else if (builtin === 'dashboards') page = <DashboardsPage />
  else if (personal && route.page === 'home') page = <TodayHome />
  else if (routed === 'user') page = <MyApps />
  else page = <DevPage route={route} />

  return (
    <div className="flex h-full overflow-hidden" data-testid="app-frame" data-chat-side={chatSide}>
      {chatSide === 'left' && !personal && <ErrorBoundary scope="chat-dock" compact><ChatDock side="left" /></ErrorBoundary>}
      <div className="relative h-full min-w-0 flex-1 overflow-x-auto overflow-y-hidden">
        {studio && <ErrorBoundary scope="studio" resetKeys={[studio]}><Studio key={studio} appId={studio} /></ErrorBoundary>}
        {settings && <SettingsPage section={'id' in route ? route.id : undefined} mode={routed} />}
        <Shell route={route} mode={routed} canSwitch={canDev} onModeChange={switchMode} activeTab={activeTab} hidden={!!studio || settings}>
          <ErrorBoundary scope="portal-page" resetKeys={[routeToHash(route)]}>{page}</ErrorBoundary>
        </Shell>
      </div>
      {chatSide === 'right' && !personal && <ErrorBoundary scope="chat-dock" compact><ChatDock side="right" /></ErrorBoundary>}
    </div>
  )
}

/** The maker portal and the end-user shell: auth gate + shell + the page for `route`. Expects platform.init() to have completed. */
export function Portal({ route }: { route: Route }) {
  useEffect(() => startChatDockSync(), [])
  // the chat boundary gets the realtime connection (chat itself is P3)
  useEffect(() => {
    setChatLive(platform.live)
    return () => setChatLive(null)
  }, [])
  return (
    <TooltipProvider delayDuration={300}>
      <AuthGate>
        <ToastProvider>
          <DataErrorToasts />
          <SocialsWatch />
          <NotificationCenter />
          <SearchProvider>
            <Frame route={route} />
          </SearchProvider>
        </ToastProvider>
      </AuthGate>
    </TooltipProvider>
  )
}
