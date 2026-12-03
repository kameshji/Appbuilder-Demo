/**
 * Community (PA Studio), package C4: the Circles tab. `useCircles` keeps what the page shares about Circles: the lists
 * (my Circles, invitations to me, requests I sent) for the tab and its number, and the Circle that is open.
 * `CirclesTab` shows the lists with the form for a new Circle and the search for listed Circles, or the open Circle in
 * their place (CommunityCircle). The lists have no timer of their own: they are read when the page and the tab open,
 * after every action, when a Circle is left, and when a notice about a Circle or a message arrives.
 * "Join with a code" takes an invitation code typed by hand (on a phone too). An archived Circle says "Archived".
 * On the computer the tab also shows the lines about templates that were removed because the person is no longer a
 * member of the Circle they were shared in (the term "use while a member"), until they are dismissed.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { CircleDot, KeyRound, Plus, Search } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { Empty, Field, Panel, errMsg, useToast } from '../kit'
import { CircleView } from './CommunityCircle'
import { CircleChoices } from './CommunityCirclePanels'
import {
  SEARCH_MAX, acceptCircle, answerCircle, clearSharingNotices, fetchCircles, fetchSharing, findCircles, joinWithCode, makeCircle, searchProblem,
  type CircleCard, type CircleInvite, type CircleLists, type CircleVisibility, type ConnectionLists, type FoundCircle,
} from './communityApi'
import { offered } from './phoneRules'
import { useOnPhone } from './useOnPhone'
import { ARCHIVED_WORD, CIRCLE_ABOUT_MAX, CIRCLE_NAME_MAX, ROLE_WORD, VISIBILITY_WORD, circleProblem, circlesBadge, codeProblem, joinedWords, peopleText, tidyCode } from './circleRules'

export interface Circles {
  /** null until they were read once */
  lists: CircleLists | null
  error: string
  /** invitations to me and unread messages in my Circles */
  count: number
  reload(): void
  /** the Circle that is open; null: the lists are shown */
  current: string | null
  open(id: string): void
  /** leaves the open Circle (its channel ends) and reads the lists again */
  close(): void
  /** from a notice: the Circles tab, and the Circle itself when I am in it */
  openFromNotice(id: string): void
  /** a channel of mine was read: the Circle's unread number goes down without waiting for the lists */
  seen(id: string, by: number): void
}

/** `newest`: the newest notice about a Circle or a message; `showTab` brings the Circles tab to the front */
export function useCircles(newest: number, showTab: () => void): Circles {
  const [lists, setLists] = useState<CircleLists | null>(null)
  const [error, setError] = useState('')
  const [current, setCurrent] = useState<string | null>(null)
  const loadNo = useRef(0)
  const isOpen = useRef(false)
  isOpen.current = current !== null

  const reload = useCallback(() => {
    const no = ++loadNo.current
    void fetchCircles().then((l) => { if (no === loadNo.current) { setLists(l); setError('') } }, (e) => { if (no === loadNo.current) setError(errMsg(e)) })
  }, [])
  useEffect(() => { reload() }, [reload, newest])
  const close = useCallback(() => { if (!isOpen.current) return; setCurrent(null); reload() }, [reload])
  const seen = useCallback((id: string, by: number) => setLists((l) => (l ? { ...l, circles: l.circles.map((c) => (c.id === id ? { ...c, unread: Math.max(0, c.unread - by) } : c)) } : l)), [])

  return {
    lists, error, count: circlesBadge(lists), reload, current, close, seen,
    open: setCurrent,
    openFromNotice: (id) => { showTab(); setCurrent(lists?.circles.some((c) => c.id === id) ? id : null) },
  }
}

const linkButton = 'shrink-0 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:opacity-50'

function Section({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <section className="mb-6">
      <h2 className="mb-2 text-sm font-semibold">{title}<span className="ml-1.5 font-normal text-muted-foreground">{count}</span></h2>
      <Panel className="divide-y divide-border">{children}</Panel>
    </section>
  )
}

/** name, "Private" or "Listed", how many people, and the description of one Circle: the left side of every row */
function CircleLine({ circle: c, extra, strong }: { circle: CircleCard; extra?: ReactNode; strong?: boolean }) {
  return (
    <div className="min-w-0 flex-1">
      <div className="flex items-center gap-2"><span className={cn('truncate text-sm', strong ? 'font-semibold' : 'font-medium')}>{c.name}</span>{c.archived && <Badge variant="outline" data-testid={`circle-archived-${c.id}`}>{ARCHIVED_WORD}</Badge>}</div>
      <div className="truncate text-xs text-muted-foreground">{VISIBILITY_WORD[c.visibility] ?? c.visibility}, {peopleText(c.members)}{extra}</div>
      {c.about && <div className="mt-0.5 whitespace-pre-wrap break-words text-sm">{c.about}</div>}
    </div>
  )
}

