/**
 * Mail (PA Studio, #u-mail; D93, docs/plan/personal-mail-spec.md): one list of received and sent mail of every
 * mailbox the person added (own domains on StackCP, Gmail, Yahoo, Zoho, iCloud, any IMAP/SMTP server). The server on
 * this device signs in, syncs INBOX, Sent and Spam, moves and flags mail on the server, sends and cleans HTML
 * (server/core/mail); this page only shows and asks. Categories (Lead, Partnership, ...) and notes stay in PA Studio.
 * A message's HTML is shown in a sandboxed frame served with its own content security policy (no script, no remote
 * images). Passwords are typed here, sent once to the server on this device, sealed there and never shown again.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Archive, ArrowLeft, Forward, Inbox, Mail, MailCheck, MailOpen, Paperclip, PenSquare, RefreshCw, Reply, ReplyAll, Send, Settings2, ShieldAlert, ShieldCheck, Sparkles, Star, StickyNote, Tag, Trash2, TriangleAlert, Undo2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { Switch } from '@/components/ui/switch'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { API_BASE } from '@/platform/http'
import { withEnvironment } from '@/platform/environments'
import { idCall } from '../identityApi'
import { ConfirmDialog, Empty, Field, PageHeader, Segmented, errMsg, usePageBar, useToast } from '../kit'
import { cn } from '@/lib/utils'
import { go } from '@/router'

/* ------------------------------------------------------------------ server calls */

type Security = 'tls' | 'starttls' | 'none'
interface Server { host: string; port: number; security: Security }
interface Preset { key: string; label: string; imap: Server; smtp: Server; sentCopy: 'append' | 'provider'; auth: 'password' | 'oauth2'; help: string; domains?: string[] }
export interface MailAccount {
  id: string; label: string; email: string; fromName: string; preset: string; imap: Server; smtp: Server; username: string; auth: string
  hasPassword: boolean; sentCopy: 'append' | 'provider'; syncEnabled: boolean; lastSyncOn: string | null; lastError: string | null; unread: number; color: string
}
interface Addr { name: string; address: string }
type Role = 'inbox' | 'sent' | 'junk'
interface ListItem {
  id: string; accountId: string; folder: Role; subject: string; from: Addr; to: Addr[]; date: string; seen: boolean; flagged: boolean; answered: boolean; hasAttachments: boolean; snippet: string
  categories?: string[]; hasNote?: boolean
}
interface Message extends ListItem {
  cc: Addr[]; replyTo: Addr[]; messageId: string; text: string; hasHtml: boolean; remoteImages: number; attachments: { index: number; fileName: string; contentType: string; size: number }[]
  threadKey: string; categories: string[]; note: string
}
interface CheckResult { imap: { ok: boolean; problem: string | null; sentFolder: string | null }; smtp: { ok: boolean; problem: string | null } }
/** PA Studio's own labels of a conversation (never written to the mail server) */
interface Category { id: string; name: string; color: string; important: boolean; threads?: number }
/** what the list shows: a folder, or the important / starred conversations of every mailbox */
type View = 'inbox' | 'sent' | 'all' | 'important' | 'starred' | 'junk'
type Action = 'seen' | 'unseen' | 'flag' | 'unflag' | 'trash' | 'junk' | 'notjunk' | 'archive' | 'delete'
interface ActionResult { done: number; undo: string | null; noTrash: string[]; problems: string[] }

const getPresets = () => idCall<{ presets: Preset[] }>('GET', '/mail/presets')
const getAccounts = () => idCall<{ accounts: MailAccount[] }>('GET', '/mail/accounts')
const listMessages = (f: { view: View; account: string; category: string; unread: boolean; q: string; before?: string }) => {
  const folder = f.view === 'important' || f.view === 'starred' ? 'all' : f.view
  const p = new URLSearchParams({ folder, limit: '50' })
  if (f.view === 'important') p.set('important', '1')
  if (f.view === 'starred') p.set('flagged', '1')
  if (f.account) p.set('account', f.account)
  if (f.category) p.set('category', f.category)
  if (f.unread) p.set('unread', '1')
  if (f.q.trim()) p.set('q', f.q.trim())
  if (f.before) p.set('before', f.before)
  return idCall<{ messages: ListItem[]; next: string | null }>('GET', `/mail/messages?${p.toString()}`)
}
const getMessage = (id: string) => idCall<Message>('GET', `/mail/messages/${encodeURIComponent(id)}`)
const mailAction = (ids: string[], action: Action, permanent = false) => idCall<ActionResult>('POST', '/mail/messages/actions', { ids, action, ...(permanent ? { permanent: true } : {}) })
const undoAction = (token: string) => idCall<{ restored: number; problems: string[] }>('POST', '/mail/undo', { token })
const getCategories = () => idCall<{ categories: Category[] }>('GET', '/mail/categories')
const putThread = (id: string, change: { categories?: string[]; note?: string }) => idCall<{ threadKey: string; categories: string[]; note: string }>('PUT', `/mail/messages/${encodeURIComponent(id)}/thread`, change)
const syncNow = (accountId?: string) => idCall<{ results: { accountId: string; ok: boolean; problem: string | null }[] }>('POST', '/mail/sync', accountId ? { accountId } : {})
type AiAnswer = { ok: true; subject?: string; text: string } | { ok: false; setup: boolean; problem: string }
const aiDraft = (b: { mode: 'reply' | 'compose' | 'improve'; messageId?: string; accountId?: string; instruction: string; subject?: string; text: string }) => idCall<AiAnswer>('POST', '/mail/ai', b)
const sendMail = (b: { accountId: string; to: string[]; cc: string[]; bcc: string[]; subject: string; text: string; replyTo?: string }) =>
  idCall<{ messageId: string; copy: 'appended' | 'provider' | 'failed'; problem: string | null }>('POST', '/mail/send', b)
