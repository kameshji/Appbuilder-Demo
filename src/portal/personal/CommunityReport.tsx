/**
 * Community (PA Studio), package C6: reporting. One dialog for everything that can be reported: a person, a post, a
 * comment, a public template, a Circle and a message. `useReport` gives a place its `report` and the dialog to draw
 * once. We look at reports ourselves; of a message this computer sends the text it opened, because the server cannot
 * read messages. The server's words are shown when it refuses.
 */
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { Field, errMsg, useToast } from '../kit'
import { sendReport } from './communityApi'
import { REPORT_MAX, reportNote, reportProblem, reportTitle, type ReportTarget } from './postRules'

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
