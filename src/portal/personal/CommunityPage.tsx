/**
 * Community (PA Studio; #u-community): the person's account on the platform (docs/plan/personal-community-spec.md,
 * package C1). Joining makes the account (handle, name, headline) at PA Studio's server through this computer's own
 * server (server/core/community); nothing of the workspace goes there. While joined, the page shows the account and
 * the notices that arrived. Search, connections, messages and Circles come with the next packages.
 */
import { useEffect, useState, type FormEvent } from 'react'
import { AtSign, Bell, RefreshCw, UsersRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { usePlatform } from '@/platform'
import { idCall } from '../identityApi'
import { ConfirmDialog, Empty, Field, PageHeader, Panel, errMsg } from '../kit'

export interface CommunityAccount { id: string; handle: string; name: string; headline: string; status: string }
export interface CommunityEvent { seq: number; kind: string; ref: string; at: string }
export interface CommunityView {
  available: boolean
  joined: boolean
  account: CommunityAccount | null
  pending: boolean
  events: CommunityEvent[]
  lastCheck: { at: string; error: string | null } | null
}

export const HANDLE_RE = /^[a-z][a-z0-9_]{2,29}$/
/** a handle as the person types it: small letters, no spaces, no @ in front */
export const tidyHandle = (v: string): string => v.trim().replace(/^@+/, '').toLowerCase().replace(/[\s-]+/g, '_').slice(0, 30)
/** a first suggestion from the person's name */
export const handleFromName = (name: string): string => tidyHandle(name.normalize('NFKD').replace(/[^\x20-\x7E]/g, '').replace(/[^A-Za-z0-9 _]/g, '')).replace(/^[^a-z]+/, '')
/** what stops joining; '' when the form can go */
export function joinProblem(handle: string, name: string): string {
  if (name.trim().length < 2) return 'Type your name.'
  if (!HANDLE_RE.test(handle)) return 'A handle is 3 to 30 characters: small letters, digits and _, starting with a letter.'
  return ''
}
/** what a notice says */
export function eventText(e: CommunityEvent, handle: string): string {
  if (e.kind === 'notice' && e.ref === 'welcome') return `Welcome to the community, @${handle}. Your account is ready.`
  if (e.kind === 'notice') return 'A notice from PA Studio.'
  return 'Something new arrived. This copy of PA Studio cannot show it yet: update PA Studio.'
}

const fetchView = () => idCall<CommunityView>('GET', '/personal/community')

export function CommunityPage() {
  const myName = usePlatform((s) => s.session?.user.name ?? '')
  const [view, setView] = useState<CommunityView | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [handle, setHandle] = useState('')
  const [name, setName] = useState(myName)
  const [headline, setHeadline] = useState('')
  const [editing, setEditing] = useState(false)
  const [leaving, setLeaving] = useState(false)

  useEffect(() => {
    let alive = true
    const look = () => fetchView().then((v) => { if (alive) setView(v) }, (e) => { if (alive) setError(errMsg(e)) })
    void look()
    // the server asks the community by itself; the page shows what it found
    const t = window.setInterval(() => { void look() }, 15_000)
    return () => { alive = false; window.clearInterval(t) }
  }, [])
  useEffect(() => { if (!handle && myName) setHandle(handleFromName(myName)) }, [myName]) // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (work: () => Promise<CommunityView>) => {
    setBusy(true)
    setError('')
    try {
      setView(await work())
      return true
    } catch (e) {
      setError(errMsg(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  const join = (e: FormEvent) => {
    e.preventDefault()
    const p = joinProblem(handle, name)
    if (p) { setError(p); return }
    void run(() => idCall<CommunityView>('POST', '/personal/community/join', { handle, name: name.trim(), headline: headline.trim() }))
  }
  const saveProfile = async (e: FormEvent) => {
    e.preventDefault()
    if (await run(() => idCall<CommunityView>('POST', '/personal/community/profile', { name: name.trim(), headline: headline.trim() }))) setEditing(false)
  }

  const header = <PageHeader icon={UsersRound} title="Community" subtitle="Your account among other professionals who use PA Studio. Your apps, tables, files and notes stay on this computer." />
  if (!view) return <div data-testid="community-page">{header}{error ? <p className="text-sm text-destructive" role="alert">{error}</p> : <Spinner />}</div>
  if (!view.available) {
    return <div data-testid="community-page">{header}<Empty icon={UsersRound} title="Not available in this copy" description="This copy of PA Studio has no address for the community. Update PA Studio to use it." /></div>
  }

  if (!view.joined || !view.account) {
    return (
      <div data-testid="community-page" className="max-w-2xl">
        {header}
        <Panel className="p-5">
          <form onSubmit={join} className="grid gap-4" data-testid="community-join" autoComplete="off">
            <div className="text-sm text-muted-foreground">
              <p>Joining makes an account at PA Studio&apos;s server with the three things below. Other people can find it.</p>
              <p className="mt-1">Nothing else leaves this computer: no table, file, note or password. You can leave at any time; that deletes the account.</p>
            </div>
            <Field label="Your name" htmlFor="cm-name"><Input id="cm-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} data-testid="community-name" /></Field>
            <Field label="Handle" htmlFor="cm-handle" hint="How people find you: small letters, digits and _. It cannot be changed later.">
              <div className="relative">
                <AtSign className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input id="cm-handle" value={handle} spellCheck={false} className="pl-8" onChange={(e) => setHandle(tidyHandle(e.target.value))} data-testid="community-handle" />
              </div>
            </Field>
            <Field label="Headline (optional)" htmlFor="cm-headline" hint="One line about what you do."><Input id="cm-headline" value={headline} maxLength={160} onChange={(e) => setHeadline(e.target.value)} data-testid="community-headline" /></Field>
            {error && <p className="text-sm text-destructive" role="alert" data-testid="community-error">{error}</p>}
            <Button type="submit" className="justify-self-start" disabled={busy} data-testid="community-join-submit">{busy && <Spinner />} Join the community</Button>
          </form>
        </Panel>
      </div>
    )
  }

  const a = view.account
  return (
    <div data-testid="community-page" className="max-w-2xl">
      {header}
      <Panel className="p-5" data-testid="community-account">
        {editing ? (
          <form onSubmit={(e) => void saveProfile(e)} className="grid gap-4" autoComplete="off">
            <Field label="Your name" htmlFor="cm-name"><Input id="cm-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} data-testid="community-name" /></Field>
            <Field label="Headline" htmlFor="cm-headline"><Input id="cm-headline" value={headline} maxLength={160} onChange={(e) => setHeadline(e.target.value)} data-testid="community-headline" /></Field>
            {error && <p className="text-sm text-destructive" role="alert" data-testid="community-error">{error}</p>}
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={busy || name.trim().length < 2} data-testid="community-save">{busy && <Spinner />} Save</Button>
              <Button type="button" size="sm" variant="outline" onClick={() => { setEditing(false); setError('') }}>Cancel</Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-base font-semibold" data-testid="community-shown-name">{a.name}</div>
              <div className="text-sm text-muted-foreground" data-testid="community-shown-handle">@{a.handle}</div>
              {a.headline && <div className="mt-1 text-sm">{a.headline}</div>}
              {a.status !== 'active' && <div className="mt-2 text-sm text-destructive">This account is suspended. Write to support to learn why.</div>}
            </div>
            <Button size="sm" variant="outline" onClick={() => { setName(a.name); setHeadline(a.headline); setError(''); setEditing(true) }} data-testid="community-edit">Edit</Button>
          </div>
        )}
      </Panel>

      <div className="mb-2 mt-6 flex items-center gap-2">
        <h2 className="flex-1 text-sm font-semibold">Notices</h2>
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => void run(() => idCall<CommunityView>('POST', '/personal/community/check', {}))} data-testid="community-check"><RefreshCw /> Check now</Button>
      </div>
      {view.lastCheck?.error && <p className="mb-2 text-xs text-muted-foreground" data-testid="community-check-error">{view.lastCheck.error}</p>}
      {!editing && error && <p className="mb-2 text-sm text-destructive" role="alert" data-testid="community-error">{error}</p>}
      {view.events.length === 0
        ? <Empty icon={Bell} title="Nothing yet" description="Notices, and later messages and tasks from other people, show up here." />
        : (
          <Panel className="divide-y divide-border" data-testid="community-events">
            {view.events.map((e) => (
              <div key={e.seq} className="flex items-start gap-3 px-4 py-3 text-sm">
                <Bell className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">{eventText(e, a.handle)}</div>
                <time className="shrink-0 text-xs text-muted-foreground" dateTime={e.at}>{new Date(e.at).toLocaleDateString()}</time>
              </div>
            ))}
          </Panel>
        )}

      <p className="mt-6 text-xs text-muted-foreground">
        Finding people, connecting, messages and Circles are coming next.{' '}
        <button type="button" className="underline-offset-2 hover:underline" onClick={() => setLeaving(true)} data-testid="community-leave">Leave the community</button>
      </p>
      <ConfirmDialog
        open={leaving} onOpenChange={setLeaving} title="Leave the community?" confirmLabel="Leave and delete my account"
        description={<p>Your account @{a.handle} is deleted at PA Studio&apos;s server, and the handle becomes free for somebody else. Nothing on this computer is deleted.</p>}
        onConfirm={async () => { if (await run(() => idCall<CommunityView>('DELETE', '/personal/community'))) setLeaving(false) }}
      />
    </div>
  )
}
