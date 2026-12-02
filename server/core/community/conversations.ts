/**
 * PA Studio, the community on the computer, package C3: direct messages (docs/plan/personal-community-spec.md
 * sections 5.3 and 5.4). The gateway carries sealed bytes (gateway/site/app/conversation.php); this file holds the
 * keys, seals what the person writes and opens what arrives, so the screens only ever see plain text from this
 * computer's own server, and the gateway only ever sees sealed text.
 *
 * Keys:
 *  - This computer's box key (encryption only) is made at first use, kept in <workspace>/community-keys.json with its
 *    private half sealed by the workspace's secret key, and registered at the gateway signed with the device key.
 *  - A conversation's key is made by whoever opens the conversation first and handed to every member device sealed for
 *    that device. Whenever this computer holds a key and sees a member device without it (a new phone, a computer set
 *    up again), it hands the key on. A device's box key is used only when that device signed it.
 *  - A computer that was set up again has no key until another device of the conversation hands it on: until then the
 *    conversation is shown as locked. Nothing can be done about that from the gateway, which is the point.
 *
 * Routes (Personal only, after joining):
 *   GET  /personal/community/conversations                         the list, each with its last message opened
 *   POST /personal/community/conversations                         { handle } open the conversation with a connection
 *   GET  /personal/community/conversations/:id/messages?after=N    new messages (asked once a second while it is open)
 *   GET  /personal/community/conversations/:id/messages?before=N   the page before (history)
 *   POST /personal/community/conversations/:id/messages            { text, clientId? }
 *   POST /personal/community/conversations/:id/read                { upTo }
 *   POST /personal/community/conversations/:id/messages/:seq/delete
 */
import fs from 'node:fs'
import path from 'node:path'
import { HttpError } from '../contracts.ts'
import type { Ctx, Router } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import type { GatewayDevice } from '../cloud/index.ts'
import { GatewayError, type ConversationKeys, type SealedMessage } from '../cloud/gateway-client.ts'
import { deviceIdOf } from '../cloud/gateway-sign.ts'
import { personalFor } from '../personal/edition.ts'
import { asDevice, asOurs, communityAccount, readWithTicket } from './index.ts'
import { NotOpened, boxKeyIsOf, boxKeyIsWhole, newBoxKey, newClientId, newConversationKey, openKey, openMessage, sealKey, sealMessage, signBoxKey, type BoxKey } from './seal.ts'

export const KEYS_FILE_NAME = 'community-keys.json'
export const MESSAGE_MAX = 4000
/** an open conversation asks once a second; asked faster than this, the answer is "wait" and the gateway is not asked */
export const MIN_READ_GAP_MS = 700
const ID_RE = /^cnv_[0-9a-f]{24}$/
const LOCKED = 'This conversation is locked on this computer. It opens when the other person, or another device of yours, is online with PA Studio.'

/** what a message holds once it is opened */
interface Content { t: string }
export interface PlainMessage { seq: number; mine: boolean; text: string | null; at: string; deleted: boolean; unreadable?: true }

interface KeysFile {
  v: 1
  /** this computer's box key and the device it was registered for */
  box: { device: string; publicKey: string; privateSealed: string } | null
  /** conversation keys this computer holds, each sealed with the workspace's secret key */
  keys: Record<string, { epoch: number; sealed: string }>
}
interface State { file: KeysFile; dir: string; open: Map<string, { epoch: number; key: Buffer }>; lastRead: Map<string, number> }
const states = new WeakMap<object, State>()

