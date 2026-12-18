/**
 * What the assistant did, in plain words (no JSON): "Looked at your tasks · 3 found". Steps that only read are shown as
 * one line of chips; a click opens what was asked, as "what: value" lines. Notices become chips in a tone.
 */
import { useId, useState } from 'react'
import { AlertTriangle, ChevronDown, Info, Search, Sparkles } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { View } from '@/platform/assistant-ui'
import { Chip, type Tone } from './ui'
import { ViewBlock } from '../ChatViews'

const PAST: Record<string, string> = {
  list: 'Looked at', show: 'Looked at', read: 'Read', get: 'Looked up', find: 'Looked for', search: 'Searched', count: 'Counted',
  check: 'Checked', look: 'Looked at', open: 'Opened', fetch: 'Fetched', sum: 'Added up', total: 'Added up', summarize: 'Summed up',
}
const MINE = /^(tasks?|notes?|clips?|rows?|tables?|lists?|apps?|messages?|mails?|e-mails?|bills?|customers?|contacts?|connections?|automations?|files?|reminders?|whiteboards?)\b/i

/** "List tasks" -> "Looked at your tasks"; a title that is not a verb phrase stays as it is */
export function stepWords(title: string): string {
  const m = /^(\w+)\s+(.*)$/.exec(title.trim())
  if (!m) return title
  const past = PAST[m[1]!.toLowerCase()]
  if (!past) return title
  const rest = m[2]!.charAt(0).toLowerCase() + m[2]!.slice(1)
  return `${past} ${MINE.test(rest) && !/^(the|a|an|your|my)\b/i.test(rest) ? `your ${rest}` : rest}`
}

/** how much a step found, from what it showed */
export function stepCount(view?: View): string {
  if (!view) return ''
  if (view.type === 'table') return view.rows.length ? `${view.rows.length}${view.more ? '+' : ''} found` : 'none found'
  if (view.type === 'chart') return `${view.labels.length} ${view.labels.length === 1 ? 'figure' : 'figures'}`
  return ''
}

/** the call's arguments as "what: value" lines; JSON that does not parse is shown as it is */
export function readableArgs(args: string): [string, string][] {
  let v: unknown
  try { v = JSON.parse(args) } catch { return args.trim() ? [['Asked', args]] : [] }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return [['Asked', String(v)]]
  const nice = (k: string) => k.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase())
  const show = (x: unknown): string => (x === null || x === undefined ? '-' : typeof x === 'object' ? (Array.isArray(x) ? x.map(show).join(', ') : Object.entries(x as Record<string, unknown>).map(([k, y]) => `${nice(k)} ${show(y)}`).join(', ')) : String(x))
  return Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== '' && x !== undefined).map(([k, x]) => [nice(k), show(x)])
}

export interface Step { title: string; args: string; view?: View }

/** the same step done again in a row shows once, with how many times ("Looked at your tasks ×2"); what it found last */
export function groupSteps(steps: Step[]): { words: string; count: number; found: string }[] {
  const out: { words: string; count: number; found: string }[] = []
  for (const s of steps) {
    const words = stepWords(s.title)
    const last = out[out.length - 1]
    if (last && last.words === words) { last.count++; last.found = stepCount(s.view) || last.found }
    else out.push({ words, count: 1, found: stepCount(s.view) })
  }
  return out
}

export function StepsLine({ steps }: { steps: Step[] }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const groups = groupSteps(steps)
  return (
    <div className="text-xs" data-testid="assistant-steps">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}
        className="flex flex-wrap items-center gap-1.5 rounded-full text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/40" data-testid="assistant-steps-toggle">
        {/* one or two kinds of step are named; more fold into one quiet chip (the owner needs the answer, not the work) */}
        {groups.length > 2
          ? <Chip icon={Search} testId="assistant-step">Checked {steps.length} things</Chip>
          : groups.map(({ words, count, found }, i) => (
            <Chip key={i} icon={Search} testId="assistant-step">{words}{count > 1 && <span className="text-muted-foreground/80">×{count}</span>}{found && <span className="text-muted-foreground/80">· {found}</span>}</Chip>
          ))}
        <ChevronDown className={cn('size-3.5 text-muted-foreground transition-transform', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <dl id={id} className="mt-2 space-y-2 border-l-2 border-[var(--pa-accent-soft-2)] pl-3 text-muted-foreground">
          {steps.map((s, i) => (
            <div key={i}>
              <dt className="font-medium text-foreground/80">{stepWords(s.title)}</dt>
              {readableArgs(s.args).map(([k, v]) => <dd key={k} className="break-words">{k}: {v}</dd>)}
              {/* what the step read, for whoever wants to check it */}
              {s.view && <dd className="mt-1.5 text-foreground"><ViewBlock view={s.view} /></dd>}
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}

/** a notice of the assistant in a tone that fits what it says */
export function noticeTone(text: string): Tone {
  if (/\b(stopped|not set|no model|cannot|could not|failed|limit|budget|error)\b/i.test(text)) return 'warn'
  if (/\b(larger|bigger|large model|switched)\b/i.test(text)) return 'accent'
  return 'neutral'
}

export function NoticeChip({ text }: { text: string }) {
  // several lines (what "/find" found, "/help"): a quiet card that keeps the lines
  if (text.includes('\n')) return <div data-testid="assistant-entry" data-kind="notice" className="max-w-[85%] whitespace-pre-line rounded-2xl border border-border/70 bg-card/60 px-4 py-2.5 text-sm leading-relaxed">{text}</div>
  const tone = noticeTone(text)
  return (
    <div data-testid="assistant-entry" data-kind="notice">
      <Chip tone={tone} icon={tone === 'warn' ? AlertTriangle : tone === 'accent' ? Sparkles : Info} className="whitespace-normal py-1.5 leading-snug">{text}</Chip>
    </div>
  )
}
