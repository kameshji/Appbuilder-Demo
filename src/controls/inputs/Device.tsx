/**
 * UI components that use a device (docs/plan/personal-phone-link.md, part 2; src/devices):
 *  - LocationPicker: a button that finds the position (this device, or the computer's linked phone); outputs
 *    Latitude, Longitude, Accuracy, Time, Status and Message, and OnLocate / OnError. AutoLocate asks when the
 *    screen shows it; otherwise only on a tap, never on start.
 *  - Recorder: records sound (Mode "Audio") or a clip with sound (Mode "Video") from the microphone and camera of this
 *    device or of the linked phone; outputs Recording (an address an Audio or Video UI component plays), File and
 *    FileToken (a Form uploads it), Duration and IsRecording.
 * Both ask for the permission the first time they are used; a refusal, a missing device or a phone that is not linked
 * is said in words with "Try again" (Status / Message say the same to the app's formulas).
 */
import { useEffect, useRef, useState } from 'react'
import { Circle, Loader2, MapPin, Mic, RotateCw, Square, Video as VideoIcon } from 'lucide-react'
import type { ControlRenderProps, ControlType, FxRecord } from '@/contracts'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { displayModeProp, toBool, toDisplayMode, toNum, toText } from '../util'
import { currentPosition, DeviceError, openCamera, openMicrophone, type Position } from '@/devices/sources'
import { SourcePicker } from '@/devices/DeviceUi'
import { registerFiles } from '@/runtime/attachments'

/* ------------------------------------------------------------------ LocationPicker */

export type LocationStatus = 'Idle' | 'Pending' | 'Ready' | 'Denied' | 'Unavailable' | 'NeedsHttps' | 'PhoneNotLinked'
/** the outputs for a found position or an error (the same words the page shows) */
export function locationOutputs(r: { position: Position } | { error: unknown }): FxRecord {
  if ('position' in r) {
    const p = r.position
    return { Status: 'Ready', Latitude: p.latitude, Longitude: p.longitude, Accuracy: p.accuracy, Altitude: p.altitude, Time: p.time, FromPhone: p.from === 'phone', Message: '' }
  }
  const e = r.error
  const state = e instanceof DeviceError ? e.state : 'unavailable'
  const Status: LocationStatus = state === 'denied' ? 'Denied' : state === 'insecure' ? 'NeedsHttps' : state === 'phone-missing' ? 'PhoneNotLinked' : 'Unavailable'
  return { Status, Latitude: null, Longitude: null, Accuracy: null, Altitude: null, Time: null, FromPhone: false, Message: e instanceof Error ? e.message : 'The position is not available.' }
}
/** "51.50074, -0.12425 (within 12 m)" */
export const positionText = (lat: number, lng: number, acc: number | null): string => `${lat.toFixed(5)}, ${lng.toFixed(5)}${acc != null ? ` (within ${Math.round(acc)} m)` : ''}`

function LocationPickerRender({ props, mode, outputs, setOutput, fire }: ControlRenderProps) {
  const design = mode === 'design'
  const dm = toDisplayMode(props.DisplayMode)
  const [busy, setBusy] = useState(false)
  const status = toText(outputs.Status) || 'Idle'
  const locate = async () => {
    if (design || busy) return
    setBusy(true)
    setOutput('Status', 'Pending')
    try {
      const position = await currentPosition({ highAccuracy: toBool(props.HighAccuracy, true) })
      for (const [k, v] of Object.entries(locationOutputs({ position }))) setOutput(k, v)
      fire('OnLocate')
    } catch (error) {
      for (const [k, v] of Object.entries(locationOutputs({ error }))) setOutput(k, v)
      fire('OnError')
    } finally {
      setBusy(false)
    }
  }
  const auto = toBool(props.AutoLocate, false)
  const asked = useRef(false)
  useEffect(() => {
    if (!auto || design || asked.current) return
    asked.current = true
    void locate()
  })
  const failed = ['Denied', 'Unavailable', 'NeedsHttps', 'PhoneNotLinked'].includes(status)
  const lat = typeof outputs.Latitude === 'number' ? outputs.Latitude : null
  const lng = typeof outputs.Longitude === 'number' ? outputs.Longitude : null
  return (
    <div className="flex size-full items-center gap-2" style={{ pointerEvents: design ? 'none' : undefined, fontSize: toNum(props.Size, 14) }} data-testid="location-picker">
      <Button type="button" variant={failed ? 'outline' : 'default'} className="h-full shrink-0" disabled={dm !== 'Edit' || busy} tabIndex={design ? -1 : undefined} onClick={() => void locate()} data-testid="location-picker-button">
        {busy ? <Loader2 className="animate-spin" /> : failed ? <RotateCw /> : <MapPin />} {failed ? 'Try again' : toText(props.Text)}
      </Button>
      <span className={cn('min-w-0 flex-1 text-xs', failed ? 'text-destructive' : 'text-muted-foreground')} role={failed ? 'alert' : undefined} data-testid="location-picker-text">
        {status === 'Ready' && lat != null && lng != null ? positionText(lat, lng, typeof outputs.Accuracy === 'number' ? outputs.Accuracy : null) : failed ? toText(outputs.Message) : busy ? 'Finding the position…' : ''}
      </span>
      {!design && <SourcePicker kind="location" />}
    </div>
  )
}

