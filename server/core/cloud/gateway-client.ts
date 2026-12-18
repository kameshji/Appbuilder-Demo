/**
 * Appbuilder Personal, cloud gateway: the calls of the gateway as a device makes them (parts G1 and G2;
 * gateway/site/app). Every call is signed with the device's key (gateway-sign.ts).
 *
 * This file does not decide whether the cloud may be used and does not read the cloud address: the caller passes the
 * address it got from cloudEndpoint() (personal/edition.ts), which is the gate for edition and consent.
 */
import type { SignedAnswer } from '../licence/answer.ts'
import { signRequest, type DeviceKey } from './gateway-sign.ts'

export class GatewayError extends Error {
  /** 0: no answer at all (no network, the gateway is down) */
  status: number
  code: string
  data: unknown
  constructor(status: number, code: string, message: string, data?: unknown) {
    super(message)
    this.status = status
    this.code = code
    this.data = data
  }
}

export interface GatewayLicence { licenceId: string; plan: string; status: string; validUntil: string }
export interface GatewayLimits { cloudFlows: number; phones: number }
export interface GatewayDevice { id: string; kind: 'computer' | 'phone'; name: string; lastSeen?: string }
export interface GatewayAccount { device: GatewayDevice; licence: GatewayLicence; limits: GatewayLimits; devices?: GatewayDevice[] }
/** how far one sender and one receiver have got: sent, confirmed by the receiver, dropped unconfirmed after the keeping time */
export interface MailProgress { lastSeq: number; ackedSeq: number; droppedUpTo: number }
export interface MailPiece { from: string; seq: number; body: string; at: string }
export interface MailWaiting { mail: MailPiece[]; more: boolean; dropped: { from: string; upTo: number }[] }

/** the platform account (gateway/site/app/platform.php) */
export interface PlatformAccount { id: string; handle: string; name: string; headline: string; status: string; createdAt: string; lastEvent: number; seen: number; pending: boolean }
export interface PlatformEvent { seq: number; kind: string; ref: string; at: string }
export interface PlatformPulse { pending: boolean; lastEvent: number; seen: number }
/** people (gateway/site/app/people.php) */
export type PartVisibility = 'public' | 'connections'
export interface PlatformProfile { /** the profile photo (a picture's id), when there is one */ photo?: string | null; about: string; skills: string[]; links: string[]; listed: boolean; visibility: { about: PartVisibility; skills: PartVisibility; links: PartVisibility } }
export interface ProfileChange { name?: string; headline?: string; about?: string; skills?: string[]; links?: string[]; listed?: boolean; visibility?: Partial<PlatformProfile['visibility']> }
/** how the caller stands to somebody */
export type Relation = 'self' | 'connected' | 'incoming' | 'outgoing' | 'none'
export interface PersonCard { handle: string; name: string; headline: string; relation: Relation }
export interface Person extends PersonCard { about: string; skills: string[]; links: string[]; since?: string; note?: string }
export interface ConnectionLists { connections: (PersonCard & { since: string })[]; incoming: (PersonCard & { note: string; at: string })[]; outgoing: (PersonCard & { at: string })[] }

