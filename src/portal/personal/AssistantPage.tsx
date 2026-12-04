/**
 * Assistant (Appbuilder Personal P6; #u-assistant): a chat that works with the person's tables, tasks, notes and
 * clipboard through tools, on a model of their choice (Ollama on this device, or their own key). The server holds the
 * rules (server/core/assistant): this page shows the chat, asks for approval of every change, and lets the person
 * configure the model, the limits, the tools, the skills and the knowledge index, and read what the assistant did.
 * Tools and built-in skills are listed as the server of this version reports them, so an update shows new ones here
 * without a change to this page.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Bot, Download, List, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { usePlatform } from '@/platform'
import { idCall } from '../identityApi'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Empty, PageHeader, Panel, PhoneBar, Screen, Segmented, downloadText, errMsg, usePageBar, useToast } from '../kit'
import type { AskAnswer, AskElement, LinkTo } from '@/platform/assistant-ui'
import { Answer, ApprovalCard, AskCard, ConfirmCard, Receipt, type PendingCall } from './ChatElements'

interface ModelSetting { id: string; inPrice: number; outPrice: number }
export interface Settings {
  provider: { kind: Kind; baseUrl: string; hasKey: boolean; hasPriorityKey: boolean }
  models: { small: ModelSetting; large: ModelSetting }
  budgets: { requestTokens: number; dayTokens: number; requestCost: number; dayCost: number; maxSteps: number; escalateAfterSteps: number; answerTokens: number }
  knowledge: { notes: boolean; tasks: boolean; clips: boolean; tables: string[]; embeddingModel: string; results: number }
}
interface ToolInfo { name: string; title: string; class: 'read' | 'write'; description: string; enabled: boolean; alwaysAllow: boolean; alwaysAsk?: boolean }
interface Skill { id: string; name: string; description: string; instructions: string; tools: string[]; enabled: boolean; builtin: boolean }
export interface Overview { settings: Settings; tools: ToolInfo[]; skills: Skill[]; today: { tokens: number; cost: number; calls: number }; knowledge: { chunks: number; withVectors: number } }
export type LogEntry =
  | { kind: 'user'; text: string; at: string }
  | { kind: 'assistant'; text: string; at: string; model: string; tier: 'small' | 'large'; help?: LinkTo }
  | { kind: 'tool'; callId: string; name: string; title: string; class: 'read' | 'write'; args: string; decision: string; outcome: string; note: string; at: string; edited?: boolean; link?: LinkTo }
  | { kind: 'notice'; text: string; at: string }
  | { kind: 'ask'; callId: string; element: AskElement; answer: AskAnswer | null; skipped?: boolean; at: string }
interface Chat { id: string; title: string; log: LogEntry[]; pending: (PendingCall & { ask?: AskElement }) | null; waiting: boolean }
interface ChatSummary { id: string; title: string; modifiedOn: string }
type Kind = 'relay' | 'ollama' | 'openai'
const RELAY_URL = 'https://kameshji.com/relay/v1'
interface Hit { kind: string; title: string; text: string; by: string }
interface AuditEntry { id: number; at: string; kind: string; model: string; tokensIn: number; tokensOut: number; cost: number; tool: string; args: string; decision: string; outcome: string }
type Tab = 'chat' | 'skills' | 'tools' | 'knowledge' | 'settings' | 'activity'

const api = {
  overview: () => idCall<Overview>('GET', '/assistant'),
  save: (change: unknown) => idCall<Overview>('PUT', '/assistant/settings', change),
  models: () => idCall<{ ok: boolean; problem: string; models: string[] }>('POST', '/assistant/models', {}),
  chats: () => idCall<{ chats: ChatSummary[] }>('GET', '/assistant/chats'),
  newChat: () => idCall<Chat>('POST', '/assistant/chats', {}),
  chat: (id: string) => idCall<Chat>('GET', `/assistant/chats/${encodeURIComponent(id)}`),
  deleteChat: (id: string) => idCall<{ ok: true }>('DELETE', `/assistant/chats/${encodeURIComponent(id)}`),
  say: (id: string, text: string, skill: string, large: boolean) => idCall<Chat>('POST', `/assistant/chats/${encodeURIComponent(id)}/messages`, { text, ...(skill ? { skill } : {}), ...(large ? { large: true } : {}) }),
  decide: (id: string, callId: string, decision: 'approve' | 'reject', o: { confirm?: string; edits?: Record<string, string> } = {}) => idCall<Chat>('POST', `/assistant/chats/${encodeURIComponent(id)}/decision`, { callId, decision, ...(o.confirm !== undefined ? { confirm: o.confirm } : {}), ...(o.edits ? { edits: o.edits } : {}) }),
  answer: (id: string, callId: string, answer: AskAnswer | null) => idCall<Chat>('POST', `/assistant/chats/${encodeURIComponent(id)}/answer`, answer === null ? { callId, skip: true } : { callId, answer }),
  addSkill: (s: unknown) => idCall<Skill>('POST', '/assistant/skills', s),
  saveSkill: (id: string, s: unknown) => idCall<Skill>('PUT', `/assistant/skills/${encodeURIComponent(id)}`, s),
  deleteSkill: (id: string) => idCall<{ ok: true }>('DELETE', `/assistant/skills/${encodeURIComponent(id)}`),
  rebuild: () => idCall<{ chunks: number; added: number; removed: number; embedded: number; withVectors: number; problem: string }>('POST', '/assistant/knowledge/rebuild', {}),
  search: (query: string) => idCall<{ hits: Hit[]; problem: string }>('POST', '/assistant/knowledge/search', { query }),
  audit: () => idCall<{ entries: AuditEntry[] }>('GET', '/assistant/audit?limit=300'),
}
/** the overview the chat needs (the assistant button's side chat, src/portal/quick, loads it the same way) */
export const loadAssistantOverview = (): Promise<Overview> => api.overview()
/** the conversation shown last, so the page and the side chat continue the same one */
let lastChatId: string | null = null

