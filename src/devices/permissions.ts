/**
 * Camera, microphone and location permission (docs/plan/personal-phone-link.md, part 2). The app never asks for
 * them on start: a UI component asks the first time a person uses a feature that needs one (a tap on "Use camera",
 * "Scan", "Get location"...). A refusal, a missing device or a page without HTTPS is said in words, with a way to try
 * again, never as a blank box. On the computer a linked phone can stand in (sources.ts).
 *
 * In the desktop app the permission is answered by desktop/main.mjs: only the app's own pages, and only these three.
 */
import { create } from 'zustand'

export type DeviceKind = 'camera' | 'microphone' | 'location'
/** unknown: not asked yet (or the browser cannot say); prompt: the browser will ask */
export type PermissionState = 'unknown' | 'prompt' | 'granted' | 'denied' | 'unavailable' | 'insecure' | 'busy'
export interface PermissionInfo { state: PermissionState; message: string }

const NAMES: Record<DeviceKind, string> = { camera: 'camera', microphone: 'microphone', location: 'location' }

/** the words for a state: what happened and what the person can do */
export function permissionMessage(kind: DeviceKind, state: PermissionState): string {
  const n = NAMES[kind]
  const N = n[0]!.toUpperCase() + n.slice(1)
  switch (state) {
    case 'denied': return `${N} access was refused. Allow the ${n} for this app in the browser or system settings, then try again.`
    case 'unavailable': return kind === 'location' ? 'The position is not available on this device right now.' : `No ${n} was found on this device.`
    case 'insecure': return `The ${n} needs a secure (HTTPS) connection.`
    case 'busy': return `The ${n} is in use by another app.`
    case 'prompt': return `The app will ask to use the ${n}.`
    default: return ''
  }
}

const info = (kind: DeviceKind, state: PermissionState): PermissionInfo => ({ state, message: permissionMessage(kind, state) })

/** a getUserMedia error, as a state */
export function mediaErrorState(e: unknown): PermissionState {
  const name = (e as { name?: string } | null)?.name ?? ''
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') return 'denied'
  if (name === 'SecurityError') return 'insecure'
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') return 'unavailable'
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') return 'busy'
  return 'unavailable'
}
/** a geolocation error code (1 refused, 2 unavailable, 3 timeout), as a state */
export const geoErrorState = (code: number): PermissionState => (code === 1 ? 'denied' : 'unavailable')

/** what the page can use: a fake one in tests */
export interface DeviceEnv {
  secure: boolean
  mediaDevices?: { getUserMedia(c: MediaStreamConstraints): Promise<MediaStream> } | undefined
  geolocation?: Pick<Geolocation, 'getCurrentPosition'> | undefined
  permissions?: { query(d: { name: string }): Promise<{ state: string }> } | undefined
}
export function browserEnv(): DeviceEnv {
  const nav = typeof navigator === 'undefined' ? undefined : navigator
  return {
    secure: typeof window !== 'undefined' && window.isSecureContext,
    mediaDevices: nav?.mediaDevices?.getUserMedia ? nav.mediaDevices : undefined,
    geolocation: nav?.geolocation,
    permissions: nav?.permissions?.query ? (nav.permissions as DeviceEnv['permissions']) : undefined,
  }
}

/** can this page use the kind at all (before any question)? */
export function supportState(kind: DeviceKind, env: DeviceEnv): PermissionState | null {
  if (!env.secure) return 'insecure'
  if (kind === 'location' ? !env.geolocation : !env.mediaDevices) return 'unavailable'
  return null
}

/** what the browser says about the permission now, without asking the person */
export async function queryPermission(kind: DeviceKind, env: DeviceEnv = browserEnv()): Promise<PermissionState> {
  const no = supportState(kind, env)
  if (no) return no
  try {
    const r = await env.permissions?.query({ name: kind === 'location' ? 'geolocation' : kind })
    if (r?.state === 'granted' || r?.state === 'denied' || r?.state === 'prompt') return r.state
  } catch { /* this browser cannot say for this kind */ }
  return 'unknown'
}

/** asks (the browser shows its question when it must); the result is also kept in usePermissions */
export async function requestPermission(kind: DeviceKind, env: DeviceEnv = browserEnv()): Promise<PermissionInfo> {
  const no = supportState(kind, env)
  let got: PermissionInfo
  if (no) got = info(kind, no)
  else if (kind === 'location') {
    got = await new Promise<PermissionInfo>((resolve) => {
      env.geolocation!.getCurrentPosition(
        () => resolve(info(kind, 'granted')),
        (e) => resolve(info(kind, geoErrorState(e.code))),
        { enableHighAccuracy: false, timeout: 20_000, maximumAge: 60_000 },
      )
    })
  } else {
    try {
      const s = await env.mediaDevices!.getUserMedia(kind === 'camera' ? { video: true, audio: false } : { audio: true, video: false })
      s.getTracks().forEach((t) => t.stop())
      got = info(kind, 'granted')
    } catch (e) {
      got = info(kind, mediaErrorState(e))
    }
  }
  usePermissions.getState().set(kind, got)
  return got
}

interface PermissionsStore {
  camera: PermissionInfo
  microphone: PermissionInfo
  location: PermissionInfo
  set(kind: DeviceKind, i: PermissionInfo): void
}
/** the last answer per kind on this page (kept in memory only: the browser keeps the real answer) */
export const usePermissions = create<PermissionsStore>((set) => ({
  camera: info('camera', 'unknown'),
  microphone: info('microphone', 'unknown'),
  location: info('location', 'unknown'),
  set: (kind, i) => set({ [kind]: i } as Partial<PermissionsStore>),
}))
/** records the outcome of a use that asked by itself (getUserMedia, geolocation) */
export const notePermission = (kind: DeviceKind, state: PermissionState): void => usePermissions.getState().set(kind, info(kind, state))

/** may the person try again from the page? (a refusal needs the settings first; a missing device may come back) */
export const canRetry = (state: PermissionState): boolean => state === 'denied' || state === 'unavailable' || state === 'busy'
