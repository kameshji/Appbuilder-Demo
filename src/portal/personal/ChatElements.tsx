/**
 * The ready-made chat elements of the assistant (Appbuilder Personal P6): what the person sees when the assistant asks
 * for an answer or an approval, what it shows after a change ran, and how its explanations and links look. Every
 * element is built from a structured answer checked by src/platform/assistant-ui.ts (and again by the server), never
 * from free text; an element this page does not know is shown as plain text. Quiet surfaces, the app's own colours.
 */
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { AlertTriangle, BookOpen, Check, CheckCheck, CheckCircle2, ClipboardList, ExternalLink, FileText, Globe, ListChecks, MessageSquare, Pencil, Table2, Undo2, X, Zap } from 'lucide-react'
import { go } from '@/router'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { ANSWER_MAX, approvalItem, checkAnswer, parseMd, type AskAnswer, type AskElement, type Block, type Inline, type ItemKind, type LinkTo } from '@/platform/assistant-ui'

const CARD = 'w-full max-w-md rounded-lg border border-border bg-background p-3 text-sm'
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

function Inlines({ c }: { c: Inline[] }) {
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
export function Answer({ text, help }: { text: string; help?: LinkTo }) {
  const [all, setAll] = useState(false)
  const id = useId()
  const short = shortened(text)
  const shown = short && !all ? short : text
  return (
    <div className="space-y-2 rounded-lg bg-muted px-3 py-2 text-sm" data-testid="assistant-answer">
      <div id={id} className="space-y-2"><Blocks blocks={parseMd(shown)} /></div>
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
export function ApprovalCard({ p, busy, onApprove, onApproveAll, onCancel }: { p: PendingCall; busy: boolean; onApprove(edits?: Record<string, string>): void; onApproveAll?(): void; onCancel(): void }) {
  const item = approvalItem(p.name, parseArgs(p.args))
  const [editing, setEditing] = useState(false)
  const [edits, setEdits] = useState<Record<string, string>>({})
  const head = useId()
  const first = useRef<HTMLButtonElement>(null)
  useEffect(() => { first.current?.focus() }, [p.callId])
  const Icon = KIND_ICON[item?.kind ?? 'change']
  const fields = item?.fields ?? []
  const editable = fields.some((f) => f.editable)
  const same = p.same ?? []
  // steps after this one that are not listed above
  const rest = Math.max(0, p.more - same.length)
  const changed = Object.fromEntries(Object.entries(edits).filter(([k, v]) => fields.find((f) => f.path === k)?.value !== v))
  return (
    <section role="group" aria-labelledby={head} className={cn(CARD, 'border-primary/30')} data-testid="assistant-pending" data-element="approval">
      <div className="mb-2 flex items-start gap-2">
        <span className="mt-0.5 rounded-md bg-muted p-1 text-muted-foreground"><Icon className="size-4" aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <h3 id={head} className="font-medium">{p.title}</h3>
          {p.preview && <p className="break-words text-xs text-muted-foreground" data-testid="assistant-pending-preview">{firstLine(p.preview)}</p>}
        </div>
        <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">{KIND_NAME[item?.kind ?? 'change']}</span>
      </div>
      {fields.length > 0 && (
        <dl className="mb-2 grid gap-1.5" data-testid="assistant-pending-args">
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
    <section role="group" aria-labelledby={head} className={cn(CARD, 'max-w-xl border-primary/30')} data-testid="assistant-pending" data-element="plan">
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
  const v = a as Record<string, string | number>
  return el.fields.map((f) => `${f.label}: ${v[f.name] === '' || v[f.name] === undefined ? '-' : String(v[f.name])}`).join(' · ')
}

/** a question of the assistant; answered once (then it only shows the answer) */
export function AskCard({ element, answer, skipped, live, busy, onAnswer, onSkip }: { element: AskElement; answer: AskAnswer | null; skipped?: boolean; live: boolean; busy: boolean; onAnswer(a: AskAnswer): void; onSkip(): void }) {
  const head = useId()
  if (!live) {
    return (
      <section aria-labelledby={head} className={cn(CARD, 'bg-muted/40')} data-testid="assistant-ask" data-element={element.kind} data-state={answer !== null ? 'answered' : skipped ? 'skipped' : 'closed'}>
        <h3 id={head} className="mb-1 font-medium">{element.question}</h3>
        {answer !== null
          ? <p className="flex items-start gap-1.5 text-muted-foreground" data-testid="assistant-ask-answer"><CheckCircle2 className="mt-0.5 size-3.5 shrink-0" aria-hidden /><span className="break-words">You answered: {answerLine(element, answer)}</span></p>
          : <p className="text-xs text-muted-foreground">{skipped ? 'Not answered.' : 'This question is closed.'}</p>}
      </section>
    )
  }
  return element.kind === 'choice'
    ? <ChoiceCard element={element} head={head} busy={busy} onAnswer={onAnswer} onSkip={onSkip} />
    : <FormCard element={element} head={head} busy={busy} onAnswer={onAnswer} onSkip={onSkip} />
}

const chip = (on: boolean) => cn('inline-flex min-h-8 items-center gap-1 rounded-full border px-3 py-1 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50', on ? 'border-primary bg-primary/10 text-foreground' : 'border-border bg-background hover:bg-muted')

function ChoiceCard({ element, head, busy, onAnswer, onSkip }: { element: Extract<AskElement, { kind: 'choice' }>; head: string; busy: boolean; onAnswer(a: AskAnswer): void; onSkip(): void }) {
  const [picked, setPicked] = useState<string[]>([])
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { box.current?.querySelector('button')?.focus() }, [])
  return (
    <section role="group" aria-labelledby={head} className={cn(CARD, 'border-primary/30')} data-testid="assistant-ask" data-element="choice" data-state="open">
      <h3 id={head} className="mb-2 font-medium">{element.question}</h3>
      {element.multiple && <p className="-mt-1 mb-2 text-xs text-muted-foreground">Pick one or more.</p>}
      <div ref={box} className="mb-2 flex flex-wrap gap-1.5">
        {element.options.map((o) => element.multiple ? (
          <button key={o} type="button" className={chip(picked.includes(o))} aria-pressed={picked.includes(o)} disabled={busy} onClick={() => setPicked(picked.includes(o) ? picked.filter((x) => x !== o) : [...picked, o])} data-testid="assistant-ask-option">
            {picked.includes(o) && <Check className="size-3.5" aria-hidden />}{o}
          </button>
        ) : (
          <button key={o} type="button" className={chip(false)} disabled={busy} onClick={() => onAnswer(o)} data-testid="assistant-ask-option">{o}</button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        {element.multiple && <Button size="sm" disabled={busy || !picked.length} onClick={() => onAnswer(element.options.filter((o) => picked.includes(o)))} data-testid="assistant-ask-submit"><Check /> Done</Button>}
        <Button size="sm" variant="ghost" disabled={busy} onClick={onSkip} data-testid="assistant-ask-skip">Skip</Button>
      </div>
    </section>
  )
}

function FormCard({ element, head, busy, onAnswer, onSkip }: { element: Extract<AskElement, { kind: 'form' }>; head: string; busy: boolean; onAnswer(a: AskAnswer): void; onSkip(): void }) {
  const [values, setValues] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState('')
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => { form.current?.querySelector<HTMLElement>('input, select, textarea')?.focus() }, [])
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const c = checkAnswer(element, values)
    if (!c.ok) { setProblem(c.problem); return }
    setProblem('')
    onAnswer(c.answer)
  }
  return (
    <section role="group" aria-labelledby={head} className={cn(CARD, 'border-primary/30')} data-testid="assistant-ask" data-element="form" data-state="open">
      <h3 id={head} className="mb-2 font-medium">{element.question}</h3>
      <form ref={form} onSubmit={submit} className="grid gap-2" noValidate>
        {element.fields.map((f) => {
          const id = `${head}-${f.name}`
          const set = (v: string) => setValues({ ...values, [f.name]: v })
          return (
            <div key={f.name} className="grid gap-1">
              <label htmlFor={id} className="text-xs text-muted-foreground">{f.label}{f.optional ? ' (optional)' : ''}</label>
              {f.type === 'select' ? (
                <select id={id} value={values[f.name] ?? ''} onChange={(e) => set(e.target.value)} className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm" data-testid="assistant-ask-field">
                  <option value="">Choose...</option>
                  {f.options!.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : (
                <Input id={id} className="h-8" type={f.type === 'text' ? 'text' : f.type} inputMode={f.type === 'number' ? 'decimal' : undefined} value={values[f.name] ?? ''} onChange={(e) => set(e.target.value)} required={!f.optional} data-testid="assistant-ask-field" />
              )}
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
    <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground" data-testid="assistant-receipt">
      <CheckCircle2 className="size-3.5 shrink-0 text-primary" aria-hidden />
      <span className={cn(undo === 'done' && 'line-through')}>Done: {title}{edited ? ' (with your changes)' : ''}</span>
      {!link ? null : web ? (
        <button type="button" onClick={() => void openWebPage(link.href)} title={`${link.href} (opens in the browser of this app)`}
          className="mx-0.5 inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 text-xs text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          data-testid="assistant-web-link" data-href={link.href}>
          <Globe className="size-3 shrink-0 text-muted-foreground" aria-hidden /><span className="truncate">{link.title}</span>
        </button>
      ) : <LinkChip href={link.href} kind="internal">{link.title}</LinkChip>}
      {undo === 'can' && onUndo && (
        <button type="button" disabled={busy} onClick={onUndo} title="Take this change back"
          className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
          data-testid="assistant-undo"><Undo2 className="size-3" aria-hidden /> Undo</button>
      )}
      {undo === 'done' && <span className="text-xs" data-testid="assistant-undone">Undone</span>}
    </p>
  )
}
