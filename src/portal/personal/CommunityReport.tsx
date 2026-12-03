/**
 * Community (PA Studio), package C6: reporting. One dialog for everything that can be reported: a person, a post, a
 * comment, a public template, a Circle and a message. `useReport` gives a place its `report` and the dialog to draw
 * once. We look at reports ourselves; of a message this computer sends the text it opened, because the server cannot
 * read messages. The server's words are shown when it refuses.
 * An appeal is the other direction: `Appeals` lists what of mine was hidden (or says that my account is suspended)
 * and lets me say once per decision why that is wrong. It is drawn on the computer only.
 */
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { Field, errMsg, useToast } from '../kit'
import { fetchAppeals, sendAppeal, sendReport } from './communityApi'
import { APPEAL_MAX, REPORT_MAX, appealLine, appealProblem, appealTitle, reportNote, reportProblem, reportTitle, type AppealItem, type AppealTarget, type ReportTarget } from './postRules'
import { useAwayFromHome, useOnPhone } from './useOnPhone'

export const reportLink = 'text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline'

/** `onSent`: after a report went out; `hidden`: with it the thing is hidden for everybody */
export function useReport(onSent?: (target: ReportTarget, hidden: boolean) => void): { report(target: ReportTarget): void; dialog: ReactNode } {
  const { toast } = useToast()
  const [target, setTarget] = useState<ReportTarget | null>(null)
  return {
    report: setTarget,
    dialog: <ReportDialog target={target} onClose={() => setTarget(null)} onSent={(t, hidden) => { toast('Reported. Thank you.', 'success'); onSent?.(t, hidden) }} />,
  }
}

export function ReportDialog({ target, onClose, onSent }: { target: ReportTarget | null; onClose(): void; onSent(target: ReportTarget, hidden: boolean): void }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { if (target) { setReason(''); setError('') } }, [target])
  const send = async (e: FormEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (!target) return
    const p = reportProblem(reason)
    if (p) { setError(p); return }
    setBusy(true)
    setError('')
    try {
      const r = await sendReport(target, reason)
      onSent(target, r.hidden === true)
      onClose()
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={target !== null} onOpenChange={(o) => { if (!o && !busy) onClose() }}>
      <DialogContent data-testid="report-dialog">
        <DialogHeader>
          <DialogTitle>{target ? reportTitle(target) : 'Report'}</DialogTitle>
          <DialogDescription>{reportNote(target?.kind ?? 'post')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void send(e)} className="grid gap-4">
          <Field label="What is wrong" htmlFor="cm-report-reason" hint={`${reason.length} of ${REPORT_MAX} characters.`}>
            <Textarea id="cm-report-reason" rows={3} maxLength={REPORT_MAX} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="report-reason" />
          </Field>
          {error && <p className="text-sm text-destructive" role="alert" data-testid="report-error">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy} data-testid="report-send">{busy && <Spinner />} Send report</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/* ------------------------------------------------------------------ appeals */

/**
 * What of mine was hidden, each with "Appeal" (once per decision), and the same for a suspended account. Nothing is
 * drawn when there is nothing to appeal, on a phone (an appeal is made on the computer) or while it cannot be read.
 * `stamp` goes up when the list is to be read again.
 */
export function Appeals({ stamp = 0 }: { stamp?: number }) {
  const { toast } = useToast()
  const onPhone = useOnPhone()
  const away = useAwayFromHome()
  const [state, setState] = useState<{ suspended: boolean; appeals: AppealItem[] } | null>(null)
  const [target, setTarget] = useState<AppealTarget | null>(null)
  /** the suspension was appealed in this sitting (the server does not say it to a suspended account) */
  const [sentAccount, setSentAccount] = useState(false)
  const off = onPhone || away
  const read = useCallback(() => {
    if (off) return
    void fetchAppeals().then(setState, () => undefined)
  }, [off])
  useEffect(read, [read, stamp])

  if (off || !state || (!state.suspended && state.appeals.length === 0)) return null
  return (
    <div className="mb-4 rounded-md border border-border bg-muted/40 px-4 py-3 text-sm" role="status" data-testid="appeals">
      {state.suspended && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="appeal-account">
          <p className="min-w-0 flex-1">{sentAccount ? 'Your account is suspended. Your appeal is with us. We will answer it.' : 'Your account is suspended. You can appeal once.'}</p>
          {!sentAccount && <Button size="xs" variant="outline" onClick={() => setTarget({ kind: 'account' })} data-testid="appeal-open-account">Appeal</Button>}
        </div>
      )}
      {state.appeals.map((a) => (
        <div key={`${a.kind}-${a.ref}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-0.5" data-testid={`appeal-${a.ref}`}>
          <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">{appealLine(a)} <span className="text-muted-foreground">"{a.text}"</span></p>
          {!a.appealed && <Button size="xs" variant="outline" onClick={() => setTarget({ kind: a.kind, ref: a.ref, text: a.text })} data-testid={`appeal-open-${a.ref}`}>Appeal</Button>}
        </div>
      ))}
      <AppealDialog
        target={target} onClose={() => setTarget(null)}
        onSent={(t, already) => {
          if (!already) toast('Appeal sent. We will answer it.', 'success')
          if (t.kind === 'account') setSentAccount(true)
          read()
        }}
      />
    </div>
  )
}

/** `onSent`: the appeal is with us; `already`: it was there before (the server said so) */
function AppealDialog({ target, onClose, onSent }: { target: AppealTarget | null; onClose(): void; onSent(target: AppealTarget, already: boolean): void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { if (target) { setText(''); setError('') } }, [target])
  const send = async (e: FormEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (!target) return
    const p = appealProblem(text)
    if (p) { setError(p); return }
    setBusy(true)
    setError('')
    try {
      await sendAppeal(target, text)
      onSent(target, false)
      onClose()
    } catch (err) {
      // appealed before (on this computer or earlier): the list says so from now on
      if ((err as { code?: string } | null)?.code === 'conflict') onSent(target, true)
      setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={target !== null} onOpenChange={(o) => { if (!o && !busy) onClose() }}>
      <DialogContent data-testid="appeal-dialog">
        <DialogHeader>
          <DialogTitle>{appealTitle(target?.kind ?? 'post')}</DialogTitle>
          <DialogDescription>Say why the decision is wrong. We read every appeal ourselves. A decision can be appealed once.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void send(e)} className="grid gap-4">
          <Field label="Why it is wrong" htmlFor="cm-appeal-text" hint={`${text.length} of ${APPEAL_MAX} characters.`}>
            <Textarea id="cm-appeal-text" rows={5} maxLength={APPEAL_MAX} value={text} onChange={(e) => setText(e.target.value)} data-testid="appeal-text" />
          </Field>
          {error && <p className="text-sm text-destructive" role="alert" data-testid="appeal-error">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy} data-testid="appeal-send">{busy && <Spinner />} Send appeal</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
