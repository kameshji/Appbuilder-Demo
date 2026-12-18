/**
 * PA Studio Mail (D93, docs/plan/personal-mail-spec.md): one list of received and sent mail of many IMAP/SMTP accounts.
 * Personal only: outside Personal every route answers 404. The work with the mail servers is in service.ts.
 *
 *   GET    /api/v1/mail/presets                    providers' settings
 *   GET    /api/v1/mail/accounts                   the accounts (never the password), unread counts, last sync
 *   POST   /api/v1/mail/accounts/check             { account settings, password } -> sign-in results of both servers
 *   POST   /api/v1/mail/accounts                   { ..., password, skipCheck? } -> the account (checked first)
 *   PATCH  /api/v1/mail/accounts/:id               { ..., password? }
 *   DELETE /api/v1/mail/accounts/:id               removes the account and its copy here (never mail on the server)
 *   POST   /api/v1/mail/sync                       { accountId? } -> results; syncs now
 *   GET    /api/v1/mail/messages?folder=inbox|sent|all&account=&q=&unread=1&before=&limit=
 *   GET    /api/v1/mail/messages/:id               one message (fetched from the server when only its headers were)
 *   PATCH  /api/v1/mail/messages/:id               { seen?, flagged? } -> written to the server on the next sync
 *   GET    /api/v1/mail/messages/:id/html          the cleaned HTML, in a sandbox (the page shows it in a frame)
 *   GET    /api/v1/mail/messages/:id/attachments/:index   a download, read from the server
 *   POST   /api/v1/mail/send                       { accountId, to, cc?, bcc?, subject, text, replyTo? }
 *   POST   /api/v1/mail/ai                         { mode: reply | compose | improve, ... } -> a draft for the box (ai.ts)
 *   GET    /api/v1/mail/messages?...&folder=junk|important=1|category=|flagged=1   Spam, the important conversations, one category
 *   POST   /api/v1/mail/messages/actions           { ids, action: seen|unseen|flag|unflag|trash|junk|notjunk|archive|delete, permanent? }
 *   POST   /api/v1/mail/undo                       { token } -> a move put back (15 minutes)
 *   GET    /api/v1/mail/categories                 PA Studio's own categories (Lead, Partnership, ...); POST, PATCH, DELETE /:id
 *   PUT    /api/v1/mail/messages/:id/thread        { categories?, note? } for the message's whole conversation
 *   GET    /api/v1/mail/folders?account=&fresh=1    one mailbox's folders (Inbox, Sent, Drafts, Archive, Spam, Trash, own)
 *   POST   /api/v1/mail/folders/sync               { accountId, path } -> reads that folder now (then list folder=<key>)
 *   GET    /api/v1/mail/messages?folder=f:<path>&account=   a folder other than Inbox, Sent and Spam
 *   GET    /api/v1/mail/oauth/microsoft            is Sign in with Microsoft set up (the app's client id)
 *   PUT    /api/v1/mail/oauth/microsoft            { clientId } the client id of the owner's Entra app ('' removes it)
 *   POST   /api/v1/mail/oauth/microsoft/start      { email, label?, fromName?, color?, accountId? } -> a code to type at Microsoft
 *   POST   /api/v1/mail/oauth/microsoft/poll       { flowId } -> pending | done (the mailbox) | declined | expired
 */
import { HttpError } from '../contracts.ts'
import type { Ctx, Router, SqlDb } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { personalFor } from '../personal/edition.ts'
import { validAddress } from '../identity/smtp.ts'
import { MAIL_PRESETS, presetByKey, type MailAuth, type SentCopy } from './presets.ts'
import { parseMessage } from './mime.ts'
import { textToHtml } from './sanitize.ts'
import { AI_LIMITS, DRAFT_MODES, draftPrompt, parseDraft, type DraftMode, type ThreadMail } from './ai.ts'
import { askModelOnce } from '../assistant/access.ts'
import {
  MAIL_LIMITS, MOVE_ACTIONS, T, checkAccount, fetchRaw, imapSettingsOf, isFolderKey, listFolders, mailProblem, moveMessages, openAccountImap, refreshWatchers, sendMail, smtpSettingsOf, storedBody,
  syncAccount, syncAll, syncNamedFolder, syncSoon, undoMove,
  type AccountRow, type MoveAction, type MoveRow,
} from './service.ts'
import { MS_CLIENT_ENV, MS_OAUTH, MS_SCOPES, OAuthError, msClientId, pollDeviceCode, saveMsClientId, sealTokens, startDeviceCode } from './oauth.ts'
import { MAIL_COLORS, type MailColor } from './ddl.ts'

export { MAIL_TABLES, mailEnvironmentDdl } from './ddl.ts'
export { startMail, stopMail, MAIL_LIMITS } from './service.ts'

const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString())
const notFound = (what = 'Message') => new HttpError(404, 'not-found', `${what} not found.`)
const HOST_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$|^\[?[0-9a-f:.]+\]?$/i
const isLoopback = (h: string): boolean => h === 'localhost' || h === '::1' || /^127\./.test(h)

function accountView(a: AccountRow, unread: number) {
  return {
    id: a.id, label: a.label, email: a.email, fromName: a.from_name, preset: a.preset, color: a.color,
    imap: { host: a.imap_host, port: a.imap_port, security: a.imap_security },
    smtp: { host: a.smtp_host, port: a.smtp_port, security: a.smtp_security },
    username: a.username, auth: a.auth, hasPassword: a.auth !== 'oauth2' && !!a.secret_sealed, signedIn: a.auth === 'oauth2' && !!a.secret_sealed, sentCopy: a.sent_copy, syncEnabled: a.sync_enabled,
    lastSyncOn: iso(a.last_sync_on), lastError: a.last_error, unread,
  }
}

interface AccountInput {
  label: string; email: string; fromName: string; preset: string; color: string
  imap: { host: string; port: number; security: 'tls' | 'starttls' | 'none' }
  smtp: { host: string; port: number; security: 'tls' | 'starttls' | 'none' }
  username: string; auth: MailAuth; password: string | undefined; sentCopy: SentCopy; syncEnabled: boolean; verifyCertificate: boolean
}

