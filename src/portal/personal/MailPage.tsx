/**
 * Mail (PA Studio, #u-mail; D93, docs/plan/personal-mail-spec.md): every mailbox the person added (own domains on
 * StackCP, Gmail, Outlook.com / Microsoft 365, Yahoo, Zoho, iCloud, any IMAP/SMTP server) in a quiet three-pane inbox:
 * folders | list | reader on a computer, one pane at a time on a phone. "All inboxes" is the unified list; each
 * mailbox shows its own folders as its server lists them. The server on this device signs in, syncs, moves and flags
 * mail on the server, sends and cleans HTML (server/core/mail); this page only shows and asks. Categories (Lead,
 * Partnership, ...) and notes stay in PA Studio. A message's HTML is shown in a sandboxed frame served with its own
 * content security policy (no script, no remote images). Accounts and Sign in with Microsoft: mail/Accounts.tsx.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Archive, ArrowLeft, ChevronDown, Forward, Inbox, Mail, MailCheck, MailOpen, MoreHorizontal, Paperclip, PenSquare, RefreshCw, Reply, ReplyAll, Search, Send, Settings2, ShieldAlert, ShieldCheck, Sparkles, Star, StickyNote, Tag, Trash2, TriangleAlert, Undo2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { Switch } from '@/components/ui/switch'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { idCall } from '../identityApi'
import { ConfirmDialog, Empty, Field, PageHeader, errMsg, usePageBar, useToast } from '../kit'
import { cn } from '@/lib/utils'
import { go } from '@/router'
import {
  aiDraft, attachmentAddress, folderLabel, getAccounts, getCategories, getFolders, getMessage, getPresets, htmlAddress, listMessages, mailAction, putThread, sendMail, syncFolder, syncNow, undoAction,
  type Action, type Addr, type Category, type FolderKind, type ListItem, type MailAccount, type Message, type Place, type Preset,
} from './mail/api'
import { CategoryChip, ColorDot, ColorPicker, PALETTE_KEYS, accountPaint, type PaletteKey } from './mail/look'
import { AccountsDialog } from './mail/Accounts'
import { FolderPane, samePlace, type FolderState } from './mail/FolderPane'

export type { MailAccount } from './mail/api'

/* ------------------------------------------------------------------ small helpers */

const who = (a: Addr | undefined) => (a ? a.name || a.address : '')
const addrList = (l: Addr[]) => l.map((a) => (a.name ? `${a.name} <${a.address}>` : a.address)).join(', ')
const splitAddresses = (s: string) => s.split(/[,;\s]+/).map((x) => x.replace(/^.*<([^>]+)>.*$/, '$1').trim()).filter(Boolean)
function when(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString([], { day: 'numeric', month: 'short' })
  return d.toLocaleDateString()
}
const sizeText = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)

const MOVED: Partial<Record<Action, string>> = { trash: 'Moved to Trash', junk: 'Moved to Spam', notjunk: 'Moved to the Inbox', archive: 'Archived', delete: 'Deleted for good' }
const VIEW_NAMES = { inbox: 'All inboxes', important: 'Important', starred: 'Starred', sent: 'All sent', all: 'Inbox and sent' } as const
const ALL_INBOXES: Place = { kind: 'view', view: 'inbox' }
/** a folder the person's server lists but no sync reads: read when it is opened */
const readOnOpen = (p: Place) => p.kind === 'folder' && p.key.startsWith('f:')
const quietFocus = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

/* ------------------------------------------------------------------ the page */

