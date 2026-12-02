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
const LOCKED = 'This conversation is locked on this computer. It opens when another person in it, or another device of yours, is online with PA Studio.'
/** the key of an earlier epoch that the gateway did not have for this computer cannot come later (only the current one is handed on): not asked again for this long */
const MISSING_RETRY_MS = 600_000

/** what a message holds once it is opened: its text, and for a task or an asset what the screens show of it (share.ts) */
export interface TaskContent { title: string; details: string; due: string | null }
export interface AssetContent { name: string; kind: string; description: string; contains: string[]; bytes: number; /** the package's key: never given to a screen */ key: string }
export interface Content { t: string; task?: TaskContent; asset?: AssetContent }
export interface PlainTask extends TaskContent { assignee: string; status: string }
export type PlainAsset = Omit<AssetContent, 'key'> & { package: string }
export interface PlainMessage { kind?: 'text' | 'task' | 'asset'; task?: PlainTask; asset?: PlainAsset; seq: number; mine: boolean; /** the account that wrote it (a channel shows the name) */ sender: string; text: string | null; at: string; deleted: boolean; unreadable?: true }

interface KeysFile {
  v: 1
  /** this computer's box key and the device it was registered for */
  box: { device: string; publicKey: string; privateSealed: string } | null
  /** conversation keys this computer holds, each sealed with the workspace's secret key */
  keys: Record<string, { epoch: number; sealed: string; /** the keys of earlier epochs (a channel gets a new key when a member leaves), by epoch */ old?: Record<string, string> }>
}
interface Held { epoch: number; key: Buffer }
interface State { file: KeysFile; dir: string; open: Map<string, Held>; opened: Map<string, Buffer>; missing: Map<string, number>; lastRead: Map<string, number> }
const states = new WeakMap<object, State>()

