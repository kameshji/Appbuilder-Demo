/**
 * The computer's side of a phone link (link-protocol.ts; server/core/devices/link.ts): asks a paired phone to share,
 * shows the code, then receives the phone's camera and microphone, sends sound to its speaker and reads its location.
 * One link at a time, kept for the life of the page; a reload picks up a link that still runs (resumePhoneLink).
 */
import { create } from 'zustand'
import {
  CandidateQueue, DATA_CHANNEL, RTC_CONFIG, SignalPump, endText, linkCall, plan, readPhoneMessage,
  type LinkKind, type LinkView, type PhoneLocation, type ShareState, type SignalMessage,
} from './link-protocol'

export type ComputerPhase = 'idle' | 'asking' | 'connecting' | 'connected' | 'ended' | 'failed'
export interface ComputerLinkState {
  phase: ComputerPhase
  link: LinkView | null
  /** while asking: what the person types on the phone, and the QR code to scan instead */
  code: string
  qrSvg: string
  message: string
  camera: MediaStreamTrack | null
  microphone: MediaStreamTrack | null
  location: PhoneLocation | null
  phone: Partial<Record<LinkKind, ShareState>>
}
const EMPTY: ComputerLinkState = { phase: 'idle', link: null, code: '', qrSvg: '', message: '', camera: null, microphone: null, location: null, phone: {} }
export const useComputerLink = create<ComputerLinkState>(() => ({ ...EMPTY }))
const patch = (p: Partial<ComputerLinkState>) => useComputerLink.setState(p)

let pump: SignalPump | null = null
let pc: RTCPeerConnection | null = null
let channel: RTCDataChannel | null = null
let speaker: RTCRtpSender | null = null
let speakerTrack: MediaStreamTrack | null = null
let queue: CandidateQueue | null = null

/** is a phone linked now, sharing this kind? */
export function phoneShares(kind: LinkKind): boolean {
  const s = useComputerLink.getState()
  if (s.phase !== 'connected' || !s.link?.kinds.includes(kind)) return false
  if (kind === 'camera') return s.camera?.readyState === 'live'
  if (kind === 'microphone') return s.microphone?.readyState === 'live'
  return true
}

function closePeer(): void {
  channel?.close()
  pc?.close()
  pc = null
  channel = null
  speaker = null
  queue = null
}

function finish(link: LinkView | null, message: string): void {
  pump?.stop()
  pump = null
  closePeer()
  useComputerLink.setState({ ...EMPTY, phase: 'ended', link, message })
}

/** a fresh peer connection and offer (after the phone said hello, or to try again) */
async function offer(): Promise<void> {
  const s = useComputerLink.getState()
  if (!s.link || !pump) return
  closePeer()
  const p = new RTCPeerConnection(RTC_CONFIG)
  pc = p
  queue = new CandidateQueue((c) => p.addIceCandidate(c))
  const lines = plan(s.link.kinds)
  for (const l of lines) {
    const t = p.addTransceiver(l.media, { direction: l.direction })
    if (l.kind === 'speaker') {
      speaker = t.sender
      if (speakerTrack) await t.sender.replaceTrack(speakerTrack).catch(() => {})
    }
  }
  const ch = p.createDataChannel(DATA_CHANNEL.label, { negotiated: true, id: DATA_CHANNEL.id })
  channel = ch
  ch.onmessage = (e) => {
    const m = readPhoneMessage(e.data)
    if (!m) return
    if (m.t === 'location') patch({ location: { latitude: m.latitude, longitude: m.longitude, accuracy: m.accuracy, altitude: m.altitude, time: m.time } })
    else patch({ phone: { ...useComputerLink.getState().phone, ...Object.fromEntries(Object.entries(m).filter(([k]) => k !== 't')) } })
  }
  p.ontrack = (e) => {
    const i = p.getTransceivers().indexOf(e.transceiver)
    const l = lines[i]
    if (l?.kind === 'camera') patch({ camera: e.track })
    if (l?.kind === 'microphone') patch({ microphone: e.track })
  }
  p.onicecandidate = (e) => {
    if (pc !== p || !pump) return
    void pump.send({ type: 'candidate', candidate: e.candidate ? { candidate: e.candidate.candidate, sdpMid: e.candidate.sdpMid, sdpMLineIndex: e.candidate.sdpMLineIndex } : { candidate: '', sdpMid: null, sdpMLineIndex: null } }).catch(() => {})
  }
  p.onconnectionstatechange = () => {
    if (pc !== p) return
    if (p.connectionState === 'connected') patch({ phase: 'connected', message: '' })
    if (p.connectionState === 'failed') patch({ phase: 'failed', message: 'The phone could not be reached. Both must be on the same Wi-Fi network (or the same Tailscale network). Try again.' })
  }
  patch({ phase: 'connecting', camera: null, microphone: null })
  const o = await p.createOffer()
  await p.setLocalDescription(o)
  await pump.send({ type: 'offer', sdp: p.localDescription?.sdp ?? o.sdp ?? '' })
}

