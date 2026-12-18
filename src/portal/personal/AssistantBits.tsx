/**
 * The parts of the Assistant page (PA Studio) around the conversation: the message box with its + menu, the effort chip
 * and the send arrow; the folded thinking; the copy, like and dislike buttons under an answer and the small form a
 * dislike opens; the question whether to connect a local inference app that was found on this device. Quiet surfaces,
 * the app's own colours (AssistantPage.tsx puts them together).
 */
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowUp, ArrowUpRight, LayoutDashboard, LayoutGrid, Link2, NotebookPen, Presentation, SquareSlash, Table2, Workflow, type LucideIcon, Brain, Check, ChevronRight, Copy, Cpu, Gauge, Globe, MessageCircle, Mic, MicOff, Pin, Plus, Share2, Sparkles, ThumbsDown, ThumbsUp, Wrench, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { whatsappLink } from '@/platform/assistant-ui'
import { MENTION_WORD, mentionFits, mentionQuery, slashFits, type Mention, type MentionKind } from '@/platform/assistant-commands'
import { phoneListen, phoneShare } from '@/phone/app-bridge'

/* ------------------------------------------------------------------ effort */

export type Effort = 'low' | 'balanced' | 'high'
export const EFFORTS: { value: Effort; label: string; hint: string }[] = [
  { value: 'low', label: 'Low', hint: 'Quick, short answers' },
  { value: 'balanced', label: 'Balanced', hint: 'The usual' },
  { value: 'high', label: 'High', hint: 'The larger model, fuller answers' },
]
const EFFORT_KEY = 'pa-studio.assistant.effort'
/** the pinned effort (kept for new chats), or null when none is pinned */
export function pinnedEffort(): Effort | null {
  try {
    const v = localStorage.getItem(EFFORT_KEY)
    return v === 'low' || v === 'balanced' || v === 'high' ? v : null
  } catch {
    return null
  }
}
export function pinEffort(e: Effort | null): void {
  try {
    if (e) localStorage.setItem(EFFORT_KEY, e)
    else localStorage.removeItem(EFFORT_KEY)
  } catch { /* private mode: not kept */ }
}

/* ------------------------------------------------------------------ the message box */

export interface MenuSkill { id: string; name: string; description: string }
export interface MenuTool { name: string; title: string; enabled: boolean }
export interface ComposerProps {
  text: string
  onText(t: string): void
  onSend(e: FormEvent): void
  disabled: boolean
  canSend: boolean
  placeholder: string
  skills: MenuSkill[]
  skill: string
  onSkill(name: string): void
  tools: MenuTool[]
  web: boolean
  onWeb(on: boolean): void
  effort: Effort
  pinned: boolean
  onEffort(e: Effort): void
  onPin(on: boolean): void
  /** opens a part of the assistant (skills, tools) from the menu; absent where there is no such part (a paired phone) */
  onManage?(part: 'skills' | 'tools'): void
  /** the start screen: a taller box */
  large?: boolean
  /** "@": what can be named (loaded when the menu first opens) and what was picked */
  mentions?: { items: Mention[]; load(): void; onPick(m: Mention): void }
  className?: string
}

/** "/" and "@" (src/platform/assistant-commands.ts): one entry of the menu that fits what is typed at the cursor */
interface Fit { key: string; icon: LucideIcon; label: string; hint: string; side: string; pick(): void }
const MENTION_ICON: Record<MentionKind, LucideIcon> = { app: LayoutGrid, table: Table2, dashboard: LayoutDashboard, automation: Workflow, whiteboard: Presentation, note: NotebookPen, link: Link2, page: ArrowUpRight }