/** conversations (gateway/site/app/conversation.php): everything in `body` and `mine` is sealed (community/seal.ts) */
export interface SealedMessage { seq: number; sender: string; clientId: string; epoch: number; body: string; at: string; deleted: boolean; /** changed by its writer after sending: when */ edited?: string; kind?: 'text' | 'task' | 'asset'; task?: { assignee: string; status: TaskStatus }; package?: string }
/** what the read of a conversation says besides the messages (conversation.php): the count of its edits and deletions, the messages changed since the reader's `rev`, how far the other person of a direct message has read, muted for this account, how long a message may be changed */
export interface ConversationMarks { rev?: number; changed?: SealedMessage[]; peerRead?: number | null; muted?: boolean; editMs?: number }
export type TaskStatus = 'open' | 'done' | 'declined' | 'cancelled'
export interface GatewayTask { conversation: string; seq: number; status: TaskStatus; updatedAt: string; mine: boolean; from: { id: string; handle: string; name: string }; to: { id: string; handle: string; name: string }; message: SealedMessage }
export interface ListingCard { id: string; kind: string; name: string; summary: string; bytes: number; installs: number; updatedAt: string; by: { handle: string; name: string }; status?: 'listed' | 'hidden'; decided?: true }
export interface ConversationState { id: string; kind: string; epoch: number; lastSeq: number; readSeq: number; with: { handle: string; name: string; headline: string } | null; open: boolean; /** a member left: a new key before anything is taken */ rekey: boolean; /** no notice for new messages, for this account */ muted?: boolean }
export interface ConversationListed { id: string; kind: string; epoch: number; lastSeq: number; readSeq: number; unread: number; lastAt: string; with: { handle: string; name: string; headline: string }; open: boolean; muted?: boolean; last: SealedMessage | null }
export interface MemberDevice { id: string; account: string; publicKey: string; boxKey: string | null; boxSignature: string | null; hasKey: boolean }
export interface ConversationKeys { conversation: ConversationState; /** the epoch `mine` and `hasKey` are about */ epoch: number; mine: string | null; devices: MemberDevice[] }
/** a Circle as the gateway gives it (gateway/site/app/circle.php): the card for everybody who may see it, the rest for a member */
export type CircleData = Record<string, unknown>
/** WhatsApp Business through the gateway */
export interface WaGatewayAccount { status: 'none' | 'needs_pin' | 'connected' | 'removed'; phoneNumberId?: string; wabaId?: string; displayNumber?: string; verifiedName?: string; quality?: string; messagingLimit?: string; connectedAt?: string }
export type WaGatewaySend = { to: string; text: string } | { to: string; template: { name: string; language: string; body: string[] } }
/** one webhook change as Meta sent it: field "messages" (value with metadata, messages, statuses) or "account_update" */
export interface WaGatewayItem { seq: number; field: string; wabaId: string; value: unknown; at: string }

export interface GatewayClientOptions {
  /** the gateway's address (https, no trailing slash), from cloudEndpoint() */
  endpoint: string
  key: DeviceKey
  fetch?: typeof fetch
  now?: () => number
  timeoutMs?: number
}

