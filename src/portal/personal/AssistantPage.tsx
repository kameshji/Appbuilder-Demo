/**
 * Assistant (Appbuilder Personal P6; #u-assistant): a chat that works with the person's tables, tasks, notes and
 * clipboard through tools, on a model of their choice (PA Studio AI, a model on this device, or their own key). The
 * server holds the rules (server/core/assistant): this page shows the chat, asks for approval of every change, and lets
 * the person configure the model, the limits, the tools, the skills and the knowledge index, and read what the
 * assistant did. Tools and built-in skills are listed as the server of this version reports them, so an update shows
 * new ones here without a change to this page.
 *
 * Layout (PA Studio redesign): on a computer a quiet rail on the left (new chat, the parts, the chats) and the
 * conversation on the right, with the message box pinned at the bottom; an empty chat shows a greeting with the message
 * box in the middle. Below 640 px the full-screen phone layout stays (the title in the Shell's bar, the chats in a side
 * sheet, the message box as the bottom bar). The message box has a + menu (skills, web search, tools), an effort chip
 * and a send arrow (AssistantBits.tsx). PA Studio AI is shown only by that name: no address, key or model name.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowUp, Bot, Check, Copy, History, Library, MessagesSquare, Cpu, Download, ListChecks, Pencil, Plus, RefreshCw, Rewind, Settings2, Sparkles, Trash2, Wrench, List, Footprints } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { platform, usePlatform } from '@/platform'
import { announceAppChange } from '@/runtime/appEvents'
import type { AiFocus } from './AiSplit'
import { openAppTab } from '../workspace'
import { idCall } from '../identityApi'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { Empty, PageHeader, Panel, PhoneBar, Screen, Segmented, downloadText, errMsg, usePageBar, useToast } from '../kit'
import type { AskAnswer, AskElement, LinkTo, View } from '@/platform/assistant-ui'
import { ViewBlock } from './ChatViews'
import { Answer, ApprovalCard, AskCard, ConfirmCard, PlanCard, Receipt, openWebPage, type PendingCall } from './ChatElements'
import { takeHandoff } from './business'
import { AssistantProfile, BusinessSettings } from './BusinessSettings'
import { FoldPane } from '../fold'
import { AssistantMark, Chip, StatusLine, ThinkingBlock } from './chat/ui'
import { NoticeChip, StepsLine, stepWords } from './chat/steps'
import { ApprovalDeck } from './chat/Deck'
import { ChatLookButton } from './chat/LookDialog'
import { LiveTurn } from './chat/LiveTurn'
import { SayContext } from './chat/RichAnswer'
import { streamCall } from './chat/stream'
import { openMention, useMentionItems } from './chat/mentions'
import { mentionsIn, splitCommand, type Mention } from '@/platform/assistant-commands'
import { answerPlainText } from '@/platform/assistant-answer'
import { LiquidMark } from '../liquid'
import { appTint } from './appColors'
import { Composer, DislikeDialog, FeedbackBar, Folded, LocalPrompt, ThinkingIcon, dismissLocal, dismissedLocal, pinEffort, pinnedEffort, type Effort, type FeedbackKind, type LocalServer } from './AssistantBits'

interface ModelSetting { id: string; inPrice: number; outPrice: number }
export interface Settings {
  provider: { kind: Kind; baseUrl: string; hasKey: boolean; hasPriorityKey: boolean }
  models: { small: ModelSetting; large: ModelSetting }
  budgets: { requestTokens: number; dayTokens: number; requestCost: number; dayCost: number; maxSteps: number; escalateAfterSteps: number; answerTokens: number }
  knowledge: { notes: boolean; tasks: boolean; clips: boolean; tables: string[]; embeddingModel: string; results: number; auto: boolean }
}
interface ToolInfo { name: string; title: string; class: 'read' | 'write'; description: string; enabled: boolean; alwaysAllow: boolean; alwaysAsk?: boolean }
interface Skill { id: string; name: string; description: string; instructions: string; tools: string[]; enabled: boolean; builtin: boolean }
export interface Overview { settings: Settings; tools: ToolInfo[]; skills: Skill[]; today: { tokens: number; cost: number; calls: number }; knowledge: { chunks: number; withVectors: number } }
export type LogEntry =
  | { kind: 'user'; text: string; at: string }
  | { kind: 'assistant'; text: string; at: string; model: string; tier: 'small' | 'large'; help?: LinkTo; thinking?: string }
  | { kind: 'tool'; callId: string; name: string; title: string; class: 'read' | 'write'; args: string; decision: string; outcome: string; note: string; at: string; edited?: boolean; link?: LinkTo; view?: View; undo?: 'can' | 'done' }
  | { kind: 'notice'; text: string; at: string }
  | { kind: 'ask'; callId: string; element: AskElement; answer: AskAnswer | null; skipped?: boolean; at: string }
interface Chat { id: string; title: string; log: LogEntry[]; pending: (PendingCall & { ask?: AskElement }) | null; waiting: boolean; feedback?: Record<number, FeedbackKind> }
interface ChatSummary { id: string; title: string; modifiedOn: string }
type Kind = 'relay' | 'ollama' | 'openai'
const OLLAMA_URL = 'http://127.0.0.1:11434/v1'
/** the model names of PA Studio AI's two tiers: never shown */
const RELAY_TIERS = new Set(['normal', 'priority'])
interface Hit { kind: string; title: string; text: string; by: string; fit?: 'strong' | 'weak'; on?: string }
interface AuditEntry { id: number; at: string; kind: string; provider: string; model: string; tokensIn: number; tokensOut: number; cost: number; tool: string; args: string; decision: string; outcome: string }
interface DeviceCheck { memoryGB: number; cpus: number; platform: string; gpus: { name: string; memoryMB: number | null }[]; verdict: 'good' | 'ok' | 'slow' | 'no'; say: string }
type Tab = 'chat' | 'skills' | 'tools' | 'knowledge' | 'settings' | 'activity'
type Part = Exclude<Tab, 'chat'>

const api = {
  overview: () => idCall<Overview>('GET', '/assistant'),
  save: (change: unknown) => idCall<Overview>('PUT', '/assistant/settings', change),
  models: () => idCall<{ ok: boolean; problem: string; models: string[] }>('POST', '/assistant/models', {}),
  local: () => idCall<{ device: DeviceCheck; servers: LocalServer[] }>('GET', '/assistant/local'),
  chats: () => idCall<{ chats: ChatSummary[] }>('GET', '/assistant/chats'),
  newChat: () => idCall<Chat>('POST', '/assistant/chats', {}),
  chat: (id: string) => idCall<Chat>('GET', `/assistant/chats/${encodeURIComponent(id)}`),
  deleteChat: (id: string) => idCall<{ ok: true }>('DELETE', `/assistant/chats/${encodeURIComponent(id)}`),
  // the three calls that make the assistant answer come in as a stream (chat/stream.ts)
  say: (id: string, text: string, o: { skill: string; effort: Effort; web: boolean; app?: string; focus?: AiFocus; mentions?: Mention[] }) => streamCall<Chat>(`/assistant/chats/${encodeURIComponent(id)}/messages`, { text, ...(o.skill ? { skill: o.skill } : {}), ...(o.effort !== 'balanced' ? { effort: o.effort } : {}), ...(o.web ? { web: true } : {}), ...(o.mentions?.length ? { mentions: o.mentions } : {}), ...(o.focus ? { focus: o.focus } : o.app ? { app: o.app } : {}) }),
  decide: (id: string, callId: string, decision: 'approve' | 'reject', o: { confirm?: string; edits?: Record<string, string>; all?: boolean; note?: string } = {}) => streamCall<Chat>(`/assistant/chats/${encodeURIComponent(id)}/decision`, { callId, decision, ...(o.confirm !== undefined ? { confirm: o.confirm } : {}), ...(o.edits ? { edits: o.edits } : {}), ...(o.all ? { all: true } : {}), ...(o.note ? { note: o.note.slice(0, 500) } : {}) }),
  undo: (id: string, callId: string) => idCall<Chat>('POST', `/assistant/chats/${encodeURIComponent(id)}/undo`, { callId }),
  rewind: (id: string, index: number, to: 'answer' | 'before') => idCall<Chat>('POST', `/assistant/chats/${encodeURIComponent(id)}/rewind`, { index, to }),
  answer: (id: string, callId: string, answer: AskAnswer | null) => streamCall<Chat>(`/assistant/chats/${encodeURIComponent(id)}/answer`, answer === null ? { callId, skip: true } : { callId, answer }),
  feedback: (id: string, b: { index: number; kind: FeedbackKind | 'none'; expected?: string; got?: string }) => idCall<{ ok: true; feedback: Record<number, FeedbackKind> }>('POST', `/assistant/chats/${encodeURIComponent(id)}/feedback`, b),
  deleteSkill: (id: string) => idCall<{ ok: true }>('DELETE', `/assistant/skills/${encodeURIComponent(id)}`),
  rebuild: () => idCall<{ chunks: number; added: number; removed: number; embedded: number; withVectors: number; problem: string }>('POST', '/assistant/knowledge/rebuild', {}),
  search: (query: string) => idCall<{ hits: Hit[]; problem: string }>('POST', '/assistant/knowledge/search', { query }),
  audit: () => idCall<{ entries: AuditEntry[] }>('GET', '/assistant/audit?limit=300'),
  links: () => idCall<{ links: SavedLink[] }>('GET', '/assistant/links'),
  removeLink: (id: string) => idCall<{ ok: true }>('DELETE', `/assistant/links/${encodeURIComponent(id)}`),
}
/** a link saved for the assistant (server/core/assistant/links.ts) */
interface SavedLink { id: string; url: string; host: string; title: string; description: string; savedOn: string }
/** the overview the chat needs (the assistant button's side chat, src/portal/quick, loads it the same way) */
export const loadAssistantOverview = (): Promise<Overview> => api.overview()
/** the conversation shown last, so the page and the side chat continue the same one */
let lastChatId: string | null = null
/** the local check runs once per page load (it asks a few ports of this computer) */
let localCheck: Promise<{ device: DeviceCheck; servers: LocalServer[] }> | null = null
const checkLocal = () => (localCheck ??= api.local().catch((e) => { localCheck = null; throw e }))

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
/** what the person reads about where the model runs; PA Studio AI by its name only */
export function providerText(s: Settings): string {
  if (s.provider.kind === 'relay') return 'PA Studio AI: your messages and what the tools read go to the AI service of PA Studio.'
  if (s.provider.kind === 'ollama') return 'A model on this device: nothing leaves this computer.'
  return `Your own key: your messages and what the tools read go to ${s.provider.baseUrl || 'the provider you set'}, nowhere else.`
}
/** the model name under an answer: none for PA Studio AI */
export const modelLabel = (e: { model: string; tier: 'small' | 'large' }, relay: boolean): string => (relay || RELAY_TIERS.has(e.model) ? '' : `${e.model}${e.tier === 'large' ? ' (larger model)' : ''}`)
/** "Good morning" by the hour of this computer */
export function greeting(d = new Date()): string {
  const h = d.getHours()
  return h < 5 ? 'Working late?' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}
