/**
 * Settings > Edition (Appbuilder Personal only): the edition and what it allows, the licence check, and consent for
 * each cloud feature. The switches only ask the server; the Free edition is refused there (403 edition_required), not
 * just disabled here.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { errMsg, useToast } from '../kit'
import { useCaps } from '../security'
import { LicenceFileButton } from './LicenceFileButton'
import { CLOUD_STORES, checkLicenceNow, fetchPersonal, limitText, setCloudConsent, updatesText, type CloudFeature, type PersonalView } from './api'

function Card({ title, children, testId }: { title: string; children: ReactNode; testId?: string }) {
  return (
    <section className="mb-7" data-testid={testId}>
      <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</h2>
      <div className="divide-y divide-border rounded-xl border border-border bg-card">{children}</div>
    </section>
  )
}

const Line = ({ label, value, testId }: { label: string; value: ReactNode; testId?: string }) => (
  <div className="flex items-center gap-6 px-4 py-2.5 text-sm" data-testid={testId}>
    <span className="min-w-0 flex-1 text-muted-foreground">{label}</span>
    <span className="shrink-0 font-medium">{value}</span>
  </div>
)

export function EditionSection() {
  const { toast } = useToast()
  const caps = useCaps()
  const [view, setView] = useState<PersonalView | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    fetchPersonal().then(setView, (e) => setError(errMsg(e)))
  }, [])

  const consent = async (feature: CloudFeature, granted: boolean) => {
    setBusy(true)
    try {
      setView(await setCloudConsent(feature, granted))
    } catch (e) {
      toast(errMsg(e), 'error')
    } finally {
      setBusy(false)
    }
  }
  const check = async () => {
    setBusy(true)
    try {
      const before = view?.edition
      await checkLicenceNow()
      const v = await fetchPersonal()
      setView(v)
      toast(v.lastCheck && !v.lastCheck.ok ? `The licence could not be checked: ${v.lastCheck.error ?? 'no answer'}` : 'The licence was checked.', v.lastCheck && !v.lastCheck.ok ? 'error' : 'success')
      // the shell's edition and navigation come from the server's status: load the page again when the edition changed
      if (v.edition !== before) window.location.reload()
    } catch (e) {
      toast(errMsg(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  if (error) return <p className="text-sm text-destructive" data-testid="edition-error">{error}</p>
  if (!view) return <p className="text-sm text-muted-foreground">Loading...</p>
  const e = view.entitlements

  return (
    <div data-testid="edition-section" data-edition={view.edition}>
      <Card title="Edition" testId="edition-card">
        <div className="px-4 py-3.5">
          <div className="text-sm font-medium" data-testid="edition-name">{view.editionLabel}</div>
          <div className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
            Your tables, files, automations and their processing stay on this device. Only the licence is checked online, at least once a week. {updatesText(view)}
          </div>
          {view.problem && <div className="mt-2 text-xs text-destructive" data-testid="edition-problem">{view.problem}</div>}
        </div>
        <Line label="Tables" value={limitText(e.tables, 'tables')} testId="edition-tables" />
        <Line label="Automations" value={limitText(e.flows, 'automations')} testId="edition-flows" />
        <Line label="Whiteboards" value={limitText(e.whiteboards, 'whiteboards')} testId="edition-whiteboards" />
        <Line label="Automations that can run in the cloud" value={e.cloud ? String(e.cloudFlows) : 'None'} testId="edition-cloudflows" />
        <Line label="Templates marketplace" value={e.marketplaceDiscountPercent > 0 ? `Open, ${e.marketplaceDiscountPercent}% off every asset` : 'Open'} testId="edition-marketplace" />
        <Line label="Preview features" value={e.previewRank === 1 ? 'First' : e.previewRank === 2 ? 'After Super Hero' : 'After Hero and Super Hero'} testId="edition-preview" />
        {caps.isAdmin && (
          <div className="flex items-center gap-6 px-4 py-3.5">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">Licence</div>
              <div className="mt-0.5 break-all text-xs leading-relaxed text-muted-foreground" data-testid="edition-licence">
                {view.licenceId ?? 'No licence'}
                {view.validUntil && <> . Checked online; the next check is needed before {new Date(view.validUntil).toLocaleString()}.</>}
                {view.readOnly && <> Changes are paused until the licence is checked again.</>}
              </div>
            </div>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void check()} data-testid="edition-check">Check now</Button>
            <LicenceFileButton variant="outline" size="sm" testId="edition-licence-file" onError={(m) => toast(m, 'error')}
              onDone={(v) => { toast('The new licence file is in use.', 'success'); if (v.edition !== view.edition) window.location.reload(); else setView(v) }}>
              New licence file
            </LicenceFileButton>
          </div>
        )}
      </Card>
      <Card title="Cloud features" testId="edition-cloud">
        {view.cloud.map((c) => (
          <div key={c.feature} className="flex items-center gap-6 px-4 py-3.5" data-testid={`cloud-${c.feature}`} data-available={c.available ? 'true' : 'false'}>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">{c.label}</div>
              <div className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                {c.available ? CLOUD_STORES[c.feature] : 'Part of the Hero and Super Hero editions.'}
                {c.consent && <span data-testid={`cloud-${c.feature}-since`}> Allowed on {new Date(c.consent.at).toLocaleDateString()}.</span>}
              </div>
            </div>
            <Switch
              checked={!!c.consent}
              disabled={busy || !caps.isAdmin || (!c.available && !c.consent)}
              aria-label={`Allow ${c.label} to store data in the cloud`}
              data-testid={`cloud-${c.feature}-switch`}
              onCheckedChange={(on) => void consent(c.feature, on)}
            />
          </div>
        ))}
      </Card>
    </div>
  )
}
