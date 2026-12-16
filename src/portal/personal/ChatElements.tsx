/**
 * The ready-made chat elements of the assistant (Appbuilder Personal P6): what the person sees when the assistant asks
 * for an answer or an approval, what it shows after a change ran, and how its explanations and links look. Every
 * element is built from a structured answer checked by src/platform/assistant-ui.ts (and again by the server), never
 * from free text; an element this page does not know is shown as plain text. Quiet surfaces, the app's own colours.
 */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { AlertTriangle, BookOpen, Layers, Check, CheckCheck, CheckCircle2, ClipboardList, ExternalLink, FileText, Globe, ListChecks, MessageSquare, Pencil, Table2, Undo2, X, Zap } from 'lucide-react'
import { go } from '@/router'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Slider } from '@/components/ui/slider'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { AssistantMark, CardIcon, Chip } from './chat/ui'
import { HtmlAnswer, looksHtml } from './chat/html'
import { RichAnswer } from './chat/RichAnswer'
import { decodeAnswer, looksJsonAnswer } from '@/platform/assistant-answer'
import { ANSWER_MAX, approvalItem, checkAnswer, fieldValue, parseMd, type AskAnswer, type AskElement, type AskField, type Block, type Inline, type ItemKind, type LinkTo } from '@/platform/assistant-ui'

// the chat's card (chat/ui.tsx ChatCard): frosted, round, in the person's accent; its buttons are pills (index.css)
const CARD = 'pa-chat-card w-full max-w-lg rounded-[20px] border border-border/70 bg-card/85 p-4 text-sm backdrop-blur-xl'
const KIND_ICON: Record<ItemKind, typeof FileText> = { task: ListChecks, note: FileText, clip: ClipboardList, row: Table2, lists: Table2, message: MessageSquare, automation: Zap, change: Pencil }
const KIND_NAME: Record<ItemKind, string> = { task: 'Task', note: 'Note', clip: 'Clip', row: 'Row', lists: 'New lists', message: 'Message', automation: 'Automation', change: 'Change' }

/* ------------------------------------------------------------------ links and answers */

