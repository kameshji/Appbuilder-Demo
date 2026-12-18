/**
 * Settings > WhatsApp Business (./waCloud.ts; docs/plan/whatsapp-cloud-api.md). The normal way: "Connect WhatsApp
 * Business" opens Meta's Embedded Signup (a page of PA Studio's cloud) in the browser; the owner connects their own
 * number there and pays Meta directly; back here they enter the number's 6-digit PIN. Meta's token stays in PA Studio's
 * cloud; this page never sees it.
 *
 * Hidden developer option (Meta's test number): the paste form of ids, token, app secret and verify token. Shown only
 * when that connection is in use, or after `localStorage.setItem('pa.whatsapp.dev', '1')`.
 */
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useToast } from '../kit'
import { accountLine, waApi, type WaView } from './waCloud'

/** what the owner needs before pressing Connect (Meta renames things now and then) */
const BEFORE = [
  'A Facebook account, and your shop\'s business name and address.',
  'The phone number to use, able to get an SMS or a call for the code. A number now on the WhatsApp Business app can stay on it if Meta offers that in its window.',
  'After connecting: in WhatsApp Manager add a payment method (Meta bills in INR for India) and make your templates, for example a Utility payment reminder.',
]

const randomWord = () => Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('')
const devWanted = () => { try { return localStorage.getItem('pa.whatsapp.dev') === '1' } catch { return false } }

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
    </label>
  )
}

export function WaCloudSettings() {
  const { toast, fail } = useToast()
  const [v, setV] = useState<WaView | null>(null)
  const [busy, setBusy] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [pin, setPin] = useState('')
  const [cc, setCc] = useState('91')
  const [sure, setSure] = useState(false)
  const load = useCallback((w: WaView) => { setV(w); setCc(w.defaultCountryCode) }, [])
  useEffect(() => { waApi.view().then((r) => load(r.whatsapp), fail) }, [fail, load])
  // back from Meta's window in the browser: ask the cloud how far it got
  useEffect(() => {
    if (!waiting) return
    const check = () => { waApi.account().then((r) => { load(r.whatsapp); if (r.whatsapp.account && r.whatsapp.account.status !== 'none') setWaiting(false) }, () => undefined) }
    window.addEventListener('focus', check)
    const t = window.setInterval(check, 5000)
    return () => { window.removeEventListener('focus', check); window.clearInterval(t) }
  }, [waiting, load])
  if (!v) return <p className="text-sm text-muted-foreground">Loading...</p>

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    try { await fn() } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const a = v.account
  const status = a?.status ?? 'none'
  const developer = v.mode === 'developer'
  const connect = () => run(async () => {
    const { url } = await waApi.connect()
    window.open(url, '_blank', 'noopener,noreferrer')
    setWaiting(true)
    toast('Meta\'s window opened in your browser. Finish there, then come back here.', 'info')
  })

  return (
    <div className="space-y-5" data-testid="wa-cloud-settings">
      <div className="rounded-xl border border-border bg-card p-4 text-sm">
        <p>
          Use your own WhatsApp Business number from PA Studio: customers' replies arrive here, next to their bills, and you
          send replies and payment reminders after you approve each one. The number and the WhatsApp Business account stay
          yours, and Meta bills you directly for messages.
        </p>
        <p className="mt-2 text-muted-foreground">
          Customers' messages pass through PA Studio's cloud (Pothipath's server) on their way to this computer, and are
          deleted there once PA Studio has them. Your WhatsApp Web in Socials keeps working as before.
        </p>
        <details className="mt-2 text-muted-foreground" data-testid="wa-cloud-steps">
          <summary className="cursor-pointer text-foreground">Before you connect</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {BEFORE.map((x) => <li key={x}>{x}</li>)}
          </ul>
        </details>
      </div>

      <div className="space-y-3 rounded-xl border border-border bg-card p-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-medium">WhatsApp Business</div>
            <div className="text-xs text-muted-foreground" data-testid="wa-cloud-status">{accountLine(v)}</div>
          </div>
          {(status === 'connected' || developer) && (
            <Switch checked={v.on} disabled={busy || !v.configured} onCheckedChange={(on) => void run(async () => { load((await waApi.save({ on })).whatsapp); toast(on ? 'WhatsApp Business is on.' : 'WhatsApp Business is off.', 'success') })} aria-label="Use WhatsApp Business" data-testid="wa-cloud-on" />
          )}
        </div>

        {!developer && status !== 'connected' && status !== 'needs_pin' && (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" disabled={busy} onClick={() => void connect()} data-testid="wa-cloud-connect">Connect WhatsApp Business</Button>
            {waiting && (
              <>
                <span className="text-xs text-muted-foreground">Waiting for Meta's window...</span>
                <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void run(async () => load((await waApi.account()).whatsapp))}>Check again</Button>
              </>
            )}
          </div>
        )}

        {!developer && status === 'needs_pin' && (
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(async () => { load((await waApi.register(pin)).whatsapp); setPin(''); toast('Your number is connected.', 'success') }) }}>
            <Field label="6-digit PIN" hint="The two-step verification PIN of this number. A new number: choose one now and keep it safe.">
              <Input type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} className="w-32" data-testid="wa-cloud-pin" />
            </Field>
            <Button type="submit" disabled={busy || pin.length !== 6} data-testid="wa-cloud-register">Finish</Button>
          </form>
        )}

        {!developer && (status === 'connected' || status === 'needs_pin') && (
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void run(async () => { load((await waApi.account(true)).whatsapp); toast('Updated from Meta.', 'success') })} data-testid="wa-cloud-refresh">Update from Meta</Button>
            <Button type="button" variant="ghost" size="sm" disabled={busy} className="ml-auto text-muted-foreground" data-testid="wa-cloud-disconnect"
              onClick={() => {
                if (!sure) { setSure(true); window.setTimeout(() => setSure(false), 5000); return }
                setSure(false)
                void run(async () => { load((await waApi.disconnect()).whatsapp); toast('Disconnected. The number stays yours in Meta; conversations here stay until you delete them.', 'info') })
              }}>{sure ? 'Press again to disconnect' : 'Disconnect'}</Button>
          </div>
        )}

        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(async () => { load((await waApi.save({ defaultCountryCode: cc })).whatsapp); toast('Saved.', 'success') }) }}>
          <Field label="Country code" hint="Added to numbers written without one (91 for India).">
            <Input value={cc} onChange={(e) => setCc(e.target.value.trim())} inputMode="numeric" className="w-24" />
          </Field>
          {cc !== v.defaultCountryCode && <Button type="submit" variant="outline" size="sm" disabled={busy}>Save</Button>}
        </form>
      </div>

      {(developer || devWanted()) && <DeveloperConnection v={v} load={load} busy={busy} run={run} />}
    </div>
  )
}

