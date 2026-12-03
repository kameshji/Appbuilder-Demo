/**
 * Community (PA Studio), package C4: the two parts of a Circle beside its channels. `PeoplePanel`: the members with
 * their role and what the rules let me do with each (circleRules.personActions), inviting one of my own
 * connections, and for admins the requests to join, the open invitations and the banned people. `SettingsPanel`
 * (admins): name, description, private or listed, who may invite, whether joining with a code waits for approval,
 * the invitation codes (made, listed and ended here; a new code is shown once, as text to copy by hand), the channels
 * (add as a conversation or as a tasks channel, rename, announcements, archive), and for the owner archiving the whole
 * Circle and bringing it back. Removing, banning, handing over and archiving are asked about first. What other people
 * wrote is plain text.
 */
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { ClipboardCheck, Megaphone, Plus, UserPlus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { ConfirmDialog, Field, Panel, Segmented, errMsg, useToast } from '../kit'
import type { CircleApply } from './CommunityCircle'
import {
  addChannel, archiveCircle, circlePerson, circleRole, dayText, endCircleCode, makeCircleCode, saveChannel, saveCircle,
  type ChannelType, type CircleChannel, type CircleFull, type CircleInvite, type CirclePerson, type CircleVisibility, type ConnectionLists, type NewCircleCode,
} from './communityApi'
import { offered } from './phoneRules'
import { useOnPhone } from './useOnPhone'
import {
  ACTION_LABEL, CHANNEL_MAX, CIRCLE_ABOUT_MAX, CIRCLE_NAME_MAX, CODE_DAYS_DEFAULT, CODE_DAYS_MAX, CODE_USES_DEFAULT, CODE_USES_MAX, ROLE_WORD, actionWords, archiveWords, canManage,
  channelProblem, circleProblem, codeUse, invitable, isTasksChannel, newCodeProblem, personActions, sortChannels, tidyChannel, type PersonAction,
} from './circleRules'

const linkButton = 'shrink-0 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:opacity-50'

/** private or listed, who may invite, and whether a code lets somebody in at once: the same choices when a Circle is made and in its settings */
export function CircleChoices({ visibility, onVisibility, invite, onInvite, approval, onApproval }: {
  visibility: CircleVisibility; onVisibility(v: CircleVisibility): void; invite: CircleInvite; onInvite(v: CircleInvite): void; approval: boolean; onApproval(v: boolean): void
}) {
  return (
    <>
      <Field label="Who finds it" hint={visibility === 'listed' ? 'Anybody finds it by its name and can ask to join. What is written stays with the members.' : 'Nobody finds it. People come in by invitation only.'}>
        <Segmented label="Who finds it" value={visibility} onChange={onVisibility} options={[{ value: 'private', label: 'Private' }, { value: 'listed', label: 'Listed' }]} />
      </Field>
      <Field label="Who may invite" hint="An invitation goes to one of the inviting person's own connections.">
        <Segmented label="Who may invite" value={invite} onChange={onInvite} options={[{ value: 'admins', label: 'Admins' }, { value: 'members', label: 'Every member' }]} />
      </Field>
      <Field label="Joining with a code" hint={approval ? 'Whoever types an invitation code asks to join. An admin lets them in.' : 'Whoever types an invitation code is a member at once.'}>
        <Segmented label="Joining with a code" value={approval ? 'approval' : 'open'} onChange={(v) => onApproval(v === 'approval')} options={[{ value: 'open', label: 'At once' }, { value: 'approval', label: 'After approval' }]} />
      </Field>
    </>
  )
}

function Group({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <section className="mb-6">
      <h3 className="mb-2 text-sm font-semibold">{title}<span className="ml-1.5 font-normal text-muted-foreground">{count}</span></h3>
      <Panel className="divide-y divide-border">{children}</Panel>
    </section>
  )
}

function Who({ person: p, extra }: { person: { handle: string; name: string; headline?: string }; extra?: ReactNode }) {
  return (
    <div className="min-w-0 flex-1">
      <div className="flex items-center gap-2"><span className="truncate text-sm font-medium">{p.name}</span>{extra}</div>
      <div className="truncate text-xs text-muted-foreground">@{p.handle}</div>
      {p.headline && <div className="mt-0.5 text-sm">{p.headline}</div>}
    </div>
  )
}

/* ------------------------------------------------------------------ people */

export function PeoplePanel({ circle, myId, connections, busy, apply }: { circle: CircleFull; myId: string; connections: ConnectionLists['connections'] | null; busy: boolean; apply: CircleApply }) {
  const { fail } = useToast()
  const [inviting, setInviting] = useState(false)
  const [asking, setAsking] = useState<{ action: PersonAction; who: CirclePerson } | null>(null)
  const id = circle.id
  // on a phone the people are listed; inviting, the requests and what is done with a member stay on the computer
  const acts = offered('circlePeople', useOnPhone())
  const manages = canManage(circle.me) && acts
  const run = (work: () => Promise<{ circle: CircleFull }>, done: string) => { void apply(work, done).catch(fail) }
  const does = (action: PersonAction, who: CirclePerson): Promise<void> => {
    if (action === 'makeAdmin') return apply(() => circleRole(id, who.handle, 'admin'), `${who.name} is an admin now.`)
    if (action === 'makeMember') return apply(() => circleRole(id, who.handle, 'member'), `${who.name} is a member again.`)
    if (action === 'remove') return apply(() => circlePerson(id, 'remove', who.handle), `${who.name} is removed.`)
    if (action === 'ban') return apply(() => circlePerson(id, 'ban', who.handle), `${who.name} is banned.`)
    return apply(() => circlePerson(id, 'owner', who.handle), `${who.name} is the owner now.`)
  }
  const press = (action: PersonAction, who: CirclePerson) => { if (actionWords(action, who, circle.name)) setAsking({ action, who }); else void does(action, who).catch(fail) }
  const words = asking ? actionWords(asking.action, asking.who, circle.name) : null
  const free = connections ? invitable(connections, circle) : []
  const requested = manages ? circle.requested ?? [] : []
  const invited = manages ? circle.invited ?? [] : []
  const banned = manages ? circle.banned ?? [] : []

  return (
    <div data-testid="circle-people">
      {!acts && (circle.me.canInvite || canManage(circle.me)) && <p className="mb-4 text-xs text-muted-foreground" data-testid="circle-people-on-computer">You invite people and look after the members on the computer.</p>}
      {acts && circle.me.canInvite && (
        <section className="mb-6">
          {!inviting ? <Button size="sm" variant="outline" disabled={busy} onClick={() => setInviting(true)} data-testid="circle-invite"><UserPlus /> Invite</Button> : (
            <div data-testid="circle-invite-list">
              <div className="mb-2 flex items-center gap-2">
                <h3 className="flex-1 text-sm font-semibold">Invite one of your connections</h3>
                <button type="button" className={linkButton} onClick={() => setInviting(false)}>Close</button>
              </div>
              {circle.members >= circle.memberLimit && <p className="mb-2 text-xs text-muted-foreground">This Circle is full: {circle.memberLimit} people.</p>}
              {manages && !circle.archived && <p className="mb-2 text-xs text-muted-foreground">Somebody who is not your connection can join with an invitation code. You make one in Settings.</p>}
              {!connections ? <Spinner />
                : free.length === 0 ? <p className="text-sm text-muted-foreground" data-testid="circle-invite-none">{connections.length === 0 ? 'You have no connections yet. An invitation goes to a connection.' : 'All your connections are in this Circle or invited already.'}</p>
                  : (
                    <Panel className="divide-y divide-border">
                      {free.map((p) => (
                        <div key={p.handle} className="flex items-start gap-3 px-4 py-3" data-testid={`circle-invitable-${p.handle}`}>
                          <Who person={p} />
                          <Button size="sm" disabled={busy} onClick={() => run(() => circlePerson(id, 'invite', p.handle), `${p.name} is invited.`)} data-testid={`circle-invite-${p.handle}`}>Invite</Button>
                        </div>
                      ))}
                    </Panel>
                  )}
            </div>
          )}
        </section>
      )}

      {requested.length > 0 && (
        <Group title="Requests to join" count={requested.length}>
          {requested.map((p) => (
            <div key={p.handle} className="flex flex-wrap items-start gap-3 px-4 py-3" data-testid={`circle-requested-${p.handle}`}>
              <Who person={p} />
              <div className="flex shrink-0 gap-2">
                <Button size="sm" disabled={busy} onClick={() => run(() => circlePerson(id, 'approve', p.handle), `${p.name} is in.`)} data-testid={`circle-approve-${p.handle}`}>Approve</Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => run(() => circlePerson(id, 'reject', p.handle), 'Request rejected.')} data-testid={`circle-reject-${p.handle}`}>Reject</Button>
              </div>
            </div>
          ))}
        </Group>
      )}

      <Group title="Members" count={circle.people.length}>
        {circle.people.map((p) => {
          const actions = acts ? personActions(circle.me, p, myId) : []
          return (
            <div key={p.id} className="px-4 py-3" data-testid={`circle-member-${p.handle}`}>
              <div className="flex items-start gap-3">
                <Who person={p} extra={<>{p.role !== 'member' && <Badge variant="secondary">{ROLE_WORD[p.role] ?? p.role}</Badge>}{p.id === myId && <span className="text-xs text-muted-foreground">You</span>}</>} />
                {dayText(p.since) && <span className="shrink-0 text-xs text-muted-foreground">since {dayText(p.since)}</span>}
              </div>
              {actions.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
                  {actions.map((a) => <button key={a} type="button" className={linkButton} disabled={busy} onClick={() => press(a, p)} data-testid={`circle-${a}-${p.handle}`}>{ACTION_LABEL[a]}</button>)}
                </div>
              )}
            </div>
          )
        })}
      </Group>
      {circle.me.role === 'owner' && <p className="-mt-4 mb-6 text-xs text-muted-foreground">{acts ? 'The owner cannot leave. Hand the Circle over first, or delete it.' : 'The owner cannot leave. You hand the Circle over, or delete it, on the computer.'}</p>}

      {invited.length > 0 && (
        <Group title="Invited" count={invited.length}>
          {invited.map((p) => (
            <div key={p.handle} className="flex items-start gap-3 px-4 py-3" data-testid={`circle-invited-${p.handle}`}>
              <Who person={p} />
              <button type="button" className={linkButton} disabled={busy} onClick={() => run(() => circlePerson(id, 'reject', p.handle), 'Invitation cancelled.')} data-testid={`circle-cancel-${p.handle}`}>Cancel</button>
            </div>
          ))}
        </Group>
      )}
      {banned.length > 0 && (
        <Group title="Banned" count={banned.length}>
          {banned.map((p) => (
            <div key={p.handle} className="flex items-start gap-3 px-4 py-3" data-testid={`circle-banned-${p.handle}`}>
              <Who person={p} />
              <button type="button" className={linkButton} disabled={busy} onClick={() => run(() => circlePerson(id, 'unban', p.handle), `The ban on ${p.name} is lifted.`)} data-testid={`circle-unban-${p.handle}`}>Lift ban</button>
            </div>
          ))}
        </Group>
      )}

      <ConfirmDialog
        open={asking !== null} onOpenChange={(o) => { if (!o) setAsking(null) }} title={words?.title ?? ''} confirmLabel={words?.confirm ?? 'OK'}
        description={<p>{words?.sentence}</p>}
        onConfirm={async () => { if (asking) await does(asking.action, asking.who) }}
      />
    </div>
  )
}