const num = (v: string): number => (v.trim() === '' || Number.isNaN(Number(v)) ? 0 : Number(v))
const sameUrl = (a: string, b: string) => a.replace(/\/+$/, '').replace('localhost', '127.0.0.1') === b.replace(/\/+$/, '').replace('localhost', '127.0.0.1')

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

const PARTS: { value: Part; label: string; icon: typeof Bot }[] = [
  { value: 'skills', label: 'Skills', icon: Sparkles },
  { value: 'tools', label: 'Tools', icon: Wrench },
  { value: 'knowledge', label: 'Knowledge', icon: Library },
  { value: 'settings', label: 'Model and limits', icon: Settings2 },
  { value: 'activity', label: 'Activity', icon: History },
]
const PART_TEXT: Record<Part, string> = {
  skills: 'Ways of working the assistant follows: when to use each, how to do it, and which tools it needs. Choose one for a message with the + button.',
  tools: 'What the assistant can do in this workspace.',
  knowledge: 'What the assistant searches to answer from what you wrote.',
  settings: 'Where the model runs, and the limits of every request.',
  activity: 'Every call to the model and every tool call.',
}

/* ------------------------------------------------------------------ the conversations (shared by the page's rail and its chat) */

export interface Chats {
  chats: ChatSummary[]
  chat: Chat | null
  setChat: React.Dispatch<React.SetStateAction<Chat | null>>
  busy: boolean
  work(fn: () => Promise<Chat>): Promise<void>
  open(id: string): void
  startNew(): void
  remove(id: string): void
}
/** resume: open the chat used last (the Assistant page and the side chat); an app's own chat starts empty */
export function useChats(onUsed: () => void, enabled = true, resume = true): Chats {
  const { toast } = useToast()
  const [chats, setChats] = useState<ChatSummary[]>([])
  const [chat, setChat] = useState<Chat | null>(null)
  const [busy, setBusy] = useState(false)
  const used = useRef(onUsed)
  used.current = onUsed
  const loadChats = useCallback(() => (enabled ? api.chats().then((r) => setChats(r.chats), () => {}) : Promise.resolve()), [enabled])
  useEffect(() => { void loadChats() }, [loadChats])
  useEffect(() => { if (enabled && resume && lastChatId) api.chat(lastChatId).then(setChat, () => { lastChatId = null }) }, [enabled, resume])
  useEffect(() => { if (chat && resume) lastChatId = chat.id }, [chat, resume])
  const work = useCallback(async (fn: () => Promise<Chat>) => {
    setBusy(true)
    try {
      setChat(await fn())
    } catch (e) {
      toast(errMsg(e), 'error')
    } finally {
      setBusy(false)
      void loadChats()
      used.current()
    }
  }, [toast, loadChats])
  return {
    chats, chat, setChat, busy, work,
    open: (id) => void work(() => api.chat(id)),
    startNew: () => { if (resume) lastChatId = null; setChat(null) },
    remove: (id) => void api.deleteChat(id).then(() => { if (lastChatId === id) lastChatId = null; setChat((c) => (c?.id === id ? null : c)); void loadChats() }, (e) => toast(errMsg(e), 'error')),
  }
}

