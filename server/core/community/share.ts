/**
 * PA Studio, the community on the computer, package C5: working together (docs/plan/personal-community-spec.md
 * sections 7 and 8). Tasks and assets travel as messages of a kind in a conversation (a connection, or a Circle's
 * channel); public listings are what the person chose to show everybody. The gateway's part is
 * gateway/site/app/share.php.
 *
 *  - A TASK for somebody else is a sealed message. A task for me lands in my own Tasks on this computer (an Activity
 *    of type Task, "From @handle"), once; finishing it there says "done" to the sender; a task the sender cancelled
 *    is cancelled here. This is looked after whenever the list of tasks is asked for (the Tasks page and the
 *    Community page ask), not by a timer.
 *  - An ASSET is one of the person's OWN templates (an app, a table, an automation, a dashboard, a print template, a
 *    whiteboard or a note: its definition and the definitions of the tables it uses; never rows, never secrets),
 *    packed, sealed with a key of its own and sent as a package; the key travels inside the sealed message. Taking
 *    one makes a template here that says who it came from. A template that came from somebody else is not shared on
 *    and not made public: that is its maker's to do.
 *  - THE TERM of a template shared into a Circle's channel: "copy" (the taker keeps it, as between two people), or
 *    "member" (to use while a member of that Circle). The term and the Circle travel inside the sealed message. The
 *    taker's computer writes them into the template's origin and into community-shared.json, and whenever sharing is
 *    looked after (GET sharing, GET tasks) it removes a template taken under "member" once its person is no longer in
 *    that Circle, and leaves a line that says so. Honestly: it is the TAKER'S OWN computer that keeps this rule. The
 *    gateway cannot (it never sees the template), and the sender's computer cannot reach in. Somebody who changes
 *    their own copy of PA Studio keeps the template; and what was already made from it (an app installed from it)
 *    stays in any case.
 *  - A TASKS CHANNEL of a Circle takes tasks only (the gateway's rule); its list is every task of the channel.
 *  - PUBLIC: a template is sent readable to the gateway only when the person makes it public. Everything else stays
 *    on this computer. <workspace>/community-shared.json remembers what was shared where, so the screens can say
 *    "Private", "Shared" or "Public" for each template.
 *
 * Routes (Personal only, after joining the community):
 *   POST /personal/community/conversations/:id/tasks                 { assignee, title, details?, due? }
 *   POST /personal/community/conversations/:id/messages/:seq/status  { status }
 *   GET  /personal/community/tasks                                   for me and from me; keeps my own Tasks in step
 *   GET  /personal/community/conversations/:id/tasks                 every task of a conversation (a tasks channel)
 *   POST /personal/community/conversations/:id/assets                { templateId, term?: copy | member, circle? }
 *   POST /personal/community/conversations/:id/messages/:seq/take    the shared asset becomes a template here
 *   GET  /personal/community/sharing                                 per own template: public or not, shared how often,
 *                                                                    under which term it was taken; lines about removed ones
 *   POST /personal/community/sharing/seen                            the lines were read: they go
 *   GET  /personal/community/listings?q= | ?of=handle                public listings
 *   POST /personal/community/listings                                { templateId, summary? } make it public
 *   POST /personal/community/listings/:id/:action                    update { summary?, templateId? }, delete, install, report { reason }
 */
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { HttpError } from '../contracts.ts'
import type { Ctx, Router, UserContext } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import type { GatewayDevice } from '../cloud/index.ts'
import { GatewayError, type GatewayTask, type SealedMessage, type TaskStatus } from '../cloud/gateway-client.ts'
import { SYS } from '../../../src/platform/system-tables.ts'
import { personalFor } from '../personal/edition.ts'
import { PACKAGE_JSON_MAX, deleteOwn, listOwn, packageOfOwn, takeOwnPackage, type OwnOrigin, type OwnPackage } from '../templates/own.ts'
import { asDevice, asOurs, communityAccount, readWithTicket } from './index.ts'
import { openContent, ringConversations, sendSealed, type AssetContent, type Content } from './conversations.ts'
import { openMessage, sealMessage } from './seal.ts'