/* ------------------------------------------------------------------ settings */

export function SettingsPanel({ circle, busy, apply }: { circle: CircleFull; busy: boolean; apply: CircleApply }) {
  const id = circle.id
  const [name, setName] = useState(circle.name)
  const [about, setAbout] = useState(circle.about)
  const [visibility, setVisibility] = useState<CircleVisibility>(circle.visibility)
  const [invite, setInvite] = useState<CircleInvite>(circle.invite)
  const [approval, setApproval] = useState(circle.approval === true)
  const [error, setError] = useState('')
  // what somebody else saved shows up here, unless I am changing it myself
  const [touched, setTouched] = useState(false)
  useEffect(() => {
    if (touched) return
    setName(circle.name); setAbout(circle.about); setVisibility(circle.visibility); setInvite(circle.invite); setApproval(circle.approval === true)
  }, [touched, circle.name, circle.about, circle.visibility, circle.invite, circle.approval])
  const edit = <T,>(set: (v: T) => void) => (v: T) => { setTouched(true); set(v) }

  const save = async (e: FormEvent) => {
    e.preventDefault()
    const p = circleProblem(name, about)
    if (p) { setError(p); return }
    setError('')
    try {
      await apply(() => saveCircle(id, { name: name.trim(), about: about.trim(), visibility, invite, approval }), 'Saved.')
      setTouched(false)
    } catch (err) {
      setError(errMsg(err))
    }
  }

  return (
    <div data-testid="circle-settings">
      <Panel className="mb-6 p-4">
        <form onSubmit={(e) => void save(e)} className="grid gap-4" autoComplete="off">
          <Field label="Name" htmlFor="cs-name"><Input id="cs-name" value={name} maxLength={CIRCLE_NAME_MAX} onChange={(e) => edit(setName)(e.target.value)} data-testid="circle-settings-name" /></Field>
          <Field label="Description" htmlFor="cs-about" hint={`${about.length} of ${CIRCLE_ABOUT_MAX} characters.`}>
            <Textarea id="cs-about" rows={2} value={about} maxLength={CIRCLE_ABOUT_MAX} onChange={(e) => edit(setAbout)(e.target.value)} data-testid="circle-settings-about" />
          </Field>
          <CircleChoices visibility={visibility} onVisibility={edit(setVisibility)} invite={invite} onInvite={edit(setInvite)} approval={approval} onApproval={edit(setApproval)} />
          {error && <p className="text-sm text-destructive" role="alert" data-testid="circle-settings-error">{error}</p>}
          <Button type="submit" className="justify-self-start" disabled={busy || !touched} data-testid="circle-settings-save">Save</Button>
        </form>
      </Panel>

      <CodesPanel circle={circle} busy={busy} apply={apply} />

      <h3 className="mb-2 text-sm font-semibold">Channels<span className="ml-1.5 font-normal text-muted-foreground">{circle.channels.length}</span></h3>
      {circle.channels.length > 0 && (
        <Panel className="mb-3 divide-y divide-border">
          {sortChannels(circle.channels).map((c) => <ChannelRow key={c.id} channel={c} busy={busy} onSave={(change, done) => apply(() => saveChannel(id, c.id, change), done)} />)}
        </Panel>
      )}
      <NewChannel busy={busy} onAdd={(n, post, type) => apply(() => addChannel(id, n, post, type), `# ${n} is added.`)} />
      <p className="mt-3 text-xs text-muted-foreground">In an announcements channel only admins write; everybody reads. A tasks channel takes tasks only and shows as a task list; that is chosen when the channel is made. An archived channel can still be read, and nothing new is written there.</p>

      {circle.me.role === 'owner' && <ArchiveCircle circle={circle} busy={busy} apply={apply} />}
    </div>
  )
}