/** the message box: text, then a row with the + menu, the effort chip and the send arrow */
export function Composer(p: ComposerProps) {
  const area = useRef<HTMLTextAreaElement>(null)
  const [caret, setCaret] = useState(0)
  const [active, setActive] = useState(0)
  // Escape closes the menu until the text changes
  const [closed, setClosed] = useState<string | null>(null)
  const at = Math.min(caret, p.text.length)
  const query = p.mentions ? mentionQuery(p.text.slice(0, at)) : null
  const wantsMentions = query !== null
  const load = p.mentions?.load
  useEffect(() => { if (wantsMentions) load?.() }, [wantsMentions, load])
  const put = (text: string, cursor: number) => {
    p.onText(text)
    setCaret(cursor)
    requestAnimationFrame(() => { const el = area.current; if (el) { el.focus(); el.setSelectionRange(cursor, cursor) } })
  }
  const slash = slashFits(p.text)
  const fits: Fit[] = closed === p.text ? [] : slash.length
    ? slash.map((c) => ({ key: c.name, icon: SquareSlash, label: c.name, hint: c.args, side: c.about, pick: () => put(`${c.name} `, c.name.length + 1) }))
    : query !== null && p.mentions
      ? mentionFits(p.mentions.items, query).map((m) => ({
        key: `${m.kind}:${m.id}`, icon: MENTION_ICON[m.kind], label: m.name, hint: '', side: MENTION_WORD[m.kind],
        pick: () => {
          const start = at - query.length - 1
          const text = `${p.text.slice(0, start)}@${m.name} ${p.text.slice(at)}`
          p.mentions!.onPick(m)
          put(text, start + m.name.length + 2)
        },
      }))
      : []
  const fitsKey = fits.map((f) => f.key).join('|')
  useEffect(() => { setActive(0) }, [fitsKey])
  const chosenFit = fits[Math.min(active, fits.length - 1)]
  // grows with the text up to a limit, then scrolls
  useEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`
  }, [p.text])
  const chosen = p.skills.find((s) => s.name === p.skill)
  return (
    <form onSubmit={p.onSend} className={cn('rounded-[28px] border border-border bg-card px-4 pb-2.5 pt-3 shadow-[0_10px_40px_-18px_oklch(0.4_0.15_277/0.45)] transition-shadow focus-within:ring-2 focus-within:ring-ring/40 dark:bg-[oklch(0.22_0.02_270)] dark:shadow-none', p.className)} data-testid="assistant-composer">
      {(chosen || p.web) && (
        <div className="mb-1.5 flex flex-wrap gap-1.5 px-1">
          {chosen && <Chip icon={Sparkles} onRemove={() => p.onSkill('')} testId="assistant-skill-chip" label={`Skill: ${chosen.name}`} />}
          {p.web && <Chip icon={Globe} onRemove={() => p.onWeb(false)} testId="assistant-web-chip" label="Search the web" />}
        </div>
      )}
      {fits.length > 0 && (
        <ul id="assistant-menu" className="mb-1.5 max-h-64 overflow-y-auto rounded-2xl border border-border bg-popover py-1 text-sm" role="listbox" aria-label={slash.length ? 'Commands' : 'Name something'} data-testid={slash.length ? 'assistant-slash' : 'assistant-mention'}>
          {fits.map((f) => {
            const Icon = f.icon
            return (
              <li key={f.key}>
                <button type="button" role="option" aria-selected={f === chosenFit} onMouseDown={(e) => e.preventDefault()} onClick={f.pick}
                  className={cn('flex w-full min-w-0 items-center gap-2.5 px-3 py-1.5 text-left hover:bg-muted focus-visible:outline-none', f === chosenFit && 'bg-muted')}
                  data-testid={slash.length ? 'assistant-slash-option' : 'assistant-mention-option'}>
                  <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="truncate font-medium">{f.label}</span>
                  {f.hint && <span className="shrink-0 text-xs text-muted-foreground">{f.hint}</span>}
                  <span className="ml-auto hidden shrink-0 truncate pl-2 text-xs text-muted-foreground sm:inline">{f.side}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <Textarea
        ref={area} value={p.text} onChange={(e) => { p.onText(e.target.value); setCaret(e.target.selectionStart) }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onKeyDown={(e) => {
          // the menu of "/" or "@": arrows move, Tab or Enter takes the one marked, Escape closes it
          if (chosenFit && !e.nativeEvent.isComposing) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : fits.length - 1)) % fits.length); return }
            if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) { e.preventDefault(); chosenFit.pick(); return }
            if (e.key === 'Escape') { e.preventDefault(); setClosed(p.text); return }
          }
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) p.onSend(e)
        }}
        aria-expanded={fits.length > 0} aria-controls={fits.length ? 'assistant-menu' : undefined} aria-autocomplete="list"
        rows={p.large ? 3 : 1} placeholder={p.placeholder} aria-label="Message" disabled={p.disabled} maxLength={20000}
        className={cn('max-h-[220px] min-h-0 resize-none border-0 bg-transparent px-1 py-1 text-[15px] shadow-none focus-visible:ring-0 dark:bg-transparent', p.large && 'min-h-[4.5rem]')}
        data-testid="assistant-text"
      />
      <div className="mt-1 flex items-center gap-1">
        <PlusMenu {...p} />
        <EffortChip effort={p.effort} pinned={p.pinned} onEffort={p.onEffort} onPin={p.onPin} />
        <span className="flex-1" />
        <MicButton text={p.text} onText={p.onText} disabled={p.disabled} />
        <button
          type="submit" disabled={!p.canSend} aria-label="Send" title="Send (Enter)"
          className="inline-flex size-8 items-center justify-center rounded-full bg-primary text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-35"
          data-testid="assistant-send"
        ><ArrowUp className="size-4" strokeWidth={2.25} /></button>
      </div>
    </form>
  )
}

/* ------------------------------------------------------------------ voice typing */

interface SpeechResults { length: number; [i: number]: { [j: number]: { transcript: string } } }
interface Recognizer {
  lang: string; interimResults: boolean; continuous: boolean
  start(): void; stop(): void; abort(): void
  onresult: ((e: { results: SpeechResults }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
}
/** the browser's speech recognition (Chrome, Edge, Android's WebView, Safari), or null where there is none */
const recognizerClass = (): (new () => Recognizer) | null => {
  const w = window as unknown as { SpeechRecognition?: new () => Recognizer; webkitSpeechRecognition?: new () => Recognizer }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}
const VOICE_PROBLEM: Record<string, string> = {
  'not-allowed': 'The microphone is not allowed for this app.', 'service-not-allowed': 'The microphone is not allowed for this app.',
  'no-speech': 'Nothing was heard. Try again.', 'audio-capture': 'No microphone was found.', aborted: '',
}

/** speak instead of typing: the words go into the box (in the device's language), and the person still presses send */
function MicButton({ text, onText, disabled }: { text: string; onText(t: string): void; disabled: boolean }) {
  const Klass = useMemo(recognizerClass, [])
  /** inside the phone app: Android's own speech screen (the WebView has no Web Speech) */
  const native = useMemo(() => (Klass ? null : phoneListen()), [Klass])
  const rec = useRef<Recognizer | null>(null)
  const [on, setOn] = useState(false)
  const [problem, setProblem] = useState('')
  useEffect(() => () => rec.current?.abort(), [])
  if (!Klass && !native) return null
  const start = () => {
    setProblem('')
    const before = text.trim() ? text.trimEnd() + ' ' : ''
    if (!Klass) {
      setOn(true)
      native!(navigator.language || 'en-IN', (said) => {
        setOn(false)
        if (said) onText((before + said).slice(0, 20000))
        else setProblem('Nothing was heard. Try again or type instead.')
      })
      return
    }
    const r = new Klass()
    r.lang = navigator.language || 'en-IN'
    r.interimResults = true
    r.continuous = false
    r.onresult = (e) => {
      let said = ''
      for (let i = 0; i < e.results.length; i++) said += e.results[i]?.[0]?.transcript ?? ''
      onText((before + said).slice(0, 20000))
    }
    r.onerror = (e) => setProblem(VOICE_PROBLEM[e.error] ?? 'Voice typing does not work here. Type instead.')
    r.onend = () => { setOn(false); rec.current = null }
    rec.current = r
    try {
      r.start()
      setOn(true)
    } catch {
      setProblem('Voice typing does not work here. Type instead.')
    }
  }
  return (
    <>
      {problem && <span className="truncate text-[11px] text-muted-foreground" role="status" data-testid="assistant-mic-problem">{problem}</span>}
      <button
        type="button" disabled={disabled && !on} onClick={() => (on ? (rec.current ? rec.current.stop() : setOn(false)) : start())}
        aria-label={on ? 'Stop listening' : 'Speak'} aria-pressed={on} title={on ? 'Listening... click to stop' : 'Speak instead of typing'}
        className={cn('inline-flex size-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-35', on && 'bg-destructive/10 text-destructive hover:bg-destructive/15 hover:text-destructive')}
        data-testid="assistant-mic" data-listening={on ? 'true' : 'false'}
      >{on ? <MicOff className="size-4" /> : <Mic className="size-4" />}</button>
    </>
  )
}

function Chip({ icon: Icon, label, onRemove, testId }: { icon: typeof Globe; label: string; onRemove(): void; testId: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/60 py-0.5 pl-2 pr-1 text-xs text-muted-foreground" data-testid={testId}>
      <Icon className="size-3" aria-hidden />{label}
      <button type="button" onClick={onRemove} aria-label={`Remove ${label}`} className="rounded-full p-0.5 hover:bg-background hover:text-foreground"><X className="size-3" /></button>
    </span>
  )
}

/** the + menu: skills, web search and tools, with nested lists */
function PlusMenu(p: ComposerProps) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label="More: skills, web search, tools" title="Skills, web search, tools" className="inline-flex size-8 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:bg-muted" data-testid="assistant-plus"><Plus className="size-[18px]" /></button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-56" data-testid="assistant-plus-menu">
        <DropdownMenuSub>
          <DropdownMenuSubTrigger data-testid="assistant-plus-skills"><Sparkles /> Skills</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-80 w-64 overflow-y-auto" data-testid="assistant-plus-skills-menu">
            <DropdownMenuItem onSelect={() => p.onSkill('')} data-testid="assistant-plus-skill" data-skill="">
              <Mark on={!p.skill} /> Let the assistant choose
            </DropdownMenuItem>
            {p.skills.map((s) => (
              <DropdownMenuItem key={s.id} onSelect={() => p.onSkill(s.name)} title={s.description} data-testid="assistant-plus-skill" data-skill={s.name}>
                <Mark on={p.skill === s.name} /> <span className="truncate">{s.name}</span>
              </DropdownMenuItem>
            ))}
            {p.onManage && <><DropdownMenuSeparator /><DropdownMenuItem onSelect={() => p.onManage!('skills')} className="text-muted-foreground" data-testid="assistant-plus-manage-skills">Manage skills</DropdownMenuItem></>}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuItem onSelect={() => p.onWeb(!p.web)} data-testid="assistant-plus-web"><Globe /> Search the web {p.web && <Check className="ml-auto" />}</DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger data-testid="assistant-plus-tools"><Wrench /> Tools</DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-80 w-64 overflow-y-auto" data-testid="assistant-plus-tools-menu">
            <DropdownMenuLabel>What the assistant can use</DropdownMenuLabel>
            {p.tools.map((t) => (
              <DropdownMenuItem key={t.name} disabled={!t.enabled} className="text-xs" data-testid="assistant-plus-tool" data-tool={t.name}>
                <Mark on={t.enabled} /> <span className="truncate">{t.title}</span>
              </DropdownMenuItem>
            ))}
            {p.onManage && <><DropdownMenuSeparator /><DropdownMenuItem onSelect={() => p.onManage!('tools')} className="text-muted-foreground" data-testid="assistant-plus-manage-tools">Manage tools</DropdownMenuItem></>}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
const Mark = ({ on }: { on: boolean }) => <Check className={cn('size-3.5', !on && 'invisible')} aria-hidden />

/** the effort chip: Low, Balanced or High for this chat; pinned, it is kept for new chats */
function EffortChip({ effort, pinned, onEffort, onPin }: { effort: Effort; pinned: boolean; onEffort(e: Effort): void; onPin(on: boolean): void }) {
  const label = EFFORTS.find((x) => x.value === effort)!.label
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button type="button" title="Effort" aria-label={`Effort: ${label}${pinned ? ', pinned' : ''}`} className="inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:bg-muted" data-testid="assistant-effort" data-effort={effort} data-pinned={pinned ? '' : undefined}>
          <Gauge className="size-3.5" aria-hidden />{label}{pinned && <Pin className="size-3" aria-hidden />}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-60">
        <DropdownMenuLabel>Effort</DropdownMenuLabel>
        {EFFORTS.map((x) => (
          <DropdownMenuItem key={x.value} onSelect={() => onEffort(x.value)} data-testid="assistant-effort-option" data-effort={x.value}>
            <Mark on={effort === x.value} />
            <span className="flex flex-col"><span>{x.label}</span><span className="text-xs text-muted-foreground">{x.hint}</span></span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => onPin(!pinned)} data-testid="assistant-effort-pin"><Pin /> {pinned ? 'Unpin: back to Balanced for new chats' : 'Pin: keep for new chats'}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/* ------------------------------------------------------------------ thinking and tool steps, folded */

/** a dim line that opens to show more: the model's thinking, or the steps it took */
export function Folded({ icon: Icon, label, children, testId }: { icon: typeof Brain; label: string; children: ReactNode; testId: string }) {
  return (
    <details className="group text-xs text-muted-foreground/80" data-testid={testId}>
      <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-sm py-0.5 hover:text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <Icon className="size-3.5" aria-hidden />{label}<ChevronRight className="size-3 transition-transform group-open:rotate-90" aria-hidden />
      </summary>
      <div className="mt-1.5 border-l border-border pl-3">{children}</div>
    </details>
  )
}
export const ThinkingIcon = Brain

/* ------------------------------------------------------------------ copy, like, dislike */

export type FeedbackKind = 'like' | 'dislike'
/**
 * Under an answer: copy (information answers only), like and dislike. A dislike opens a small form; a second click on
 * the chosen one takes it back.
 */
export function FeedbackBar({ copyText, kind, busy, onFeedback, onDislike }: { copyText?: string; kind: FeedbackKind | null; busy?: boolean; onFeedback(k: FeedbackKind | 'none'): void; onDislike(): void }) {
  const [copied, setCopied] = useState(false)
  /** in the phone app: the phone's own share menu (WhatsApp, SMS, mail...) instead of the WhatsApp link */
  const share = useMemo(phoneShare, [])
  const btn = 'inline-flex size-7 items-center justify-center rounded-md text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-40'
  return (
    <div className="mt-1 flex items-center gap-0.5" data-testid="assistant-feedback" data-feedback={kind ?? ''}>
      {copyText !== undefined && (
        <button type="button" className={btn} aria-label={copied ? 'Copied' : 'Copy'} title={copied ? 'Copied' : 'Copy'} data-testid="assistant-copy"
          onClick={() => { void navigator.clipboard?.writeText(copyText).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }, () => {}) }}>
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
        </button>
      )}
      {copyText && share && (
        <button type="button" className={btn} aria-label="Share" title="Share" data-testid="assistant-share" onClick={() => share(copyText)}>
          <Share2 className="size-3.5" />
        </button>
      )}
      {copyText && !share && (
        <a href={whatsappLink(copyText)} target="_blank" rel="noopener noreferrer" className={btn} aria-label="Share on WhatsApp" title="Share on WhatsApp" data-testid="assistant-share">
          <MessageCircle className="size-3.5" />
        </a>
      )}
      <button type="button" disabled={busy} className={cn(btn, kind === 'like' && 'text-foreground')} aria-label="Good answer" aria-pressed={kind === 'like'} title="Good answer" data-testid="assistant-like"
        onClick={() => onFeedback(kind === 'like' ? 'none' : 'like')}><ThumbsUp className={cn('size-3.5', kind === 'like' && 'fill-current')} /></button>
      <button type="button" disabled={busy} className={cn(btn, kind === 'dislike' && 'text-foreground')} aria-label="Bad answer" aria-pressed={kind === 'dislike'} title="Bad answer" data-testid="assistant-dislike"
        onClick={() => (kind === 'dislike' ? onFeedback('none') : onDislike())}><ThumbsDown className={cn('size-3.5', kind === 'dislike' && 'fill-current')} /></button>
    </div>
  )
}

/** the small form of a dislike: what was expected, and what came instead */
export function DislikeDialog({ open, onOpenChange, onSend }: { open: boolean; onOpenChange(o: boolean): void; onSend(expected: string, got: string): Promise<boolean> }) {
  const [expected, setExpected] = useState('')
  const [got, setGot] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setExpected(''); setGot('') } }, [open])
  const send = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    const ok = await onSend(expected.trim(), got.trim())
    setBusy(false)
    if (ok) onOpenChange(false)
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" data-testid="assistant-dislike-form">
        <DialogHeader>
          <DialogTitle>What went wrong?</DialogTitle>
          <DialogDescription>Your answers are kept on this device with this message, to make the assistant better.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void send(e)} className="grid gap-3">
          <label className="grid gap-1.5 text-sm">What did you expect?
            <Textarea value={expected} onChange={(e) => setExpected(e.target.value)} rows={3} maxLength={2000} data-testid="assistant-dislike-expected" />
          </label>
          <label className="grid gap-1.5 text-sm">What did you get instead?
            <Textarea value={got} onChange={(e) => setGot(e.target.value)} rows={3} maxLength={2000} data-testid="assistant-dislike-got" />
          </label>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={busy || (!expected.trim() && !got.trim())} data-testid="assistant-dislike-send">Send</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/* ------------------------------------------------------------------ a local inference app was found */

export interface LocalServer { app: string; baseUrl: string; models: string[] }
const DISMISSED_KEY = 'pa-studio.assistant.local-dismissed'
export function dismissedLocal(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? '[]') as unknown
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}
export function dismissLocal(baseUrl: string): void {
  try {
    localStorage.setItem(DISMISSED_KEY, JSON.stringify([...new Set([...dismissedLocal(), baseUrl])].slice(-20)))
  } catch { /* not kept */ }
}

/** the question: connect a local app that was found? */
export function LocalPrompt({ server, busy, onConnect, onDismiss }: { server: LocalServer; busy: boolean; onConnect(): void; onDismiss(): void }) {
  const n = server.models.length
  return (
    <div className="flex items-start gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm" data-testid="assistant-local-prompt" data-base-url={server.baseUrl}>
      <Cpu className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1">
        <p><span className="font-medium">{server.app}</span> is running on this device{n ? ` with ${n} model${n === 1 ? '' : 's'}` : ''}. Connect it to the assistant?</p>
        <p className="mt-0.5 text-xs text-muted-foreground">Your messages then stay on this computer.</p>
      </div>
      <div className="flex shrink-0 gap-1.5">
        <Button size="sm" variant="ghost" onClick={onDismiss} data-testid="assistant-local-dismiss">Not now</Button>
        <Button size="sm" disabled={busy || !n} onClick={onConnect} data-testid="assistant-local-connect">Connect</Button>
      </div>
    </div>
  )
}