export const LocationPicker: ControlType = {
  type: 'LocationPicker',
  label: 'Location',
  icon: MapPin,
  category: 'Input',
  props: [
    { name: 'Text', kind: 'text', group: 'Content', default: '="Get location"' },
    { name: 'AutoLocate', label: 'Find when shown', kind: 'boolean', group: 'Behaviour', default: '=false' },
    { name: 'HighAccuracy', kind: 'boolean', group: 'Behaviour', default: '=true', simple: false },
    { name: 'OnLocate', kind: 'action', group: 'Behaviour', default: '=false' },
    { name: 'OnError', kind: 'action', group: 'Behaviour', default: '=false' },
    { name: 'Size', kind: 'number', group: 'Style', default: '=14' },
    displayModeProp,
  ],
  outputs: [
    { name: 'Status', initial: 'Idle' }, { name: 'Latitude', initial: null }, { name: 'Longitude', initial: null }, { name: 'Accuracy', initial: null },
    { name: 'Altitude', initial: null }, { name: 'Time', initial: null }, { name: 'FromPhone', initial: false }, { name: 'Message', initial: '' },
  ],
  defaultSize: { width: 360, height: 44 },
  primaryProp: 'OnLocate',
  render: LocationPickerRender,
}

/* ------------------------------------------------------------------ Recorder */

/** the recording format this browser can make, for this mode ('' when it can make none) */
export function recorderMime(mode: 'Audio' | 'Video', supported: (t: string) => boolean): string {
  const list = mode === 'Video' ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'] : ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg']
  return list.find(supported) ?? ''
}
export const recordingName = (mode: 'Audio' | 'Video', mime: string, at: Date): string =>
  `${mode === 'Video' ? 'video' : 'recording'}-${at.toISOString().replace(/[:.]/g, '-')}.${mime.includes('mp4') ? (mode === 'Video' ? 'mp4' : 'm4a') : mime.includes('ogg') ? 'ogg' : 'webm'}`
const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

