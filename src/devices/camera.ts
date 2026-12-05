/**
 * Opening the camera of one side (front or back) the same way everywhere: the phone link (phone-share.ts) and the
 * device's own camera for UI components (sources.ts).
 *
 * A phone's browser may pick a secondary camera that never starts: on a Samsung phone the WebView's "back camera" was
 * a second back camera that times out, after which Android drops every camera for seconds. So once the cameras have
 * names (after the first permission), they are opened by the phone's own order, main camera of the side first
 * (cameraOrder). Without names that say a side (a computer's webcams), the browser chooses as before.
 */
import { cameraOrder } from './link-protocol'
import { mediaErrorState } from './permissions'

export type Facing = 'user' | 'environment'

/** getUserMedia that gives up: a camera that never answers must not hold the page */
export function mediaWithin(c: MediaStreamConstraints, ms = 10_000): Promise<MediaStream> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error('The camera did not answer.'), { name: 'AbortError' })), ms)
    navigator.mediaDevices.getUserMedia(c).then(
      (s) => { clearTimeout(t); resolve(s) },
      (e) => { clearTimeout(t); reject(e) },
    )
  })
}

const cameras = async (): Promise<MediaDeviceInfo[]> =>
  (await navigator.mediaDevices.enumerateDevices().catch(() => [] as MediaDeviceInfo[])).filter((d) => d.kind === 'videoinput')
const saysSide = (ds: MediaDeviceInfo[]) => ds.some((d) => /front|back|rear/i.test(d.label))

/** a camera of the side asked for, with the other constraints (size) kept */
export async function openSideCamera(facing: Facing, extra: MediaTrackConstraints = {}): Promise<MediaStream> {
  let list = await cameras()
  if (list.length > 0 && !list.some((d) => d.label)) {
    // not allowed yet, so the cameras have no names: the person is asked once, with whatever camera the browser
    // takes, and the cameras are then chosen by name
    const first = await mediaWithin({ video: true, audio: false })
    first.getTracks().forEach((t) => t.stop())
    list = await cameras()
  }
  if (!saysSide(list)) return mediaWithin({ video: { ...extra, facingMode: { ideal: facing } }, audio: false })
  let error: unknown = null
  for (const id of cameraOrder(list, facing)) {
    try {
      return await mediaWithin({ video: { ...extra, deviceId: { exact: id } }, audio: false })
    } catch (e) {
      error = e
      console.warn(`A camera did not open (${(e as Error)?.name ?? 'error'}: ${(e as Error)?.message ?? ''})`)
      if (mediaErrorState(e) === 'denied' || mediaErrorState(e) === 'insecure') break
    }
  }
  throw error
}

/** the side asked for in constraints, if any: { facingMode: 'user' | { ideal | exact: ... } } */
export function facingOf(video: MediaTrackConstraints): Facing | null {
  const f = video.facingMode
  const v = typeof f === 'string' ? f : Array.isArray(f) ? f[0] : (f as ConstrainDOMStringParameters | undefined)?.exact ?? (f as ConstrainDOMStringParameters | undefined)?.ideal
  const s = Array.isArray(v) ? v[0] : v
  return s === 'user' || s === 'environment' ? s : null
}
