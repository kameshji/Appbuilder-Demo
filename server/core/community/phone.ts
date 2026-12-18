/**
 * PA Studio, the community on a paired phone, package C7 part 1 (docs/plan/personal-community-spec.md section 10).
 * A paired phone uses the community through the computer's own pages while it reaches the computer: it reads and
 * answers. What changes the account, a Circle or what is shared stays on the computer. The screens hide those things
 * on a phone; this is the rule itself, on the server, whatever a screen shows.
 *
 * A phone MAY: see the account and the notices; find people, see a profile, ask to connect, accept or ignore, block;
 * read and write messages (direct and in channels), mark them read, delete its own; give a task and say how a task
 * stands; see its Circles, accept or decline an invitation, join a Circle with a code, leave a Circle; read the feed, post, like, comment, delete
 * its own comment; see pictures; report.
 * A phone MAY NOT: join or leave the community, change the profile or the photo, make or change a Circle or its
 * people and channels, share or take a template, make anything public or take it down, unblock, end a connection.
 */
import fs from 'node:fs'
import path from 'node:path'
import { HttpError } from '../contracts.ts'
import type { Router, UserContext } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { deviceIdOf } from '../cloud/gateway-sign.ts'
import { onDeviceRemoved, pairedDevices } from '../devices/index.ts'
import { personalFor } from '../personal/edition.ts'
import { asDevice, asOurs, communityAccount } from './index.ts'

export const COMMUNITY_PHONE_MESSAGE = 'On the phone you read and answer. This is done on the computer.'
const PREFIX = '/personal/community'

/** what a phone may call, as "METHOD pattern" below /personal/community (the router's own patterns) */
const PHONE_MAY: ReadonlySet<string> = new Set([
  'GET ', 'POST /check', 'POST /phone',
  'GET /people', 'GET /people/:handle', 'GET /connections', 'POST /connections', 'POST /connections/accept', 'POST /connections/ignore', 'GET /blocks', 'POST /blocks',
  'GET /conversations', 'POST /conversations', 'GET /conversations/:id/messages', 'POST /conversations/:id/messages', 'POST /conversations/:id/read',
  'POST /conversations/:id/messages/:seq/delete', 'POST /conversations/:id/messages/:seq/edit', 'POST /conversations/:id/mute', 'GET /conversations/:id/devices', 'POST /conversations/:id/messages/:seq/status', 'POST /conversations/:id/tasks', 'GET /tasks',
  'GET /circles', 'GET /circles/:id', 'POST /circles/:id/:action', 'POST /circle-code', 'GET /conversations/:id/tasks',
  'GET /feed', 'GET /posts', 'POST /posts', 'GET /posts/:id', 'POST /posts/:id/:action', 'POST /comments/:id/delete', 'GET /pictures/:id', 'POST /reports',
  // the topics (forum.ts): read, vote, post, comment; choosing the name and staff actions stay on the computer
  'GET /forum', 'GET /forum/posts', 'GET /forum/search', 'POST /forum/posts', 'GET /forum/posts/:id', 'POST /forum/posts/:id/:action', 'POST /forum/comments/:id/:action',
  'POST /forum/vote', 'GET /forum/people/:handle', 'POST /forum/preview',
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

/* ------------------------------------------------------------------ part 2: the phone away from home */
/**
 * A paired phone, while it is at home, asks the computer to register it at the gateway as a device of this licence
 * (POST /personal/community/phone with the phone's own public key). From then on the phone can use the community by
 * itself, with its own key, when it cannot reach the computer (phone/android: Community.java). The computer gives the
 * phone no key and no secret: only the gateway's address and the ids. Removing the phone on the computer removes it
 * at the gateway. In every edition (cloud sync, which also registers the phone, needs Hero or Super Hero).
 */

export const COMMUNITY_PHONES_FILE_NAME = 'community-phones.json'
type PhonesFile = Record<string, string>

function readPhones(dir: string): PhonesFile {
  try {
    const o = JSON.parse(fs.readFileSync(path.join(dir, COMMUNITY_PHONES_FILE_NAME), 'utf8')) as unknown
    if (!o || typeof o !== 'object' || Array.isArray(o)) return {}
    return Object.fromEntries(Object.entries(o as Record<string, unknown>).filter(([, v]) => typeof v === 'string' && /^dev_[0-9a-f]{24}$/.test(v))) as PhonesFile
  } catch {
    return {}
  }
}
function writePhones(dir: string, f: PhonesFile): void {
  const file = path.join(dir, COMMUNITY_PHONES_FILE_NAME)
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(f, null, 2) + '\n', { mode: 0o600 })
  fs.renameSync(tmp, file)
}
/** leaving the community (index.ts): the account and its devices are deleted at the gateway, so the list goes */
export function forgetCommunityPhones(services: CoreServices): void {
  try { fs.rmSync(path.join(services.config.workspaceDir, COMMUNITY_PHONES_FILE_NAME), { force: true }) } catch { /* nothing to remove */ }
}

export function communityPhoneRoutes(router: Router, services: CoreServices): void {
  const dir = () => services.config.workspaceDir

  router.add('POST', '/personal/community/phone', async (ctx) => {
    if (!personalFor(services).personal) throw new HttpError(404, 'not-found', 'Unknown API route.')
    const deviceId = ctx.user!.device
    if (!deviceId) throw new HttpError(403, 'denied', 'Only a paired phone can ask for this.')
    const account = communityAccount(services)
    if (!account) throw new HttpError(403, 'community_not_joined', 'The community is off until you join it.')
    const publicKey = (ctx.body as { publicKey?: unknown } | null)?.publicKey
    if (typeof publicKey !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(publicKey) || Buffer.from(publicKey, 'base64url').length !== 32) throw new HttpError(400, 'invalid', 'The phone\'s key is missing.', 'publicKey')
    const device = pairedDevices(services).find((d) => d.id === deviceId)
    if (!device) throw new HttpError(403, 'denied', 'This phone is not paired.')
    try {
      return await asDevice(services, async (d) => {
        const gatewayId = deviceIdOf(publicKey)
        const phones = readPhones(dir())
        // the phone made a new key since: its old device at the gateway goes
        const old = phones[deviceId]
        if (old && old !== gatewayId) await d.client.removePhone(old).catch(() => undefined)
        await d.client.addPhone(publicKey, device.name)
        phones[deviceId] = gatewayId
        writePhones(dir(), phones)
        return { gateway: d.endpoint, device: gatewayId, computer: deviceIdOf(d.key.publicKey), account: { id: account.id, handle: account.handle, name: account.name } }
      })
    } catch (e) {
      return asOurs(e)
    }
  }, { auth: 'user', noEnvironment: true })

  onDeviceRemoved(services, async (d) => {
    const phones = readPhones(dir())
    const gatewayId = phones[d.id]
    if (!gatewayId) return
    delete phones[d.id]
    writePhones(dir(), phones)
    if (communityAccount(services)) await asDevice(services, (dev) => dev.client.removePhone(gatewayId)).catch(() => undefined)
  })
}