export function gatewayClient(o: GatewayClientOptions) {
  // https only, and nothing but an address: no login, no path, no query (the address is a build setting, never typed)
  let address: URL | null = null
  try { address = new URL(o.endpoint) } catch { address = null }
  if (!address || address.protocol !== 'https:' || address.username || address.password || address.origin !== o.endpoint) throw new Error('The cloud address must be https://host without a path.')
  const doFetch = o.fetch ?? ((input: string, init?: RequestInit) => fetch(input, init))

  async function call<T>(method: 'GET' | 'POST' | 'DELETE', uri: string, json?: unknown, accept: number[] = []): Promise<{ status: number; data: T }> {
    const body = json === undefined ? '' : JSON.stringify(json)
    const headers: Record<string, string> = signRequest(o.key, { audience: o.endpoint, method, uri, body, nowMs: o.now?.() })
    if (body) headers['Content-Type'] = 'application/json'
    let res: Response
    try {
      res = await doFetch(o.endpoint + uri, { method, headers, body: body || undefined, signal: AbortSignal.timeout(o.timeoutMs ?? 30_000), redirect: 'error' })
    } catch {
      throw new GatewayError(0, 'unreachable', 'The cloud could not be reached.')
    }
    let data: any = null
    try {
      data = JSON.parse(await res.text())
    } catch {
      data = null
    }
    if (!res.ok && !accept.includes(res.status)) {
      const e = data?.error
      throw new GatewayError(res.status, typeof e?.code === 'string' ? e.code : 'unexpected', typeof e?.message === 'string' ? e.message : `The cloud answered ${res.status}.`, data)
    }
    if (data === null || typeof data !== 'object') throw new GatewayError(res.status, 'unexpected', 'The cloud gave an answer that is not understood.')
    return { status: res.status, data: data as T }
  }

  /** a read with a ticket: no signature (the ticket says which device and account, and only reads) */
  async function read<T>(ticket: string, uri: string): Promise<T> {
    let res: Response
    try {
      res = await doFetch(o.endpoint + uri, { method: 'GET', headers: { 'X-Ab-Ticket': ticket }, signal: AbortSignal.timeout(o.timeoutMs ?? 15_000), redirect: 'error' })
    } catch {
      throw new GatewayError(0, 'unreachable', 'The cloud could not be reached.')
    }
    let data: any = null
    try {
      data = JSON.parse(await res.text())
    } catch {
      data = null
    }
    if (!res.ok) throw new GatewayError(res.status, typeof data?.error?.code === 'string' ? data.error.code : 'unexpected', typeof data?.error?.message === 'string' ? data.error.message : `The cloud answered ${res.status}.`, data)
    if (data === null || typeof data !== 'object') throw new GatewayError(res.status, 'unexpected', 'The cloud gave an answer that is not understood.')
    return data as T
  }

  return {
    /* the platform account of this licence (platform.php) */
    /** null: the licence has no account yet */
    pfAccount: async () => { const r = await call<{ account?: PlatformAccount }>('GET', '/v1/pf/account', undefined, [404]); return r.status === 404 ? null : r.data.account! },
    pfCreate: async (a: { handle: string; name: string; headline: string }) => (await call<{ account: PlatformAccount }>('POST', '/v1/pf/account', a)).data.account,
    /** the account with the profile's parts; null: the licence has no account yet */
    pfMine: async () => { const r = await call<{ account?: PlatformAccount; profile?: PlatformProfile }>('GET', '/v1/pf/account', undefined, [404]); return r.status === 404 ? null : { account: r.data.account!, profile: r.data.profile! } },
    pfProfile: async (a: ProfileChange) => (await call<{ account: PlatformAccount; profile: PlatformProfile }>('POST', '/v1/pf/profile', a)).data,
    /* conversations (conversation.php) */
    pfBoxKey: async (key: string, signature: string) => { await call('POST', '/v1/pf/boxkey', { key, signature }) },
    pfConversations: async () => (await call<{ conversations: ConversationListed[] }>('GET', '/v1/pf/conversations')).data.conversations,
    pfOpenConversation: async (handle: string) => (await call<{ conversation: ConversationState }>('POST', '/v1/pf/conversations', { handle })).data.conversation,
    pfConversationKeys: async (id: string, epoch?: number) => (await call<ConversationKeys>('GET', `/v1/pf/conversations/${id}/keys${epoch === undefined ? '' : `?epoch=${epoch}`}`)).data,
    /** Circles (C4): the gateway decides who may do what; these only carry the call */
    pfCircles: async (q?: string) => (await call<CircleData>('GET', `/v1/pf/circles${q === undefined ? '' : `?q=${encodeURIComponent(q)}`}`)).data,
    pfCircle: async (id: string) => (await call<{ circle: CircleData }>('GET', `/v1/pf/circles/${id}`)).data,
    pfCircleCreate: async (body: unknown) => (await call<{ circle: CircleData }>('POST', '/v1/pf/circles', body)).data,
    /** `path`: '' (settings), '/invite', '/accept', '/channels', '/channels/<conversation>' and so on */
    pfCircleDo: async (id: string, path: string, body: unknown) => (await call<{ circle?: CircleData; ok?: boolean }>('POST', `/v1/pf/circles/${id}${path}`, body)).data,
    pfPutConversationKeys: async (id: string, epoch: number, keys: Record<string, string>, create: boolean) => (await call<{ epoch: number; stored: number }>('POST', `/v1/pf/conversations/${id}/keys`, { epoch, keys, create })).data,
    /** posts, pictures and reports (C6; gateway/site/app/posts.php, moderation.php): the gateway decides, this carries the call */
    pfDo: async <T = Record<string, unknown>>(method: 'GET' | 'POST', uri: string, body?: unknown) => (await call<T>(method, uri, method === 'GET' ? undefined : body ?? {})).data,
    /** working together (C5): tasks, sealed packages, public listings (gateway/site/app/share.php) */
    pfPackagePut: async (id: string, body: string) => (await call<{ package: string }>('POST', `/v1/pf/conversations/${id}/packages`, { body })).data.package,
    pfPackageGet: async (pkg: string) => (await call<{ package: string; conversation: string; seq: number; by: { handle: string; name: string }; body: string }>('GET', `/v1/pf/packages/${pkg}`)).data,
    pfTaskStatus: async (id: string, seq: number, status: TaskStatus) => (await call<{ status: TaskStatus; updatedAt: string }>('POST', `/v1/pf/conversations/${id}/messages/${seq}/status`, { status })).data,
    pfTasks: async () => (await call<{ tasks: GatewayTask[] }>('GET', '/v1/pf/tasks')).data.tasks,
    pfListings: async (query = '') => (await call<{ listings: ListingCard[]; limit?: number }>('GET', `/v1/pf/listings${query}`)).data,
    pfListingCreate: async (body: unknown) => (await call<{ listing: ListingCard }>('POST', '/v1/pf/listings', body)).data.listing,
    pfListingDo: async (id: string, path: string, body: unknown) => (await call<{ listing?: ListingCard; ok?: boolean }>('POST', `/v1/pf/listings/${id}${path}`, body)).data,
    pfListingPackage: async (id: string) => (await call<{ listing: ListingCard; body: string }>('GET', `/v1/pf/listings/${id}/package`)).data,
    pfSend: async (id: string, m: { clientId: string; epoch: number; body: string; kind?: string; assignee?: string; package?: string }) => (await call<{ seq: number; at: string; stored: boolean }>('POST', `/v1/pf/conversations/${id}/messages`, m)).data,
    pfMarkRead: async (id: string, upTo: number) => (await call<{ readSeq: number }>('POST', `/v1/pf/conversations/${id}/read`, { upTo })).data,
    pfDeleteMessage: async (id: string, seq: number) => { await call('POST', `/v1/pf/conversations/${id}/messages/${seq}/delete`, {}) },
    /** with a ticket: what an open conversation asks once a second (after), and its history (before) */
    pfMessages: (ticket: string, id: string, at: { after: number; rev?: number } | { before: number }) => read<{ messages: SealedMessage[]; more: boolean } & ConversationMarks>(ticket, `/v1/pf/conversations/${id}/messages?${'after' in at ? `after=${at.after}${at.rev === undefined ? '' : `&rev=${at.rev}`}` : `before=${at.before}`}`),
    /* people, connections, blocks (people.php) */
    pfPeople: async (q: string) => (await call<{ people: PersonCard[]; more: boolean }>('GET', `/v1/pf/people?q=${encodeURIComponent(q)}`)).data,
    pfPerson: async (handle: string) => (await call<{ person: Person }>('GET', `/v1/pf/people/${encodeURIComponent(handle)}`)).data.person,
    pfConnections: async () => (await call<ConnectionLists>('GET', '/v1/pf/connections')).data,
    pfConnect: async (handle: string, note: string) => (await call<{ relation: Relation }>('POST', '/v1/pf/connections', { handle, note })).data,
    pfConnection: async (action: 'accept' | 'ignore' | 'remove', handle: string) => (await call<{ relation: Relation }>('POST', `/v1/pf/connections/${action}`, { handle })).data,
    pfBlocks: async () => (await call<{ blocked: { handle: string; name: string; at: string }[] }>('GET', '/v1/pf/blocks')).data.blocked,
    pfBlock: async (handle: string) => { await call('POST', '/v1/pf/blocks', { handle }) },
    pfUnblock: async (handle: string) => { await call('POST', '/v1/pf/blocks/remove', { handle }) },
    pfDelete: async () => { await call('DELETE', '/v1/pf/account', undefined, [404]) },
    /** a ticket for pfPulse and pfEvents: short, this device only, reads only */
    pfTicket: async () => (await call<{ ticket: string; expiresAt: string; ttlMs: number }>('POST', '/v1/pf/ticket', {})).data,
    pfSeen: async (upTo: number) => (await call<PlatformPulse>('POST', '/v1/pf/events/seen', { upTo })).data,
    /** the pending flag: the one question an idle device asks */
    pfPulse: (ticket: string) => read<PlatformPulse>(ticket, '/v1/pf/pulse'),
    pfEvents: (ticket: string, after: number) => read<{ events: PlatformEvent[]; more: boolean; lastEvent: number }>(ticket, `/v1/pf/events?after=${after}`),

    /** the computer's first call; the answer must come from a licence check made with bindingNonce(key.publicKey) */
    register: async (answer: SignedAnswer, name: string) => (await call<{ deviceId: string; licence: GatewayLicence; limits: GatewayLimits }>('POST', '/v1/register', { answer, publicKey: o.key.publicKey, name })).data,
    /** hand in a newer licence answer (also one that says the licence ended) */
    licence: async (answer: SignedAnswer) => (await call<{ licence: GatewayLicence; limits: GatewayLimits }>('POST', '/v1/licence', { answer })).data,
    account: async () => (await call<GatewayAccount>('GET', '/v1/account')).data,
    /** delete everything the gateway holds for the licence */
    deleteAccount: async () => { await call('DELETE', '/v1/account') },
    addPhone: async (publicKey: string, name: string) => (await call<{ deviceId: string; name: string }>('POST', '/v1/devices', { publicKey, name })).data,
    removePhone: async (deviceId: string) => { await call('DELETE', `/v1/devices/${deviceId}`) },

    /**
     * Put one sealed piece down for another device. stored false: the gateway had this number already (the answer to
     * an earlier try was lost). A number that is not the next one is an error whose data carries `expected`.
     */
    mailSend: async (to: string, seq: number, sealed: string) => (await call<MailProgress & { stored: boolean; same?: boolean | null }>('POST', `/v1/mail/${to}`, { seq, body: sealed })).data,
    /** the mail waiting for this device; handed out again until confirmed with mailAck */
    mailWaiting: async () => (await call<MailWaiting>('GET', '/v1/mail')).data,
    mailAck: async (from: string, upTo: number) => (await call<MailProgress>('POST', '/v1/mail/ack', { from, upTo })).data,
    /** for this device as sender: how far each receiver has got */
    mailStatus: async () => (await call<{ receivers: (MailProgress & { to: string })[] }>('GET', '/v1/mail/status')).data.receivers,

    /** WhatsApp Business through the gateway (gateway/site/app/whatsapp.php): the user's own number, Meta's token stays there */
    waConnect: async () => (await call<{ url: string; expiresInMs: number }>('POST', '/v1/wa/connect', {})).data,
    waAccount: async (refresh = false) => (await call<{ account: WaGatewayAccount }>('GET', '/v1/wa/account' + (refresh ? '?refresh=1' : ''))).data.account,
    waRegister: async (pin: string) => (await call<{ account: WaGatewayAccount }>('POST', '/v1/wa/register', { pin })).data.account,
    waDisconnect: async () => (await call<{ account: WaGatewayAccount }>('DELETE', '/v1/wa/account')).data.account,
    waSend: async (body: WaGatewaySend) => (await call<{ id: string; waId: string }>('POST', '/v1/wa/send', body)).data,
    waTemplates: async () => (await call<{ data: unknown[] }>('GET', '/v1/wa/templates')).data,
    waInbox: async () => (await call<{ items: WaGatewayItem[]; more: boolean }>('GET', '/v1/wa/inbox')).data,
    waAck: async (upTo: number) => (await call<{ removed: number }>('POST', '/v1/wa/inbox/ack', { upTo })).data.removed,
  }
}
export type GatewayClient = ReturnType<typeof gatewayClient>