const S = (v: unknown, name: string, max: number, required = false): string => {
  if (v === undefined || v === null) {
    if (required) throw new HttpError(422, 'invalid', `${name} is needed.`, name)
    return ''
  }
  if (typeof v !== 'string') throw new HttpError(422, 'invalid', `${name} must be text.`, name)
  if (/[\r\n\0]/.test(v)) throw new HttpError(422, 'invalid', `${name} must not contain line breaks.`, name)
  const t = v.trim()
  if (required && !t) throw new HttpError(422, 'invalid', `${name} is needed.`, name)
  if (t.length > max) throw new HttpError(422, 'invalid', `${name} is too long.`, name)
  return t
}

function server(v: unknown, name: 'imap' | 'smtp', fallback?: { host: string; port: number; security: string }) {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const host = S(o.host ?? fallback?.host, `${name}.host`, 253, true).toLowerCase()
  if (!HOST_RE.test(host)) throw new HttpError(422, 'invalid', `The ${name.toUpperCase()} server "${host}" is not a host name.`, `${name}.host`)
  const port = Number(o.port ?? fallback?.port)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new HttpError(422, 'invalid', `The ${name.toUpperCase()} port must be a number from 1 to 65535.`, `${name}.port`)
  const security = String(o.security ?? fallback?.security ?? '')
  if (!['tls', 'starttls', 'none'].includes(security)) throw new HttpError(422, 'invalid', `The ${name.toUpperCase()} security is tls, starttls or none.`, `${name}.security`)
  if (security === 'none' && !isLoopback(host)) throw new HttpError(422, 'invalid', `A plain ${name.toUpperCase()} connection is allowed only to this computer. Choose TLS or STARTTLS.`, `${name}.security`)
  return { host, port, security: security as 'tls' | 'starttls' | 'none' }
}

/** a colour of the palette ('' allowed for an account: not chosen) */
function colorOf(v: unknown, blank = false): string {
  if (blank && (v === '' || v === undefined || v === null)) return ''
  if (typeof v !== 'string' || !(MAIL_COLORS as readonly string[]).includes(v)) throw new HttpError(422, 'invalid', `color is one of ${MAIL_COLORS.join(', ')}.`, 'color')
  return v
}

function accountInput(b: Record<string, unknown>, prev?: AccountRow): AccountInput {
  const email = S(b.email ?? prev?.email, 'email', 254, true)
  if (!validAddress(email)) throw new HttpError(422, 'invalid', `"${email}" is not an e-mail address.`, 'email')
  const preset = S(b.preset ?? prev?.preset ?? 'other', 'preset', 40) || 'other'
  if (!presetByKey(preset)) throw new HttpError(422, 'invalid', 'Unknown provider.', 'preset')
  const auth = String(b.auth ?? prev?.auth ?? presetByKey(preset)!.auth) as MailAuth
  if (auth !== 'password' && auth !== 'oauth2') throw new HttpError(422, 'invalid', 'auth is password or oauth2.', 'auth')
  const sentCopy = String(b.sentCopy ?? prev?.sent_copy ?? presetByKey(preset)!.sentCopy) as SentCopy
  if (sentCopy !== 'append' && sentCopy !== 'provider') throw new HttpError(422, 'invalid', 'sentCopy is append or provider.', 'sentCopy')
  const imap = server(b.imap, 'imap', prev ? { host: prev.imap_host, port: prev.imap_port, security: prev.imap_security } : undefined)
  const smtp = server(b.smtp, 'smtp', prev ? { host: prev.smtp_host, port: prev.smtp_port, security: prev.smtp_security } : undefined)
  const password = b.password === undefined || b.password === null || b.password === '' ? undefined : b.password
  if (password !== undefined && (typeof password !== 'string' || password.length > 1000 || /[\r\n\0]/.test(password))) throw new HttpError(422, 'invalid', 'The password is not valid.', 'password')
  const verifyCertificate = b.verifyCertificate === undefined ? (prev?.verify_certificate ?? true) : b.verifyCertificate !== false
  // certificates are checked except for a test server on this computer
  if (!verifyCertificate && !(isLoopback(imap.host) && isLoopback(smtp.host))) throw new HttpError(422, 'invalid', 'Certificates are always checked for mail servers on the internet.', 'verifyCertificate')
  if (b.syncEnabled !== undefined && typeof b.syncEnabled !== 'boolean') throw new HttpError(422, 'invalid', 'syncEnabled is true or false.', 'syncEnabled')
  return {
    label: S(b.label ?? prev?.label, 'label', 100) || email,
    email,
    fromName: S(b.fromName ?? prev?.from_name, 'fromName', 100),
    color: colorOf(b.color ?? prev?.color ?? '', true),
    preset, imap, smtp,
    username: S(b.username ?? prev?.username, 'username', 254) || email,
    auth, password: password as string | undefined, sentCopy,
    syncEnabled: (b.syncEnabled as boolean | undefined) ?? prev?.sync_enabled ?? true,
    verifyCertificate,
  }
}

/** the settings for a check: the new values, with the stored password when none was typed */
function rowFor(i: AccountInput, sealed: string): Pick<AccountRow, 'imap_host' | 'imap_port' | 'imap_security' | 'smtp_host' | 'smtp_port' | 'smtp_security' | 'username' | 'auth' | 'secret_sealed' | 'verify_certificate'> {
  return {
    imap_host: i.imap.host, imap_port: i.imap.port, imap_security: i.imap.security, smtp_host: i.smtp.host, smtp_port: i.smtp.port, smtp_security: i.smtp.security,
    username: i.username, auth: i.auth, secret_sealed: sealed, verify_certificate: i.verifyCertificate,
  }
}

const addressList = (v: unknown, name: string, required = false): string[] => {
  const raw = v === undefined || v === null ? [] : Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,;]/) : null
  if (!raw) throw new HttpError(422, 'invalid', `${name} is a list of addresses.`, name)
  const out = raw.map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean)
  for (const a of out) if (!validAddress(a)) throw new HttpError(422, 'invalid', `"${a}" is not an e-mail address.`, name)
  if (required && !out.length) throw new HttpError(422, 'invalid', 'Add at least one recipient.', name)
  if (out.length > 100) throw new HttpError(422, 'invalid', `${name}: at most 100 addresses.`, name)
  return out
}

