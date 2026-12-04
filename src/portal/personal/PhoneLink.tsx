/**
 * The phone as camera, microphone, speaker and location of the computer (docs/plan/personal-phone-link.md):
 *  - PhoneLinkSection (on the computer's Phone page): pick a paired phone and what it shares, show the code and QR
 *    code, then the phone's camera, a microphone meter, a test sound for its speaker, its position, and End;
 *  - PhoneSharePage (the Phone page on a paired phone): type the code, see what the computer asks for, allow it;
 *  - PhoneLinkBar (above every page): on the phone, what it shares right now with a Stop button; on the computer, which
 *    phone is linked with an End button. Either side can end the link at any time.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Camera, MapPin, Mic, MonitorSmartphone, Smartphone, SwitchCamera, Volume2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { askPhone, endPhoneLink, resumePhoneLink, retryPhoneLink, testPhoneSpeaker, useComputerLink } from '@/devices/phone-link'
import { allowLink, checkComputer, inUse, stopSharing, switchCamera, usePhoneShare } from '@/devices/phone-share'
import { LINK_KINDS, type LinkKind } from '@/devices/link-protocol'
import { useDeviceSources, type SourceKind } from '@/devices/sources'
import { PageHeader, Screen, errMsg, usePageBar, useToast } from '../kit'

const KIND_LABEL: Record<LinkKind, string> = { camera: 'Camera', microphone: 'Microphone', speaker: 'Speaker', location: 'Location' }
const KIND_ICON: Record<LinkKind, typeof Camera> = { camera: Camera, microphone: Mic, speaker: Volume2, location: MapPin }
export const kindList = (kinds: readonly LinkKind[]): string => kinds.map((k) => KIND_LABEL[k].toLowerCase()).join(', ').replace(/, ([^,]*)$/, ' and $1')
const qrImage = (svg: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
/** the code as it is read out: "123 456" */
export const linkCodeText = (code: string): string => `${code.slice(0, 3)} ${code.slice(3)}`

/* ------------------------------------------------------------------ the computer */

function Preview({ track }: { track: MediaStreamTrack | null }) {
  const v = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    if (!v.current) return
    v.current.srcObject = track ? new MediaStream([track]) : null
    if (track) void v.current.play().catch(() => {})
  }, [track])
  return <video ref={v} muted playsInline className="aspect-video w-full max-w-sm rounded-lg bg-black object-contain" data-testid="phone-link-video" />
}

/** the microphone's level, 0..1, a few times a second */
function useLevel(track: MediaStreamTrack | null): number {
  const [level, setLevel] = useState(0)
  useEffect(() => {
    if (!track) return
    const ctx = new AudioContext()
    const an = ctx.createAnalyser()
    an.fftSize = 512
    const stream = new MediaStream([track])
    // Chromium feeds a remote WebRTC track into Web Audio only while a media element plays it too (muted here)
    const el = new Audio()
    el.muted = true
    el.srcObject = stream
    void el.play().catch(() => {})
    void ctx.resume().catch(() => {})
    ctx.createMediaStreamSource(stream).connect(an)
    const data = new Uint8Array(an.fftSize)
    const t = window.setInterval(() => {
      an.getByteTimeDomainData(data)
      let peak = 0
      for (const x of data) peak = Math.max(peak, Math.abs(x - 128) / 128)
      setLevel(peak)
    }, 150)
    return () => { window.clearInterval(t); el.srcObject = null; void ctx.close() }
  }, [track])
  return level
}

function UseFor({ kind, label }: { kind: SourceKind; label: string }) {
  const choice = useDeviceSources((s) => s.choice[kind])
  const choose = useDeviceSources((s) => s.choose)
  return (
    <label className="flex items-center gap-2 text-xs">
      <input type="checkbox" checked={choice === 'phone'} onChange={(e) => choose(kind, e.target.checked ? 'phone' : 'this')} data-testid={`phone-link-use-${kind}`} />
      {label}
    </label>
  )
}

