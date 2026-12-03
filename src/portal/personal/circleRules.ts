/**
 * Community (PA Studio), package C4: the rules of the Circles screens as plain functions, with nothing drawn. Who may
 * do what with a member (the server decides; the screen only offers what the server would take), whose name stands on
 * a message of a channel, what the forms accept, and the wording of roles, counts and the questions asked before
 * something is ended.
 */
import type { CircleChannel, CircleCode, CircleFull, CircleLists, CirclePerson, CircleRole, CircleVisibility } from './communityApi'

/* ------------------------------------------------------------------ who may do what */

export type PersonAction = 'makeAdmin' | 'makeMember' | 'remove' | 'ban' | 'handOver'

/**
 * What I may do with one member. Nothing with myself or with the owner. The owner: make or unmake an admin, remove,
 * ban, hand the Circle over. An admin: remove or ban a plain member. A member: nothing.
 */
export function personActions(me: { role: CircleRole }, person: { id: string; role: CircleRole }, myId: string): PersonAction[] {
  if (person.id === myId || person.role === 'owner') return []
  if (me.role === 'owner') return [person.role === 'admin' ? 'makeMember' : 'makeAdmin', 'remove', 'ban', 'handOver']
  if (me.role === 'admin' && person.role === 'member') return ['remove', 'ban']
  return []
}
/** admins and the owner change the settings, the channels and who is in */
export const canManage = (me: { role: CircleRole }): boolean => me.role === 'owner' || me.role === 'admin'

export const ACTION_LABEL: Record<PersonAction, string> = { makeAdmin: 'Make admin', makeMember: 'Make member', remove: 'Remove', ban: 'Ban', handOver: 'Hand over the Circle' }
/** what the page asks before one of these, and what it honestly says will happen; null: done without asking */
export function actionWords(action: PersonAction, who: { handle: string; name: string }, circle: string): { title: string; sentence: string; confirm: string } | null {
  if (action === 'remove') return { title: `Remove ${who.name} from ${circle}?`, sentence: `@${who.handle} is out of every channel at once and reads nothing that is written from now on. They can be invited again.`, confirm: 'Remove' }
  if (action === 'ban') return { title: `Ban ${who.name} from ${circle}?`, sentence: `@${who.handle} is out of every channel at once and cannot come back, by invitation or by asking, until the ban is lifted.`, confirm: 'Ban' }
  if (action === 'handOver') return { title: `Hand ${circle} over to ${who.name}?`, sentence: `@${who.handle} becomes the owner and you become an admin. Only the new owner can hand it back.`, confirm: 'Hand over' }
  return null
}

/* ------------------------------------------------------------------ names and wording */

export const LEFT_NAME = 'Somebody who left'
/** the name on a message of a channel: the member who wrote it, or somebody who is no longer in the Circle */
export const senderName = (people: { id: string; name: string }[], sender: string | undefined): string => people.find((p) => p.id === sender)?.name || LEFT_NAME

export const VISIBILITY_WORD: Record<CircleVisibility, string> = { private: 'Private', listed: 'Listed' }
export const ROLE_WORD: Record<CircleRole, string> = { owner: 'Owner', admin: 'Admin', member: 'Member' }
export const peopleText = (n: number): string => `${n} ${n === 1 ? 'person' : 'people'}`
/** "3 of 50 people" */
export const peopleOf = (members: number, limit: number): string => `${members} of ${limit} people`
/** what the Circles tab counts: invitations to me and unread messages in my Circles */
export const circlesBadge = (lists: CircleLists | null): number => (lists ? lists.invitations.length + lists.circles.reduce((n, c) => n + Math.max(0, c.unread || 0), 0) : 0)

/* ------------------------------------------------------------------ channels */

/** channels in use first, archived ones after them; otherwise as the server orders them */
export const sortChannels = (channels: CircleChannel[]): CircleChannel[] => [...channels.filter((c) => !c.archived), ...channels.filter((c) => c.archived)]
/** the line in place of the composer where I cannot write; '' where I can. An archived Circle is read only in every channel. */
export function channelNote(c: Pick<CircleChannel, 'open' | 'archived' | 'post'>, circleArchived = false): string {
  if (circleArchived) return CIRCLE_ARCHIVED_NOTE
  if (c.archived) return 'This channel is archived.'
  if (c.open) return ''
  return c.post === 'admins' ? 'Only admins write here.' : 'Nothing can be written here right now.'
}
/** the channel that is shown when a Circle opens: the first one in use; null when there is none at all */
export const firstChannel = (channels: CircleChannel[]): CircleChannel | null => sortChannels(channels)[0] ?? null

