/**
 * The phone's side of a phone link (link-protocol.ts; server/core/devices/link.ts): the person types the code the
 * computer shows (or scans its QR code), sees what the computer asks for and allows it; the phone then shares its
 * camera, microphone and location and plays the computer's sound, until either side stops. While it shares, the
 * phone shows it on every page (PhoneShareBar) with a Stop button. Camera and microphone are asked for only here,
 * after the person allowed the link.
 */
import { create } from 'zustand'
import {
  CandidateQueue, DATA_CHANNEL, RTC_CONFIG, SignalPump, endText, linkCall, plan,
  type ComputerMessage, type LinkKind, type LinkView, type PhoneMessage, type ShareState, type SignalMessage,
} from './link-protocol'
import { mediaErrorState, geoErrorState } from './permissions'

export type SharePhase = 'idle' | 'asked' | 'connecting' | 'sharing' | 'ended' | 'failed'
export interface PhoneShareState {
  phase: SharePhase
  /** the computer asks (who, for what); the code is typed by the person */
  request: LinkView | null
  link: LinkView | null
  message: string
  shares: Partial<Record<LinkKind, ShareState>>
  facing: 'user' | 'environment'
}
const EMPTY: PhoneShareState = { phase: 'idle', request: null, link: null, message: '', shares: {}, facing: 'environment' }
export const usePhoneShare = create<PhoneShareState>(() => ({ ...EMPTY }))
const patch = (p: Partial<PhoneShareState>) => usePhoneShare.setState(p)
const setShare = (k: LinkKind, s: ShareState) => patch({ shares: { ...usePhoneShare.getState().shares, [k]: s } })

let pump: SignalPump | null = null
let pc: RTCPeerConnection | null = null
let channel: RTCDataChannel | null = null
let queue: CandidateQueue | null = null
let camera: MediaStream | null = null
let mic: MediaStream | null = null
let watch: number | null = null
let lastLocation: PhoneMessage | null = null
let player: HTMLAudioElement | null = null

const send = (m: PhoneMessage): void => {
  if (channel?.readyState === 'open') channel.send(JSON.stringify(m))
}
const sendState = (): void => send({ t: 'state', ...usePhoneShare.getState().shares })

async function openCamera(facing: 'user' | 'environment'): Promise<void> {
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false })
    camera?.getTracks().forEach((t) => t.stop())
    camera = s
    setShare('camera', 'on')
  } catch (e) {
    setShare('camera', mediaErrorState(e) as ShareState)
  }
}

/** asks this phone's own permissions for what the computer wants (only after the person allowed the link) */
async function openDevices(kinds: LinkKind[]): Promise<void> {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    for (const k of kinds) if (k !== 'speaker' && k !== 'location') setShare(k, window.isSecureContext ? 'unavailable' : 'insecure')
  } else {
    if (kinds.includes('camera') && !camera) await openCamera(usePhoneShare.getState().facing)
    if (kinds.includes('microphone') && !mic) {
      try {
        mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: false })
        setShare('microphone', 'on')
      } catch (e) {
        setShare('microphone', mediaErrorState(e) as ShareState)
      }
    }
  }
  if (kinds.includes('speaker')) setShare('speaker', 'on')
  if (kinds.includes('location') && watch === null) {
    if (!navigator.geolocation || !window.isSecureContext) setShare('location', window.isSecureContext ? 'unavailable' : 'insecure')
    else {
      watch = navigator.geolocation.watchPosition(
        (p) => {
          lastLocation = { t: 'location', latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy, altitude: p.coords.altitude, time: p.timestamp }
          if (usePhoneShare.getState().shares.location !== 'on') { setShare('location', 'on'); sendState() }
          send(lastLocation)
        },
        (e) => { setShare('location', geoErrorState(e.code) as ShareState); sendState() },
        { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 },
      )
    }
  }
}

function stopDevices(): void {
  camera?.getTracks().forEach((t) => t.stop())
  mic?.getTracks().forEach((t) => t.stop())
  camera = null
  mic = null
  if (watch !== null) navigator.geolocation?.clearWatch(watch)
  watch = null
  lastLocation = null
  if (player) { player.pause(); player.srcObject = null }
}

function closePeer(): void {
  channel?.close()
  pc?.close()
  pc = null
  channel = null
  queue = null
}

function finish(message: string): void {
  pump?.stop()
  pump = null
  closePeer()
  stopDevices()
  usePhoneShare.setState({ ...EMPTY, phase: 'ended', message })
}