export const SHARED_FILE_NAME = 'community-shared.json'
/** a sealed package as text: what the gateway takes in one request */
const SEALED_MAX = 900_000
const CONV_RE = /^cnv_[0-9a-f]{24}$/
const LISTING_RE = /^lst_[0-9a-f]{24}$/
const CIRCLE_RE = /^cir_[0-9a-f]{24}$/
/** how a template shared into a Circle's channel may be used: kept, or only while a member of that Circle */
export type ShareTerm = 'copy' | 'member'
const NOTICES_KEPT = 20
const HANDLE_RE = /^[a-z][a-z0-9_]{2,29}$/
const STATUSES: TaskStatus[] = ['open', 'done', 'declined', 'cancelled']

interface SharedFile {
  v: 1
  /** tasks for me that became a task here: "<conversation>:<seq>" -> the Activity */
  tasks: Record<string, { local: string }>
  /** own template -> where it was shared (conversation, message) */
  shared: Record<string, { conversation: string; seq: number; at: string }[]>
  /** own template -> its public listing */
  listings: Record<string, string>
  /** a template TAKEN to use while a member of a Circle -> that Circle, and who shared it where */
  terms: Record<string, TakenTerm>
  /** lines for the person: a template was removed because they are no longer in its Circle */
  notices: { at: string; text: string }[]
}
export interface TakenTerm { circle: string; circleName: string; from: string; conversation: string; seq: number; at: string }
const empty = (): SharedFile => ({ v: 1, tasks: {}, shared: {}, listings: {}, terms: {}, notices: [] })
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function readShared(dir: string): SharedFile {
  try {
    const o = JSON.parse(fs.readFileSync(path.join(dir, SHARED_FILE_NAME), 'utf8')) as Partial<SharedFile>
    if (!o || o.v !== 1) return empty()
    return { v: 1, tasks: isObj(o.tasks) ? o.tasks as SharedFile['tasks'] : {}, shared: isObj(o.shared) ? o.shared as SharedFile['shared'] : {}, listings: isObj(o.listings) ? o.listings as SharedFile['listings'] : {},
      terms: isObj(o.terms) ? Object.fromEntries(Object.entries(o.terms).filter(([, t]) => isObj(t) && typeof t.circle === 'string' && CIRCLE_RE.test(t.circle))) as SharedFile['terms'] : {},
      notices: Array.isArray(o.notices) ? o.notices.filter((n) => isObj(n) && typeof n.text === 'string' && typeof n.at === 'string').slice(-NOTICES_KEPT) : [],
    }
  } catch {
    return empty()
  }
}
function writeShared(dir: string, f: SharedFile): void {
  const file = path.join(dir, SHARED_FILE_NAME)
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(f, null, 2) + '\n', { mode: 0o600 })
  fs.renameSync(tmp, file)
}
/** leaving the community: what was shared is gone at the gateway, so the record goes too (index.ts) */
export function forgetShared(services: CoreServices): void {
  try { fs.rmSync(path.join(services.config.workspaceDir, SHARED_FILE_NAME), { force: true }) } catch { /* nothing to remove */ }
}

/* ------------------------------------------------------------------ packages */

/** a template packed for travel: JSON, gzip, base64 */
const pack = (p: OwnPackage): string => gzipSync(Buffer.from(JSON.stringify({ kind: p.kind, name: p.name, description: p.description, definition: p.definition }))).toString('base64')
/** the listing's readable body is the definition alone (the gateway checks its shape); kind and name are fields of the listing */
const packDefinition = (p: OwnPackage): string => gzipSync(Buffer.from(JSON.stringify(p.definition))).toString('base64')

function unpack(b64: string): unknown {
  try {
    const json = gunzipSync(Buffer.from(b64, 'base64'), { maxOutputLength: PACKAGE_JSON_MAX + 1 })
    if (json.length > PACKAGE_JSON_MAX) throw new Error('too large')
    return JSON.parse(json.toString('utf8'))
  } catch {
    throw new HttpError(422, 'invalid', 'This package is damaged or was not made by PA Studio.')
  }
}

const packageAd = (conversation: string, sender: string) => ({ conversation, sender, epoch: 0, clientId: 'package' })

export async function messageAt(services: CoreServices, id: string, seq: number): Promise<{ m: SealedMessage; d: GatewayDevice }> {
  return readWithTicket(services, async (ticket, d) => {
    const m = (await d.client.pfMessages(ticket, id, { after: seq - 1 })).messages.find((x) => x.seq === seq)
    if (!m || m.deleted) throw new HttpError(404, 'not-found', 'There is no such message.')
    return { m, d }
  })
}

