/**
 * The conversation's design system: the few parts every message, step, question and change in the chat is built from,
 * so they all look of one piece and follow the person's chat look (look.ts: the accent colour, density).
 *
 *   AssistantMark   the round striker logo beside the assistant's words; it breathes while the assistant works
 *   StatusLine      what the assistant is doing now ("Reading your tasks"), shimmering
 *   ThinkingBlock   the model's thinking, folded unless the person opens it (or chose to see it open)
 *   Chip            a small rounded label in a tone: neutral, accent, success, warn, danger
 *   ChatCard        the frosted card a change, a question or a plan sits on, in a tone
 *   Pill            a rounded button: primary, soft, ghost
 *
 * Colours come from index.css (--pa-accent, --pa-accent-soft, --pa-accent-ink: one hue the person picks).
 */
import { useEffect, useId, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import { PaStudioIcon } from '../PaStudioIcon'
import { useChatLook } from './look'

export type Tone = 'neutral' | 'accent' | 'success' | 'warn' | 'danger'

export function AssistantMark({ live = false, className }: { live?: boolean; className?: string }) {
  return (
    <span aria-hidden className={cn('pa-mark relative inline-grid size-7 shrink-0 place-items-center', live && 'pa-mark-live', className)} data-testid="assistant-mark">
      <PaStudioIcon round className="size-7" />
    </span>
  )
}

export function StatusLine({ text, className }: { text: string; className?: string }) {
  return (
    <p role="status" aria-live="polite" className={cn('flex items-center gap-2.5 text-sm', className)} data-testid="assistant-status">
      <AssistantMark live />
      <span className="pa-shimmer font-medium">{text}</span>
    </p>
  )
}

/** live: the thinking is still coming in; status: what the assistant is doing, shown on the folded line meanwhile */
export function ThinkingBlock({ text, live = false, status }: { text: string; live?: boolean; status?: string }) {
  const look = useChatLook()
  const [open, setOpen] = useState(look.thinkingOpen)
  useEffect(() => { setOpen(look.thinkingOpen) }, [look.thinkingOpen])
  const id = useId()
  const label = live ? (status || 'Thinking') : 'Thought it through'
  return (
    <div className="text-sm" data-testid="assistant-thinking" data-open={open ? 'true' : 'false'}>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}
        className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[13px] text-muted-foreground outline-none transition-colors hover:bg-[var(--pa-accent-soft)] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
        data-testid="assistant-thinking-toggle">
        <span className={cn(live && 'pa-shimmer font-medium')}>{label}</span>
        <ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div id={id} className="mt-1.5 max-h-72 overflow-y-auto whitespace-pre-wrap break-words border-l-2 border-[var(--pa-accent-soft-2)] py-0.5 pl-3 text-[13px] leading-relaxed text-muted-foreground" data-testid="assistant-thinking-text">
          {text || (live ? '...' : '')}
        </div>
      )}
    </div>
  )
}

const TONE_CHIP: Record<Tone, string> = {
  neutral: 'border-border/80 bg-card/80 text-muted-foreground',
  accent: 'border-[var(--pa-accent-soft-2)] bg-[var(--pa-accent-soft)] text-[var(--pa-accent-ink)]',
  success: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
  warn: 'border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-300',
  danger: 'border-red-500/25 bg-red-500/10 text-red-800 dark:text-red-300',
}

export function Chip({ tone = 'neutral', icon: Icon, children, className, testId }: { tone?: Tone; icon?: typeof ChevronDown; children: ReactNode; className?: string; testId?: string }) {
  return (
    <span className={cn('inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs backdrop-blur', TONE_CHIP[tone], className)} data-testid={testId} data-tone={tone}>
      {Icon && <Icon className="size-3.5 shrink-0" aria-hidden />}
      {children}
    </span>
  )
}

const TONE_CARD: Record<Tone, string> = {
  neutral: 'border-border/70',
  accent: 'border-[var(--pa-accent-soft-2)]',
  success: 'border-emerald-500/30',
  warn: 'border-amber-500/35',
  danger: 'border-red-500/30',
}

export function ChatCard({ tone = 'neutral', className, children, ...rest }: { tone?: Tone; className?: string; children: ReactNode } & React.HTMLAttributes<HTMLElement>) {
  return (
    <section {...rest} className={cn('pa-chat-card w-full max-w-lg rounded-[20px] border bg-card/85 p-4 text-sm backdrop-blur-xl', TONE_CARD[tone], className)}>
      {children}
    </section>
  )
}

/** the round badge at the head of a card: an icon on the accent's soft colour */
export function CardIcon({ icon: Icon, tone = 'accent' }: { icon: typeof ChevronDown; tone?: Tone }) {
  return (
    <span className={cn('grid size-9 shrink-0 place-items-center rounded-full border', TONE_CHIP[tone])} aria-hidden>
      <Icon className="size-4" />
    </span>
  )
}

const PILL: Record<'primary' | 'soft' | 'ghost' | 'danger', string> = {
  primary: 'bg-[var(--pa-accent)] text-white shadow-[0_6px_18px_-8px_var(--pa-accent)] hover:brightness-110',
  soft: 'border border-[var(--pa-accent-soft-2)] bg-[var(--pa-accent-soft)] text-[var(--pa-accent-ink)] hover:brightness-[0.97]',
  ghost: 'text-muted-foreground hover:bg-muted hover:text-foreground',
  danger: 'border border-red-500/25 bg-red-500/10 text-red-700 hover:bg-red-500/15 dark:text-red-300',
}

export function Pill({ kind = 'soft', size = 'md', className, ...rest }: { kind?: keyof typeof PILL; size?: 'sm' | 'md' | 'lg' } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...rest}
      className={cn('inline-flex items-center justify-center gap-1.5 rounded-full font-medium outline-none transition-[filter,background-color,color] focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-4',
        size === 'lg' ? 'h-10 px-5 text-sm' : size === 'sm' ? 'h-7 px-3 text-xs [&_svg]:size-3.5' : 'h-8 px-3.5 text-[13px]', PILL[kind], className)} />
  )
}