/** a link as a small chip: a help topic of this app (book) or a web address (opens in a new tab, safely) */
export function LinkChip({ href, children, kind }: { href: string; children: ReactNode; kind: 'internal' | 'external' }) {
  const external = kind === 'external'
  let host = ''
  if (external) {
    try { host = new URL(href).host.replace(/^www\./, '') } catch { /* shown without a host */ }
  }
  return (
    <a
      href={href}
      {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      className="mx-0.5 inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 align-baseline text-xs text-foreground no-underline hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      title={external ? `${href} (opens in a new tab)` : undefined}
      data-testid="assistant-link" data-link-kind={kind}
    >
      {external ? <ExternalLink className="size-3 shrink-0 text-muted-foreground" aria-hidden /> : <BookOpen className="size-3 shrink-0 text-muted-foreground" aria-hidden />}
      <span className="truncate">{children}</span>
      {external && host && !String(children).includes(host) && <span className="shrink-0 text-muted-foreground">{host}</span>}
      {external && <span className="sr-only"> (opens in a new tab)</span>}
    </a>
  )
}

export function Inlines({ c }: { c: Inline[] }) {
  return (
    <>
      {c.map((x, i) => {
        if (x.t === 'text') return <span key={i}>{x.v}</span>
        if (x.t === 'strong') return <strong key={i} className="font-semibold">{x.v}</strong>
        if (x.t === 'em') return <em key={i}>{x.v}</em>
        if (x.t === 'code') return <code key={i} className="rounded bg-background px-1 font-mono text-[12px]">{x.v}</code>
        return <LinkChip key={i} href={x.href} kind={x.kind}>{x.text}</LinkChip>
      })}
    </>
  )
}
function Blocks({ blocks }: { blocks: Block[] }) {
  return (
    <>
      {blocks.map((b, i) => {
        if (b.t === 'p') return <p key={i} className="break-words">{<Inlines c={b.c} />}</p>
        if (b.t === 'h') return <p key={i} className="font-semibold">{<Inlines c={b.c} />}</p>
        if (b.t === 'pre') return <pre key={i} className="overflow-x-auto rounded bg-background p-2 font-mono text-[12px]">{b.v}</pre>
        if (b.t === 'table') return (
          <div key={i} className="overflow-x-auto">
            <table className="w-full border-collapse text-xs" data-testid="assistant-md-table">
              <thead><tr className="border-b border-border text-left text-muted-foreground">{b.head.map((c, j) => <th key={j} className="px-1.5 py-1 font-medium"><Inlines c={c} /></th>)}</tr></thead>
              <tbody>{b.rows.map((r, j) => <tr key={j} className="border-b border-border/60 last:border-0">{r.map((c, k) => <td key={k} className="px-1.5 py-1 tabular-nums"><Inlines c={c} /></td>)}</tr>)}</tbody>
            </table>
          </div>
        )
        const L = b.t === 'ul' ? 'ul' : 'ol'
        return <L key={i} className={cn('space-y-0.5 pl-5', b.t === 'ul' ? 'list-disc' : 'list-decimal')}>{b.items.map((it, j) => <li key={j} className="break-words"><Inlines c={it} /></li>)}</L>
      })}
    </>
  )
}

/** the part of an answer shown before "Show all": whole blocks up to ANSWER_MAX characters, at least one */
function shortened(text: string): string | null {
  if (text.length <= ANSWER_MAX) return null
  const parts = text.split(/\n\s*\n/)
  let out = ''
  for (const p of parts) {
    if (out && out.length + p.length + 2 > ANSWER_MAX) break
    out = out ? `${out}\n\n${p}` : p
  }
  if (out.length > ANSWER_MAX) out = out.slice(0, ANSWER_MAX).replace(/\s+\S*$/, '') + '…'
  return out
}

/** an answer of the assistant: short markdown; a long one is cut with "Show all"; a help topic link when one fits */
export function Answer({ text, help, partial }: { text: string; help?: LinkTo; partial?: boolean }) {
  const [all, setAll] = useState(false)
  const id = useId()
  // a JSON answer (the model's own choice of UI element, assistant-answer.ts) as its element; partial: still coming in.
  // Older answers: simple HTML shown whole (chat/html.tsx), markdown cut with "Show all"
  const doc = looksJsonAnswer(text) ? decodeAnswer(text, { partial }) : null
  const html = !doc && looksHtml(text)
  const short = doc || html ? null : shortened(text)
  const shown = short && !all ? short : text
  return (
    <div className="space-y-2 pt-0.5 text-[15px] leading-relaxed" data-testid="assistant-answer">
      <div id={id} className="space-y-2">{doc ? <RichAnswer doc={doc} /> : looksJsonAnswer(text) ? null : html ? <HtmlAnswer html={text} /> : <Blocks blocks={parseMd(shown)} />}</div>
      {short && (
        <button type="button" className="text-xs font-medium text-muted-foreground underline-offset-2 hover:underline focus-visible:underline" aria-expanded={all} aria-controls={id} onClick={() => setAll(!all)} data-testid="assistant-show-all">
          {all ? 'Show less' : 'Show all'}
        </button>
      )}
      {help && <p className="text-xs text-muted-foreground" data-testid="assistant-help">More about this: <LinkChip href={help.href} kind="internal">{help.title}</LinkChip></p>}
    </div>
  )
}

/* ------------------------------------------------------------------ approval and confirm */

export interface PendingCall { callId: string; name: string; title: string; args: string; more: number; preview?: string; consequence?: string; alwaysAsk?: boolean; confirmWord?: string
  /** the same kind of change, asked right after this one (run.ts samePreviews): Approve all runs them too */
  same?: { id: string; preview: string }[] }

const parseArgs = (s: string): unknown => { try { return JSON.parse(s) } catch { return null } }
const firstLine = (s: string): string => s.split('\n')[0]!.trim()

/**
 * A change the assistant wants: the item with its fields, Approve, Edit and Cancel. Nothing runs before Approve; an
 * edit is sent with the approval and checked again on the server. A delete or a send gets a ConfirmCard instead.
 */
export function ApprovalCard({ p, busy, onApprove, onApproveAll, onCancel, onOpenDeck, noFocus }: { p: PendingCall; busy: boolean; noFocus?: boolean; onApprove(edits?: Record<string, string>): void; onApproveAll?(): void; onCancel(): void; onOpenDeck?(): void }) {
  const item = approvalItem(p.name, parseArgs(p.args))
  const [editing, setEditing] = useState(false)
  const [edits, setEdits] = useState<Record<string, string>>({})
  const head = useId()
  const first = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (!noFocus) first.current?.focus() }, [p.callId, noFocus])
  const Icon = KIND_ICON[item?.kind ?? 'change']
  const fields = item?.fields ?? []
  const editable = fields.some((f) => f.editable)
  const same = p.same ?? []
  // steps after this one that are not listed above
  const rest = Math.max(0, p.more - same.length)
  const changed = Object.fromEntries(Object.entries(edits).filter(([k, v]) => fields.find((f) => f.path === k)?.value !== v))
  return (
    <section role="group" aria-labelledby={head} className={cn(CARD, 'border-[var(--pa-accent-soft-2)]')} data-testid="assistant-pending" data-element="approval">
      <div className="mb-2 flex items-start gap-2">
        <CardIcon icon={Icon} />
        <div className="min-w-0 flex-1">
          <h3 id={head} className="text-[15px] font-semibold tracking-tight">{p.title}</h3>
          {p.preview && <p className="mt-0.5 break-words text-sm text-muted-foreground" data-testid="assistant-pending-preview">{firstLine(p.preview)}</p>}
        </div>
        <Chip tone="accent" className="shrink-0">{KIND_NAME[item?.kind ?? 'change']}</Chip>
      </div>
      {fields.length > 0 && (
        <dl className="mb-3 grid gap-1.5 rounded-2xl bg-muted/40 p-3" data-testid="assistant-pending-args">
          {fields.map((f) => {
            const fid = `${head}-${f.path}`
            const value = edits[f.path] ?? f.value
            return (
              <div key={f.path} className="grid gap-0.5 sm:grid-cols-[7rem_1fr] sm:gap-2" data-path={f.path} data-value={f.value}>
                <dt className="text-xs text-muted-foreground"><label htmlFor={editing && f.editable ? fid : undefined}>{f.label}</label></dt>
                <dd className="min-w-0">
                  {editing && f.editable ? (
                    f.options ? (
                      <select id={fid} value={value} onChange={(e) => setEdits({ ...edits, [f.path]: e.target.value })} className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm" data-testid="assistant-edit-field" data-path={f.path}>
                        <option value="">(none)</option>
                        {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
                      </select>
                    ) : f.multiline ? (
                      <Textarea id={fid} value={value} rows={3} onChange={(e) => setEdits({ ...edits, [f.path]: e.target.value })} data-testid="assistant-edit-field" data-path={f.path} />
                    ) : (
                      <Input id={fid} className="h-8" type={f.kind === 'date' && (!value || /^\d{4}-\d{2}-\d{2}$/.test(value)) ? 'date' : f.kind === 'number' ? 'number' : 'text'} value={value} onChange={(e) => setEdits({ ...edits, [f.path]: e.target.value })} data-testid="assistant-edit-field" data-path={f.path} />
                    )
                  ) : (
                    <span className={cn('block whitespace-pre-wrap break-words', !value && 'text-muted-foreground')}>{value || '-'}</span>
                  )}
                </dd>
              </div>
            )
          })}
        </dl>
      )}
      {same.length > 0 && (
        <div className="mb-2 rounded-md border border-border bg-muted/30 px-2.5 py-1.5" data-testid="assistant-pending-same">
          <p className="mb-1 text-xs font-medium">{same.length} more like this in this answer</p>
          <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">{same.map((x) => <li key={x.id} className="break-words">{firstLine(x.preview)}</li>)}</ul>
        </div>
      )}
      <p className="mb-2 text-xs text-muted-foreground">Nothing has been changed yet.{p.alwaysAsk ? ' This is asked every time.' : ''}{rest ? ` ${rest} more step${rest === 1 ? '' : 's'} follow${rest === 1 ? 's' : ''}.` : ''}</p>
      <div className="flex flex-wrap gap-2">
        <Button ref={first} size="sm" disabled={busy} onClick={() => onApprove(Object.keys(changed).length ? changed : undefined)} data-testid="assistant-approve"><Check /> {editing && Object.keys(changed).length ? 'Approve with changes' : 'Approve'}</Button>
        {same.length > 0 && onApproveAll && !editing && <Button size="sm" variant="outline" disabled={busy} onClick={onApproveAll} data-testid="assistant-approve-all"><CheckCheck /> Approve all {same.length + 1}</Button>}
        {editable && !editing && <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditing(true)} data-testid="assistant-edit"><Pencil /> Edit</Button>}
        {editing && <Button size="sm" variant="outline" disabled={busy} onClick={() => { setEditing(false); setEdits({}) }} data-testid="assistant-edit-undo">Undo edits</Button>}
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel} data-testid="assistant-reject"><X /> Cancel</Button>
        {onOpenDeck && <Button size="sm" variant="ghost" disabled={busy} onClick={onOpenDeck} data-testid="assistant-open-deck"><Layers /> See them one by one</Button>}
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ the plan of new lists (set_up_lists) */

