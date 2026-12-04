/**
 * Phone (Appbuilder Personal P7; #u-phonesync), on the computer: switch phone access on, pair a phone with a code,
 * confirm it, and remove phones. The computer decides everything (server/core/devices): a paired phone uses the
 * workspace and never builds. Nothing here goes to the internet: phones reach this computer on the home network, or,
 * when the person chose it and uses Tailscale, through their own Tailscale network (docs/plan/personal-tailscale.md).
 */
import { useCallback, useEffect, useState } from 'react'
import { Download, Smartphone, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { idCall } from '../identityApi'
import { ConfirmDialog, Empty, PageHeader, Screen, errMsg, usePageBar, useToast } from '../kit'
import { PhoneLinkSection, PhoneSharePage } from './PhoneLink'
import { useOnPhone } from './useOnPhone'

interface DeviceInfo { id: string; name: string; createdOn: string; lastSeenOn: string | null }
/** Tailscale (server/core/devices index.ts view): the setting, this computer's Tailscale address now, where its door listens */
export interface TailscaleView { on: boolean; address: string | null; url: string | null }
interface DevicesView { phoneAccess: boolean; listening: { url: string; fingerprint: string } | null; tailscale?: TailscaleView; devices: DeviceInfo[]; pending: { id: string; name: string }[]; codeValidUntil: string | null; limit: number }
/** what Windows Firewall does with phones (server/core/devices/firewall.ts) */
export type FirewallState = 'ok' | 'blocked' | 'missing' | 'public' | 'unknown'
interface Firewall { state: FirewallState; network: string; done?: boolean; tailscale?: { state: FirewallState; network: string } }
/** the warning for a firewall state; null: nothing to say */
export function firewallWarning(state: FirewallState): { title: string; text: string; fix: boolean } | null {
  if (state === 'blocked') return { title: 'Windows Firewall is blocking your phone', text: 'Phones cannot reach this computer: Windows Firewall has a rule that blocks PA Studio (it is made when its question is cancelled). Let PA Studio through; Windows asks you to confirm.', fix: true }
  if (state === 'missing') return { title: 'Windows Firewall has not allowed PA Studio yet', text: 'Until it does, phones cannot reach this computer. Let PA Studio through; Windows asks you to confirm.', fix: true }
  if (state === 'public') return { title: 'Windows treats this network as public', text: 'Phones are not let in on public networks. If this is your home network, open Windows Settings > Network & internet, choose your network and set it to Private.', fix: false }
  return null
}
/** is the choice "Home Wi-Fi" / "Home Wi-Fi and Tailscale" offered: when this computer has a Tailscale address, or it is chosen */
export const showReachChoice = (t: TailscaleView | undefined): boolean => !!t && (t.on || !!t.address)
/** what the page says about Tailscale now; null: nothing beyond the explanation */
export function tailscaleStatus(t: TailscaleView | undefined, phoneAccess: boolean): { text: string; problem: boolean } | null {
  if (!t?.on) return null
  if (!t.address) return { text: 'Tailscale is not connected on this computer now. Phones you paired through Tailscale cannot reach it until it is. Phones you paired at home still can.', problem: true }
  if (!phoneAccess) return null
  if (!t.url) return { text: 'The Tailscale door is not open yet. PA Studio tries again every half minute.', problem: true }
  return { text: `Phones you pair now reach this computer through Tailscale at ${t.url}.`, problem: false }
}
/** what Windows Firewall does with phones that come through Tailscale; every state has its text */
export function tailscaleFirewallText(state: FirewallState): { text: string; fix: boolean; warn: boolean } {
  if (state === 'ok') return { text: 'Windows Firewall lets phones in through Tailscale.', fix: false, warn: false }
  if (state === 'blocked') return { text: 'Windows Firewall is blocking phones that come through Tailscale. Let PA Studio through; Windows asks you to confirm.', fix: true, warn: true }
  if (state === 'missing') return { text: 'Windows Firewall has not allowed PA Studio on the Tailscale network yet. Let PA Studio through; Windows asks you to confirm.', fix: true, warn: true }
  if (state === 'public') return { text: 'Windows treats the Tailscale network as public, and PA Studio never opens a public network. Phones can come in through Tailscale only if Windows treats that network as private. That is your choice: on a private network, other devices in your Tailscale network can also see what this computer shares.', fix: false, warn: true }
  return { text: 'PA Studio could not find out whether Windows Firewall lets phones in through Tailscale. If a phone paired through Tailscale does not connect, this may be the reason.', fix: false, warn: false }
}
/** the phone app's download address (server/core/personal/updates.ts androidAppView) */
export interface AndroidApp { url: string | null; version: string | null; size: number | null; qrSvg: string | null; reason: string | null }
/** '4.8 MB' */
export const megabytes = (bytes: number): string => `${(bytes / 1048576).toFixed(1)} MB`
interface Pairing { code: string; validUntil: string; url: string; via?: 'home' | 'tailscale'; fingerprint: string; qrSvg: string }

/** "1234 5678" */
export const codeText = (code: string): string => `${code.slice(0, 4)} ${code.slice(4)}`
/** the fingerprint in groups, so two people can compare it by eye: "ab12 cd34 ..." (the first 16 characters) */
export const fingerprintText = (fp: string): string => (fp.slice(0, 16).match(/.{1,4}/g) ?? []).join(' ')
/** the server's QR code (SVG text) as the address of a picture */
export const qrImage = (svg: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
/** seconds a code is still valid, never below 0 */
export const secondsLeft = (validUntil: string, now = Date.now()): number => Math.max(0, Math.ceil((new Date(validUntil).getTime() - now) / 1000))

/** on a paired phone this page links the phone to the computer (PhoneLink.tsx); on the computer it manages phones */
export function PhonePage() {
  return useOnPhone() ? <PhoneSharePage /> : <ComputerPhonePage />
}

function ComputerPhonePage() {
  const { toast } = useToast()
  const bar = usePageBar()
  const [view, setView] = useState<DevicesView | null>(null)
  const [error, setError] = useState('')
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [left, setLeft] = useState(0)
  const [removing, setRemoving] = useState<DeviceInfo | null>(null)
  const [fw, setFw] = useState<Firewall | null>(null)
  const [fixing, setFixing] = useState(false)
  const [android, setAndroid] = useState<AndroidApp | null>(null)
  useEffect(() => { idCall<AndroidApp>('GET', '/personal/android-app').then(setAndroid, () => setAndroid(null)) }, [])
  const load = useCallback(() => idCall<DevicesView>('GET', '/devices').then((v) => { setView(v); setError('') }, (e) => setError(errMsg(e))), [])
  useEffect(() => { void load() }, [load])
  // while phone access is on: look again every two seconds (a code is used, a phone waits, a phone collected its token)
  const watching = !!view?.phoneAccess
  useEffect(() => {
    if (!watching) return
    const t = window.setInterval(() => { void load(); if (pairing) setLeft(secondsLeft(pairing.validUntil)) }, 2000)
    return () => window.clearInterval(t)
  }, [watching, pairing, load])
  // with the door open: does Windows Firewall let phones in? (asked again when the door's address changes)
  const doorUrl = view?.phoneAccess ? view.listening?.url ?? '' : ''
  const tailscaleUrl = view?.tailscale?.url ?? ''
  useEffect(() => {
    if (!doorUrl) { setFw(null); return }
    let live = true
    idCall<Firewall>('GET', '/devices/firewall').then((f) => { if (live) setFw(f) }, () => {})
    return () => { live = false }
  }, [doorUrl, tailscaleUrl])
  const letThrough = async () => {
    setFixing(true)
    try {
      const f = await idCall<Firewall>('POST', '/devices/firewall', {})
      setFw(f)
      toast(f.state === 'ok' ? 'Phones can now reach this computer.' : f.done ? 'Windows changed its rules, but phones are still not let in.' : 'Windows did not change its rules.', f.state === 'ok' ? undefined : 'error')
    } catch (e) {
      toast(errMsg(e), 'error')
    } finally {
      setFixing(false)
    }
  }
  const warning = fw ? firewallWarning(fw.state) : null
  const tsFirewall = fw?.tailscale ? tailscaleFirewallText(fw.tailscale.state) : null
  const tsStatus = tailscaleStatus(view?.tailscale, !!view?.phoneAccess)
  const chooseReach = (tailscale: boolean) => {
    setPairing(null)
    void act(() => idCall<DevicesView>('PUT', '/devices/reach', { tailscale }), tailscale ? 'New phones are paired through Tailscale.' : 'Phones connect on your home Wi-Fi only.')
  }
  // the code is used (a phone sent it) or over: stop showing it
  useEffect(() => { if (pairing && view && (!view.codeValidUntil || left <= 0)) setPairing(null) }, [pairing, view, left])

  const act = async (fn: () => Promise<DevicesView>, done?: string) => {
    try {
      setView(await fn())
      if (done) toast(done)
    } catch (e) {
      toast(errMsg(e), 'error')
      void load()
    }
  }
  const addPhone = async () => {
    try {
      const p = await idCall<Pairing>('POST', '/devices/pairing', {})
      // the list is read again BEFORE the code is shown: the card goes away when the list says the code is used or over,
      // and a list read before the code was made would say that at once
      setView(await idCall<DevicesView>('GET', '/devices'))
      setLeft(secondsLeft(p.validUntil))
      setPairing(p)
    } catch (e) {
      toast(errMsg(e), 'error')
    }
  }

  if (error && !view) return <Empty icon={Smartphone} title="Phone" description={error} />
  if (!view) return <p className="text-sm text-muted-foreground">Loading...</p>

  return (
    <div data-testid="phone-page" className="max-sm:h-full">
      {bar && <PageHeader title="Phone" />}
      <Screen pad>
      <div className="mb-4">
        {!bar && <h1 className="text-xl font-semibold tracking-tight">Phone</h1>}
        <p className="text-sm text-muted-foreground">Use your apps, tasks, notes, clipboard and assistant from your phone while it is on the same network as this computer. A phone uses the workspace; building and settings stay here. First get the Android app on your phone.</p>
      </div>

      <section data-slot="panel" className="mb-6 rounded-xl border border-border bg-card p-4" data-testid="phone-download">
        <div className="flex flex-wrap items-start gap-4">
          {android?.qrSvg && <img src={qrImage(android.qrSvg)} alt="QR code of the phone app's download address" className="size-32 rounded-lg border border-border bg-white p-2" data-testid="phone-download-qr" />}
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-medium">Get the Android app</p>
            {android?.url ? (
              <>
                <p className="mt-1 text-xs text-muted-foreground">Scan this code with your phone's camera, or open the address below on the phone. Version {android.version}{android.size ? `, ${megabytes(android.size)}` : ''}. Android asks once to allow installing from your browser.</p>
                <a href={android.url} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1.5 break-all font-mono text-xs text-primary underline" data-testid="phone-download-link"><Download className="size-3.5 shrink-0" />{android.url}</a>
              </>
            ) : (
              <p className="mt-1 text-xs text-muted-foreground" data-testid="phone-download-none">{android?.reason ?? 'Use the phone app link in your licence e-mail.'}</p>
            )}
          </div>
        </div>
      </section>

      <section data-slot="panel" className="mb-6 rounded-xl border border-border bg-card p-4" data-testid="phone-access">
        <label className="flex items-center gap-3 text-sm">
          <span className="min-w-0 flex-1"><span className="block font-medium">Let paired phones connect</span><span className="block text-xs text-muted-foreground">Opens a second, encrypted door of this computer on your home network. Only phones you paired get in. Your computer's firewall may ask once.</span></span>
          <Switch checked={view.phoneAccess} onCheckedChange={(on) => { setPairing(null); void act(() => idCall<DevicesView>('PUT', '/devices/access', { on })) }} aria-label="Let paired phones connect" data-testid="phone-access-switch" />
        </label>
        {view.phoneAccess && (
          <p className="mt-3 text-xs text-muted-foreground" data-testid="phone-listening">
            {view.listening ? <>Phones reach this computer at <span className="font-mono text-foreground">{view.listening.url}</span>. Certificate: <span className="font-mono text-foreground">{fingerprintText(view.listening.fingerprint)}</span> ...</> : 'The door could not be opened: this computer has no address on a home network.'}
          </p>
        )}
        {showReachChoice(view.tailscale) && (
          <div className="mt-4 border-t border-border pt-3" data-testid="phone-reach">
            <fieldset data-testid="phone-reach-choice">
              <legend className="text-sm font-medium">Phones reach this computer over</legend>
              <div className="mt-2 flex flex-wrap gap-4 text-sm">
                <label className="flex items-center gap-2"><input type="radio" name="phone-reach" checked={!view.tailscale?.on} onChange={() => chooseReach(false)} data-testid="phone-reach-home" />Home Wi-Fi</label>
                <label className="flex items-center gap-2"><input type="radio" name="phone-reach" checked={!!view.tailscale?.on} onChange={() => chooseReach(true)} disabled={!view.tailscale?.on && !view.tailscale?.address} data-testid="phone-reach-tailscale" />Home Wi-Fi and Tailscale</label>
              </div>
            </fieldset>
            <div className="mt-2 space-y-1 text-xs text-muted-foreground" data-testid="phone-tailscale-note">
              <p>Tailscale is a program from another company, with its own terms and prices. You install it and sign in to it yourself, on this computer and on your phone, with the same Tailscale account. Then your phone reaches this computer away from home just as it does on your home Wi-Fi.</p>
              {view.tailscale?.on && (
                <>
                  <p>A phone you add now is paired with this computer's Tailscale address. It needs Tailscale switched on whenever you use PA Studio, also at home.</p>
                  <p>A phone you paired at home keeps its home address. To use it through Tailscale, remove it below and add it again.</p>
                  <p>Everybody in your Tailscale network can reach this address, but only phones you paired get in.</p>
                </>
              )}
            </div>
            {tsStatus && <p className={`mt-2 text-xs ${tsStatus.problem ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`} data-testid="phone-tailscale-status">{tsStatus.text}</p>}
            {tsFirewall && (
              <div className="mt-2" data-testid="phone-tailscale-firewall">
                <p className={`text-xs ${tsFirewall.warn ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}>{tsFirewall.text}</p>
                {tsFirewall.fix && !warning?.fix && <Button size="sm" className="mt-2" onClick={() => void letThrough()} disabled={fixing} data-testid="phone-tailscale-firewall-fix">{fixing ? 'Waiting for Windows...' : 'Let phones through'}</Button>}
              </div>
            )}
          </div>
        )}
      </section>

      {warning && (
        <section className="mb-6 rounded-xl border border-amber-500/50 bg-amber-500/10 p-4" role="alert" data-testid="phone-firewall">
          <p className="text-sm font-medium">{warning.title}</p>
          <p className="mt-1 text-xs text-muted-foreground">{warning.text}</p>
          {warning.fix && <Button size="sm" className="mt-3" onClick={() => void letThrough()} disabled={fixing} data-testid="phone-firewall-fix">{fixing ? 'Waiting for Windows...' : 'Let phones through'}</Button>}
        </section>
      )}

      {view.phoneAccess && (
        <section data-slot="panel" className="mb-6 rounded-xl border border-border bg-card p-4" data-testid="phone-pairing">
          <div className="flex items-center gap-3">
            <span className="min-w-0 flex-1 text-sm"><span className="block font-medium">Add a phone</span><span className="block text-xs text-muted-foreground">Shows a code for two minutes. It works once.</span></span>
            <Button size="sm" onClick={() => void addPhone()} disabled={view.devices.length >= view.limit} data-testid="phone-add">{pairing ? 'New code' : 'Add a phone'}</Button>
          </div>
          {pairing && (
            <div className="mt-4 flex flex-wrap items-center gap-5" data-testid="phone-code-card">
              {/* shown as a picture, never put into the page as markup: a picture cannot run anything */}
              <img src={qrImage(pairing.qrSvg)} alt="Pairing code for the phone app" className="size-40 rounded-lg border border-border bg-white p-2" data-testid="phone-qr" />
              <div>
                <p className="text-xs text-muted-foreground">In the phone app choose <span className="font-medium text-foreground">Scan the QR code</span> and point it here. Or type {pairing.via === 'tailscale' ? <>the address <span className="font-mono text-foreground" data-testid="phone-code-address">{pairing.url}</span></> : 'the address above'} and this code:</p>
                {pairing.via === 'tailscale' && <p className="text-xs text-muted-foreground" data-testid="phone-code-via">This code pairs the phone through Tailscale. Switch Tailscale on on the phone first.</p>}
                <p className="my-1 font-mono text-3xl font-semibold tracking-widest" data-testid="phone-code">{codeText(pairing.code)}</p>
                <p className="text-xs text-muted-foreground">Valid for {left} more second{left === 1 ? '' : 's'}.</p>
              </div>
            </div>
          )}
          {view.pending.map((p) => (
            <div key={p.id} className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-primary/40 bg-primary/5 p-3" data-testid="phone-pending">
              <span className="min-w-0 flex-1 text-sm">A phone called <span className="font-medium">{p.name}</span> wants to connect. Confirm only if this is your phone and you scanned or typed the code yourself.</span>
              <Button size="sm" onClick={() => void act(() => idCall<DevicesView>('POST', `/devices/pending/${encodeURIComponent(p.id)}`, { confirm: true }), `${p.name} is paired.`)} data-testid="phone-confirm">Confirm</Button>
              <Button size="sm" variant="outline" onClick={() => void act(() => idCall<DevicesView>('POST', `/devices/pending/${encodeURIComponent(p.id)}`, { confirm: false }))} data-testid="phone-refuse">Refuse</Button>
            </div>
          ))}
        </section>
      )}

      {view.phoneAccess && view.devices.length > 0 && <PhoneLinkSection devices={view.devices} />}

      <section data-testid="phone-devices">
        <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Paired phones ({view.devices.length} of {view.limit})</h2>
        {view.devices.length === 0 ? <p className="text-sm text-muted-foreground">No phone is paired.</p> : (
          <ul data-slot="panel" className="divide-y divide-border rounded-xl border border-border bg-card">
            {view.devices.map((d) => (
              <li key={d.id} className="flex items-center gap-3 px-4 py-2.5 text-sm" data-testid="phone-device">
                <Smartphone className="size-4 text-muted-foreground" />
                <span className="min-w-0 flex-1"><span className="block font-medium">{d.name}</span><span className="block text-xs text-muted-foreground">Paired {new Date(d.createdOn).toLocaleDateString()}{d.lastSeenOn ? `, last used ${new Date(d.lastSeenOn).toLocaleString()}` : ', not used yet'}</span></span>
                <Button variant="ghost" size="icon-sm" aria-label={`Remove ${d.name}`} title="Remove" onClick={() => setRemoving(d)} data-testid="phone-remove"><Trash2 /></Button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => { if (!o) setRemoving(null) }}
        title={`Remove "${removing?.name ?? ''}"?`}
        description="The phone is signed out at once and cannot connect any more. To use it again it must be paired again."
        confirmLabel="Remove"
        destructive
        onConfirm={() => { const d = removing; setRemoving(null); if (d) void act(() => idCall<DevicesView>('DELETE', `/devices/${encodeURIComponent(d.id)}`), `${d.name} was removed.`) }}
      />
      </Screen>
    </div>
  )
}
