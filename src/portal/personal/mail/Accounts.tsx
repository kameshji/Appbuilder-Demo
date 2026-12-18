/**
 * Mail > Accounts: the mailboxes, adding one (the provider is picked from the address; each provider says where its
 * app password is made), and "Sign in with Microsoft" for Outlook.com, Hotmail and Microsoft 365 (server/core/mail/
 * oauth.ts: a code the person types at Microsoft's own page, never a password here). Passwords are typed here, sent
 * once to the server on this device, sealed there and never shown again.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, ExternalLink, KeyRound, Loader2, LogIn, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { idCall } from '../../identityApi'
import { ConfirmDialog, Field, errMsg, useToast } from '../../kit'
import { cn } from '@/lib/utils'
import { getMsSetup, msPoll, msStart, putMsClientId, type CheckResult, type MailAccount, type MsSetup, type MsStart, type Preset, type Security, type Server } from './api'
import { presetKeyFor } from './detect'
import { ColorPicker, accountPaint, firstFreeColor } from './look'

interface Draft {
  id?: string; preset: string; label: string; email: string; fromName: string; username: string; password: string
  imap: Server; smtp: Server; sentCopy: 'append' | 'provider'; syncEnabled: boolean; color: string; auth: string
}
const draftFrom = (a: MailAccount): Draft => ({ id: a.id, preset: a.preset, label: a.label, email: a.email, fromName: a.fromName, username: a.username, password: '', imap: a.imap, smtp: a.smtp, sentCopy: a.sentCopy, syncEnabled: a.syncEnabled, color: a.color, auth: a.auth })
const emptyDraft = (p: Preset | undefined, accounts: MailAccount[]): Draft => ({
  preset: p?.key ?? 'other', label: '', email: '', fromName: '', username: '', password: '',
  imap: p?.imap ?? { host: '', port: 993, security: 'tls' }, smtp: p?.smtp ?? { host: '', port: 465, security: 'tls' }, sentCopy: p?.sentCopy ?? 'append', syncEnabled: true, color: firstFreeColor(accounts),
  auth: p?.auth ?? 'password',
})

/** a link the person opens themselves, in their browser (PA Studio never visits it) */
function OutLink({ href, children, testId }: { href: string; children: React.ReactNode; testId?: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-primary underline-offset-2 hover:underline focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid={testId}>
      {children}<ExternalLink className="size-3" aria-hidden />
    </a>
  )
}

