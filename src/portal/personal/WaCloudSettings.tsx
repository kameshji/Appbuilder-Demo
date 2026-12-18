/**
 * Settings > WhatsApp Business: the official API connection (./waCloud.ts; docs/plan/whatsapp-cloud-api.md). The owner
 * makes the app, the number and the token in Meta himself and pastes the ids and secrets here. The secrets go to the
 * server, which seals them; this page never gets them back (an empty field keeps what is saved). Off until switched on.
 */
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useToast } from '../kit'
import { waApi, type WaView } from './waCloud'

/** the owner's own steps in Meta (docs/plan/whatsapp-cloud-api.md section 3; Meta renames buttons now and then) */
const META_STEPS = [
  'At business.facebook.com make a business portfolio in your shop\'s name.',
  'At developers.facebook.com: My Apps, Create app, use case "Connect with customers through WhatsApp", your portfolio.',
  'In the app: WhatsApp, Quickstart, "Start using the API". Try it first with Meta\'s test number.',
  'WhatsApp, API Setup: add your shop\'s number, confirm the code, choose a display name. The number then leaves the WhatsApp Business app on your phone (unless Meta offers coexistence).',
  'Business settings, System users: add one (Admin), assign it the app and the WhatsApp account, Generate token with whatsapp_business_messaging and whatsapp_business_management.',
  'App settings, Basic: show the App secret.',
  'Paste the phone number ID, the WhatsApp Business Account ID, the token and the app secret below, make a verify token, Save, Check with Meta.',
  'WhatsApp, Configuration, Webhook: the address of the PA Studio relay (or your tunnel) and the same verify token; subscribe to "messages".',
  'WhatsApp Manager: make templates (for example a Utility payment reminder) and add a payment method (INR billing for India).',
]