/* ------------------------------------------------------------------ my own Tasks in step */

interface ShownTask { conversation: string; seq: number; status: TaskStatus; updatedAt: string; mine: boolean; from: { handle: string; name: string }; to: { handle: string; name: string }; title: string; details: string; due: string | null; unreadable?: true; localTask: string | null }

/** a task as the screens list it: what the gateway knows, and what this computer can open of its sealed message */
async function shownTask(services: CoreServices, d: GatewayDevice, t: GatewayTask, file: SharedFile): Promise<{ shown: ShownTask; task: Content['task'] }> {
  let c: Content | null = null
  try { c = await openContent(services, d, t.conversation, t.message) } catch { /* locked here: shown as such */ }
  const task = c?.task
  return {
    task,
    shown: {
      conversation: t.conversation, seq: t.seq, status: t.status, updatedAt: t.updatedAt, mine: t.mine, from: { handle: t.from.handle, name: t.from.name }, to: { handle: t.to.handle, name: t.to.name },
      title: task ? String(task.title ?? '') : '', details: task ? String(task.details ?? '') : '', due: task && typeof task.due === 'string' ? task.due : null, ...(task ? {} : { unreadable: true as const }), localTask: file.tasks[`${t.conversation}:${t.seq}`]?.local ?? null,
    },
  }
}

async function tasksInStep(services: CoreServices, user: UserContext, d: GatewayDevice, list: GatewayTask[]): Promise<ShownTask[]> {
  const dir = services.config.workspaceDir
  const file = readShared(dir)
  const acts = (await services.meta.tables.list()).find((t) => t.id === SYS.activities)
  let changed = false
  const out: ShownTask[] = []
  for (const t of list) {
    const key = `${t.conversation}:${t.seq}`
    const { shown, task } = await shownTask(services, d, t, file)
    out.push(shown)
    if (!t.mine || !acts) continue
    const rec = file.tasks[key]
    if (!rec) {
      // a task for me that is not here yet: it becomes one of my own Tasks, once
      if (t.status !== 'open' || !task) continue
      const row = await services.data.insert(user, acts, {
        Type: 'Task', Subject: (shown.title || 'Task').slice(0, 200), Status: 'Open', Priority: 'Normal',
        Description: `${shown.details ? `${shown.details}\n\n` : ''}From @${t.from.handle} (${t.from.name}), through the Community.`,
        ...(shown.due && !Number.isNaN(Date.parse(shown.due)) ? { DueOn: new Date(shown.due).toISOString() } : {}),
      })
      file.tasks[key] = { local: String(row.id) }
      shown.localTask = String(row.id)
      changed = true
      continue
    }
    const here = (await services.data.query(user, acts, { where: { col: 'id', op: 'eq', value: rec.local }, select: ['Status'], top: 1 })).rows[0]
    if (!here) continue // deleted here: left alone
    const local = String(here.Status ?? '')
    const openHere = local === 'Open' || local === 'In progress'
    if (t.status === 'open' && local === 'Done') {
      // finished in my Tasks: the sender is told
      await d.client.pfTaskStatus(t.conversation, t.seq, 'done')
      shown.status = 'done'
    } else if (t.status === 'cancelled' && openHere) {
      await services.data.update(user, acts, rec.local, { Status: 'Cancelled' })
    } else if (t.status === 'done' && openHere) {
      // finished from the conversation, or on another device of mine
      await services.data.update(user, acts, rec.local, { Status: 'Done' })
    }
  }
  if (changed) writeShared(dir, file)
  return out
}

/* ------------------------------------------------------------------ "use while a member" */

/** am I a member of this Circle now? null: it cannot be said (no answer, or an answer that is neither yes nor no) */
async function memberOf(services: CoreServices, circle: string): Promise<{ member: boolean; name: string; channels: string[] } | null> {
  try {
    const c = (await asDevice(services, (d) => d.client.pfCircle(circle))).circle as { name?: unknown; me?: { state?: unknown }; channels?: { id?: unknown }[] }
    return { member: c?.me?.state === 'member', name: typeof c?.name === 'string' ? c.name : '', channels: Array.isArray(c?.channels) ? c.channels.map((x) => String(x.id)) : [] }
  } catch (e) {
    // "there is no such Circle" is what somebody outside a private Circle is told, and what a deleted one answers
    if (e instanceof GatewayError && e.status === 404 && e.code === 'not_found') return { member: false, name: '', channels: [] }
    return null
  }
}

