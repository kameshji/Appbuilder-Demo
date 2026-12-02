/**
 * Community (PA Studio), package C2: other people. `usePeople` keeps what the tabs share (the lists of connections
 * and requests, the last search, and every action on a person with its dialogs); `FindTab` is the search,
 * `PersonPanel` one person's profile, and `ConnectionsTab` the requests to me (accept, ignore), my connections
 * (message, remove), the requests I sent (take back) and, folded away, the people I blocked. The lists are read again after
 * every action, never on a timer. What other people wrote is always shown as plain text, never as HTML, and a link
 * can be clicked only when it starts with https://. A person's panel also shows their photo and their posts, and
 * "Report this person" (package C6).
 */
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowLeft, ChevronRight, Search, UserRoundSearch } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { ConfirmDialog, Empty, Field, Panel, errMsg, useToast } from '../kit'
import { PersonPosts } from './CommunityFeed'
import { Avatar } from './CommunityPicture'
import { reportLink, useReport } from './CommunityReport'
import { PersonListings } from './CommunityShare'
import {
  NOTE_MAX, SEARCH_MAX, answerConnection, askToConnect, blockPerson, dayText, fetchBlocked, fetchConnections, fetchPerson, findPeople, isWebLink, partingWords,
  relationAction, searchProblem, unblockPerson, type BlockedPerson, type ConnectionLists, type FoundPeople, type Parting, type Person,
} from './communityApi'
import { offered, partingOffered } from './phoneRules'
import { useOnPhone } from './useOnPhone'

export interface Who { handle: string; name: string }
export interface People {
  lists: ConnectionLists | null
  listsError: string
  reloadLists(): void
  /** goes up after every action: whoever shows a person reads again */
  stamp: number
  /** the handle being worked on; '' when none */
  busy: string
  search: { asked: string; found: FoundPeople | null; busy: boolean; error: string; go(q: string): void }
  show(handle: string | null): void
  connect(who: Who): void
  accept(who: Who): void
  /** opens the conversation with a connection (the Messages tab) */
  message(who: Who): void
  ignore(who: Who): void
  part(what: Parting, who: Who): void
  unblock(who: Who): void
  /** the dialogs of the actions above; drawn once by the page */
  dialogs: ReactNode
}

export function usePeople(show: (handle: string | null) => void, message: (who: Who) => void = () => undefined): People {
  const { toast, fail } = useToast()
  const [lists, setLists] = useState<ConnectionLists | null>(null)
  const [listsError, setListsError] = useState('')
  const [stamp, setStamp] = useState(0)
  const [busy, setBusy] = useState('')
  const [connectTo, setConnectTo] = useState<Who | null>(null)
  const [parting, setParting] = useState<{ what: Parting; who: Who } | null>(null)
  const [asked, setAsked] = useState('')
  const [found, setFound] = useState<FoundPeople | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState('')
  const searchNo = useRef(0)

  const reloadLists = useCallback(() => {
    void fetchConnections().then((l) => { setLists(l); setListsError('') }, (e) => setListsError(errMsg(e)))
  }, [])
  const go = useCallback((q: string, quiet = false) => {
    const text = q.trim()
    if (searchProblem(text)) return
    const no = ++searchNo.current
    if (!quiet) { setSearching(true); setSearchError('') }
    void findPeople(text).then(
      (f) => { if (no === searchNo.current) { setAsked(text); setFound(f); setSearching(false) } },
      (e) => { if (no === searchNo.current) { setSearching(false); if (!quiet) setSearchError(errMsg(e)) } },
    )
  }, [])
  /** after an action: the lists and the last search are read again, so every card shows where things stand */
  const changed = () => { setStamp((s) => s + 1); reloadLists(); if (asked) go(asked, true) }
  const act = async (who: Who, work: () => Promise<unknown>, done: string) => {
    setBusy(who.handle)
    try {
      await work()
      toast(done, 'success')
    } catch (e) {
      fail(e)
    } finally {
      setBusy('')
      changed()
    }
  }
  const words = parting ? partingWords(parting.what, parting.who) : null

  return {
    lists, listsError, reloadLists, stamp, busy, show, message,
    search: { asked, found, busy: searching, error: searchError, go },
    connect: setConnectTo,
    accept: (who) => void act(who, () => answerConnection('accept', who.handle), `You are connected with ${who.name}.`),
    ignore: (who) => void act(who, () => answerConnection('ignore', who.handle), 'Request ignored.'),
    part: (what, who) => setParting({ what, who }),
    unblock: (who) => void act(who, () => unblockPerson(who.handle), `${who.name} is no longer blocked.`),
    dialogs: (
      <>
        <ConnectDialog who={connectTo} onClose={() => setConnectTo(null)} onSent={(connected) => { toast(connected && connectTo ? `You are connected with ${connectTo.name}.` : 'Request sent.', 'success'); changed() }} />
        <ConfirmDialog
          open={parting !== null} onOpenChange={(o) => { if (!o) setParting(null) }} title={words?.title ?? ''} confirmLabel={words?.confirm ?? 'OK'}
          description={<p>{words?.sentence}</p>}
          onConfirm={async () => {
            if (!parting) return
            const { what, who } = parting
            try {
              await (what === 'block' ? blockPerson(who.handle) : answerConnection('remove', who.handle))
            } finally {
              changed()
            }
            toast(what === 'block' ? `${who.name} is blocked.` : what === 'remove' ? 'Connection removed.' : 'Request taken back.', 'success')
            if (what === 'block') show(null)
          }}
        />
      </>
    ),
  }
}