const randomWord = () => Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('')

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
  const [f, setF] = useState({ phoneNumberId: '', businessAccountId: '', defaultCountryCode: '91', accessToken: '', appSecret: '', verifyToken: '' })
  const [busy, setBusy] = useState(false)
  const load = (w: WaView) => {
    setV(w)
    setF({ phoneNumberId: w.phoneNumberId, businessAccountId: w.businessAccountId, defaultCountryCode: w.defaultCountryCode, accessToken: '', appSecret: '', verifyToken: '' })
  }
  useEffect(() => { waApi.view().then((r) => load(r.whatsapp), fail) }, [fail])
  if (!v) return <p className="text-sm text-muted-foreground">Loading...</p>

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    try { await fn() } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const save = (on?: boolean) => run(async () => {
    load((await waApi.save({ ...f, ...(on === undefined ? {} : { on }) })).whatsapp)
    toast(on === true ? 'WhatsApp Business is on.' : on === false ? 'WhatsApp Business is off.' : 'Saved.', 'success')
  })
  const saved = (has: boolean) => (has ? 'Saved. Leave empty to keep it.' : '')

  return (
    <div className="space-y-5" data-testid="wa-cloud-settings">
      <div className="rounded-xl border border-border bg-card p-4 text-sm">
        <p>
          The official way to use your WhatsApp Business number from PA Studio: customers' replies arrive here, next to their
          bills, and you send replies and payment reminders after you approve each one. It needs a free Meta developer app and
          your own token; Meta charges per message (see the guide).
        </p>
        <p className="mt-2 text-muted-foreground">
          Your WhatsApp Web in Socials keeps working as before. A number used with this API cannot stay signed in to the
          WhatsApp Business app on your phone at the same time, unless Meta allows coexistence for your number.
        </p>
        <details className="mt-2 text-muted-foreground" data-testid="wa-cloud-steps">
          <summary className="cursor-pointer text-foreground">What to do in Meta, step by step</summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            {META_STEPS.map((x) => <li key={x}>{x}</li>)}
          </ol>
          <p className="mt-2">Never send the token in a chat or an e-mail; paste it only here.</p>
        </details>
      </div>

      <div className="flex items-center justify-between rounded-xl border border-border bg-card p-4">
        <div>
          <div className="text-sm font-medium">Use WhatsApp Business (official API)</div>
          <div className="text-xs text-muted-foreground" data-testid="wa-cloud-status">
            {v.on ? `On${v.displayNumber ? ` for ${v.displayNumber}` : ''}${v.verifiedName ? ` (${v.verifiedName})` : ''}.` : v.configured ? 'Set up, switched off.' : 'Not set up yet.'}
          </div>
        </div>
        <Switch checked={v.on} disabled={busy || (!v.configured && !v.on)} onCheckedChange={(on) => void save(on)} aria-label="Use WhatsApp Business (official API)" data-testid="wa-cloud-on" />
      </div>

      <form className="space-y-4 rounded-xl border border-border bg-card p-4" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Phone number ID" hint="Meta app, WhatsApp, API Setup. A long number, not your phone number.">
            <Input value={f.phoneNumberId} onChange={(e) => setF({ ...f, phoneNumberId: e.target.value.trim() })} inputMode="numeric" data-testid="wa-cloud-pnid" />
          </Field>
          <Field label="WhatsApp Business Account ID" hint="On the same page, above the phone number ID.">
            <Input value={f.businessAccountId} onChange={(e) => setF({ ...f, businessAccountId: e.target.value.trim() })} inputMode="numeric" data-testid="wa-cloud-waba" />
          </Field>
          <Field label="Access token" hint={saved(v.hasToken) || 'The permanent token of your system user (Business settings, System users).'}>
            <Input type="password" autoComplete="off" value={f.accessToken} onChange={(e) => setF({ ...f, accessToken: e.target.value.trim() })} placeholder={v.hasToken ? '••••••••' : ''} data-testid="wa-cloud-token" />
          </Field>
          <Field label="App secret" hint={saved(v.hasAppSecret) || 'Meta app, App settings, Basic. Used to check that messages really come from Meta.'}>
            <Input type="password" autoComplete="off" value={f.appSecret} onChange={(e) => setF({ ...f, appSecret: e.target.value.trim() })} placeholder={v.hasAppSecret ? '••••••••' : ''} data-testid="wa-cloud-secret" />
          </Field>
          <Field label="Verify token" hint={saved(v.hasVerifyToken) || 'A word you make up; type the same word in Meta\'s webhook settings.'}>
            <div className="flex gap-2">
              <Input type="password" autoComplete="off" value={f.verifyToken} onChange={(e) => setF({ ...f, verifyToken: e.target.value.trim() })} placeholder={v.hasVerifyToken ? '••••••••' : ''} data-testid="wa-cloud-verify" />
              <Button type="button" variant="outline" size="sm" onClick={() => { const w = randomWord(); setF({ ...f, verifyToken: w }); void navigator.clipboard?.writeText(w).then(() => toast('A new word is in the box and copied. Save, then paste it in Meta.', 'info'), () => undefined) }}>Make one</Button>
            </div>
          </Field>
          <Field label="Country code" hint="Added to numbers written without one (91 for India).">
            <Input value={f.defaultCountryCode} onChange={(e) => setF({ ...f, defaultCountryCode: e.target.value.trim() })} inputMode="numeric" className="w-24" />
          </Field>
        </div>
        <div className="rounded-md bg-muted/50 p-3 text-xs text-muted-foreground">
          Webhook: Meta sends customers' messages to a public https address. PA Studio on your computer has none of its own,
          so messages reach it through the PA Studio relay (coming) or a tunnel you set up. The path on this computer is <code className="font-mono">{v.hookPath}</code>.
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy} data-testid="wa-cloud-save">Save</Button>
          <Button type="button" variant="outline" disabled={busy || !v.configured} onClick={() => void run(async () => { const n = (await waApi.test()).number; toast(`Meta answered: ${n.displayNumber || 'number'} ${n.verifiedName ? `(${n.verifiedName})` : ''}, quality ${n.quality || 'not rated'}.`, 'success'); load((await waApi.view()).whatsapp) })} data-testid="wa-cloud-test">Check with Meta</Button>
          {(v.configured || v.hasToken) && (
            <Button type="button" variant="ghost" disabled={busy} className="ml-auto text-muted-foreground" onClick={() => void run(async () => { await waApi.forget(); load((await waApi.view()).whatsapp); toast('The ids and the token are removed from this computer. Conversations stay until you delete them.', 'info') })}>Remove from this computer</Button>
          )}
        </div>
      </form>
    </div>
  )
}