async function onSignal(m: SignalMessage): Promise<void> {
  if (m.type === 'hello') return offer().catch((e: unknown) => patch({ phase: 'failed', message: e instanceof Error ? e.message : 'The link could not be set up.' }))
  if (m.type === 'answer' && pc && m.sdp) {
    await pc.setRemoteDescription({ type: 'answer', sdp: m.sdp }).catch(() => {})
    await queue?.open()
  }
  if (m.type === 'candidate' && m.candidate) await queue?.push(m.candidate.candidate ? m.candidate : { candidate: '' })
}

function startPump(link: LinkView): void {
  pump?.stop()
  const p = new SignalPump(link.id, {
    message: onSignal,
    link: (l) => {
      if (pump !== p) return
      const s = useComputerLink.getState()
      if (l.status === 'ended') return finish(l, endText(l.endedBy, 'computer'))
      if (l.status === 'active' && s.phase === 'asking') patch({ link: l, phase: 'connecting', code: '', qrSvg: '', message: 'Waiting for the phone…' })
    },
  })
  pump = p
  void p.run()
}

/** asks a paired phone to share these kinds; the code and QR code are then shown on the computer */
export async function askPhone(deviceId: string, kinds: LinkKind[]): Promise<void> {
  if (pump) await endPhoneLink()
  const r = await linkCall<{ link: LinkView; code: string; qrSvg: string }>('POST', '/devices/links', { deviceId, kinds })
  useComputerLink.setState({ ...EMPTY, phase: 'asking', link: r.link, code: r.code, qrSvg: r.qrSvg })
  startPump(r.link)
}

/** a link that still runs (after a reload of the page): pick it up and ask the phone for a fresh connection */
export async function resumePhoneLink(): Promise<void> {
  if (pump) return
  const r = await linkCall<{ links: LinkView[] }>('GET', '/devices/links').catch(() => ({ links: [] as LinkView[] }))
  const l = r.links.find((x) => x.status === 'active')
  if (!l) return
  useComputerLink.setState({ ...EMPTY, phase: 'connecting', link: l, message: 'Waiting for the phone…' })
  startPump(l)
  await pump!.send({ type: 'hello' }).catch(() => {})
}

/** tries the connection again with the same link (after 'failed') */
export async function retryPhoneLink(): Promise<void> {
  await offer().catch(() => {})
}

/** ends the link on both sides */
export async function endPhoneLink(): Promise<void> {
  const l = useComputerLink.getState().link
  if (l && l.status !== 'ended') await linkCall('DELETE', `/devices/links/${l.id}`).catch(() => {})
  finish(null, '')
  useComputerLink.setState({ ...EMPTY })
}

/** plays this sound on the phone's speaker (null: silence). Kept for a later connection too. */
export async function setPhoneSpeaker(track: MediaStreamTrack | null): Promise<void> {
  speakerTrack = track
  await speaker?.replaceTrack(track).catch(() => {})
}

/** a short tone on the phone's speaker, to check it */
export async function testPhoneSpeaker(): Promise<void> {
  const ctx = new AudioContext()
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  const dest = ctx.createMediaStreamDestination()
  osc.frequency.value = 660
  gain.gain.value = 0.2
  osc.connect(gain).connect(dest)
  const before = speakerTrack
  await setPhoneSpeaker(dest.stream.getAudioTracks()[0] ?? null)
  osc.start()
  await new Promise((r) => setTimeout(r, 800))
  osc.stop()
  await setPhoneSpeaker(before)
  void ctx.close()
}

/** asks the phone to use its front or back camera */
export function setPhoneCameraFacing(facing: 'user' | 'environment'): void {
  if (channel?.readyState === 'open') channel.send(JSON.stringify({ t: 'camera-facing', facing }))
}