function readFile(dir: string): KeysFile {
  try {
    const o = JSON.parse(fs.readFileSync(path.join(dir, KEYS_FILE_NAME), 'utf8')) as Partial<KeysFile>
    if (!o || o.v !== 1) return { v: 1, box: null, keys: {} }
    const b = o.box
    const keys: KeysFile['keys'] = {}
    for (const [id, k] of Object.entries(o.keys ?? {})) if (ID_RE.test(id) && k && Number.isSafeInteger(k.epoch) && typeof k.sealed === 'string') keys[id] = { epoch: k.epoch, sealed: k.sealed }
    return { v: 1, box: b && typeof b.device === 'string' && typeof b.publicKey === 'string' && typeof b.privateSealed === 'string' ? { device: b.device, publicKey: b.publicKey, privateSealed: b.privateSealed } : null, keys }
  } catch {
    return { v: 1, box: null, keys: {} }
  }
}
function stateOf(services: CoreServices): State {
  let s = states.get(services)
  if (!s) {
    const dir = services.config.workspaceDir
    s = { file: readFile(dir), dir, open: new Map(), lastRead: new Map() }
    states.set(services, s)
  }
  return s
}
function save(s: State): void {
  const file = path.join(s.dir, KEYS_FILE_NAME)
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(s.file, null, 2) + '\n', { mode: 0o600 })
  fs.renameSync(tmp, file)
}

/** leaving the community: the keys go (index.ts) */
export function forgetConversationKeys(services: CoreServices): void {
  const s = stateOf(services)
  s.file = { v: 1, box: null, keys: {} }
  s.open.clear()
  s.lastRead.clear()
  try { fs.rmSync(path.join(s.dir, KEYS_FILE_NAME), { force: true }) } catch { /* nothing to remove */ }
}

/* ------------------------------------------------------------------ keys */

/** this computer's box key for the device it is now; made when there is none (or it belongs to an earlier device key) */
function boxOf(services: CoreServices, s: State, d: GatewayDevice): BoxKey {
  const device = deviceIdOf(d.key.publicKey)
  if (s.file.box && s.file.box.device === device) {
    try {
      const k = { publicKey: s.file.box.publicKey, privateKey: services.secrets.decrypt(s.file.box.privateSealed) }
      if (boxKeyIsWhole(k)) return k
    } catch { /* cannot be read any more: a new one */ }
  }
  const k = newBoxKey()
  s.file.box = { device, publicKey: k.publicKey, privateSealed: services.secrets.encrypt(k.privateKey) }
  // keys sealed for the old box key cannot be opened with the new one
  s.file.keys = {}
  s.open.clear()
  save(s)
  return k
}

/** the conversation's key as the gateway has it for this computer; makes it (first opener) and hands it on where needed */
async function keyFromGateway(services: CoreServices, s: State, d: GatewayDevice, id: string): Promise<{ epoch: number; key: Buffer }> {
  const me = deviceIdOf(d.key.publicKey)
  const box = boxOf(services, s, d)
  let st: ConversationKeys = await d.client.pfConversationKeys(id)
  // the gateway must have this computer's box key before anybody can seal for it
  if (st.devices.find((x) => x.id === me)?.boxKey !== box.publicKey) {
    await d.client.pfBoxKey(box.publicKey, signBoxKey(d.key, box.publicKey))
    st = await d.client.pfConversationKeys(id)
  }
  // only devices that signed their box key themselves get a copy
  const trusted = st.devices.filter((x) => x.boxKey && x.boxSignature && boxKeyIsOf({ id: x.id, publicKey: x.publicKey }, x.boxKey, x.boxSignature))
  const sealFor = (key: Buffer, epoch: number, list: typeof trusted) => Object.fromEntries(list.map((x) => [x.id, sealKey(key, x.boxKey!, { conversation: id, epoch, device: x.id })]))

  if (st.conversation.epoch === 0) {
    const key = newConversationKey()
    try {
      await d.client.pfPutConversationKeys(id, 1, sealFor(key, 1, trusted), true)
      return { epoch: 1, key }
    } catch (e) {
      // the other side made it at the same moment: theirs is the key
      if (!(e instanceof GatewayError) || e.code !== 'epoch_exists') throw e
      st = await d.client.pfConversationKeys(id)
    }
  }
  const epoch = st.conversation.epoch
  if (!st.mine) throw new HttpError(409, 'conflict', LOCKED)
  let key: Buffer
  try {
    key = openKey(box, st.mine, { conversation: id, epoch, device: me })
  } catch (e) {
    if (e instanceof NotOpened) throw new HttpError(409, 'conflict', LOCKED)
    throw e
  }
  const without = trusted.filter((x) => !x.hasKey && x.id !== me)
  if (without.length) await d.client.pfPutConversationKeys(id, epoch, sealFor(key, epoch, without), false).catch(() => { /* the next opening tries again */ })
  return { epoch, key }
}