export function PhoneLinkSection({ devices }: { devices: { id: string; name: string }[] }) {
  const { toast } = useToast()
  const s = useComputerLink()
  const [deviceId, setDeviceId] = useState(devices[0]?.id ?? '')
  const [kinds, setKinds] = useState<LinkKind[]>([...LINK_KINDS])
  const level = useLevel(s.microphone)
  useEffect(() => { void resumePhoneLink() }, [])
  useEffect(() => { if (!devices.some((d) => d.id === deviceId)) setDeviceId(devices[0]?.id ?? '') }, [devices, deviceId])
  const busy = s.phase === 'asking' || s.phase === 'connecting' || s.phase === 'connected' || s.phase === 'failed'
  const start = async () => {
    try { await askPhone(deviceId, kinds) } catch (e) { toast(errMsg(e), 'error') }
  }
  const toggle = (k: LinkKind) => setKinds((ks) => (ks.includes(k) ? ks.filter((x) => x !== k) : LINK_KINDS.filter((x) => ks.includes(x) || x === k)))

  return (
    <section data-slot="panel" className="mb-6 rounded-xl border border-border bg-card p-4" data-testid="phone-link">
      <div className="flex items-start gap-3">
        <MonitorSmartphone className="mt-0.5 size-4 text-muted-foreground" />
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-medium">Use a phone's camera, microphone and location</p>
          <p className="text-xs text-muted-foreground">The phone shares them with this computer over your own network, encrypted, until either of you ends it. Apps you build can use them too.</p>
        </div>
      </div>

      {!busy && (
        <div className="mt-4 space-y-3">
          {devices.length > 1 && (
            <select className="h-8 rounded-md border border-border bg-background px-2 text-sm" value={deviceId} onChange={(e) => setDeviceId(e.target.value)} aria-label="Phone" data-testid="phone-link-device">
              {devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          )}
          <div className="flex flex-wrap gap-4">
            {LINK_KINDS.map((k) => (
              <label key={k} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={kinds.includes(k)} onChange={() => toggle(k)} data-testid={`phone-link-kind-${k}`} /> {KIND_LABEL[k]}
              </label>
            ))}
          </div>
          {s.phase === 'ended' && s.message && <p className="text-xs text-muted-foreground" data-testid="phone-link-ended">{s.message}</p>}
          <Button size="sm" onClick={() => void start()} disabled={!deviceId || kinds.length === 0} data-testid="phone-link-start">Link {devices.find((d) => d.id === deviceId)?.name ?? 'phone'}</Button>
        </div>
      )}

      {s.phase === 'asking' && (
        <div className="mt-4 flex flex-wrap items-center gap-5" data-testid="phone-link-code-card">
          {s.qrSvg && <img src={qrImage(s.qrSvg)} alt="Link code for the phone" className="size-36 rounded-lg border border-border bg-white p-2" data-testid="phone-link-qr" />}
          <div className="text-sm">
            <p className="text-xs text-muted-foreground">On <span className="font-medium text-foreground">{s.link?.deviceName}</span>, open <span className="font-medium text-foreground">Link to computer</span> and type this code, or scan the QR code with the phone's camera.</p>
            <p className="my-1 font-mono text-3xl font-semibold tracking-widest" data-testid="phone-link-code">{linkCodeText(s.code)}</p>
            <p className="text-xs text-muted-foreground">It asks for {kindList(s.link?.kinds ?? [])}. Valid for two minutes.</p>
            <Button size="sm" variant="outline" className="mt-2" onClick={() => void endPhoneLink()}>Cancel</Button>
          </div>
        </div>
      )}

      {(s.phase === 'connecting' || s.phase === 'connected' || s.phase === 'failed') && s.link && (
        <div className="mt-4 space-y-3" data-testid="phone-link-live" data-phase={s.phase}>
          <p className="text-sm">
            <span className={cn('mr-2 inline-block size-2 rounded-full', s.phase === 'connected' ? 'bg-emerald-500' : s.phase === 'failed' ? 'bg-destructive' : 'bg-amber-500')} />
            {s.phase === 'connected' ? <>Linked to <span className="font-medium">{s.link.deviceName}</span></> : s.phase === 'failed' ? s.message : 'Connecting to the phone…'}
          </p>
          {s.link.kinds.includes('camera') && <Preview track={s.camera} />}
          {s.link.kinds.includes('microphone') && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Mic className="size-3.5" />
              <span className="h-1.5 w-40 overflow-hidden rounded-full bg-muted"><span className="block h-full bg-primary transition-[width]" style={{ width: `${Math.round(level * 100)}%` }} data-testid="phone-link-level" /></span>
            </div>
          )}
          {s.link.kinds.includes('location') && (
            <p className="text-xs text-muted-foreground" data-testid="phone-link-location">
              <MapPin className="mr-1 inline size-3.5" />
              {s.location ? `${s.location.latitude.toFixed(5)}, ${s.location.longitude.toFixed(5)} (within ${Math.round(s.location.accuracy)} m)` : s.phone.location && s.phone.location !== 'on' ? 'The phone did not share its position (location is off or refused there).' : 'Waiting for the position…'}
            </p>
          )}
          {(['camera', 'microphone'] as const).filter((k) => s.link!.kinds.includes(k) && s.phone[k] && s.phone[k] !== 'on').map((k) => (
            <p key={k} className="text-xs text-amber-700 dark:text-amber-400">The phone could not share its {k} ({s.phone[k]}). Allow it on the phone, then end and link again.</p>
          ))}
          <div className="flex flex-wrap gap-4">
            {s.link.kinds.includes('camera') && <UseFor kind="camera" label="Use the phone's camera in apps" />}
            {s.link.kinds.includes('microphone') && <UseFor kind="microphone" label="Use the phone's microphone in apps" />}
            {s.link.kinds.includes('location') && <UseFor kind="location" label="Use the phone's location in apps" />}
          </div>
          <div className="flex flex-wrap gap-2">
            {s.link.kinds.includes('speaker') && <Button size="sm" variant="outline" disabled={s.phase !== 'connected'} onClick={() => void testPhoneSpeaker()} data-testid="phone-link-sound"><Volume2 /> Play a test sound</Button>}
            {s.phase === 'failed' && <Button size="sm" variant="outline" onClick={() => void retryPhoneLink()}>Try again</Button>}
            <Button size="sm" variant="outline" onClick={() => void endPhoneLink()} data-testid="phone-link-end">End link</Button>
          </div>
        </div>
      )}
    </section>
  )
}