/** "1,240 tokens today" with the cost when the models have a price */
export function usageText(t: { tokens: number; cost: number; calls: number }): string {
  const tokens = `${t.tokens.toLocaleString('en-US')} token${t.tokens === 1 ? '' : 's'} today`
  return t.cost > 0 ? `${tokens}, cost ${t.cost.toFixed(t.cost < 1 ? 4 : 2)}` : tokens
}
/** the arguments of a tool call as lines the person can read before approving: "subject: Call the bank" */
export function argLines(args: string): string[] {
  let o: unknown
  try {
    o = JSON.parse(args)
  } catch {
    return [args]
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return [args]
  const lines: string[] = []
  for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k2, v2] of Object.entries(v as Record<string, unknown>)) lines.push(`${k}.${k2}: ${typeof v2 === 'string' ? v2 : JSON.stringify(v2)}`)
    else lines.push(`${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
  }
  return lines.length ? lines : ['(no arguments)']
}
/** what a tool line in the chat says about its outcome */
export function toolOutcome(e: { decision: string; outcome: string; note: string }): string {
  if (e.outcome === 'waiting') return 'Waiting for your answer'
  if (e.outcome === 'rejected') return 'Rejected by you: nothing was changed'
  if (e.outcome === 'error') return `Did not work${e.note ? `: ${e.note}` : ''}`
  return e.decision === 'approved' ? 'Done, approved by you' : e.decision === 'always' ? 'Done (always allowed)' : 'Done'
}
const num = (v: string): number => (v.trim() === '' || Number.isNaN(Number(v)) ? 0 : Number(v))

function Card({ title, children, testId, action }: { title: string; children: ReactNode; testId?: string; action?: ReactNode }) {
  return (
    <section className="mb-6" data-testid={testId}>
      <div className="mb-2 flex items-center gap-2"><h2 className="flex-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</h2>{action}</div>
      <Panel className="p-4">{children}</Panel>
    </section>
  )
}
const Row = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => (
  <label className="flex flex-wrap items-center gap-3 py-1.5 text-sm">
    <span className="w-56 shrink-0"><span className="block">{label}</span>{hint && <span className="block text-xs text-muted-foreground">{hint}</span>}</span>
    <span className="flex min-w-0 flex-1 items-center gap-2">{children}</span>
  </label>
)

export function AssistantPage() {
  const { toast } = useToast()
  // a paired phone chats and approves; skills, tools, the index and the model are set on the computer
  const device = usePlatform((s) => s.session?.device === true)
  const [tab, setTab] = useState<Tab>('chat')
  const [ov, setOv] = useState<Overview | null>(null)
  const [error, setError] = useState('')
  const bar = usePageBar()
  const refresh = useCallback(() => api.overview().then((o) => { setOv(o); setError('') }, (e) => setError(errMsg(e))), [])
  useEffect(() => { void refresh() }, [refresh])
  /** runs a change, shows what went wrong, and takes the server's new overview when it gives one */
  const run = useCallback(async <R,>(fn: () => Promise<R>, done?: string): Promise<R | null> => {
    try {
      const r = await fn()
      if (r && typeof r === 'object' && 'settings' in r && 'tools' in r) setOv(r as unknown as Overview)
      if (done) toast(done)
      return r
    } catch (e) {
      toast(errMsg(e), 'error')
      return null
    }
  }, [toast])

  if (error && !ov) return <Empty icon={Bot} title="Assistant" description={error} />
  if (!ov) return <p className="text-sm text-muted-foreground max-sm:p-4">Loading...</p>
  const ready = !!ov.settings.models.small.id
  const provider = ov.settings.provider.kind === 'relay' ? 'PA Studio AI: your messages and what the tools read go to the AI service of PA Studio.' : ov.settings.provider.kind === 'ollama' ? 'A model on this device (Ollama): nothing leaves this computer.' : `Your own key: your messages and what the tools read go to ${ov.settings.provider.baseUrl || 'the provider you set'}, nowhere else.`
  const usage = <><span data-testid="assistant-usage">{usageText(ov.today)}</span>.</>
  const parts = <Segmented<Tab> label="Part of the assistant" value={tab} onChange={setTab} options={[{ value: 'chat', label: 'Chat' }, { value: 'skills', label: 'Skills' }, { value: 'tools', label: 'Tools' }, { value: 'knowledge', label: 'Knowledge' }, { value: 'settings', label: 'Model and limits' }, { value: 'activity', label: 'Activity' }]} />
  const hint = !ready && tab === 'chat' && (
    <p className="mb-4 rounded-md border border-border bg-muted px-3 py-2 text-sm max-sm:m-0 max-sm:rounded-none max-sm:border-0 max-sm:border-b" data-testid="assistant-setup-hint">
      {device ? 'No model is set yet. Choose one on the computer: Assistant, then "Model and limits".' : <>No model is set yet. <button type="button" className="font-medium underline" onClick={() => setTab('settings')}>Choose a model</button> first: one that runs on this device with Ollama, or your own key for an OpenAI-compatible service.</>}
    </p>
  )

  return (
    <div data-testid="assistant-page" data-tab={tab} className="max-sm:flex max-sm:h-full max-sm:flex-col">
      {/* below 640 px the title is in the Shell's bar; the provider line and the usage go to the top of the log */}
      {bar ? <PageHeader title="Assistant" /> : (
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-semibold tracking-tight">Assistant</h1>
            <p className="text-sm text-muted-foreground">{provider}{' '}{usage}</p>
          </div>
          {!device && parts}
        </div>
      )}
      <Screen
        className="max-sm:min-h-0 max-sm:flex-1"
        // a narrow window on the computer: the six parts are one row that moves sideways
        strip={bar && !device ? <div className="overflow-x-auto px-3 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&_[role=radiogroup]]:w-max">{parts}</div> : null}
        bodyClassName={tab === 'chat' ? 'max-sm:flex max-sm:flex-col max-sm:overflow-hidden' : 'max-sm:px-4 max-sm:py-4'}
      >
        {hint}
        {tab === 'chat' && <ChatTab ov={ov} onUsed={refresh} topLine={bar ? <>{provider}{' '}{usage}</> : undefined} />}
        {tab === 'skills' && <SkillsTab ov={ov} run={run} refresh={refresh} />}
        {tab === 'tools' && <ToolsTab ov={ov} run={run} />}
        {tab === 'knowledge' && <KnowledgeTab ov={ov} run={run} refresh={refresh} />}
        {tab === 'settings' && <SettingsTab ov={ov} run={run} />}
        {tab === 'activity' && <ActivityTab />}
      </Screen>
    </div>
  )
}

type Run = <R>(fn: () => Promise<R>, done?: string) => Promise<R | null>

/* ------------------------------------------------------------------ chat */

/** compact: the narrow side chat of the assistant button (one column, the list of chats kept short) */
export function ChatTab({ ov, onUsed, compact, topLine }: { ov: Overview; onUsed(): void; compact?: boolean; /** phone width: the provider line and the usage, at the top of the log */ topLine?: ReactNode }) {
  const { toast } = useToast()
  // below 640 px: no card; the page's chat list is a side sheet opened from the bar, the composer is the bottom bar
  const narrow = !!usePageBar()
  const [listOpen, setListOpen] = useState(false)
  const [chats, setChats] = useState<ChatSummary[]>([])
  const [chat, setChat] = useState<Chat | null>(null)
  const [text, setText] = useState('')
  const [skill, setSkill] = useState('')
  const [large, setLarge] = useState(false)
  const [busy, setBusy] = useState(false)
  const end = useRef<HTMLDivElement>(null)
  const loadChats = useCallback(() => api.chats().then((r) => setChats(r.chats), () => {}), [])
  useEffect(() => { void loadChats() }, [loadChats])
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [chat?.log.length, chat?.pending, busy])
  useEffect(() => { if (lastChatId) api.chat(lastChatId).then(setChat, () => { lastChatId = null }) }, [])
  useEffect(() => { if (chat) lastChatId = chat.id }, [chat])

  const work = async (fn: () => Promise<Chat>) => {
    setBusy(true)
    try {
      setChat(await fn())
    } catch (e) {
      toast(errMsg(e), 'error')
    } finally {
      setBusy(false)
      void loadChats()
      onUsed()
    }
  }
  const send = (e: FormEvent) => {
    e.preventDefault()
    const t = text.trim()
    if (!t || busy) return
    setText('')
    void work(async () => {
      const c = chat ?? (await api.newChat())
      // shown at once, before the answer is there
      setChat({ ...c, log: [...c.log, { kind: 'user', text: t, at: new Date().toISOString() }] })
      return api.say(c.id, t, skill, large)
    })
  }
  const hasLarge = !!ov.settings.models.large.id && ov.settings.models.large.id !== ov.settings.models.small.id
  const skills = ov.skills.filter((s) => s.enabled)

  const newChat = () => { lastChatId = null; setChat(null) }
  const list = (
    <ul className={cn('grid gap-1', compact && 'max-h-24 overflow-auto')} data-testid="assistant-chats">
      {chats.map((c) => (
        <li key={c.id} className={cn('flex items-center rounded-md text-sm', chat?.id === c.id && 'bg-muted')}>
          <button type="button" className="min-w-0 flex-1 truncate px-2 py-1.5 text-left max-sm:py-2.5" onClick={() => { setListOpen(false); void work(() => api.chat(c.id)) }} title={c.title}>{c.title}</button>
          <button type="button" aria-label={`Delete ${c.title}`} title="Delete chat" className="px-1.5 text-muted-foreground hover:text-foreground max-sm:px-3" onClick={() => void api.deleteChat(c.id).then(() => { if (lastChatId === c.id) lastChatId = null; if (chat?.id === c.id) setChat(null); void loadChats() }, (e) => toast(errMsg(e), 'error'))}><Trash2 className="size-3.5" /></button>
        </li>
      ))}
    </ul>
  )
  const sheetList = narrow && !compact

  return (
    <div className={compact || sheetList ? 'flex h-full min-h-0 flex-col gap-3 max-sm:gap-0' : 'grid gap-4 lg:grid-cols-[220px_1fr]'}>
      {sheetList ? (
        <>
          <PhoneBar priority={2}>
            <div className="min-w-0 flex-1 px-1"><h1 className="truncate text-[15px] font-semibold leading-tight tracking-tight">Assistant</h1></div>
            <Button variant="ghost" size="icon" className="size-10" aria-label="Chats" title="Chats" onClick={() => setListOpen(true)} data-testid="assistant-chats-open"><List /></Button>
            <Button variant="ghost" size="icon" className="size-10" aria-label="New chat" title="New chat" onClick={newChat} data-testid="assistant-new-chat"><Plus /></Button>
          </PhoneBar>
          <Sheet open={listOpen} onOpenChange={setListOpen}>
            <SheetContent side="left" className="w-[86vw] max-w-[340px] gap-0 p-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))]" data-testid="assistant-chats-sheet">
              <SheetTitle className="px-2 py-2 text-sm">Chats</SheetTitle>
              <SheetDescription className="sr-only">Open an earlier chat, or delete one.</SheetDescription>
              <div className="min-h-0 flex-1 overflow-y-auto">{chats.length ? list : <p className="px-2 text-sm text-muted-foreground">No chats yet.</p>}</div>
            </SheetContent>
          </Sheet>
        </>
      ) : (
        <div className={cn(compact && 'shrink-0', compact && narrow && 'px-3 pt-3')}>
          <Button variant="outline" size="sm" className="mb-2 w-full" onClick={newChat} data-testid="assistant-new-chat"><Plus /> New chat</Button>
          {list}
        </div>
      )}
      <div className={cn('flex flex-col rounded-xl border border-border bg-card', compact || sheetList ? 'min-h-0 flex-1' : 'min-h-[420px]', narrow && 'rounded-none border-0')}>
        <div className="flex-1 space-y-3 overflow-auto p-4" data-testid="assistant-log">
          {topLine && <p className="text-xs text-muted-foreground" data-testid="assistant-provider-line">{topLine}</p>}
          {!chat?.log.length && <p className="text-sm text-muted-foreground">Ask about your tasks, notes, clips and tables, or ask for something to be written down, logged or planned. Every change is shown to you before it is made.</p>}
          {chat?.log.map((e, i) => (e.kind === 'tool' && e.outcome === 'waiting' && chat.pending?.callId === e.callId ? null : (
            <Entry key={i} e={e} live={!!chat.pending?.ask && e.kind === 'ask' && e.callId === chat.pending.callId} busy={busy}
              onAnswer={(callId, a) => void work(() => api.answer(chat.id, callId, a))} />
          )))}
          {chat?.pending && !chat.pending.ask && (chat.pending.confirmWord
            ? <ConfirmCard key={chat.pending.callId} p={chat.pending} busy={busy} onConfirm={(word) => void work(() => api.decide(chat.id, chat.pending!.callId, 'approve', { confirm: word }))} onCancel={() => void work(() => api.decide(chat.id, chat.pending!.callId, 'reject'))} />
            : <ApprovalCard key={chat.pending.callId} p={chat.pending} busy={busy} onApprove={(edits) => void work(() => api.decide(chat.id, chat.pending!.callId, 'approve', { edits }))} onCancel={() => void work(() => api.decide(chat.id, chat.pending!.callId, 'reject'))} />)}
          {busy && <p className="text-sm text-muted-foreground" data-testid="assistant-busy">Working...</p>}
          <div ref={end} />
        </div>
        <form onSubmit={send} className={cn('border-t border-border p-3', narrow && 'ab-composer bg-background')} data-fab-avoid={narrow ? '' : undefined}>
          <Textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) send(e) }} rows={2} placeholder={chat?.pending ? 'Answer the question above first.' : 'Message the assistant (Enter sends, Shift+Enter makes a new line)'} aria-label="Message" disabled={busy || !!chat?.pending} maxLength={20000} data-testid="assistant-text" />
          <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <label className="flex items-center gap-1.5">Skill
              <select value={skill} onChange={(e) => setSkill(e.target.value)} className="h-7 rounded-md border border-input bg-background px-1.5 text-xs text-foreground" aria-label="Skill for this message" data-testid="assistant-skill">
                <option value="">Let the assistant choose</option>
                {skills.map((s) => <option key={s.id} value={s.name}>{s.name}</option>)}
              </select>
            </label>
            {hasLarge && <label className="flex items-center gap-1.5"><Checkbox checked={large} onCheckedChange={(v) => setLarge(v === true)} data-testid="assistant-large" /> Use the larger model</label>}
            <span className="flex-1" />
            <Button type="submit" size="sm" disabled={busy || !text.trim() || !!chat?.pending} data-testid="assistant-send">Send</Button>
          </div>
        </form>
      </div>
    </div>
  )
}

function Entry({ e, live, busy, onAnswer }: { e: LogEntry; live: boolean; busy: boolean; onAnswer(callId: string, a: AskAnswer | null): void }) {
  if (e.kind === 'user') return <div className="ml-auto max-w-[85%] whitespace-pre-wrap break-words rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground" data-testid="assistant-entry" data-kind="user">{e.text}</div>
  if (e.kind === 'assistant') return (
    <div className="max-w-[min(85%,42rem)]" data-testid="assistant-entry" data-kind="assistant">
      <Answer text={e.text} help={e.help} />
      <p className="mt-0.5 text-[11px] text-muted-foreground">{e.model}{e.tier === 'large' ? ' (larger model)' : ''}</p>
    </div>
  )
  if (e.kind === 'notice') return <p className="rounded-md border border-border bg-background px-3 py-1.5 text-xs text-muted-foreground" data-testid="assistant-entry" data-kind="notice">{e.text}</p>
  if (e.kind === 'ask') {
    // an element this page does not know is shown as its question, in plain text
    if (!e.element || (e.element.kind !== 'choice' && e.element.kind !== 'form')) return <p className="whitespace-pre-wrap break-words rounded-lg bg-muted px-3 py-2 text-sm" data-testid="assistant-entry" data-kind="ask-text">{String((e.element as { question?: unknown } | undefined)?.question ?? '')}</p>
    return (
      <div data-testid="assistant-entry" data-kind="ask">
        <AskCard element={e.element} answer={e.answer} skipped={e.skipped} live={live} busy={busy} onAnswer={(a) => onAnswer(e.callId, a)} onSkip={() => onAnswer(e.callId, null)} />
      </div>
    )
  }
  if (e.kind !== 'tool') return <p className="whitespace-pre-wrap break-words text-sm" data-testid="assistant-entry" data-kind="unknown">{String((e as { text?: unknown }).text ?? '')}</p>
  if (e.link && e.outcome === 'ok') return <div data-testid="assistant-entry" data-kind="tool" data-tool={e.name} data-outcome={e.outcome} data-decision={e.decision}><Receipt title={e.title} edited={e.edited} link={e.link} /></div>
  return (
    <div className="rounded-md border border-border px-3 py-1.5 text-xs" data-testid="assistant-entry" data-kind="tool" data-tool={e.name} data-outcome={e.outcome} data-decision={e.decision}>
      <span className="font-medium">{e.title}</span> <span className="text-muted-foreground">({e.class === 'write' ? 'changes something' : 'reads'})</span>: {toolOutcome(e)}
      <details className="mt-0.5 text-muted-foreground"><summary className="cursor-pointer">Details</summary><pre className="whitespace-pre-wrap break-words font-mono text-[11px]">{e.args}</pre></details>
    </div>
  )
}

/* ------------------------------------------------------------------ skills */

const EMPTY_SKILL = { id: '', name: '', description: '', instructions: '', tools: [] as string[], enabled: true }
function SkillsTab({ ov, run, refresh }: { ov: Overview; run: Run; refresh(): void }) {
  const [form, setForm] = useState(EMPTY_SKILL)
  const own = ov.skills.filter((s) => !s.builtin)
  const save = async (e: FormEvent) => {
    e.preventDefault()
    const { id, ...fields } = form
    const r = await run(() => (id ? api.saveSkill(id, fields) : api.addSkill(fields)), id ? 'Skill saved.' : 'Skill added.')
    if (r) { setForm(EMPTY_SKILL); refresh() }
  }
  return (
    <div>
      <p className="mb-4 text-sm text-muted-foreground">A skill is a way of working you want the assistant to follow: when to use it, how to do it, and which tools it needs. The assistant loads a skill when a request fits it, or you choose one for a message. Updates may add built-in skills; your own skills and your on and off choices are kept.</p>
      <Card title="Built-in skills" testId="assistant-skills-builtin">
        <ul className="divide-y divide-border">
          {ov.skills.filter((s) => s.builtin).map((s) => (
            <li key={s.id} className="flex items-start gap-3 py-2 text-sm" data-testid="assistant-skill-row" data-skill={s.id}>
              <span className="min-w-0 flex-1"><span className="block font-medium">{s.name}</span><span className="block text-xs text-muted-foreground">{s.description} Tools: {s.tools.join(', ') || 'none'}.</span></span>
              <Switch checked={s.enabled} onCheckedChange={(on) => void run(() => api.save({ skills: { [s.id]: { enabled: on } } }))} aria-label={`Use ${s.name}`} data-testid="assistant-skill-on" />
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Your skills" testId="assistant-skills-own">
        {own.length === 0 ? <p className="text-sm text-muted-foreground">None yet. Add one below.</p> : (
          <ul className="divide-y divide-border">
            {own.map((s) => (
              <li key={s.id} className="flex items-start gap-2 py-2 text-sm" data-testid="assistant-skill-row" data-skill={s.id}>
                <span className="min-w-0 flex-1"><span className="block font-medium">{s.name}{s.enabled ? '' : ' (off)'}</span><span className="block text-xs text-muted-foreground">{s.description}</span></span>
                <Button variant="outline" size="sm" onClick={() => setForm({ id: s.id, name: s.name, description: s.description, instructions: s.instructions, tools: s.tools, enabled: s.enabled })} data-testid="assistant-skill-edit">Edit</Button>
                <Button variant="ghost" size="icon-sm" aria-label={`Delete ${s.name}`} title="Delete" onClick={() => void run(() => api.deleteSkill(s.id), 'Skill deleted.').then((r) => { if (r) refresh() })} data-testid="assistant-skill-delete"><Trash2 /></Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title={form.id ? 'Change the skill' : 'Add a skill'} testId="assistant-skill-form">
        <form onSubmit={(e) => void save(e)} className="grid gap-2">
          <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Name, for example: Weekly review" aria-label="Name" maxLength={60} data-testid="assistant-skill-name" />
          <Input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="When to use it, for example: When I ask how my week went." aria-label="When to use it" maxLength={300} data-testid="assistant-skill-description" />
          <Textarea value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} rows={5} placeholder="How to do it, step by step, in your own words." aria-label="Instructions" maxLength={8000} data-testid="assistant-skill-instructions" />
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
            <span className="text-muted-foreground">Tools it needs:</span>
            {ov.tools.filter((t) => t.name !== 'use_skill').map((t) => (
              <label key={t.name} className="flex items-center gap-1.5"><Checkbox checked={form.tools.includes(t.name)} onCheckedChange={(v) => setForm({ ...form, tools: v === true ? [...form.tools, t.name] : form.tools.filter((x) => x !== t.name) })} /> {t.title}</label>
            ))}
          </div>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1.5 text-xs"><Checkbox checked={form.enabled} onCheckedChange={(v) => setForm({ ...form, enabled: v === true })} /> Switched on</label>
            <span className="flex-1" />
            {form.id && <Button type="button" variant="ghost" size="sm" onClick={() => setForm(EMPTY_SKILL)}>Cancel</Button>}
            <Button type="submit" size="sm" disabled={!form.name.trim() || !form.description.trim() || !form.instructions.trim()} data-testid="assistant-skill-save">{form.id ? 'Save skill' : 'Add skill'}</Button>
          </div>
        </form>
      </Card>
    </div>
  )
}

/* ------------------------------------------------------------------ tools */

function ToolsTab({ ov, run }: { ov: Overview; run: Run }) {
  return (
    <div>
      <p className="mb-4 text-sm text-muted-foreground">What the assistant can do in this workspace. A tool that changes something always shows you the change first, unless you allow it without asking; even then it asks whenever the conversation already holds text the assistant read from notes, tables or clips. There is no tool that deletes, sends a message, or reads a private clip.</p>
      <Card title="Tools" testId="assistant-tools">
        <ul className="divide-y divide-border">
          {ov.tools.map((t) => (
            <li key={t.name} className="flex flex-wrap items-center gap-3 py-2 text-sm" data-testid="assistant-tool" data-tool={t.name}>
              <span className="min-w-0 flex-1"><span className="block font-medium">{t.title} <span className="font-normal text-muted-foreground">({t.class === 'write' ? 'changes something' : 'reads'})</span></span><span className="block text-xs text-muted-foreground">{t.description}</span></span>
              {t.class === 'write' && t.alwaysAsk && <span className="text-xs text-muted-foreground" data-testid="assistant-tool-always-ask">Always asks first</span>}
              {t.class === 'write' && !t.alwaysAsk && <label className="flex items-center gap-1.5 text-xs text-muted-foreground">Without asking <Switch checked={t.alwaysAllow} disabled={!t.enabled} onCheckedChange={(on) => void run(() => api.save({ tools: { [t.name]: { alwaysAllow: on } } }))} aria-label={`${t.title} without asking`} data-testid="assistant-tool-always" /></label>}
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground">On <Switch checked={t.enabled} onCheckedChange={(on) => void run(() => api.save({ tools: { [t.name]: { enabled: on } } }))} aria-label={`Use ${t.title}`} data-testid="assistant-tool-on" /></label>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  )
}

/* ------------------------------------------------------------------ knowledge */

function KnowledgeTab({ ov, run, refresh }: { ov: Overview; run: Run; refresh(): void }) {
  const k = ov.settings.knowledge
  const [tables, setTables] = useState(k.tables.join(', '))
  const [embed, setEmbed] = useState(k.embeddingModel)
  const [q, setQ] = useState('')
  const [found, setFound] = useState<{ hits: Hit[]; problem: string } | null>(null)
  const [last, setLast] = useState('')
  const [busy, setBusy] = useState(false)
  const rebuild = async () => {
    setBusy(true)
    const r = await run(() => api.rebuild())
    setBusy(false)
    if (r) { setLast(r.problem || `Up to date: ${r.chunks} pieces, ${r.added} new or changed, ${r.removed} removed.`); refresh() }
  }
  return (
    <div>
      <p className="mb-4 text-sm text-muted-foreground">The assistant answers from what you wrote: it searches an index of your notes, tasks, text clips and the tables you name here. The index is kept on this device and follows your changes. Clips marked private are never in it.</p>
      <Card title="What is searched" testId="assistant-knowledge-sources">
        {(['notes', 'tasks', 'clips'] as const).map((s) => (
          <Row key={s} label={s === 'notes' ? 'Notes' : s === 'tasks' ? 'Tasks' : 'Text clips (not private ones)'}><Switch checked={k[s]} onCheckedChange={(on) => void run(() => api.save({ knowledge: { [s]: on } }))} aria-label={s} data-testid={`assistant-knowledge-${s}`} /></Row>
        ))}
        <Row label="Tables" hint="Names, separated by commas"><Input value={tables} onChange={(e) => setTables(e.target.value)} placeholder="Expenses, Contacts" aria-label="Tables to search" data-testid="assistant-knowledge-tables" /></Row>
        <Row label="Search by meaning" hint="The name of an embedding model at your provider. Empty: search by words only."><Input value={embed} onChange={(e) => setEmbed(e.target.value)} placeholder="for example nomic-embed-text" aria-label="Embedding model" data-testid="assistant-knowledge-embed" /></Row>
        <div className="mt-2 flex justify-end"><Button size="sm" onClick={() => void run(() => api.save({ knowledge: { tables: tables.split(',').map((t) => t.trim()).filter(Boolean), embeddingModel: embed.trim() } }), 'Saved.')} data-testid="assistant-knowledge-save">Save</Button></div>
      </Card>
      <Card title="The index" testId="assistant-knowledge-index" action={<Button variant="outline" size="sm" disabled={busy} onClick={() => void rebuild()} data-testid="assistant-knowledge-rebuild"><RefreshCw /> Update now</Button>}>
        <p className="text-sm" data-testid="assistant-knowledge-status">{ov.knowledge.chunks} piece{ov.knowledge.chunks === 1 ? '' : 's'} of text{k.embeddingModel ? `, ${ov.knowledge.withVectors} of them searchable by meaning` : ''}.</p>
        {last && <p className="mt-1 text-xs text-muted-foreground" data-testid="assistant-knowledge-last">{last}</p>}
        <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (q.trim()) void run(() => api.search(q)).then((r) => { if (r) setFound(r) }) }}>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Try a question to see what the assistant would find" aria-label="Try a search" data-testid="assistant-knowledge-q" />
          <Button type="submit" size="sm" variant="outline" disabled={!q.trim()} data-testid="assistant-knowledge-try">Search</Button>
        </form>
        {found && (
          <div className="mt-3" data-testid="assistant-knowledge-hits">
            {found.problem && <p className="mb-2 text-xs text-destructive">{found.problem}</p>}
            {found.hits.length === 0 ? <p className="text-sm text-muted-foreground">Nothing found.</p> : (
              <ul className="space-y-2">{found.hits.map((h, i) => (
                <li key={i} className="rounded-md border border-border px-3 py-2 text-sm" data-testid="assistant-knowledge-hit" data-kind={h.kind}><span className="font-medium">{h.title}</span> <span className="text-xs text-muted-foreground">({h.kind.replace(/^row:/, 'table ')}, found by {h.by === 'both' ? 'words and meaning' : h.by})</span><p className="mt-0.5 line-clamp-3 whitespace-pre-wrap text-xs text-muted-foreground">{h.text}</p></li>
              ))}</ul>
            )}
          </div>
        )}
      </Card>
    </div>
  )
}

/* ------------------------------------------------------------------ model and limits */

function SettingsTab({ ov, run }: { ov: Overview; run: Run }) {
  const s = ov.settings
  const [kind, setKind] = useState(s.provider.kind)
  const [baseUrl, setBaseUrl] = useState(s.provider.baseUrl)
  const [key, setKey] = useState('')
  const [priorityKey, setPriorityKey] = useState('')
  const [models, setModels] = useState({ small: { ...s.models.small }, large: { ...s.models.large } })
  const [budgets, setBudgets] = useState({ ...s.budgets })
  const [check, setCheck] = useState<{ ok: boolean; problem: string; models: string[] } | null>(null)
  const provider = () => ({ kind, baseUrl: baseUrl.trim(), ...(key.trim() ? { key: key.trim() } : {}), ...(kind === 'relay' && priorityKey.trim() ? { priorityKey: priorityKey.trim() } : {}) })
  const saveAll = async () => {
    const r = await run(() => api.save({ provider: provider(), models, budgets }), 'Saved.')
    if (r) {
      setKey('')
      setPriorityKey('')
    }
  }
  const test = async () => {
    // the address and key are stored first: the server makes the call, the page never does
    const saved = await run(() => api.save({ provider: provider() }))
    if (!saved) return
    setKey('')
    setPriorityKey('')
    const r = await run(() => api.models())
    if (r) setCheck(r)
  }
  const model = (tier: 'small' | 'large', label: string, hint: string) => (
    <Row label={label} hint={hint}>
      <Input value={models[tier].id} onChange={(e) => setModels({ ...models, [tier]: { ...models[tier], id: e.target.value } })} placeholder="Model name" aria-label={`${label} name`} list="assistant-model-names" data-testid={`assistant-model-${tier}`} />
      <Input value={String(models[tier].inPrice)} onChange={(e) => setModels({ ...models, [tier]: { ...models[tier], inPrice: num(e.target.value) } })} aria-label={`${label}: price per million tokens in`} title="Price per million tokens in" className="w-24" inputMode="decimal" />
      <Input value={String(models[tier].outPrice)} onChange={(e) => setModels({ ...models, [tier]: { ...models[tier], outPrice: num(e.target.value) } })} aria-label={`${label}: price per million tokens out`} title="Price per million tokens out" className="w-24" inputMode="decimal" />
    </Row>
  )
  const budget = (name: keyof Settings['budgets'], label: string, hint?: string) => (
    <Row label={label} hint={hint}><Input value={String(budgets[name])} onChange={(e) => setBudgets({ ...budgets, [name]: num(e.target.value) })} aria-label={label} className="w-40" inputMode="decimal" data-testid={`assistant-budget-${name}`} /></Row>
  )
  return (
    <div>
      <Card title="Where the model runs" testId="assistant-provider">
        <Row label="Provider">
          <Segmented<Kind> label="Provider" value={kind} onChange={(v) => { setKind(v); if (v === 'ollama') setBaseUrl('http://127.0.0.1:11434/v1'); if (v === 'relay') setBaseUrl(RELAY_URL) }} options={[{ value: 'relay', label: 'PA Studio AI' }, { value: 'ollama', label: 'On this device (Ollama)' }, { value: 'openai', label: 'My own key' }]} />
        </Row>
        <Row label="Address" hint={kind === 'relay' ? 'The AI service of PA Studio' : kind === 'ollama' ? 'Ollama on this computer' : 'An OpenAI-compatible address, usually ending in /v1'}><Input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://.../v1" aria-label="Provider address" spellCheck={false} data-testid="assistant-base-url" /></Row>
        {kind !== 'ollama' && (
          <Row label="Key" hint={s.provider.hasKey ? 'A key is stored. It is never shown again. Type a new one to replace it.' : 'Stored sealed on this device, sent only to the address above.'}>
            <Input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={s.provider.hasKey ? 'A key is stored' : 'Your key'} aria-label="Key" autoComplete="off" spellCheck={false} data-testid="assistant-key" />
          </Row>
        )}
        {kind === 'relay' && (
          <Row label="Priority key" hint={s.provider.hasPriorityKey ? 'A priority key is stored. Type a new one to replace it.' : 'Optional. Used for the large model (Claude Haiku). Without it, every call uses the free models.'}>
            <Input type="password" value={priorityKey} onChange={(e) => setPriorityKey(e.target.value)} placeholder={s.provider.hasPriorityKey ? 'A key is stored' : 'Priority key'} aria-label="Priority key" autoComplete="off" spellCheck={false} data-testid="assistant-priority-key" />
          </Row>
        )}
        <div className="mt-2 flex items-center gap-3">
          <Button variant="outline" size="sm" onClick={() => void test()} data-testid="assistant-check">Check the connection</Button>
          {check && <span className={cn('text-xs', check.ok ? 'text-muted-foreground' : 'text-destructive')} data-testid="assistant-check-result">{check.ok ? `Connected. ${check.models.length} model${check.models.length === 1 ? '' : 's'} there.` : check.problem}</span>}
        </div>
        <datalist id="assistant-model-names">{check?.models.map((m) => <option key={m} value={m} />)}</datalist>
      </Card>
      {kind === 'relay' ? (
      <Card title="Models" testId="assistant-models">
        <p className="text-xs text-muted-foreground">Every request starts on free models. Claude Haiku is used only when you ask for the large model, when the free model fails twice or says it cannot, or when a request needs many steps. Answers are kept short.</p>
      </Card>
      ) : (
      <Card title="Models" testId="assistant-models">
        <p className="mb-2 text-xs text-muted-foreground">Every request starts on the small model. The large one is used only when you ask for it, when the small one fails twice or says it cannot, or when a request needs many steps. The two numbers are the price per million tokens in and out (0 for a model on this device); they are used for the cost shown and for the cost limits.</p>
        {model('small', 'Small model', 'Used first, for everything')}
        {model('large', 'Large model', 'Optional')}
      </Card>
      )}
      <Card title="Limits" testId="assistant-budgets">
        <p className="mb-2 text-xs text-muted-foreground">Checked before every call to the model. At a limit the assistant stops and says so.</p>
        {budget('requestTokens', 'Tokens for one request')}
        {budget('dayTokens', 'Tokens a day')}
        {budget('requestCost', 'Cost of one request', '0 = no limit')}
        {budget('dayCost', 'Cost a day', '0 = no limit')}
        {budget('maxSteps', 'Tool steps for one request')}
        {budget('escalateAfterSteps', 'Steps before the large model takes over')}
        {budget('answerTokens', 'Length of an answer, in tokens')}
      </Card>
      <div className="flex justify-end"><Button onClick={() => void saveAll()} data-testid="assistant-settings-save">Save</Button></div>
    </div>
  )
}

/* ------------------------------------------------------------------ activity */

function ActivityTab() {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null)
  const [error, setError] = useState('')
  useEffect(() => { api.audit().then((r) => setEntries(r.entries), (e) => setError(errMsg(e))) }, [])
  if (error) return <p className="text-sm text-destructive">{error}</p>
  if (!entries) return <p className="text-sm text-muted-foreground">Loading...</p>
  return (
    <Card title="Every call to the model and every tool call, newest first" testId="assistant-activity" action={<Button variant="outline" size="sm" disabled={!entries.length} onClick={() => downloadText('assistant-activity.json', JSON.stringify(entries, null, 2), 'application/json')}><Download /> Download</Button>}>
      {entries.length === 0 ? <p className="text-sm text-muted-foreground">Nothing yet.</p> : (
        <div className="overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-muted-foreground"><tr><th className="py-1 pr-3">When</th><th className="pr-3">What</th><th className="pr-3">Tokens</th><th className="pr-3">Cost</th><th className="pr-3">Your decision</th><th className="pr-3">Outcome</th><th>Arguments</th></tr></thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id} className="border-t border-border align-top" data-testid="assistant-activity-row" data-kind={e.kind}>
                  <td className="whitespace-nowrap py-1 pr-3">{new Date(e.at).toLocaleString()}</td>
                  <td className="pr-3">{e.kind === 'turn' ? `Model ${e.model}` : `Tool ${e.tool}`}</td>
                  <td className="pr-3">{e.kind === 'turn' ? `${e.tokensIn} in, ${e.tokensOut} out` : ''}</td>
                  <td className="pr-3">{e.kind === 'turn' && e.cost > 0 ? e.cost.toFixed(6) : ''}</td>
                  <td className="pr-3">{e.decision === 'auto' ? 'not needed' : e.decision}</td>
                  <td className="pr-3">{e.outcome}</td>
                  <td className="max-w-80 truncate font-mono" title={e.args}>{e.args}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}