interface MessageRow {
  id: string; account_id: string; role: string; uid_validity: string; uid: string; message_id: string; in_reply_to: string; refs: string
  subject: string; from_name: string; from_addr: string; to_list: unknown; cc_list: unknown; reply_to: unknown; sent_on: unknown; size: number
  seen: boolean; flagged: boolean; answered: boolean; has_attachments: boolean; snippet: string; body_state: string; body_text: string; body_html: string
  remote_images: number; attachments: unknown; thread_key: string
  /** list and message only: the conversation's categories and whether it has a note */
  categories?: string[]; has_note?: boolean
}
const LIST_COLS = 'id, account_id, role, subject, from_name, from_addr, to_list, sent_on, seen, flagged, answered, has_attachments, snippet, thread_key'
/** the categories and the note of the row's conversation (the messages table as m) */
const threadCols = (): string =>
  `(SELECT COALESCE(array_agg(tc.category_id ORDER BY tc.created_on), '{}') FROM ${T.threadCategories()} tc WHERE tc.thread_key = m.thread_key) AS categories,
   EXISTS (SELECT 1 FROM ${T.threads()} th WHERE th.thread_key = m.thread_key AND th.note <> '') AS has_note`
const jsonOf = (v: unknown): unknown => (typeof v === 'string' ? JSON.parse(v) : v)
const listItem = (r: MessageRow) => ({
  id: r.id, accountId: r.account_id, folder: r.role, subject: r.subject, from: { name: r.from_name, address: r.from_addr }, to: jsonOf(r.to_list),
  date: iso(r.sent_on), seen: r.seen, flagged: r.flagged, answered: r.answered, hasAttachments: r.has_attachments, snippet: r.snippet,
  ...(r.categories ? { categories: r.categories, hasNote: !!r.has_note } : {}),
})

interface CategoryRow { id: string; name: string; color: string; important: boolean; sort: number }
const categoryView = (r: CategoryRow) => ({ id: r.id, name: r.name, color: r.color, important: r.important })
function categoryInput(b: Record<string, unknown>, prev?: CategoryRow): { name: string; color: MailColor; important: boolean } {
  const name = S(b.name ?? prev?.name, 'name', 40, true)
  if (b.important !== undefined && typeof b.important !== 'boolean') throw new HttpError(422, 'invalid', 'important is true or false.', 'important')
  return { name, color: colorOf(b.color ?? prev?.color ?? 'sky') as MailColor, important: (b.important as boolean | undefined) ?? prev?.important ?? false }
}
/** a conversation's categories and note */
async function threadOf(d: SqlDb, key: string): Promise<{ threadKey: string; categories: string[]; note: string }> {
  const cats = await d.query<{ category_id: string }>(`SELECT category_id FROM ${T.threadCategories()} WHERE thread_key = $1 ORDER BY created_on`, [key])
  const note = (await d.query<{ note: string }>(`SELECT note FROM ${T.threads()} WHERE thread_key = $1`, [key]))[0]?.note ?? ''
  return { threadKey: key, categories: cats.map((c) => c.category_id), note }
}

/** a mailbox that signs in through Microsoft (index.ts flows): never by a password */
const useMicrosoftSignIn = (): HttpError => new HttpError(422, 'invalid', 'Outlook.com and Microsoft 365 mailboxes are added with "Sign in with Microsoft" (Mail > Accounts > Outlook), not with a password.', 'auth')

/** a sign-in at Microsoft under way: the device code stays here, never sent to the page */
interface MsFlow {
  clientId: string; deviceCode: string; expiresAt: number; intervalMs: number; nextAt: number
  email: string; label: string; fromName: string; color: string
  /** Sign in again of this mailbox; null: a new mailbox */
  accountId: string | null
  /** the mailbox being stored after the sign-in (a second poll at that moment waits for it) */
  finishing: Promise<unknown> | null
}

