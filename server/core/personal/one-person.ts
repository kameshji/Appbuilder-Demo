/**
 * Appbuilder Personal: one person per install (docs/plan/personal-community-spec.md, package C0).
 *
 * The suite's routes for several people (more users, roles, teams, departments, sharing, invitations, service
 * accounts, the install's own chat, approvals, access lists) stay registered, because the suite uses them, but in
 * Personal every WRITE to them is refused here, in one place, whatever the screens show. Reading stays possible: the
 * lists hold the one person and nothing else, and screens of the suite that read them keep working.
 *
 * The router asks onePersonRefusal() for every request, after the session is known (router.ts).
 * Working with other people comes back through the platform (the gateway), never through these routes.
 */
import { HttpError } from '../contracts.ts'
import { personalFor } from './edition.ts'

export const ONE_PERSON_CODE = 'one_person'
const MESSAGE = 'PA Studio is for one person on this computer. This is not available here.'

/** every write under these is for several people */
export const MANY_PEOPLE_PREFIXES: readonly string[] = [
  '/roles', '/teams', '/departments', '/shares', '/chat', '/approvals', '/auth/invitation', '/identity/service-accounts', '/accounts/access', '/collab/follow',
]
/** single routes for several people (route keys: method and pattern) */
export const MANY_PEOPLE_ROUTES: ReadonlySet<string> = new Set([
  'POST /users', 'POST /users/import', 'DELETE /users/:id',
  'POST /users/:id/invite', 'DELETE /users/:id/invite', 'POST /users/:id/reset-code', 'POST /users/:id/mfa/reset',
  'PUT /environments/:id/access/:user', 'DELETE /environments/:id/access/:user',
  'PUT /connections/:id/access', 'PUT /flows/:id/permissions', 'POST /notes/:id/readers', 'POST /tables/:id/assign-owner',
])
/** routes the one person needs for themself (name, password, own sessions); refused for any other id */
export const SELF_ONLY_ROUTES: ReadonlySet<string> = new Set([
  'PATCH /users/:id', 'POST /users/:id/password', 'DELETE /users/:id/sessions', 'DELETE /users/:id/sessions/:sid',
])

const isWrite = (method: string): boolean => method !== 'GET' && method !== 'HEAD'

/** is this route (method and pattern, without /api/v1) one that only several people need? */
export function manyPeopleRoute(method: string, pattern: string): 'always' | 'self-only' | null {
  if (!isWrite(method)) return null
  const key = `${method} ${pattern}`
  if (SELF_ONLY_ROUTES.has(key)) return 'self-only'
  if (MANY_PEOPLE_ROUTES.has(key)) return 'always'
  return MANY_PEOPLE_PREFIXES.some((p) => pattern === p || pattern.startsWith(p + '/')) ? 'always' : null
}

/** the router's check: Personal and a write for several people -> the error to answer with, else null */
export function onePersonRefusal(services: object, method: string, pattern: string, params: Record<string, string>, userId: string | undefined): HttpError | null {
  const kind = manyPeopleRoute(method, pattern)
  if (!kind || !personalFor(services).personal) return null
  if (kind === 'self-only' && userId !== undefined && params.id === userId) return null
  return new HttpError(403, ONE_PERSON_CODE, MESSAGE)
}
