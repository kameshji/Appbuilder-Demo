/**
 * Community (PA Studio), package C5: where each of the person's own templates stands, on the Templates page. Private,
 * shared (sent into a conversation) or public (everybody in the community can find and install it), and who it came
 * from when somebody else made it. A published template the person made can be made public; a public one can be sent
 * again as it is now, or taken down. Nothing of this is drawn until the server has said where the templates stand:
 * somebody who has not joined the community sees nothing about sharing. A template that was taken "to use while a
 * member" of a Circle says so; when one was removed because the person is no longer in that Circle, the line that
 * says so is shown once here as a message (the Circles tab keeps it until it is dismissed).
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Globe, RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import type { OwnTemplate } from '@/templates/own'
import { ConfirmDialog, Field, errMsg, useToast } from '../kit'
import { fetchSharing, makePublic, takeDownListing, updateListing, type Sharing } from './communityApi'
import { SUMMARY_MAX, installsText, lentLine, mayShare, sharingLabel, sharingState, type SharingState } from './shareRules'

/** the lines about removed templates that were said already while this page is open */
const said = new Set<string>()

/** where my templates stand; null while it is not known, or when the person has not joined the community */
export function useTemplateSharing(on: boolean): { sharing: Sharing | null; reload(): void } {
  const [sharing, setSharing] = useState<Sharing | null>(null)
  const { toast } = useToast()
  const reload = useCallback(() => {
    if (!on) { setSharing(null); return }
    void fetchSharing().then((s) => {
      setSharing(s)
      for (const n of s.notices ?? []) {
        const key = `${n.at} ${n.text}`
        if (said.has(key)) continue
        said.add(key)
        toast(n.text, 'info')
      }
    }, () => setSharing(null))
  }, [on, toast])
  useEffect(() => { reload() }, [reload])
  return { sharing, reload }
}

const STATE_STYLE: Record<SharingState, string> = {
  private: 'text-muted-foreground',
  shared: '',
  public: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  hidden: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
}

/** the line on a template's card: its state, who it came from, and what can be done about it */
export function TemplateSharingRow({ template: t, sharing, onChanged }: { template: OwnTemplate; sharing: Sharing; onChanged(): void }) {
  const { toast, fail } = useToast()
  const [asking, setAsking] = useState(false)
  const [takingDown, setTakingDown] = useState(false)
  const [busy, setBusy] = useState(false)
  const entry = sharing.templates[t.id]
  const state = sharingState(entry)
  const listing = entry?.listing ?? null
  const sendAgain = async () => {
    if (!listing) return
    setBusy(true)
    try {
      await updateListing(listing.id, { templateId: t.id })
      toast(`"${t.name}" was sent again as it is now.`, 'success')
      onChanged()
    } catch (e) {
      fail(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="grid gap-1.5" data-testid={`template-sharing-${t.id}`} data-sharing={state}>
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <Badge variant="outline" className={STATE_STYLE[state]} data-testid={`template-state-${t.id}`}>{sharingLabel(entry)}</Badge>
        {listing && <span>{installsText(listing.installs)}</span>}
        {t.origin && <span data-testid={`template-from-${t.id}`}>From @{t.origin.from}</span>}
        {sharing.terms?.[t.id] && <span data-testid={`template-lent-${t.id}`}>{lentLine(sharing.terms[t.id]!.circleName)}</span>}
      </div>
      {(listing || mayShare(t)) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {!listing && <Button size="xs" variant="outline" onClick={() => setAsking(true)} data-testid={`template-make-public-${t.id}`}><Globe /> Make public</Button>}
          {listing && mayShare(t) && <Button size="xs" variant="outline" disabled={busy} title="Sends the template again as it is now." onClick={() => void sendAgain()} data-testid={`template-send-again-${t.id}`}>{busy ? <Spinner /> : <RefreshCw />} Send again</Button>}
          {listing && <Button size="xs" variant="ghost" disabled={busy} onClick={() => setTakingDown(true)} data-testid={`template-take-down-${t.id}`}>Take down</Button>}
        </div>
      )}
      <MakePublicDialog template={asking ? t : null} sharing={sharing} onClose={() => setAsking(false)} onDone={() => { toast(`"${t.name}" is public.`, 'success'); onChanged() }} />
      <ConfirmDialog
        open={takingDown} onOpenChange={(o) => { if (!o) setTakingDown(false) }} title={`Take down "${t.name}"?`} confirmLabel="Take down"
        description={<p>Nobody finds or installs it any more. Your template stays, and so do the copies people already added.</p>}
        onConfirm={async () => {
          if (!listing) return
          try {
            await takeDownListing(listing.id)
            toast(`"${t.name}" is no longer public.`, 'success')
          } finally {
            onChanged()
          }
        }}
      />
    </div>
  )
}

function MakePublicDialog({ template, sharing, onClose, onDone }: { template: OwnTemplate | null; sharing: Sharing; onClose(): void; onDone(): void }) {
  const [summary, setSummary] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { if (template) { setSummary(template.description.replace(/\s+/g, ' ').trim().slice(0, SUMMARY_MAX)); setError('') } }, [template])
  const send = async (e: FormEvent) => {
    e.preventDefault()
    if (!template) return
    setBusy(true)
    setError('')
    try {
      await makePublic(template.id, summary.trim() || undefined)
      onDone()
      onClose()
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={template !== null} onOpenChange={(o) => { if (!o && !busy) onClose() }}>
      <DialogContent data-testid="template-make-public-dialog">
        <DialogHeader>
          <DialogTitle>Make "{template?.name}" public?</DialogTitle>
          <DialogDescription>Everybody in the community can find and install it. Its definition can be read by us. Rows and passwords never travel.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void send(e)} className="grid gap-4">
          <Field label="Summary (optional)" htmlFor="tpl-public-summary" hint={`${summary.length} of ${SUMMARY_MAX} characters. Shown with the template when people search.`}>
            <Textarea id="tpl-public-summary" rows={3} maxLength={SUMMARY_MAX} value={summary} onChange={(e) => setSummary(e.target.value)} data-testid="template-make-public-summary" />
          </Field>
          {sharing.limit > 0 && <p className="text-xs text-muted-foreground" data-testid="template-public-limit">{sharing.listings.length} of {sharing.limit} public templates used.</p>}
          {error && <p className="text-sm text-destructive" role="alert" data-testid="template-make-public-error">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={busy} data-testid="template-make-public-go">{busy ? <Spinner /> : <Globe />} Make public</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