function RecorderRender({ props, mode, outputs, setOutput, fire }: ControlRenderProps) {
  const design = mode === 'design'
  const dm = toDisplayMode(props.DisplayMode)
  const kind: 'Audio' | 'Video' = toText(props.Mode).toLowerCase() === 'video' ? 'Video' : 'Audio'
  const max = Math.max(1, toNum(props.MaxSeconds, 60))
  const [state, setState] = useState<'idle' | 'starting' | 'recording'>('idle')
  const [error, setError] = useState('')
  const [secs, setSecs] = useState(0)
  const rec = useRef<MediaRecorder | null>(null)
  const streams = useRef<MediaStream[]>([])
  const preview = useRef<HTMLVideoElement>(null)
  const url = useRef('')
  const stopAll = () => {
    streams.current.forEach((s) => s.getTracks().forEach((t) => t.stop()))
    streams.current = []
  }
  useEffect(() => () => { rec.current?.state === 'recording' && rec.current.stop(); stopAll(); if (url.current) URL.revokeObjectURL(url.current) }, [])
  useEffect(() => {
    if (state !== 'recording') return
    const started = Date.now()
    const t = window.setInterval(() => {
      const s = (Date.now() - started) / 1000
      setSecs(s)
      if (s >= max) rec.current?.stop()
    }, 250)
    return () => window.clearInterval(t)
  }, [state, max])

  const start = async () => {
    if (design || state !== 'idle') return
    setError('')
    setState('starting')
    try {
      const mic = await openMicrophone()
      streams.current.push(mic.stream)
      const tracks = [...mic.stream.getAudioTracks()]
      if (kind === 'Video') {
        const cam = await openCamera({ facingMode: { ideal: 'user' } })
        streams.current.push(cam.stream)
        tracks.unshift(...cam.stream.getVideoTracks())
        if (preview.current) { preview.current.srcObject = cam.stream; void preview.current.play().catch(() => {}) }
      }
      const mime = typeof MediaRecorder === 'undefined' ? '' : recorderMime(kind, (t) => MediaRecorder.isTypeSupported(t))
      if (!mime) throw new Error('This browser cannot record.')
      const r = new MediaRecorder(new MediaStream(tracks), { mimeType: mime })
      const chunks: Blob[] = []
      const began = Date.now()
      r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
      r.onstop = () => {
        stopAll()
        if (preview.current) preview.current.srcObject = null
        setState('idle')
        const blob = new Blob(chunks, { type: mime.split(';')[0] })
        const file = new File([blob], recordingName(kind, mime, new Date(began)), { type: blob.type })
        if (url.current) URL.revokeObjectURL(url.current)
        url.current = URL.createObjectURL(blob)
        setOutput('Recording', url.current)
        setOutput('File', { Name: file.name, Size: file.size, Type: file.type })
        setOutput('FileToken', registerFiles([file], toText(outputs.FileToken)))
        setOutput('Duration', Math.round((Date.now() - began) / 100) / 10)
        setOutput('IsRecording', false)
        fire('OnRecord')
      }
      rec.current = r
      r.start(1000)
      setSecs(0)
      setState('recording')
      setOutput('IsRecording', true)
    } catch (e) {
      stopAll()
      setState('idle')
      setError(e instanceof Error ? e.message : 'The recording could not start.')
    }
  }
  const stop = () => rec.current?.state === 'recording' && rec.current.stop()

  return (
    <div className="flex size-full flex-col gap-2" style={{ pointerEvents: design ? 'none' : undefined, fontSize: toNum(props.Size, 14) }} data-testid="recorder">
      {kind === 'Video' && <video ref={preview} muted playsInline className={cn('min-h-0 w-full flex-1 rounded-lg bg-black object-cover', state !== 'recording' && 'hidden')} />}
      <div className="flex items-center gap-2">
        {state === 'recording' ? (
          <Button type="button" variant="destructive" onClick={stop} data-testid="recorder-stop"><Square className="fill-current" /> Stop</Button>
        ) : (
          <Button type="button" disabled={dm !== 'Edit' || state === 'starting'} tabIndex={design ? -1 : undefined} onClick={() => void start()} data-testid="recorder-start">
            {state === 'starting' ? <Loader2 className="animate-spin" /> : error ? <RotateCw /> : kind === 'Video' ? <VideoIcon /> : <Mic />} {error ? 'Try again' : toText(props.Text)}
          </Button>
        )}
        {state === 'recording' && <span className="flex items-center gap-1.5 text-xs tabular-nums text-muted-foreground"><Circle className="size-2.5 animate-pulse fill-destructive text-destructive" /> {clock(secs)} / {clock(max)}</span>}
        {state === 'idle' && !error && outputs.Recording ? <span className="text-xs text-muted-foreground">Recorded {clock(Number(outputs.Duration) || 0)}</span> : null}
        {!design && state === 'idle' && <SourcePicker kind="microphone" className="ml-auto" />}
      </div>
      {error && <p className="text-xs text-destructive" role="alert" data-testid="recorder-error">{error}</p>}
    </div>
  )
}

export const Recorder: ControlType = {
  type: 'Recorder',
  label: 'Recorder',
  icon: Mic,
  category: 'Input',
  props: [
    { name: 'Text', kind: 'text', group: 'Content', default: '="Record"' },
    { name: 'Mode', kind: 'enum', group: 'Behaviour', default: '="Audio"', options: ['"Audio"', '"Video"'] },
    { name: 'MaxSeconds', label: 'Longest (seconds)', kind: 'number', group: 'Behaviour', default: '=60' },
    { name: 'OnRecord', kind: 'action', group: 'Behaviour', default: '=false' },
    { name: 'Size', kind: 'number', group: 'Style', default: '=14' },
    displayModeProp,
  ],
  outputs: [
    { name: 'Recording', initial: '' }, { name: 'File', initial: null }, { name: 'FileToken', initial: '' }, { name: 'Duration', initial: 0 }, { name: 'IsRecording', initial: false },
  ],
  defaultSize: { width: 320, height: 44 },
  primaryProp: 'OnRecord',
  render: RecorderRender,
}