/** the owner archives the whole Circle, or brings it back */
function ArchiveCircle({ circle, busy, apply }: { circle: CircleFull; busy: boolean; apply: CircleApply }) {
  const [asking, setAsking] = useState(false)
  const archived = circle.archived === true
  const words = archiveWords(circle.name, archived)
  return (
    <section className="mt-6" data-testid="circle-archive">
      <h3 className="mb-2 text-sm font-semibold">Archive</h3>
      <p className="mb-2 text-sm text-muted-foreground">{archived ? 'This Circle is archived: every channel is read only, and nobody is invited or joins.' : 'An archived Circle is read only: nothing is written in any channel, and nobody is invited or joins. The members can still read and leave.'}</p>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => setAsking(true)} data-testid="circle-archive-toggle">{archived ? 'Bring the Circle back' : 'Archive the Circle'}</Button>
      <ConfirmDialog
        open={asking} onOpenChange={(o) => { if (!o) setAsking(false) }} title={words.title} confirmLabel={words.confirm} description={<p>{words.sentence}</p>}
        onConfirm={async () => { await apply(() => archiveCircle(circle.id, !archived), archived ? `${circle.name} is in use again.` : `${circle.name} is archived.`) }}
      />
    </section>
  )
}

/**
 * Invitation codes: an admin makes one (how many days, how many people), sees the open ones and ends one. The server
 * keeps only a hash, so the code is shown this once, in a field to copy from by hand; it is typed under "Join with a
 * code" on the Circles tab. It is a code and not a web link: there is no public web page.
 */
