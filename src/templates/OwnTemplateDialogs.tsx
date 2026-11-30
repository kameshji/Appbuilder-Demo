/**
 * Own templates in the browser (docs/dev/templates.md "Own templates"): "Save as template" for every asset, the status
 * badge and selector every template card shows, and the dialogs that edit and use an own template.
 *
 * An asset page adds the action with two lines:
 *   const saveTpl = useSaveAsTemplate()
 *   {saveTpl.available && <DropdownMenuItem onSelect={() => saveTpl.open('app', a.id, a.name)}>Save as template</DropdownMenuItem>}
 *   ... {saveTpl.dialog} (outside the menu, which unmounts when it closes)
 */
import { useEffect, useState, type ReactNode } from 'react'
import { LayoutTemplate } from 'lucide-react'
import { platform, usePlatform } from '@/platform'
import { go, type Route } from '@/router'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useToast } from '@/portal/kit'
import { STATUS_LABEL, TEMPLATE_STATUSES, type TemplateStatus } from './format'
import { OWN_KIND_LABEL, type OwnTemplate, type OwnTemplateKind, type UseOwnTemplateResult } from './own'
import { saveOwnTemplate, updateOwnTemplate, useOwnTemplate } from './api'

const STATUS_STYLE: Record<TemplateStatus, string> = {
  draft: 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200',
  published: 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950 dark:text-emerald-200',
  inactive: 'border-border bg-muted text-muted-foreground',
}

export function StatusBadge({ status, className }: { status: TemplateStatus; className?: string }) {
  return <Badge variant="outline" className={cn(STATUS_STYLE[status], className)} data-testid="tpl-status" data-status={status}>{STATUS_LABEL[status]}</Badge>
}

export function StatusSelect({ value, onChange, disabled, testId }: { value: TemplateStatus; onChange(s: TemplateStatus): void; disabled?: boolean; testId?: string }) {
  return (
    <select aria-label="Status" className="h-7 rounded-md border border-input bg-background px-1.5 text-xs" value={value} disabled={disabled}
      onChange={(e) => onChange(e.target.value as TemplateStatus)} onClick={(e) => e.stopPropagation()} data-testid={testId ?? 'tpl-status-select'}>
      {TEMPLATE_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
    </select>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="grid gap-1.5"><Label className="text-xs">{label}</Label>{children}</div>
}

/** name, description and status: saving an asset as a template, and editing one */
function TemplateFieldsDialog({ open, title, description, initial, busy, submitLabel, onClose, onSubmit, testId }: {
  open: boolean; title: string; description: string; initial: { name: string; description: string; status: TemplateStatus }; busy: boolean; submitLabel: string
  onClose(): void; onSubmit(v: { name: string; description: string; status: TemplateStatus }): void; testId: string
}) {
  const [name, setName] = useState(initial.name)
  const [desc, setDesc] = useState(initial.description)
  const [status, setStatus] = useState<TemplateStatus>(initial.status)
  useEffect(() => { if (open) { setName(initial.name); setDesc(initial.description); setStatus(initial.status) } }, [open, initial.name, initial.description, initial.status])
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent data-testid={testId}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); if (name.trim()) onSubmit({ name: name.trim(), description: desc.trim(), status }) }}>
          <Field label="Name"><Input autoFocus value={name} maxLength={100} onChange={(e) => setName(e.target.value)} data-testid="tpl-save-name" /></Field>
          <Field label="Description"><Textarea rows={3} value={desc} maxLength={1000} onChange={(e) => setDesc(e.target.value)} data-testid="tpl-save-description" /></Field>
          <Field label="Status">
            <select className="h-8 rounded-md border border-input bg-background px-2 text-sm" value={status} onChange={(e) => setStatus(e.target.value as TemplateStatus)} data-testid="tpl-save-status">
              {TEMPLATE_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </select>
          </Field>
          <p className="text-xs text-muted-foreground">Only published templates can be used and show in the Marketplace.</p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy || !name.trim()} data-testid="tpl-save-go">{busy ? <Spinner /> : <LayoutTemplate />} {submitLabel}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** "Save as template" for one asset: the dialog and the function that opens it */