/** the key of a conversation at an epoch; `fresh`: ask the gateway even when one is kept (a newer epoch exists) */
async function keyOf(services: CoreServices, d: GatewayDevice, id: string, o: { epoch?: number; fresh?: boolean } = {}): Promise<{ epoch: number; key: Buffer }> {
  const s = stateOf(services)
  const fits = (k: { epoch: number } | undefined) => !!k && (o.epoch === undefined || k.epoch === o.epoch)
  if (!o.fresh) {
    const open = s.open.get(id)
    if (open && fits(open)) return open
    const kept = s.file.keys[id]
    if (kept && fits(kept) && s.file.box?.device === deviceIdOf(d.key.publicKey)) {
      try {
        const k = { epoch: kept.epoch, key: Buffer.from(services.secrets.decrypt(kept.sealed), 'base64url') }
        s.open.set(id, k)
        return k
      } catch { /* cannot be read any more: asked again */ }
    }
  }
  const k = await keyFromGateway(services, s, d, id)
  s.open.set(id, k)
  s.file.keys[id] = { epoch: k.epoch, sealed: services.secrets.encrypt(k.key.toString('base64url')) }
  save(s)
  if (!fits(k)) throw new HttpError(409, 'conflict', LOCKED)
  return k
}

/* ------------------------------------------------------------------ messages */

async function plain(services: CoreServices, d: GatewayDevice, id: string, me: string, m: SealedMessage): Promise<PlainMessage> {
  const base = { seq: m.seq, mine: m.sender === me, at: m.at, deleted: m.deleted }
  if (m.deleted) return { ...base, text: null }
  try {
    const k = await keyOf(services, d, id, { epoch: m.epoch })
    const c = openMessage<Content>(k.key, { conversation: id, sender: m.sender, epoch: m.epoch, clientId: m.clientId }, m.body)
    return { ...base, text: typeof c?.t === 'string' ? c.t : '' }
  } catch {
    // locked here, or not what its sender sealed: shown as such, never guessed at
    return { ...base, text: null, unreadable: true }
  }
}