function CodesPanel({ circle, busy, apply }: { circle: CircleFull; busy: boolean; apply: CircleApply }) {
  const { fail } = useToast()
  const [days, setDays] = useState(String(CODE_DAYS_DEFAULT))
  const [uses, setUses] = useState(String(CODE_USES_DEFAULT))
  const [made, setMade] = useState<NewCircleCode | null>(null)
  const [error, setError] = useState('')
  const codes = circle.codes ?? []
  const make = async (e: FormEvent) => {
    e.preventDefault()
    const [d, u] = [Number(days), Number(uses)]
    const p = newCodeProblem(d, u)
    if (p) { setError(p); return }
    setError('')
    try {
      await apply(async () => {
        const r = await makeCircleCode(circle.id, d, u)
        setMade(r.code)
        return r
      }, 'The code is ready.')
    } catch (err) {
      setError(errMsg(err))
    }
  }
  return (
    <section className="mb-6" data-testid="circle-codes">
      <h3 className="mb-2 text-sm font-semibold">Invitation codes<span className="ml-1.5 font-normal text-muted-foreground">{codes.length}</span></h3>
      <p className="mb-3 text-sm text-muted-foreground">Somebody who has a code joins without being your connection: they type it under "Join with a code" on their Circles tab. {circle.approval ? 'They ask to join, and an admin lets them in.' : 'They are a member at once.'}</p>
      {made && (
        <Panel className="mb-3 p-4" data-testid="circle-code-made">
          <Field label="The new code" htmlFor="cs-code-value" hint={`Shown this once: it is not kept in a form anybody can read. Copy it by hand and give it to the people you want in. It ends on ${dayText(made.expiresAt)} or after ${made.uses} ${made.uses === 1 ? 'person' : 'people'}.`}>
            <Input id="cs-code-value" readOnly value={made.code} spellCheck={false} className="max-w-72 font-mono" onFocus={(e) => e.currentTarget.select()} data-testid="circle-code-value" />
          </Field>
          <Button type="button" size="sm" variant="outline" className="mt-3" onClick={() => setMade(null)} data-testid="circle-code-hide">I have copied it</Button>
        </Panel>
      )}
      {codes.length > 0 && (
        <Panel className="mb-3 divide-y divide-border">
          {codes.map((c) => (
            <div key={c.id} className="flex items-start gap-3 px-4 py-3" data-testid={`circle-code-${c.id}`}>
              <div className="min-w-0 flex-1 text-sm">
                <div>Ends {dayText(c.expiresAt)}. {codeUse(c)}.</div>
                <div className="text-xs text-muted-foreground">Made {dayText(c.createdAt)}{c.by ? ` by ${c.by.name} (@${c.by.handle})` : ''}</div>
              </div>
              <button type="button" className={linkButton} disabled={busy} onClick={() => { void apply(() => endCircleCode(circle.id, c.id), 'The code is ended.').then(() => { if (made?.id === c.id) setMade(null) }, fail) }} data-testid={`circle-code-end-${c.id}`}>End</button>
            </div>
          ))}
        </Panel>
      )}
      {circle.archived ? <p className="text-xs text-muted-foreground" data-testid="circle-codes-archived">This Circle is archived, so no code can be made and nobody joins with one.</p> : (
        <form onSubmit={(e) => void make(e)} className="flex flex-wrap items-end gap-x-3 gap-y-2" data-testid="circle-code-new" autoComplete="off">
          <Field label="Days it lasts" htmlFor="cs-code-days"><Input id="cs-code-days" type="number" min={1} max={CODE_DAYS_MAX} className="w-24" value={days} onChange={(e) => setDays(e.target.value)} data-testid="circle-code-days" /></Field>
          <Field label="People it is for" htmlFor="cs-code-uses"><Input id="cs-code-uses" type="number" min={1} max={CODE_USES_MAX} className="w-24" value={uses} onChange={(e) => setUses(e.target.value)} data-testid="circle-code-uses" /></Field>
          <Button type="submit" variant="outline" disabled={busy} data-testid="circle-code-make"><Plus /> Make a code</Button>
          {error && <p className="w-full text-sm text-destructive" role="alert" data-testid="circle-code-error">{error}</p>}
        </form>
      )}
    </section>
  )
}

