/**
 * Browser values for Device() and Location() (src/fx/functions/device.ts). The evaluator resolves 'Device()',
 * 'Location()' and 'Location():update' here and records the dependencies 'q:device' / 'q:location'; changes bump them
 * through runtime/data.ts so only formulas that read them re-run.
 */
import type { FxRecord } from '@/contracts'
import { currentDevice, subscribeDevice } from './env'
import { useConnectivity } from './connectivity'
import { PHONE_MISSING, useDeviceSources } from '@/devices/sources'
import { phoneShares, useComputerLink } from '@/devices/phone-link'
import { notePermission } from '@/devices/permissions'

let notify: (deps: string[]) => void = () => {}
/** runtime/data.ts installs the dependency bump */
export function setDeviceNotifier(fn: (deps: string[]) => void): void {
  notify = fn
}

let watching = false
function watch() {
  if (watching) return
  watching = true
  subscribeDevice(() => notify(['q:device']))
  useConnectivity.subscribe(() => notify(['q:device']))
}

export function deviceRecord(): FxRecord {
  watch()
  const d = currentDevice()
  return {
    Kind: d.kind === 'phone' ? 'Phone' : d.kind === 'tablet' ? 'Tablet' : 'Desktop',
    Platform: d.android ? 'Android' : d.ios ? 'iOS' : 'Other',
    Touch: d.touch,
    Online: d.online && useConnectivity.getState().status === 'online',
    Standalone: d.standalone,
    ScreenWidth: d.screenWidth,
    ScreenHeight: d.screenHeight,
    Orientation: d.orientation === 'portrait' ? 'Portrait' : 'Landscape',
  }
}

/* ------------------------------------------------------------------ location */

export type LocationStatus = 'Pending' | 'Ready' | 'Denied' | 'Unavailable' | 'NeedsHttps' | 'PhoneNotLinked'
let loc: FxRecord | null = null
let asking = false

/** maker-facing record for a geolocation error code (1 denied, 2 unavailable, 3 timeout) */
export function locationError(code: number, secure: boolean): FxRecord {
  if (!secure) return { Status: 'NeedsHttps', Latitude: null, Longitude: null, Accuracy: null, Altitude: null, Time: null, Message: 'Location needs a secure (HTTPS) connection.' }
  if (code === 1) return { Status: 'Denied', Latitude: null, Longitude: null, Accuracy: null, Altitude: null, Time: null, Message: 'Location access was refused. Allow it for this site in the browser settings.' }
  return { Status: 'Unavailable', Latitude: null, Longitude: null, Accuracy: null, Altitude: null, Time: null, Message: code === 3 ? 'The position could not be found in time.' : 'The position is not available.' }
}

export function requestLocation(): void {
  if (asking || typeof navigator === 'undefined') return
  const secure = typeof window !== 'undefined' && window.isSecureContext
  if (!navigator.geolocation || !secure) {
    loc = locationError(2, secure)
    notify(['q:location'])
    return
  }
  asking = true
  if (!loc) loc = { Status: 'Pending', Latitude: null, Longitude: null, Accuracy: null, Altitude: null, Time: null, Message: 'Finding the position…' }
  navigator.geolocation.getCurrentPosition(
    (p) => {
      asking = false
      notePermission('location', 'granted')
      loc = { Status: 'Ready', Latitude: p.coords.latitude, Longitude: p.coords.longitude, Accuracy: p.coords.accuracy, Altitude: p.coords.altitude, Time: new Date(p.timestamp), Message: '' }
      notify(['q:location'])
    },
    (e) => {
      asking = false
      loc = locationError(e.code, true)
      notePermission('location', e.code === 1 ? 'denied' : 'unavailable')
      notify(['q:location'])
    },
    { enableHighAccuracy: true, timeout: 20_000, maximumAge: 30_000 },
  )
}

/* the computer's linked phone as the source (src/devices/sources.ts): chosen on the Phone page or in a UI component */
let watchingPhone = false
function watchPhone() {
  if (watchingPhone) return
  watchingPhone = true
  useComputerLink.subscribe((a, b) => { if (a.location !== b.location || a.phase !== b.phase) notify(['q:location']) })
  useDeviceSources.subscribe((a, b) => { if (a.choice.location !== b.choice.location) notify(['q:location']) })
}
/** the phone's position as Location() gives it; null: this device is the source */
export function phoneLocationRecord(): FxRecord | null {
  watchPhone()
  if (useDeviceSources.getState().choice.location !== 'phone') return null
  const none = { Latitude: null, Longitude: null, Accuracy: null, Altitude: null, Time: null }
  if (!phoneShares('location')) return { Status: 'PhoneNotLinked', ...none, Message: PHONE_MISSING }
  const l = useComputerLink.getState().location
  if (!l) return { Status: 'Pending', ...none, Message: "Waiting for the phone's position…" }
  return { Status: 'Ready', Latitude: l.latitude, Longitude: l.longitude, Accuracy: l.accuracy, Altitude: l.altitude, Time: new Date(l.time), Message: '' }
}

export function locationRecord(): FxRecord {
  const fromPhone = phoneLocationRecord()
  if (fromPhone) return fromPhone
  if (!loc) requestLocation()
  return loc ?? locationError(2, false)
}
