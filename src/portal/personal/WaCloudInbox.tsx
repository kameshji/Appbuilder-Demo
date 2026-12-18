/**
 * Socials > Business inbox: WhatsApp conversations through Meta's official API (./waCloud.ts), one per customer, with
 * the customer of the books next to the number. A reply or a template goes out only after the owner's approval of the
 * exact text (the shell's dialog in the desktop app, this page's dialog elsewhere). Shown only when it is switched on in
 * Settings, WhatsApp Business; Socials' WhatsApp Web stays as it is, and SocialsPage wraps both.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Inbox, MessageCircle, RefreshCw, Send, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { ConfirmDialog, Empty, useToast } from '../kit'
import { BrowserPage } from './BrowserPage'
import { STATUS_WORDS, approveDraft, fillTemplate, waApi, windowWords, type WaDraft, type WaMessage, type WaTemplate, type WaThread, type WaView } from './waCloud'

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** the page's own approval dialog (outside the desktop app) */
function useApproval() {
  const [ask, setAsk] = useState<{ d: WaDraft; done: (yes: boolean) => void } | null>(null)
  const askInPage = useCallback((d: WaDraft) => new Promise<boolean>((done) => setAsk({ d, done })), [])
  const close = (yes: boolean) => { ask?.done(yes); setAsk(null) }
  const dialog = (
    <Dialog open={!!ask} onOpenChange={(o) => { if (!o) close(false) }}>
      <DialogContent data-testid="wa-approve">
        <DialogHeader>
          <DialogTitle>Send this {ask?.d.kind === 'template' ? 'template message' : 'WhatsApp message'} to {ask?.d.to}{ask?.d.customer ? ` (${ask.d.customer})` : ''}?</DialogTitle>
          <DialogDescription>It is sent exactly as shown, from your WhatsApp Business number through Meta's official API.</DialogDescription>
        </DialogHeader>
        <p className="whitespace-pre-wrap rounded-md border border-border bg-muted/40 p-3 text-sm" data-testid="wa-approve-text">{ask?.d.preview}</p>
        <p className="text-xs text-muted-foreground">{ask?.d.cost}</p>
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>Cancel</Button>
          <Button onClick={() => close(true)} data-testid="wa-approve-send"><Send /> Send</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
  return { askInPage, dialog }
}

function Conversation({ thread, onBack, onChanged }: { thread: WaThread; onBack: () => void; onChanged: () => void }) {
  const { toast, fail } = useToast()
  const [messages, setMessages] = useState<WaMessage[] | null>(null)
  const [text, setText] = useState('')
  const [templates, setTemplates] = useState<WaTemplate[] | null>(null)
  const [pick, setPick] = useState<WaTemplate | null>(null)
  const [values, setValues] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [consent, setConsent] = useState(false)
  const [evidence, setEvidence] = useState('')
  const [remove, setRemove] = useState(false)
  const { askInPage, dialog } = useApproval()
  const open = !!thread.windowUntil
  const stopped = thread.optIn === 'opted_out'

  const load = useCallback(() => waApi.thread(thread.phone).then((r) => setMessages(r.messages), fail), [thread.phone, fail])
  useEffect(() => { void load() }, [load])
  useEffect(() => { if (!open && !stopped && !templates) waApi.templates().then((r) => setTemplates(r.templates.filter((t) => t.status === 'APPROVED')), fail) }, [open, stopped, templates, fail])

  const send = async (b: { text?: string; template?: string; language?: string; params?: string[] }) => {
    setBusy(true)
    try {
      const d = (await waApi.prepare({ to: thread.phone, ...b })).draft
      if (!(await approveDraft(d, askInPage))) { toast('Not sent.', 'info'); return }
      const r = await waApi.send(d.id)
      setMessages((m) => [...(m ?? []), r.message])
      setText('')
      setPick(null)
      onChanged()
    } catch (e) {
      fail(e)
      void load()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex h-full min-h-[28rem] flex-col rounded-xl border border-border bg-card" data-testid="wa-conversation">
      <div className="flex items-center gap-2 border-b border-border p-3">
        <Button variant="ghost" size="icon" onClick={onBack} aria-label="Back to conversations"><ArrowLeft /></Button>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{thread.partyName ?? thread.name ?? thread.phone}</div>
          <div className="truncate text-xs text-muted-foreground">{thread.phone}{thread.partyName && thread.name && thread.name !== thread.partyName ? ` · calls themselves ${thread.name} in WhatsApp` : ''}{!thread.partyName ? ' · not a customer in your books yet' : ''}</div>
        </div>
        <Button variant="ghost" size="sm" onClick={() => setConsent(true)} data-testid="wa-consent-open">{thread.optIn === 'opted_in' ? 'Agreed to messages' : stopped ? 'Said no' : 'Record consent'}</Button>
        <Button variant="ghost" size="icon" onClick={() => setRemove(true)} aria-label="Delete this conversation here"><Trash2 /></Button>
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto p-3" data-testid="wa-messages">
        {!messages && <p className="text-sm text-muted-foreground">Loading...</p>}
        {messages?.map((m) => (
          <div key={m.id} className={cn('max-w-[80%] rounded-lg px-3 py-2 text-sm', m.direction === 'out' ? 'ml-auto bg-primary/10' : 'bg-muted')} data-testid="wa-message" data-direction={m.direction}>
            <div className="whitespace-pre-wrap break-words">{m.text}</div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              {when(m.at)}{m.template ? ` · template ${m.template}` : ''}{m.direction === 'out' && STATUS_WORDS[m.status] ? ` · ${STATUS_WORDS[m.status]}` : ''}{m.hasMedia ? ' · open WhatsApp to see the file' : ''}
            </div>
            {m.error && <div className="mt-1 text-xs text-destructive">{m.error}</div>}
          </div>
        ))}
      </div>
      <div className="space-y-2 border-t border-border p-3">
        <p className="text-xs text-muted-foreground" data-testid="wa-window">{stopped ? 'This customer asked not to get messages from you. Nothing can be sent.' : windowWords(thread.windowUntil)}</p>
        {!stopped && open && (
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void send({ text }) }}>
            <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={4096} placeholder="Write a reply" className="min-h-0 flex-1" data-testid="wa-reply" />
            <Button type="submit" disabled={busy || !text.trim()} data-testid="wa-reply-send"><Send /> Send</Button>
          </form>
        )}
        {!stopped && !open && (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-1.5">
              {templates?.length === 0 && <span className="text-xs text-muted-foreground">No approved templates yet. Make one in WhatsApp Manager (for example a payment reminder) and wait for Meta's approval.</span>}
              {templates?.map((t) => (
                <Button key={`${t.name}:${t.language}`} size="sm" variant={pick === t ? 'secondary' : 'outline'} onClick={() => { setPick(t); setValues(Array(t.params).fill('')) }} data-testid="wa-template">{t.name} <span className="text-muted-foreground">{t.language} · {t.category.toLowerCase()}</span></Button>
              ))}
            </div>
            {pick && (
              <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void send({ template: pick.name, language: pick.language, params: values }) }}>
                <p className="whitespace-pre-wrap rounded-md border border-border bg-muted/40 p-2 text-sm">{fillTemplate(pick.body, values)}</p>
                <div className="flex flex-wrap gap-2">
                  {values.map((v, i) => <Input key={i} value={v} onChange={(e) => setValues(values.map((x, j) => (j === i ? e.target.value : x)))} placeholder={`{{${i + 1}}}`} className="w-40" maxLength={1024} />)}
                  <Button type="submit" disabled={busy || values.some((v) => !v.trim())} data-testid="wa-template-send"><Send /> Send template</Button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>
      {dialog}
      <Dialog open={consent} onOpenChange={setConsent}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Did {thread.partyName ?? thread.name ?? thread.phone} agree to get WhatsApp messages from you?</DialogTitle>
            <DialogDescription>WhatsApp asks businesses to message people only after they agreed. Write how and when they agreed; it is kept with the number. Templates outside the 24-hour window need this.</DialogDescription>
          </DialogHeader>
          <Textarea value={evidence} onChange={(e) => setEvidence(e.target.value)} rows={3} maxLength={2000} placeholder="For example: agreed at the counter on 12 Dec to get bill reminders on WhatsApp" data-testid="wa-consent-evidence" />
          <DialogFooter>
            <Button variant="outline" disabled={busy || evidence.trim().length < 10} onClick={() => void waApi.consent(thread.phone, 'opted_out', evidence).then(() => { setConsent(false); onChanged() }, fail)}>They said no</Button>
            <Button disabled={busy || evidence.trim().length < 10} onClick={() => void waApi.consent(thread.phone, 'opted_in', evidence).then(() => { setConsent(false); toast('Recorded.', 'success'); onChanged() }, fail)} data-testid="wa-consent-yes">They agreed</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={remove} onOpenChange={setRemove} title="Delete this conversation from PA Studio?" description="The copy on this computer is removed. The customer's phone and WhatsApp keep theirs." confirmLabel="Delete" destructive
        onConfirm={() => void waApi.deleteThread(thread.phone).then(() => { onChanged(); onBack() }, fail)} />
    </div>
  )
}

export function WaCloudInbox() {
  const { fail } = useToast()
  const [threads, setThreads] = useState<WaThread[] | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [find, setFind] = useState('')
  const load = useCallback(() => waApi.threads().then((r) => setThreads(r.threads), fail), [fail])
  useEffect(() => {
    void load()
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') void load() }, 15_000)
    return () => window.clearInterval(t)
  }, [load])
  const shown = useMemo(() => {
    const q = find.trim().toLowerCase()
    return (threads ?? []).filter((t) => !q || [t.name, t.partyName ?? '', t.phone, t.lastText].some((x) => x.toLowerCase().includes(q)))
  }, [threads, find])
  const current = threads?.find((t) => t.phone === open)
  if (current) return <Conversation thread={current} onBack={() => { setOpen(null); void load() }} onChanged={() => void load()} />

  return (
    <div className="space-y-3" data-testid="wa-inbox">
      <div className="flex items-center gap-2">
        <Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a customer or a number" className="max-w-xs" />
        <Button variant="ghost" size="icon" onClick={() => void load()} aria-label="Refresh"><RefreshCw /></Button>
      </div>
      {threads && !threads.length && <Empty icon={Inbox} title="No messages yet" description="When a customer writes to your WhatsApp Business number, the message shows here with their bills. Messages arrive once Meta's webhook reaches PA Studio (see Settings, WhatsApp Business)." />}
      <ul className="divide-y divide-border rounded-xl border border-border bg-card">
        {shown.map((t) => (
          <li key={t.phone}>
            <button type="button" onClick={() => setOpen(t.phone)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/40" data-testid="wa-thread" data-unread={t.unread}>
              <MessageCircle className="size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span className={cn('truncate text-sm', t.unread ? 'font-semibold' : 'font-medium')}>{t.partyName ?? t.name ?? t.phone}</span>
                  {!t.partyName && <span className="shrink-0 text-[11px] text-muted-foreground">new</span>}
                  <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">{when(t.lastAt)}</span>
                </div>
                <div className="truncate text-xs text-muted-foreground">{t.lastDirection === 'out' ? 'You: ' : ''}{t.lastText}</div>
              </div>
              {!!t.unread && <span className="rounded-full bg-primary px-1.5 text-[11px] leading-5 text-primary-foreground tabular-nums">{t.unread}</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Socials: the accounts on their own web pages, and the business inbox when the official API is switched on */
export function SocialsPage() {
  const [v, setV] = useState<{ whatsapp: WaView; unread: number } | null>(null)
  const [tab, setTab] = useState<'web' | 'inbox'>('web')
  useEffect(() => {
    const get = () => waApi.view().then(setV, () => setV(null))
    void get()
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') void get() }, 30_000)
    return () => window.clearInterval(t)
  }, [])
  if (!v?.whatsapp.on) return <BrowserPage key="socials" mode="socials" />
  return (
    <div>
      <div className="mb-3 inline-flex rounded-lg border border-border bg-card p-0.5" role="tablist" data-testid="socials-switch">
        <Button role="tab" aria-selected={tab === 'web'} variant={tab === 'web' ? 'secondary' : 'ghost'} size="sm" onClick={() => setTab('web')}>Accounts</Button>
        <Button role="tab" aria-selected={tab === 'inbox'} variant={tab === 'inbox' ? 'secondary' : 'ghost'} size="sm" onClick={() => setTab('inbox')} data-testid="socials-inbox-tab">
          Business inbox {!!v.unread && <span className="rounded-full bg-primary px-1.5 text-[11px] leading-5 text-primary-foreground tabular-nums">{v.unread}</span>}
        </Button>
      </div>
      {tab === 'web' ? <BrowserPage key="socials" mode="socials" /> : <WaCloudInbox />}
    </div>
  )
}