const htmlAddress = (id: string) => withEnvironment(`${API_BASE}/mail/messages/${encodeURIComponent(id)}/html`)
const attachmentAddress = (id: string, index: number) => withEnvironment(`${API_BASE}/mail/messages/${encodeURIComponent(id)}/attachments/${index}`)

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
/**
 * The quiet palette of mailboxes and categories (server/core/mail/ddl.ts MAIL_COLORS), written out whole so Tailwind
 * keeps the classes: a dot, the thin bar on the left of a row, and a chip.
 */
const PALETTE = {
  sky: { dot: 'bg-sky-500', bar: 'border-l-sky-500', chip: 'bg-sky-500/10 text-sky-700 dark:text-sky-300' },
  emerald: { dot: 'bg-emerald-500', bar: 'border-l-emerald-500', chip: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' },
  amber: { dot: 'bg-amber-500', bar: 'border-l-amber-500', chip: 'bg-amber-500/10 text-amber-700 dark:text-amber-300' },
  violet: { dot: 'bg-violet-500', bar: 'border-l-violet-500', chip: 'bg-violet-500/10 text-violet-700 dark:text-violet-300' },
  rose: { dot: 'bg-rose-500', bar: 'border-l-rose-500', chip: 'bg-rose-500/10 text-rose-700 dark:text-rose-300' },
  teal: { dot: 'bg-teal-500', bar: 'border-l-teal-500', chip: 'bg-teal-500/10 text-teal-700 dark:text-teal-300' },
  orange: { dot: 'bg-orange-500', bar: 'border-l-orange-500', chip: 'bg-orange-500/10 text-orange-700 dark:text-orange-300' },
  indigo: { dot: 'bg-indigo-500', bar: 'border-l-indigo-500', chip: 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300' },
} as const
type PaletteKey = keyof typeof PALETTE
const PALETTE_KEYS = Object.keys(PALETTE) as PaletteKey[]
const paint = (c: string | undefined) => PALETTE[(c && c in PALETTE ? c : 'sky') as PaletteKey]
/** a mailbox's colour: the one chosen in Accounts, else one by its place in the list */
const accountPaint = (accounts: MailAccount[], id: string) => {
  const i = accounts.findIndex((a) => a.id === id)
  return paint(accounts[i]?.color || PALETTE_KEYS[Math.max(0, i) % PALETTE_KEYS.length])
}
const firstFreeColor = (accounts: MailAccount[]) => PALETTE_KEYS.find((k) => !accounts.some((a) => a.color === k)) ?? PALETTE_KEYS[accounts.length % PALETTE_KEYS.length]!

function ColorDot({ color, className }: { color: string | undefined; className?: string }) {
  return <span className={cn('size-2 shrink-0 rounded-full', paint(color).dot, className)} aria-hidden />
}

function CategoryChip({ c, onRemove }: { c: Category; onRemove?(): void }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-px text-[11px] font-medium', paint(c.color).chip)} data-testid="mail-category-chip">
      {c.name}
      {onRemove && <button type="button" className="-mr-0.5 rounded opacity-60 hover:opacity-100" aria-label={`Remove ${c.name}`} onClick={onRemove}><X className="size-3" /></button>}
    </span>
  )
}

/** swatches of the palette; the chosen one has a ring */
function ColorPicker({ value, onChange, label, testId }: { value: string; onChange(c: PaletteKey): void; label: string; testId: string }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label={label} data-testid={testId}>
      {PALETTE_KEYS.map((k) => (
        <button
          key={k} type="button" role="radio" aria-checked={value === k} aria-label={k} title={k} onClick={() => onChange(k)} data-color={k}
          className={cn('size-5 rounded-full ring-offset-2 ring-offset-background transition-shadow', PALETTE[k].dot, value === k ? 'ring-2 ring-foreground/60' : 'hover:ring-2 hover:ring-border')}
        />
      ))}
    </div>
  )
}

const MOVED: Partial<Record<Action, string>> = { trash: 'Moved to Trash', junk: 'Moved to Spam', notjunk: 'Moved to the Inbox', archive: 'Archived', delete: 'Deleted for good' }