type PlanColumn = { name: string; type: string; choices?: string[] }
type PlanList = { name: string; columns: PlanColumn[] }
const PLAN_TYPES: [string, string][] = [['text', 'Text'], ['multiline', 'Long text'], ['phone', 'Phone'], ['email', 'E-mail'], ['number', 'Number'], ['currency', 'Amount'], ['date', 'Date'], ['boolean', 'Yes / no'], ['choice', 'Choice']]
const typeWord = (t: string) => PLAN_TYPES.find((x) => x[0] === t)?.[1] ?? 'Text'
function planOf(args: string): PlanList[] {
  const a = parseArgs(args) as { lists?: unknown } | null
  if (!a || !Array.isArray(a.lists)) return []
  return a.lists.filter((l): l is Record<string, unknown> => !!l && typeof l === 'object').map((l) => ({
    name: String(l.name ?? ''),
    columns: (Array.isArray(l.columns) ? l.columns : []).filter((c): c is Record<string, unknown> => !!c && typeof c === 'object').map((c) => ({ name: String(c.name ?? ''), type: String(c.type ?? 'text'), ...(Array.isArray(c.choices) ? { choices: c.choices.map(String) } : {}) })),
  }))
}

/**
 * New lists the assistant proposes: each list with its columns. Nothing is made before Approve; Edit renames, changes
 * a type, adds or removes a column or a list. The edited plan is checked again on the server (setup.ts checkPlan).
 */