/** asks to connect, with a note if the person wants to add one */
function ConnectDialog({ who, onClose, onSent }: { who: Who | null; onClose(): void; onSent(connected: boolean): void }) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { if (who) { setNote(''); setError('') } }, [who])
  const send = async (e: FormEvent) => {
    e.preventDefault()
    if (!who) return
    setBusy(true)
    setError('')
    try {
      const r = await askToConnect(who.handle, note.trim())
      onSent(r.relation === 'connected')
      onClose()
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={who !== null} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent data-testid="community-connect-dialog">
        <DialogHeader>
          <DialogTitle>Connect with {who?.name}</DialogTitle>
          <DialogDescription>@{who?.handle} sees your request and can accept it. People you are connected with see the parts of your profile you keep for connections.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void send(e)} className="grid gap-4">
          <Field label="Note (optional)" htmlFor="cm-note" hint={`${note.length} of ${NOTE_MAX} characters. The note is shown with your request.`}>
            <Textarea id="cm-note" rows={3} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} data-testid="community-connect-note" />
          </Field>
          {error && <p className="text-sm text-destructive" role="alert" data-testid="community-connect-error">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy} data-testid="community-connect-send">{busy && <Spinner />} Send request</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** name (opens the profile), handle and headline of one person: the left side of every card */
export function PersonLine({ person, people, extra }: { person: { handle: string; name: string; headline?: string }; people: People; extra?: ReactNode }) {
  return (
    <div className="min-w-0 flex-1">
      <button type="button" className="max-w-full truncate text-left text-sm font-medium underline-offset-2 hover:underline" onClick={() => people.show(person.handle)} data-testid={`community-open-${person.handle}`}>{person.name}</button>
      <div className="truncate text-xs text-muted-foreground">@{person.handle}</div>
      {person.headline && <div className="mt-0.5 text-sm">{person.headline}</div>}
      {extra}
    </div>
  )
}

