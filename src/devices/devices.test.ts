/**
 * Device permissions, sources and the phone link's protocol without a browser (src/devices). The WebRTC parts run
 * only in a browser; the server half is checked in server/core/devices/link*.test.ts.
 */
import { describe, expect, it } from 'vitest'
import {
  canRetry, geoErrorState, mediaErrorState, permissionMessage, queryPermission, requestPermission, supportState, usePermissions, type DeviceEnv,
} from './permissions'
import { CandidateQueue, LinkApiError, SignalPump, cameraOrder, endText, plan, readPhoneMessage, type LinkView } from './link-protocol'
import { effectiveSource } from './sources'
import { locationOutputs, positionText, recorderMime, recordingName } from '@/controls/inputs/Device'
import { DeviceError } from './sources'
import { facingOf, openSideCamera } from './camera'

const track = { stop() { this.stopped = true }, stopped: false }
const env = (o: Partial<DeviceEnv> = {}): DeviceEnv => ({
  secure: true,
  mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) as unknown as MediaStream },
  geolocation: { getCurrentPosition: (ok: PositionCallback) => ok({ coords: {}, timestamp: 0 } as GeolocationPosition) } as Pick<Geolocation, 'getCurrentPosition'>,
  ...o,
})
const err = (name: string) => Object.assign(new Error(name), { name })

describe('permissions are asked when a feature needs them, and every answer is said in words', () => {
  it('maps browser errors to states', () => {
    expect(mediaErrorState(err('NotAllowedError'))).toBe('denied')
    expect(mediaErrorState(err('SecurityError'))).toBe('insecure')
    expect(mediaErrorState(err('NotFoundError'))).toBe('unavailable')
    expect(mediaErrorState(err('OverconstrainedError'))).toBe('unavailable')
    expect(mediaErrorState(err('NotReadableError'))).toBe('busy')
    expect(mediaErrorState(null)).toBe('unavailable')
    expect(geoErrorState(1)).toBe('denied')
    expect(geoErrorState(2)).toBe('unavailable')
    expect(geoErrorState(3)).toBe('unavailable')
  })
  it('has words for every state that needs them, and says when trying again can help', () => {
    for (const k of ['camera', 'microphone', 'location'] as const) for (const s of ['denied', 'unavailable', 'insecure', 'busy'] as const) expect(permissionMessage(k, s), `${k} ${s}`).not.toBe('')
    expect(permissionMessage('camera', 'denied')).toMatch(/refused.*settings.*try again/i)
    expect(permissionMessage('location', 'unavailable')).toMatch(/position/)
    expect(permissionMessage('camera', 'granted')).toBe('')
    expect([canRetry('denied'), canRetry('unavailable'), canRetry('busy'), canRetry('insecure'), canRetry('granted')]).toEqual([true, true, true, false, false])
  })
  it('a page without HTTPS or without the device is told so before anything is asked', async () => {
    expect(supportState('camera', env({ secure: false }))).toBe('insecure')
    expect(supportState('microphone', env({ mediaDevices: undefined }))).toBe('unavailable')
    expect(supportState('location', env({ geolocation: undefined }))).toBe('unavailable')
    expect(supportState('camera', env())).toBeNull()
    expect((await requestPermission('camera', env({ secure: false }))).state).toBe('insecure')
  })
  it('asks the browser, stops the test stream at once, and keeps the answer', async () => {
    track.stopped = false
    expect((await requestPermission('camera', env())).state).toBe('granted')
    expect(track.stopped).toBe(true)
    expect(usePermissions.getState().camera.state).toBe('granted')
    const refused = await requestPermission('microphone', env({ mediaDevices: { getUserMedia: async () => { throw err('NotAllowedError') } } }))
    expect(refused).toEqual({ state: 'denied', message: permissionMessage('microphone', 'denied') })
    expect(usePermissions.getState().microphone.state).toBe('denied')
    const where = await requestPermission('location', env({ geolocation: { getCurrentPosition: (_ok: PositionCallback, no?: PositionErrorCallback | null) => no?.({ code: 1 } as GeolocationPositionError) } }))
    expect(where.state).toBe('denied')
  })
  it('reads the browser\'s answer without asking, where the browser can say', async () => {
    expect(await queryPermission('camera', env({ permissions: { query: async () => ({ state: 'granted' }) } }))).toBe('granted')
    expect(await queryPermission('location', env({ permissions: { query: async (d) => ({ state: d.name === 'geolocation' ? 'denied' : 'x' }) } }))).toBe('denied')
    expect(await queryPermission('microphone', env({ permissions: { query: async () => { throw new TypeError('no such name') } } }))).toBe('unknown')
    expect(await queryPermission('camera', env())).toBe('unknown')
  })
})