/**
 * Templates taken "to use while a member": one whose person is no longer in its Circle is removed from their own
 * templates, with a line that says so. Only on a clear "not a member" from the gateway: when it cannot be reached,
 * nothing is removed. This is this computer keeping its person's word; see the head of this file for what it is not.
 */
async function termsInStep(services: CoreServices, ctx: Ctx): Promise<void> {
  const dir = services.config.workspaceDir
  if (Object.keys(readShared(dir).terms).length === 0) return
  const own = new Map((await listOwn(services)).map((t) => [t.id, t.name]))
  const asked = new Map<string, Awaited<ReturnType<typeof memberOf>>>()
  for (const [tpl, term] of Object.entries(readShared(dir).terms)) {
    const forget = (line?: string) => {
      const file = readShared(dir)
      delete file.terms[tpl]
      if (line) file.notices = [...file.notices, { at: new Date().toISOString(), text: line }].slice(-NOTICES_KEPT)
      writeShared(dir, file)
    }
    // deleted here by the person: nothing left to look after
    if (!own.has(tpl)) { forget(); continue }
    if (!asked.has(term.circle)) asked.set(term.circle, await memberOf(services, term.circle))
    const now = asked.get(term.circle)
    if (!now || now.member) continue
    await deleteOwn(services, ctx, tpl)
    forget(`"${own.get(tpl)}" was removed from your templates. @${term.from} shared it to use while you are a member of ${term.circleName || 'a Circle'}, and you are no longer a member. What you already made from it stays.`)
  }
}

/* ------------------------------------------------------------------ routes */