export function PlanCard({ p, busy, onApprove, onCancel }: { p: PendingCall; busy: boolean; onApprove(edits?: Record<string, string>): void; onCancel(): void }) {
  const first = useMemoPlan(p.args)
  const [plan, setPlan] = useState<PlanList[]>(first)
  const [editing, setEditing] = useState(false)
  const head = useId()
  const approve = useRef<HTMLButtonElement>(null)
  useEffect(() => { approve.current?.focus() }, [p.callId])
  const changed = JSON.stringify(plan) !== JSON.stringify(first)
  const setList = (i: number, l: PlanList | null) => setPlan(plan.flatMap((x, j) => (j !== i ? [x] : l ? [l] : [])))
  const setCol = (i: number, k: number, c: PlanColumn | null) => setList(i, { ...plan[i]!, columns: plan[i]!.columns.flatMap((x, j) => (j !== k ? [x] : c ? [c] : [])) })
  const field = 'h-7 rounded-md border border-input bg-background px-2 text-xs'
  return (
    <section role="group" aria-labelledby={head} className={cn(CARD, 'max-w-xl border-[var(--pa-accent-soft-2)]')} data-testid="assistant-pending" data-element="plan">
      <div className="mb-2 flex items-start gap-2">
        <span className="mt-0.5 rounded-md bg-muted p-1 text-muted-foreground"><Table2 className="size-4" aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <h3 id={head} className="font-medium">{plan.length === 1 ? 'A new list' : `${plan.length} new lists`}</h3>
          <p className="text-xs text-muted-foreground">What the assistant would set up. You can change it first.</p>
        </div>
        <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">New lists</span>
      </div>
      <div className="mb-2 grid gap-2">
        {plan.map((l, i) => (
          <div key={i} className="rounded-md border border-border p-2" data-testid="assistant-plan-list">
            {editing ? (
              <div className="mb-1.5 flex items-center gap-1.5">
                <Input className="h-7 text-sm font-medium" value={l.name} aria-label="List name" onChange={(e) => setList(i, { ...l, name: e.target.value })} data-testid="assistant-plan-list-name" />
                {plan.length > 1 && <Button size="icon-sm" variant="ghost" aria-label={`Remove the list ${l.name}`} title="Remove this list" onClick={() => setList(i, null)}><X /></Button>}
              </div>
            ) : <p className="mb-1 text-sm font-medium">{l.name}</p>}
            {editing ? (
              <ul className="grid gap-1">
                {l.columns.map((c, k) => (
                  <li key={k} className="flex flex-wrap items-center gap-1.5">
                    <input className={cn(field, 'min-w-0 flex-1')} value={c.name} aria-label="Column name" onChange={(e) => setCol(i, k, { ...c, name: e.target.value })} data-testid="assistant-plan-col-name" />
                    <select className={field} value={c.type} aria-label={`Type of ${c.name}`} onChange={(e) => setCol(i, k, { name: c.name, type: e.target.value, ...(e.target.value === 'choice' ? { choices: c.choices ?? [] } : {}) })} data-testid="assistant-plan-col-type">
                      {PLAN_TYPES.map(([v, w]) => <option key={v} value={v}>{w}</option>)}
                    </select>
                    {c.type === 'choice' && <input className={cn(field, 'w-40')} value={(c.choices ?? []).join(', ')} placeholder="Choices, with commas" aria-label={`Choices of ${c.name}`} onChange={(e) => setCol(i, k, { ...c, choices: e.target.value.split(',').map((x) => x.trimStart()) })} />}
                    {l.columns.length > 1 && <Button size="icon-sm" variant="ghost" aria-label={`Remove the column ${c.name}`} title="Remove this column" onClick={() => setCol(i, k, null)}><X /></Button>}
                  </li>
                ))}
                <li><Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setList(i, { ...l, columns: [...l.columns, { name: '', type: 'text' }] })} data-testid="assistant-plan-col-add">Add a column</Button></li>
              </ul>
            ) : (
              <p className="flex flex-wrap gap-1">
                {l.columns.map((c, k) => <span key={k} className="rounded-full border border-border bg-muted/40 px-2 py-0.5 text-[11px]">{c.name}{typeWord(c.type).toLowerCase() !== c.name.trim().toLowerCase() || c.choices?.length ? <span className="text-muted-foreground"> {typeWord(c.type)}{c.choices?.length ? `: ${c.choices.join(' / ')}` : ''}</span> : null}</span>)}
              </p>
            )}
          </div>
        ))}
      </div>
      <p className="mb-2 text-xs text-muted-foreground">Nothing has been made yet. After this you can make an app for these lists with one click.</p>
      <div className="flex flex-wrap gap-2">
        <Button ref={approve} size="sm" disabled={busy || !plan.length} onClick={() => onApprove(changed ? { lists: JSON.stringify(plan.map((l) => ({ ...l, columns: l.columns.map((c) => (c.choices ? { ...c, choices: c.choices.map((x) => x.trim()).filter(Boolean) } : c)) }))) } : undefined)} data-testid="assistant-approve"><Check /> {changed ? (plan.length === 1 ? 'Make it with my changes' : 'Make them with my changes') : plan.length === 1 ? 'Make this list' : 'Make these lists'}</Button>
        {!editing && <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditing(true)} data-testid="assistant-edit"><Pencil /> Edit</Button>}
        {editing && <Button size="sm" variant="outline" disabled={busy} onClick={() => { setEditing(false); setPlan(first) }} data-testid="assistant-edit-undo">Undo edits</Button>}
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel} data-testid="assistant-reject"><X /> Cancel</Button>
      </div>
    </section>
  )
}
const useMemoPlan = (args: string): PlanList[] => useMemo(() => planOf(args), [args])

