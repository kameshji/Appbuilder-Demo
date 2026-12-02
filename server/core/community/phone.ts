/**
 * PA Studio, the community on a paired phone, package C7 part 1 (docs/plan/personal-community-spec.md section 10).
 * A paired phone uses the community through the computer's own pages while it reaches the computer: it reads and
 * answers. What changes the account, a Circle or what is shared stays on the computer. The screens hide those things
 * on a phone; this is the rule itself, on the server, whatever a screen shows.
 *
 * A phone MAY: see the account and the notices; find people, see a profile, ask to connect, accept or ignore, block;
 * read and write messages (direct and in channels), mark them read, delete its own; give a task and say how a task
 * stands; see its Circles, accept or decline an invitation, leave a Circle; read the feed, post, like, comment, delete
 * its own comment; see pictures; report.
 * A phone MAY NOT: join or leave the community, change the profile or the photo, make or change a Circle or its
 * people and channels, share or take a template, make anything public or take it down, unblock, end a connection.
 */
import { HttpError } from '../contracts.ts'
import type { UserContext } from '../contracts.ts'

export const COMMUNITY_PHONE_MESSAGE = 'On the phone you read and answer. This is done on the computer.'
const PREFIX = '/personal/community'

/** what a phone may call, as "METHOD pattern" below /personal/community (the router's own patterns) */
const PHONE_MAY: ReadonlySet<string> = new Set([
  'GET ', 'POST /check',
  'GET /people', 'GET /people/:handle', 'GET /connections', 'POST /connections', 'POST /connections/accept', 'POST /connections/ignore', 'GET /blocks', 'POST /blocks',
  'GET /conversations', 'POST /conversations', 'GET /conversations/:id/messages', 'POST /conversations/:id/messages', 'POST /conversations/:id/read',
  'POST /conversations/:id/messages/:seq/delete', 'POST /conversations/:id/messages/:seq/status', 'POST /conversations/:id/tasks', 'GET /tasks',
  'GET /circles', 'GET /circles/:id', 'POST /circles/:id/:action',
  'GET /feed', 'GET /posts', 'POST /posts', 'GET /posts/:id', 'POST /posts/:id/:action', 'POST /comments/:id/delete', 'GET /pictures/:id', 'POST /reports',
])
/** of the Circle actions, the ones about the person themself */
const CIRCLE_ACTIONS = new Set(['accept', 'decline', 'leave'])

/** router.ts, for the session of a paired phone: null = allowed (or not a community route at all) */
export function communityPhoneRefusal(method: string, pattern: string, params: Record<string, string>, user: UserContext | undefined): HttpError | null {
  if (!user?.device || (pattern !== PREFIX && !pattern.startsWith(`${PREFIX}/`))) return null
  const key = `${method} ${pattern.slice(PREFIX.length)}`
  const allowed = PHONE_MAY.has(key) && (key !== 'POST /circles/:id/:action' || CIRCLE_ACTIONS.has(params.action ?? ''))
  return allowed ? null : new HttpError(403, 'denied', COMMUNITY_PHONE_MESSAGE)
}