function ChannelRow({ channel: c, busy, onSave }: { channel: CircleChannel; busy: boolean; onSave(change: { name?: string; post?: CircleChannel['post']; archived?: boolean }, done: string): Promise<void> }) {
  const { fail } = useToast()
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState(c.name)
  const [error, setError] = useState('')
  const rename = async (e: FormEvent) => {
    e.preventDefault()
    const p = channelProblem(name)
    if (p) { setError(p); return }
    if (name === c.name) { setRenaming(false); return }
    setError('')
    try {
      await onSave({ name }, `Renamed to # ${name}.`)
      setRenaming(false)
    } catch (err) {
      setError(errMsg(err))
    }
  }
  return (
    <div className="px-4 py-3" data-testid={`circle-channel-row-${c.id}`}>
      {renaming ? (
        <form onSubmit={(e) => void rename(e)} className="flex flex-wrap items-center gap-2">
          <label htmlFor={`cs-ch-${c.id}`} className="sr-only">New name of # {c.name}</label>
          <Input id={`cs-ch-${c.id}`} value={name} maxLength={CHANNEL_MAX} spellCheck={false} className="h-8 max-w-56" onChange={(e) => setName(tidyChannel(e.target.value))} data-testid={`circle-channel-name-${c.id}`} />
          <Button type="submit" size="sm" disabled={busy}>Save</Button>
          <Button type="button" size="sm" variant="outline" onClick={() => { setRenaming(false); setName(c.name); setError('') }}>Cancel</Button>
          {error && <p className="w-full text-sm text-destructive" role="alert">{error}</p>}
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span className={cn('min-w-0 flex-1 truncate text-sm font-medium', c.archived && 'text-muted-foreground')}># {c.name}{isTasksChannel(c) && <span className="ml-2 text-xs font-normal text-muted-foreground" data-testid={`circle-channel-type-${c.id}`}>tasks</span>}{c.archived && <span className="ml-2 text-xs font-normal">archived</span>}</span>
          <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
            <Switch checked={c.post === 'admins'} disabled={busy || c.archived} onCheckedChange={(on) => void onSave({ post: on ? 'admins' : 'everyone' }, on ? `Only admins write in # ${c.name} now.` : `Everybody writes in # ${c.name} now.`).catch(fail)} data-testid={`circle-channel-post-${c.id}`} />
            <Megaphone className="size-3.5" aria-hidden="true" /> Announcements
          </label>
          <button type="button" className={linkButton} disabled={busy} onClick={() => { setName(c.name); setRenaming(true) }} data-testid={`circle-channel-rename-${c.id}`}>Rename</button>
          <button type="button" className={linkButton} disabled={busy} onClick={() => void onSave({ archived: !c.archived }, c.archived ? `# ${c.name} is in use again.` : `# ${c.name} is archived.`).catch(fail)} data-testid={`circle-channel-archive-${c.id}`}>{c.archived ? 'Unarchive' : 'Archive'}</button>
        </div>
      )}
    </div>
  )
}

