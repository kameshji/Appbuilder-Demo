/**
 * Browser (Appbuilder Personal P5; #u-browser): web pages in tabs inside the desktop window. This page draws the tab
 * strip, the address bar and the profiles; the pages themselves are views of the desktop shell, placed over the
 * "page area" below (desktop/browser.mjs holds the rules: what a tab may load, permissions, downloads). A profile
 * keeps its own sign-ins; a social profile is for the official web page of a messaging site.
 * Because the shell's view lies over this page, nothing of the portal may be drawn inside the page area: the view is
 * hidden while a dialog or menu of the portal is open, and while the profiles are managed.
 * The same page in "socials" mode is Socials (#u-socials, ./socials.ts): only the social profiles and their tabs, each
 * network one button; the Browser page then shows only the other profiles.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, Globe, MessageCircle, Plus, RotateCw, Settings2, Share2, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { ConfirmDialog, Empty } from '../kit'
import { NETWORKS, networkOf, useSocialUnread } from './socials'

export interface BrowserProfile { id: string; name: string; social: boolean; home: string; keepOpen?: boolean; sendForMe?: boolean }
export interface BrowserTab { id: string; profileId: string; url: string; title: string; loading: boolean; canGoBack: boolean; canGoForward: boolean; problem: string }
export interface BrowserState { profiles: BrowserProfile[]; tabs: BrowserTab[]; activeTabId: string | null; shown: boolean; limits: { tabs: number; profiles: number } }
interface Answer { ok: boolean; problem?: string; state?: BrowserState; tabId?: string; profileId?: string }
interface ShellBrowser {
  call(name: string, arg?: unknown): Promise<Answer>
  onState(listener: (s: BrowserState) => void): () => void
}
const shellBrowser = (): ShellBrowser | null => (window as unknown as { appbuilderDesktop?: { browser?: ShellBrowser } }).appbuilderDesktop?.browser ?? null

/** what a tab is called in the strip: its title, else its address without the scheme, else "New tab" */
export function tabLabel(t: Pick<BrowserTab, 'title' | 'url'>): string {
  const title = t.title.trim()
  if (title && title !== 'about:blank') return title
  return t.url ? t.url.replace(/^https?:\/\//, '').replace(/\/$/, '') : 'New tab'
}
/** the page area in window pixels, or null when it is too small to show a page */
export function areaRect(r: { left: number; top: number; width: number; height: number }): { x: number; y: number; width: number; height: number } | null {
  const b = { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }
  return b.width >= 50 && b.height >= 50 ? b : null
}
/** something of the portal that would be drawn under the shell's view (a dialog, a menu, a list) */
const OVERLAYS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]'

export const SOCIAL_NOTICE = 'A social account opens the site\'s own web page; you sign in there yourself. PA Studio does not read these pages and does not type in them: a WhatsApp message from PA Studio opens there ready, and you press Send yourself, unless you switch on sending from PA Studio below (it then asks you before every message). A site can change or block browsers like this one at any time, and using several accounts may be against a site\'s terms: that is between you and the site.'

export type BrowserMode = 'browser' | 'socials'