async function answer(offerSdp: string): Promise<void> {
  const link = usePhoneShare.getState().link
  if (!link || !pump) return
  closePeer()
  const p = new RTCPeerConnection(RTC_CONFIG)
  pc = p
  queue = new CandidateQueue((c) => p.addIceCandidate(c))
  const ch = p.createDataChannel(DATA_CHANNEL.label, { negotiated: true, id: DATA_CHANNEL.id })
  channel = ch
  ch.onopen = () => { sendState(); if (lastLocation) send(lastLocation) }
  ch.onmessage = (e) => {
    let m: ComputerMessage | null = null
    try { m = JSON.parse(String(e.data)) as ComputerMessage } catch { /* ignored */ }
    if (m?.t === 'camera-facing' && (m.facing === 'user' || m.facing === 'environment')) void switchCamera(m.facing)
  }
  p.ontrack = (e) => {
    // the computer's sound, on this phone's speaker
    if (e.track.kind !== 'audio') return
    player ??= new Audio()
    player.srcObject = new MediaStream([e.track])
    void player.play().catch(() => {})
  }
  p.onicecandidate = (e) => {
    if (pc !== p || !pump) return
    void pump.send({ type: 'candidate', candidate: e.candidate ? { candidate: e.candidate.candidate, sdpMid: e.candidate.sdpMid, sdpMLineIndex: e.candidate.sdpMLineIndex } : { candidate: '', sdpMid: null, sdpMLineIndex: null } }).catch(() => {})
  }
  p.onconnectionstatechange = () => {
    if (pc !== p) return
    if (p.connectionState === 'connected') patch({ phase: 'sharing', message: '' })
    if (p.connectionState === 'failed') patch({ phase: 'failed', message: 'The computer could not be reached. Both must be on the same Wi-Fi network.' })
  }
  await p.setRemoteDescription({ type: 'offer', sdp: offerSdp })
  const lines = plan(link.kinds)
  const ts = p.getTransceivers()
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!
    const t = ts[i]
    if (!t) continue
    if (l.kind === 'speaker') { t.direction = 'recvonly'; continue }
    const track = l.kind === 'camera' ? camera?.getVideoTracks()[0] : mic?.getAudioTracks()[0]
    await t.sender.replaceTrack(track ?? null)
    t.direction = 'sendonly'
  }
  const a = await p.createAnswer()
  await p.setLocalDescription(a)
  await pump.send({ type: 'answer', sdp: p.localDescription?.sdp ?? a.sdp ?? '' })
  await queue.open()
}

async function onSignal(m: SignalMessage): Promise<void> {
  if (m.type === 'hello') { await pump?.send({ type: 'hello' }).catch(() => {}); return }
  if (m.type === 'offer' && m.sdp) {
    patch({ phase: 'connecting' })
    await answer(m.sdp).catch(() => patch({ phase: 'failed', message: 'The link could not be set up.' }))
  }
  if (m.type === 'candidate' && m.candidate) await queue?.push(m.candidate.candidate ? m.candidate : { candidate: '' })
}

async function start(link: LinkView): Promise<void> {
  pump?.stop()
  usePhoneShare.setState({ ...usePhoneShare.getState(), phase: 'connecting', request: null, link, message: '' })
  await openDevices(link.kinds)
  const p = new SignalPump(link.id, {
    message: onSignal,
    link: (l) => {
      if (pump !== p) return
      if (l.status === 'ended') finish(endText(l.endedBy, 'phone'))
    },
  })
  pump = p
  void p.run()
  await p.send({ type: 'hello' }).catch(() => {})
}

/** is the computer asking, or is a link already running (after a reload: it starts again)? */
export async function checkComputer(): Promise<void> {
  const r = await linkCall<{ waiting: LinkView | null; active: LinkView | null }>('GET', '/devices/link')
  if (r.active && !pump) return start(r.active)
  if (!pump) patch({ phase: r.waiting ? 'asked' : 'idle', request: r.waiting })
}

/** the person allows the link with the code the computer shows */
export async function allowLink(code: string): Promise<void> {
  // the sound of the computer may play later without another tap: this tap is the person's gesture
  player ??= typeof Audio === 'undefined' ? null : new Audio()
  const r = await linkCall<{ link: LinkView }>('POST', '/devices/link/accept', { code })
  await start(r.link)
}

/** the person stops sharing: the link ends on both sides at once */
export async function stopSharing(): Promise<void> {
  const l = usePhoneShare.getState().link
  if (l) await linkCall('DELETE', `/devices/links/${l.id}`).catch(() => {})
  finish('You stopped sharing.')
}

/** front or back camera (from the phone's bar, or asked by the computer) */
export async function switchCamera(facing: 'user' | 'environment'): Promise<void> {
  patch({ facing })
  if (!camera) return
  await openCamera(facing)
  const track = camera?.getVideoTracks()[0]
  const t = pc?.getTransceivers().find((x) => x.sender.track?.kind === 'video' || x.receiver.track?.kind === 'video')
  if (track && t) await t.sender.replaceTrack(track).catch(() => {})
  sendState()
}

/** the kinds this phone shares right now (the "in use" bar) */
export function inUse(s: PhoneShareState): LinkKind[] {
  if (s.phase !== 'sharing' && s.phase !== 'connecting') return []
  return (s.link?.kinds ?? []).filter((k) => s.shares[k] === 'on')
}
