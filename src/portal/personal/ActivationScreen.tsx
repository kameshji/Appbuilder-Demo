/**
 * Appbuilder Personal, not activated: the only screen there is (Auth.tsx shows it after sign-in). The person enters the
 * licence id and install key that came with the licence; the server checks them with the licence service and lets
 * nobody in until that worked (403 activation_required on every other route).
 */
import { useEffect, useState, type FormEvent } from 'react'
import { KeyRound, Shapes } from 'lucide-react'
import { platform } from '@/platform'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { errMsg } from '../kit'
import { activate, fetchPersonal } from './api'

export function ActivationScreen() {
  const [licenceId, setLicenceId] = useState('')
  const [installKey, setInstallKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [problem, setProblem] = useState('')

  useEffect(() => {
    // why it is not activated, when the server knows (a licence entered before that could not be verified)
    fetchPersonal().then((v) => setProblem(v.problem ?? ''), () => undefined)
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

  return (
    <div className="grid h-full place-items-center overflow-auto bg-canvas p-6 text-foreground" data-testid="activation-screen">
      <form onSubmit={submit} className="w-full max-w-md rounded-2xl border border-border bg-card p-7 shadow-xs">
        <div className="mb-5 flex items-center gap-3">
          <span className="grid size-10 place-items-center rounded-xl bg-primary text-primary-foreground"><Shapes className="size-5" /></span>
          <div>
            <h1 className="text-lg font-semibold tracking-tight">Activate Appbuilder Personal</h1>
            <p className="text-xs text-muted-foreground">Enter the licence you received. This needs an internet connection.</p>
          </div>
        </div>
        {problem && <p className="mb-4 rounded-md border border-border bg-muted px-3 py-2 text-xs text-muted-foreground" data-testid="activation-problem">{problem}</p>}
        <label className="mb-1 block text-sm font-medium" htmlFor="act-licence">Licence id</label>
        <Input id="act-licence" data-testid="activation-licence" value={licenceId} onChange={(e) => setLicenceId(e.target.value)} placeholder="lic_..." autoComplete="off" spellCheck={false} required />
        <label className="mb-1 mt-4 block text-sm font-medium" htmlFor="act-key">Install key</label>
        <Input id="act-key" data-testid="activation-key" type="password" value={installKey} onChange={(e) => setInstallKey(e.target.value)} placeholder="abl_..." autoComplete="off" spellCheck={false} required />
        {error && <p className="mt-3 text-sm text-destructive" role="alert" data-testid="activation-error">{error}</p>}
        <Button type="submit" className="mt-5 w-full" disabled={busy || !licenceId.trim() || !installKey.trim()} data-testid="activation-submit">
          <KeyRound /> {busy ? 'Checking the licence...' : 'Activate'}
        </Button>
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
