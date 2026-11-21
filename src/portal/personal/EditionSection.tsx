/**
 * Settings > Edition (Appbuilder Personal only): the edition, activation, and consent for each cloud feature. The
 * switches only ask the server; Hero is refused there (403 edition_required), not just disabled here.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { errMsg, useToast } from '../kit'
import { useCaps } from '../security'
import { CLOUD_STORES, fetchPersonal, installLicenceFile, setCloudConsent, type CloudFeature, type PersonalView } from './api'

function Card({ title, children, testId }: { title: string; children: ReactNode; testId?: string }) {
  return (
    <section className="mb-7" data-testid={testId}>
      <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</h2>
      <div className="divide-y divide-border rounded-xl border border-border bg-card">{children}</div>
    </section>
  )
}

export function EditionSection() {
  const { toast } = useToast()
  const caps = useCaps()
  const [view, setView] = useState<PersonalView | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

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
  const upload = async (f: File | undefined) => {
    if (!f) return
    setBusy(true)
    try {
      let parsed: unknown
      try {
        parsed = JSON.parse(await f.text())
      } catch {
        throw new Error('That file is not an Appbuilder Personal licence file.')
      }
      const before = view?.edition
      const v = await installLicenceFile(parsed)
      setView(v)
      toast('Licence file installed.', 'success')
      // the shell's edition badge and navigation come from the server's status: load the page again when it changed
      if (v.edition !== before) window.location.reload()
    } catch (e) {
      toast(errMsg(e), 'error')
    } finally {
      setBusy(false)
      if (fileInput.current) fileInput.current.value = ''
    }
  }

  if (error) return <p className="text-sm text-destructive" data-testid="edition-error">{error}</p>
  if (!view) return <p className="text-sm text-muted-foreground">Loading...</p>
  const hero = view.edition === 'hero'

  return (
    <div data-testid="edition-section" data-edition={view.edition}>
      <Card title="Edition" testId="edition-card">
        <div className="px-4 py-3.5">
          <div className="text-sm font-medium" data-testid="edition-name">{view.editionLabel}{view.activated ? '' : ' (not activated)'}</div>
          <div className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
            {hero
              ? 'Everything is stored on this device. Sync is local only (same Wi-Fi or cable). There are no cloud features in this edition.'
              : 'Everything is stored on this device. Cloud flows, cloud sync and cloud backup are available, each only after you allow it below.'}
          </div>
          {view.problem && <div className="mt-2 text-xs text-destructive" data-testid="edition-problem">{view.problem}</div>}
          {view.marketplaceDiscountPercent > 0 && <div className="mt-2 text-xs text-muted-foreground" data-testid="edition-discount">Templates marketplace discount: {view.marketplaceDiscountPercent}%</div>}
        </div>
        {caps.isAdmin && (
          <div className="flex items-center gap-6 px-4 py-3.5">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">Licence file</div>
              <div className="mt-0.5 break-all text-xs leading-relaxed text-muted-foreground">
                {view.licenceId ? `Licence ${view.licenceId}. ` : 'No licence file is installed. '}
                A licence file is issued for one device. This device: <span data-testid="edition-device">{view.deviceId ?? 'no machine identifier'}</span>
              </div>
            </div>
            <input ref={fileInput} type="file" accept="application/json,.json" className="hidden" data-testid="edition-file" onChange={(e) => void upload(e.target.files?.[0])} />
            <Button variant="outline" size="sm" disabled={busy} onClick={() => fileInput.current?.click()} data-testid="edition-install">Install a licence file</Button>
          </div>
        )}
      </Card>
      <Card title="Cloud features" testId="edition-cloud">
        {view.cloud.map((c) => (
          <div key={c.feature} className="flex items-center gap-6 px-4 py-3.5" data-testid={`cloud-${c.feature}`} data-available={c.available ? 'true' : 'false'}>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">{c.label}</div>
              <div className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                {c.available ? CLOUD_STORES[c.feature] : 'Not part of the Hero edition.'}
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