export function FindTab({ people }: { people: People }) {
  const { asked, found, busy, error, go } = people.search
  const [q, setQ] = useState(asked)
  const tooShort = searchProblem(q) !== ''
  return (
    <div>
      <form role="search" className="mb-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); go(q) }}>
        <label htmlFor="cm-search" className="sr-only">Search people</label>
        <Input id="cm-search" type="search" value={q} maxLength={SEARCH_MAX} placeholder="Name, handle, work or skill" onChange={(e) => setQ(e.target.value)} data-testid="community-search" />
        <Button type="submit" disabled={busy || tooShort} data-testid="community-search-go">{busy ? <Spinner /> : <Search />} Search</Button>
      </form>
      {error && <p className="mb-3 text-sm text-destructive" role="alert" data-testid="community-search-error">{error}</p>}
      {!found ? <Empty icon={UserRoundSearch} title="Find people" description="Search by name, handle, what people do, or a skill." />
        : found.people.length === 0 ? <Empty icon={UserRoundSearch} title="Nobody found" description="People who chose not to be listed do not appear." />
          : (
            <>
              <Panel className="divide-y divide-border" data-testid="community-results">
                {found.people.map((p) => {
                  const a = relationAction(p.relation)
                  return (
                    <div key={p.handle} className="flex items-start gap-3 px-4 py-3" data-testid={`community-result-${p.handle}`}>
                      <PersonLine person={p} people={people} />
                      <Button
                        size="sm" variant={a.act ? 'default' : 'outline'} disabled={!a.act || people.busy === p.handle}
                        data-testid={`community-${a.act ?? 'state'}-${p.handle}`}
                        onClick={() => { if (a.act === 'connect') people.connect(p); else if (a.act === 'accept') people.accept(p) }}
                      >
                        {a.label}
                      </Button>
                    </div>
                  )
                })}
              </Panel>
              {found.more && <p className="mt-2 text-xs text-muted-foreground" data-testid="community-more">Showing the first 20. Type more to narrow it down.</p>}
            </>
          )}
    </div>
  )
}

/** one person's profile, as far as they show it to me */
export function PersonPanel({ handle, people, onBack }: { handle: string; people: People; onBack(): void }) {
  const [person, setPerson] = useState<Person | null>(null)
  const [error, setError] = useState('')
  const reporting = useReport()
  const onPhone = useOnPhone()
  useEffect(() => {
    let alive = true
    void fetchPerson(handle).then((r) => { if (alive) { setPerson(r.person); setError('') } }, (e) => { if (alive) { setPerson(null); setError(errMsg(e)) } })
    return () => { alive = false }
  }, [handle, people.stamp])

  const p = person
  const busy = people.busy === handle
  const section = (title: string, body: ReactNode) => <section className="mt-5"><h3 className="mb-1.5 text-xs font-medium text-muted-foreground">{title}</h3>{body}</section>
  return (
    <div data-testid="community-person">
      <Button size="xs" variant="ghost" className="mb-2" onClick={onBack} data-testid="community-person-back"><ArrowLeft /> Back</Button>
      {!p ? (error ? <p className="text-sm text-destructive" role="alert" data-testid="community-person-error">{error}</p> : <Spinner />) : (
        <Panel className="p-5">
          <div className="flex items-start gap-3">
            <Avatar photo={p.photo} name={p.name} className="size-16 text-lg" />
            <div className="min-w-0 flex-1">
              <div className="text-base font-semibold" data-testid="community-person-name">{p.name}</div>
              <div className="text-sm text-muted-foreground">@{p.handle}</div>
              {p.headline && <div className="mt-1 text-sm">{p.headline}</div>}
            </div>
          </div>
          {p.relation === 'connected' && dayText(p.since) && <div className="mt-2 text-xs text-muted-foreground" data-testid="community-person-since">Connected since {dayText(p.since)}</div>}
          {p.relation === 'self' && <div className="mt-2 text-xs text-muted-foreground">This is your own profile.</div>}
          {p.relation === 'incoming' && (
            <div className="mt-3 rounded-md bg-muted px-3 py-2 text-sm" data-testid="community-person-note">
              <div className="text-xs text-muted-foreground">{p.name} asked to connect{p.note ? ' and wrote:' : '.'}</div>
              {p.note && <div className="mt-1 whitespace-pre-wrap break-words">{p.note}</div>}
            </div>
          )}
          {p.relation !== 'self' && (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {p.relation === 'none' && <Button size="sm" disabled={busy} onClick={() => people.connect(p)} data-testid="community-person-connect">Connect</Button>}
              {p.relation === 'incoming' && <Button size="sm" disabled={busy} onClick={() => people.accept(p)} data-testid="community-person-accept">Accept</Button>}
              {p.relation === 'incoming' && <Button size="sm" variant="outline" disabled={busy} title="The request disappears. The sender is not told." onClick={() => people.ignore(p)} data-testid="community-person-ignore">Ignore</Button>}
              {p.relation === 'outgoing' && <Button size="sm" variant="outline" disabled>Request sent</Button>}
              {p.relation === 'outgoing' && partingOffered('takeBack', onPhone) && <Button size="sm" variant="ghost" disabled={busy} onClick={() => people.part('takeBack', p)} data-testid="community-person-takeback">Take back</Button>}
              {p.relation === 'connected' && <Button size="sm" disabled={busy} onClick={() => people.message(p)} data-testid="community-person-message">Message</Button>}
              {p.relation === 'connected' && partingOffered('remove', onPhone) && <Button size="sm" variant="outline" disabled={busy} onClick={() => people.part('remove', p)} data-testid="community-person-remove">Remove connection</Button>}
              <Button size="sm" variant="ghost" className="ml-auto text-muted-foreground" disabled={busy} onClick={() => people.part('block', p)} data-testid="community-person-block">Block</Button>
            </div>
          )}
          {p.about && section('About', <p className="whitespace-pre-wrap break-words text-sm" data-testid="community-person-about">{p.about}</p>)}
          {p.skills.length > 0 && section('Skills', <div className="flex flex-wrap gap-1.5" data-testid="community-person-skills">{p.skills.map((s) => <Badge key={s} variant="secondary">{s}</Badge>)}</div>)}
          {p.links.length > 0 && section('Links', (
            <ul className="grid gap-1 text-sm" data-testid="community-person-links">
              {p.links.map((l) => <li key={l} className="break-all">{isWebLink(l) ? <a className="text-primary underline-offset-2 hover:underline" href={l} target="_blank" rel="noreferrer noopener">{l}</a> : l}</li>)}
            </ul>
          ))}
          {!p.about && p.skills.length === 0 && p.links.length === 0 && <p className="mt-5 text-sm text-muted-foreground">Nothing more is shown here.</p>}
          {/* a phone does not read or take public templates */}
          {offered('publicTemplates', onPhone) && <PersonListings handle={p.handle} own={p.relation === 'self'} />}
          <PersonPosts handle={p.handle} onOpenPerson={people.show} />
          {p.relation !== 'self' && (
            <p className="mt-5 border-t border-border pt-3">
              <button type="button" className={reportLink} onClick={() => reporting.report({ kind: 'account', ref: p.handle, name: p.name })} data-testid="person-report">Report this person</button>
            </p>
          )}
        </Panel>
      )}
      {reporting.dialog}
    </div>
  )
}

