/**
 * Appbuilder Personal, not activated: the only screen there is (Auth.tsx shows it after sign-in). The person chooses the
 * licence file from the sign-up page (D90), or types the licence id and install key; the server checks them with the
 * licence service and lets nobody in until that worked (403 activation_required on every other route).
 */
import { useEffect, useState, type FormEvent } from 'react'
import { KeyRound, Loader2, Shapes } from 'lucide-react'
import { platform } from '@/platform'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { errMsg } from '../kit'
import { activate, checkPersonalNow, fetchPersonal } from './api'
import { LicenceFileButton } from './LicenceFileButton'

export function ActivationScreen() {
  const [licenceId, setLicenceId] = useState('')
  const [installKey, setInstallKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [problem, setProblem] = useState('')
  // null: not known yet; true: this copy carries its licence (nothing to type)
  const [stamped, setStamped] = useState<boolean | null>(null)
  // the licence id and key by hand: for a licence that came without a file
  const [byHand, setByHand] = useState(false)
  // true until the server has answered, and while it checks a licence or the copy is already activated (the page reloads):
  // the form is shown only when there really is nothing to wait for
  const [waiting, setWaiting] = useState(true)
  const chosen = () => window.location.reload()

  useEffect(() => {
    // why it is not activated, when the server knows (a licence entered before that could not be verified)
    const look = (first: boolean) => fetchPersonal().then((v) => {
      // activated meanwhile (another window of this copy, a licence file kept in place): open the product without a click
      if (v.activated) { window.location.reload(); return }
      if (first || !v.checking) { setProblem(v.problem ?? ''); setStamped(v.stamped) }
      setWaiting(v.checking)
    }, () => { if (first) { setStamped(false); setWaiting(false) } })
    void look(true)
    const t = window.setInterval(() => { void look(false) }, 1500)
    return () => window.clearInterval(t)
  }, [])

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await activate(licenceId.trim(), installKey.trim())
      // everything loads from the start, now that the server lets this person in
      window.location.reload()
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }

  const checkAgain = async () => {
    setBusy(true)
    setError('')
    try {
      const v = await checkPersonalNow()
      if (v.activated) window.location.reload()
      else {
        setProblem(v.problem ?? 'The licence could not be checked yet.')
        setBusy(false)
      }
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }

  if (waiting && !busy) {
    return (
      <div className="grid h-full place-items-center bg-canvas p-6 text-foreground" data-testid="activation-checking">
        <div className="flex flex-col items-center gap-3 text-center">
          <Loader2 className="size-8 animate-spin text-primary" aria-hidden />
          <p className="text-sm font-medium">Checking your licence...</p>
          <p className="max-w-xs text-xs text-muted-foreground">This takes a few seconds the first time.</p>
        </div>
      </div>
    )
  }
  if (stamped) {
    return (
      <div className="grid h-full place-items-center overflow-auto bg-canvas p-6 text-foreground" data-testid="activation-screen" data-stamped="true">
        <div className="w-full max-w-md rounded-2xl border border-border bg-card p-7 shadow-xs">
          <div className="mb-5 flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-xl bg-primary text-primary-foreground"><Shapes className="size-5" /></span>
            <div>
              <h1 className="text-lg font-semibold tracking-tight">Checking your licence</h1>
              <p className="text-xs text-muted-foreground">This copy carries its licence. It needs an internet connection to check it the first time.</p>
            </div>
          </div>
          <p className="mb-4 rounded-md border border-border bg-muted px-3 py-2 text-xs text-muted-foreground" data-testid="activation-problem">{problem || 'The licence has not been checked yet.'}</p>
          {error && <p className="mb-3 text-sm text-destructive" role="alert" data-testid="activation-error">{error}</p>}
          <Button className="w-full" disabled={busy} onClick={() => void checkAgain()} data-testid="activation-check">
            <KeyRound /> {busy ? 'Checking the licence...' : 'Check again'}
          </Button>
          <LicenceFileButton variant="outline" className="mt-2 w-full" onDone={chosen} onError={setError}>Choose another licence file</LicenceFileButton>
          <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
            Only the licence is checked online, now and at least once a week. Your tables, files, automations and their processing stay on this device.
          </p>
        </div>
      </div>
    )
  }
  if (stamped === null) return <div className="grid h-full place-items-center bg-canvas text-sm text-muted-foreground" data-testid="activation-screen" data-stamped="unknown">Starting...</div>

  return (
    <div className="grid h-full place-items-center overflow-auto bg-canvas p-6 text-foreground" data-testid="activation-screen" data-stamped="false">
      <form onSubmit={submit} className="w-full max-w-md rounded-2xl border border-border bg-card p-7 shadow-xs">
        <div className="mb-5 flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-xl bg-primary text-primary-foreground"><Shapes className="size-5" /></span>
          <div>
            <h1 className="text-lg font-semibold tracking-tight">Activate PA Studio</h1>
            <p className="text-xs text-muted-foreground">Your licence is checked online once now. This needs an internet connection.</p>
          </div>
        </div>
        {problem && <p className="mb-4 rounded-md border border-border bg-muted px-3 py-2 text-xs text-muted-foreground" data-testid="activation-problem">{problem}</p>}
        {!byHand && (
          <>
            <p className="mb-3 text-sm text-muted-foreground">Choose the licence file you downloaded after signing up (personal-licence.json, usually in your Downloads folder).</p>
            {error && <p className="mb-3 text-sm text-destructive" role="alert" data-testid="activation-error">{error}</p>}
            <LicenceFileButton className="w-full" onDone={chosen} onError={setError} />
            <button type="button" className="mt-3 block text-xs text-muted-foreground underline-offset-2 hover:underline" data-testid="activation-by-hand" onClick={() => { setByHand(true); setError('') }}>
              Enter the licence id and install key instead
            </button>
          </>
        )}
        {byHand && (<>
        <label className="mb-1 block text-sm font-medium" htmlFor="act-licence">Licence id</label>
        <Input id="act-licence" data-testid="activation-licence" value={licenceId} onChange={(e) => setLicenceId(e.target.value)} placeholder="lic_..." autoComplete="off" spellCheck={false} required />
        <label className="mb-1 mt-4 block text-sm font-medium" htmlFor="act-key">Install key</label>
        <Input id="act-key" data-testid="activation-key" type="password" value={installKey} onChange={(e) => setInstallKey(e.target.value)} placeholder="abl_..." autoComplete="off" spellCheck={false} required />
        {error && <p className="mt-3 text-sm text-destructive" role="alert" data-testid="activation-error">{error}</p>}
        <Button type="submit" className="mt-5 w-full" disabled={busy || !licenceId.trim() || !installKey.trim()} data-testid="activation-submit">
          <KeyRound /> {busy ? 'Checking the licence...' : 'Activate'}
        </Button>
        </>)}
        <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
          Only the licence is checked online, now and at least once a week. Your tables, files, automations and their processing stay on this device.
        </p>
        <button type="button" className="mt-3 text-xs text-muted-foreground underline-offset-2 hover:underline" data-testid="activation-signout" onClick={() => void platform.auth.logout().then(() => window.location.reload())}>
          Sign out
        </button>
      </form>
    </div>
  )
}