export function AccountsDialog({ open, onOpenChange, accounts, presets, onChanged }: { open: boolean; onOpenChange(o: boolean): void; accounts: MailAccount[]; presets: Preset[]; onChanged(): void }) {
  const { toast } = useToast()
  const [draft, setDraft] = useState<Draft | null>(null)
  const [again, setAgain] = useState<MailAccount | null>(null)
  const [removing, setRemoving] = useState<MailAccount | null>(null)
  useEffect(() => { if (open && !accounts.length && presets.length) setDraft(emptyDraft(presets[0], accounts)) }, [open, accounts, presets])
  const remove = async () => {
    if (!removing) return
    try {
      await idCall('DELETE', `/mail/accounts/${encodeURIComponent(removing.id)}`)
      toast('Removed from PA Studio. Nothing was deleted on the mail server.')
      onChanged()
    } catch (e) {
      toast(errMsg(e), 'error')
    }
  }
  const close = () => { setDraft(null); setAgain(null) }
  return (
    <Dialog open={open} onOpenChange={(o) => { onOpenChange(o); if (!o) close() }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" data-testid="mail-accounts-dialog">
        <DialogHeader>
          <DialogTitle>{again ? 'Sign in with Microsoft again' : draft ? (draft.id ? 'Edit mailbox' : 'Add a mailbox') : 'Mailboxes'}</DialogTitle>
          <DialogDescription>
            {draft || again ? 'PA Studio signs in to your mail server from this computer. What it needs to sign in is stored here, sealed, and only sent to that server.' : 'Every mailbox here is read into one list. Removing one here never deletes mail on the server.'}
          </DialogDescription>
        </DialogHeader>
        {again ? (
          <MicrosoftSignIn reconnect={again} email={again.email} label={again.label} fromName={again.fromName} color="" onCancel={close} onDone={() => { close(); onChanged() }} />
        ) : draft ? (
          <AccountForm draft={draft} presets={presets} accounts={accounts} onCancel={close} onSaved={() => { close(); onChanged() }} onSignInAgain={(a) => { setDraft(null); setAgain(a) }} />
        ) : (
          <>
            <ul className="grid gap-2">
              {accounts.map((a) => (
                <li key={a.id} className="flex items-center gap-3 rounded-xl border border-border px-3 py-2" data-testid="mail-account-row">
                  <span className={cn('size-2.5 shrink-0 rounded-full', accountPaint(accounts, a.id).dot)} data-testid="mail-account-color" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{a.label} <span className="font-normal text-muted-foreground">{a.email}</span></p>
                    <p className={cn('truncate text-xs', a.lastError ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground')}>
                      {a.lastError ?? (a.lastSyncOn ? `Checked ${new Date(a.lastSyncOn).toLocaleString()}` : 'Not checked yet')}{!a.syncEnabled ? ' (paused)' : ''}
                    </p>
                  </div>
                  {a.auth === 'oauth2' && <Button variant="ghost" size="sm" onClick={() => setAgain(a)} data-testid="mail-ms-again">Sign in again</Button>}
                  <Button variant="ghost" size="sm" onClick={() => setDraft(draftFrom(a))}>Edit</Button>
                  <Button variant="ghost" size="icon-sm" aria-label={`Remove ${a.email}`} title="Remove" onClick={() => setRemoving(a)}><Trash2 /></Button>
                </li>
              ))}
            </ul>
            <DialogFooter>
              <Button onClick={() => setDraft(emptyDraft(presets.find((p) => p.key === 'other') ?? presets[0], accounts))} data-testid="mail-add-account">Add a mailbox</Button>
            </DialogFooter>
          </>
        )}
        <ConfirmDialog
          open={!!removing} onOpenChange={(o) => { if (!o) setRemoving(null) }}
          title={`Remove ${removing?.email ?? ''}?`} description="Its mail is no longer shown here and what it signed in with is forgotten. Nothing is deleted on the mail server."
          confirmLabel="Remove" destructive onConfirm={() => void remove()}
        />
      </DialogContent>
    </Dialog>
  )
}

function ServerFields({ label, value, onChange, testId }: { label: string; value: Server; onChange(v: Server): void; testId: string }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_84px_132px] gap-2 max-sm:grid-cols-[minmax(0,1fr)_84px]">
      <Field label={`${label} server`}><Input value={value.host} onChange={(e) => onChange({ ...value, host: e.target.value })} data-testid={`${testId}-host`} /></Field>
      <Field label="Port"><Input type="number" value={value.port} onChange={(e) => onChange({ ...value, port: Number(e.target.value) })} data-testid={`${testId}-port`} /></Field>
      <Field label="Security">
        <Select value={value.security} onValueChange={(v) => onChange({ ...value, security: v as Security })}>
          <SelectTrigger data-testid={`${testId}-security`}><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="tls">SSL/TLS</SelectItem><SelectItem value="starttls">STARTTLS</SelectItem><SelectItem value="none">None (local)</SelectItem></SelectContent>
        </Select>
      </Field>
    </div>
  )
}

/** the provider's help: what to know, the steps, and where the app password is made */
function ProviderHelp({ preset }: { preset: Preset }) {
  return (
    <div className="grid gap-1.5 rounded-xl border border-border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground" data-testid="mail-preset-help">
      <p className="text-foreground/90">{preset.help}</p>
      {preset.steps && (
        <ol className="grid list-decimal gap-0.5 pl-4" data-testid="mail-preset-steps">
          {preset.steps.map((s) => <li key={s}>{s}</li>)}
        </ol>
      )}
      {preset.link && <p><OutLink href={preset.link.url} testId="mail-preset-link">{preset.link.label}</OutLink></p>}
    </div>
  )
}

function AccountForm({ draft: start, presets, accounts, onCancel, onSaved, onSignInAgain }: {
  draft: Draft; presets: Preset[]; accounts: MailAccount[]; onCancel(): void; onSaved(): void; onSignInAgain(a: MailAccount): void
}) {
  const { toast } = useToast()
  const [d, setD] = useState<Draft>(start)
  const [advanced, setAdvanced] = useState(start.preset === 'other' && !!start.id)
  // the provider follows the address until the person picks one by hand
  const [picked, setPicked] = useState(!!start.id)
  const [busy, setBusy] = useState(false)
  const [check, setCheck] = useState<CheckResult | null>(null)
  const [error, setError] = useState('')
  const preset = useMemo(() => presets.find((p) => p.key === d.preset), [presets, d.preset])
  const set = (c: Partial<Draft>) => { setD((x) => ({ ...x, ...c })); setCheck(null); setError('') }
  const applyPreset = (p: Preset) => {
    set({ preset: p.key, imap: p.imap, smtp: p.smtp, sentCopy: p.sentCopy, auth: p.auth })
    setAdvanced(p.key === 'other')
  }
  const choosePreset = (key: string) => {
    const p = presets.find((x) => x.key === key)
    if (!p) return
    setPicked(true)
    applyPreset(p)
  }
  const setEmail = (email: string) => {
    set({ email })
    if (picked || d.id) return
    const key = presetKeyFor(email.trim(), presets)
    const p = presets.find((x) => x.key === (key ?? 'other'))
    if (p && p.key !== d.preset) applyPreset(p)
  }
  const detected = !picked && !d.id && d.preset !== 'other' && !!presetKeyFor(d.email.trim(), presets)
  const payload = (skipCheck = false) => ({
    ...(d.id ? { id: d.id } : {}), preset: d.preset, label: d.label.trim() || d.email.trim(), email: d.email.trim(), fromName: d.fromName.trim(), username: d.username.trim() || d.email.trim(),
    imap: d.imap, smtp: d.smtp, sentCopy: d.sentCopy, syncEnabled: d.syncEnabled, ...(d.color ? { color: d.color } : {}), ...(d.password ? { password: d.password } : {}), ...(skipCheck ? { skipCheck: true } : {}),
  })
  const runCheck = async () => {
    setBusy(true)
    setError('')
    try {
      setCheck(await idCall<CheckResult>('POST', '/mail/accounts/check', payload()))
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }
  const save = async (skipCheck = false) => {
    setBusy(true)
    setError('')
    try {
      // both servers are tried first (unless "Save anyway"); a Microsoft mailbox signs in through Microsoft only
      if (!skipCheck && d.auth !== 'oauth2') {
        const c = await idCall<CheckResult>('POST', '/mail/accounts/check', payload())
        setCheck(c)
        if (!c.imap.ok || !c.smtp.ok) return
      }
      if (d.id) {
        const { id: _id, ...rest } = payload() as Record<string, unknown>
        await idCall('PATCH', `/mail/accounts/${encodeURIComponent(d.id)}`, d.auth === 'oauth2' ? { label: rest.label, fromName: rest.fromName, color: rest.color, syncEnabled: rest.syncEnabled } : rest)
      } else {
        await idCall('POST', '/mail/accounts', payload(true))
      }
      toast(d.id ? 'Saved.' : 'Mailbox added. Its mail is being read now.')
      onSaved()
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }
  const oauth = d.auth === 'oauth2' || preset?.auth === 'oauth2'
  const failed = !!check && (!check.imap.ok || !check.smtp.ok)
  const existing = d.id ? accounts.find((a) => a.id === d.id) : undefined
  const names = (
    <>
      <Field label="Your name (shown to people you write to)"><Input value={d.fromName} onChange={(e) => set({ fromName: e.target.value })} data-testid="mail-from-name" /></Field>
      <Field label="Name in PA Studio" hint="For example: Bookings, Personal"><Input value={d.label} onChange={(e) => set({ label: e.target.value })} placeholder={d.email || 'Bookings'} data-testid="mail-label" /></Field>
    </>
  )
  const emailField = <Field label="E-mail address"><Input type="email" value={d.email} onChange={(e) => setEmail(e.target.value)} placeholder="you@yourdomain.com" autoComplete="off" autoFocus data-testid="mail-email" /></Field>
  const colour = (
    <Field label="Colour" hint="Its mail is marked with this colour in the list.">
      <ColorPicker value={d.color} onChange={(c) => set({ color: c })} label="Colour of this mailbox" testId="mail-account-color-picker" />
    </Field>
  )

  // a new Outlook / Microsoft 365 mailbox: Sign in with Microsoft instead of a password
  if (oauth && !d.id) {
    return (
      // the same first elements as the password form below, so the address field keeps its focus when the provider changes
      <form onSubmit={(e) => e.preventDefault()} className="grid gap-3" data-testid="mail-account-form">
        <>{emailField}<ProviderPicker presets={presets} value={d.preset} onChange={choosePreset} detected={detected} /></>
        {preset && <ProviderHelp preset={preset} />}
        <div className="grid gap-3 sm:grid-cols-2">{names}</div>
        {colour}
        <MicrosoftSignIn email={d.email.trim()} label={d.label.trim()} fromName={d.fromName.trim()} color={d.color} onCancel={onCancel} onDone={onSaved} />
      </form>
    )
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); void save() }} className="grid gap-3" data-testid="mail-account-form">
      {d.id ? (
        <p className="text-sm"><span className="font-medium">{d.email}</span> <span className="text-muted-foreground">({preset?.label ?? d.preset})</span></p>
      ) : (
        <>{emailField}<ProviderPicker presets={presets} value={d.preset} onChange={choosePreset} detected={detected} /></>
      )}
      {preset && !oauth && <ProviderHelp preset={preset} />}
      <div className="grid gap-3 sm:grid-cols-2">
        {names}
        {!oauth && (
          <Field label={preset?.key === 'stackcp' || preset?.key === 'other' ? 'Password' : 'App password'} hint={d.id ? 'Leave empty to keep the stored one.' : undefined}>
            <Input type="password" value={d.password} onChange={(e) => set({ password: e.target.value })} autoComplete="new-password" data-testid="mail-password" />
          </Field>
        )}
      </div>
      {colour}
      {oauth && existing && (
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          Signed in with Microsoft.
          <Button type="button" variant="outline" size="sm" onClick={() => onSignInAgain(existing)} data-testid="mail-ms-again-form"><LogIn /> Sign in again</Button>
        </p>
      )}
      {!oauth && (
        <button type="button" className="justify-self-start rounded text-xs text-muted-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setAdvanced((v) => !v)} aria-expanded={advanced} data-testid="mail-advanced">
          {advanced ? 'Hide server settings' : 'Server settings'}
        </button>
      )}
      {advanced && !oauth && (
        <div className="grid gap-3 rounded-xl border border-border p-3">
          <ServerFields label="IMAP (incoming)" value={d.imap} onChange={(v) => set({ imap: v })} testId="mail-imap" />
          <ServerFields label="SMTP (outgoing)" value={d.smtp} onChange={(v) => set({ smtp: v })} testId="mail-smtp" />
          <Field label="User name" hint="Usually the full e-mail address."><Input value={d.username} onChange={(e) => set({ username: e.target.value })} placeholder={d.email} data-testid="mail-username" /></Field>
          <label className="flex items-center gap-2 text-xs">
            <Checkbox checked={d.sentCopy === 'append'} onCheckedChange={(v) => set({ sentCopy: v === true ? 'append' : 'provider' })} data-testid="mail-sent-copy" />
            Put a copy of what I send in the Sent folder (turn off when the provider does it itself, as Gmail does)
          </label>
        </div>
      )}
      <label className="flex items-center gap-2 text-xs">
        <Checkbox checked={d.syncEnabled} onCheckedChange={(v) => set({ syncEnabled: v === true })} /> Check this mailbox for new mail
      </label>
      {check && (
        <ul className="grid gap-1 text-xs" data-testid="mail-check">
          <li className={check.imap.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-destructive'}>Incoming (IMAP): {check.imap.ok ? `signed in${check.imap.sentFolder ? `, Sent folder "${check.imap.sentFolder}"` : ', no Sent folder found'}` : check.imap.problem}</li>
          <li className={check.smtp.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-destructive'}>Outgoing (SMTP): {check.smtp.ok ? 'signed in' : check.smtp.problem}</li>
        </ul>
      )}
      {error && <p className="text-xs text-destructive" role="alert" data-testid="mail-account-error">{error}</p>}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button>
        {!oauth && <Button type="button" variant="outline" onClick={() => void runCheck()} disabled={busy || !d.email.trim()} data-testid="mail-check-button">Check</Button>}
        {!oauth && failed && <Button type="button" variant="outline" onClick={() => void save(true)} disabled={busy} data-testid="mail-save-anyway">Save anyway</Button>}
        <Button type="submit" disabled={busy || !d.email.trim() || (!d.id && !oauth && !d.password)} data-testid="mail-save">{busy ? (oauth ? 'Saving' : 'Checking') : d.id ? 'Save' : 'Add'}</Button>
      </DialogFooter>
    </form>
  )
}

function ProviderPicker({ presets, value, onChange, detected }: { presets: Preset[]; value: string; onChange(k: string): void; detected: boolean }) {
  return (
    <Field label="Provider" hint={detected ? 'Picked from the address. Google Workspace or Microsoft 365 on your own domain: pick it here.' : 'Your own domain: Other, or your host (StackCP, Google Workspace, Microsoft 365).'}>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger data-testid="mail-preset" aria-label="Provider"><SelectValue /></SelectTrigger>
        <SelectContent>{presets.map((p) => <SelectItem key={p.key} value={p.key}>{p.label}</SelectItem>)}</SelectContent>
      </Select>
    </Field>
  )
}

/* ------------------------------------------------------------------ Sign in with Microsoft */

/** the one-time set-up in plain words: the owner's own app in Microsoft Entra, and its client id pasted here */
function MicrosoftSetup({ setup, onSaved }: { setup: MsSetup; onSaved(s: MsSetup): void }) {
  const [clientId, setClientId] = useState(setup.source === 'setting' ? setup.clientId : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async () => {
    setBusy(true)
    setError('')
    try {
      onSaved(await putMsClientId(clientId.trim()))
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="grid gap-2.5 rounded-xl border border-border px-3 py-3 text-xs" data-testid="mail-ms-setup">
      <p className="flex items-center gap-2 text-sm font-medium"><KeyRound className="size-4 text-muted-foreground" aria-hidden /> First, once: your own app at Microsoft</p>
      <p className="text-muted-foreground">
        Microsoft lets a mail program sign in only when it knows which app is asking. PA Studio does not come with one: you register it yourself, once, free of charge. It takes about five minutes.
      </p>
      <ol className="grid list-decimal gap-1 pl-4 text-muted-foreground">
        <li>Open the <OutLink href="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade">Microsoft Entra admin center</OutLink> and sign in (an outlook.com address may need a free Azure account first).</li>
        <li>App registrations &gt; New registration. Name it "PA Studio Mail". Who can use it: "Accounts in any organizational directory and personal Microsoft accounts". Leave the redirect address empty. Register.</li>
        <li>Authentication &gt; Advanced settings: turn on "Allow public client flows", then Save.</li>
        <li>API permissions &gt; Add a permission &gt; Microsoft Graph &gt; Delegated permissions: tick IMAP.AccessAsUser.All, SMTP.Send and offline_access. Add.</li>
        <li>Overview: copy the "Application (client) ID" and paste it below. It is not a secret; there is no secret to make.</li>
      </ol>
      {setup.source === 'env' ? (
        <p className="text-muted-foreground">This computer already has one set in {setup.env ?? 'APPBUILDER_MS_MAIL_CLIENT_ID'}.</p>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1 basis-64">
            <Field label="Application (client) ID">
              <Input value={clientId} onChange={(e) => { setClientId(e.target.value); setError('') }} placeholder="00000000-0000-0000-0000-000000000000" spellCheck={false} autoComplete="off" className="font-mono" data-testid="mail-ms-client-id" />
            </Field>
          </div>
          <Button type="button" onClick={() => void save()} disabled={busy || !clientId.trim()} data-testid="mail-ms-client-save">Save</Button>
        </div>
      )}
      {error && <p className="text-destructive" role="alert">{error}</p>}
    </div>
  )
}

type MsStep = { at: 'loading' } | { at: 'setup'; setup: MsSetup } | { at: 'ready'; setup: MsSetup } | { at: 'waiting'; code: MsStart; until: number } | { at: 'done'; account: MailAccount; problem: string | null }

/**
 * Sign in with Microsoft: a code to type at microsoft.com/devicelogin (the person opens it in their browser), a
 * quiet wait while they do, then the mailbox. `reconnect`: the same mailbox, signed in again.
 */
export function MicrosoftSignIn({ email, label, fromName, color, reconnect, onCancel, onDone }: {
  email: string; label: string; fromName: string; color: string; reconnect?: MailAccount; onCancel(): void; onDone(): void
}) {
  const [step, setStep] = useState<MsStep>({ at: 'loading' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [changing, setChanging] = useState(false)
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    getMsSetup().then((s) => { if (live.current) setStep(s.configured ? { at: 'ready', setup: s } : { at: 'setup', setup: s }) }, (e) => { if (live.current) setError(errMsg(e)) })
    return () => { live.current = false }
  }, [])

  // the wait: ask the server now and then (it asks Microsoft no more often than Microsoft allows)
  const waiting = step.at === 'waiting' ? step : null
  useEffect(() => {
    if (!waiting) return
    let stop = false
    let t: ReturnType<typeof setTimeout>
    const tick = async (ms: number) => {
      t = setTimeout(async () => {
        if (stop) return
        if (Date.now() > waiting.until) { setStep({ at: 'ready', setup: { configured: true, source: null, clientId: '' } }); setError('The code expired before the sign-in was finished. Start again for a new code.'); return }
        try {
          const r = await msPoll(waiting.code.flowId)
          if (stop) return
          if (r.status === 'pending') return void tick(Math.max(2, r.interval ?? waiting.code.interval) * 1000)
          if (r.status === 'done') { setStep({ at: 'done', account: r.account, problem: r.problem }); return }
          setError(r.problem)
          setStep({ at: 'ready', setup: { configured: true, source: null, clientId: '' } })
        } catch (e) {
          if (stop) return
          setError(errMsg(e))
          setStep({ at: 'ready', setup: { configured: true, source: null, clientId: '' } })
        }
      }, ms)
    }
    void tick(Math.max(2, waiting.code.interval) * 1000)
    return () => { stop = true; clearTimeout(t) }
  }, [waiting])

  const begin = async () => {
    setBusy(true)
    setError('')
    try {
      const code = await msStart(reconnect ? { accountId: reconnect.id } : { email, ...(label ? { label } : {}), ...(fromName ? { fromName } : {}), ...(color ? { color } : {}) })
      setStep({ at: 'waiting', code, until: Date.now() + code.expiresIn * 1000 })
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  const footer = (main?: React.ReactNode) => (
    <DialogFooter>
      <Button type="button" variant="ghost" onClick={step.at === 'done' ? onDone : onCancel}>{step.at === 'done' ? 'Close' : 'Cancel'}</Button>
      {main}
    </DialogFooter>
  )

  if (step.at === 'loading') return <div className="grid gap-3"><p className="text-sm text-muted-foreground" role="status">{error || 'Loading...'}</p>{footer()}</div>
  if (step.at === 'setup' || changing) {
    const setup = step.at === 'setup' || step.at === 'ready' ? step.setup : { configured: false, source: null, clientId: '' }
    return (
      <div className="grid gap-3">
        <MicrosoftSetup setup={setup} onSaved={(s) => { setChanging(false); setStep(s.configured ? { at: 'ready', setup: s } : { at: 'setup', setup: s }) }} />
        {footer()}
      </div>
    )
  }
  if (step.at === 'waiting') {
    return (
      <div className="grid gap-3" data-testid="mail-ms-waiting">
        <div className="grid gap-3 rounded-xl border border-border px-4 py-4 text-sm">
          <p>1. Open <OutLink href={step.code.verificationUri} testId="mail-ms-link">{step.code.verificationUri.replace(/^https:\/\//, '')}</OutLink> in your browser.</p>
          <div className="grid gap-1.5">
            <p>2. Type this code there:</p>
            <p className="justify-self-start select-all rounded-lg border border-border bg-muted px-3 py-1.5 font-mono text-xl font-semibold tracking-[0.2em]" aria-label={`Code ${step.code.userCode.split('').join(' ')}`} data-testid="mail-ms-code">{step.code.userCode}</p>
          </div>
          <p>3. Sign in as <span className="font-medium">{reconnect?.email ?? email}</span> and choose Accept.</p>
          <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status" aria-live="polite">
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> Waiting for you to finish at Microsoft. This window can stay open.
          </p>
        </div>
        {footer()}
      </div>
    )
  }
  if (step.at === 'done') {
    return (
      <div className="grid gap-3" data-testid="mail-ms-done">
        <div className="grid gap-1 rounded-xl border border-border px-4 py-3 text-sm" role="status">
          <p className="flex items-center gap-2 font-medium"><CheckCircle2 className="size-4 text-primary" aria-hidden /> Signed in as {step.account.email}.</p>
          <p className="text-xs text-muted-foreground">{step.problem ? step.problem : 'Its mail is being read now.'}</p>
        </div>
        {footer()}
      </div>
    )
  }
  // ready
  const canStart = !!reconnect || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  return (
    <div className="grid gap-3" data-testid="mail-ms-ready">
      <p className="text-xs text-muted-foreground">
        You will sign in on Microsoft's own page; your password never comes to PA Studio.
        {step.setup.source === 'setting' && <> <button type="button" className="rounded underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setChanging(true)}>Change the app</button></>}
      </p>
      {error && <p className="text-xs text-destructive" role="alert" data-testid="mail-ms-error">{error}</p>}
      {footer(<Button type="button" onClick={() => void begin()} disabled={busy || !canStart} data-testid="mail-ms-start"><LogIn /> {busy ? 'Asking Microsoft' : 'Sign in with Microsoft'}</Button>)}
    </div>
  )
}