/** the paste form, for Meta's test number only: ids and secrets the developer made in Meta's app dashboard */
function DeveloperConnection({ v, load, busy, run }: { v: WaView; load: (w: WaView) => void; busy: boolean; run: (fn: () => Promise<void>) => Promise<void> }) {
  const { toast } = useToast()
  const [f, setF] = useState({ phoneNumberId: v.phoneNumberId, businessAccountId: v.businessAccountId, accessToken: '', appSecret: '', verifyToken: '' })
  const saved = (has: boolean) => (has ? 'Saved. Leave empty to keep it.' : '')
  const developer = v.mode === 'developer'
  const blocked = !developer && !!v.account && v.account.status !== 'none'
  return (
    <details className="rounded-xl border border-dashed border-border bg-card p-4" open={developer} data-testid="wa-cloud-dev">
      <summary className="cursor-pointer text-sm font-medium">Developer options: Meta's test number</summary>
      <p className="mt-2 text-xs text-muted-foreground">
        For trying the API with the test number in Meta's app dashboard. Paste its ids and a token; the secrets are sealed on
        this computer and never shown again. Meta sends this number's messages to this computer's own address
        (<code className="font-mono">{v.hookPath}</code>), reached through a tunnel you set up.
        {blocked && ' Disconnect the connected number first.'}
      </p>
      <form className="mt-3 space-y-4" onSubmit={(e) => { e.preventDefault(); void run(async () => { load((await waApi.save({ ...f, mode: 'developer' })).whatsapp); setF({ ...f, accessToken: '', appSecret: '', verifyToken: '' }); toast('Saved.', 'success') }) }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Phone number ID" hint="Meta app, WhatsApp, API Setup. A long number, not the phone number.">
            <Input value={f.phoneNumberId} onChange={(e) => setF({ ...f, phoneNumberId: e.target.value.trim() })} inputMode="numeric" data-testid="wa-cloud-pnid" />
          </Field>
          <Field label="WhatsApp Business Account ID" hint="On the same page (Meta now also calls it the Messaging account).">
            <Input value={f.businessAccountId} onChange={(e) => setF({ ...f, businessAccountId: e.target.value.trim() })} inputMode="numeric" data-testid="wa-cloud-waba" />
          </Field>
          <Field label="Access token" hint={saved(v.hasToken) || 'A token with whatsapp_business_messaging and whatsapp_business_management.'}>
            <Input type="password" autoComplete="off" value={f.accessToken} onChange={(e) => setF({ ...f, accessToken: e.target.value.trim() })} placeholder={v.hasToken ? '••••••••' : ''} data-testid="wa-cloud-token" />
          </Field>
          <Field label="App secret" hint={saved(v.hasAppSecret) || 'Meta app, App settings, Basic.'}>
            <Input type="password" autoComplete="off" value={f.appSecret} onChange={(e) => setF({ ...f, appSecret: e.target.value.trim() })} placeholder={v.hasAppSecret ? '••••••••' : ''} data-testid="wa-cloud-secret" />
          </Field>
          <Field label="Verify token" hint={saved(v.hasVerifyToken) || 'A word you make up; type the same word in Meta\'s webhook settings.'}>
            <div className="flex gap-2">
              <Input type="password" autoComplete="off" value={f.verifyToken} onChange={(e) => setF({ ...f, verifyToken: e.target.value.trim() })} placeholder={v.hasVerifyToken ? '••••••••' : ''} data-testid="wa-cloud-verify" />
              <Button type="button" variant="outline" size="sm" onClick={() => { const w = randomWord(); setF({ ...f, verifyToken: w }); void navigator.clipboard?.writeText(w).then(() => toast('A new word is in the box and copied. Save, then paste it in Meta.', 'info'), () => undefined) }}>Make one</Button>
            </div>
          </Field>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="outline" disabled={busy || blocked} data-testid="wa-cloud-save">Save</Button>
          <Button type="button" variant="outline" disabled={busy || !developer || !v.configured} onClick={() => void run(async () => { const n = (await waApi.test()).number; toast(`Meta answered: ${n.displayNumber || 'number'} ${n.verifiedName ? `(${n.verifiedName})` : ''}, quality ${n.quality || 'not rated'}.`, 'success'); load((await waApi.view()).whatsapp) })} data-testid="wa-cloud-test">Check with Meta</Button>
          {developer && (
            <Button type="button" variant="ghost" disabled={busy} className="ml-auto text-muted-foreground" onClick={() => void run(async () => { await waApi.forget(); load((await waApi.view()).whatsapp); toast('The developer connection is removed from this computer. Conversations stay until you delete them.', 'info') })}>Remove</Button>
          )}
        </div>
      </form>
    </details>
  )
}