function NewChannel({ busy, onAdd }: { busy: boolean; onAdd(name: string, post: CircleChannel['post'], type: ChannelType): Promise<void> }) {
  const [name, setName] = useState('')
  const [announcements, setAnnouncements] = useState(false)
  const [type, setType] = useState<ChannelType>('chat')
  const [error, setError] = useState('')
  const add = async (e: FormEvent) => {
    e.preventDefault()
    const p = channelProblem(name)
    if (p) { setError(p); return }
    setError('')
    try {
      await onAdd(name, announcements ? 'admins' : 'everyone', type)
      setName('')
      setAnnouncements(false)
      setType('chat')
    } catch (err) {
      setError(errMsg(err))
    }
  }
  return (
    <form onSubmit={(e) => void add(e)} className="flex flex-wrap items-center gap-x-3 gap-y-2" data-testid="circle-channel-new" autoComplete="off">
      <label htmlFor="cs-new-channel" className="sr-only">Name of the new channel</label>
      <Input id="cs-new-channel" value={name} maxLength={CHANNEL_MAX} spellCheck={false} placeholder="new-channel" className="max-w-56" onChange={(e) => setName(tidyChannel(e.target.value))} data-testid="circle-channel-new-name" />
      <Segmented label="Type of the channel" size="sm" value={type} onChange={setType} options={[{ value: 'chat', label: 'Conversation' }, { value: 'tasks', label: <span className="inline-flex items-center gap-1" data-testid="circle-channel-new-tasks"><ClipboardCheck className="size-3.5" aria-hidden="true" /> Tasks</span>, title: 'Takes tasks only, and shows as a task list.' }]} />
      <label className="flex items-center gap-1.5 text-xs text-muted-foreground"><Switch checked={announcements} onCheckedChange={setAnnouncements} data-testid="circle-channel-new-post" /> Announcements</label>
      <Button type="submit" variant="outline" disabled={busy || !name} data-testid="circle-channel-new-add"><Plus /> Add channel</Button>
      {error && <p className="w-full text-sm text-destructive" role="alert" data-testid="circle-channel-new-error">{error}</p>}
    </form>
  )
}