export function CirclesTab({ circles, myId, connections }: { circles: Circles; myId: string; connections: ConnectionLists['connections'] | null }) {
  const { toast, fail } = useToast()
  const { lists, error, reload, current } = circles
  const [busy, setBusy] = useState('')
  const [making, setMaking] = useState(false)
  // on a phone: my Circles and the invitations to me; a Circle is made, and a listed one looked for, on the computer
  const onPhone = useOnPhone()
  const makes = offered('newCircle', onPhone)
  useEffect(() => { reload() }, [reload]) // when the tab opens

  if (current) return <CircleView key={current} id={current} myId={myId} connections={connections} onClose={circles.close} onRead={(by) => circles.seen(current, by)} />
  if (!lists) {
    return error
      ? <div><p className="text-sm text-destructive" role="alert" data-testid="circles-error">{error}</p><Button size="sm" variant="outline" className="mt-3" onClick={reload}>Try again</Button></div>
      : <Spinner />
  }

  const act = async (id: string, work: () => Promise<unknown>, done: string, then?: () => void) => {
    setBusy(id)
    try {
      await work()
      toast(done, 'success')
      then?.()
    } catch (e) {
      fail(e)
    } finally {
      setBusy('')
      reload()
    }
  }
  return (
    <div data-testid="community-circles">
      {error && <p className="mb-3 text-sm text-destructive" role="alert" data-testid="circles-error">{error}</p>}
      {!onPhone && <RemovedTemplates stamp={lists} />}
      {lists.invitations.length > 0 && (
        <Section title="Invitations to you" count={lists.invitations.length}>
          {lists.invitations.map((c) => (
            <div key={c.id} className="flex flex-wrap items-start gap-3 px-4 py-3" data-testid={`circle-invitation-${c.id}`}>
              <CircleLine circle={c} extra={c.by ? `, invited by ${c.by.name} (@${c.by.handle})` : ''} />
              <div className="flex shrink-0 gap-2">
                <Button size="sm" disabled={busy === c.id} onClick={() => void act(c.id, () => acceptCircle(c.id), `You are in ${c.name}.`, () => circles.open(c.id))} data-testid={`circle-accept-${c.id}`}>Accept</Button>
                <Button size="sm" variant="outline" disabled={busy === c.id} onClick={() => void act(c.id, () => answerCircle(c.id, 'decline'), 'Invitation declined.')} data-testid={`circle-decline-${c.id}`}>Decline</Button>
              </div>
            </div>
          ))}
        </Section>
      )}

      <section className="mb-6">
        <div className="mb-2 flex items-center gap-2">
          <h2 className="flex-1 text-sm font-semibold">Your Circles{lists.circles.length > 0 && <span className="ml-1.5 font-normal text-muted-foreground">{lists.circles.length}</span>}</h2>
          {makes && lists.limits.own > 0 && !making && <Button size="xs" variant="outline" onClick={() => setMaking(true)} data-testid="circle-new-open"><Plus /> New Circle</Button>}
        </div>
        {makes && lists.limits.own === 0 && <p className="mb-2 text-sm text-muted-foreground" data-testid="circle-no-own">Your edition cannot make a Circle. You can join Circles you are invited to.</p>}
        {makes && making && lists.limits.own > 0 && <NewCircle onCancel={() => setMaking(false)} onMade={(id, name) => { setMaking(false); toast(`${name} is ready.`, 'success'); reload(); circles.open(id) }} />}
        {lists.circles.length === 0
          ? <Empty icon={CircleDot} title="No Circles yet" description={onPhone ? 'A Circle is a group of people with channels to write in. An invitation to you shows up here.' : 'A Circle is a group of people with channels to write in. Join one you are invited to, or ask to join a listed one.'} />
          : (
            <Panel className="divide-y divide-border">
              {lists.circles.map((c) => (
                <button
                  key={c.id} type="button" onClick={() => circles.open(c.id)} data-testid={`circle-row-${c.id}`}
                  className="flex w-full items-start gap-3 px-4 py-3 text-left outline-none first:rounded-t-xl last:rounded-b-xl hover:bg-accent/50 focus-visible:bg-accent/50"
                >
                  <CircleLine circle={c} strong={c.unread > 0} extra={`, ${(ROLE_WORD[c.role] ?? c.role).toLowerCase()}`} />
                  {c.unread > 0 && <Badge className="px-1.5" aria-label={`${c.unread} unread ${c.unread === 1 ? 'message' : 'messages'}`} data-testid={`circle-unread-${c.id}`}>{c.unread}</Badge>}
                </button>
              ))}
            </Panel>
          )}
      </section>

      {lists.requests.length > 0 && (
        <Section title="Requests you sent" count={lists.requests.length}>
          {lists.requests.map((c) => (
            <div key={c.id} className="flex items-start gap-3 px-4 py-3" data-testid={`circle-request-${c.id}`}>
              <CircleLine circle={c} />
              <button type="button" className={linkButton} disabled={busy === c.id} onClick={() => void act(c.id, () => answerCircle(c.id, 'decline'), 'Request withdrawn.')} data-testid={`circle-withdraw-${c.id}`}>Withdraw</button>
            </div>
          ))}
        </Section>
      )}

      <JoinWithCode onJoined={(c, state) => { toast(joinedWords(c.name, state), 'success'); reload(); if (state === 'member') circles.open(c.id) }} />

      {offered('findCircles', onPhone) && <FindCircles busy={busy} onAsk={(c) => void act(c.id, () => answerCircle(c.id, 'request'), `You asked to join ${c.name}.`)} onOpen={circles.open} stamp={lists} />}
    </div>
  )
}