export function MailPage() {
  const { toast } = useToast()
  const bar = usePageBar()
  const [accounts, setAccounts] = useState<MailAccount[] | null>(null)
  const [presets, setPresets] = useState<Preset[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [folders, setFolders] = useState<Record<string, FolderState>>({})
  const [place, setPlace] = useState<Place>(ALL_INBOXES)
  const [category, setCategory] = useState('')
  const [unread, setUnread] = useState(false)
  const [q, setQ] = useState('')
  const [items, setItems] = useState<ListItem[]>([])
  const [next, setNext] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [reading, setReadingFolder] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [syncing, setSyncing] = useState(false)
  const [compose, setCompose] = useState<ComposeStart | null>(null)
  const [manage, setManage] = useState(false)
  const [manageCategories, setManageCategories] = useState(false)
  const [undo, setUndo] = useState<{ token: string; text: string } | null>(null)
  const [forGood, setForGood] = useState<string[] | null>(null)
  /** at phone width: the folder column instead of the list */
  const [showFolders, setShowFolders] = useState(false)
  const asked = useRef(0)
  const foldersAsked = useRef(new Set<string>())

  const loadAccounts = useCallback(() => getAccounts().then((r) => setAccounts(r.accounts), (e) => setError(errMsg(e))), [])
  const loadCategories = useCallback(() => getCategories().then((r) => setCategories(r.categories), () => {}), [])
  const loadFolders = useCallback((accountId: string, fresh = false) => {
    setFolders((f) => (Array.isArray(f[accountId]) ? f : { ...f, [accountId]: { loading: true } }))
    return getFolders(accountId, fresh).then(
      (r) => setFolders((f) => ({ ...f, [accountId]: r.folders })),
      (e) => setFolders((f) => (Array.isArray(f[accountId]) ? f : { ...f, [accountId]: { error: errMsg(e) } })),
    )
  }, [])
  const load = useCallback(() => {
    const n = ++asked.current
    return listMessages({ place, category, unread, q }).then(
      (r) => { if (n === asked.current) { setItems(r.messages); setNext(r.next); setError('') } },
      (e) => { if (n === asked.current) setError(errMsg(e)) },
    )
  }, [place, category, unread, q])

  useEffect(() => { void loadAccounts(); void loadCategories(); void getPresets().then((r) => setPresets(r.presets), () => {}) }, [loadAccounts, loadCategories])
  // each mailbox's folders, once it is known (the server keeps the list a short while)
  useEffect(() => {
    for (const a of accounts ?? []) {
      if (foldersAsked.current.has(a.id)) continue
      foldersAsked.current.add(a.id)
      void loadFolders(a.id)
    }
  }, [accounts, loadFolders])
  useEffect(() => {
    const t = setTimeout(() => void load(), q ? 250 : 0)
    return () => clearTimeout(t)
  }, [q, load])
  // a folder no sync reads is read from the server when it is opened
  useEffect(() => {
    if (place.kind !== 'folder' || !readOnOpen(place)) return
    let live = true
    setReadingFolder(true)
    syncFolder(place.accountId, place.path).then(
      (r) => { if (live) { if (!r.ok && r.problem) toast(r.problem, 'error'); void load() } },
      (e) => { if (live) toast(errMsg(e), 'error') },
    ).finally(() => { if (live) setReadingFolder(false) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place])
  // the server syncs on its own (every 5 minutes, and at once for new mail where the server offers IDLE): read again now and then
  useEffect(() => {
    const t = setInterval(() => { void load(); void loadAccounts() }, 30_000)
    return () => clearInterval(t)
  }, [load, loadAccounts])
  // the Undo bar stays a while, then goes (the server keeps the way back for 15 minutes)
  useEffect(() => {
    if (!undo) return
    const t = setTimeout(() => setUndo(null), 12_000)
    return () => clearTimeout(t)
  }, [undo])

  const choose = (p: Place) => {
    if (!samePlace(p, place)) { setPlace(p); setItems([]); setNext(null); setChecked(new Set()) }
    setSelected(null)
    setShowFolders(false)
  }
  const refresh = async () => {
    setSyncing(true)
    try {
      const one = place.kind === 'folder' ? place.accountId : undefined
      if (place.kind === 'folder' && readOnOpen(place)) {
        const r = await syncFolder(place.accountId, place.path)
        if (!r.ok && r.problem) toast(r.problem, 'error')
      } else {
        const r = await syncNow(one)
        const bad = r.results.filter((x) => !x.ok)
        if (bad.length) toast(bad.map((b) => b.problem).join(' '), 'error')
      }
      for (const a of accounts ?? []) if (!one || a.id === one) void loadFolders(a.id, true)
    } catch (e) {
      toast(errMsg(e), 'error')
    } finally {
      setSyncing(false)
      void load()
      void loadAccounts()
    }
  }
  const more = async () => {
    if (!next) return
    try {
      const r = await listMessages({ place, category, unread, q, before: next })
      setItems((x) => [...x, ...r.messages])
      setNext(r.next)
    } catch (e) {
      toast(errMsg(e), 'error')
    }
  }

  /** an action on one message or the ticked ones: flags here at once; a move on the mail server, with Undo */
  const act = async (ids: string[], action: Action, permanent = false) => {
    if (!ids.length) return
    const flag: Partial<Record<Action, Partial<ListItem>>> = { seen: { seen: true }, unseen: { seen: false }, flag: { flagged: true }, unflag: { flagged: false } }
    try {
      const r = await mailAction(ids, action, permanent)
      if (r.problems.length) toast(r.problems.join(' '), 'error')
      if (flag[action]) {
        const change = flag[action]!
        // off the Starred list when the star is taken away
        const starred = place.kind === 'view' && place.view === 'starred'
        setItems((l) => (starred && action === 'unflag' ? l.filter((m) => !ids.includes(m.id)) : l.map((m) => (ids.includes(m.id) ? { ...m, ...change } : m))))
      } else {
        const gone = new Set(ids.filter((x) => !r.noTrash.includes(x)))
        if (r.done) {
          setItems((l) => l.filter((m) => !gone.has(m.id)))
          if (selected && gone.has(selected)) setSelected(null)
          const text = `${MOVED[action]}: ${r.done} message${r.done === 1 ? '' : 's'}.`
          if (r.undo) setUndo({ token: r.undo, text })
          else toast(text)
        }
        if (r.noTrash.length) setForGood(r.noTrash)
      }
      setChecked(new Set())
      void loadAccounts()
    } catch (e) {
      toast(errMsg(e), 'error')
    }
  }
  const runUndo = async () => {
    if (!undo) return
    const token = undo.token
    setUndo(null)
    try {
      const r = await undoAction(token)
      if (r.problems.length) toast(r.problems.join(' '), 'error')
      else toast('Brought back.')
    } catch (e) {
      toast(errMsg(e), 'error')
    } finally {
      // the server reads the folders again (a moment); then the list
      setTimeout(() => { void load(); void loadAccounts() }, 1200)
    }
  }

  const onRead = (id: string) => {
    const was = items.find((m) => m.id === id)
    setItems((l) => l.map((m) => (m.id === id ? { ...m, seen: true } : m)))
    // the folder's count (from the server a moment ago) goes down at once
    if (was && !was.seen && place.kind === 'folder') {
      const { accountId, key } = place
      setFolders((f) => {
        const list = f[accountId]
        return Array.isArray(list) ? { ...f, [accountId]: list.map((x) => (x.key === key && x.unread ? { ...x, unread: x.unread - 1 } : x)) } : f
      })
    }
  }
  // categories and the note belong to the whole conversation: read the list again (other rows of it change too)
  const onThread = () => { void load(); void loadCategories() }
  const totalUnread = (accounts ?? []).reduce((n, a) => n + a.unread, 0)
  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories])

  if (accounts === null) return <p className="text-sm text-muted-foreground" role="status">{error || 'Loading...'}</p>

  const placeAccount = place.kind === 'folder' ? accounts.find((a) => a.id === place.accountId) : undefined
  const placeName = place.kind === 'view' ? VIEW_NAMES[place.view] : place.name
  const kind: FolderKind | undefined = place.kind === 'folder' ? place.folderKind : place.view === 'sent' ? 'sent' : undefined
  const actions = (
    <>
      <Button variant="ghost" size="sm" onClick={() => setManageCategories(true)} data-testid="mail-categories"><Tag /> Categories</Button>
      <Button variant="ghost" size="sm" onClick={() => setManage(true)} data-testid="mail-accounts"><Settings2 /> Accounts</Button>
      <Button variant="outline" size="sm" onClick={() => void refresh()} disabled={syncing || !accounts.length} data-testid="mail-refresh"><RefreshCw className={cn(syncing && 'animate-spin motion-reduce:animate-none')} /> {syncing ? 'Checking' : 'Refresh'}</Button>
      <Button size="sm" onClick={() => setCompose({})} disabled={!accounts.length} data-testid="mail-compose"><PenSquare /> Write</Button>
    </>
  )
  // at phone width the bar is narrow: Write, and the rest in one menu
  const barActions = (
    <>
      <Button size="icon-sm" variant="ghost" onClick={() => setCompose({})} disabled={!accounts.length} aria-label="Write a mail" data-testid="mail-compose"><PenSquare /></Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant="ghost" aria-label="More" data-testid="mail-more-menu"><MoreHorizontal /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => void refresh()} disabled={syncing || !accounts.length} data-testid="mail-refresh"><RefreshCw /> {syncing ? 'Checking' : 'Refresh'}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setManage(true)} data-testid="mail-accounts"><Settings2 /> Accounts</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setManageCategories(true)} data-testid="mail-categories"><Tag /> Categories</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
  const isReading = selected !== null
  /** the one pane a phone shows */
  const phonePane = showFolders ? 'folders' : isReading ? 'reader' : 'list'
  const ticked = items.filter((m) => checked.has(m.id))
  const allTicked = items.length > 0 && ticked.length === items.length
  const tick = (id: string, on: boolean) => setChecked((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n })
  const emptyText = reading ? 'Reading this folder from the server...'
    : q || unread || category ? 'Nothing matches.'
      : place.kind === 'view'
        ? place.view === 'sent' ? 'No sent mail yet.'
          : place.view === 'important' ? 'No important conversation yet. Open a mail and give it a category such as Lead or Partnership.'
            : place.view === 'starred' ? 'No starred mail.'
              : 'No mail here yet. Refresh to check now.'
        : place.folderKind === 'junk' ? 'Spam is empty.' : place.folderKind === 'trash' ? 'Trash is empty.' : 'This folder is empty.'
  const onAction = (ids: string[], a: Action) => {
    // in Trash, deleting is for good: asked first
    if (a === 'delete') { setForGood(ids); return }
    void act(ids, a)
  }

  return (
    <div data-testid="mail-page" className="flex h-full min-h-0 flex-col">
      <PageHeader
        title="Mail" icon={Mail}
        subtitle={accounts.length ? `${accounts.length} mailbox${accounts.length === 1 ? '' : 'es'}${totalUnread ? `, ${totalUnread} unread` : ''}` : 'All your mailboxes in one place'}
        actions={actions} barActions={barActions}
        {...(bar && (isReading || showFolders) ? { onBack: () => { setSelected(null); setShowFolders(false) }, backLabel: isReading ? 'Back to the list' : 'Back' } : {})}
      />

      {accounts.length === 0 ? (
        <Empty
          icon={Inbox} title="No mailbox yet"
          description="Add your mailboxes (your own domain on StackCP, Gmail, Outlook.com or Microsoft 365, Yahoo, Zoho, iCloud or any other) and read and answer all of them here. Received and sent mail, also what you send from your phone."
          action={<Button onClick={() => setManage(true)} data-testid="mail-add-first">Add a mailbox</Button>}
        />
      ) : (
        <>
          {accounts.some((a) => a.lastError) && !isReading && (
            <div className="mb-3 grid gap-1 rounded-xl border border-border bg-card px-3 py-2 text-xs" role="status" data-testid="mail-account-problems">
              {accounts.filter((a) => a.lastError).map((a) => (
                <p key={a.id} className="flex items-start gap-2"><TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-600" aria-hidden /><span><b className="font-medium">{a.label}:</b> <span className="text-muted-foreground">{a.lastError}</span></span></p>
              ))}
            </div>
          )}

          <div
            className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] overflow-hidden rounded-xl border border-border bg-card max-sm:min-h-[60vh] sm:h-[calc(100dvh-13rem)] sm:min-h-[440px] sm:grid-cols-[13rem_minmax(0,1fr)] xl:grid-cols-[14rem_minmax(19rem,25rem)_minmax(0,1fr)]"
            data-testid="mail-panes" data-pane={phonePane}
          >
            <aside className={cn('min-h-0 border-border sm:flex sm:flex-col sm:border-r', phonePane === 'folders' ? 'flex flex-col' : 'max-sm:hidden')}>
              <FolderPane accounts={accounts} folders={folders} place={place} totalUnread={totalUnread} onPlace={choose} onReload={(id) => void loadFolders(id, true)} />
            </aside>

            <section aria-label={`${placeName}: messages`} className={cn('flex min-h-0 flex-col border-border xl:border-r', phonePane !== 'list' && 'max-sm:hidden', isReading && 'sm:max-xl:hidden')}>
              <div className="grid gap-2 border-b border-border px-3 py-2.5">
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => setShowFolders(true)} className={cn('flex min-w-0 items-center gap-1 rounded text-left sm:pointer-events-none', quietFocus)} aria-label={`${placeName}. Show the folders`} data-testid="mail-place">
                    {placeAccount && <span className={cn('size-2 shrink-0 rounded-full', accountPaint(accounts, placeAccount.id).dot)} aria-hidden />}
                    <span className="truncate text-sm font-semibold">{placeName}</span>
                    {placeAccount && <span className="truncate text-xs text-muted-foreground">{placeAccount.label}</span>}
                    <ChevronDown className="size-3.5 shrink-0 text-muted-foreground sm:hidden" aria-hidden />
                  </button>
                  <span className="ml-auto flex shrink-0 items-center gap-1">
                    <Button
                      variant="ghost" size="sm" className={cn('h-7 px-2 text-xs', unread ? 'text-foreground' : 'text-muted-foreground')} aria-pressed={unread}
                      onClick={() => setUnread((v) => !v)} data-testid="mail-unread-only"
                    >
                      Unread
                    </Button>
                    {categories.length > 0 && (
                      <Select value={category || 'any'} onValueChange={(v) => { setCategory(v === 'any' ? '' : v); setSelected(null) }}>
                        <SelectTrigger size="sm" className="h-7 w-auto max-w-36 border-0 px-2 text-xs text-muted-foreground shadow-none" aria-label="Category" data-testid="mail-category-filter"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="any">Any category</SelectItem>
                          {categories.map((c) => <SelectItem key={c.id} value={c.id}><span className="flex items-center gap-2"><ColorDot color={c.color} />{c.name}</span></SelectItem>)}
                        </SelectContent>
                      </Select>
                    )}
                  </span>
                </div>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                  <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search subject, people and text" aria-label="Search mail" className="h-8 pl-8 text-[13px]" data-testid="mail-search" />
                </div>
              </div>
              {error && <p className="border-b border-border px-3 py-2 text-xs text-destructive" role="alert">{error}</p>}
              {items.length > 0 && (
                <div className="flex min-h-9 flex-wrap items-center gap-1 border-b border-border px-3 py-1" data-testid="mail-bulk">
                  <Checkbox
                    checked={allTicked ? true : ticked.length ? 'indeterminate' : false} aria-label="Tick all shown"
                    onCheckedChange={(v) => setChecked(v === true ? new Set(items.map((m) => m.id)) : new Set())} data-testid="mail-tick-all"
                  />
                  {ticked.length === 0 ? (
                    <span className="ml-2 text-xs text-muted-foreground">{items.length}{next ? '+' : ''} shown</span>
                  ) : (
                    <>
                      <span className="ml-2 mr-1 text-xs font-medium" data-testid="mail-ticked">{ticked.length} ticked</span>
                      <ActionButtons
                        many folder={place.kind === 'folder' ? place.key : ticked.every((m) => m.folder === 'sent') ? 'sent' : 'inbox'} kind={kind}
                        seen={ticked.every((m) => m.seen)} flagged={ticked.every((m) => m.flagged)}
                        onAction={(a) => onAction(ticked.map((m) => m.id), a)}
                      />
                    </>
                  )}
                </div>
              )}
              <div className="min-h-0 flex-1 overflow-y-auto" data-testid="mail-list" aria-busy={reading}>
                {items.length === 0 ? (
                  <p className="p-8 text-center text-sm text-muted-foreground" role="status">{emptyText}</p>
                ) : (
                  <ul>
                    {items.map((m) => {
                      const acct = accounts.find((a) => a.id === m.accountId)
                      const tint = accountPaint(accounts, m.accountId)
                      const person = m.folder === 'sent' || kind === 'drafts' ? `To: ${m.to.map(who).join(', ') || '(nobody)'}` : who(m.from) || '(unknown sender)'
                      const cats = (m.categories ?? []).map((c) => catById.get(c)).filter((c): c is Category => !!c)
                      const showFolder = place.kind === 'view' && m.folder !== 'inbox' && !(place.view === 'sent' && m.folder === 'sent')
                      return (
                        <li key={m.id} className={cn('group relative flex border-b border-border/70', selected === m.id ? 'bg-muted' : checked.has(m.id) && 'bg-muted/50')} data-testid="mail-row" data-account-color={acct?.color ?? ''}>
                          <span className={cn('flex items-start pl-2.5 pt-3 transition-opacity motion-reduce:transition-none', ticked.length ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100 max-md:opacity-100')}>
                            <Checkbox checked={checked.has(m.id)} onCheckedChange={(v) => tick(m.id, v === true)} aria-label={`Tick ${m.subject || 'message'}`} data-testid="mail-tick" />
                          </span>
                          <button
                            type="button" onClick={() => setSelected(m.id)} data-testid="mail-item" data-id={m.id} data-seen={m.seen ? '1' : '0'} aria-current={selected === m.id ? 'true' : undefined}
                            className={cn('flex min-w-0 flex-1 flex-col gap-0.5 px-2.5 py-2.5 text-left transition-colors hover:bg-muted/60 motion-reduce:transition-none', quietFocus, 'focus-visible:ring-inset')}
                          >
                            <span className="flex items-center gap-2">
                              <span className={cn('size-1.5 shrink-0 rounded-full', m.seen ? 'bg-transparent' : 'bg-primary')} aria-label={m.seen ? undefined : 'Unread'} />
                              <span className={cn('min-w-0 flex-1 truncate text-[13px]', !m.seen ? 'font-semibold' : 'text-foreground/85')}>{person}</span>
                              {m.flagged && <Star className="size-3.5 shrink-0 fill-amber-400 text-amber-500" aria-label="Starred" />}
                              {m.hasNote && <StickyNote className="size-3.5 shrink-0 text-muted-foreground" aria-label="Has a note" />}
                              {m.hasAttachments && <Paperclip className="size-3.5 shrink-0 text-muted-foreground" aria-label="Has attachments" />}
                              <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{when(m.date)}</span>
                            </span>
                            <span className={cn('truncate pl-3.5 text-[13px]', !m.seen ? 'font-medium' : 'text-foreground/85')}>{m.subject || '(no subject)'}</span>
                            <span className="flex items-center gap-2 pl-3.5">
                              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{m.snippet}</span>
                              {cats.map((c) => <CategoryChip key={c.id} c={c} />)}
                              {place.kind === 'view' && (
                                <span className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground" data-testid="mail-item-account">
                                  <span className={cn('size-1.5 rounded-full', tint.dot)} aria-hidden />{acct?.label ?? 'removed'}{showFolder ? ` · ${folderLabel(m.folder).toLowerCase()}` : ''}
                                </span>
                              )}
                            </span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
                {next && <div className="p-2 text-center"><Button variant="ghost" size="sm" onClick={() => void more()} data-testid="mail-more">Show older</Button></div>}
              </div>
            </section>

            <section aria-label="Message" className={cn('min-h-0', phonePane !== 'reader' && 'max-sm:hidden', !isReading && 'sm:max-xl:hidden')}>
              {selected ? (
                <Reader
                  key={selected} id={selected} accounts={accounts} categories={categories} kind={place.kind === 'folder' ? place.folderKind : undefined} onRead={onRead}
                  onBack={() => setSelected(null)}
                  onCompose={(c) => setCompose(c)}
                  onAction={(id, a) => {
                    if (a === 'unseen') setSelected(null)
                    onAction([id], a)
                  }}
                  onThread={onThread}
                  onManageCategories={() => setManageCategories(true)}
                />
              ) : (
                <div className="hidden h-full flex-col items-center justify-center gap-2 text-sm text-muted-foreground xl:flex">
                  <Mail className="size-6 opacity-40" aria-hidden />
                  Choose a message to read it.
                </div>
              )}
            </section>
          </div>
        </>
      )}

      {undo && (
        <div className="fixed bottom-5 left-1/2 z-[400] flex -translate-x-1/2 items-center gap-3 rounded-xl border border-border bg-card px-3 py-2 text-sm shadow-lg" role="status" data-testid="mail-undo-bar">
          <span>{undo.text}</span>
          <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => void runUndo()} data-testid="mail-undo"><Undo2 /> Undo</Button>
          <button type="button" className={cn('rounded p-0.5 text-muted-foreground hover:text-foreground', quietFocus)} aria-label="Dismiss" onClick={() => setUndo(null)}><X className="size-4" /></button>
        </div>
      )}
      <ConfirmDialog
        open={!!forGood} onOpenChange={(o) => { if (!o) setForGood(null) }}
        title={`Delete ${forGood?.length === 1 ? 'this message' : `${forGood?.length ?? 0} messages`} for good?`}
        description={(() => {
          if (kind === 'trash') return 'They are removed from the mail server\'s Trash and cannot be brought back.'
          const names = [...new Set((forGood ?? []).map((id) => accounts.find((a) => a.id === items.find((m) => m.id === id)?.accountId)?.label).filter(Boolean))]
          return `${names.length ? names.join(', ') : 'This mailbox'} has no Trash folder on its mail server. Deleting removes the mail from the server, and it cannot be brought back.`
        })()}
        confirmLabel="Delete for good" onConfirm={() => { const ids = forGood ?? []; setForGood(null); return act(ids, 'delete', true) }}
      />
      {compose && (
        <ComposeDialog
          start={compose} accounts={accounts} onClose={() => setCompose(null)}
          onSent={() => { setCompose(null); setTimeout(() => { void load(); void loadAccounts() }, 1500) }}
        />
      )}
      <AccountsDialog
        open={manage} onOpenChange={setManage} accounts={accounts} presets={presets}
        onChanged={() => { foldersAsked.current.clear(); void loadAccounts(); void load() }}
      />
      <CategoriesDialog open={manageCategories} onOpenChange={setManageCategories} categories={categories} onChanged={() => { void loadCategories(); void load() }} />
    </div>
  )
}

/** the actions of one message (the reader) or of the ticked ones (the bar above the list) */
function ActionButtons({ folder, kind, seen, flagged, many, onAction }: { folder: string; kind?: FolderKind; seen: boolean; flagged: boolean; many?: boolean; onAction(a: Action): void }) {
  const b = (a: Action, label: string, Icon: typeof Archive, testId: string, extra?: string) => (
    <Button key={a} variant="ghost" size="icon-sm" title={label} aria-label={label} onClick={() => onAction(a)} data-testid={`mail-act-${testId}`} className={extra}><Icon /></Button>
  )
  const inTrash = kind === 'trash'
  return (
    <span className="flex items-center gap-0.5" data-testid={many ? 'mail-bulk-actions' : 'mail-reader-actions'}>
      {folder !== 'junk' && kind !== 'archive' && !inTrash && b('archive', 'Archive', Archive, 'archive')}
      {inTrash ? b('delete', 'Delete for good', Trash2, 'delete') : b('trash', 'Delete (to Trash)', Trash2, 'trash')}
      {folder === 'junk' ? b('notjunk', 'Not spam (back to the Inbox)', ShieldCheck, 'notjunk') : folder === 'inbox' && b('junk', 'Mark as spam', ShieldAlert, 'junk')}
      {flagged ? b('unflag', 'Remove the star', Star, 'unflag', '[&_svg]:fill-amber-400 [&_svg]:text-amber-500') : b('flag', 'Star', Star, 'flag')}
      {seen ? b('unseen', 'Mark as unread', MailOpen, 'unseen') : b('seen', 'Mark as read', MailCheck, 'seen')}
    </span>
  )
}

/* ------------------------------------------------------------------ reading */

function Reader({ id, accounts, categories, kind, onRead, onBack, onCompose, onAction, onThread, onManageCategories }: {
  id: string; accounts: MailAccount[]; categories: Category[]; kind?: FolderKind; onRead(id: string): void; onBack(): void; onCompose(c: ComposeStart): void
  onAction(id: string, a: Action): void; onThread(): void; onManageCategories(): void
}) {
  const [m, setM] = useState<Message | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    getMessage(id).then((x) => { if (live) { setM(x); onRead(id) } }, (e) => { if (live) setError(errMsg(e)) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])
  if (error) return <div className="p-5 text-sm text-destructive" role="alert">{error}</div>
  if (!m) return <div className="p-5 text-sm text-muted-foreground" role="status">Opening...</div>
  const acct = accounts.find((a) => a.id === m.accountId)
  const mine = new Set(accounts.map((a) => a.email.toLowerCase()))
  const replyTarget = m.folder === 'sent' ? m.to : m.replyTo.length ? m.replyTo : [m.from]
  const quoted = `\n\nOn ${new Date(m.date).toLocaleString()}, ${who(m.from)} wrote:\n${m.text.split(/\r?\n/).map((l) => `> ${l}`).join('\n')}`
  const reSubject = /^re:/i.test(m.subject) ? m.subject : `Re: ${m.subject}`
  const reply = (all: boolean, ai = false) => onCompose({
    accountId: m.accountId, replyTo: m.id, ai, subject: reSubject, text: quoted,
    to: replyTarget.map((a) => a.address).filter(Boolean),
    cc: all ? [...m.to, ...m.cc].map((a) => a.address).filter((a) => a && !mine.has(a.toLowerCase()) && !replyTarget.some((r) => r.address === a)) : [],
  })
  const forward = () => onCompose({
    accountId: m.accountId, subject: /^fwd?:/i.test(m.subject) ? m.subject : `Fwd: ${m.subject}`,
    text: `\n\n---------- Forwarded message ----------\nFrom: ${addrList([m.from])}\nDate: ${new Date(m.date).toLocaleString()}\nSubject: ${m.subject}\nTo: ${addrList(m.to)}\n\n${m.text}`,
  })
  const tint = accountPaint(accounts, m.accountId)
  const doAction = (a: Action) => {
    if (a === 'flag' || a === 'unflag') setM({ ...m, flagged: a === 'flag' })
    onAction(m.id, a)
  }
  return (
    <article className="flex h-full min-h-[420px] flex-col overflow-hidden" data-testid="mail-reader">
      <header className="border-b border-border px-5 py-4">
        <div className="mb-2 flex flex-wrap items-start gap-2">
          <Button variant="ghost" size="icon-sm" className="max-sm:hidden xl:hidden" onClick={onBack} aria-label="Back to the list"><ArrowLeft /></Button>
          <h2 className="min-w-0 flex-1 basis-48 text-[17px] font-semibold leading-snug tracking-[-0.01em]" data-testid="mail-reader-subject">{m.subject || '(no subject)'}</h2>
          <div className="flex shrink-0 flex-wrap items-center gap-0.5">
            <Button variant="ghost" size="icon-sm" title="Reply" aria-label="Reply" onClick={() => reply(false)} data-testid="mail-reply"><Reply /></Button>
            <Button variant="ghost" size="icon-sm" title="Reply all" aria-label="Reply all" onClick={() => reply(true)} data-testid="mail-reply-all"><ReplyAll /></Button>
            <Button variant="ghost" size="icon-sm" title="Reply with an AI draft" aria-label="Reply with an AI draft" onClick={() => reply(false, true)} data-testid="mail-reply-ai"><Sparkles /></Button>
            <Button variant="ghost" size="icon-sm" title="Forward" aria-label="Forward" onClick={forward} data-testid="mail-forward"><Forward /></Button>
            <span className="mx-1 h-4 w-px bg-border" aria-hidden />
            <ActionButtons folder={m.folder} kind={kind} seen flagged={m.flagged} onAction={doAction} />
          </div>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
          <dt className="text-muted-foreground">From</dt><dd className="truncate" data-testid="mail-reader-from">{addrList([m.from])}</dd>
          <dt className="text-muted-foreground">To</dt><dd className="truncate">{addrList(m.to) || '-'}</dd>
          {m.cc.length > 0 && <><dt className="text-muted-foreground">Cc</dt><dd className="truncate">{addrList(m.cc)}</dd></>}
          <dt className="text-muted-foreground">Date</dt><dd>{new Date(m.date).toLocaleString()}</dd>
          <dt className="text-muted-foreground">Mailbox</dt>
          <dd className="flex items-center gap-1.5" data-testid="mail-reader-mailbox">
            <span className={cn('inline-flex items-center gap-1.5 rounded px-1.5 py-px font-medium', tint.chip)}><span className={cn('size-1.5 rounded-full', tint.dot)} />{acct?.label ?? 'removed'}</span>
            <span className="text-muted-foreground">{acct ? acct.email : ''}, {folderLabel(m.folder)}</span>
          </dd>
        </dl>
        <ThreadPanel m={m} categories={categories} onChanged={(t) => { setM({ ...m, ...t }); onThread() }} onManage={onManageCategories} />
        {m.remoteImages > 0 && <p className="mt-2 text-xs text-muted-foreground">{m.remoteImages} image{m.remoteImages === 1 ? '' : 's'} from the internet {m.remoteImages === 1 ? 'is' : 'are'} not shown (they can tell the sender that you opened the mail).</p>}
      </header>
      {m.attachments.length > 0 && (
        <ul className="flex flex-wrap gap-2 border-b border-border px-4 py-2" data-testid="mail-attachments">
          {m.attachments.map((a) => (
            <li key={a.index}>
              <a href={attachmentAddress(m.id, a.index)} download={a.fileName} className="flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs hover:bg-muted" data-testid="mail-attachment">
                <Paperclip className="size-3.5 text-muted-foreground" />{a.fileName}<span className="text-muted-foreground">{sizeText(a.size)}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      <MailBody id={m.id} />
    </article>
  )
}

/**
 * The conversation's categories (Lead, Partnership, ...) and a short private note. Kept in PA Studio only, for the whole
 * conversation: every mail of it, in every mailbox and in Sent, shows them.
 */
function ThreadPanel({ m, categories, onChanged, onManage }: {
  m: Message; categories: Category[]; onChanged(t: { categories: string[]; note: string }): void; onManage(): void
}) {
  const { toast } = useToast()
  const [editing, setEditing] = useState(false)
  const [note, setNote] = useState(m.note)
  const [busy, setBusy] = useState(false)
  const mine = m.categories.map((c) => categories.find((x) => x.id === c)).filter((c): c is Category => !!c)
  const save = async (change: { categories?: string[]; note?: string }) => {
    setBusy(true)
    try {
      const t = await putThread(m.id, change)
      onChanged({ categories: t.categories, note: t.note })
      return true
    } catch (e) {
      toast(errMsg(e), 'error')
      return false
    } finally {
      setBusy(false)
    }
  }
  const toggle = (id: string) => void save({ categories: m.categories.includes(id) ? m.categories.filter((c) => c !== id) : [...m.categories, id] })
  return (
    <div className="mt-2 grid gap-1.5" data-testid="mail-thread">
      <div className="flex flex-wrap items-center gap-1.5">
        {mine.map((c) => <CategoryChip key={c.id} c={c} onRemove={() => toggle(c.id)} />)}
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="sm" className="h-6 px-1.5 text-xs text-muted-foreground" disabled={busy} data-testid="mail-thread-categorize"><Tag className="size-3.5" />{mine.length ? 'Change' : 'Categorize'}</Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-60 p-1" data-testid="mail-thread-categories">
            {categories.length === 0 && <p className="px-2 py-1.5 text-xs text-muted-foreground">No categories yet.</p>}
            {categories.map((c) => (
              <label key={c.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted">
                <Checkbox checked={m.categories.includes(c.id)} onCheckedChange={() => toggle(c.id)} data-testid="mail-thread-category" data-name={c.name} />
                <ColorDot color={c.color} /><span className="min-w-0 flex-1 truncate">{c.name}</span>
                {c.important && <span className="text-[10px] uppercase tracking-wide text-muted-foreground">important</span>}
              </label>
            ))}
            <div className="mt-1 border-t border-border pt-1"><button type="button" className="w-full rounded px-2 py-1.5 text-left text-xs text-muted-foreground hover:bg-muted" onClick={onManage}>Manage categories</button></div>
          </PopoverContent>
        </Popover>
        {!m.note && !editing && (
          <Button variant="ghost" size="sm" className="h-6 px-1.5 text-xs text-muted-foreground" onClick={() => { setNote(''); setEditing(true) }} data-testid="mail-thread-add-note"><StickyNote className="size-3.5" />Add a note</Button>
        )}
      </div>
      {editing ? (
        <div className="grid gap-1.5">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={2000} placeholder="For example: follow up Monday" aria-label="Note on this conversation" className="min-h-0 text-xs" autoFocus data-testid="mail-thread-note-input" />
          <div className="flex gap-1">
            <Button size="sm" className="h-7" disabled={busy} onClick={() => void save({ note }).then((ok) => { if (ok) setEditing(false) })} data-testid="mail-thread-note-save">Save note</Button>
            <Button size="sm" variant="ghost" className="h-7" disabled={busy} onClick={() => { setEditing(false); setNote(m.note) }}>Cancel</Button>
          </div>
        </div>
      ) : m.note ? (
        <button type="button" className="flex items-start gap-2 rounded-md bg-muted px-2.5 py-1.5 text-left text-xs hover:bg-muted/70" title="Change the note" onClick={() => { setNote(m.note); setEditing(true) }} data-testid="mail-thread-note">
          <StickyNote className="mt-px size-3.5 shrink-0 text-muted-foreground" /><span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{m.note}</span>
        </button>
      ) : null}
    </div>
  )
}

/** the same rules as the page's own header (server/core/mail/index.ts), repeated inside the page because srcdoc has no header */
const BODY_POLICY = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'"

/**
 * The mail's own page: no script, nothing fetched from the internet, links open in the browser. Some browsers (Claude's
 * in-app browser among them) show nothing in a sandboxed frame without an origin, so the frame keeps this origin
 * (allow-same-origin) and gets the page through srcdoc. That is safe only because scripts stay off: never add
 * allow-scripts next to allow-same-origin. The server's sanitizer and BODY_POLICY keep scripts out as well.
 */
function MailBody({ id }: { id: string }) {
  const [doc, setDoc] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    setDoc(null); setFailed(false)
    fetch(htmlAddress(id), { credentials: 'same-origin', referrerPolicy: 'no-referrer' })
      .then(async (r) => { if (!r.ok) throw new Error(String(r.status)); return r.text() })
      .then((html) => {
        if (!live) return
        const meta = `<meta http-equiv="Content-Security-Policy" content="${BODY_POLICY}">`
        setDoc(/<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (h) => h + meta) : meta + html)
      })
      .catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [id])
  if (failed) return <p className="p-4 text-sm text-muted-foreground" data-testid="mail-body-failed">This message could not be shown. Try Refresh.</p>
  return (
    <iframe
      title="Message" srcDoc={doc ?? ''} sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer"
      className="min-h-[360px] w-full flex-1 border-0 bg-white" data-testid="mail-body"
    />
  )
}

/* ------------------------------------------------------------------ writing */

/** ai: open a reply with an AI draft already being written */
interface ComposeStart { accountId?: string; to?: string[]; cc?: string[]; subject?: string; text?: string; replyTo?: string; ai?: boolean }

function ComposeDialog({ start, accounts, onClose, onSent }: { start: ComposeStart; accounts: MailAccount[]; onClose(): void; onSent(): void }) {
  const { toast } = useToast()
  const [from, setFrom] = useState(start.accountId ?? accounts[0]?.id ?? '')
  const [to, setTo] = useState((start.to ?? []).join(', '))
  const [cc, setCc] = useState((start.cc ?? []).join(', '))
  const [bcc, setBcc] = useState('')
  const [showBcc, setShowBcc] = useState(false)
  const [subject, setSubject] = useState(start.subject ?? '')
  const [text, setText] = useState(start.text ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const body = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { if (start.replyTo) setTimeout(() => { body.current?.focus(); body.current?.setSelectionRange(0, 0) }, 50) }, [start.replyTo])
  // AI drafts: the quoted original (or forwarded mail) below the person's own text is kept as it is and never rewritten
  const [ask, setAsk] = useState('')
  const [aiBusy, setAiBusy] = useState('')
  const [aiNote, setAiNote] = useState<{ problem: string; setup: boolean } | null>(null)
  const [undo, setUndo] = useState<{ subject: string; text: string } | null>(null)
  const tail = start.text && /^\n\n(On .+ wrote:|-{5,} Forwarded message)/.test(start.text) ? start.text : ''
  const ownPart = (t: string): string => (tail && t.endsWith(tail) ? t.slice(0, t.length - tail.length) : t)
  const draft = async (mode: 'reply' | 'compose' | 'improve', instruction: string) => {
    setAiBusy(mode)
    setAiNote(null)
    try {
      const mine = ownPart(text)
      const r = await aiDraft({ mode, instruction, text: mine, subject, accountId: from, ...(mode === 'reply' ? { messageId: start.replyTo } : {}) })
      if (!r.ok) {
        setAiNote({ problem: r.problem, setup: r.setup })
        return
      }
      setUndo({ subject, text })
      if (r.subject && (mode === 'compose' && !subject.trim())) setSubject(r.subject)
      setText(tail && text.endsWith(tail) ? r.text.trimEnd() + tail : r.text)
    } catch (err) {
      setAiNote({ problem: errMsg(err), setup: false })
    } finally {
      setAiBusy('')
    }
  }
  const started = useRef(false)
  useEffect(() => {
    if (!start.ai || !start.replyTo || started.current) return
    started.current = true
    void draft('reply', '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const hasOwnText = !!ownPart(text).trim()
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const r = await sendMail({ accountId: from, to: splitAddresses(to), cc: splitAddresses(cc), bcc: splitAddresses(bcc), subject, text, ...(start.replyTo ? { replyTo: start.replyTo } : {}) })
      if (r.problem) toast(r.problem, 'error')
      else toast('Sent.')
      onSent()
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose() }}>
      <DialogContent className="sm:max-w-2xl" data-testid="mail-compose-dialog">
        <form onSubmit={(e) => void submit(e)} className="grid gap-3">
          <DialogHeader>
            <DialogTitle>{start.replyTo ? 'Reply' : 'New mail'}</DialogTitle>
            <DialogDescription className="sr-only">Write and send a message from one of your mailboxes.</DialogDescription>
          </DialogHeader>
          <Field label="From">
            <Select value={from} onValueChange={setFrom}>
              <SelectTrigger aria-label="From" data-testid="mail-compose-from"><SelectValue /></SelectTrigger>
              <SelectContent>{accounts.map((a) => <SelectItem key={a.id} value={a.id}><span className="flex items-center gap-2"><span className={cn('size-2 shrink-0 rounded-full', accountPaint(accounts, a.id).dot)} aria-hidden />{a.fromName ? `${a.fromName} <${a.email}>` : a.email}</span></SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field label="To"><Input value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@example.com, ..." data-testid="mail-compose-to" autoFocus={!start.replyTo} /></Field>
          <Field label="Cc"><Input value={cc} onChange={(e) => setCc(e.target.value)} data-testid="mail-compose-cc" /></Field>
          {showBcc ? <Field label="Bcc"><Input value={bcc} onChange={(e) => setBcc(e.target.value)} data-testid="mail-compose-bcc" /></Field>
            : <button type="button" className="justify-self-start text-xs text-muted-foreground underline-offset-2 hover:underline" onClick={() => setShowBcc(true)}>Add Bcc</button>}
          <Field label="Subject"><Input value={subject} onChange={(e) => setSubject(e.target.value)} data-testid="mail-compose-subject" /></Field>
          <div className="grid gap-1.5 rounded-lg border border-border bg-muted/40 p-2" data-testid="mail-ai">
            <div className="flex items-center gap-2">
              <Sparkles className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <Input
                value={ask} onChange={(e) => setAsk(e.target.value)} maxLength={500} className="h-8 bg-background"
                placeholder={start.replyTo ? 'How to answer, for example: decline politely, in Hindi' : 'What should the mail say?'}
                aria-label="Instruction for the AI draft" data-testid="mail-ai-instruction"
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (!aiBusy && (start.replyTo || ask.trim())) void draft(start.replyTo ? 'reply' : 'compose', ask) } }}
              />
              <Button type="button" size="sm" variant="secondary" disabled={!!aiBusy || (!start.replyTo && !ask.trim())} onClick={() => void draft(start.replyTo ? 'reply' : 'compose', ask)} data-testid="mail-ai-draft">
                {aiBusy === 'reply' || aiBusy === 'compose' ? 'Writing...' : start.replyTo ? 'Draft reply' : 'Draft with AI'}
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-1 text-xs">
              <span className="mr-1 text-muted-foreground">Improve my text:</span>
              {[['Shorter', 'Make it shorter.'], ['More formal', 'Make it more formal and polite.'], ['Fix grammar', 'Fix grammar and spelling, keep the tone.']].map(([label, instruction]) => (
                <Button key={label} type="button" size="sm" variant="ghost" className="h-6 px-2 text-xs" disabled={!!aiBusy || !hasOwnText} onClick={() => void draft('improve', ask.trim() ? `${instruction} ${ask.trim()}` : instruction!)} data-testid={`mail-ai-improve-${label!.split(' ')[0]!.toLowerCase()}`}>{label}</Button>
              ))}
              {aiBusy === 'improve' && <span className="text-muted-foreground">Writing...</span>}
              {undo && !aiBusy && <Button type="button" size="sm" variant="ghost" className="ml-auto h-6 px-2 text-xs" onClick={() => { setSubject(undo.subject); setText(undo.text); setUndo(null) }} data-testid="mail-ai-undo"><Undo2 /> Undo</Button>}
            </div>
            {aiNote && (
              <p className="text-xs text-muted-foreground" data-testid="mail-ai-note">
                {aiNote.problem}{' '}
                {aiNote.setup && <button type="button" className="font-medium text-foreground underline-offset-2 hover:underline" onClick={() => { onClose(); go({ page: 'u', id: 'assistant' }) }} data-testid="mail-ai-setup">Open Assistant</button>}
              </p>
            )}
            <p className="text-[11px] text-muted-foreground">The draft only fills this box. Read it and change it before you press Send.</p>
          </div>
          <Textarea ref={body} value={text} onChange={(e) => setText(e.target.value)} rows={12} aria-label="Message" className="font-sans" data-testid="mail-compose-text" readOnly={!!aiBusy} />
          {error && <p className="text-xs text-destructive" data-testid="mail-compose-error">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy || !!aiBusy || !from || !to.trim()} data-testid="mail-send"><Send /> {busy ? 'Sending' : 'Send'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/* ------------------------------------------------------------------ categories */

/** PA Studio's categories: a name, a colour, and whether its conversations are in the Important view */
function CategoriesDialog({ open, onOpenChange, categories, onChanged }: { open: boolean; onOpenChange(o: boolean): void; categories: Category[]; onChanged(): void }) {
  const { toast } = useToast()
  const [name, setName] = useState('')
  const [color, setColor] = useState<PaletteKey>('sky')
  const [important, setImportant] = useState(true)
  const [removing, setRemoving] = useState<Category | null>(null)
  const [names, setNames] = useState<Record<string, string>>({})
  const call = async (f: () => Promise<unknown>) => {
    try {
      await f()
      onChanged()
      return true
    } catch (e) {
      toast(errMsg(e), 'error')
      return false
    }
  }
  const patch = (c: Category, change: Partial<Pick<Category, 'name' | 'color' | 'important'>>) => call(() => idCall('PATCH', `/mail/categories/${encodeURIComponent(c.id)}`, change))
  const add = async (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    if (await call(() => idCall('POST', '/mail/categories', { name: name.trim(), color, important }))) {
      setName('')
      setColor(PALETTE_KEYS.find((k) => !categories.some((c) => c.color === k) && k !== color) ?? 'sky')
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg" data-testid="mail-categories-dialog" onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Categories</DialogTitle>
          <DialogDescription>Mark a conversation as a lead, a partnership or anything else. Kept in PA Studio only, never on the mail server. Important ones are listed under Important.</DialogDescription>
        </DialogHeader>
        <ul className="grid gap-2">
          {categories.map((c) => (
            <li key={c.id} className="grid gap-2 rounded-lg border border-border px-3 py-2" data-testid="mail-category-row" data-name={c.name}>
              <div className="flex items-center gap-2">
                <ColorDot color={c.color} />
                <Input
                  value={names[c.id] ?? c.name} maxLength={40} aria-label="Name" className="h-8 flex-1"
                  onChange={(e) => setNames((n) => ({ ...n, [c.id]: e.target.value }))}
                  onBlur={() => { const v = (names[c.id] ?? c.name).trim(); if (v && v !== c.name) void patch(c, { name: v }); else setNames((n) => { const { [c.id]: _x, ...rest } = n; return rest }) }}
                />
                <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Switch checked={c.important} onCheckedChange={(v) => void patch(c, { important: v })} aria-label={`${c.name} is important`} data-testid="mail-category-important" /> Important
                </label>
                <Button variant="ghost" size="icon-sm" aria-label={`Delete ${c.name}`} title="Delete" onClick={() => setRemoving(c)}><Trash2 /></Button>
              </div>
              <div className="flex items-center gap-2">
                <ColorPicker value={c.color} onChange={(k) => void patch(c, { color: k })} label={`Colour of ${c.name}`} testId="mail-category-color" />
                {c.threads ? <span className="ml-auto text-[11px] text-muted-foreground">{c.threads} conversation{c.threads === 1 ? '' : 's'}</span> : null}
              </div>
            </li>
          ))}
        </ul>
        <form onSubmit={(e) => void add(e)} className="grid gap-2 rounded-lg border border-dashed border-border px-3 py-2" data-testid="mail-category-new">
          <div className="flex items-center gap-2">
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="New category, for example Vendor" aria-label="New category" className="h-8 flex-1" data-testid="mail-category-name" />
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground"><Switch checked={important} onCheckedChange={setImportant} aria-label="Important" /> Important</label>
            <Button type="submit" size="sm" disabled={!name.trim()} data-testid="mail-category-add">Add</Button>
          </div>
          <ColorPicker value={color} onChange={setColor} label="Colour of the new category" testId="mail-category-new-color" />
        </form>
        <ConfirmDialog
          open={!!removing} onOpenChange={(o) => { if (!o) setRemoving(null) }}
          title={`Delete the category ${removing?.name ?? ''}?`} description="The conversations lose this category. No mail is deleted."
          onConfirm={() => { const c = removing; setRemoving(null); if (c) void call(() => idCall('DELETE', `/mail/categories/${encodeURIComponent(c.id)}`)) }}
        />
      </DialogContent>
    </Dialog>
  )
}