function readFile(dir: string): KeysFile {
  try {
    const o = JSON.parse(fs.readFileSync(path.join(dir, KEYS_FILE_NAME), 'utf8')) as Partial<KeysFile>
    if (!o || o.v !== 1) return { v: 1, box: null, keys: {} }
    const b = o.box
    const keys: KeysFile['keys'] = {}
    for (const [id, k] of Object.entries(o.keys ?? {})) if (ID_RE.test(id) && k && Number.isSafeInteger(k.epoch) && typeof k.sealed === 'string') {
      const old = Object.fromEntries(Object.entries(k.old ?? {}).filter(([e, v]) => /^[0-9]{1,9}$/.test(e) && typeof v === 'string'))
      keys[id] = { epoch: k.epoch, sealed: k.sealed, ...(Object.keys(old).length ? { old } : {}) }
    }
    return { v: 1, box: b && typeof b.device === 'string' && typeof b.publicKey === 'string' && typeof b.privateSealed === 'string' ? { device: b.device, publicKey: b.publicKey, privateSealed: b.privateSealed } : null, keys }
  } catch {
    return { v: 1, box: null, keys: {} }
  }
}
function stateOf(services: CoreServices): State {
  let s = states.get(services)
  if (!s) {
    const dir = services.config.workspaceDir
    s = { file: readFile(dir), dir, open: new Map(), opened: new Map(), missing: new Map(), lastRead: new Map() }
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
  s.opened.clear()
  s.missing.clear()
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
  s.opened.clear()
  save(s)
  return k
}

/** this computer's encryption key is at the gateway, so others can seal for it (asked before joining a Circle) */
export async function registerBoxKey(services: CoreServices, d: GatewayDevice): Promise<void> {
  const box = boxOf(services, stateOf(services), d)
  await d.client.pfBoxKey(box.publicKey, signBoxKey(d.key, box.publicKey))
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

  // A key is made here: for a conversation that has none; for a channel a member left (the gateway takes nothing
  // until there is a new one); and for a channel this computer joined later, which starts a key of its own instead
  // of waiting for somebody to hand over the old one (what was written before it joined is not shown to it anyway).
  const needsOne = (c: ConversationKeys) => c.conversation.epoch === 0 || c.conversation.rekey || (c.conversation.kind === 'channel' && !c.mine)
  for (let tries = 0; needsOne(st) && tries < 3; tries++) {
    const key = newConversationKey()
    const next = st.conversation.epoch + 1
    try {
      await d.client.pfPutConversationKeys(id, next, sealFor(key, next, trusted), true)
      return { epoch: next, key }
    } catch (e) {
      // another device made it at the same moment: theirs is the key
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

/** a key this computer holds for the conversation: the current one (no epoch asked) or the one of that epoch */
function held(services: CoreServices, s: State, d: GatewayDevice, id: string, epoch?: number): Held | null {
  const open = s.open.get(id)
  if (open && (epoch === undefined || open.epoch === epoch)) return open
  if (epoch !== undefined && s.opened.has(`${id}:${epoch}`)) return { epoch, key: s.opened.get(`${id}:${epoch}`)! }
  const kept = s.file.keys[id]
  if (!kept || s.file.box?.device !== deviceIdOf(d.key.publicKey)) return null
  try {
    if (!open && (epoch === undefined || kept.epoch === epoch)) {
      const k = { epoch: kept.epoch, key: Buffer.from(services.secrets.decrypt(kept.sealed), 'base64url') }
      s.open.set(id, k)
      return k
    }
    const old = epoch !== undefined ? kept.old?.[String(epoch)] : undefined
    if (old) {
      const key = Buffer.from(services.secrets.decrypt(old), 'base64url')
      s.opened.set(`${id}:${epoch}`, key)
      return { epoch: epoch!, key }
    }
  } catch { /* cannot be read any more: asked again */ }
  return null
}

/** keeps a key: the newest epoch is the conversation's key, earlier ones stay beside it for what was written then */
function keep(services: CoreServices, s: State, id: string, k: Held): void {
  const seal = (key: Buffer) => services.secrets.encrypt(key.toString('base64url'))
  const kept = s.file.keys[id]
  if (!kept || k.epoch > kept.epoch) {
    s.file.keys[id] = { epoch: k.epoch, sealed: seal(k.key), ...(kept ? { old: { ...kept.old, [String(kept.epoch)]: kept.sealed } } : {}) }
    const before = s.open.get(id)
    if (before && before.epoch !== k.epoch) s.opened.set(`${id}:${before.epoch}`, before.key)
    s.open.set(id, k)
  } else if (k.epoch < kept.epoch) {
    kept.old = { ...kept.old, [String(k.epoch)]: seal(k.key) }
    s.opened.set(`${id}:${k.epoch}`, k.key)
  } else {
    s.open.set(id, k)
    return
  }
  save(s)
}

/** the key of a conversation, the current one or that of an epoch; `fresh`: ask the gateway even when one is kept */
async function keyOf(services: CoreServices, d: GatewayDevice, id: string, o: { epoch?: number; fresh?: boolean } = {}): Promise<Held> {
  const s = stateOf(services)
  if (!o.fresh) {
    const k = held(services, s, d, id, o.epoch)
    if (k) return k
  }
  const mark = `${id}:${o.epoch}`
  if (Date.now() - (s.missing.get(mark) ?? 0) < MISSING_RETRY_MS) throw new HttpError(409, 'conflict', LOCKED)
  {
    let current = o.fresh ? null : held(services, s, d, id)
    if (!current || (o.epoch !== undefined && o.epoch > current.epoch)) {
      current = await keyFromGateway(services, s, d, id)
      keep(services, s, id, current)
    }
    if (o.epoch === undefined || o.epoch === current.epoch) return current
    if (o.epoch > current.epoch) throw new HttpError(409, 'conflict', LOCKED)
    // an earlier epoch: the gateway still has the copy this computer was given then
    const st = await d.client.pfConversationKeys(id, o.epoch)
    if (!st.mine) {
      s.missing.set(mark, Date.now())
      throw new HttpError(409, 'conflict', LOCKED)
    }
    let key: Buffer
    try {
      key = openKey(boxOf(services, s, d), st.mine, { conversation: id, epoch: o.epoch, device: deviceIdOf(d.key.publicKey) })
    } catch (e) {
      if (e instanceof NotOpened) throw new HttpError(409, 'conflict', LOCKED)
      throw e
    }
    const k = { epoch: o.epoch, key }
    keep(services, s, id, k)
    return k
  }
}

/** the current key of each of these conversations is made or fetched now (after joining a Circle); a failure waits for the next opening */
export async function prepareKeys(services: CoreServices, d: GatewayDevice, ids: string[]): Promise<void> {
  for (const id of ids) if (ID_RE.test(id)) await keyOf(services, d, id).catch(() => undefined)
}

/* ------------------------------------------------------------------ messages */

/** `locked`: the epochs whose key was not to be had in this request, so a page of locked messages asks the gateway once */
export async function plain(services: CoreServices, d: GatewayDevice, id: string, me: string, m: SealedMessage, locked = new Set<number>()): Promise<PlainMessage> {
  const base = { seq: m.seq, mine: m.sender === me, sender: m.sender, at: m.at, deleted: m.deleted }
  if (m.deleted) return { ...base, text: null }
  if (locked.has(m.epoch)) return { ...base, text: null, unreadable: true }
  try {
    const k = await keyOf(services, d, id, { epoch: m.epoch })
    const c = openMessage<Content>(k.key, { conversation: id, sender: m.sender, epoch: m.epoch, clientId: m.clientId }, m.body)
    const text = typeof c?.t === 'string' ? c.t : ''
    // a task or an asset only when the gateway's own record says so too (nobody makes one up inside a sealed text)
    if (m.kind === 'task' && m.task && c?.task) return { ...base, text, kind: 'task', task: { title: String(c.task.title ?? ''), details: String(c.task.details ?? ''), due: typeof c.task.due === 'string' ? c.task.due : null, assignee: m.task.assignee, status: m.task.status } }
    if (m.kind === 'asset' && m.package && c?.asset) {
      const a = c.asset
      return { ...base, text, kind: 'asset', asset: { name: String(a.name ?? ''), kind: String(a.kind ?? ''), description: String(a.description ?? ''), contains: Array.isArray(a.contains) ? a.contains.map(String).slice(0, 20) : [], bytes: Number(a.bytes) || 0, package: m.package } }
    }
    return { ...base, text }
  } catch (e) {
    // locked here, or not what its sender sealed: shown as such, never guessed at
    if (e instanceof HttpError && e.status === 409) locked.add(m.epoch)
    return { ...base, text: null, unreadable: true }
  }
}

/** seals and sends one message; a key the gateway no longer takes is fetched (or made) again, once */
export async function sendSealed(services: CoreServices, d: GatewayDevice, id: string, account: string, content: Content, extra: { kind?: 'task' | 'asset'; assignee?: string; package?: string } = {}, clientId = newClientId()): Promise<{ seq: number; at: string; clientId: string }> {
  const send = async (fresh: boolean) => {
    const k = await keyOf(services, d, id, { fresh })
    return d.client.pfSend(id, { clientId, epoch: k.epoch, body: sealMessage(k.key, { conversation: id, sender: account, epoch: k.epoch, clientId }, content), ...extra })
  }
  const sent = await send(false).catch((e) => { if (e instanceof GatewayError && e.code === 'epoch_old') return send(true); throw e })
  return { seq: sent.seq, at: sent.at, clientId }
}

/** the content of one sealed message, opened (share.ts: the key of a package is inside) */
export async function openContent(services: CoreServices, d: GatewayDevice, id: string, m: SealedMessage): Promise<Content> {
  const k = await keyOf(services, d, id, { epoch: m.epoch })
  return openMessage<Content>(k.key, { conversation: id, sender: m.sender, epoch: m.epoch, clientId: m.clientId }, m.body)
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
      const locked = new Set<number>()
      for (const m of page.messages) messages.push(await plain(services, d, id, account, m, locked))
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
    return asDevice(services, (d) => sendSealed(services, d, id, account, { t: text }, {}, clientId))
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