export function mailRoutes(router: Router, services: CoreServices): void {
  const flows = new Map<string, MsFlow>()
  const db = (): SqlDb => {
    if (!personalFor(services).personal) throw new HttpError(404, 'not-found', 'Unknown API route.')
    const d = services.state.db
    if (!d) throw new HttpError(503, 'unavailable', 'The database is not configured yet.')
    return d
  }
  const body = (ctx: Ctx): Record<string, unknown> => {
    const b = ctx.body
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new HttpError(422, 'invalid', 'Request body must be a JSON object.')
    return b as Record<string, unknown>
  }
  const account = async (d: SqlDb, id: string): Promise<AccountRow> => {
    const a = (await d.query<AccountRow>(`SELECT * FROM ${T.accounts()} WHERE id = $1`, [id]))[0]
    if (!a) throw notFound('Mail account')
    return a
  }
  const message = async (d: SqlDb, id: string): Promise<MessageRow> => {
    const m = (await d.query<MessageRow>(`SELECT * FROM ${T.messages()} WHERE id = $1`, [id]))[0]
    if (!m) throw notFound()
    return m
  }
  /** a message listed from its headers only: its body now, from the server */
  const ensureBody = async (d: SqlDb, m: MessageRow): Promise<MessageRow> => {
    if (m.body_state === 'full') return m
    const raw = await fetchRaw(services, d, m)
    if (raw.length > MAIL_LIMITS.maxBytes) throw new HttpError(413, 'invalid', 'This message is too large to show here. Open it in the provider\'s webmail.')
    const p = parseMessage(raw)
    const b = storedBody(p)
    const rows = await d.query<MessageRow>(
      `UPDATE ${T.messages()} SET body_state = 'full', body_text = $2, body_html = $3, remote_images = $4, attachments = $5::jsonb, has_attachments = $6, snippet = $7 WHERE id = $1 RETURNING *`,
      [m.id, b.text, b.html, b.remoteImages, JSON.stringify(b.attachments), b.attachments.length > 0, (b.text || '').replace(/\s+/g, ' ').trim().slice(0, 200)],
    )
    return rows[0] ?? m
  }

  router.add('GET', '/mail/presets', async () => {
    db()
    return { presets: MAIL_PRESETS }
  }, { auth: 'user' })

  router.add('GET', '/mail/accounts', async () => {
    const d = db()
    const rows = await d.query<AccountRow>(`SELECT * FROM ${T.accounts()} ORDER BY sort, created_on`)
    const counts = await d.query<{ account_id: string; n: number }>(`SELECT account_id, count(*)::int AS n FROM ${T.messages()} WHERE role = 'inbox' AND NOT seen GROUP BY account_id`)
    const unread = new Map(counts.map((c) => [c.account_id, c.n]))
    return { accounts: rows.map((a) => accountView(a, unread.get(a.id) ?? 0)) }
  }, { auth: 'user' })

  router.add('POST', '/mail/accounts/check', async (ctx) => {
    const d = db()
    const b = body(ctx)
    const prev = typeof b.id === 'string' ? await account(d, b.id) : undefined
    const i = accountInput(b, prev)
    if (i.auth === 'oauth2') throw useMicrosoftSignIn()
    if (!i.password && !prev?.secret_sealed) throw new HttpError(422, 'invalid', 'Enter the password (or app password).', 'password')
    const r = rowFor(i, prev?.secret_sealed ?? '')
    return checkAccount(imapSettingsOf(services, r, i.password), smtpSettingsOf(services, r, i.password))
  }, { auth: 'user' })

  router.add('POST', '/mail/accounts', async (ctx) => {
    const d = db()
    const b = body(ctx)
    const i = accountInput(b)
    if (i.auth === 'oauth2') throw useMicrosoftSignIn()
    if (!i.password) throw new HttpError(422, 'invalid', 'Enter the password (or app password).', 'password')
    const dup = await d.query(`SELECT 1 FROM ${T.accounts()} WHERE lower(email) = lower($1)`, [i.email])
    if (dup.length) throw new HttpError(409, 'conflict', `${i.email} is already added.`, 'email')
    if (b.skipCheck !== true) {
      const r = rowFor(i, '')
      const c = await checkAccount(imapSettingsOf(services, r, i.password), smtpSettingsOf(services, r, i.password))
      if (!c.imap.ok || !c.smtp.ok) throw new HttpError(422, 'invalid', [c.imap.problem, c.smtp.problem].filter(Boolean).join(' '), undefined, { check: c })
    }
    const id = services.uid('mbox')
    const sort = (await d.query<{ n: number }>(`SELECT COALESCE(max(sort), 0)::int + 1 AS n FROM ${T.accounts()}`))[0]!.n
    // a new mailbox gets a colour no other one has yet (the first of the palette once all are taken)
    const used = new Set((await d.query<{ color: string }>(`SELECT color FROM ${T.accounts()}`)).map((r) => r.color))
    const color = i.color || MAIL_COLORS.find((c) => !used.has(c)) || MAIL_COLORS[(sort - 1) % MAIL_COLORS.length]!
    await d.exec(
      `INSERT INTO ${T.accounts()} (id, label, email, from_name, preset, imap_host, imap_port, imap_security, smtp_host, smtp_port, smtp_security, username, auth, secret_sealed, sent_copy, sync_enabled, verify_certificate, sort, color)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
      [id, i.label, i.email, i.fromName, i.preset, i.imap.host, i.imap.port, i.imap.security, i.smtp.host, i.smtp.port, i.smtp.security, i.username, i.auth,
        services.secrets.encrypt(i.password), i.sentCopy, i.syncEnabled, i.verifyCertificate, sort, color],
    )
    if (i.syncEnabled) syncSoon(services, id, 100)
    void refreshWatchers(services).catch(() => {})
    return accountView(await account(d, id), 0)
  }, { auth: 'user' })

  router.add('PATCH', '/mail/accounts/:id', async (ctx) => {
    const d = db()
    const prev = await account(d, ctx.params.id!)
    const b = body(ctx)
    const i = accountInput(b, prev)
    // the way of signing in stays: a Microsoft mailbox signs in again through Microsoft, never with a password
    if (i.auth !== prev.auth) throw useMicrosoftSignIn()
    const sealed = i.password && i.auth === 'password' ? services.secrets.encrypt(i.password) : prev.secret_sealed
    // a changed server or address means another mailbox: its copy here starts again
    const otherMailbox = i.imap.host !== prev.imap_host || i.imap.port !== prev.imap_port || i.username !== prev.username
    await d.tx(async (t) => {
      await t.exec(
        `UPDATE ${T.accounts()} SET label=$2, email=$3, from_name=$4, preset=$5, imap_host=$6, imap_port=$7, imap_security=$8, smtp_host=$9, smtp_port=$10, smtp_security=$11,
           username=$12, auth=$13, secret_sealed=$14, sent_copy=$15, sync_enabled=$16, verify_certificate=$17, color=$18, last_error = NULL WHERE id = $1`,
        [prev.id, i.label, i.email, i.fromName, i.preset, i.imap.host, i.imap.port, i.imap.security, i.smtp.host, i.smtp.port, i.smtp.security, i.username, i.auth, sealed, i.sentCopy, i.syncEnabled, i.verifyCertificate, i.color],
      )
      if (otherMailbox) {
        await t.exec(`DELETE FROM ${T.messages()} WHERE account_id = $1`, [prev.id])
        await t.exec(`DELETE FROM ${T.folders()} WHERE account_id = $1`, [prev.id])
      }
    })
    if (i.syncEnabled) syncSoon(services, prev.id, 100)
    void refreshWatchers(services).catch(() => {})
    const n = (await d.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${T.messages()} WHERE account_id = $1 AND role = 'inbox' AND NOT seen`, [prev.id]))[0]!.n
    return accountView(await account(d, prev.id), n)
  }, { auth: 'user' })

  router.add('DELETE', '/mail/accounts/:id', async (ctx) => {
    const d = db()
    const r = await d.exec(`DELETE FROM ${T.accounts()} WHERE id = $1`, [ctx.params.id])
    if (!r.affectedRows) throw notFound('Mail account')
    void refreshWatchers(services).catch(() => {})
    return { ok: true }
  }, { auth: 'user' })

  router.add('POST', '/mail/sync', async (ctx) => {
    const d = db()
    const b = (ctx.body && typeof ctx.body === 'object' ? ctx.body : {}) as Record<string, unknown>
    if (b.accountId !== undefined) {
      if (typeof b.accountId !== 'string') throw new HttpError(422, 'invalid', 'accountId must be text.', 'accountId')
      await account(d, b.accountId)
      return { results: [await syncAccount(services, d, b.accountId)] }
    }
    return { results: await syncAll(services, d) }
  }, { auth: 'user' })

  router.add('GET', '/mail/messages', async (ctx) => {
    const d = db()
    const where: string[] = []
    const params: unknown[] = []
    const p = (v: unknown) => { params.push(v); return `$${params.length}` }
    const folder = ctx.query.get('folder') ?? 'inbox'
    const acct = ctx.query.get('account')
    // all = received and sent (Spam only on its own); f:<path> = another folder of one mailbox
    if (folder === 'all') where.push(`role IN ('inbox', 'sent')`)
    else {
      if (!isFolderKey(folder)) throw new HttpError(422, 'invalid', 'folder is inbox, sent, junk, all or f: and a folder of one mailbox.', 'folder')
      if (folder.startsWith('f:') && !acct) throw new HttpError(422, 'invalid', 'A folder other than Inbox, Sent and Spam needs account.', 'account')
      where.push(`role = ${p(folder)}`)
    }
    if (acct) where.push(`account_id = ${p(acct)}`)
    if (ctx.query.get('unread') === '1') where.push('NOT seen')
    if (ctx.query.get('flagged') === '1') where.push('flagged')
    // the conversations marked with an important category, or with one category, across every mailbox
    if (ctx.query.get('important') === '1') where.push(`thread_key IN (SELECT tc.thread_key FROM ${T.threadCategories()} tc JOIN ${T.categories()} c ON c.id = tc.category_id WHERE c.important)`)
    const cat = ctx.query.get('category')
    if (cat) where.push(`thread_key IN (SELECT thread_key FROM ${T.threadCategories()} WHERE category_id = ${p(cat)})`)
    const q = (ctx.query.get('q') ?? '').trim().slice(0, 200)
    if (q) {
      const like = p('%' + q.replace(/[\\%_]/g, (m) => '\\' + m) + '%')
      where.push(`(subject ILIKE ${like} OR from_name ILIKE ${like} OR from_addr ILIKE ${like} OR to_list::text ILIKE ${like} OR cc_list::text ILIKE ${like} OR body_text ILIKE ${like} OR snippet ILIKE ${like})`)
    }
    const before = ctx.query.get('before')
    if (before) {
      const [at, id] = before.split('|')
      const when = new Date(at ?? '')
      if (Number.isNaN(when.getTime()) || !id) throw new HttpError(422, 'invalid', 'before is not valid.', 'before')
      where.push(`(sent_on, id) < (${p(when)}, ${p(id)})`)
    }
    const limit = Math.min(Math.max(Number(ctx.query.get('limit')) || 50, 1), 200)
    const rows = await d.query<MessageRow>(
      `SELECT ${LIST_COLS}, ${threadCols()} FROM ${T.messages()} m ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY sent_on DESC, id DESC LIMIT ${limit + 1}`, params)
    const more = rows.length > limit
    const page = rows.slice(0, limit)
    const last = page[page.length - 1]
    return { messages: page.map(listItem), next: more && last ? `${iso(last.sent_on)}|${last.id}` : null }
  }, { auth: 'user' })

  router.add('GET', '/mail/messages/:id', async (ctx) => {
    const d = db()
    const m = await ensureBody(d, await message(d, ctx.params.id!))
    if (!m.seen) {
      await d.exec(`UPDATE ${T.messages()} SET seen = true, flags_dirty = true WHERE id = $1`, [m.id])
      m.seen = true
      syncSoon(services, m.account_id)
    }
    return {
      ...listItem(m), cc: jsonOf(m.cc_list), replyTo: jsonOf(m.reply_to), messageId: m.message_id, references: m.refs,
      text: m.body_text, hasHtml: !!m.body_html, remoteImages: m.remote_images, attachments: jsonOf(m.attachments),
      ...(await threadOf(d, m.thread_key)),
    }
  }, { auth: 'user' })

  /* ---------------------------------------------- actions on the mail server: flags, Trash, Spam, Archive, Undo */

  // { ids, action: seen | unseen | flag | unflag | trash | junk | notjunk | archive | delete, permanent? }
  // seen/flag: here at once, on the server at the next sync. A move: on the server now, with an Undo token.
  // delete (for good) only with permanent: true; trash on a mailbox without Trash answers noTrash (ask, then permanent)
  router.add('POST', '/mail/messages/actions', async (ctx) => {
    const d = db()
    const b = body(ctx)
    if (!Array.isArray(b.ids) || !b.ids.length || b.ids.length > 500 || b.ids.some((x) => typeof x !== 'string')) throw new HttpError(422, 'invalid', 'ids is a list of 1 to 500 message ids.', 'ids')
    const ids = [...new Set(b.ids as string[])]
    const action = String(b.action)
    const flagChange: Record<string, string> = { seen: 'seen = true', unseen: 'seen = false', flag: 'flagged = true', unflag: 'flagged = false' }
    if (flagChange[action]) {
      const rows = await d.query<{ account_id: string }>(`UPDATE ${T.messages()} SET ${flagChange[action]}, flags_dirty = true WHERE id = ANY($1::text[]) RETURNING account_id`, [ids])
      for (const a of new Set(rows.map((r) => r.account_id))) syncSoon(services, a)
      return { done: rows.length, undo: null, noTrash: [], problems: [] }
    }
    if (!MOVE_ACTIONS.includes(action as MoveAction)) throw new HttpError(422, 'invalid', 'action is seen, unseen, flag, unflag, trash, junk, notjunk, archive or delete.', 'action')
    if (action === 'delete' && b.permanent !== true) throw new HttpError(422, 'invalid', 'Deleting for good needs permanent: true.', 'permanent')
    const rows = await d.query<MoveRow>(`SELECT id, account_id, role, uid_validity, uid, message_id FROM ${T.messages()} WHERE id = ANY($1::text[])`, [ids])
    if (!rows.length) throw notFound()
    return moveMessages(services, d, rows, action as MoveAction, { permanent: b.permanent === true })
  }, { auth: 'user' })

  router.add('POST', '/mail/undo', async (ctx) => {
    const d = db()
    const token = S(body(ctx).token, 'token', 100, true)
    const r = await undoMove(services, d, token)
    if (!r) throw new HttpError(409, 'conflict', 'It is too late to undo this.')
    return r
  }, { auth: 'user' })

  /* ---------------------------------------------- categories and notes, kept here (never on the mail server) */

  router.add('GET', '/mail/categories', async () => {
    const d = db()
    const rows = await d.query<CategoryRow & { threads: number }>(
      `SELECT c.*, (SELECT count(*)::int FROM ${T.threadCategories()} tc WHERE tc.category_id = c.id) AS threads FROM ${T.categories()} c ORDER BY c.sort, c.created_on`)
    return { categories: rows.map((r) => ({ ...categoryView(r), threads: r.threads })), colors: MAIL_COLORS }
  }, { auth: 'user' })

  router.add('POST', '/mail/categories', async (ctx) => {
    const d = db()
    const c = categoryInput(body(ctx))
    if ((await d.query(`SELECT 1 FROM ${T.categories()} WHERE lower(name) = lower($1)`, [c.name])).length) throw new HttpError(409, 'conflict', `There is already a category "${c.name}".`, 'name')
    const n = (await d.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${T.categories()}`))[0]!.n
    if (n >= 50) throw new HttpError(422, 'invalid', 'At most 50 categories.')
    const id = services.uid('mcat')
    await d.exec(`INSERT INTO ${T.categories()} (id, name, color, important, sort) VALUES ($1, $2, $3, $4, $5)`, [id, c.name, c.color, c.important, n + 1])
    return categoryView((await d.query<CategoryRow>(`SELECT * FROM ${T.categories()} WHERE id = $1`, [id]))[0]!)
  }, { auth: 'user' })

  router.add('PATCH', '/mail/categories/:id', async (ctx) => {
    const d = db()
    const prev = (await d.query<CategoryRow>(`SELECT * FROM ${T.categories()} WHERE id = $1`, [ctx.params.id]))[0]
    if (!prev) throw notFound('Category')
    const c = categoryInput(body(ctx), prev)
    if ((await d.query(`SELECT 1 FROM ${T.categories()} WHERE lower(name) = lower($1) AND id <> $2`, [c.name, prev.id])).length) throw new HttpError(409, 'conflict', `There is already a category "${c.name}".`, 'name')
    await d.exec(`UPDATE ${T.categories()} SET name = $2, color = $3, important = $4 WHERE id = $1`, [prev.id, c.name, c.color, c.important])
    return categoryView((await d.query<CategoryRow>(`SELECT * FROM ${T.categories()} WHERE id = $1`, [prev.id]))[0]!)
  }, { auth: 'user' })

  router.add('DELETE', '/mail/categories/:id', async (ctx) => {
    const d = db()
    // the conversations lose this category; their mail stays
    const r = await d.exec(`DELETE FROM ${T.categories()} WHERE id = $1`, [ctx.params.id])
    if (!r.affectedRows) throw notFound('Category')
    return { ok: true }
  }, { auth: 'user' })

  // { categories?: [ids], note? } for the whole conversation of a message
  router.add('PUT', '/mail/messages/:id/thread', async (ctx) => {
    const d = db()
    const m = await message(d, ctx.params.id!)
    const b = body(ctx)
    await d.tx(async (t) => {
      if (b.categories !== undefined) {
        if (!Array.isArray(b.categories) || b.categories.length > 50 || b.categories.some((x) => typeof x !== 'string')) throw new HttpError(422, 'invalid', 'categories is a list of category ids.', 'categories')
        const want = [...new Set(b.categories as string[])]
        const known = new Set((await t.query<{ id: string }>(`SELECT id FROM ${T.categories()} WHERE id = ANY($1::text[])`, [want])).map((r) => r.id))
        const unknown = want.filter((x) => !known.has(x))
        if (unknown.length) throw new HttpError(422, 'invalid', 'Unknown category.', 'categories')
        await t.exec(`DELETE FROM ${T.threadCategories()} WHERE thread_key = $1 AND NOT (category_id = ANY($2::text[]))`, [m.thread_key, want])
        for (const c of want) await t.exec(`INSERT INTO ${T.threadCategories()} (thread_key, category_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [m.thread_key, c])
      }
      if (b.note !== undefined) {
        if (typeof b.note !== 'string' || b.note.length > 2000) throw new HttpError(422, 'invalid', 'note is text of at most 2000 characters.', 'note')
        const note = b.note.trim()
        if (note) await t.exec(`INSERT INTO ${T.threads()} (thread_key, note) VALUES ($1, $2) ON CONFLICT (thread_key) DO UPDATE SET note = EXCLUDED.note, modified_on = now()`, [m.thread_key, note])
        else await t.exec(`DELETE FROM ${T.threads()} WHERE thread_key = $1`, [m.thread_key])
      }
    })
    return threadOf(d, m.thread_key)
  }, { auth: 'user' })

  router.add('PATCH', '/mail/messages/:id', async (ctx) => {
    const d = db()
    const b = body(ctx)
    for (const k of ['seen', 'flagged'] as const) if (b[k] !== undefined && typeof b[k] !== 'boolean') throw new HttpError(422, 'invalid', `${k} is true or false.`, k)
    if (b.seen === undefined && b.flagged === undefined) throw new HttpError(422, 'invalid', 'Nothing to change: give seen.')
    const rows = await d.query<MessageRow>(
      `UPDATE ${T.messages()} SET seen = COALESCE($2, seen), flagged = COALESCE($3, flagged), flags_dirty = true WHERE id = $1 RETURNING ${LIST_COLS}`,
      [ctx.params.id, b.seen ?? null, b.flagged ?? null])
    if (!rows.length) throw notFound()
    syncSoon(services, rows[0]!.account_id)
    return listItem(rows[0]!)
  }, { auth: 'user' })

  router.add('GET', '/mail/messages/:id/html', async (ctx) => {
    const d = db()
    const m = await ensureBody(d, await message(d, ctx.params.id!))
    const inner = m.body_html || textToHtml(m.body_text)
    const page = `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>
html,body{margin:0;padding:0;background:#fff;color:#1f1f1f;font:14px/1.5 -apple-system,"Segoe UI",Roboto,sans-serif;word-wrap:break-word}
body{padding:16px}img{max-width:100%;height:auto}table{max-width:100%}pre{white-space:pre-wrap}a{color:#0b57d0}blockquote{margin:0 0 0 .5em;padding-left:.75em;border-left:2px solid #ddd;color:#555}
</style></head><body>${inner}</body></html>`
    return {
      raw: true as const,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        // the mail's HTML never runs script, never fetches anything, and opens links outside the app
        'Content-Security-Policy': "sandbox allow-popups allow-popups-to-escape-sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; frame-ancestors 'self'; form-action 'none'; base-uri 'none'",
        'Referrer-Policy': 'no-referrer',
        'Cache-Control': 'private, no-store',
      },
      body: Buffer.from(page, 'utf8'),
    }
  }, { auth: 'user' })

  router.add('GET', '/mail/messages/:id/attachments/:index', async (ctx) => {
    const d = db()
    const m = await message(d, ctx.params.id!)
    const index = Number(ctx.params.index)
    if (!Number.isInteger(index) || index < 0) throw notFound('Attachment')
    const raw = await fetchRaw(services, d, m)
    if (raw.length > MAIL_LIMITS.maxBytes) throw new HttpError(413, 'invalid', 'This message is too large to read here. Open it in the provider\'s webmail.')
    const p = parseMessage(raw)
    const a = p.attachments[index]
    const data = p.attachmentData[index]
    if (!a || !data) throw notFound('Attachment')
    const name = a.fileName || 'attachment'
    const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
    return {
      raw: true as const,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(data.length),
        'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "sandbox; default-src 'none'",
        'Cache-Control': 'private, no-store',
      },
      body: data,
    }
  }, { auth: 'user' })

  router.add('POST', '/mail/send', async (ctx) => {
    const d = db()
    const b = body(ctx)
    const a = await account(d, S(b.accountId, 'accountId', 100, true))
    const to = addressList(b.to, 'to', true)
    const cc = addressList(b.cc, 'cc')
    const bcc = addressList(b.bcc, 'bcc')
    const subject = S(b.subject, 'subject', 500)
    if (typeof b.text !== 'string' || b.text.length > 1_000_000) throw new HttpError(422, 'invalid', 'text is the message (at most 1 MB).', 'text')
    let inReplyTo: string | undefined
    let references: string | undefined
    let original: MessageRow | undefined
    if (b.replyTo !== undefined && b.replyTo !== null) {
      original = await message(d, S(b.replyTo, 'replyTo', 100, true))
      const mid = original.message_id.trim()
      if (/^<[^<>\s]{1,300}>$/.test(mid)) {
        inReplyTo = mid
        const refs = (original.refs.match(/<[^<>\s]{1,300}>/g) ?? []).slice(-20)
        references = [...refs, mid].join(' ')
      }
    }
    const r = await sendMail(services, d, { account: a, to, cc, bcc, subject, text: b.text, inReplyTo, references })
    if (original) await d.exec(`UPDATE ${T.messages()} SET answered = true, flags_dirty = true WHERE id = $1`, [original.id])
    syncSoon(services, a.id, 300)
    return r
  }, { auth: 'user', maxBodyMB: 2 })

  /* ---------------------------------------------- the folders of one mailbox */

  router.add('GET', '/mail/folders', async (ctx) => {
    const d = db()
    const a = await account(d, S(ctx.query.get('account'), 'account', 100, true))
    return { accountId: a.id, folders: await listFolders(services, d, a.id, { fresh: ctx.query.get('fresh') === '1' }) }
  }, { auth: 'user' })

  router.add('POST', '/mail/folders/sync', async (ctx) => {
    const d = db()
    const b = body(ctx)
    const a = await account(d, S(b.accountId, 'accountId', 100, true))
    if (typeof b.path !== 'string' || !b.path || b.path.length > 1000 || /[\r\n\0]/.test(b.path)) throw new HttpError(422, 'invalid', 'path is the folder\'s name on the server.', 'path')
    return syncNamedFolder(services, d, a.id, b.path)
  }, { auth: 'user' })

  /* ---------------------------------------------- Sign in with Microsoft (oauth.ts): device code, then XOAUTH2 */

  router.add('GET', '/mail/oauth/microsoft', async () => {
    const d = db()
    const c = await msClientId(d)
    return { configured: !!c, source: c?.source ?? null, clientId: c?.clientId ?? '', env: MS_CLIENT_ENV, scopes: MS_SCOPES.split(' '), tenant: MS_OAUTH.tenant }
  }, { auth: 'user' })

  router.add('PUT', '/mail/oauth/microsoft', async (ctx) => {
    const d = db()
    const b = body(ctx)
    if (typeof b.clientId !== 'string') throw new HttpError(422, 'invalid', 'clientId is text.', 'clientId')
    await saveMsClientId(d, b.clientId)
    const c = await msClientId(d)
    return { configured: !!c, source: c?.source ?? null, clientId: c?.clientId ?? '' }
  }, { auth: 'user' })

  router.add('POST', '/mail/oauth/microsoft/start', async (ctx) => {
    const d = db()
    const b = body(ctx)
    const c = await msClientId(d)
    if (!c) throw new HttpError(422, 'invalid', 'Sign in with Microsoft needs your app\'s client id first (Mail > Accounts > Outlook).', 'clientId')
    let reconnect: AccountRow | undefined
    if (b.accountId !== undefined && b.accountId !== null && b.accountId !== '') {
      reconnect = await account(d, S(b.accountId, 'accountId', 100, true))
      if (reconnect.auth !== 'oauth2') throw new HttpError(422, 'invalid', 'This mailbox signs in with a password.', 'accountId')
    }
    const email = reconnect?.email ?? S(b.email, 'email', 254, true)
    if (!validAddress(email)) throw new HttpError(422, 'invalid', `"${email}" is not an e-mail address.`, 'email')
    if (!reconnect && (await d.query(`SELECT 1 FROM ${T.accounts()} WHERE lower(email) = lower($1)`, [email])).length) throw new HttpError(409, 'conflict', `${email} is already added.`, 'email')
    const color = reconnect ? '' : colorOf(b.color ?? '', true)
    let code
    try {
      code = await startDeviceCode(c.clientId)
    } catch (e) {
      throw new HttpError(502, 'unavailable', e instanceof OAuthError ? e.message : String(e))
    }
    const now = Date.now()
    for (const [k, f] of flows) if (f.expiresAt < now) flows.delete(k)
    if (flows.size >= 20) flows.delete(flows.keys().next().value!)
    const flowId = services.uid('msflow')
    flows.set(flowId, {
      clientId: c.clientId, deviceCode: code.deviceCode, expiresAt: now + code.expiresIn * 1000, intervalMs: code.interval * 1000, nextAt: now + code.interval * 1000,
      email, label: reconnect ? reconnect.label : S(b.label, 'label', 100) || email, fromName: reconnect ? reconnect.from_name : S(b.fromName, 'fromName', 100), color,
      accountId: reconnect?.id ?? null, finishing: null,
    })
    return { flowId, userCode: code.userCode, verificationUri: code.verificationUri, expiresIn: code.expiresIn, interval: code.interval, message: code.message }
  }, { auth: 'user' })

  router.add('POST', '/mail/oauth/microsoft/poll', async (ctx) => {
    const d = db()
    const flowId = S(body(ctx).flowId, 'flowId', 100, true)
    const f = flows.get(flowId)
    if (!f || f.expiresAt < Date.now()) {
      flows.delete(flowId)
      return { status: 'expired' as const, problem: 'The code expired before the sign-in was finished. Start again for a new code.' }
    }
    if (f.finishing) return f.finishing
    // Microsoft asks not to be asked more often than its interval
    if (Date.now() < f.nextAt) return { status: 'pending' as const, interval: Math.ceil(f.intervalMs / 1000) }
    f.nextAt = Date.now() + f.intervalMs
    let r
    try {
      r = await pollDeviceCode(f.clientId, f.deviceCode)
    } catch (e) {
      throw new HttpError(502, 'unavailable', e instanceof OAuthError ? e.message : String(e))
    }
    if (r.status === 'pending' || r.status === 'slow_down') {
      if (r.status === 'slow_down') f.intervalMs += 5000
      f.nextAt = Date.now() + f.intervalMs
      return { status: 'pending' as const, interval: Math.ceil(f.intervalMs / 1000) }
    }
    if (r.status !== 'done') {
      flows.delete(flowId)
      return r
    }
    const tokens = r.tokens
    f.finishing = (async () => {
      const sealed = sealTokens(services, tokens)
      let id = f.accountId
      if (id) {
        await d.exec(`UPDATE ${T.accounts()} SET secret_sealed = $2, last_error = NULL WHERE id = $1`, [id, sealed])
      } else {
        id = services.uid('mbox')
        const sort = (await d.query<{ n: number }>(`SELECT COALESCE(max(sort), 0)::int + 1 AS n FROM ${T.accounts()}`))[0]!.n
        const used = new Set((await d.query<{ color: string }>(`SELECT color FROM ${T.accounts()}`)).map((x) => x.color))
        const color = f.color || MAIL_COLORS.find((x) => !used.has(x)) || MAIL_COLORS[(sort - 1) % MAIL_COLORS.length]!
        const { imap, smtp } = MS_OAUTH
        const preset = presetByKey('outlook')!
        await d.exec(
          `INSERT INTO ${T.accounts()} (id, label, email, from_name, preset, imap_host, imap_port, imap_security, smtp_host, smtp_port, smtp_security, username, auth, secret_sealed, sent_copy, sync_enabled, verify_certificate, sort, color)
           VALUES ($1,$2,$3,$4,'outlook',$5,$6,$7,$8,$9,$10,$11,'oauth2',$12,$13,true,$14,$15,$16)`,
          [id, f.label, f.email, f.fromName, imap.host, imap.port, imap.security, smtp.host, smtp.port, smtp.security, f.email, sealed, preset.sentCopy,
            !(isLoopback(imap.host) && isLoopback(smtp.host)), sort, color],
        )
      }
      // one sign-in to the mailbox now, so a mailbox without IMAP (turned off by its administrator) says so at once
      let problem: string | null = null
      let c = null
      try {
        c = await openAccountImap(services, d, await account(d, id))
        await c.list()
      } catch (e) {
        problem = e instanceof HttpError ? e.message : mailProblem(e, 'IMAP')
        await d.exec(`UPDATE ${T.accounts()} SET last_error = $2 WHERE id = $1`, [id, problem])
      } finally {
        await c?.logout()
      }
      syncSoon(services, id, 100)
      void refreshWatchers(services).catch(() => {})
      const n = (await d.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${T.messages()} WHERE account_id = $1 AND role = 'inbox' AND NOT seen`, [id]))[0]!.n
      return { status: 'done' as const, account: accountView(await account(d, id), n), problem }
    })()
    try {
      return await f.finishing
    } finally {
      flows.delete(flowId)
    }
  }, { auth: 'user' })

  // an AI draft for the compose box (ai.ts): never sent from here. The model is the assistant's (assistant/access.ts).
  // { mode: reply, messageId, instruction?, text? } | { mode: compose, accountId?, instruction, subject?, text? } |
  // { mode: improve, accountId?, instruction?, text } -> { ok: true, subject?, text } | { ok: false, setup, problem }
  router.add('POST', '/mail/ai', async (ctx) => {
    const d = db()
    const b = body(ctx)
    const mode = b.mode as DraftMode
    if (!DRAFT_MODES.includes(mode)) throw new HttpError(422, 'invalid', 'mode is reply, compose or improve.', 'mode')
    const instruction = S(b.instruction, 'instruction', AI_LIMITS.instruction)
    if (b.text !== undefined && (typeof b.text !== 'string' || b.text.length > 200_000)) throw new HttpError(422, 'invalid', 'text is what is in the box.', 'text')
    const text = typeof b.text === 'string' ? b.text : ''
    const subject = S(b.subject, 'subject', 500)
    let me: AccountRow | undefined
    let thread: ThreadMail[] | undefined
    if (mode === 'reply') {
      const m = await ensureBody(d, await message(d, S(b.messageId, 'messageId', 100, true)))
      me = await account(d, m.account_id)
      // the conversation: only this mailbox's mail, found by the Message-IDs this one refers to
      const ids = [...new Set((`${m.refs} ${m.in_reply_to}`.match(/<[^<>\s]{1,300}>/g) ?? []))].slice(-20)
      const earlier = ids.length ? await d.query<MessageRow>(
        `SELECT * FROM ${T.messages()} WHERE account_id = $1 AND message_id = ANY($2) AND id <> $3 ORDER BY sent_on DESC, id DESC LIMIT ${AI_LIMITS.thread}`, [m.account_id, ids, m.id]) : []
      const of = (r: MessageRow): ThreadMail => ({ fromName: r.from_name, fromAddr: r.from_addr, date: iso(r.sent_on) ?? '', subject: r.subject, text: r.body_state === 'full' ? r.body_text : r.snippet })
      thread = [of(m), ...earlier.map(of)]
    } else {
      if (b.accountId !== undefined && b.accountId !== null && b.accountId !== '') me = await account(d, S(b.accountId, 'accountId', 100, true))
      if (mode === 'compose' && !instruction.trim() && !text.trim()) throw new HttpError(422, 'invalid', 'Say in a few words what the mail should say.', 'instruction')
      if (mode === 'improve' && !text.trim()) throw new HttpError(422, 'invalid', 'There is no text to rewrite yet.', 'text')
    }
    const p = draftPrompt({ mode, instruction, me: { name: me?.from_name ?? '', email: me?.email ?? '' }, thread, subject, text })
    const r = await askModelOnce(services, d, { purpose: `mail_${mode}`, system: p.system, message: p.message, maxTokens: AI_LIMITS.answerTokens })
    if (!r.ok) return r
    return { ok: true as const, ...parseDraft(mode, r.text) }
  }, { auth: 'user', maxBodyMB: 1 })
}