/** a delete or a send: what happens, the consequence in one line, and the word typed to confirm (every time) */
export function ConfirmCard({ p, busy, onConfirm, onCancel }: { p: PendingCall; busy: boolean; onConfirm(word: string): void; onCancel(): void }) {
  const [word, setWord] = useState('')
  const head = useId()
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { input.current?.focus() }, [p.callId])
  const w = p.confirmWord!
  const verb = w.charAt(0).toUpperCase() + w.slice(1)
  const body = p.preview && p.consequence ? p.preview.replace(p.consequence, '').trim() : p.preview
  return (
    <section role="group" aria-labelledby={head} className={cn(CARD, 'border-destructive/30')} data-testid="assistant-pending" data-element="confirm">
      <h3 id={head} className="mb-1 font-medium">{p.title}</h3>
      {body && <p className="mb-2 whitespace-pre-wrap break-words" data-testid="assistant-pending-preview">{body}</p>}
      {p.consequence && <p className="mb-2 flex items-start gap-1.5 text-xs" data-testid="assistant-consequence"><AlertTriangle className="mt-px size-3.5 shrink-0 text-destructive" aria-hidden />{p.consequence}</p>}
      <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (word.trim().toLowerCase() === w) onConfirm(word) }}>
        <Input ref={input} className="h-8 w-36" value={word} onChange={(e) => setWord(e.target.value)} placeholder={`Type ${w}`} aria-label={`Type ${w} to confirm`} data-testid="assistant-confirm-word" />
        <Button type="submit" size="sm" variant="destructive" disabled={busy || word.trim().toLowerCase() !== w} data-testid="assistant-approve">{verb}</Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onCancel} data-testid="assistant-reject"><X /> Cancel</Button>
      </form>
    </section>
  )
}

/* ------------------------------------------------------------------ questions: choice and small forms */

const answerLine = (el: AskElement, a: AskAnswer): string => {
  if (el.kind === 'choice') return Array.isArray(a) ? a.join(', ') : String(a)
  const v = a as Record<string, string | number | string[]>
  return el.fields.map((f) => `${f.label}: ${fieldValue(f, v[f.name]) || '-'}`).join(' · ')
}

/** a question of the assistant; answered once (then it only shows the answer) */
export function AskCard({ element, answer, skipped, live, busy, onAnswer, onSkip, noFocus }: { noFocus?: boolean; element: AskElement; answer: AskAnswer | null; skipped?: boolean; live: boolean; busy: boolean; onAnswer(a: AskAnswer): void; onSkip(): void }) {
  const head = useId()
  if (!live) {
    return (
      <section aria-labelledby={head} className="flex max-w-xl gap-3 text-sm" data-testid="assistant-ask" data-element={element.kind} data-state={answer !== null ? 'answered' : skipped ? 'skipped' : 'closed'}>
        <AssistantMark className="mt-0.5" />
        <div className="min-w-0 space-y-1.5">
        <h3 id={head} className="font-medium">{element.question}</h3>
        {answer !== null
          ? <p data-testid="assistant-ask-answer"><Chip tone="accent" icon={CheckCircle2} className="whitespace-normal">You answered: {answerLine(element, answer)}</Chip></p>
          : <p className="text-xs text-muted-foreground">{skipped ? 'Not answered.' : 'This question is closed.'}</p>}
        </div>
      </section>
    )
  }
  return element.kind === 'choice'
    ? <ChoiceCard element={element} head={head} busy={busy} onAnswer={onAnswer} onSkip={onSkip} noFocus={noFocus} />
    : <FormCard element={element} head={head} busy={busy} onAnswer={onAnswer} onSkip={onSkip} noFocus={noFocus} />
}