/* ------------------------------------------------------------------ the Connections tab */

const linkButton = 'shrink-0 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:opacity-50'

function Section({ title, count, empty, children }: { title: string; count: number; empty: string; children: ReactNode }) {
  return (
    <section className="mb-6">
      <h2 className="mb-2 text-sm font-semibold">{title}{count > 0 && <span className="ml-1.5 font-normal text-muted-foreground">{count}</span>}</h2>
      {count === 0 ? <p className="text-sm text-muted-foreground">{empty}</p> : <Panel className="divide-y divide-border">{children}</Panel>}
    </section>
  )
}

export function ConnectionsTab({ people }: { people: People }) {
  const { lists, listsError, busy } = people
  const onPhone = useOnPhone()
  if (!lists) {
    return listsError
      ? <div><p className="text-sm text-destructive" role="alert" data-testid="community-lists-error">{listsError}</p><Button size="sm" variant="outline" className="mt-3" onClick={people.reloadLists}>Try again</Button></div>
      : <Spinner />
  }
  return (
    <div data-testid="community-connections">
      {listsError && <p className="mb-3 text-sm text-destructive" role="alert" data-testid="community-lists-error">{listsError}</p>}
      <Section title="Requests to you" count={lists.incoming.length} empty="No requests are waiting for you.">
        {lists.incoming.map((p) => (
          <div key={p.handle} className="flex flex-wrap items-start gap-3 px-4 py-3" data-testid={`community-incoming-${p.handle}`}>
            <PersonLine person={p} people={people} extra={p.note ? <div className="mt-2 whitespace-pre-wrap break-words rounded-md bg-muted px-3 py-2 text-sm">{p.note}</div> : undefined} />
            <div className="flex shrink-0 gap-2">
              <Button size="sm" disabled={busy === p.handle} onClick={() => people.accept(p)} data-testid={`community-accept-${p.handle}`}>Accept</Button>
              <Button size="sm" variant="outline" disabled={busy === p.handle} title="The request disappears. The sender is not told." onClick={() => people.ignore(p)} data-testid={`community-ignore-${p.handle}`}>Ignore</Button>
            </div>
          </div>
        ))}
      </Section>
      <Section title="Your connections" count={lists.connections.length} empty="No connections yet. Find people and ask to connect.">
        {lists.connections.map((p) => (
          <div key={p.handle} className="flex items-start gap-3 px-4 py-3" data-testid={`community-connection-${p.handle}`}>
            <PersonLine person={p} people={people} extra={dayText(p.since) ? <div className="mt-0.5 text-xs text-muted-foreground">Connected since {dayText(p.since)}</div> : undefined} />
            <Button size="sm" variant="outline" disabled={busy === p.handle} onClick={() => people.message(p)} data-testid={`community-message-${p.handle}`}>Message</Button>
            {partingOffered('remove', onPhone) && <button type="button" className={linkButton} disabled={busy === p.handle} onClick={() => people.part('remove', p)} data-testid={`community-remove-${p.handle}`}>Remove</button>}
          </div>
        ))}
      </Section>
      <Section title="Requests you sent" count={lists.outgoing.length} empty="No request of yours is waiting for an answer.">
        {lists.outgoing.map((p) => (
          <div key={p.handle} className="flex items-start gap-3 px-4 py-3" data-testid={`community-outgoing-${p.handle}`}>
            <PersonLine person={p} people={people} extra={dayText(p.at) ? <div className="mt-0.5 text-xs text-muted-foreground">Sent {dayText(p.at)}</div> : undefined} />
            {partingOffered('takeBack', onPhone) && <button type="button" className={linkButton} disabled={busy === p.handle} onClick={() => people.part('takeBack', p)} data-testid={`community-takeback-${p.handle}`}>Take back</button>}
          </div>
        ))}
      </Section>
      <BlockedPeople people={people} />
    </div>
  )
}