function NewCircle({ onCancel, onMade }: { onCancel(): void; onMade(id: string, name: string): void }) {
  const [name, setName] = useState('')
  const [about, setAbout] = useState('')
  const [visibility, setVisibility] = useState<CircleVisibility>('private')
  const [invite, setInvite] = useState<CircleInvite>('admins')
  const [approval, setApproval] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const make = async (e: FormEvent) => {
    e.preventDefault()
    const p = circleProblem(name, about)
    if (p) { setError(p); return }
    setBusy(true)
    setError('')
    try {
      const c = (await makeCircle({ name: name.trim(), about: about.trim(), visibility, invite, approval })).circle
      onMade(c.id, c.name)
    } catch (err) {
      setError(errMsg(err))
      setBusy(false)
    }
  }
  return (
    <Panel className="mb-3 p-4">
      <form onSubmit={(e) => void make(e)} className="grid gap-4" data-testid="circle-new" autoComplete="off">
        <Field label="Name" htmlFor="cc-name"><Input id="cc-name" value={name} maxLength={CIRCLE_NAME_MAX} onChange={(e) => setName(e.target.value)} data-testid="circle-new-name" /></Field>
        <Field label="Description (optional)" htmlFor="cc-about" hint={`${about.length} of ${CIRCLE_ABOUT_MAX} characters.`}>
          <Textarea id="cc-about" rows={2} value={about} maxLength={CIRCLE_ABOUT_MAX} onChange={(e) => setAbout(e.target.value)} data-testid="circle-new-about" />
        </Field>
        <CircleChoices visibility={visibility} onVisibility={setVisibility} invite={invite} onInvite={setInvite} approval={approval} onApproval={setApproval} />
        {error && <p className="text-sm text-destructive" role="alert" data-testid="circle-new-error">{error}</p>}
        <div className="flex gap-2">
          <Button type="submit" disabled={busy} data-testid="circle-new-submit">{busy && <Spinner />} Make the Circle</Button>
          <Button type="button" variant="outline" onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </Panel>
  )
}

/**
 * An invitation code, typed by hand as it was given (spaces, hyphens and small letters do not matter). It is a code
 * and not a web link: there is no public web page. The server says whether it is a good one, and brakes guessing.
 */