describe('the source a UI component uses', () => {
  it('this device unless the phone is chosen; a chosen phone that does not share is said, never silently replaced', () => {
    expect(effectiveSource('this', true)).toBe('this')
    expect(effectiveSource('phone', true)).toBe('phone')
    expect(effectiveSource('phone', false)).toBe('phone-missing')
  })
  it('a found position or an error become the outputs of the location UI component', () => {
    const at = new Date('2026-12-04T10:00:00Z')
    expect(locationOutputs({ position: { latitude: 51.5, longitude: -0.12, accuracy: 12, altitude: null, time: at, from: 'phone' } })).toMatchObject({ Status: 'Ready', Latitude: 51.5, Longitude: -0.12, FromPhone: true, Message: '' })
    expect(locationOutputs({ error: new DeviceError('location', 'denied', 'refused') })).toMatchObject({ Status: 'Denied', Latitude: null, Message: 'refused' })
    expect(locationOutputs({ error: new DeviceError('location', 'phone-missing', 'not linked') }).Status).toBe('PhoneNotLinked')
    expect(locationOutputs({ error: new DeviceError('location', 'insecure', 'https') }).Status).toBe('NeedsHttps')
    expect(locationOutputs({ error: 'odd' }).Status).toBe('Unavailable')
    expect(positionText(51.500741, -0.124253, 12.4)).toBe('51.50074, -0.12425 (within 12 m)')
  })
  it('the recorder picks a format the browser can make and names the file after it', () => {
    expect(recorderMime('Audio', (t) => t === 'audio/mp4')).toBe('audio/mp4')
    expect(recorderMime('Video', (t) => t.startsWith('video/webm'))).toBe('video/webm;codecs=vp9,opus')
    expect(recorderMime('Audio', () => false)).toBe('')
    const at = new Date('2026-12-04T10:00:00Z')
    expect(recordingName('Audio', 'audio/webm;codecs=opus', at)).toBe('recording-2026-12-04T10-00-00-000Z.webm')
    expect(recordingName('Video', 'video/mp4', at)).toBe('video-2026-12-04T10-00-00-000Z.mp4')
    expect(recordingName('Audio', 'audio/mp4', at)).toMatch(/\.m4a$/)
  })
})

describe('the phone link protocol', () => {
  it('both sides know the media lines from the kinds, in one order', () => {
    expect(plan(['camera', 'microphone', 'speaker', 'location'])).toEqual([
      { kind: 'camera', media: 'video', direction: 'recvonly' },
      { kind: 'microphone', media: 'audio', direction: 'recvonly' },
      { kind: 'speaker', media: 'audio', direction: 'sendonly' },
    ])
    expect(plan(['location'])).toEqual([])
    expect(plan(['speaker', 'camera']).map((l) => l.kind)).toEqual(['camera', 'speaker'])
  })
  it('only well-formed phone messages are read', () => {
    expect(readPhoneMessage(JSON.stringify({ t: 'location', latitude: 1, longitude: 2, accuracy: -1, altitude: 'x', time: 5 }))).toEqual({ t: 'location', latitude: 1, longitude: 2, accuracy: 0, altitude: null, time: 5 })
    expect(readPhoneMessage({ t: 'location', latitude: 91, longitude: 2, accuracy: 1, time: 5 })).toBeNull()
    expect(readPhoneMessage({ t: 'state', camera: 'on', microphone: 'denied', location: 'nonsense', extra: 1 })).toEqual({ t: 'state', camera: 'on', microphone: 'denied' })
    for (const raw of ['{', null, 7, { t: 'script' }]) expect(readPhoneMessage(raw)).toBeNull()
  })
  it('every way a link ends has words for both sides', () => {
    for (const by of ['computer', 'phone', 'expired', 'idle', 'removed', 'replaced', 'tries', null] as const) {
      expect(endText(by, 'computer')).not.toBe('')
      expect(endText(by, 'phone')).not.toBe('')
    }
    expect(endText('phone', 'computer')).toBe('The phone stopped sharing.')
    expect(endText('computer', 'phone')).toBe('The computer ended the link.')
  })
  it('a camera that does not start: the cameras of that side are tried in the phone\'s own order, main first', () => {
    const cam = (deviceId: string, label: string) => ({ kind: 'videoinput' as const, deviceId, label })
    const devices = [cam('d2', 'camera2 2, facing back'), cam('d1', 'camera2 1, facing front'), cam('d0', 'camera2 0, facing back'), { kind: 'audioinput' as const, deviceId: 'm', label: 'mic' }, cam('', 'no id')]
    expect(cameraOrder(devices, 'environment')).toEqual(['d0', 'd2', 'd1'])
    expect(cameraOrder(devices, 'user')).toEqual(['d1', 'd2', 'd0'])
    expect(cameraOrder([cam('a', ''), cam('b', '')], 'environment')).toEqual(['a', 'b'])
  })
  it('candidates wait until the other side\'s description is set', async () => {
    const added: string[] = []
    const q = new CandidateQueue(async (c) => { added.push(c.candidate ?? '') })
    await q.push({ candidate: 'a' })
    await q.push({ candidate: 'b' })
    expect(added).toEqual([])
    await q.open()
    await q.push({ candidate: 'c' })
    expect(added).toEqual(['a', 'b', 'c'])
  })

  const view = (status: LinkView['status']): LinkView => ({ id: 'lnk_1', deviceId: 'dev_a', deviceName: 'Pixel', kinds: ['camera'], status, endedBy: status === 'ended' ? 'phone' : null, createdOn: '', validUntil: null, acceptedOn: null })
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  it('the pump hands each message on once, in order, and stops when the link has ended', async () => {
    const answers = [
      json(200, { link: view('active'), messages: [{ n: 1, type: 'hello' }, { n: 2, type: 'offer', sdp: 'v=0' }] }),
      json(200, { link: view('active'), messages: [{ n: 2, type: 'offer', sdp: 'v=0' }, { n: 3, type: 'candidate', candidate: { candidate: '', sdpMid: null, sdpMLineIndex: null } }] }),
      json(200, { link: view('ended'), messages: [] }),
    ]
    const asked: string[] = []
    const got: number[] = []
    const states: string[] = []
    const pump = new SignalPump('lnk_1', { message: (m) => { got.push(m.n) }, link: (l) => { states.push(l.status) } }, {
      fetcher: async (url) => { asked.push(url); return answers.shift()! },
    })
    await pump.run()
    expect(got).toEqual([1, 2, 3])
    expect(states).toEqual(['active', 'active', 'ended'])
    expect(asked[0]).toMatch(/\/devices\/links\/lnk_1\/signal\?after=0&wait=20000$/)
    expect(asked[1]).toMatch(/after=2&/)
    expect(asked[2]).toMatch(/after=3&/)
    expect(pump.running).toBe(false)
  })
  it('the pump tries again after a network error, and stops for good when the link is gone', async () => {
    let calls = 0
    const slept: number[] = []
    const errors: unknown[] = []
    const pump = new SignalPump('lnk_1', { message: () => {}, link: () => {}, error: (e) => { errors.push(e) } }, {
      fetcher: async () => { calls++; if (calls === 1) throw new TypeError('network'); return json(404, { error: { message: 'This link is not known.' } }) },
      sleep: async (ms) => { slept.push(ms) },
    })
    await pump.run()
    expect(calls).toBe(2)
    expect(slept).toEqual([1000])
    expect(errors[1]).toBeInstanceOf(LinkApiError)
    expect((errors[1] as LinkApiError).status).toBe(404)
  })
})