const chip = (on: boolean) => cn('inline-flex min-h-9 items-center gap-1.5 rounded-full border px-4 py-1.5 text-sm font-medium backdrop-blur transition-[background-color,border-color,transform] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50', on ? 'border-[var(--pa-accent)] bg-[var(--pa-accent-soft)] text-[var(--pa-accent-ink)]' : 'border-[var(--pa-accent-soft-2)] bg-card/85 text-foreground hover:bg-[var(--pa-accent-soft)]')

function ChoiceCard({ element, head, busy, onAnswer, onSkip, noFocus }: { noFocus?: boolean; element: Extract<AskElement, { kind: 'choice' }>; head: string; busy: boolean; onAnswer(a: AskAnswer): void; onSkip(): void }) {
  const [picked, setPicked] = useState<string[]>([])
  const [own, setOwn] = useState('')
  const [ownOpen, setOwnOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const ownId = useId()
  useEffect(() => { if (!noFocus) box.current?.querySelector('button')?.focus() }, [noFocus])
  const detailed = !!element.details?.some(Boolean)
  const toggle = (o: string) => setPicked(picked.includes(o) ? picked.filter((x) => x !== o) : [...picked, o])
  const sendOwn = () => {
    const w = own.trim()
    if (!w) return
    onAnswer(element.multiple ? [...element.options.filter((o) => picked.includes(o)), w] : w)
  }
  return (
    // a question with choices reads like the assistant asking: its words, then the answers as quick replies (or, with a
    // line under each, as a list of options, as Claude asks)
    <section role="group" aria-labelledby={head} className="flex max-w-2xl gap-3" data-testid="assistant-ask" data-element="choice" data-state="open">
      <AssistantMark className="mt-0.5" />
      <div className="min-w-0 flex-1">
      <h3 id={head} className="mb-1 text-[15px] font-medium leading-relaxed">{element.question}</h3>
      <p className="mb-2.5 text-xs text-muted-foreground">{element.multiple ? 'Pick one or more.' : 'Pick one.'}</p>
      <div ref={box} className={cn('mb-2', detailed ? 'grid gap-1.5' : 'flex flex-wrap gap-2')}>
        {element.options.map((o, i) => {
          const on = picked.includes(o)
          const detail = element.details?.[i]
          const act = () => (element.multiple ? toggle(o) : onAnswer(o))
          return detailed ? (
            <button key={o} type="button" disabled={busy} onClick={act} aria-pressed={element.multiple ? on : undefined} data-testid="assistant-ask-option"
              className={cn('flex w-full items-start gap-3 rounded-2xl border px-3.5 py-2.5 text-left backdrop-blur transition-[background-color,border-color] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50', on ? 'border-[var(--pa-accent)] bg-[var(--pa-accent-soft)]' : 'border-border/70 bg-card/85 hover:border-[var(--pa-accent-soft-2)] hover:bg-[var(--pa-accent-soft)]')}>
              <span className={cn('mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border text-[11px] font-semibold tabular-nums', on ? 'border-[var(--pa-accent)] bg-[var(--pa-accent)] text-white' : 'border-border text-muted-foreground')} aria-hidden>
                {on ? <Check className="size-3" /> : i + 1}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium">{o}</span>
                {detail && <span className="block text-xs text-muted-foreground">{detail}</span>}
              </span>
            </button>
          ) : (
            <button key={o} type="button" className={chip(on)} aria-pressed={element.multiple ? on : undefined} disabled={busy} onClick={act} data-testid="assistant-ask-option">
              {on && <Check className="size-3.5" aria-hidden />}{o}
            </button>
          )
        })}
        {element.other && !ownOpen && (
          <button type="button" className={cn(detailed ? 'rounded-2xl border border-dashed border-border px-3.5 py-2.5 text-left text-sm text-muted-foreground hover:bg-muted/50' : chip(false), 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring')} disabled={busy} onClick={() => setOwnOpen(true)} data-testid="assistant-ask-other">
            <Pencil className="mr-1 inline size-3.5" aria-hidden />Something else
          </button>
        )}
      </div>
      {ownOpen && (
        <form className="mb-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); sendOwn() }}>
          <label htmlFor={ownId} className="sr-only">Your answer in your own words</label>
          <Input id={ownId} autoFocus value={own} onChange={(e) => setOwn(e.target.value)} maxLength={1000} placeholder="Write your answer" className="h-9 rounded-full" data-testid="assistant-ask-other-text" />
          <Button type="submit" size="sm" className="h-9 rounded-full" disabled={busy || !own.trim()} data-testid="assistant-ask-other-send">Send</Button>
        </form>
      )}
      <div className="flex flex-wrap gap-2">
        {element.multiple && <Button size="sm" disabled={busy || (!picked.length && !own.trim())} onClick={() => (own.trim() ? sendOwn() : onAnswer(element.options.filter((o) => picked.includes(o))))} data-testid="assistant-ask-submit"><Check /> Done</Button>}
        <Button size="sm" variant="ghost" disabled={busy} onClick={onSkip} data-testid="assistant-ask-skip">Skip</Button>
      </div>
      </div>
    </section>
  )
}

type FieldValue = string | string[] | number
const fieldStart = (f: AskField): FieldValue | undefined => (f.type === 'slider' ? Math.round((f.min! + (f.max! - f.min!) / 2) / f.step!) * f.step! : f.type === 'multi' ? [] : undefined)

/** one field of a question form, by its type */
function AskInput({ f, id, value, set, busy }: { f: AskField; id: string; value: FieldValue | undefined; set(v: FieldValue): void; busy: boolean }) {
  const smallChip = (on: boolean) => cn('inline-flex min-h-8 items-center gap-1 rounded-full border px-3 py-1 text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50', on ? 'border-[var(--pa-accent)] bg-[var(--pa-accent-soft)] text-[var(--pa-accent-ink)]' : 'border-border bg-background/70 hover:bg-[var(--pa-accent-soft)]')
  switch (f.type) {
    case 'select':
      return (
        <select id={id} value={typeof value === 'string' ? value : ''} onChange={(e) => set(e.target.value)} disabled={busy} className="h-9 w-full rounded-xl border border-input bg-background px-2.5 text-sm" data-testid="assistant-ask-field">
          <option value="">Choose...</option>
          {f.options!.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      )
    case 'radio':
    case 'multi': {
      const list = Array.isArray(value) ? value : typeof value === 'string' && value ? [value] : []
      return (
        <div id={id} role={f.type === 'radio' ? 'radiogroup' : 'group'} className="flex flex-wrap gap-1.5" data-testid="assistant-ask-field" data-type={f.type}>
          {f.options!.map((o) => {
            const on = list.includes(o)
            return f.type === 'radio'
              ? <button key={o} type="button" role="radio" aria-checked={on} disabled={busy} className={smallChip(on)} onClick={() => set(o)}>{o}</button>
              : <button key={o} type="button" aria-pressed={on} disabled={busy} className={smallChip(on)} onClick={() => set(on ? list.filter((x) => x !== o) : [...list, o])}>{on && <Check className="size-3" aria-hidden />}{o}</button>
          })}
        </div>
      )
    }
    case 'slider': {
      const n = typeof value === 'number' ? value : (fieldStart(f) as number)
      return (
        <div className="flex items-center gap-3" data-testid="assistant-ask-field" data-type="slider">
          <Slider id={id} min={f.min} max={f.max} step={f.step} value={[n]} onValueChange={([v]) => set(v!)} disabled={busy} className="flex-1 [&_[data-slot=slider-range]]:bg-[var(--pa-accent)]" aria-label={f.label} />
          <output htmlFor={id} className="min-w-16 rounded-full bg-[var(--pa-accent-soft)] px-2.5 py-0.5 text-center text-sm font-semibold tabular-nums text-[var(--pa-accent-ink)]">{fieldValue(f, n)}</output>
        </div>
      )
    }
    case 'yesno':
      return (
        <div id={id} role="radiogroup" className="flex gap-1.5" data-testid="assistant-ask-field" data-type="yesno">
          {['Yes', 'No'].map((o) => <button key={o} type="button" role="radio" aria-checked={value === o} disabled={busy} className={smallChip(value === o)} onClick={() => set(o)}>{o}</button>)}
        </div>
      )
    case 'longtext':
      return <Textarea id={id} rows={3} value={typeof value === 'string' ? value : ''} placeholder={f.placeholder} onChange={(e) => set(e.target.value)} disabled={busy} maxLength={4000} className="rounded-xl" data-testid="assistant-ask-field" />
    default:
      return <Input id={id} className="h-9 rounded-xl" type={f.type === 'text' ? 'text' : f.type} placeholder={f.placeholder} inputMode={f.type === 'number' ? 'decimal' : undefined} value={typeof value === 'string' || typeof value === 'number' ? value : ''} onChange={(e) => set(e.target.value)} disabled={busy} required={!f.optional} data-testid="assistant-ask-field" />
  }
}

function FormCard({ element, head, busy, onAnswer, onSkip, noFocus }: { noFocus?: boolean; element: Extract<AskElement, { kind: 'form' }>; head: string; busy: boolean; onAnswer(a: AskAnswer): void; onSkip(): void }) {
  // a slider starts in the middle and a multi empty: those count as answered as they stand
  const [values, setValues] = useState<Record<string, FieldValue>>(() => Object.fromEntries(element.fields.flatMap((f) => { const v = fieldStart(f); return v === undefined ? [] : [[f.name, v]] })))
  const [problem, setProblem] = useState('')
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => { if (!noFocus) form.current?.querySelector<HTMLElement>('input, select, textarea, button')?.focus() }, [noFocus])
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const c = checkAnswer(element, values)
    if (!c.ok) { setProblem(c.problem); return }
    setProblem('')
    onAnswer(c.answer)
  }
  return (
    <section role="group" aria-labelledby={head} className={cn(CARD, 'border-[var(--pa-accent-soft-2)]')} data-testid="assistant-ask" data-element="form" data-state="open">
      <div className="mb-3 flex items-start gap-2.5">
        <AssistantMark className="mt-0.5" />
        <h3 id={head} className="text-[15px] font-medium leading-relaxed">{element.question}</h3>
      </div>
      <form ref={form} onSubmit={submit} className="grid gap-3.5" noValidate>
        {element.fields.map((f) => {
          const id = `${head}-${f.name}`
          return (
            <div key={f.name} className="grid gap-1.5">
              <label htmlFor={id} className="text-[13px] font-medium">{f.label}{f.optional && <span className="font-normal text-muted-foreground"> (optional)</span>}</label>
              <AskInput f={f} id={id} value={values[f.name]} busy={busy} set={(v) => setValues((x) => ({ ...x, [f.name]: v }))} />
            </div>
          )
        })}
        {problem && <p className="text-xs text-destructive" role="alert" data-testid="assistant-ask-problem">{problem}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" disabled={busy} data-testid="assistant-ask-submit"><Check /> Send answer</Button>
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onSkip} data-testid="assistant-ask-skip">Skip</Button>
        </div>
      </form>
    </section>
  )
}

/* ------------------------------------------------------------------ receipt */

/**
 * A web address the person asked to see: a tab of the in-app browser (desktop shell, P5) and the Browser page; in a
 * plain browser (a paired phone) a new tab. Never this window: the app stays where it is.
 */
export async function openWebPage(url: string): Promise<void> {
  if (!/^https?:\/\//i.test(url)) return
  const shell = (window as unknown as { appbuilderDesktop?: { browser?: { call(name: string, arg?: unknown): Promise<{ ok: boolean }> } } }).appbuilderDesktop?.browser
  if (shell) {
    const r = await shell.call('newTab', { address: url }).catch(() => ({ ok: false }))
    if (r.ok) {
      go({ page: 'u', id: 'browser' })
      return
    }
  }
  window.open(url, '_blank', 'noopener,noreferrer')
}

/** after a change ran (or a page was opened): a short "done" line that links to where it is */
export function Receipt({ title, edited, link, undo, busy, onUndo }: { title: string; edited?: boolean; link?: LinkTo; undo?: 'can' | 'done'; busy?: boolean; onUndo?(): void }) {
  const web = !!link && /^https?:\/\//i.test(link.href)
  return (
    <p className={cn('flex w-fit max-w-full flex-wrap items-center gap-1.5 rounded-2xl border px-3 py-1.5 text-xs backdrop-blur', undo === 'done' ? 'border-border/70 bg-card/80 text-muted-foreground' : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200')} data-testid="assistant-receipt">
      <CheckCircle2 className={cn('size-4 shrink-0', undo === 'done' ? 'text-muted-foreground' : 'text-emerald-600 dark:text-emerald-400')} aria-hidden />
      <span className={cn('font-medium', undo === 'done' && 'line-through')}>Done: {title}{edited ? ' (with your changes)' : ''}</span>
      {!link ? null : web ? (
        <button type="button" onClick={() => void openWebPage(link.href)} title={`${link.href} (opens in the browser of this app)`}
          className="mx-0.5 inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 text-xs text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          data-testid="assistant-web-link" data-href={link.href}>
          <Globe className="size-3 shrink-0 text-muted-foreground" aria-hidden /><span className="truncate">{link.title}</span>
        </button>
      ) : <LinkChip href={link.href} kind="internal">{link.title}</LinkChip>}
      {undo === 'can' && onUndo && (
        <button type="button" disabled={busy} onClick={onUndo} title="Take this change back"
          className="ml-1 inline-flex items-center gap-1 rounded-full border border-current/20 bg-background/60 px-2 py-0.5 text-xs font-medium hover:bg-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
          data-testid="assistant-undo"><Undo2 className="size-3" aria-hidden /> Undo</button>
      )}
      {undo === 'done' && <span className="text-xs" data-testid="assistant-undone">Undone</span>}
    </p>
  )
}