function JoinWithCode({ onJoined }: { onJoined(circle: { id: string; name: string }, state: 'member' | 'requested'): void }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const join = async (e: FormEvent) => {
    e.preventDefault()
    const p = codeProblem(code)
    if (p) { setError(p); return }
    setBusy(true)
    setError('')
    try {
      const r = await joinWithCode(tidyCode(code))
      setCode('')
      onJoined(r.circle, r.state)
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="mb-6" data-testid="circle-join-code">
      <h2 className="mb-2 text-sm font-semibold">Join with a code</h2>
      <form className="flex gap-2" onSubmit={(e) => void join(e)} autoComplete="off">
        <label htmlFor="cc-code" className="sr-only">Invitation code</label>
        <Input id="cc-code" value={code} maxLength={60} spellCheck={false} autoCapitalize="characters" placeholder="ABCDE-FGHJK-MNPQR-STUVW" className="font-mono" onChange={(e) => setCode(e.target.value)} data-testid="circle-code-input" />
        <Button type="submit" variant="outline" disabled={busy || !code.trim()} data-testid="circle-code-join">{busy ? <Spinner /> : <KeyRound />} Join</Button>
      </form>
      <p className="mt-1 text-xs text-muted-foreground">An admin of a Circle can give you a code. Type it as you got it.</p>
      {error && <p className="mt-2 text-sm text-destructive" role="alert" data-testid="circle-code-join-error">{error}</p>}
    </section>
  )
}

/**
 * Lines about templates this computer removed because the person is no longer a member of the Circle they were
 * shared in "to use while a member". Read when the tab opens and after every action (`stamp`); nothing is drawn
 * when there is none, or when it cannot be read.
 */
function RemovedTemplates({ stamp }: { stamp: unknown }) {
  const [lines, setLines] = useState<{ at: string; text: string }[]>([])
  useEffect(() => {
    let alive = true
    void fetchSharing().then((s) => { if (alive) setLines(s.notices ?? []) }, () => undefined)
    return () => { alive = false }
  }, [stamp])
  if (lines.length === 0) return null
  return (
    <Panel className="mb-6 p-4" data-testid="circle-removed-templates">
      <ul className="grid gap-1.5 text-sm">{lines.map((n) => <li key={`${n.at}-${n.text}`}>{n.text}</li>)}</ul>
      <Button size="xs" variant="outline" className="mt-3" onClick={() => { setLines([]); void clearSharingNotices().catch(() => undefined) }} data-testid="circle-removed-dismiss">Dismiss</Button>
    </Panel>
  )
}

/** the search for listed Circles; `stamp` changes after every action, and the last search is then asked again */
function FindCircles({ busy, onAsk, onOpen, stamp }: { busy: string; onAsk(c: FoundCircle): void; onOpen(id: string): void; stamp: unknown }) {
  const [q, setQ] = useState('')
  const [asked, setAsked] = useState('')
  const [found, setFound] = useState<FoundCircle[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState('')
  const no = useRef(0)
  const go = useCallback((text: string, quiet = false) => {
    const mine = ++no.current
    if (!quiet) { setSearching(true); setError('') }
    void findCircles(text).then(
      (r) => { if (mine === no.current) { setAsked(text); setFound(r.circles); setSearching(false) } },
      (e) => { if (mine === no.current) { setSearching(false); if (!quiet) setError(errMsg(e)) } },
    )
  }, [])
  useEffect(() => { if (asked) go(asked, true) }, [stamp]) // eslint-disable-line react-hooks/exhaustive-deps
  const stateWord = (c: FoundCircle) => (c.state === 'invited' ? 'Invited' : c.state === 'requested' ? 'Asked' : '')
  return (
    <section>
      <h2 className="mb-2 text-sm font-semibold">Find listed Circles</h2>
      <form role="search" className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (!searchProblem(q)) go(q.trim()) }}>
        <label htmlFor="cc-search" className="sr-only">Find listed Circles</label>
        <Input id="cc-search" type="search" value={q} maxLength={SEARCH_MAX} placeholder="Name of a Circle" onChange={(e) => setQ(e.target.value)} data-testid="circle-search" />
        <Button type="submit" variant="outline" disabled={searching || searchProblem(q) !== ''} data-testid="circle-search-go">{searching ? <Spinner /> : <Search />} Search</Button>
      </form>
      {error && <p className="mb-3 text-sm text-destructive" role="alert" data-testid="circle-search-error">{error}</p>}
      {found && (found.length === 0 ? <p className="text-sm text-muted-foreground" data-testid="circle-search-none">No listed Circle found. Private Circles do not appear.</p> : (
        <Panel className="divide-y divide-border" data-testid="circle-results">
          {found.map((c) => (
            <div key={c.id} className="flex items-start gap-3 px-4 py-3" data-testid={`circle-result-${c.id}`}>
              <CircleLine circle={c} />
              {c.state === 'member' ? <Button size="sm" variant="outline" onClick={() => onOpen(c.id)} data-testid={`circle-result-open-${c.id}`}>Open</Button>
                : c.state ? <Button size="sm" variant="outline" disabled data-testid={`circle-state-${c.id}`}>{stateWord(c)}</Button>
                  : <Button size="sm" disabled={busy === c.id} onClick={() => onAsk(c)} data-testid={`circle-ask-${c.id}`}>Ask to join</Button>}
            </div>
          ))}
        </Panel>
      ))}
    </section>
  )
}