/* ------------------------------------------------------------------ the page */

export function MailPage() {
  const { toast } = useToast()
  const bar = usePageBar()
  const [accounts, setAccounts] = useState<MailAccount[] | null>(null)
  const [presets, setPresets] = useState<Preset[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [view, setView] = useState<View>('inbox')
  const [account, setAccount] = useState('')
  const [category, setCategory] = useState('')
  const [unread, setUnread] = useState(false)
  const [q, setQ] = useState('')
  const [items, setItems] = useState<ListItem[]>([])
  const [next, setNext] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [syncing, setSyncing] = useState(false)
  const [compose, setCompose] = useState<ComposeStart | null>(null)
  const [manage, setManage] = useState(false)
  const [manageCategories, setManageCategories] = useState(false)
  const [undo, setUndo] = useState<{ token: string; text: string } | null>(null)
  const [forGood, setForGood] = useState<string[] | null>(null)
  const asked = useRef(0)

  const loadAccounts = useCallback(() => getAccounts().then((r) => setAccounts(r.accounts), (e) => setError(errMsg(e))), [])
  const loadCategories = useCallback(() => getCategories().then((r) => setCategories(r.categories), () => {}), [])
  const load = useCallback(() => {
    const n = ++asked.current
    return listMessages({ view, account, category, unread, q }).then(
      (r) => { if (n === asked.current) { setItems(r.messages); setNext(r.next); setError('') } },
      (e) => { if (n === asked.current) setError(errMsg(e)) },
    )
  }, [view, account, category, unread, q])

  useEffect(() => { void loadAccounts(); void loadCategories(); void getPresets().then((r) => setPresets(r.presets), () => {}) }, [loadAccounts, loadCategories])
  useEffect(() => {
    const t = setTimeout(() => void load(), q ? 250 : 0)
    return () => clearTimeout(t)
  }, [q, load])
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

  const refresh = async () => {
    setSyncing(true)
    try {
      const r = await syncNow(account || undefined)
      const bad = r.results.filter((x) => !x.ok)
      if (bad.length) toast(bad.map((b) => b.problem).join(' '), 'error')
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
      const r = await listMessages({ view, account, category, unread, q, before: next })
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
        setItems((l) => (view === 'starred' && action === 'unflag' ? l.filter((m) => !ids.includes(m.id)) : l.map((m) => (ids.includes(m.id) ? { ...m, ...change } : m))))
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

  const onRead = (id: string) => setItems((l) => l.map((m) => (m.id === id ? { ...m, seen: true } : m)))
  // categories and the note belong to the whole conversation: read the list again (other rows of it change too)
  const onThread = () => { void load(); void loadCategories() }
  const totalUnread = (accounts ?? []).reduce((n, a) => n + a.unread, 0)
  const catById = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories])

  if (accounts === null) return <p className="text-sm text-muted-foreground">{error || 'Loading...'}</p>

  const actions = (
    <>
      <Button variant="ghost" size="sm" onClick={() => setManageCategories(true)} data-testid="mail-categories"><Tag /> Categories</Button>
      <Button variant="ghost" size="sm" onClick={() => setManage(true)} data-testid="mail-accounts"><Settings2 /> Accounts</Button>
      <Button variant="outline" size="sm" onClick={() => void refresh()} disabled={syncing || !accounts.length} data-testid="mail-refresh"><RefreshCw className={cn(syncing && 'animate-spin')} /> {syncing ? 'Checking' : 'Refresh'}</Button>
      <Button size="sm" onClick={() => setCompose({})} disabled={!accounts.length} data-testid="mail-compose"><PenSquare /> Write</Button>
    </>
  )
  const reading = selected !== null
  const ticked = items.filter((m) => checked.has(m.id))
  const allTicked = items.length > 0 && ticked.length === items.length
  const tick = (id: string, on: boolean) => setChecked((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n })
  const emptyText = q || unread || category ? 'Nothing matches.'
    : view === 'sent' ? 'No sent mail yet.'
      : view === 'important' ? 'No important conversation yet. Open a mail and give it a category such as Lead or Partnership.'
        : view === 'starred' ? 'No starred mail.'
          : view === 'junk' ? 'Spam is empty.'
            : 'No mail here yet. Refresh to check now.'

  return (
    <div data-testid="mail-page" className="flex h-full min-h-0 flex-col">
      <PageHeader
        title="Mail" icon={Mail}
        subtitle={accounts.length ? `${accounts.length} mailbox${accounts.length === 1 ? '' : 'es'} in one list${totalUnread ? `, ${totalUnread} unread` : ''}` : 'All your mailboxes in one list'}
        actions={actions}
        {...(bar && reading ? { onBack: () => setSelected(null), backLabel: 'Back to the list' } : {})}
      />

      {accounts.length === 0 ? (
        <Empty
          icon={Inbox} title="No mailbox yet"
          description="Add your mailboxes (your own domains on StackCP, Gmail, Yahoo, Zoho, iCloud or any other) and read and answer all of them here. Received and sent mail, also what you send from your phone."
          action={<Button onClick={() => setManage(true)} data-testid="mail-add-first">Add a mailbox</Button>}
        />
      ) : (
        <>
          <div className={cn('mb-3 flex flex-wrap items-center gap-2', bar && reading && 'hidden')}>
            <Segmented<View>
              label="Show" size="sm" value={view} onChange={(v) => { setView(v); setSelected(null) }}
              options={[
                { value: 'inbox', label: 'Inbox' }, { value: 'sent', label: 'Sent' }, { value: 'all', label: 'Both', title: 'Inbox and Sent' },
                { value: 'important', label: 'Important', title: 'Conversations with an important category, in every mailbox' },
                { value: 'starred', label: 'Starred' }, { value: 'junk', label: 'Spam' },
              ]}
            />
            <Select value={account || 'all'} onValueChange={(v) => { setAccount(v === 'all' ? '' : v); setSelected(null) }}>
              <SelectTrigger size="sm" className="w-52" aria-label="Mailbox" data-testid="mail-account-filter"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All mailboxes</SelectItem>
                {accounts.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    <span className="flex items-center gap-2"><span className={cn('size-2 shrink-0 rounded-full', accountPaint(accounts, a.id).dot)} aria-hidden />{a.label}{a.unread ? ` (${a.unread})` : ''}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {categories.length > 0 && (
              <Select value={category || 'any'} onValueChange={(v) => { setCategory(v === 'any' ? '' : v); setSelected(null) }}>
                <SelectTrigger size="sm" className="w-40" aria-label="Category" data-testid="mail-category-filter"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="any">Any category</SelectItem>
                  {categories.map((c) => <SelectItem key={c.id} value={c.id}><span className="flex items-center gap-2"><ColorDot color={c.color} />{c.name}</span></SelectItem>)}
                </SelectContent>
              </Select>
            )}
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Checkbox checked={unread} onCheckedChange={(v) => setUnread(v === true)} data-testid="mail-unread-only" /> Unread only
            </label>
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search subject, people and text" aria-label="Search mail" className="h-8 w-60 max-sm:w-full" data-testid="mail-search" />
          </div>
          {accounts.some((a) => a.lastError) && !reading && (
            <div className="mb-3 grid gap-1 rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs" data-testid="mail-account-problems">
              {accounts.filter((a) => a.lastError).map((a) => (
                <p key={a.id} className="flex items-start gap-2"><TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-amber-600" /><span><b>{a.label}:</b> {a.lastError}</span></p>
              ))}
            </div>
          )}
          {error && <p className="mb-3 text-xs text-destructive">{error}</p>}

          <div className="grid min-h-0 flex-1 gap-3 md:grid-cols-[minmax(300px,400px)_1fr]" style={{ minHeight: bar ? undefined : 'calc(100vh - 220px)' }}>
            <div className={cn('flex min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-card', bar && reading && 'hidden')}>
              {items.length > 0 && (
                <div className="flex min-h-10 flex-wrap items-center gap-1 border-b border-border px-3 py-1" data-testid="mail-bulk">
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
                        many folder={view === 'junk' ? 'junk' : ticked.every((m) => m.folder === 'sent') ? 'sent' : 'inbox'}
                        seen={ticked.every((m) => m.seen)} flagged={ticked.every((m) => m.flagged)}
                        onAction={(a) => void act(ticked.map((m) => m.id), a)}
                      />
                    </>
                  )}
                </div>
              )}
              <div className="min-h-0 flex-1 overflow-y-auto" data-testid="mail-list">
                {items.length === 0 ? (
                  <p className="p-6 text-center text-sm text-muted-foreground">{emptyText}</p>
                ) : (
                  <ul>
                    {items.map((m) => {
                      const acct = accounts.find((a) => a.id === m.accountId)
                      const tint = accountPaint(accounts, m.accountId)
                      const person = m.folder === 'sent' ? `To: ${m.to.map(who).join(', ') || '(nobody)'}` : who(m.from) || '(unknown sender)'
                      const cats = (m.categories ?? []).map((c) => catById.get(c)).filter((c): c is Category => !!c)
                      const showFolder = view !== 'inbox' && view !== 'sent' && view !== 'junk' && m.folder !== 'inbox'
                      return (
                        <li key={m.id} className={cn('group relative flex border-b border-l-[3px] border-border', tint.bar, selected === m.id ? 'bg-muted' : checked.has(m.id) && 'bg-muted/50')} data-testid="mail-row" data-account-color={acct?.color ?? ''}>
                          <span className={cn('flex items-start pl-2 pt-3 transition-opacity', ticked.length ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100 max-md:opacity-100')}>
                            <Checkbox checked={checked.has(m.id)} onCheckedChange={(v) => tick(m.id, v === true)} aria-label={`Tick ${m.subject || 'message'}`} data-testid="mail-tick" />
                          </span>
                          <button
                            type="button" onClick={() => setSelected(m.id)} data-testid="mail-item" data-id={m.id} data-seen={m.seen ? '1' : '0'}
                            className="flex min-w-0 flex-1 flex-col gap-0.5 px-2.5 py-2.5 text-left transition-colors hover:bg-muted/60"
                          >
                            <span className="flex items-center gap-2">
                              {!m.seen && <span className="size-2 shrink-0 rounded-full bg-primary" aria-label="Unread" />}
                              <span className={cn('min-w-0 flex-1 truncate text-sm', !m.seen ? 'font-semibold' : 'text-foreground/90')}>{person}</span>
                              {m.flagged && <Star className="size-3.5 shrink-0 fill-amber-400 text-amber-500" aria-label="Starred" />}
                              {m.hasNote && <StickyNote className="size-3.5 shrink-0 text-muted-foreground" aria-label="Has a note" />}
                              {m.hasAttachments && <Paperclip className="size-3.5 shrink-0 text-muted-foreground" aria-label="Has attachments" />}
                              <span className="shrink-0 text-xs text-muted-foreground">{when(m.date)}</span>
                            </span>
                            <span className={cn('truncate text-sm', !m.seen && 'font-medium')}>{m.subject || '(no subject)'}</span>
                            <span className="flex items-center gap-2">
                              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{m.snippet}</span>
                              {cats.map((c) => <CategoryChip key={c.id} c={c} />)}
                              <span className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground" data-testid="mail-item-account">
                                <span className={cn('size-1.5 rounded-full', tint.dot)} />{acct?.label ?? 'removed'}{showFolder ? ` · ${m.folder === 'sent' ? 'sent' : 'spam'}` : ''}
                              </span>
                            </span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
                {next && <div className="p-2 text-center"><Button variant="ghost" size="sm" onClick={() => void more()} data-testid="mail-more">Show older</Button></div>}
              </div>
            </div>

            <div className={cn('min-h-0', bar && !reading && 'hidden')}>
              {selected ? (
                <Reader
                  key={selected} id={selected} accounts={accounts} categories={categories} onRead={onRead}
                  onBack={() => setSelected(null)}
                  onCompose={(c) => setCompose(c)}
                  onAction={(id, a) => {
                    if (a === 'unseen') setSelected(null)
                    void act([id], a)
                  }}
                  onThread={onThread}
                  onManageCategories={() => setManageCategories(true)}
                />
              ) : (
                <div className="hidden h-full items-center justify-center rounded-xl border border-dashed border-border text-sm text-muted-foreground md:flex">Choose a message to read it.</div>
              )}
            </div>
          </div>
        </>
      )}

      {undo && (
        <div className="fixed bottom-5 left-1/2 z-[400] flex -translate-x-1/2 items-center gap-3 rounded-lg border border-border bg-card px-3 py-2 text-sm shadow-lg" role="status" data-testid="mail-undo-bar">
          <span>{undo.text}</span>
          <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => void runUndo()} data-testid="mail-undo"><Undo2 /> Undo</Button>
          <button type="button" className="rounded p-0.5 text-muted-foreground hover:text-foreground" aria-label="Dismiss" onClick={() => setUndo(null)}><X className="size-4" /></button>
        </div>
      )}
      <ConfirmDialog
        open={!!forGood} onOpenChange={(o) => { if (!o) setForGood(null) }}
        title={`Delete ${forGood?.length === 1 ? 'this message' : `${forGood?.length ?? 0} messages`} for good?`}
        description={(() => {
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
      <AccountsDialog open={manage} onOpenChange={setManage} accounts={accounts} presets={presets} onChanged={() => { void loadAccounts(); void load() }} />
      <CategoriesDialog open={manageCategories} onOpenChange={setManageCategories} categories={categories} onChanged={() => { void loadCategories(); void load() }} />
    </div>
  )
}

/** the actions of one message (the reader) or of the ticked ones (the bar above the list) */
function ActionButtons({ folder, seen, flagged, many, onAction }: { folder: Role; seen: boolean; flagged: boolean; many?: boolean; onAction(a: Action): void }) {
  const b = (a: Action, label: string, Icon: typeof Archive, testId: string, extra?: string) => (
    <Button key={a} variant="ghost" size="icon-sm" title={label} aria-label={label} onClick={() => onAction(a)} data-testid={`mail-act-${testId}`} className={extra}><Icon /></Button>
  )
  return (
    <span className="flex items-center gap-0.5" data-testid={many ? 'mail-bulk-actions' : 'mail-reader-actions'}>
      {folder !== 'junk' && b('archive', 'Archive', Archive, 'archive')}
      {b('trash', 'Delete (to Trash)', Trash2, 'trash')}
      {folder === 'junk' ? b('notjunk', 'Not spam (back to the Inbox)', ShieldCheck, 'notjunk') : folder === 'inbox' && b('junk', 'Mark as spam', ShieldAlert, 'junk')}
      {flagged ? b('unflag', 'Remove the star', Star, 'unflag', '[&_svg]:fill-amber-400 [&_svg]:text-amber-500') : b('flag', 'Star', Star, 'flag')}
      {seen ? b('unseen', 'Mark as unread', MailOpen, 'unseen') : b('seen', 'Mark as read', MailCheck, 'seen')}
    </span>
  )
}

/* ------------------------------------------------------------------ reading */

function Reader({ id, accounts, categories, onRead, onBack, onCompose, onAction, onThread, onManageCategories }: {
  id: string; accounts: MailAccount[]; categories: Category[]; onRead(id: string): void; onBack(): void; onCompose(c: ComposeStart): void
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
  if (error) return <div className="rounded-xl border border-border bg-card p-4 text-sm text-destructive">{error}</div>
  if (!m) return <div className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">Opening...</div>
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
    <article className={cn('flex h-full min-h-[480px] flex-col overflow-hidden rounded-xl border border-l-[3px] border-border bg-card', tint.bar)} data-testid="mail-reader">
      <header className="border-b border-border px-4 py-3">
        <div className="mb-2 flex flex-wrap items-start gap-2">
          <Button variant="ghost" size="icon-sm" className="md:hidden" onClick={onBack} aria-label="Back to the list"><ArrowLeft /></Button>
          <h2 className="min-w-0 flex-1 basis-48 text-base font-semibold leading-snug" data-testid="mail-reader-subject">{m.subject || '(no subject)'}</h2>
          <div className="flex shrink-0 flex-wrap items-center gap-0.5">
            <Button variant="ghost" size="icon-sm" title="Reply" aria-label="Reply" onClick={() => reply(false)} data-testid="mail-reply"><Reply /></Button>
            <Button variant="ghost" size="icon-sm" title="Reply all" aria-label="Reply all" onClick={() => reply(true)} data-testid="mail-reply-all"><ReplyAll /></Button>
            <Button variant="ghost" size="icon-sm" title="Reply with an AI draft" aria-label="Reply with an AI draft" onClick={() => reply(false, true)} data-testid="mail-reply-ai"><Sparkles /></Button>
            <Button variant="ghost" size="icon-sm" title="Forward" aria-label="Forward" onClick={forward} data-testid="mail-forward"><Forward /></Button>
            <span className="mx-1 h-4 w-px bg-border" aria-hidden />
            <ActionButtons folder={m.folder} seen flagged={m.flagged} onAction={doAction} />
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
            <span className="text-muted-foreground">{acct ? acct.email : ''}, {m.folder === 'sent' ? 'Sent' : m.folder === 'junk' ? 'Spam' : 'Inbox'}</span>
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

/* ------------------------------------------------------------------ accounts */

interface Draft {
  id?: string; preset: string; label: string; email: string; fromName: string; username: string; password: string
  imap: Server; smtp: Server; sentCopy: 'append' | 'provider'; syncEnabled: boolean; color: string
}
const draftFrom = (a: MailAccount): Draft => ({ id: a.id, preset: a.preset, label: a.label, email: a.email, fromName: a.fromName, username: a.username, password: '', imap: a.imap, smtp: a.smtp, sentCopy: a.sentCopy, syncEnabled: a.syncEnabled, color: a.color })
const emptyDraft = (p: Preset | undefined, accounts: MailAccount[]): Draft => ({
  preset: p?.key ?? 'other', label: '', email: '', fromName: '', username: '', password: '',
  imap: p?.imap ?? { host: '', port: 993, security: 'tls' }, smtp: p?.smtp ?? { host: '', port: 465, security: 'tls' }, sentCopy: p?.sentCopy ?? 'append', syncEnabled: true, color: firstFreeColor(accounts),
})

function AccountsDialog({ open, onOpenChange, accounts, presets, onChanged }: { open: boolean; onOpenChange(o: boolean): void; accounts: MailAccount[]; presets: Preset[]; onChanged(): void }) {
  const { toast } = useToast()
  const [draft, setDraft] = useState<Draft | null>(null)
  const [removing, setRemoving] = useState<MailAccount | null>(null)
  useEffect(() => { if (open && !accounts.length && presets.length) setDraft(emptyDraft(presets[0], accounts)) }, [open, accounts, presets])
  const remove = async () => {
    if (!removing) return
    try {
      await idCall('DELETE', `/mail/accounts/${encodeURIComponent(removing.id)}`)
      toast('Removed from PA Studio. Nothing was deleted on the mail server.')
      onChanged()
    } catch (e) {
      toast(errMsg(e), 'error')
    }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) setDraft(null) }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" data-testid="mail-accounts-dialog">
        <DialogHeader>
          <DialogTitle>{draft ? (draft.id ? 'Edit mailbox' : 'Add a mailbox') : 'Mailboxes'}</DialogTitle>
          <DialogDescription>
            {draft ? 'PA Studio signs in to your mail server from this computer. The password is stored here, sealed, and only sent to that server.' : 'Every mailbox here is read into one list. Removing one here never deletes mail on the server.'}
          </DialogDescription>
        </DialogHeader>
        {draft ? (
          <AccountForm draft={draft} presets={presets} onCancel={() => setDraft(null)} onSaved={() => { setDraft(null); onChanged() }} />
        ) : (
          <>
            <ul className="grid gap-2">
              {accounts.map((a) => (
                <li key={a.id} className="flex items-center gap-3 rounded-lg border border-border px-3 py-2" data-testid="mail-account-row">
                  <span className={cn('size-2.5 shrink-0 rounded-full', accountPaint(accounts, a.id).dot)} data-testid="mail-account-color" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{a.label} <span className="font-normal text-muted-foreground">{a.email}</span></p>
                    <p className={cn('truncate text-xs', a.lastError ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground')}>
                      {a.lastError ?? (a.lastSyncOn ? `Checked ${new Date(a.lastSyncOn).toLocaleString()}` : 'Not checked yet')}{!a.syncEnabled ? ' (paused)' : ''}
                    </p>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => setDraft(draftFrom(a))}>Edit</Button>
                  <Button variant="ghost" size="icon-sm" aria-label={`Remove ${a.email}`} title="Remove" onClick={() => setRemoving(a)}><Trash2 /></Button>
                </li>
              ))}
            </ul>
            <DialogFooter>
              <Button onClick={() => setDraft(emptyDraft(presets[0], accounts))} data-testid="mail-add-account">Add a mailbox</Button>
            </DialogFooter>
          </>
        )}
        <ConfirmDialog
          open={!!removing} onOpenChange={(o) => { if (!o) setRemoving(null) }}
          title={`Remove ${removing?.email ?? ''}?`} description="Its mail is no longer shown here and its password is forgotten. Nothing is deleted on the mail server."
          confirmLabel="Remove" destructive onConfirm={() => void remove()}
        />
      </DialogContent>
    </Dialog>
  )
}

function ServerFields({ label, value, onChange, testId }: { label: string; value: Server; onChange(v: Server): void; testId: string }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_84px_132px] gap-2">
      <Field label={`${label} server`}><Input value={value.host} onChange={(e) => onChange({ ...value, host: e.target.value })} data-testid={`${testId}-host`} /></Field>
      <Field label="Port"><Input type="number" value={value.port} onChange={(e) => onChange({ ...value, port: Number(e.target.value) })} data-testid={`${testId}-port`} /></Field>
      <Field label="Security">
        <Select value={value.security} onValueChange={(v) => onChange({ ...value, security: v as Security })}>
          <SelectTrigger data-testid={`${testId}-security`}><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="tls">SSL/TLS</SelectItem><SelectItem value="starttls">STARTTLS</SelectItem><SelectItem value="none">None (local)</SelectItem></SelectContent>
        </Select>
      </Field>
    </div>
  )
}

function AccountForm({ draft: start, presets, onCancel, onSaved }: { draft: Draft; presets: Preset[]; onCancel(): void; onSaved(): void }) {
  const { toast } = useToast()
  const [d, setD] = useState<Draft>(start)
  const [advanced, setAdvanced] = useState(start.preset === 'other' && !!start.id)
  const [busy, setBusy] = useState(false)
  const [check, setCheck] = useState<CheckResult | null>(null)
  const [error, setError] = useState('')
  const preset = useMemo(() => presets.find((p) => p.key === d.preset), [presets, d.preset])
  const set = (c: Partial<Draft>) => { setD((x) => ({ ...x, ...c })); setCheck(null); setError('') }
  const choosePreset = (key: string) => {
    const p = presets.find((x) => x.key === key)
    if (!p) return
    set({ preset: key, imap: p.imap, smtp: p.smtp, sentCopy: p.sentCopy })
    setAdvanced(key === 'other')
  }
  const payload = (skipCheck = false) => ({
    ...(d.id ? { id: d.id } : {}), preset: d.preset, label: d.label.trim() || d.email.trim(), email: d.email.trim(), fromName: d.fromName.trim(), username: d.username.trim() || d.email.trim(),
    imap: d.imap, smtp: d.smtp, sentCopy: d.sentCopy, syncEnabled: d.syncEnabled, ...(d.color ? { color: d.color } : {}), ...(d.password ? { password: d.password } : {}), ...(skipCheck ? { skipCheck: true } : {}),
  })
  const runCheck = async () => {
    setBusy(true)
    setError('')
    try {
      setCheck(await idCall<CheckResult>('POST', '/mail/accounts/check', payload()))
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }
  const save = async (skipCheck = false) => {
    setBusy(true)
    setError('')
    try {
      // both servers are tried first (unless "Save anyway"); the server stores what it is given after that
      if (!skipCheck) {
        const c = await idCall<CheckResult>('POST', '/mail/accounts/check', payload())
        setCheck(c)
        if (!c.imap.ok || !c.smtp.ok) return
      }
      if (d.id) {
        const { id: _id, ...rest } = payload() as Record<string, unknown>
        await idCall('PATCH', `/mail/accounts/${encodeURIComponent(d.id)}`, rest)
      } else {
        await idCall('POST', '/mail/accounts', payload(true))
      }
      toast(d.id ? 'Saved.' : 'Mailbox added. Its mail is being read now.')
      onSaved()
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }
  const oauth = preset?.auth === 'oauth2'
  const failed = !!check && (!check.imap.ok || !check.smtp.ok)
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save() }} className="grid gap-3" data-testid="mail-account-form">
      <Field label="Provider">
        <Select value={d.preset} onValueChange={choosePreset}>
          <SelectTrigger data-testid="mail-preset"><SelectValue /></SelectTrigger>
          <SelectContent>{presets.map((p) => <SelectItem key={p.key} value={p.key}>{p.label}</SelectItem>)}</SelectContent>
        </Select>
      </Field>
      {preset && <p className={cn('rounded-md px-3 py-2 text-xs', oauth ? 'border border-amber-500/40 bg-amber-500/5' : 'bg-muted text-muted-foreground')} data-testid="mail-preset-help">{preset.help}</p>}
      {oauth ? (
        <p className="text-xs text-muted-foreground">Not available yet. Read the e-mail of Outlook or Microsoft 365 by forwarding it to one of your other mailboxes until "Sign in with Microsoft" is built.</p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="E-mail address"><Input type="email" value={d.email} onChange={(e) => set({ email: e.target.value })} placeholder="you@yourdomain.com" autoComplete="off" data-testid="mail-email" /></Field>
            <Field label="Your name (shown to people you write to)"><Input value={d.fromName} onChange={(e) => set({ fromName: e.target.value })} data-testid="mail-from-name" /></Field>
            <Field label="Name in PA Studio" hint="For example: Bookings, Personal"><Input value={d.label} onChange={(e) => set({ label: e.target.value })} placeholder={d.email || 'Bookings'} data-testid="mail-label" /></Field>
            <Field label={preset?.key === 'stackcp' || preset?.key === 'other' ? 'Password' : 'App password'} hint={d.id ? 'Leave empty to keep the stored one.' : undefined}>
              <Input type="password" value={d.password} onChange={(e) => set({ password: e.target.value })} autoComplete="new-password" data-testid="mail-password" />
            </Field>
          </div>
          <Field label="Colour" hint="Its mail is marked with this colour in the list.">
            <ColorPicker value={d.color} onChange={(c) => set({ color: c })} label="Colour of this mailbox" testId="mail-account-color-picker" />
          </Field>
          <button type="button" className="justify-self-start text-xs text-muted-foreground underline-offset-2 hover:underline" onClick={() => setAdvanced((v) => !v)} data-testid="mail-advanced">
            {advanced ? 'Hide server settings' : 'Server settings'}
          </button>
          {advanced && (
            <div className="grid gap-3 rounded-lg border border-border p-3">
              <ServerFields label="IMAP (incoming)" value={d.imap} onChange={(v) => set({ imap: v })} testId="mail-imap" />
              <ServerFields label="SMTP (outgoing)" value={d.smtp} onChange={(v) => set({ smtp: v })} testId="mail-smtp" />
              <Field label="User name" hint="Usually the full e-mail address."><Input value={d.username} onChange={(e) => set({ username: e.target.value })} placeholder={d.email} data-testid="mail-username" /></Field>
              <label className="flex items-center gap-2 text-xs">
                <Checkbox checked={d.sentCopy === 'append'} onCheckedChange={(v) => set({ sentCopy: v === true ? 'append' : 'provider' })} data-testid="mail-sent-copy" />
                Put a copy of what I send in the Sent folder (turn off when the provider does it itself, as Gmail does)
              </label>
              <label className="flex items-center gap-2 text-xs">
                <Checkbox checked={d.syncEnabled} onCheckedChange={(v) => set({ syncEnabled: v === true })} /> Check this mailbox for new mail
              </label>
            </div>
          )}
          {check && (
            <ul className="grid gap-1 text-xs" data-testid="mail-check">
              <li className={check.imap.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-destructive'}>Incoming (IMAP): {check.imap.ok ? `signed in${check.imap.sentFolder ? `, Sent folder "${check.imap.sentFolder}"` : ', no Sent folder found'}` : check.imap.problem}</li>
              <li className={check.smtp.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-destructive'}>Outgoing (SMTP): {check.smtp.ok ? 'signed in' : check.smtp.problem}</li>
            </ul>
          )}
          {error && <p className="text-xs text-destructive" data-testid="mail-account-error">{error}</p>}
        </>
      )}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button>
        {!oauth && <Button type="button" variant="outline" onClick={() => void runCheck()} disabled={busy || !d.email.trim()} data-testid="mail-check-button">Check</Button>}
        {!oauth && failed && <Button type="button" variant="outline" onClick={() => void save(true)} disabled={busy} data-testid="mail-save-anyway">Save anyway</Button>}
        {!oauth && <Button type="submit" disabled={busy || !d.email.trim() || (!d.id && !d.password)} data-testid="mail-save">{busy ? 'Checking' : d.id ? 'Save' : 'Add'}</Button>}
      </DialogFooter>
    </form>
  )
}