/** folded away until asked for; read when it opens and after every action while it is open */
function BlockedPeople({ people }: { people: People }) {
  const [open, setOpen] = useState(false)
  const [blocked, setBlocked] = useState<BlockedPerson[] | null>(null)
  const [error, setError] = useState('')
  const onPhone = useOnPhone()
  useEffect(() => {
    if (!open) return
    let alive = true
    void fetchBlocked().then((r) => { if (alive) { setBlocked(r.blocked); setError('') } }, (e) => { if (alive) setError(errMsg(e)) })
    return () => { alive = false }
  }, [open, people.stamp])
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="group flex items-center gap-1 text-sm font-semibold outline-none focus-visible:underline" data-testid="community-blocked-toggle">
        <ChevronRight className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" /> Blocked people
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-2">
        <p className="mb-2 text-xs text-muted-foreground">You and a blocked person do not find or see each other. They are not told. {onPhone ? 'You unblock a person on the computer.' : 'Unblocking does not bring a connection back.'}</p>
        {error && <p className="mb-2 text-sm text-destructive" role="alert">{error}</p>}
        {!blocked ? (!error && <Spinner />) : blocked.length === 0 ? <p className="text-sm text-muted-foreground" data-testid="community-blocked-none">You have blocked nobody.</p> : (
          <Panel className="divide-y divide-border">
            {blocked.map((b) => (
              <div key={b.handle} className="flex items-center gap-3 px-4 py-3" data-testid={`community-blocked-${b.handle}`}>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{b.name}</div>
                  <div className="truncate text-xs text-muted-foreground">@{b.handle}{dayText(b.at) && `, blocked ${dayText(b.at)}`}</div>
                </div>
                {offered('unblock', onPhone) && <button type="button" className={linkButton} disabled={people.busy === b.handle} onClick={() => people.unblock(b)} data-testid={`community-unblock-${b.handle}`}>Unblock</button>}
              </div>
            ))}
          </Panel>
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}
