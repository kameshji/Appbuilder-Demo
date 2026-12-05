/**
 * Where a UI component gets its camera, microphone and location: this device, or (on the computer) a linked phone
 * (phone-link.ts). The person picks the source next to the device's own (SourcePicker); the choice is kept in this
 * browser. Every UI component that needs a device goes through here, so the permission is asked when the feature is
 * first used (permissions.ts) and a linked phone works everywhere the device's own camera does.
 */
import { create } from 'zustand'
import { mediaErrorState, notePermission, permissionMessage, geoErrorState, type DeviceKind, type PermissionState } from './permissions'
import { phoneShares, useComputerLink } from './phone-link'
import { facingOf, openSideCamera, type Facing } from './camera'

export type SourceKind = 'camera' | 'microphone' | 'location'
export type SourceChoice = 'this' | 'phone'
const KEY = 'appbuilder.device-sources'

function readChoices(): Record<SourceKind, SourceChoice> {
  const base: Record<SourceKind, SourceChoice> = { camera: 'this', microphone: 'this', location: 'this' }
  try {
    const o = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? '{}') as Record<string, unknown>
    for (const k of Object.keys(base) as SourceKind[]) if (o[k] === 'phone') base[k] = 'phone'
  } catch { /* nothing kept */ }
  return base
}
interface SourcesStore { choice: Record<SourceKind, SourceChoice>; choose(kind: SourceKind, c: SourceChoice): void }
export const useDeviceSources = create<SourcesStore>((set, get) => ({
  choice: readChoices(),
  choose: (kind, c) => {
    const choice = { ...get().choice, [kind]: c }
    try { globalThis.localStorage?.setItem(KEY, JSON.stringify(choice)) } catch { /* not kept */ }
    set({ choice })
  },
}))

/**
 * Which source a UI component uses now: the phone only when chosen AND it shares this kind; otherwise this device.
 * 'phone-missing': the phone was chosen but is not linked (the component says so, with a way to use this device).
 */
export function effectiveSource(choice: SourceChoice, shares: boolean): 'this' | 'phone' | 'phone-missing' {
  if (choice !== 'phone') return 'this'
  return shares ? 'phone' : 'phone-missing'
}
export const PHONE_MISSING = 'The phone is not linked now. Link it on the Phone page, or use this device.'

export class DeviceError extends Error {
  constructor(public kind: DeviceKind, public state: PermissionState | 'phone-missing', message: string) { super(message) }
}
const failWith = (kind: DeviceKind, state: PermissionState): DeviceError => {
  notePermission(kind, state)
  return new DeviceError(kind, state, permissionMessage(kind, state))
}

function current(kind: SourceKind): 'this' | 'phone' | 'phone-missing' {
  return effectiveSource(useDeviceSources.getState().choice[kind], phoneShares(kind))
}

/**
 * A camera stream from the chosen source. The caller stops its tracks when done: for the phone they are copies, so
 * stopping them leaves the link running.
 */
export async function openCamera(video: MediaTrackConstraints = { facingMode: { ideal: 'environment' } }, o: { source?: SourceChoice } = {}): Promise<{ stream: MediaStream; from: 'this' | 'phone' }> {
  const src = o.source ? effectiveSource(o.source, phoneShares('camera')) : current('camera')
  if (src === 'phone') return { stream: new MediaStream([useComputerLink.getState().camera!.clone()]), from: 'phone' }
  if (src === 'phone-missing') throw new DeviceError('camera', 'phone-missing', PHONE_MISSING)
  return { stream: await localMedia('camera', { video, audio: false }, facingOf(video)), from: 'this' }
}

/** a microphone stream from the chosen source (copies of the phone's track, as for the camera) */
export async function openMicrophone(o: { source?: SourceChoice } = {}): Promise<{ stream: MediaStream; from: 'this' | 'phone' }> {
  const src = o.source ? effectiveSource(o.source, phoneShares('microphone')) : current('microphone')
  if (src === 'phone') return { stream: new MediaStream([useComputerLink.getState().microphone!.clone()]), from: 'phone' }
  if (src === 'phone-missing') throw new DeviceError('microphone', 'phone-missing', PHONE_MISSING)
  return { stream: await localMedia('microphone', { audio: { echoCancellation: true }, video: false }), from: 'this' }
}

const withoutFacing = (v: MediaStreamConstraints['video']): MediaTrackConstraints => {
  const { facingMode: _side, ...rest } = typeof v === 'object' ? v : {}
  return rest
}
async function localMedia(kind: 'camera' | 'microphone', c: MediaStreamConstraints, facing: Facing | null = null): Promise<MediaStream> {
  if (typeof window === 'undefined' || !window.isSecureContext) throw failWith(kind, 'insecure')
  if (!navigator.mediaDevices?.getUserMedia) throw failWith(kind, 'unavailable')
  try {
    // a side asked for (front or back): chosen by the phone's own camera order (camera.ts)
    const s = facing ? await openSideCamera(facing, withoutFacing(c.video)) : await navigator.mediaDevices.getUserMedia(c)
    notePermission(kind, 'granted')
    return s
  } catch (e) {
    throw failWith(kind, mediaErrorState(e))
  }
}

export interface Position { latitude: number; longitude: number; accuracy: number; altitude: number | null; time: Date; from: 'this' | 'phone' }
/** the position from the chosen source; asks for the permission the first time */
export async function currentPosition(o: { source?: SourceChoice; highAccuracy?: boolean } = {}): Promise<Position> {
  const src = o.source ? effectiveSource(o.source, phoneShares('location')) : current('location')
  if (src === 'phone-missing') throw new DeviceError('location', 'phone-missing', PHONE_MISSING)
  if (src === 'phone') {
    const l = useComputerLink.getState().location ?? await waitForPhoneLocation(15_000)
    if (!l) throw new DeviceError('location', 'unavailable', 'The phone has not sent its position yet. Check that location is on for the phone.')
    return { ...l, time: new Date(l.time), from: 'phone' }
  }
  if (typeof window === 'undefined' || !window.isSecureContext) throw failWith('location', 'insecure')
  if (!navigator.geolocation) throw failWith('location', 'unavailable')
  return new Promise<Position>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (p) => {
        notePermission('location', 'granted')
        resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy, altitude: p.coords.altitude, time: new Date(p.timestamp), from: 'this' })
      },
      (e) => reject(failWith('location', geoErrorState(e.code))),
      { enableHighAccuracy: o.highAccuracy ?? true, timeout: 20_000, maximumAge: 30_000 },
    )
  })
}

function waitForPhoneLocation(ms: number): Promise<ReturnType<typeof useComputerLink.getState>['location']> {
  return new Promise((resolve) => {
    const t = setTimeout(() => { stop(); resolve(null) }, ms)
    const stop = useComputerLink.subscribe((s) => {
      if (s.location) { clearTimeout(t); stop(); resolve(s.location) }
    })
  })
}

/** the error of a device use, as words for the page */
export const deviceErrorText = (e: unknown, kind: DeviceKind): string => (e instanceof DeviceError ? e.message : permissionMessage(kind, mediaErrorState(e)) || 'The device could not be used.')