/** a tasks channel takes tasks only, and shows as a task list first */
export const isTasksChannel = (c: Pick<CircleChannel, 'type'>): boolean => c.type === 'tasks'
/** in place of the composer of a tasks channel I may write in: tasks are given from the list above it */
export const TASKS_ONLY_NOTE = 'This channel takes tasks only. Give a task with the button above.'

/* ------------------------------------------------------------------ archiving the whole Circle */

export const ARCHIVED_WORD = 'Archived'
export const CIRCLE_ARCHIVED_NOTE = 'This Circle is archived. It can be read, and nothing new is written.'
/** what the page asks before the owner archives the Circle or brings it back, and what it honestly says will happen */
export function archiveWords(circle: string, archived: boolean): { title: string; sentence: string; confirm: string } {
  return archived
    ? { title: `Bring ${circle} back?`, sentence: 'People write in its channels again, and can be invited and join again.', confirm: 'Bring back' }
    : { title: `Archive ${circle}?`, sentence: 'Every channel becomes read only. Nobody is invited and nobody joins. The members can still read everything, and can leave. You can bring the Circle back at any time.', confirm: 'Archive' }
}

/* ------------------------------------------------------------------ invitation codes */

export const CODE_DAYS_DEFAULT = 7
export const CODE_DAYS_MAX = 30
export const CODE_USES_DEFAULT = 25
export const CODE_USES_MAX = 100
/** the letters and digits of a code: no I, L, O, 0 or 1, so it can be read out and typed by hand */
const CODE_RE = /^[A-HJKMNP-Z2-9]{20}$/
/** a code as it is sent: capitals, without the spaces and hyphens it was written with */
export const tidyCode = (typed: string): string => typed.toUpperCase().replace(/[\s-]+/g, '')
/** what stops joining with a code; '' when it can be tried (whether it is a good one, only the server knows) */
export function codeProblem(typed: string): string {
  const c = tidyCode(typed)
  if (!c) return 'Type the code you were given.'
  return CODE_RE.test(c) ? '' : 'A code is 20 letters and digits, written in four groups of five. Check what you typed.'
}
/** what stops making a code; '' when the form can go */
export function newCodeProblem(days: number, uses: number): string {
  if (!Number.isInteger(days) || days < 1 || days > CODE_DAYS_MAX) return `A code lasts 1 to ${CODE_DAYS_MAX} days.`
  return !Number.isInteger(uses) || uses < 1 || uses > CODE_USES_MAX ? `A code is for 1 to ${CODE_USES_MAX} people.` : ''
}
/** "Used by 3 of 25 people" */
export const codeUse = (c: Pick<CircleCode, 'uses' | 'used'>): string => `Used by ${c.used} of ${c.uses} ${c.uses === 1 ? 'person' : 'people'}`
/** what is said after a code was taken */
export const joinedWords = (name: string, state: 'member' | 'requested'): string => (state === 'member' ? `You are in ${name}.` : `You asked to join ${name}. An admin has to let you in.`)

/* ------------------------------------------------------------------ the forms */

export const CIRCLE_NAME_MIN = 2
export const CIRCLE_NAME_MAX = 60
export const CIRCLE_ABOUT_MAX = 300
export const CHANNEL_MAX = 30
export const CHANNEL_RE = /^[a-z0-9-]{1,30}$/
/** what stops making or saving a Circle; '' when the form can go */
export function circleProblem(name: string, about: string): string {
  const n = name.trim().length
  if (n < CIRCLE_NAME_MIN) return 'Type a name for the Circle.'
  if (n > CIRCLE_NAME_MAX) return `A name is at most ${CIRCLE_NAME_MAX} characters.`
  return about.trim().length > CIRCLE_ABOUT_MAX ? `The description is at most ${CIRCLE_ABOUT_MAX} characters.` : ''
}
/** a channel name as the person types it: small letters, - for a space, nothing in front */
export const tidyChannel = (v: string): string => v.replace(/^[#\s]+/, '').toLowerCase().replace(/[\s_]+/g, '-').slice(0, CHANNEL_MAX)
export const channelProblem = (name: string): string => (CHANNEL_RE.test(name) ? '' : `A channel name is 1 to ${CHANNEL_MAX} characters: small letters, digits and -`)

/* ------------------------------------------------------------------ inviting */

/** my connections who can be invited: not in the Circle, and (as far as I am shown it) not invited or banned already */
export function invitable<T extends { handle: string }>(connections: T[], circle: Pick<CircleFull, 'people' | 'invited' | 'banned'>): T[] {
  const taken = new Set([...circle.people, ...(circle.invited ?? []), ...(circle.banned ?? [])].map((p: CirclePerson) => p.handle))
  return connections.filter((c) => !taken.has(c.handle))
}