function ChatList({ s, onPick, className }: { s: Chats; onPick?(): void; className?: string }) {
  if (!s.chats.length) return <p className="px-2 py-1 text-xs text-muted-foreground">No chats yet.</p>
  return (
    <ul className={cn('relative flex min-w-0 flex-col gap-0.5', className)} data-testid="assistant-chats">
      <LiquidMark selector='[data-testid="assistant-chat-item"][data-current="true"]' selected={s.chat?.id ?? ''} color={appTint('assistant', 10)} />
      {s.chats.map((c) => (
        <li key={c.id} className={cn('group relative flex items-center rounded-md text-sm', s.chat?.id === c.id ? 'text-foreground' : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground')} data-testid="assistant-chat-item" data-current={s.chat?.id === c.id ? 'true' : undefined} data-id={c.id}>
          <button type="button" className="min-w-0 flex-1 truncate px-2.5 py-1.5 text-left max-sm:py-2.5" onClick={() => { onPick?.(); s.open(c.id) }} title={c.title}>{c.title}</button>
          <button type="button" aria-label={`Delete ${c.title}`} title="Delete chat" className="px-1.5 text-muted-foreground opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 max-sm:px-3 max-sm:opacity-100" onClick={() => s.remove(c.id)}><Trash2 className="size-3.5" /></button>
        </li>
      ))}
    </ul>
  )
}

/* ------------------------------------------------------------------ the page */

export function AssistantPage() {
  const { toast } = useToast()
  // a paired phone chats and approves; skills, tools, the index and the model are set on the computer
  const device = usePlatform((s) => s.session?.device === true)
  const [tab, setTab] = useState<Tab>('chat')
  const [ov, setOv] = useState<Overview | null>(null)
  const [error, setError] = useState('')
  const [sheet, setSheet] = useState(false)
  const bar = usePageBar()
  const refresh = useCallback(() => api.overview().then((o) => { setOv(o); setError('') }, (e) => setError(errMsg(e))), [])
  useEffect(() => { void refresh() }, [refresh])
  const chats = useChats(() => void refresh(), !!ov)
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

  if (error && !ov) return <Empty icon={Bot} title="Assistant" description={error} className="m-6" />
  if (!ov) return <p className="p-6 text-sm text-muted-foreground max-sm:p-4">Loading...</p>
  const ready = !!ov.settings.models.small.id
  const relay = ov.settings.provider.kind === 'relay'
  const hint = !ready && tab === 'chat' && (
    <p className="rounded-2xl border border-border/70 bg-card/70 px-4 py-2.5 text-sm backdrop-blur max-sm:m-0 max-sm:rounded-none max-sm:border-0 max-sm:border-b" data-testid="assistant-setup-hint">
      {device ? 'No model is set yet. Choose one on the computer: Assistant, then "Model and limits".'
        : <>{relay ? 'PA Studio AI is not set up on this device yet. ' : 'No model is set yet. '}<button type="button" className="font-medium underline" onClick={() => setTab('settings')}>Choose a model</button>{relay ? ': one on this device, or your own key.' : ' first: one that runs on this device, or your own key for an OpenAI-compatible service.'}</>}
    </p>
  )
  const manage = device ? undefined : (p: 'skills' | 'tools') => setTab(p)
  const partBody = tab !== 'chat' && (
    <>
      {tab === 'skills' && <SkillsTab ov={ov} run={run} refresh={refresh} />}
      {tab === 'tools' && <ToolsTab ov={ov} run={run} />}
      {tab === 'knowledge' && <KnowledgeTab ov={ov} run={run} refresh={refresh} />}
      {tab === 'settings' && <SettingsTab ov={ov} run={run} refresh={refresh} />}
      {tab === 'activity' && <ActivityTab />}
    </>
  )

  /* ---------------------------------------------- below 640 px: the full-screen phone layout */
  if (bar) {
    const parts = <Segmented<Tab> label="Part of the assistant" value={tab} onChange={setTab} options={[{ value: 'chat', label: 'Chat' }, ...PARTS.map((p) => ({ value: p.value, label: p.label }))]} />
    return (
      <div data-testid="assistant-page" data-tab={tab} className="flex h-full min-h-0 flex-col">
        <PageHeader title="Assistant" />
        <Screen
          className="min-h-0 flex-1"
          // the six parts are one row that moves sideways
          strip={!device ? <div className="overflow-x-auto px-3 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&_[role=radiogroup]]:w-max">{parts}</div> : null}
          bodyClassName={tab === 'chat' ? 'max-sm:flex max-sm:flex-col max-sm:overflow-hidden' : 'max-sm:px-4 max-sm:py-4'}
        >
          {hint}
          {tab === 'chat' ? <ChatTab ov={ov} onUsed={refresh} chats={chats} onManage={manage} topLine={<>{providerText(ov.settings)} <span data-testid="assistant-usage">{usageText(ov.today)}</span>.</>} /> : partBody}
        </Screen>
      </div>
    )
  }

  /* ---------------------------------------------- a computer: the rail and the conversation */
  // folded (the thin pane) or open, the rail is one layout that only widens: new chat and the parts keep their places,
  // their names and the chats fade in beside them
  const fade = (folded: boolean) => cn('transition-opacity duration-300 ease-fluid motion-reduce:transition-none', folded && 'opacity-0')
  const partButton = (p: { value: Tab; label: string; icon: typeof Bot }, folded: boolean) => (
    <button key={p.value} type="button" onClick={() => { setTab(p.value); setSheet(false) }} aria-current={tab === p.value ? 'page' : undefined} title={folded ? p.label : undefined}
      className={cn('relative flex h-8 w-full items-center gap-2.5 overflow-hidden whitespace-nowrap rounded-md px-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40', tab === p.value ? 'font-medium text-foreground' : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground')}
      data-testid="assistant-part" data-part={p.value}>
      <p.icon className="size-4 shrink-0" aria-hidden /><span className={cn('min-w-0 truncate', fade(folded))}>{p.label}</span>
    </button>
  )
  const startNew = () => { chats.startNew(); setTab('chat'); setSheet(false) }
  const rail = (folded = false) => (
    <>
      <div className="p-3 pb-2">
        <Button variant="outline" className="w-full justify-start gap-2.5 overflow-hidden whitespace-nowrap px-[7px]" onClick={startNew} title={folded ? 'New chat' : undefined} aria-label="New chat" data-testid="assistant-new-chat"><Plus /><span className={fade(folded)}>New chat</span></Button>
      </div>
      <nav className="relative grid gap-0.5 px-3" aria-label="Parts of the assistant">
        <LiquidMark selector='[data-testid="assistant-part"][aria-current="page"]' selected={tab} color={appTint('assistant', 14)} testId="assistant-part-liquid" />
        {partButton({ value: 'chat', label: 'Chat', icon: MessagesSquare }, folded)}
        {!device && PARTS.map((p) => partButton(p, folded))}
      </nav>
      <div className={cn('flex min-h-0 flex-1 flex-col', fade(folded), folded && 'pointer-events-none')} inert={folded}>
        <p className="whitespace-nowrap px-5 pb-1.5 pt-5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Chats</p>
        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 pb-3"><ChatList s={chats} onPick={() => { setTab('chat'); setSheet(false) }} /></div>
      </div>
    </>
  )
  // the foot of the chats card: today's use, and the gear for how the chat looks
  const usage = (
    <div className="flex items-center gap-1">
      <p className="min-w-0 flex-1 truncate px-2 text-xs text-muted-foreground" data-testid="assistant-usage">{usageText(ov.today)}</p>
      <ChatLookButton className="shrink-0" />
    </div>
  )
  return (
    <div data-testid="assistant-page" data-tab={tab} className="flex h-full min-h-0">
      {/* the chats float as a frosted card over the page's colours, like the menu island */}
      <FoldPane name="assistant-rail" label="Chats" width="w-64" className="hidden md:mr-2 md:flex" box="pa-pane md:inset-y-3 md:left-2 md:rounded-[22px] md:border md:border-border/70 md:bg-card/75 md:backdrop-blur-xl md:shadow-[0_10px_30px_-18px_oklch(0.35_0.1_277/0.45)]" testId="assistant-rail" footer={usage}>{rail}</FoldPane>
      <section className="flex min-w-0 flex-1 flex-col">
        {/* 640 to 768 px: no rail; its parts and chats open in a side sheet */}
        <div className="flex items-center gap-1 border-b border-border px-3 py-2 md:hidden">
          <Button variant="ghost" size="sm" onClick={() => setSheet(true)} data-testid="assistant-chats-open"><List /> Chats</Button>
          <span className="min-w-0 flex-1 truncate px-2 text-sm font-medium">{tab === 'chat' ? (chats.chat?.title ?? 'Assistant') : PARTS.find((p) => p.value === tab)?.label}</span>
          <Button variant="ghost" size="icon" aria-label="New chat" title="New chat" onClick={startNew} data-testid="assistant-new-chat-strip"><Plus /></Button>
        </div>
        <Sheet open={sheet} onOpenChange={setSheet}>
          <SheetContent side="left" className="w-72 gap-0 p-0" data-testid="assistant-chats-sheet">
            <SheetTitle className="sr-only">Assistant</SheetTitle>
            <SheetDescription className="sr-only">The parts of the assistant and your chats.</SheetDescription>
            <div className="flex h-full min-h-0 flex-col pt-8">{rail()}<div className="border-t border-border px-3 py-3">{usage}</div></div>
          </SheetContent>
        </Sheet>
        {tab === 'chat'
          ? <ChatTab ov={ov} onUsed={refresh} chats={chats} onManage={manage} hint={hint || null} full device={device} />
          : (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="mx-auto w-full max-w-3xl px-6 py-8 md:px-10">
                <div className="mb-6 flex flex-wrap items-end gap-3">
                  <div className="min-w-0 flex-1">
                    <h1 className="text-xl font-semibold tracking-tight">{PARTS.find((p) => p.value === tab)!.label}</h1>
                    <p className="mt-0.5 text-sm text-muted-foreground">{PART_TEXT[tab]}</p>
                  </div>
                  {tab === 'skills' && <AddSkillButton />}
                </div>
                {partBody}
              </div>
            </div>
          )}
      </section>
    </div>
  )
}

type Run = <R>(fn: () => Promise<R>, done?: string) => Promise<R | null>

/* ------------------------------------------------------------------ chat */

/**
 * compact: the narrow side chat of the assistant button (one column, the list of chats kept short). full: the page on
 * a computer (the greeting and the message box in the middle of an empty chat; the rail is the page's).
 */
export function ChatTab({ ov, onUsed, compact, topLine, chats: shared, onManage, hint, full, device, app: appProp, focus, onChange, fresh, placeholder }: {
  ov: Overview; onUsed(): void; compact?: boolean
  /** phone width: the provider line and the usage, at the top of the log */
  topLine?: ReactNode
  /** the page's conversations (its rail lists them); the side chat keeps its own */
  chats?: Chats
  onManage?(part: 'skills' | 'tools'): void
  hint?: ReactNode
  full?: boolean
  device?: boolean
  /** the app open beside this chat ("Change with AI"): sent with each message, and a new app made here opens in its place */
  app?: string
  /** what is open beside this chat (AiSplit.tsx): sent with each message; an app here counts as `app` */
  focus?: AiFocus
  /** a change the assistant made (a tool that ran, or its undo): the page beside the chat shows it */
  onChange?(): void
  /** start empty instead of the chat used last */
  fresh?: boolean
  placeholder?: string
}) {
  const { toast } = useToast()
  const app = focus?.kind === 'app' ? focus.id : appProp
  const own = useChats(onUsed, !shared, !fresh)
  const s = shared ?? own
  const chat = s.chat
  // below 640 px: no card; the page's chat list is a side sheet opened from the bar, the composer is the bottom bar
  const narrow = !!usePageBar()
  const [listOpen, setListOpen] = useState(false)
  const [text, setText] = useState('')
  const [skill, setSkill] = useState('')
  const [web, setWeb] = useState(false)
  // what was named with "@" in the box (its text keeps the name; mentionsIn checks it is still there)
  const [picked, setPicked] = useState<Mention[]>([])
  const mentionItems = useMentionItems()
  const mentionsProp = useMemo(() => ({ items: mentionItems.items, load: mentionItems.load, onPick: (m: Mention) => setPicked((x) => [...x, m]) }), [mentionItems.items, mentionItems.load])
  const [effort, setEffort] = useState<Effort>(() => pinnedEffort() ?? 'balanced')
  // the deck of several changes the person put off with "Later" (by the call it showed): the card waits in the chat
  const [deckLater, setDeckLater] = useState<string | null>(null)
  const [pinned, setPinned] = useState(() => pinnedEffort() !== null)
  const [dislikeAt, setDislikeAt] = useState<number | null>(null)
  const [up, setUp] = useState(false)
  const [local, setLocal] = useState<LocalServer | null>(null)
  const [connecting, setConnecting] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [chat?.log.length, chat?.pending, s.busy])
  // a new chat starts at Balanced unless an effort is pinned
  const chatId = chat?.id ?? null
  useEffect(() => { if (!chatId && !pinnedEffort()) setEffort('balanced') }, [chatId])
  // a local inference app on this device: asked once on the start screen whether to connect it
  const provider = ov.settings.provider
  useEffect(() => {
    if (!full || device) return
    let live = true
    checkLocal().then((r) => {
      if (!live) return
      const found = r.servers.find((x) => x.models.length > 0 && !dismissedLocal().includes(x.baseUrl) && !(provider.kind !== 'relay' && sameUrl(provider.baseUrl, x.baseUrl)))
      setLocal(found ?? null)
    }, () => {})
    return () => { live = false }
  }, [full, device, provider.kind, provider.baseUrl])

  // a page the person asked to open: opened once, when the answer comes (not when an old chat is read again)
  const opened = useRef<{ chat: string | null; seen: Set<string> }>({ chat: null, seen: new Set() })
  useEffect(() => {
    if (!chat) return
    const pages = chat.log.filter((e): e is Extract<LogEntry, { kind: 'tool' }> => e.kind === 'tool' && e.name === 'open_web_page' && e.outcome === 'ok' && !!e.link)
    if (opened.current.chat !== chat.id) {
      opened.current = { chat: chat.id, seen: new Set(pages.map((e) => e.callId)) }
      return
    }
    for (const e of pages) {
      if (opened.current.seen.has(e.callId)) continue
      opened.current.seen.add(e.callId)
      void openWebPage(e.link!.href)
    }
  }, [chat])

  // an app made or changed here, or such a change undone: an open app shows it at once; one made beside an app opens in its place
  const apps = useRef<{ chat: string | null; seen: Set<string> }>({ chat: null, seen: new Set() })
  useEffect(() => {
    if (!chat) return
    const done = chat.log.filter((e): e is Extract<LogEntry, { kind: 'tool' }> => e.kind === 'tool' && e.outcome === 'ok' && e.view?.type === 'app')
    const key = (e: Extract<LogEntry, { kind: 'tool' }>) => `${e.callId}:${e.undo ?? ''}`
    if (apps.current.chat !== chat.id) {
      apps.current = { chat: chat.id, seen: new Set(done.map(key)) }
      return
    }
    for (const e of done) {
      if (apps.current.seen.has(key(e)) || e.view?.type !== 'app') continue
      apps.current.seen.add(key(e))
      const v = e.view
      if (v.made && e.undo !== 'done' && app) void platform.tables.refreshDefs?.().then(() => openAppTab(v.app), () => openAppTab(v.app))
      else announceAppChange(v.app)
    }
  }, [chat, app])

  // any change the assistant made here (a tool that ran, or its undo): the page beside the chat is told
  const changes = useRef<{ chat: string | null; seen: Set<string> }>({ chat: null, seen: new Set() })
  const changed = useRef(onChange)
  changed.current = onChange
  useEffect(() => {
    if (!chat) return
    const done = chat.log.filter((e): e is Extract<LogEntry, { kind: 'tool' }> => e.kind === 'tool' && e.outcome === 'ok')
    const key = (e: Extract<LogEntry, { kind: 'tool' }>) => `${e.callId}:${e.undo ?? ''}`
    if (changes.current.chat !== chat.id) {
      changes.current = { chat: chat.id, seen: new Set(done.map(key)) }
      return
    }
    const fresh = done.filter((e) => !changes.current.seen.has(key(e)))
    for (const e of fresh) changes.current.seen.add(key(e))
    if (fresh.length) changed.current?.()
  }, [chat])

  const send = (e: FormEvent) => {
    e.preventDefault()
    const t = text.trim()
    if (!t || s.busy || chat?.pending) return
    if (pageCommand(t)) return
    const { mentions, rest } = mentionsIn(t, picked)
    setText('')
    setPicked([])
    // "@" a name alone: it opens; with a question, the question is about it
    if (mentions.length && !rest) { for (const m of mentions) openMention(m); return }
    say(t, false, { mentions })
  }
  /** the "/" commands the page does (assistant-commands.ts): true when done here */
  const pageCommand = (t: string): boolean => {
    const cmd = splitCommand(t)
    if (!cmd || cmd.command.where !== 'page') return false
    const { rest } = cmd
    switch (cmd.command.name) {
      case '/new': s.startNew(); setText(''); return true
      case '/bill': setText(''); location.hash = '#u-business?tab=bills&new=1'; return true
      case '/web':
        setText('')
        if (rest) say(rest, false, { web: true })
        else setWeb(true)
        return true
      case '/skill': {
        const skills = ov.skills.filter((x) => x.enabled)
        // the longest skill name the words start with
        const hit = [...skills].sort((a, b) => b.name.length - a.name.length).find((x) => rest.toLowerCase() === x.name.toLowerCase() || rest.toLowerCase().startsWith(`${x.name.toLowerCase()} `))
        if (!hit) { toast(rest ? `There is no skill "${rest.slice(0, 40)}". Your skills: ${skills.map((x) => x.name).join(', ') || 'none yet'}.` : `Type /skill, the skill's name, then the question. Your skills: ${skills.map((x) => x.name).join(', ') || 'none yet'}.`, 'error'); return true }
        const question = rest.slice(hit.name.length).trim()
        setText('')
        if (question) say(question, false, { skill: hit.name })
        else setSkill(hit.name)
        return true
      }
    }
    return false
  }
  /** fresh: a new chat whatever is open (a question handed over from Today); o: what this message alone asks for */
  const say = (t: string, fresh: boolean, o: { web?: boolean; skill?: string; mentions?: Mention[] } = {}) => {
    const w = o.web ?? web
    setWeb(false)
    void s.work(async () => {
      const c = (fresh ? null : chat) ?? (await api.newChat())
      // shown at once, before the answer is there
      s.setChat({ ...c, log: [...c.log, { kind: 'user', text: t, at: new Date().toISOString() }] })
      return api.say(c.id, t, { skill: o.skill ?? skill, effort, web: w, ...(o.mentions?.length ? { mentions: o.mentions } : {}), ...(focus ? { focus } : app ? { app } : {}) })
    })
  }
  /** an edited message: the chat goes back to before it (later messages leave), and the new text is sent in its place */
  const resend = (index: number, t: string) => {
    if (!chat || s.busy) return
    const id = chat.id
    void s.work(async () => {
      const c = await api.rewind(id, index, 'before')
      s.setChat({ ...c, log: [...c.log, { kind: 'user', text: t, at: new Date().toISOString() }] })
      return api.say(id, t, { skill, effort, web: false, ...(focus ? { focus } : app ? { app } : {}) })
    })
  }
  // a question asked on Today (business.ts askAssistant): sent once, in a new chat, when the page opens
  const handed = useRef(false)
  useEffect(() => {
    if (compact || handed.current) return
    handed.current = true
    const t = takeHandoff()
    if (t) say(t, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const feedback = async (index: number, kind: FeedbackKind | 'none', expected?: string, got?: string): Promise<boolean> => {
    if (!chat) return false
    const id = chat.id
    try {
      const r = await api.feedback(id, { index, kind, ...(expected !== undefined ? { expected, got } : {}) })
      s.setChat((c) => (c && c.id === id ? { ...c, feedback: r.feedback } : c))
      return true
    } catch (err) {
      toast(errMsg(err), 'error')
      return false
    }
  }
  const connect = async (x: LocalServer) => {
    setConnecting(true)
    try {
      await api.save({ provider: { kind: 'ollama', baseUrl: x.baseUrl }, models: { small: { id: x.models[0], inPrice: 0, outPrice: 0 }, large: { id: '', inPrice: 0, outPrice: 0 } } })
      dismissLocal(x.baseUrl)
      setLocal(null)
      toast(`Connected to ${x.app}. The assistant now uses ${x.models[0]} on this device.`)
      onUsed()
    } catch (err) {
      toast(errMsg(err), 'error')
    } finally {
      setConnecting(false)
    }
  }

  const relay = provider.kind === 'relay'
  const empty = !chat?.log.length
  const composer = (large = false) => (
    <Composer
      text={text} onText={setText} onSend={send} disabled={s.busy || !!chat?.pending} canSend={!s.busy && !!text.trim() && !chat?.pending}
      placeholder={chat?.pending ? 'Answer the question above first.' : empty ? (placeholder ?? 'Ask anything. Type / for shortcuts, @ to name an app, list or note') : 'Reply to the assistant'}
      skills={ov.skills.filter((x) => x.enabled)} skill={skill} onSkill={setSkill}
      tools={ov.tools.filter((t) => t.name !== 'use_skill').map((t) => ({ name: t.name, title: t.title, enabled: t.enabled }))}
      web={web} onWeb={setWeb} effort={effort} pinned={pinned}
      onEffort={(x) => { setEffort(x); if (pinned) pinEffort(x) }}
      onPin={(on) => { pinEffort(on ? effort : null); setPinned(on) }}
      onManage={onManage} large={large} mentions={mentionsProp}
    />
  )

  // several changes waiting: the deck in the middle of the screen, unless the person put it off ("Later")
  const several = !!chat?.pending && !chat.pending.ask && !chat.pending.confirmWord && chat.pending.name !== 'set_up_lists' && (chat.pending.more > 0 || (chat.pending.same?.length ?? 0) > 0)
  const deck = several && deckLater !== chat!.pending!.callId && chat?.pending ? (
    <ApprovalDeck call={chat.pending} busy={s.busy}
      onDecide={(d, note) => void s.work(() => api.decide(chat.id, chat.pending!.callId, d === 'approve' ? 'approve' : 'reject', { note: d === 'remove' ? `Take this step out of the plan.${note ? ` ${note}` : ''}` : note }))}
      onApproveAll={() => void s.work(() => api.decide(chat.id, chat.pending!.callId, 'approve', { all: true }))}
      onLater={() => setDeckLater(chat.pending!.callId)} />
  ) : null
  const log = (
    <>
      {deck}
      {chat?.log.length ? <LogView chat={chat} busy={s.busy} relay={relay} onWork={s.work} onFeedback={feedback} onDislike={setDislikeAt} onResend={resend} onSay={(t) => { if (!s.busy && !chat?.pending) say(t, false) }} /> : null}
      {chat?.pending && !chat.pending.ask && (chat.pending.confirmWord
        ? <ConfirmCard key={chat.pending.callId} p={chat.pending} busy={s.busy} onConfirm={(word) => void s.work(() => api.decide(chat.id, chat.pending!.callId, 'approve', { confirm: word }))} onCancel={() => void s.work(() => api.decide(chat.id, chat.pending!.callId, 'reject'))} />
        : chat.pending.name === 'set_up_lists'
        ? <PlanCard key={chat.pending.callId} p={chat.pending} busy={s.busy} onApprove={(edits) => void s.work(() => api.decide(chat.id, chat.pending!.callId, 'approve', { edits }))} onCancel={() => void s.work(() => api.decide(chat.id, chat.pending!.callId, 'reject'))} />
        : <ApprovalCard key={chat.pending.callId} p={chat.pending} busy={s.busy} onOpenDeck={several ? () => setDeckLater(null) : undefined} onApprove={(edits) => void s.work(() => api.decide(chat.id, chat.pending!.callId, 'approve', { edits }))} onApproveAll={() => void s.work(() => api.decide(chat.id, chat.pending!.callId, 'approve', { all: true }))} onCancel={() => void s.work(() => api.decide(chat.id, chat.pending!.callId, 'reject'))} />)}
      {s.busy && <LiveTurn />}
      <div ref={end} />
    </>
  )
  const dislike = (
    <DislikeDialog open={dislikeAt !== null} onOpenChange={(o) => { if (!o) setDislikeAt(null) }}
      onSend={async (expected, got) => { const ok = dislikeAt !== null && (await feedback(dislikeAt, 'dislike', expected, got)); if (ok) toast('Thank you. Your feedback is saved.'); return ok }} />
  )
  const topButton = up && (
    <button type="button" onClick={() => scroller.current?.scrollTo({ top: 0, behavior: 'smooth' })} aria-label="Back to top" title="Back to top"
      className="absolute -top-11 left-1/2 inline-flex size-8 -translate-x-1/2 items-center justify-center rounded-full border border-border bg-background text-muted-foreground shadow-sm hover:text-foreground"
      data-testid="assistant-top"><ArrowUp className="size-4" /></button>
  )
  const onScroll = () => setUp((scroller.current?.scrollTop ?? 0) > 400)

  /* ---------------------------------------------- the page on a computer */
  if (full) {
    if (empty && !chat?.pending) return (
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto" data-testid="assistant-start">
        <div className="m-auto flex w-full max-w-2xl flex-col gap-5 px-6 py-10">
          <div className="text-center">
            <h1 className="text-[30px] font-semibold tracking-tight" data-testid="assistant-greeting">{greeting()}. <span className="pa-name">What can I help with?</span></h1>
            <p className="mt-1.5 text-sm text-muted-foreground" data-testid="assistant-provider-line">{providerText(ov.settings)}</p>
          </div>
          {hint}
          {composer(true)}
          {local && <LocalPrompt server={local} busy={connecting} onConnect={() => void connect(local)} onDismiss={() => { dismissLocal(local.baseUrl); setLocal(null) }} />}
          <div ref={end} />
          {s.busy && <LiveTurn className="flex justify-center" />}
        </div>
        {dislike}
      </div>
    )
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-3xl space-y-5 px-6 py-8" data-testid="assistant-log">
            {hint}
            {log}
          </div>
        </div>
        <div className="px-6 pb-5 pt-1">
          <div className="relative mx-auto w-full max-w-3xl">{topButton}{composer()}</div>
        </div>
        {dislike}
      </div>
    )
  }

  /* ---------------------------------------------- the phone and the side chat */
  const sheetList = narrow && !compact
  return (
    <div className="flex h-full min-h-0 flex-col gap-3 max-sm:gap-0">
      {sheetList ? (
        <>
          <PhoneBar priority={2}>
            <div className="min-w-0 flex-1 px-1"><h1 className="truncate text-[15px] font-semibold leading-tight tracking-tight">{chat?.title && chat.title !== 'New chat' ? chat.title : 'Assistant'}</h1></div>
            <Button variant="ghost" size="icon" className="size-10" aria-label="Chats" title="Chats" onClick={() => setListOpen(true)} data-testid="assistant-chats-open"><List /></Button>
            <Button variant="ghost" size="icon" className="size-10" aria-label="New chat" title="New chat" onClick={s.startNew} data-testid="assistant-new-chat"><Plus /></Button>
          </PhoneBar>
          <Sheet open={listOpen} onOpenChange={setListOpen}>
            <SheetContent side="left" className="w-[86vw] max-w-[340px] gap-0 p-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))]" data-testid="assistant-chats-sheet">
              <SheetTitle className="px-2 py-2 text-sm">Chats</SheetTitle>
              <SheetDescription className="sr-only">Open an earlier chat, or delete one.</SheetDescription>
              <div className="min-h-0 flex-1 overflow-y-auto"><ChatList s={s} onPick={() => setListOpen(false)} /></div>
            </SheetContent>
          </Sheet>
        </>
      ) : (
        <div className={cn('shrink-0', narrow && 'px-3 pt-3')}>
          <div className="mb-1.5 flex items-center gap-2">
            <span className="flex-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Chats</span>
            <Button variant="ghost" size="sm" onClick={s.startNew} data-testid="assistant-new-chat"><Plus /> New chat</Button>
          </div>
          <ChatList s={s} className="max-h-24 overflow-auto" />
        </div>
      )}
      <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4" data-testid="assistant-log">
        {topLine && <p className="text-xs text-muted-foreground" data-testid="assistant-provider-line">{topLine}</p>}
        {empty && !chat?.pending && (
          <div className="py-8 text-center">
            <p className="text-lg font-semibold tracking-tight" data-testid="assistant-greeting">What can I help with?</p>
            <p className="mt-1 text-sm text-muted-foreground">Ask about your tasks, notes, clips and tables, or ask for something to be written down, logged or planned. Every change is shown to you before it is made.</p>
          </div>
        )}
        {log}
      </div>
      <div className={cn('relative p-3 pt-0', narrow && 'ab-composer bg-background pt-2')} data-fab-avoid={narrow ? '' : undefined}>
        {topButton}
        {composer()}
      </div>
      {dislike}
    </div>
  )
}

/** the log: the person's messages on the right; answers with their thinking folded; steps that only read folded together */
const RESEARCH = new Set(['table', 'card', 'chart'])
function LogView({ chat, busy, relay, onWork, onFeedback, onDislike, onResend, onSay }: {
  chat: Chat; busy: boolean; relay: boolean
  /** a next-step button of the latest answer: its words sent as the person's message */
  onSay?(text: string): void
  onWork(fn: () => Promise<Chat>): Promise<void>
  onResend(index: number, text: string): void
  onFeedback(index: number, kind: FeedbackKind | 'none'): Promise<boolean>
  onDislike(index: number): void
}) {
  const lastUser = chat.log.findLastIndex((e) => e.kind === 'user')
  // only the latest answer's next-step buttons work, and not while something runs or waits for the person
  const lastAnswer = chat.log.findLastIndex((e) => e.kind === 'assistant')
  const sayNow = lastAnswer > lastUser && !busy && !chat.pending && onSay ? onSay : null
  const shown = chat.log.map((e, i) => ({ e, i })).filter(({ e }) => !(e.kind === 'tool' && e.outcome === 'waiting' && chat.pending?.callId === e.callId))
  // a run of steps that only read (no receipt, no question for the person) becomes one folded line
  const blocks: ({ step: false; e: LogEntry; i: number } | { step: true; items: { e: Extract<LogEntry, { kind: 'tool' }>; i: number }[] })[] = []
  for (const x of shown) {
    // what a step read (a table, a record, a chart) is research: it folds into the step, opened on a click; the answer
    // says what matters. A bill, a message draft or a made app stays in the chat
    const isStep = x.e.kind === 'tool' && x.e.class === 'read' && !x.e.link && x.e.outcome !== 'error' && (!x.e.view || RESEARCH.has(x.e.view.type))
    const last = blocks.at(-1)
    if (isStep && last?.step) last.items.push(x as { e: Extract<LogEntry, { kind: 'tool' }>; i: number })
    else if (isStep) blocks.push({ step: true, items: [x as { e: Extract<LogEntry, { kind: 'tool' }>; i: number }] })
    else blocks.push({ step: false, ...x })
  }
  return (
    <>
      {blocks.map((b) => {
        if (b.step) {
          return (
            <StepsLine key={`s${b.items[0]!.i}`} steps={b.items.map(({ e }) => ({ title: e.title, args: e.args, view: e.view }))} />
          )
        }
        const { e, i } = b
        if (e.kind === 'user') return (
          <UserMessage key={i} e={e} busy={busy} index={i}
            onResend={(t) => onResend(i, t)}
            // nothing to go back from after the last message of the person
            onRewind={i < lastUser ? () => void onWork(() => api.rewind(chat.id, i, 'answer')) : undefined} />
        )
        return (
          <SayContext.Provider key={i} value={i === lastAnswer ? sayNow : null}>
          <Entry e={e} live={!!chat.pending?.ask && e.kind === 'ask' && e.callId === chat.pending.callId} busy={busy} relay={relay}
            feedback={chat.feedback?.[i] ?? null}
            onFeedback={(k) => void onFeedback(i, k)} onDislike={() => onDislike(i)}
            onAnswer={(callId, a) => void onWork(() => api.answer(chat.id, callId, a))}
            onUndo={!chat.pending ? (callId) => void onWork(() => api.undo(chat.id, callId)) : undefined} />
          </SayContext.Provider>
        )
      })}
    </>
  )
}

/** when a message was sent: the time today, the day and time before that (the full date in its title) */
function sentAt(at: string): { short: string; full: string } {
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return { short: '', full: '' }
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  const today = new Date().toDateString() === d.toDateString()
  return { short: today ? time : `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${time}`, full: d.toLocaleString() }
}

/**
 * A message of the person: a card on the right; under it (on hover or focus; always on a phone) when it was sent, Copy,
 * Edit (change it and send it again: later messages leave the chat) and Go back to here (the chat returns to this
 * message and its answer). Neither takes back changes already made to the data; the chat says so before going back.
 */
function UserMessage({ e, busy, index, onResend, onRewind }: {
  e: Extract<LogEntry, { kind: 'user' }>; busy: boolean; index: number
  onResend(text: string): void; onRewind?(): void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(e.text)
  const [asking, setAsking] = useState(false)
  const [copied, setCopied] = useState(false)
  const when = sentAt(e.at)
  const btn = 'inline-flex size-7 items-center justify-center rounded-md text-muted-foreground/80 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-40'
  const card = 'rounded-2xl rounded-br-md border border-border/70 bg-card/85 shadow-[0_6px_20px_-14px_oklch(0.35_0.1_277/0.5)] backdrop-blur'
  if (editing) {
    const t = draft.trim()
    const send = () => { if (!t || busy) return; setEditing(false); if (t !== e.text.trim()) onResend(t) }
    return (
      <div className={cn('ml-auto w-full max-w-[85%] p-2', card)} data-testid="assistant-entry" data-kind="user" data-editing="true">
        <textarea autoFocus value={draft} onChange={(x) => setDraft(x.target.value)} rows={Math.min(8, Math.max(2, draft.split('\n').length))}
          onKeyDown={(x) => { if (x.key === 'Enter' && !x.shiftKey) { x.preventDefault(); send() } if (x.key === 'Escape') { x.preventDefault(); setEditing(false); setDraft(e.text) } }}
          aria-label="Edit your message" data-testid="assistant-edit-text"
          className="block w-full resize-none bg-transparent px-2 py-1 text-sm outline-none" />
        <div className="mt-1 flex items-center gap-2 px-1">
          <span className="flex-1 text-[11px] text-muted-foreground">Sending it again removes the messages after it.</span>
          <Button size="sm" variant="ghost" onClick={() => { setEditing(false); setDraft(e.text) }}>Cancel</Button>
          <Button size="sm" disabled={!t || busy} onClick={send} data-testid="assistant-edit-send">Send</Button>
        </div>
      </div>
    )
  }
  return (
    <div className="group ml-auto flex w-fit max-w-[85%] flex-col items-end" data-testid="assistant-entry" data-kind="user" data-index={index}>
      <div className={cn('whitespace-pre-wrap break-words px-4 py-2.5 text-sm', card)}>{e.text}</div>
      {asking ? (
        <div className="mt-1.5 flex max-w-sm flex-wrap items-center justify-end gap-2 rounded-xl border border-border/70 bg-card/85 px-3 py-2 text-xs backdrop-blur" role="group" aria-label="Go back to this message" data-testid="assistant-rewind-ask">
          <span className="text-muted-foreground">Go back to here? The messages after this answer leave the chat. Changes already made stay.</span>
          <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>Cancel</Button>
          <Button size="sm" disabled={busy} onClick={() => { setAsking(false); onRewind?.() }} data-testid="assistant-rewind-yes">Go back</Button>
        </div>
      ) : (
        <div className="mt-0.5 flex items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 max-sm:opacity-100" data-testid="assistant-user-actions">
          {when.short && <time dateTime={e.at} title={when.full} className="px-1.5 text-[11px] text-muted-foreground/80" data-testid="assistant-sent-at">{when.short}</time>}
          <button type="button" className={btn} aria-label={copied ? 'Copied' : 'Copy'} title={copied ? 'Copied' : 'Copy'} data-testid="assistant-user-copy"
            onClick={() => { void navigator.clipboard?.writeText(e.text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }, () => {}) }}>
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          </button>
          <button type="button" className={btn} disabled={busy} aria-label="Edit and send again" title="Edit and send again" data-testid="assistant-user-edit" onClick={() => { setDraft(e.text); setEditing(true) }}>
            <Pencil className="size-3.5" />
          </button>
          {onRewind && (
            <button type="button" className={btn} disabled={busy} aria-label="Go back to here" title="Go back to here" data-testid="assistant-user-rewind" onClick={() => setAsking(true)}>
              <Rewind className="size-3.5" />
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function ToolLine({ e }: { e: Extract<LogEntry, { kind: 'tool' }> }) {
  return (
    <div className="text-xs text-muted-foreground" data-testid="assistant-entry" data-kind="tool" data-tool={e.name} data-outcome={e.outcome} data-decision={e.decision}>
      <span className="text-foreground/80">{e.title}</span>: {toolOutcome(e)}
      <details className="mt-0.5"><summary className="cursor-pointer">Details</summary><pre className="whitespace-pre-wrap break-words font-mono text-[11px]">{e.args}</pre></details>
    </div>
  )
}

function Entry({ e, live, busy, relay, feedback, onFeedback, onDislike, onAnswer, onUndo }: {
  e: LogEntry; live: boolean; busy: boolean; relay: boolean; feedback: FeedbackKind | null
  onFeedback(k: FeedbackKind | 'none'): void; onDislike(): void; onAnswer(callId: string, a: AskAnswer | null): void; onUndo?(callId: string): void
}) {
  if (e.kind === 'assistant') {
    const label = modelLabel(e, relay)
    return (
      // the assistant's words: its mark on the left, the thinking folded above the answer
      <div className="flex max-w-[min(100%,44rem)] gap-3" data-testid="assistant-entry" data-kind="assistant">
        <AssistantMark className="mt-0.5" />
        <div className="min-w-0 flex-1 space-y-1.5">
          {e.thinking && <ThinkingBlock text={e.thinking} />}
          <Answer text={e.text} help={e.help} />
          <div className="flex items-center gap-2">
            <FeedbackBar copyText={answerPlainText(e.text)} kind={feedback} onFeedback={onFeedback} onDislike={onDislike} />
            {label && <span className="text-[11px] text-muted-foreground/70" data-testid="assistant-model-label">{label}</span>}
          </div>
        </div>
      </div>
    )
  }
  if (e.kind === 'notice') return <NoticeChip text={e.text} />
  if (e.kind === 'ask') {
    // an element this page does not know is shown as its question, in plain text
    const known = e.element && (e.element.kind === 'choice' || e.element.kind === 'form')
    return (
      <div data-testid="assistant-entry" data-kind={known ? 'ask' : 'ask-text'}>
        {known
          ? <AskCard element={e.element} answer={e.answer} skipped={e.skipped} live={live} busy={busy} onAnswer={(a) => onAnswer(e.callId, a)} onSkip={() => onAnswer(e.callId, null)} />
          : <p className="whitespace-pre-wrap break-words text-sm">{String((e.element as { question?: unknown } | undefined)?.question ?? '')}</p>}
        {/* a question for the person: like and dislike only */}
        <FeedbackBar kind={feedback} onFeedback={onFeedback} onDislike={onDislike} />
      </div>
    )
  }
  if (e.kind !== 'tool') return <p className="whitespace-pre-wrap break-words text-sm" data-testid="assistant-entry" data-kind="unknown">{String((e as { text?: unknown }).text ?? '')}</p>
  if (e.outcome === 'ok' && (e.link || e.view || e.undo)) {
    // a change gets its "done" line (with Undo when it can be taken back); what was read or changed is shown as a view
    const receipt = e.class === 'write' || !!e.link
    return (
      <div className="space-y-1.5" data-testid="assistant-entry" data-kind="tool" data-tool={e.name} data-outcome={e.outcome} data-decision={e.decision} data-undo={e.undo}>
        {receipt && <Receipt title={e.title} edited={e.edited} link={e.link} undo={e.undo} busy={busy} onUndo={onUndo ? () => onUndo(e.callId) : undefined} />}
        {e.view && e.undo !== 'done' && <ViewBlock view={e.view} />}
      </div>
    )
  }
  if (e.outcome === 'error' && e.class === 'write') {
    return (
      <div data-testid="assistant-entry" data-kind="tool" data-tool={e.name} data-outcome={e.outcome} data-decision={e.decision}>
        <Chip tone="danger" className="whitespace-normal"><span className="font-medium">Not done: {e.title}</span>{e.note ? <span className="opacity-80">· {e.note}</span> : null}</Chip>
      </div>
    )
  }
  return (
    <div data-testid="assistant-entry" data-kind="tool" data-tool={e.name} data-outcome={e.outcome} data-decision={e.decision}>
      <Chip tone={e.outcome === 'waiting' ? 'accent' : e.outcome === 'ok' && e.class === 'write' ? 'success' : 'neutral'} className="whitespace-normal">
        <span className="font-medium">{e.class === 'write' ? e.title : stepWords(e.title)}</span><span className="opacity-80">· {toolOutcome(e)}</span>
      </Chip>
    </div>
  )
}

/* ------------------------------------------------------------------ skills */

/** "Add skill": the form and its AI helper are not built yet; a blocking note says so */
function AddSkillButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)} data-testid="assistant-skill-add"><Plus /> Add skill</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-sm" onInteractOutside={(e) => e.preventDefault()} data-testid="assistant-skill-soon">
          <DialogHeader>
            <DialogTitle>Add skill</DialogTitle>
            <DialogDescription>Making your own skills is still in development. It will be available soon.</DialogDescription>
          </DialogHeader>
          <DialogFooter><Button onClick={() => setOpen(false)} data-testid="assistant-skill-soon-ok">OK</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

function SkillsTab({ ov, run, refresh }: { ov: Overview; run: Run; refresh(): void }) {
  const own = ov.skills.filter((s) => !s.builtin)
  const bar = usePageBar()
  return (
    <div data-testid="assistant-skills">
      {bar && <div className="mb-4 flex justify-end"><AddSkillButton /></div>}
      <Card title="Built-in skills" testId="assistant-skills-builtin">
        <ul className="divide-y divide-border">
          {ov.skills.filter((s) => s.builtin).map((s) => (
            <li key={s.id} className="flex items-start gap-3 py-2.5 text-sm" data-testid="assistant-skill-row" data-skill={s.id}>
              <Sparkles className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1"><span className="block font-medium">{s.name}</span><span className="block text-xs text-muted-foreground">{s.description}</span></span>
              <Switch checked={s.enabled} onCheckedChange={(on) => void run(() => api.save({ skills: { [s.id]: { enabled: on } } }))} aria-label={`Use ${s.name}`} data-testid="assistant-skill-on" />
            </li>
          ))}
        </ul>
      </Card>
      {own.length > 0 && (
        <Card title="Your skills" testId="assistant-skills-own">
          <ul className="divide-y divide-border">
            {own.map((s) => (
              <li key={s.id} className="flex items-start gap-3 py-2.5 text-sm" data-testid="assistant-skill-row" data-skill={s.id}>
                <ListChecks className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1"><span className="block font-medium">{s.name}{s.enabled ? '' : ' (off)'}</span><span className="block text-xs text-muted-foreground">{s.description}</span></span>
                <Button variant="ghost" size="icon-sm" aria-label={`Delete ${s.name}`} title="Delete" onClick={() => void run(() => api.deleteSkill(s.id), 'Skill deleted.').then((r) => { if (r) refresh() })} data-testid="assistant-skill-delete"><Trash2 /></Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ tools */

function ToolsTab({ ov, run }: { ov: Overview; run: Run }) {
  return (
    <div>
      <p className="mb-4 text-sm text-muted-foreground">A tool that changes something always shows you the change first, unless you allow it without asking; even then it asks whenever the conversation already holds text the assistant read from notes, tables, clips or the web. There is no tool that deletes without your typed word, sends a message without you, or reads a private clip.</p>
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
        <Row label="Look first on every question" hint="Your message is searched before the assistant answers; what fits well goes with it."><Switch checked={k.auto} onCheckedChange={(on) => void run(() => api.save({ knowledge: { auto: on } }))} aria-label="Look first on every question" data-testid="assistant-knowledge-auto" /></Row>
        <Row label="Tables" hint="Names, separated by commas"><Input value={tables} onChange={(e) => setTables(e.target.value)} placeholder="Expenses, Contacts" aria-label="Tables to search" data-testid="assistant-knowledge-tables" /></Row>
        {ov.settings.provider.kind !== 'relay' && <Row label="Search by meaning" hint="The name of an embedding model at your provider. Empty: search by words only."><Input value={embed} onChange={(e) => setEmbed(e.target.value)} placeholder="for example nomic-embed-text" aria-label="Embedding model" data-testid="assistant-knowledge-embed" /></Row>}
        <div className="mt-2 flex justify-end"><Button size="sm" onClick={() => void run(() => api.save({ knowledge: { tables: tables.split(',').map((t) => t.trim()).filter(Boolean), ...(ov.settings.provider.kind !== 'relay' ? { embeddingModel: embed.trim() } : {}) } }), 'Saved.')} data-testid="assistant-knowledge-save">Save</Button></div>
      </Card>
      <SavedLinksCard run={run} />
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
                <li key={i} className="rounded-md border border-border px-3 py-2 text-sm" data-testid="assistant-knowledge-hit" data-kind={h.kind}><span className="font-medium">{h.title}</span> <span className="text-xs text-muted-foreground">({h.kind.replace(/^row:/, 'table ')}{h.on ? `, ${h.on}` : ''}, found by {h.by === 'both' ? 'words and meaning' : h.by}{h.fit ? `, ${h.fit} fit` : ''})</span><p className="mt-0.5 line-clamp-3 whitespace-pre-wrap text-xs text-muted-foreground">{h.text}</p></li>
              ))}</ul>
            )}
          </div>
        )}
      </Card>
    </div>
  )
}

/** the links saved for the assistant: what each is, where it goes, and Remove; saved in the chat with /save-link */
function SavedLinksCard({ run }: { run: Run }) {
  const [links, setLinks] = useState<SavedLink[] | null>(null)
  const load = () => void api.links().then((r) => setLinks(r.links), () => setLinks([]))
  useEffect(load, [])
  return (
    <Card title="Saved links" testId="assistant-links">
      <p className="mb-2 text-sm text-muted-foreground">In the chat, type <code className="rounded bg-muted px-1 py-0.5 text-xs">/save-link</code>, the address, then what it is. Later ask for it by name ("open the GST portal") and it opens.</p>
      {links === null ? null : links.length === 0 ? <p className="text-sm text-muted-foreground" data-testid="assistant-links-empty">No links saved yet.</p> : (
        <ul className="divide-y divide-border rounded-md border border-border">{links.map((l) => (
          <li key={l.id} className="flex items-start gap-3 px-3 py-2" data-testid="assistant-link">
            <div className="min-w-0 flex-1">
              <a href={l.url} target="_blank" rel="noreferrer" className="block truncate text-sm font-medium hover:underline">{l.title}</a>
              {l.description && <p className="line-clamp-2 text-xs text-muted-foreground">{l.description}</p>}
              <p className="truncate text-xs text-muted-foreground/80">{l.url}</p>
            </div>
            <Button variant="ghost" size="sm" aria-label={`Remove ${l.title}`} onClick={() => void run(() => api.removeLink(l.id), 'Removed.').then((r) => { if (r) load() })} data-testid="assistant-link-remove">Remove</Button>
          </li>
        ))}</ul>
      )}
    </Card>
  )
}

/* ------------------------------------------------------------------ model and limits */

function SettingsTab({ ov, run, refresh }: { ov: Overview; run: Run; refresh(): void }) {
  const s = ov.settings
  const [kind, setKind] = useState(s.provider.kind)
  const [baseUrl, setBaseUrl] = useState(s.provider.kind === 'relay' ? '' : s.provider.baseUrl)
  const [key, setKey] = useState('')
  const [models, setModels] = useState({ small: { ...s.models.small }, large: { ...s.models.large } })
  const [budgets, setBudgets] = useState({ ...s.budgets })
  const [check, setCheck] = useState<{ ok: boolean; problem: string; models: string[] } | null>(null)
  const [names, setNames] = useState<string[]>([])
  const [device, setDevice] = useState<{ device: DeviceCheck; servers: LocalServer[] } | null>(null)
  // the models of the connection that is saved: listed at once for the drop-downs (never for PA Studio AI)
  useEffect(() => { if (s.provider.kind !== 'relay' && s.provider.baseUrl) api.models().then((r) => { if (r.ok) setNames(r.models) }, () => {}) }, [s.provider.kind, s.provider.baseUrl])
  useEffect(() => { checkLocal().then(setDevice, () => {}) }, [])
  /**
   * the provider part of a change. PA Studio AI: the kind only (its address is the server's); switching to it from
   * another kind clears the address that kind used. A model on this device: an address on this computer.
   */
  const provider = () => kind === 'relay'
    ? { kind, ...(s.provider.kind !== 'relay' ? { baseUrl: '' } : {}) }
    : { kind, baseUrl: baseUrl.trim(), ...(kind === 'openai' && key.trim() ? { key: key.trim() } : {}) }
  const saveAll = async () => {
    const r = await run(() => api.save({ provider: provider(), ...(kind !== 'relay' ? { models } : {}), budgets }), 'Saved.')
    if (r) setKey('')
  }
  const test = async () => {
    // the address and key are stored first: the server makes the call, the page never does
    const saved = await run(() => api.save({ provider: provider() }))
    if (!saved) return
    setKey('')
    const r = await run(() => api.models())
    if (r) {
      setCheck(r)
      if (r.ok && kind !== 'relay') setNames(r.models)
    }
  }
  const useLocal = async (x: LocalServer) => {
    setKind('ollama')
    setBaseUrl(x.baseUrl)
    const small = s.models.small.id && x.models.includes(s.models.small.id) ? s.models.small.id : x.models[0] ?? ''
    const r = await run(() => api.save({ provider: { kind: 'ollama', baseUrl: x.baseUrl }, models: { small: { id: small, inPrice: 0, outPrice: 0 } } }), `Connected to ${x.app}.`)
    if (r) {
      setNames(x.models)
      setModels((m) => ({ ...m, small: { id: small, inPrice: 0, outPrice: 0 } }))
      refresh()
    }
  }
  const model = (tier: 'small' | 'large', label: string, hint: string) => {
    const value = models[tier].id
    // every model of the connection; the one set stays a choice even when the connection does not list it now
    const options = [...new Set([...(value ? [value] : []), ...names])]
    return (
      <Row label={label} hint={hint}>
        {names.length ? (
          <select value={value} onChange={(e) => setModels({ ...models, [tier]: { ...models[tier], id: e.target.value } })} aria-label={`${label} name`}
            className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm" data-testid={`assistant-model-${tier}`}>
            <option value="">{tier === 'large' ? 'None' : 'Choose a model'}</option>
            {options.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        ) : (
          <Input value={value} onChange={(e) => setModels({ ...models, [tier]: { ...models[tier], id: e.target.value } })} placeholder="Model name (check the connection to list them)" aria-label={`${label} name`} data-testid={`assistant-model-${tier}`} />
        )}
        <Input value={String(models[tier].inPrice)} onChange={(e) => setModels({ ...models, [tier]: { ...models[tier], inPrice: num(e.target.value) } })} aria-label={`${label}: price per million tokens in`} title="Price per million tokens in" className="w-24" inputMode="decimal" />
        <Input value={String(models[tier].outPrice)} onChange={(e) => setModels({ ...models, [tier]: { ...models[tier], outPrice: num(e.target.value) } })} aria-label={`${label}: price per million tokens out`} title="Price per million tokens out" className="w-24" inputMode="decimal" />
      </Row>
    )
  }
  const budget = (name: keyof Settings['budgets'], label: string, hint?: string) => (
    <Row label={label} hint={hint}><Input value={String(budgets[name])} onChange={(e) => setBudgets({ ...budgets, [name]: num(e.target.value) })} aria-label={label} className="w-40" inputMode="decimal" data-testid={`assistant-budget-${name}`} /></Row>
  )
  const relayOn = kind === 'relay'
  return (
    <div>
      <Card title="Your business" testId="assistant-business"><BusinessSettings /></Card>
      <Card title="What the assistant knows about you" testId="assistant-profile-card"><AssistantProfile /></Card>
      <Card title="Where the model runs" testId="assistant-provider">
        <Row label="Model">
          <Segmented<Kind> label="Provider" value={kind} onChange={(v) => { setKind(v); setCheck(null); if (v === 'ollama' && (!baseUrl || s.provider.kind !== 'ollama')) setBaseUrl(OLLAMA_URL); if (v === 'openai' && s.provider.kind !== 'openai') setBaseUrl('') }} options={[{ value: 'relay', label: 'PA Studio AI' }, { value: 'ollama', label: 'On this device' }, { value: 'openai', label: 'My own key' }]} />
        </Row>
        {relayOn ? (
          <p className="py-1.5 text-sm text-muted-foreground" data-testid="assistant-relay-status">
            {s.provider.kind === 'relay' && s.provider.hasKey ? 'PA Studio AI is ready. Nothing to set up.' : s.provider.kind === 'relay' ? 'PA Studio AI is not set up on this device yet.' : 'Save to use PA Studio AI.'}
          </p>
        ) : (
          <>
            <Row label="Address" hint={kind === 'ollama' ? 'Ollama, LM Studio, a llama.cpp server or another app on this computer' : 'An OpenAI-compatible address, usually ending in /v1'}><Input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://.../v1" aria-label="Provider address" spellCheck={false} data-testid="assistant-base-url" /></Row>
            {kind === 'openai' && (
              <Row label="Key" hint={s.provider.hasKey && s.provider.kind === 'openai' ? 'A key is stored. It is never shown again. Type a new one to replace it.' : 'Stored sealed on this device, sent only to the address above.'}>
                <Input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={s.provider.hasKey && s.provider.kind === 'openai' ? 'A key is stored' : 'Your key'} aria-label="Key" autoComplete="off" spellCheck={false} data-testid="assistant-key" />
              </Row>
            )}
          </>
        )}
        <div className="mt-2 flex items-center gap-3">
          <Button variant="outline" size="sm" onClick={() => void test()} data-testid="assistant-check">Check the connection</Button>
          {check && <span className={cn('text-xs', check.ok ? 'text-muted-foreground' : 'text-destructive')} data-testid="assistant-check-result">{check.ok ? (relayOn ? 'Connected.' : `Connected. ${check.models.length} model${check.models.length === 1 ? '' : 's'} there.`) : check.problem}</span>}
        </div>
      </Card>
      {device && (
        <Card title="This device" testId="assistant-device">
          <p className="text-sm" data-testid="assistant-device-verdict" data-verdict={device.device.verdict}>{device.device.say}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {device.device.memoryGB} GB memory, {device.device.cpus} processor cores{device.device.gpus.length ? `; graphics: ${device.device.gpus.map((g) => `${g.name}${g.memoryMB ? ` (${Math.round(g.memoryMB / 1024)} GB)` : ''}`).join(', ')}` : '; no separate graphics card reported'}.
          </p>
          <div className="mt-3 border-t border-border pt-3" data-testid="assistant-local-servers">
            {device.servers.length === 0 ? (
              <p className="text-xs text-muted-foreground">No local AI app is running (Ollama, LM Studio, a llama.cpp server and others are looked for on their usual ports).</p>
            ) : (
              <ul className="grid gap-2">
                {device.servers.map((x) => (
                  <li key={x.baseUrl} className="flex items-center gap-3 text-sm" data-testid="assistant-local-server" data-base-url={x.baseUrl}>
                    <Cpu className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 flex-1"><span className="font-medium">{x.app}</span> <span className="text-xs text-muted-foreground">{x.models.length} model{x.models.length === 1 ? '' : 's'}</span></span>
                    {s.provider.kind === 'ollama' && sameUrl(s.provider.baseUrl, x.baseUrl)
                      ? <span className="text-xs text-muted-foreground">In use</span>
                      : <Button size="sm" variant="outline" disabled={!x.models.length} onClick={() => void useLocal(x)} data-testid="assistant-local-use">Use this</Button>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      )}
      {relayOn ? (
        <Card title="Models" testId="assistant-models">
          <p className="text-xs text-muted-foreground">Every request starts on the quick tier of PA Studio AI. A stronger tier is used only when you choose High effort, when the quick one fails twice or says it cannot, or when a request needs many steps. Answers are kept short.</p>
        </Card>
      ) : (
        <Card title="Models" testId="assistant-models">
          <p className="mb-2 text-xs text-muted-foreground">Every request starts on the small model. The large one is used for High effort, when the small one fails twice or says it cannot, or when a request needs many steps. The two numbers are the price per million tokens in and out (0 for a model on this device); they are used for the cost shown and for the cost limits.</p>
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
  // PA Studio AI by its name only: no model or tier in the list or in the download
  const shown = entries.map((e) => (e.provider === 'relay' ? { ...e, model: 'PA Studio AI' } : e))
  return (
    <Card title="Newest first" testId="assistant-activity" action={<Button variant="outline" size="sm" disabled={!shown.length} onClick={() => downloadText('assistant-activity.json', JSON.stringify(shown, null, 2), 'application/json')}><Download /> Download</Button>}>
      {shown.length === 0 ? <p className="text-sm text-muted-foreground">Nothing yet.</p> : (
        <div className="overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-muted-foreground"><tr><th className="py-1 pr-3">When</th><th className="pr-3">What</th><th className="pr-3">Tokens</th><th className="pr-3">Cost</th><th className="pr-3">Your decision</th><th className="pr-3">Outcome</th><th>Arguments</th></tr></thead>
            <tbody>
              {shown.map((e) => (
                <tr key={e.id} className="border-t border-border align-top" data-testid="assistant-activity-row" data-kind={e.kind}>
                  <td className="whitespace-nowrap py-1 pr-3">{new Date(e.at).toLocaleString()}</td>
                  <td className="pr-3">{e.kind === 'turn' ? (e.provider === 'relay' ? 'PA Studio AI' : `Model ${e.model}`) : `Tool ${e.tool}`}</td>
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