export function shareRoutes(router: Router, services: CoreServices): void {
  const outside = { auth: 'user', noEnvironment: true } as const
  /** these read or write the person's own templates and Tasks: they run in the environment */
  const inside = { auth: 'user' } as const
  const guarded = <T>(fn: (ctx: Ctx, account: string) => Promise<T>) => async (ctx: Ctx): Promise<T> => {
    if (!personalFor(services).personal) throw new HttpError(404, 'not-found', 'Unknown API route.')
    const a = communityAccount(services)
    if (!a) throw new HttpError(403, 'community_not_joined', 'The community is off until you join it.')
    // a change made here to a conversation: whatever is open reads the gateway at once (the doorbell's rule)
    if (ctx.method === 'POST' && ctx.path.startsWith('/personal/community/conversations/')) ringConversations(services)
    try {
      return await fn(ctx, a.id)
    } catch (e) {
      // an archived Circle: its tasks no longer change, nothing is shared into it
      if (e instanceof GatewayError && e.code === 'archived') throw new HttpError(409, 'conflict', e.message)
      return asOurs(e)
    }
  }
  const convOf = (ctx: Ctx): string => {
    if (!CONV_RE.test(ctx.params.id ?? '')) throw new HttpError(404, 'not-found', 'There is no such conversation.')
    return ctx.params.id!
  }
  const seqOf = (ctx: Ctx): number => {
    if (!/^[0-9]{1,15}$/.test(ctx.params.seq ?? '')) throw new HttpError(404, 'not-found', 'There is no such message.')
    return Number(ctx.params.seq)
  }
  const bodyOf = (ctx: Ctx): Record<string, unknown> => (isObj(ctx.body) ? ctx.body : {})
  const userOf = (ctx: Ctx): UserContext => {
    if (!ctx.user) throw new HttpError(401, 'unauthenticated', 'Please sign in.')
    return ctx.user
  }
  const templateIdOf = (b: Record<string, unknown>): string => {
    if (typeof b.templateId !== 'string' || !b.templateId || b.templateId.length > 80) throw new HttpError(400, 'invalid', 'Choose one of your templates.', 'templateId')
    return b.templateId
  }
  const dir = () => services.config.workspaceDir

  /* ---- tasks ---- */
  router.add('POST', '/personal/community/conversations/:id/tasks', guarded(async (ctx, account) => {
    const id = convOf(ctx)
    const b = bodyOf(ctx)
    const assignee = typeof b.assignee === 'string' ? b.assignee.trim().replace(/^@+/, '').toLowerCase() : ''
    if (!HANDLE_RE.test(assignee)) throw new HttpError(400, 'invalid', 'Choose who the task is for.', 'assignee')
    const title = typeof b.title === 'string' ? b.title.trim().replace(/\s+/g, ' ') : ''
    if (!title || title.length > 200) throw new HttpError(400, 'invalid', 'A task needs a title of at most 200 characters.', 'title')
    const details = typeof b.details === 'string' ? b.details.replace(/\r\n/g, '\n').trim() : ''
    if (details.length > 2000) throw new HttpError(400, 'invalid', 'The details are at most 2000 characters.', 'details')
    let due: string | null = null
    if (b.due !== undefined && b.due !== null && b.due !== '') {
      if (typeof b.due !== 'string' || Number.isNaN(Date.parse(b.due))) throw new HttpError(400, 'invalid', 'The due date is not a date.', 'due')
      due = new Date(b.due).toISOString()
    }
    return asDevice(services, (d) => sendSealed(services, d, id, account, { t: `Task: ${title}`, task: { title, details, due } }, { kind: 'task', assignee }))
  }), outside)

  router.add('POST', '/personal/community/conversations/:id/messages/:seq/status', guarded(async (ctx) => {
    const id = convOf(ctx)
    const seq = seqOf(ctx)
    const status = bodyOf(ctx).status as TaskStatus
    if (!STATUSES.includes(status)) throw new HttpError(400, 'invalid', `The status is one of ${STATUSES.join(', ')}.`, 'status')
    return asDevice(services, (d) => d.client.pfTaskStatus(id, seq, status))
  }), outside)

  router.add('GET', '/personal/community/tasks', guarded(async (ctx) => {
    const user = userOf(ctx)
    const out = await asDevice(services, async (d) => ({ tasks: await tasksInStep(services, user, d, await d.client.pfTasks()) }))
    // looked after here too, so it does not wait for the Templates page; a failure there never hides the tasks
    await termsInStep(services, ctx).catch(() => undefined)
    return out
  }), inside)

  // every task of one conversation, also the ones that are neither for me nor from me: the list of a tasks channel
  router.add('GET', '/personal/community/conversations/:id/tasks', guarded(async (ctx) => {
    const id = convOf(ctx)
    return asDevice(services, async (d) => {
      const list = (await d.client.pfDo<{ tasks: GatewayTask[] }>('GET', `/v1/pf/conversations/${id}/tasks`)).tasks
      const file = readShared(dir())
      const tasks: ShownTask[] = []
      for (const t of list) tasks.push((await shownTask(services, d, t, file)).shown)
      return { tasks }
    })
  }), outside)

  /* ---- assets in a conversation ---- */
  router.add('POST', '/personal/community/conversations/:id/assets', guarded(async (ctx, account) => {
    const id = convOf(ctx)
    const b = bodyOf(ctx)
    const templateId = templateIdOf(b)
    if (b.term !== undefined && b.term !== 'copy' && b.term !== 'member') throw new HttpError(400, 'invalid', 'The term is "copy" or "member".', 'term')
    // "to use while a member" belongs to a Circle: the conversation must be a channel of that Circle, and I in it
    let circle: { id: string; name: string } | null = null
    if (b.term === 'member') {
      const cid = typeof b.circle === 'string' && CIRCLE_RE.test(b.circle) ? b.circle : ''
      const at = cid ? await memberOf(services, cid) : null
      if (!at?.member || !at.channels.includes(id)) throw new HttpError(400, 'invalid', 'A template can be shared "to use while a member" only in a channel of a Circle.', 'term')
      circle = { id: cid, name: at.name }
    }
    const p = await packageOfOwn(services, templateId)
    const key = randomBytes(32)
    const sealed = sealMessage(key, packageAd(id, account), { z: pack(p) })
    if (sealed.length > SEALED_MAX) throw new HttpError(413, 'invalid', `"${p.name}" is too large to share (about 500 KB packed is the most).`)
    return asDevice(services, async (d) => {
      const pkg = await d.client.pfPackagePut(id, sealed)
      // the term travels inside the sealed message: the gateway does not know it
      const asset: AssetContent & { term?: ShareTerm; circle?: string; circleName?: string } = {
        name: p.name, kind: p.kind, description: p.description, contains: p.contains, bytes: sealed.length, key: key.toString('base64url'),
        ...(circle ? { term: 'member' as const, circle: circle.id, circleName: circle.name } : {}),
      }
      const sent = await sendSealed(services, d, id, account, { t: `Shared: ${p.name}${circle ? ` (to use while a member of ${circle.name})` : ''}`, asset }, { kind: 'asset', package: pkg })
      const file = readShared(dir())
      file.shared[templateId] = [...(file.shared[templateId] ?? []), { conversation: id, seq: sent.seq, at: sent.at }].slice(-50)
      writeShared(dir(), file)
      return { ...sent, package: pkg }
    })
  }), inside)

  router.add('POST', '/personal/community/conversations/:id/messages/:seq/take', guarded(async (ctx, account) => {
    const id = convOf(ctx)
    const seq = seqOf(ctx)
    const { m, d } = await messageAt(services, id, seq)
    if (m.kind !== 'asset' || !m.package) throw new HttpError(404, 'not-found', 'This message shares nothing.')
    if (m.sender === account) throw new HttpError(409, 'conflict', 'You shared this yourself: it is among your templates.')
    let content: Content
    try { content = await openContent(services, d, id, m) } catch { throw new HttpError(409, 'conflict', 'This conversation is locked on this computer, so what was shared cannot be opened here.') }
    const key = typeof content.asset?.key === 'string' ? Buffer.from(content.asset.key, 'base64url') : null
    if (!key || key.length !== 32) throw new HttpError(422, 'invalid', 'This package is damaged or was not made by PA Studio.')
    // shared "to use while a member": it is taken only in a channel of that Circle, by a member, and remembered
    const said = content.asset as (AssetContent & { term?: unknown; circle?: unknown }) | undefined
    let term: Omit<TakenTerm, 'from' | 'at'> | null = null
    if (said?.term === 'member') {
      const cid = typeof said.circle === 'string' && CIRCLE_RE.test(said.circle) ? said.circle : ''
      const at = cid ? await memberOf(services, cid) : null
      if (cid && at === null) throw new HttpError(503, 'cloud_unavailable', 'The community could not be reached. Try again when this computer is online.')
      if (!at?.member || !at.channels.includes(id)) throw new HttpError(409, 'conflict', 'This template was shared for the members of a Circle, and this is not a channel of a Circle you are in.')
      term = { circle: cid, circleName: at.name, conversation: id, seq }
    } else if (said?.term !== undefined && said.term !== 'copy') {
      throw new HttpError(409, 'conflict', 'This template was shared under a term this copy of PA Studio does not know. Update PA Studio.')
    }
    const got = await asDevice(services, (dd) => dd.client.pfPackageGet(m.package!))
    let inner: { z?: unknown }
    try { inner = openMessage<{ z?: unknown }>(key, packageAd(id, m.sender), got.body) } catch { throw new HttpError(422, 'invalid', 'This package is not what its sender sealed.') }
    if (typeof inner?.z !== 'string') throw new HttpError(422, 'invalid', 'This package is damaged or was not made by PA Studio.')
    const origin: OwnOrigin & { term?: ShareTerm; circle?: string } = { from: got.by.handle, name: got.by.name, via: 'conversation', ref: `${id}:${seq}`, at: new Date().toISOString(), ...(term ? { term: 'member' as const, circle: term.circle } : {}) }
    const template = await takeOwnPackage(services, ctx, unpack(inner.z), origin)
    if (!term) return { template }
    const file = readShared(dir())
    file.terms[template.id] = { ...term, from: got.by.handle, at: origin.at }
    writeShared(dir(), file)
    return { template, term: 'member' as const, circle: { id: term.circle, name: term.circleName } }
  }), inside)

  /* ---- private, shared or public ---- */
  router.add('GET', '/personal/community/sharing', guarded(async (ctx) => {
    const mine = await asDevice(services, (d) => d.client.pfListings())
    await termsInStep(services, ctx).catch(() => undefined)
    const file = readShared(dir())
    const byId = new Map(mine.listings.map((l) => [l.id, l]))
    // a listing that is gone at the gateway (taken down from another place) is forgotten here
    let changed = false
    for (const [tpl, lid] of Object.entries(file.listings)) if (!byId.has(lid)) { delete file.listings[tpl]; changed = true }
    // a template that was deleted here is not left public: its listing is taken down
    const have = new Set((await listOwn(services)).map((t) => t.id))
    for (const [tpl, lid] of Object.entries(file.listings)) {
      if (have.has(tpl)) continue
      await asDevice(services, (d) => d.client.pfListingDo(lid, '/delete', {}))
      mine.listings = mine.listings.filter((l) => l.id !== lid)
      byId.delete(lid)
      delete file.listings[tpl]
      changed = true
    }
    for (const tpl of Object.keys(file.shared)) if (!have.has(tpl)) { delete file.shared[tpl]; changed = true }
    if (changed) writeShared(dir(), file)
    const ids = new Set([...Object.keys(file.listings), ...Object.keys(file.shared)])
    const templates: Record<string, { listing: unknown; shared: number }> = {}
    for (const id of ids) templates[id] = { listing: file.listings[id] ? byId.get(file.listings[id]!) ?? null : null, shared: file.shared[id]?.length ?? 0 }
    return { templates, listings: mine.listings, limit: mine.limit ?? 0, terms: file.terms, notices: file.notices }
  }), inside)

  router.add('POST', '/personal/community/sharing/seen', guarded(async () => {
    const file = readShared(dir())
    if (file.notices.length) { file.notices = []; writeShared(dir(), file) }
    return { ok: true as const }
  }), inside)

  router.add('GET', '/personal/community/listings', guarded(async (ctx) => {
    const q = ctx.query.get('q')
    const of = ctx.query.get('of')
    if (of !== null && !HANDLE_RE.test(of)) throw new HttpError(404, 'not-found', 'There is no such person.')
    const query = of !== null ? `?of=${of}` : `?q=${encodeURIComponent((q ?? '').slice(0, 60))}`
    return asDevice(services, async (d) => ({ listings: (await d.client.pfListings(query)).listings }))
  }), outside)

  router.add('POST', '/personal/community/listings', guarded(async (ctx) => {
    const b = bodyOf(ctx)
    const templateId = templateIdOf(b)
    const file = readShared(dir())
    if (file.listings[templateId]) throw new HttpError(409, 'conflict', 'This template is public already.')
    const p = await packageOfOwn(services, templateId)
    const body = packDefinition(p)
    if (body.length > SEALED_MAX) throw new HttpError(413, 'invalid', `"${p.name}" is too large to make public (about 650 KB packed is the most).`)
    const summary = typeof b.summary === 'string' ? b.summary.trim().slice(0, 300) : p.description.replace(/\s+/g, ' ').slice(0, 300)
    const listing = await asDevice(services, (d) => d.client.pfListingCreate({ kind: p.kind, name: p.name, summary, body }))
    file.listings[templateId] = listing.id
    writeShared(dir(), file)
    return { listing }
  }), inside)

  router.add('POST', '/personal/community/listings/:id/:action', guarded(async (ctx) => {
    const id = ctx.params.id ?? ''
    if (!LISTING_RE.test(id)) throw new HttpError(404, 'not-found', 'There is no such listing.')
    const b = bodyOf(ctx)
    const action = ctx.params.action
    if (action === 'report') return asDevice(services, (d) => d.client.pfListingDo(id, '/report', { reason: b.reason }))
    if (action === 'delete') {
      const out = await asDevice(services, (d) => d.client.pfListingDo(id, '/delete', {}))
      const file = readShared(dir())
      for (const [tpl, lid] of Object.entries(file.listings)) if (lid === id) delete file.listings[tpl]
      writeShared(dir(), file)
      return out
    }
    if (action === 'update') {
      // the words, or the package again from the template as it is now
      const change: Record<string, unknown> = {}
      if (typeof b.summary === 'string') change.summary = b.summary.trim().slice(0, 300)
      if (b.templateId !== undefined) {
        const p = await packageOfOwn(services, templateIdOf(b))
        change.name = p.name
        change.body = packDefinition(p)
      }
      return asDevice(services, (d) => d.client.pfListingDo(id, '', change))
    }
    if (action === 'install') {
      const got = await asDevice(services, (d) => d.client.pfListingPackage(id))
      const l = got.listing
      const template = await takeOwnPackage(services, ctx, { kind: l.kind, name: l.name, description: l.summary, definition: unpack(got.body) }, { from: l.by.handle, name: l.by.name, via: 'listing', ref: l.id, at: new Date().toISOString() })
      return { template }
    }
    throw new HttpError(404, 'not-found', 'Unknown API route.')
  }), inside)
}