export function useSaveAsTemplate(): { available: boolean; open(kind: OwnTemplateKind, sourceId: string, name: string): void; dialog: ReactNode } {
  const { toast, fail } = useToast()
  // own templates live on the server (not in the demo)
  const available = usePlatform((s) => s.mode) === 'server'
  const [target, setTarget] = useState<{ kind: OwnTemplateKind; sourceId: string; name: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const submit = async (v: { name: string; description: string; status: TemplateStatus }) => {
    if (!target) return
    setBusy(true)
    try {
      const t = await saveOwnTemplate({ kind: target.kind, sourceId: target.sourceId, ...v })
      toast(`Saved "${t.name}" as a template (${STATUS_LABEL[t.status].toLowerCase()})`, 'success')
      setTarget(null)
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }
  const dialog = (
    <TemplateFieldsDialog open={!!target} busy={busy} testId="tpl-save-dialog" submitLabel="Save template"
      title={`Save "${target?.name ?? ''}" as a template`}
      description={`${target ? OWN_KIND_LABEL[target.kind] : 'The asset'} and the tables it uses are copied into the template (no rows, no passwords or keys). Find it on the Templates page.`}
      initial={{ name: target?.name ?? '', description: '', status: 'draft' }} onClose={() => setTarget(null)} onSubmit={(v) => void submit(v)} />
  )
  return { available, open: (kind, sourceId, name) => setTarget({ kind, sourceId, name }), dialog }
}

/** a small "Save as template" button that owns its dialog (for rows of plain buttons; not inside a menu) */
export function SaveAsTemplateButton({ kind, id, name }: { kind: OwnTemplateKind; id: string; name: string }) {
  const saveTpl = useSaveAsTemplate()
  if (!saveTpl.available) return null
  return (
    <>
      <Button variant="outline" size="xs" onClick={(e) => { e.stopPropagation(); saveTpl.open(kind, id, name) }} data-testid={`save-template-${id}`}><LayoutTemplate /> Save as template</Button>
      {saveTpl.dialog}
    </>
  )
}

export function EditOwnTemplateDialog({ template, onClose, onDone }: { template: OwnTemplate | null; onClose(): void; onDone(t: OwnTemplate): void }) {
  const { fail } = useToast()
  const [busy, setBusy] = useState(false)
  const submit = async (v: { name: string; description: string; status: TemplateStatus }) => {
    if (!template) return
    setBusy(true)
    try {
      onDone(await updateOwnTemplate(template.id, v))
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <TemplateFieldsDialog open={!!template} busy={busy} testId="tpl-edit-dialog" submitLabel="Save" title="Edit template" description="Change the name, the description or the status."
      initial={{ name: template?.name ?? '', description: template?.description ?? '', status: template?.status ?? 'draft' }} onClose={onClose} onSubmit={(v) => void submit(v)} />
  )
}

/** where a copy made from a template opens */
export function routeOfCopy(kind: OwnTemplateKind, id: string): Route {
  switch (kind) {
    case 'app': return { page: 'studio', id }
    case 'table': return { page: 'table', id }
    case 'flow': return { page: 'flow', id }
    case 'printTemplate': return { page: 'printtemplate', id }
    case 'connection': return { page: 'connections' }
    case 'dashboard': return { page: 'u', id: 'dashboards' }
    case 'whiteboard': return { page: 'u', id: 'whiteboards' }
    case 'note': return { page: 'u', id: 'notes' }
  }
}

/** "Use" an own template: asks the name of the copy, makes it, offers to open it */
export function UseOwnTemplateDialog({ template, onClose, onDone }: { template: OwnTemplate | null; onClose(): void; onDone?(r: UseOwnTemplateResult): void }) {
  const { toast, fail } = useToast()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<UseOwnTemplateResult | null>(null)
  useEffect(() => { if (template) { setName(`${template.name} (copy)`); setResult(null) } }, [template])
  const run = async () => {
    if (!template) return
    setBusy(true)
    try {
      const r = await useOwnTemplate(template.id, name.trim() || undefined)
      await platform.init().catch(() => undefined)
      setResult(r)
      toast(`Created "${r.created.name}"`, 'success')
      onDone?.(r)
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={!!template} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent data-testid="tpl-own-use-dialog">
        <DialogHeader>
          <DialogTitle>Use "{template?.name}"</DialogTitle>
          <DialogDescription>
            Makes a new {template ? OWN_KIND_LABEL[template.kind].toLowerCase() : 'asset'} from the template. Tables it needs are created when you do not have them yet; tables you have are used as they are.
            {template?.kind === 'flow' ? ' The automation arrives switched off.' : ''}
          </DialogDescription>
        </DialogHeader>
        {result ? (
          <div className="grid gap-2 text-sm" data-testid="tpl-own-use-result">
            <p>Created <span className="font-medium">{result.created.name}</span>.</p>
            {result.tables.created.length > 0 && <p className="text-xs text-muted-foreground">New tables: {result.tables.created.map((t) => t.name).join(', ')}</p>}
            {result.tables.reused.length > 0 && <p className="text-xs text-muted-foreground">Uses your tables: {result.tables.reused.map((t) => t.name).join(', ')}</p>}
            {result.warnings.map((w) => <p key={w} className="text-xs text-amber-700 dark:text-amber-300">{w}</p>)}
          </div>
        ) : (
          <div className="grid gap-1.5">
            <Label className="text-xs">Name of the copy</Label>
            <Input autoFocus value={name} maxLength={100} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void run() }} data-testid="tpl-own-use-name" />
          </div>
        )}
        <DialogFooter>
          {result ? (
            <>
              <Button variant="outline" onClick={onClose}>Close</Button>
              <Button onClick={() => { if (template) { go(routeOfCopy(template.kind, result.created.id)); onClose() } }} data-testid="tpl-own-open">Open</Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
              <Button onClick={() => void run()} disabled={busy || !name.trim()} data-testid="tpl-own-use-go">{busy ? <Spinner /> : <LayoutTemplate />} Use</Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