/* ------------------------------------------------------------------ the phone */

export function PhoneSharePage() {
  const { toast } = useToast()
  const bar = usePageBar()
  const s = usePhoneShare()
  // the QR code opens this page with the code in the address: fill it in, the person still allows
  const [code, setCode] = useState(() => (typeof location !== 'undefined' ? new URLSearchParams(location.search).get('link') ?? '' : '').replace(/\D/g, '').slice(0, 6))
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (new URLSearchParams(location.search).has('link')) history.replaceState(history.state, '', location.pathname + location.hash)
    void checkComputer().catch(() => {})
    const t = window.setInterval(() => { if (usePhoneShare.getState().phase === 'idle' || usePhoneShare.getState().phase === 'asked' || usePhoneShare.getState().phase === 'ended') void checkComputer().catch(() => {}) }, 4000)
    return () => window.clearInterval(t)
  }, [])
  const allow = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try { await allowLink(code); setCode('') } catch (err) { toast(errMsg(err), 'error') } finally { setBusy(false) }
  }
  const sharing = s.phase === 'connecting' || s.phase === 'sharing' || s.phase === 'failed'

  return (
    <div data-testid="phone-share-page" className="mx-auto max-w-md max-sm:h-full max-sm:max-w-none">
      {bar ? <PageHeader title="Link to computer" /> : <h1 className="mb-1 text-xl font-semibold tracking-tight">Link to computer</h1>}
      <Screen pad>
      <p className="mb-4 text-sm text-muted-foreground">Let your computer use this phone's camera, microphone, speaker and location while both are on the same network. You can stop at any time.</p>

      {!sharing && (
        <form onSubmit={(e) => void allow(e)} data-slot="panel" className="rounded-xl border border-border bg-card p-4" data-testid="phone-share-form">
          {s.request ? (
            <p className="mb-3 text-sm" data-testid="phone-share-request">Your computer asks for this phone's <span className="font-medium">{kindList(s.request.kinds)}</span>. Type the code it shows to allow it.</p>
          ) : (
            <p className="mb-3 text-sm text-muted-foreground">On the computer, open Phone and choose Link. Then type the code it shows here.</p>
          )}
          <Input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" placeholder="000 000" aria-label="Code from the computer" className="h-12 text-center font-mono text-2xl tracking-widest" data-testid="phone-share-code" />
          <Button type="submit" className="mt-3 h-11 w-full" disabled={busy || code.length !== 6} data-testid="phone-share-allow">Allow</Button>
          {s.phase === 'ended' && s.message && <p className="mt-3 text-xs text-muted-foreground" data-testid="phone-share-ended">{s.message}</p>}
        </form>
      )}

      {sharing && (
        <div data-slot="panel" className="rounded-xl border border-border bg-card p-4" data-testid="phone-share-live" data-phase={s.phase}>
          <p className="text-sm">{s.phase === 'sharing' ? 'Sharing with your computer.' : s.phase === 'failed' ? s.message : 'Connecting to your computer…'}</p>
          <ul className="mt-3 space-y-1.5 text-sm">
            {(s.link?.kinds ?? []).map((k) => {
              const Icon = KIND_ICON[k]
              const st = s.shares[k]
              return <li key={k} className="flex items-center gap-2"><Icon className="size-4 text-muted-foreground" /> {KIND_LABEL[k]} <span className="text-xs text-muted-foreground">{st === 'on' ? 'in use' : st === 'denied' ? 'refused on this phone' : st ? 'not available' : '…'}</span></li>
            })}
          </ul>
          <div className="mt-4 flex gap-2">
            {s.link?.kinds.includes('camera') && <Button variant="outline" className="h-11" onClick={() => void switchCamera(s.facing === 'user' ? 'environment' : 'user')} aria-label="Switch camera"><SwitchCamera /></Button>}
            <Button variant="destructive" className="h-11 flex-1" onClick={() => void stopSharing()} data-testid="phone-share-stop">Stop sharing</Button>
          </div>
        </div>
      )}
      </Screen>
    </div>
  )
}

