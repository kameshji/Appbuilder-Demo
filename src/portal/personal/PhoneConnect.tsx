/**
 * The first screen of a phone (Appbuilder Personal P7): shown instead of the sign-in when the page was opened through
 * the computer's phone door. There is no password here. The phone is paired once with a code shown on the computer,
 * the person confirms it there, and from then on the phone opens its own session with the device token it was given.
 * What a paired phone may do is decided by the computer (server/core/devices): use, never build.
 *
 * In the phone app (phone/android) this screen asks nothing: the app holds the device token in the phone's keystore
 * and is asked to open the session again (window.AppbuilderPhone.reconnect). Only in a plain browser, which has no such
 * app around it, is the token kept in the browser's storage.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Smartphone } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { idCall } from '../identityApi'
import { errMsg } from '../kit'

export const DEVICE_KEY = 'appbuilder.personal.device'
export interface StoredDevice { deviceId: string; token: string; name: string }

/** the pairing of this phone as it is stored, or null (also when what is stored is not one) */
export function readStoredDevice(raw: string | null): StoredDevice | null {
  if (!raw) return null
  try {
    const o = JSON.parse(raw) as Record<string, unknown>
    return typeof o.deviceId === 'string' && /^dev_/.test(o.deviceId) && typeof o.token === 'string' && /^abd_/.test(o.token) ? { deviceId: o.deviceId, token: o.token, name: typeof o.name === 'string' ? o.name : '' } : null
  } catch {
    return null
  }
}
/** the code as the computer checks it: its digits; '' when it is not 8 digits yet */
export const codeDigits = (typed: string): string => {
  const d = typed.replace(/\D/g, '')
  return d.length === 8 ? d : ''
}
/** the phone app around these pages, when there is one (phone/android MainActivity) */
const phoneApp = (): { reconnect(): void } | null => {
  const a = (window as unknown as { AppbuilderPhone?: { reconnect?: unknown } }).AppbuilderPhone
  return a && typeof a.reconnect === 'function' ? (a as { reconnect(): void }) : null
}
const stored = (): StoredDevice | null => { try { return readStoredDevice(localStorage.getItem(DEVICE_KEY)) } catch { return null } }
const forget = (): void => { try { localStorage.removeItem(DEVICE_KEY) } catch { /* nothing stored */ } }

type Step = { at: 'opening' } | { at: 'form' } | { at: 'waiting'; pairingId: string; secret: string; name: string }

export function PhoneConnect() {
  const [step, setStep] = useState<Step>(() => (phoneApp() || stored() ? { at: 'opening' } : { at: 'form' }))
  const [code, setCode] = useState('')
  const [name, setName] = useState('My phone')
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const alive = useRef(true)
  useEffect(() => () => { alive.current = false }, [])

  /** opens this phone's session with its token; the page starts again as a signed-in phone */
  const open = useCallback(async (d: StoredDevice) => {
    try {
      await idCall('POST', '/devices/session', { deviceId: d.deviceId, token: d.token })
      window.location.reload()
    } catch (e) {
      if (!alive.current) return
      const refused = (e as { code?: string }).code === 'unauthenticated'
      // removed on the computer: this pairing is over
      if (refused) forget()
      setProblem(refused ? 'This phone is no longer paired with the computer. Pair it again.' : errMsg(e))
      setStep({ at: 'form' })
    }
  }, [])
  // inside the phone app: the app opens the session (it holds the token) and loads the pages again, or shows its own
  // pairing screen. In a browser, paired before: no question, the session is opened
  useEffect(() => {
    const app = phoneApp()
    if (app) return app.reconnect()
    const d = stored()
    if (d) void open(d)
  }, [open])

  // after the code was accepted: ask until the person has answered on the computer
  useEffect(() => {
    if (step.at !== 'waiting') return
    let stop = false
    const ask = async () => {
      try {
        const r = await idCall<{ status: string; deviceId?: string; token?: string; name?: string }>('POST', '/devices/claim', { pairingId: step.pairingId, secret: step.secret })
        if (stop) return
        if (r.status === 'paired' && r.deviceId && r.token) {
          const d = { deviceId: r.deviceId, token: r.token, name: r.name ?? step.name }
          localStorage.setItem(DEVICE_KEY, JSON.stringify(d))
          await open(d)
          return
        }
        timer = window.setTimeout(() => void ask(), 2000)
      } catch (e) {
        if (stop) return
        setProblem(errMsg(e))
        setStep({ at: 'form' })
      }
    }
    let timer = window.setTimeout(() => void ask(), 800)
    return () => { stop = true; window.clearTimeout(timer) }
  }, [step, open])

  const pair = async (e: FormEvent) => {
    e.preventDefault()
    const digits = codeDigits(code)
    if (!digits || !name.trim()) return
    setBusy(true)
    setProblem('')
    try {
      const r = await idCall<{ pairingId: string; secret: string; name: string }>('POST', '/devices/pair', { code: digits, name })
      setCode('')
      setStep({ at: 'waiting', pairingId: r.pairingId, secret: r.secret, name: r.name })
    } catch (err) {
      setProblem(errMsg(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid h-full place-items-center bg-canvas p-6" data-testid="phone-connect" data-step={step.at}>
      <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6">
        <div className="mb-4 flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-lg bg-primary/10 text-primary"><Smartphone className="size-5" /></span>
          <div><h1 className="text-lg font-semibold">Connect this phone</h1><p className="text-xs text-muted-foreground">Appbuilder Personal on your computer</p></div>
        </div>
        {step.at === 'opening' && <p className="text-sm text-muted-foreground">Connecting...</p>}
        {step.at === 'waiting' && (
          <div data-testid="phone-connect-waiting">
            <p className="text-sm">Now confirm <span className="font-medium">{step.name}</span> on the computer: open Phone there and choose Confirm.</p>
            <p className="mt-2 text-xs text-muted-foreground">Waiting for the computer...</p>
            <Button variant="ghost" size="sm" className="mt-3" onClick={() => setStep({ at: 'form' })}>Cancel</Button>
          </div>
        )}
        {step.at === 'form' && (
          <form onSubmit={(e) => void pair(e)} className="grid gap-3">
            <p className="text-sm text-muted-foreground">On the computer open Phone, choose "Add a phone", and type the 8 digits shown there.</p>
            <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="8 digits" aria-label="Code from the computer" inputMode="numeric" autoComplete="one-time-code" maxLength={12} data-testid="phone-connect-code" />
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="A name for this phone" aria-label="Name of this phone" maxLength={40} data-testid="phone-connect-name" />
            {problem && <p className="text-xs text-destructive" role="alert" data-testid="phone-connect-problem">{problem}</p>}
            <Button type="submit" disabled={busy || !codeDigits(code) || !name.trim()} data-testid="phone-connect-submit">Connect</Button>
            <p className="text-xs text-muted-foreground">On the phone you use your apps, tasks, notes, clipboard and assistant. Building and settings stay on the computer.</p>
          </form>
        )}
      </div>
    </div>
  )
}
