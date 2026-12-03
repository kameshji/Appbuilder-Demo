/**
 * PA Studio, the community on the computer, package C4: Circles (docs/plan/personal-community-spec.md section 6).
 * The gateway holds the Circle class and decides who may do what (gateway/site/app/circle.php); this file carries
 * the person's calls there as this computer, and looks after the keys: this computer's encryption key is registered
 * before it joins a Circle, and right after joining (or making one) it makes or fetches the key of every channel, so
 * the first message does not wait. A channel is a conversation: reading and writing it are the conversation routes
 * (conversations.ts), with the same sealing.
 * Joining with an invitation code (typed by hand: there is no web link, because there is no public web page) does the
 * same as accepting an invitation: the key first, then the code, then the keys of the channels. The gateway keeps
 * only the hash of a code, so the answer to "code" carries the code once, for the screen to show.
 *
 * Routes (Personal only, after joining the community):
 *   GET  /personal/community/circles                 mine, my invitations, what I asked to join, my limits
 *   GET  /personal/community/circles?q=              listed Circles
 *   POST /personal/community/circles                 { name, about?, visibility?, invite? }
 *   GET  /personal/community/circles/:id             a member: everything; otherwise the card, when it may be seen
 *   POST /personal/community/circles/:id             { name?, about?, visibility?, invite? }
 *   POST /personal/community/circles/:id/:action     delete, invite, accept, decline, request, leave, approve, reject,
 *                                                    remove, ban, unban, role, owner, channels, code { days?, uses? },
 *                                                    endcode { id }, archive, unarchive  (body as the gateway's)
 *   POST /personal/community/circle-code             { code } -> { circle: { id, name }, state: member | requested }  (a phone too)
 *   POST /personal/community/circles/:id/channels/:channel   { name?, post?, archived? }
 */
import { HttpError } from '../contracts.ts'
import type { Ctx, Router } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { GatewayError, type CircleData } from '../cloud/gateway-client.ts'
import { personalFor } from '../personal/edition.ts'
import { asDevice, asOurs, communityAccount } from './index.ts'
import { prepareKeys, registerBoxKey } from './conversations.ts'

const CIRCLE_RE = /^cir_[0-9a-f]{24}$/
const CHANNEL_RE = /^cnv_[0-9a-f]{24}$/
const ACTIONS = new Set(['delete', 'invite', 'accept', 'decline', 'request', 'leave', 'approve', 'reject', 'remove', 'ban', 'unban', 'role', 'owner', 'channels', 'code', 'endcode', 'archive', 'unarchive'])

const channelsOf = (circle: CircleData | undefined): string[] =>
  Array.isArray(circle?.channels) ? (circle.channels as { id?: unknown }[]).map((c) => c.id).filter((x): x is string => typeof x === 'string') : []

export function circleRoutes(router: Router, services: CoreServices): void {
  const opts = { auth: 'user', noEnvironment: true } as const
  const guarded = <T>(fn: (ctx: Ctx) => Promise<T>) => async (ctx: Ctx): Promise<T> => {
    if (!personalFor(services).personal) throw new HttpError(404, 'not-found', 'Unknown API route.')
    if (!communityAccount(services)) throw new HttpError(403, 'community_not_joined', 'The community is off until you join it.')
    try {
      return await fn(ctx)
    } catch (e) {
      // what only Circles answer
      if (e instanceof GatewayError && e.code === 'bad_code') throw new HttpError(404, 'not-found', e.message, 'code')
      if (e instanceof GatewayError && e.code === 'archived') throw new HttpError(409, 'conflict', e.message)
      return asOurs(e)
    }
  }
  const idOf = (ctx: Ctx): string => {
    if (!CIRCLE_RE.test(ctx.params.id ?? '')) throw new HttpError(404, 'not-found', 'There is no such Circle.')
    return ctx.params.id!
  }
  const bodyOf = (ctx: Ctx): Record<string, unknown> => (ctx.body && typeof ctx.body === 'object' && !Array.isArray(ctx.body) ? ctx.body as Record<string, unknown> : {})

  router.add('GET', '/personal/community/circles', guarded(async (ctx) => {
    const q = ctx.query.get('q')
    return asDevice(services, (d) => d.client.pfCircles(q === null ? undefined : q.slice(0, 60)))
  }), opts)

  router.add('POST', '/personal/community/circles', guarded(async (ctx) => asDevice(services, async (d) => {
    await registerBoxKey(services, d)
    const made = await d.client.pfCircleCreate(bodyOf(ctx))
    await prepareKeys(services, d, channelsOf(made.circle))
    return made
  })), opts)

  router.add('POST', '/personal/community/circle-code', guarded(async (ctx) => {
    const typed = bodyOf(ctx).code
    if (typeof typed !== 'string' || !typed.trim() || typed.length > 60) throw new HttpError(400, 'invalid', 'Type the code you were given.', 'code')
    return asDevice(services, async (d) => {
      // others seal a channel's key for this computer's encryption key: it must be there before this computer is in
      await registerBoxKey(services, d)
      const out = await d.client.pfDo<{ circle: { id: string; name: string }; state: 'member' | 'requested' }>('POST', '/v1/pf/circles/join', { code: typed })
      if (out.state === 'member') await prepareKeys(services, d, channelsOf((await d.client.pfCircle(out.circle.id)).circle))
      return out
    })
  }), opts)

  router.add('GET', '/personal/community/circles/:id', guarded(async (ctx) => {
    const id = idOf(ctx)
    return asDevice(services, (d) => d.client.pfCircle(id))
  }), opts)

  router.add('POST', '/personal/community/circles/:id', guarded(async (ctx) => {
    const id = idOf(ctx)
    return asDevice(services, (d) => d.client.pfCircleDo(id, '', bodyOf(ctx)))
  }), opts)

  router.add('POST', '/personal/community/circles/:id/:action', guarded(async (ctx) => {
    const id = idOf(ctx)
    const action = ctx.params.action ?? ''
    if (!ACTIONS.has(action)) throw new HttpError(404, 'not-found', 'Unknown API route.')
    return asDevice(services, async (d) => {
      // others seal a channel's key for this computer's encryption key: it must be there before this computer is in
      if (action === 'accept' || action === 'request') await registerBoxKey(services, d)
      const out = await d.client.pfCircleDo(id, `/${action}`, bodyOf(ctx))
      if (action === 'accept') {
        const circle = (await d.client.pfCircle(id)).circle
        await prepareKeys(services, d, channelsOf(circle))
        return { circle }
      }
      if (action === 'channels') await prepareKeys(services, d, channelsOf(out.circle))
      return out
    })
  }), opts)

  router.add('POST', '/personal/community/circles/:id/channels/:channel', guarded(async (ctx) => {
    const id = idOf(ctx)
    if (!CHANNEL_RE.test(ctx.params.channel ?? '')) throw new HttpError(404, 'not-found', 'There is no such channel.')
    return asDevice(services, (d) => d.client.pfCircleDo(id, `/channels/${ctx.params.channel}`, bodyOf(ctx)))
  }), opts)
}