/* ------------------------------------------------------------------ above every page */

/** on a phone: what it shares now, always visible, with Stop; on the computer: the linked phone, with End */
export function PhoneLinkBar({ onPhone }: { onPhone: boolean }) {
  const phone = usePhoneShare()
  const computer = useComputerLink()
  useEffect(() => { if (!onPhone) void resumePhoneLink() }, [onPhone])
  if (onPhone) {
    const used = inUse(phone)
    if (!used.length && phone.phase !== 'connecting') return null
    return (
      <div className="flex shrink-0 items-center gap-2 border-b border-destructive/30 bg-destructive/10 px-3 py-1.5 text-xs" role="status" data-testid="phone-share-bar">
        <span className="size-2 animate-pulse rounded-full bg-destructive" />
        <span className="min-w-0 flex-1 truncate">{used.length ? `${KIND_LABEL[used[0]!]}${used.length > 1 ? ` and ${used.length - 1} more` : ''} shared with your computer` : 'Connecting to your computer…'}</span>
        <Button size="xs" variant="destructive" onClick={() => void stopSharing()} data-testid="phone-share-bar-stop">Stop</Button>
      </div>
    )
  }
  if (computer.phase !== 'connected' || !computer.link) return null
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-border bg-muted/50 px-3 py-1 text-xs text-muted-foreground" role="status" data-testid="phone-link-bar">
      <Smartphone className="size-3.5" />
      <span className="min-w-0 flex-1 truncate">{computer.link.deviceName} is linked: {kindList(computer.link.kinds)}</span>
      <Button size="xs" variant="ghost" onClick={() => void endPhoneLink()} data-testid="phone-link-bar-end">End</Button>
    </div>
  )
}