describe('opening the camera of one side', () => {
  const cam = (deviceId: string, label: string) => ({ kind: 'videoinput', deviceId, label, groupId: '', toJSON: () => ({}) }) as MediaDeviceInfo
  /** a phone like the Samsung one: before the first permission the cameras have no names; camera 2 never starts */
  const phone = () => {
    let allowed = false
    const opened: string[] = []
    const named = [cam('c1', 'camera 1, facing front'), cam('c3', 'camera 3, facing front'), cam('c2', 'camera 2, facing back'), cam('c0', 'camera 0, facing back')]
    const md = {
      enumerateDevices: async () => (allowed ? named : [cam('', '')]),
      getUserMedia: async (c: MediaStreamConstraints) => {
        const v = c.video as MediaTrackConstraints | boolean
        const id = typeof v === 'object' ? ((v.deviceId as ConstrainDOMStringParameters | undefined)?.exact as string | undefined) ?? `facing:${JSON.stringify(v.facingMode)}` : 'any'
        opened.push(id)
        allowed = true
        if (id === 'c2') throw Object.assign(new Error('Could not start video source'), { name: 'NotReadableError' })
        return { getTracks: () => [{ stop() {} }], id } as unknown as MediaStream
      },
    }
    return { md, opened }
  }
  it('reads the side from the constraints', () => {
    expect(facingOf({ facingMode: { ideal: 'environment' } })).toBe('environment')
    expect(facingOf({ facingMode: 'user' })).toBe('user')
    expect(facingOf({ facingMode: { exact: ['environment'] } })).toBe('environment')
    expect(facingOf({ width: 5 })).toBeNull()
  })
  it('asks once with any camera, then opens the main camera of the side by the phone\'s own order', async () => {
    const { md, opened } = phone()
    const was = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: md }, configurable: true })
    try {
      const s = await openSideCamera('environment', { width: { ideal: 1280 } })
      expect((s as unknown as { id: string }).id).toBe('c0')
      expect(opened).toEqual(['any', 'c0'])
      opened.length = 0
      expect(((await openSideCamera('user')) as unknown as { id: string }).id).toBe('c1')
      expect(opened).toEqual(['c1'])
    } finally {
      if (was) Object.defineProperty(globalThis, 'navigator', was)
    }
  })
  it('a computer\'s webcams say no side: the browser chooses, as before', async () => {
    const opened: unknown[] = []
    const was = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
    Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: {
      enumerateDevices: async () => [cam('w', 'Integrated Webcam')],
      getUserMedia: async (c: MediaStreamConstraints) => { opened.push(c.video); return { getTracks: () => [] } as unknown as MediaStream },
    } }, configurable: true })
    try {
      await openSideCamera('environment')
      expect(opened).toEqual([{ facingMode: { ideal: 'environment' } }])
    } finally {
      if (was) Object.defineProperty(globalThis, 'navigator', was)
    }
  })
})