export function conversationRoutes(router: Router, services: CoreServices): void {
  const opts = { auth: 'user', noEnvironment: true } as const
  /** the person's account id, or the refusal (not Personal, not joined) */
  const me = (): string => {
    if (!personalFor(services).personal) throw new HttpError(404, 'not-found', 'Unknown API route.')
    const a = communityAccount(services)
    if (!a) throw new HttpError(403, 'community_not_joined', 'The community is off until you join it.')
    return a.id
  }
  const idOf = (ctx: Ctx): string => {
    if (!ID_RE.test(ctx.params.id ?? '')) throw new HttpError(404, 'not-found', 'There is no such conversation.')
    return ctx.params.id!
  }
  const guarded = <T>(fn: (ctx: Ctx, account: string) => Promise<T>) => async (ctx: Ctx): Promise<T> => {
    const account = me()
    try {
      return await fn(ctx, account)
    } catch (e) {
      return asOurs(e)
    }
  }

  router.add('GET', '/personal/community/conversations', guarded(async (_ctx, account) => asDevice(services, async (d) => {
    const list = await d.client.pfConversations()
    const out = []
    for (const c of list) {
      const last = c.last ? await plain(services, d, c.id, account, c.last) : null
      out.push({ id: c.id, with: c.with, open: c.open, unread: c.unread, lastSeq: c.lastSeq, readSeq: c.readSeq, lastAt: c.lastAt, last })
    }
    return { conversations: out }
  })), opts)

  router.add('POST', '/personal/community/conversations', guarded(async (ctx) => {
    const raw = (ctx.body as { handle?: unknown } | null)?.handle
    const handle = typeof raw === 'string' ? raw.trim().replace(/^@+/, '').toLowerCase() : ''
    if (!/^[a-z][a-z0-9_]{2,29}$/.test(handle)) throw new HttpError(404, 'not-found', 'There is no such person.')
    return asDevice(services, async (d) => {
      const c = await d.client.pfOpenConversation(handle)
      // opening asks the gateway for the key (it is made when there is none), so the first message does not wait for
      // it, and a member device that came later is handed the key now; a locked conversation is said as it is
      const locked = await keyOf(services, d, c.id, { fresh: true }).then(() => false, (e) => { if (e instanceof HttpError && e.status === 409) return true; throw e })
      return { conversation: { id: c.id, with: c.with, open: c.open, lastSeq: c.lastSeq, readSeq: c.readSeq, locked } }
    })
  }), opts)

  router.add('GET', '/personal/community/conversations/:id/messages', guarded(async (ctx, account) => {
    const id = idOf(ctx)
    const num = (v: string | null) => (v !== null && /^[0-9]{1,15}$/.test(v) ? Number(v) : null)
    const before = num(ctx.query.get('before'))
    const after = num(ctx.query.get('after')) ?? 0
    const s = stateOf(services)
    if (before === null) {
      // the repeated read: at most about once a second per conversation
      const now = Date.now()
      if (now - (s.lastRead.get(id) ?? 0) < MIN_READ_GAP_MS) throw new HttpError(429, 'rate_limited', 'Asked too fast. An open conversation asks once a second.')
      s.lastRead.set(id, now)
    }
    return readWithTicket(services, async (ticket, d) => {
      const page = await d.client.pfMessages(ticket, id, before !== null ? { before } : { after })
      const messages: PlainMessage[] = []
      for (const m of page.messages) messages.push(await plain(services, d, id, account, m))
      return { messages, more: page.more }
    })
  }), opts)

  router.add('POST', '/personal/community/conversations/:id/messages', guarded(async (ctx, account) => {
    const id = idOf(ctx)
    const b = (ctx.body ?? {}) as { text?: unknown; clientId?: unknown }
    const text = typeof b.text === 'string' ? b.text.replace(/\r\n/g, '\n').trim() : ''
    if (!text) throw new HttpError(400, 'invalid', 'Write something first.', 'text')
    if (text.length > MESSAGE_MAX) throw new HttpError(400, 'invalid', `A message is at most ${MESSAGE_MAX} characters.`, 'text')
    // the screen's own id for this message makes a second try harmless; without one it gets one here
    const clientId = typeof b.clientId === 'string' && /^[A-Za-z0-9_-]{16,40}$/.test(b.clientId) ? b.clientId : newClientId()
    return asDevice(services, async (d) => {
      const send = async (fresh: boolean) => {
        const k = await keyOf(services, d, id, { fresh })
        return d.client.pfSend(id, { clientId, epoch: k.epoch, body: sealMessage(k.key, { conversation: id, sender: account, epoch: k.epoch, clientId }, { t: text } satisfies Content) })
      }
      const sent = await send(false).catch((e) => { if (e instanceof GatewayError && e.code === 'epoch_old') return send(true); throw e })
      return { seq: sent.seq, at: sent.at, clientId }
    })
  }), opts)

  router.add('POST', '/personal/community/conversations/:id/read', guarded(async (ctx) => {
    const id = idOf(ctx)
    const upTo = (ctx.body as { upTo?: unknown } | null)?.upTo
    if (!Number.isSafeInteger(upTo) || (upTo as number) < 0) throw new HttpError(400, 'invalid', 'upTo is a number.', 'upTo')
    return asDevice(services, (d) => d.client.pfMarkRead(id, upTo as number))
  }), opts)

  router.add('POST', '/personal/community/conversations/:id/messages/:seq/delete', guarded(async (ctx) => {
    const id = idOf(ctx)
    if (!/^[0-9]{1,15}$/.test(ctx.params.seq ?? '')) throw new HttpError(404, 'not-found', 'There is no such message.')
    await asDevice(services, (d) => d.client.pfDeleteMessage(id, Number(ctx.params.seq)))
    return { deleted: Number(ctx.params.seq) }
  }), opts)
}