export function BrowserPage({ mode = 'browser' }: { mode?: BrowserMode }) {
  const shell = shellBrowser()
  const socials = mode === 'socials'
  const [state, setState] = useState<BrowserState | null>(null)
  const [address, setAddress] = useState('')
  const [problem, setProblem] = useState('')
  const [managing, setManaging] = useState(false)
  const [covered, setCovered] = useState(false)
  const [height, setHeight] = useState(400)
  const [form, setForm] = useState({ name: '', home: '', social: socials })
  const [confirm, setConfirm] = useState<{ kind: 'clear' | 'remove'; profile: BrowserProfile } | null>(null)
  const unread = useSocialUnread()
  const area = useRef<HTMLDivElement>(null)
  const editing = useRef(false)

  const run = useCallback(async (name: string, arg?: unknown): Promise<Answer> => {
    if (!shell) return { ok: false }
    const r = await shell.call(name, arg)
    if (r.state) setState(r.state)
    setProblem(r.ok ? '' : r.problem ?? 'This did not work.')
    return r
  }, [shell])

  useEffect(() => {
    if (!shell) return
    void run('state')
    return shell.onState(setState)
  }, [shell, run])

  // this page's profiles and tabs: the social ones on Socials, the others on Browser
  const mine = (p: BrowserProfile | undefined) => !!p && p.social === socials
  const profilesHere = state?.profiles.filter(mine) ?? []
  const tabsHere = state?.tabs.filter((t) => mine(state.profiles.find((p) => p.id === t.profileId))) ?? []
  const active = tabsHere.find((t) => t.id === state?.activeTabId) ?? null
  // the shell shows its active tab: on this page that must be one of this page's
  const firstHere = tabsHere[0]?.id ?? ''
  useEffect(() => { if (!active && firstHere) void run('activate', { tabId: firstHere }) }, [active, firstHere, run])
  const activeUrl = active?.url ?? ''
  const activeId = active?.id ?? ''
  // the address bar follows the tab, except while the person types in it
  useEffect(() => { if (!editing.current) setAddress(activeUrl) }, [activeUrl, activeId])

  // the page area fills the window below the toolbar
  useLayoutEffect(() => {
    const fit = () => { if (area.current) setHeight(Math.max(200, Math.floor(window.innerHeight - area.current.getBoundingClientRect().top - 12))) }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  })

  // a dialog or menu of the portal would lie under the shell's view: the view is hidden meanwhile
  useEffect(() => {
    const look = () => setCovered(!!document.querySelector(OVERLAYS))
    look()
    const mo = new MutationObserver(look)
    mo.observe(document.body, { childList: true, subtree: true })
    return () => mo.disconnect()
  }, [])

  const hasTabs = tabsHere.length > 0
  const show = !!shell && !!active && !managing && !covered
  // tell the shell where the page area is, whenever it may have moved
  useEffect(() => {
    if (!shell) return
    if (!show) { void shell.call('setBounds', null); return }
    let last = ''
    const report = () => {
      const b = area.current ? areaRect(area.current.getBoundingClientRect()) : null
      const key = JSON.stringify(b)
      if (key === last) return
      last = key
      void shell.call('setBounds', b)
    }
    report()
    const ro = new ResizeObserver(report)
    if (area.current) ro.observe(area.current)
    window.addEventListener('resize', report)
    window.addEventListener('scroll', report, true)
    // the layout around the area can move it without resizing it (the side menu folding)
    const t = window.setInterval(report, 500)
    return () => { ro.disconnect(); window.removeEventListener('resize', report); window.removeEventListener('scroll', report, true); window.clearInterval(t) }
  }, [shell, show, height])
  // leaving the page hides the tabs (they stay open)
  useEffect(() => () => { void shellBrowser()?.call('setBounds', null) }, [])

  if (!shell) return socials
    ? <Empty icon={Share2} title="Socials" description="Socials is part of the PA Studio desktop app: WhatsApp, Instagram, LinkedIn and others, each signed in once, next to your work. WhatsApp links here open WhatsApp as usual." />
    : <Empty icon={Globe} title="Browser" description="The browser is part of the PA Studio desktop app. It is not available when the portal is opened in another browser." />
  if (!state) return <p className="text-sm text-muted-foreground">Loading...</p>

  const profileOf = (id: string) => state.profiles.find((p) => p.id === id)
  const go = (e: FormEvent) => {
    e.preventDefault()
    editing.current = false
    if (active) void run('navigate', { tabId: active.id, address })
    else if (profilesHere[0]) void run('newTab', { profileId: profilesHere[0].id, address })
  }
  const addProfile = async (e: FormEvent) => {
    e.preventDefault()
    const r = await run('addProfile', form)
    if (r.ok) setForm({ name: '', home: '', social: socials })
  }
  const confirmed = async () => {
    if (!confirm) return
    const c = confirm
    setConfirm(null)
    await run(c.kind === 'clear' ? 'clearProfile' : 'removeProfile', { profileId: c.profile.id })
  }
  const full = state.tabs.length >= state.limits.tabs
  // a network's button: its tab, else a new tab in its profile, else the profile made first
  const openNetwork = async (n: (typeof NETWORKS)[number]) => {
    setManaging(false)
    let p = profilesHere.find((x) => networkOf(x)?.key === n.key)
    if (!p) {
      const r = await run('addProfile', { name: n.name, home: n.home, social: true })
      if (!r.ok || !r.profileId) return
      p = r.state?.profiles.find((x) => x.id === r.profileId)
      if (!p) return
    }
    const t = tabsHere.find((x) => x.profileId === p.id)
    if (t) void run('activate', { tabId: t.id })
    else { const r = await run('newTab', { profileId: p.id }); if (r.ok && r.tabId) void run('activate', { tabId: r.tabId }) }
  }
  const others = profilesHere.filter((p) => !networkOf(p))

  return (
    <div data-testid={socials ? 'socials-page' : 'browser-page'} data-tabs={tabsHere.length} data-active={active?.id ?? ''}>
      {socials && (
        <div className="mb-3 flex flex-wrap items-center gap-1.5" data-testid="socials-networks">
          {NETWORKS.map((n) => {
            const p = profilesHere.find((x) => networkOf(x)?.key === n.key)
            const on = !!p && active?.profileId === p.id
            return (
              <Button key={n.key} variant={on ? 'secondary' : 'outline'} size="sm" disabled={!p && (full || state.profiles.length >= state.limits.profiles)} onClick={() => void openNetwork(n)} aria-pressed={on}
                title={p ? `Open ${n.name}` : `Add ${n.name}: you sign in on its own page`} data-testid="socials-network" data-network={n.key} data-added={p ? '1' : '0'}>
                {!p && <Plus />} {n.name}
                {!!p && !!unread.byProfile[p.id] && <span className="rounded-full bg-primary px-1.5 text-[11px] leading-5 text-primary-foreground tabular-nums" data-testid="socials-unread">{unread.byProfile[p.id]}</span>}
              </Button>
            )
          })}
          {others.map((p) => (
            <Button key={p.id} variant={active?.profileId === p.id ? 'secondary' : 'outline'} size="sm" onClick={() => { const t = tabsHere.find((x) => x.profileId === p.id); void (t ? run('activate', { tabId: t.id }) : run('newTab', { profileId: p.id })) }} data-testid="socials-network" data-profile={p.id}>{p.name}</Button>
          ))}
        </div>
      )}
      <div className="mb-2 flex flex-wrap items-center gap-1" role="tablist" aria-label="Tabs" data-testid="browser-tabs">
        {tabsHere.map((t) => {
          const p = profileOf(t.profileId)
          return (
            <div key={t.id} className={cn('flex max-w-56 items-center rounded-md border text-xs', t.id === state.activeTabId ? 'border-primary/40 bg-primary/10' : 'border-border bg-card')} data-testid="browser-tab" data-tab-id={t.id} data-profile={t.profileId}>
              <button type="button" role="tab" aria-selected={t.id === state.activeTabId} className="flex min-w-0 items-center gap-1.5 px-2 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/40" onClick={() => void run('activate', { tabId: t.id })} title={t.url} data-testid="browser-tab-select">
                {p?.social ? <MessageCircle className="size-3.5 shrink-0" /> : <Globe className="size-3.5 shrink-0" />}
                <span className="truncate">{tabLabel(t)}</span>
                {p && p.id !== 'browsing' && <span className="shrink-0 rounded bg-muted px-1 text-[10px] text-muted-foreground">{p.name}</span>}
              </button>
              <button type="button" aria-label={`Close ${tabLabel(t)}`} title="Close tab" className="px-1.5 py-1.5 text-muted-foreground hover:text-foreground" onClick={() => void run('closeTab', { tabId: t.id })} data-testid="browser-tab-close"><X className="size-3.5" /></button>
            </div>
          )
        })}
        {!socials && <span className="mx-1 text-xs text-muted-foreground">New tab in:</span>}
        {!socials && profilesHere.map((p) => (
          <Button key={p.id} variant="outline" size="sm" disabled={full} onClick={() => { setManaging(false); void run('newTab', { profileId: p.id }) }} title={p.social ? `Open ${p.home}` : `A new tab in the profile "${p.name}"`} data-testid="browser-new-tab" data-profile={p.id}>
            <Plus /> {p.name}
          </Button>
        ))}
        <span className="flex-1" />
        <Button variant={managing ? 'secondary' : 'ghost'} size="sm" onClick={() => setManaging((m) => !m)} aria-pressed={managing} data-testid="browser-manage"><Settings2 /> {socials ? 'Accounts' : 'Profiles'}</Button>
      </div>

      <form onSubmit={go} className="mb-2 flex items-center gap-1">
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Back" title="Back" disabled={!active?.canGoBack} onClick={() => active && void run('back', { tabId: active.id })} data-testid="browser-back"><ArrowLeft /></Button>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Forward" title="Forward" disabled={!active?.canGoForward} onClick={() => active && void run('forward', { tabId: active.id })} data-testid="browser-forward"><ArrowRight /></Button>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={active?.loading ? 'Stop' : 'Reload'} title={active?.loading ? 'Stop' : 'Reload'} disabled={!active} onClick={() => active && void run(active.loading ? 'stop' : 'reload', { tabId: active.id })} data-testid="browser-reload">{active?.loading ? <X /> : <RotateCw />}</Button>
        <Input
          value={address} onChange={(e) => setAddress(e.target.value)} onFocus={(e) => { editing.current = true; e.target.select() }} onBlur={() => { editing.current = false }}
          placeholder="Web address, or words to search for" aria-label="Address" spellCheck={false} autoComplete="off" className="flex-1" data-testid="browser-address"
        />
        <Button type="submit" size="sm" data-testid="browser-go">Go</Button>
      </form>
      {(problem || active?.problem) && <p className="mb-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-1.5 text-xs text-destructive" role="alert" data-testid="browser-problem">{problem || active?.problem}</p>}

      {managing ? (
        <div data-slot="panel" className="rounded-xl border border-border bg-card p-4" data-testid="browser-profiles">
          <h2 className="text-sm font-semibold">{socials ? 'Accounts' : 'Profiles'}</h2>
          <p className="mt-1 text-xs text-muted-foreground">{socials ? SOCIAL_NOTICE : 'Each profile keeps its own sign-ins, cookies and site data, apart from every other profile and from PA Studio itself. WhatsApp, Instagram and other social accounts are under Socials.'}</p>
          <ul className="mt-3 grid gap-2">
            {profilesHere.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm" data-testid="browser-profile" data-profile={p.id}>
                {p.social ? <MessageCircle className="size-4 text-muted-foreground" /> : <Globe className="size-4 text-muted-foreground" />}
                <span className="font-medium">{p.name}</span>
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{p.social ? `Social account, ${p.home}` : p.home || 'Starts with an empty tab'}</span>
                <Button variant="outline" size="sm" onClick={() => setConfirm({ kind: 'clear', profile: p })} data-testid="browser-profile-clear">Sign out and clear</Button>
                {p.id !== 'browsing' && <Button variant="ghost" size="icon-sm" aria-label={`Remove ${p.name}`} title="Remove profile" onClick={() => setConfirm({ kind: 'remove', profile: p })} data-testid="browser-profile-remove"><Trash2 /></Button>}
                {p.social && (
                  <div className="flex w-full flex-col gap-1.5 pl-6 pt-1 text-xs text-muted-foreground">
                    <label className="flex items-center gap-2">
                      <Switch checked={!!p.keepOpen} onCheckedChange={(v) => void run('setProfile', { profileId: p.id, keepOpen: v })} data-testid="socials-keep-open" />
                      Keep open in the background and show new unread chats
                    </label>
                    {networkOf(p)?.key.startsWith('whatsapp') && (
                      <label className="flex items-center gap-2">
                        <Switch checked={!!p.sendForMe} onCheckedChange={(v) => void run('setProfile', { profileId: p.id, sendForMe: v })} data-testid="socials-send-for-me" />
                        Send from PA Studio: before every message it shows you the number and the text, and sends when you press Send
                      </label>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
          <form onSubmit={(e) => void addProfile(e)} className="mt-4 flex flex-wrap items-center gap-2">
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={socials ? 'Name of another account' : 'Name of a new profile'} aria-label={socials ? 'Name of another account' : 'Name of a new profile'} maxLength={40} className="w-52" data-testid="browser-profile-name" />
            <Input value={form.home} onChange={(e) => setForm({ ...form, home: e.target.value })} placeholder={socials ? 'Address of its web page' : 'Start address (optional)'} aria-label="Start address" className="w-80" spellCheck={false} data-testid="browser-profile-home" />
            <Button type="submit" size="sm" disabled={!form.name.trim() || state.profiles.length >= state.limits.profiles} data-testid="browser-profile-add">{socials ? 'Add account' : 'Add profile'}</Button>
          </form>
        </div>
      ) : (
        <div ref={area} style={{ height }} className="grid place-items-center rounded-lg border border-border bg-muted/40" data-testid="browser-area" data-shown={show ? '1' : '0'}>
          {!hasTabs && (socials
            ? <Empty icon={Share2} title="Choose an account" description="Press WhatsApp, Instagram or another one above and sign in on its own page, once. A WhatsApp message from a bill or a reminder opens here, ready to send." />
            : <Empty icon={Globe} title="No tab is open" description="Type an address above, or open a new tab in one of the profiles." />)}
          {hasTabs && covered && <p className="text-xs text-muted-foreground">The page is hidden while a menu or dialog is open.</p>}
        </div>
      )}
      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(o) => { if (!o) setConfirm(null) }}
        title={confirm?.kind === 'remove' ? `Remove the profile "${confirm.profile.name}"?` : `Sign out and clear "${confirm?.profile.name ?? ''}"?`}
        description="Its tabs are closed and its sign-ins, cookies, site data and permission answers are removed from this device. This cannot be undone."
        confirmLabel={confirm?.kind === 'remove' ? 'Remove' : 'Clear'}
        destructive
        onConfirm={() => void confirmed()}
      />
    </div>
  )
}
