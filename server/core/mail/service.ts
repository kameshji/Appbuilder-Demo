/**
 * PA Studio Mail's work with the mail servers (D93, docs/plan/personal-mail-spec.md): signing in, syncing INBOX and
 * Sent into the device's database, sending, a copy in Sent, the timer and IMAP IDLE. The routes are in index.ts.
 *
 * Sync of one folder: SELECT read-only; a changed UIDVALIDITY starts the folder again; read state and deletions are
 * refreshed for the newest cached messages; new messages by UID after the last one seen (the newest MAIL_LIMITS.first
 * on the first sync, then at most MAIL_LIMITS.perRun per run, oldest first so nothing is skipped). Read state changed
 * here is written back (flags_dirty) at the start of the next sync of the account.
 */
import { HttpError } from '../contracts.ts'
import type { SqlDb } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { currentEnvironment } from '../env-context.ts'
import { personalFor } from '../personal/edition.ts'
import { errText, log } from '../util.ts'
import { applyInviteReplies } from '../calendar/invites.ts'
import { SmtpError, buildMime, sendSmtp, verifySmtp, type MailMessage, type SmtpSettings } from '../identity/smtp.ts'
import { ImapError, classifyFolders, findSentFolder, findUseFolder, openImap, uidSet, type FolderEntry, type ImapConnection, type ImapSettings, type MailboxInfo } from './imap.ts'
import { accessTokenFor } from './oauth.ts'
import { parseHeaders, parseMessage, snippetOf, splitMessage, type Address, type ParsedMessage } from './mime.ts'
import { cleanHtml } from './sanitize.ts'

/** changed by tests only */
export const MAIL_LIMITS = {
  /** messages of a folder on its first sync */
  first: 300,
  /** new messages per folder and sync run */
  perRun: 200,
  /** larger messages are listed from their headers and fetched when opened */
  bodyBytes: 2 * 1024 * 1024,
  /** the largest message read at all */
  maxBytes: 25 * 1024 * 1024,
  /** cached messages whose flags are refreshed each run */
  flagWindow: 500,
  /** stored text and cleaned HTML */
  textChars: 200_000,
  htmlChars: 2_000_000,
  /** one inline image made a data: URL */
  inlineImageBytes: 400_000,
  timeoutMs: 20_000,
  /** messages of the Spam folder on its first sync (spam folders are often large) */
  firstJunk: 50,
  /** how long an Undo of a move stays possible */
  undoMs: 15 * 60_000,
  /** messages of another folder (Drafts, Archive, Trash, the person's own) when it is first opened */
  firstFolder: 100,
  /** folders whose unread counts are asked for (STATUS) */
  statusFolders: 60,
  /** how long a mailbox's folder list is kept before it is asked for again */
  folderListMs: 2 * 60_000,
}

/** junk: the provider's Spam / Junk folder, read so "Not spam" can bring a message back */
export type Role = 'inbox' | 'sent' | 'junk'
export const ROLES: Role[] = ['inbox', 'sent', 'junk']
/**
 * Where a cached message is: one of the three folders every sync reads (Role), or another folder of the account read
 * when it is opened ('f:' + its path on the server: Drafts, Archive, Trash, the person's own folders).
 */
export type FolderKey = Role | `f:${string}`
export const folderKeyOf = (path: string): `f:${string}` => `f:${path}`
export const isFolderKey = (v: string): v is FolderKey => (ROLES as string[]).includes(v) || (v.startsWith('f:') && v.length > 2 && v.length <= 1002 && !/[\r\n\0]/.test(v))

/** the conversation of a message (ddl.ts): the start of References, else In-Reply-To, else its own Message-ID */
export function threadKeyOf(refs: string, inReplyTo: string, messageId: string, id: string): string {
  const first = (s: string) => /<[^<>\s]+>/.exec(s)?.[0]
  return first(refs) ?? first(inReplyTo) ?? first(messageId) ?? `id:${id}`
}

export interface AccountRow {
  id: string; label: string; email: string; from_name: string; preset: string; color: string
  imap_host: string; imap_port: number; imap_security: string
  smtp_host: string; smtp_port: number; smtp_security: string
  username: string; auth: string; secret_sealed: string; sent_copy: string; sync_enabled: boolean; verify_certificate: boolean
  sort: number; last_sync_on: unknown; last_error: string | null; created_on: unknown
}

export const T = {
  accounts: (): string => `"${currentEnvironment().schema}"."ab_mail_accounts"`,
  folders: (): string => `"${currentEnvironment().schema}"."ab_mail_folders"`,
  messages: (): string => `"${currentEnvironment().schema}"."ab_mail_messages"`,
  categories: (): string => `"${currentEnvironment().schema}"."ab_mail_categories"`,
  threadCategories: (): string => `"${currentEnvironment().schema}"."ab_mail_thread_categories"`,
  threads: (): string => `"${currentEnvironment().schema}"."ab_mail_threads"`,
}

/* ------------------------------------------------------------------ settings of an account */

export function imapSettingsOf(services: CoreServices, a: Pick<AccountRow, 'imap_host' | 'imap_port' | 'imap_security' | 'username' | 'auth' | 'secret_sealed' | 'verify_certificate'>, password?: string): ImapSettings {
  return {
    host: a.imap_host, port: a.imap_port, security: a.imap_security as ImapSettings['security'], username: a.username,
    password: password ?? secretOf(services, a), verifyCertificate: a.verify_certificate, timeoutMs: MAIL_LIMITS.timeoutMs,
  }
}
export function smtpSettingsOf(services: CoreServices, a: Pick<AccountRow, 'smtp_host' | 'smtp_port' | 'smtp_security' | 'username' | 'auth' | 'secret_sealed' | 'verify_certificate'>, password?: string): SmtpSettings {
  return {
    host: a.smtp_host, port: a.smtp_port, security: a.smtp_security as SmtpSettings['security'], username: a.username,
    password: password ?? secretOf(services, a), verifyCertificate: a.verify_certificate, timeoutMs: MAIL_LIMITS.timeoutMs,
  }
}
function secretOf(services: CoreServices, a: Pick<AccountRow, 'auth' | 'secret_sealed'>): string {
  // an OAuth account has no password: its sealed secret is the tokens (oauth.ts), sent as an access token
  if (a.auth === 'oauth2' || !a.secret_sealed) return ''
  try {
    return services.secrets.decrypt(a.secret_sealed)
  } catch {
    throw new HttpError(422, 'invalid', 'The stored password cannot be read (the workspace\'s secret key changed). Enter the password again in the account\'s settings.')
  }
}

/**
 * Signs in to an account's IMAP server: with its password, or (Sign in with Microsoft) with an access token that is
 * renewed first when it is about to expire, and once more when the server refuses it.
 */
export async function openAccountImap(services: CoreServices, d: SqlDb, a: AccountRow): Promise<ImapConnection> {
  if (a.auth !== 'oauth2') return openImap(imapSettingsOf(services, a))
  const base = imapSettingsOf(services, a)
  try {
    return await openImap({ ...base, password: undefined, accessToken: await accessTokenFor(services, d, a) })
  } catch (e) {
    if (!(e instanceof ImapError && e.kind === 'auth')) throw e
    return openImap({ ...base, password: undefined, accessToken: await accessTokenFor(services, d, a, { force: true }) })
  }
}

/** sends through an account's SMTP server, as openAccountImap signs in */
async function sendThroughAccount(services: CoreServices, d: SqlDb, a: AccountRow, msg: MailMessage, mime: { data: string; messageId: string }): Promise<void> {
  if (a.auth !== 'oauth2') {
    await sendSmtp(smtpSettingsOf(services, a), msg, mime)
    return
  }
  const base = smtpSettingsOf(services, a)
  try {
    await sendSmtp({ ...base, password: undefined, accessToken: await accessTokenFor(services, d, a) }, msg, mime)
  } catch (e) {
    // a refused sign-in happens before anything is sent: safe to try once more with a renewed token
    if (!(e instanceof SmtpError && (e.code === 535 || e.code === 534 || e.code === 530))) throw e
    await sendSmtp({ ...base, password: undefined, accessToken: await accessTokenFor(services, d, a, { force: true }) }, msg, mime)
  }
}

/** a mail server's refusal as the person should read it (never with the password) */
export function mailProblem(e: unknown, side: 'IMAP' | 'SMTP'): string {
  if (e instanceof HttpError) return e.message
  if (e instanceof ImapError) {
    if (e.kind === 'auth') return `${side}: the server refused the sign-in. Check the user name and password (an app password for Gmail, Yahoo and iCloud). ${e.message.replace(/^The mail server refused the sign-in[^:]*: /, '')}`.slice(0, 400)
    return `${side}: ${e.message}`.slice(0, 400)
  }
  if (e instanceof SmtpError) {
    if (e.code === 535 || e.code === 534) return `${side}: the server refused the sign-in. Check the user name and password. ${e.message}`.slice(0, 400)
    return `${side}: ${e.message}`.slice(0, 400)
  }
  return `${side}: ${errText(e)}`.slice(0, 400)
}

/** signs in to both servers without changing anything: the account's "Check" */
export async function checkAccount(imap: ImapSettings, smtp: SmtpSettings): Promise<{ imap: { ok: boolean; problem: string | null; sentFolder: string | null }; smtp: { ok: boolean; problem: string | null } }> {
  const [i, s] = await Promise.all([
    (async () => {
      let c: ImapConnection | null = null
      try {
        c = await openImap(imap)
        const boxes = await c.list()
        return { ok: true, problem: null, sentFolder: findSentFolder(boxes) }
      } catch (e) {
        return { ok: false, problem: mailProblem(e, 'IMAP'), sentFolder: null }
      } finally {
        await c?.logout()
      }
    })(),
    (async () => {
      try {
        await verifySmtp(smtp)
        return { ok: true, problem: null }
      } catch (e) {
        return { ok: false, problem: mailProblem(e, 'SMTP') }
      }
    })(),
  ])
  return { imap: i, smtp: s }
}

/* ------------------------------------------------------------------ one message into a row */

const flagsOf = (flags: string[]) => {
  const f = new Set(flags.map((x) => x.toLowerCase()))
  return { seen: f.has('\\seen'), flagged: f.has('\\flagged'), answered: f.has('\\answered') }
}

/** the stored form of a parsed message: text, cleaned HTML with its own images, the attachments that are not shown */
export function storedBody(p: ParsedMessage): { text: string; html: string; remoteImages: number; attachments: { index: number; fileName: string; contentType: string; size: number }[] } {
  const cid: Record<string, string> = {}
  const used = new Set<number>()
  p.attachments.forEach((a, i) => {
    if (a.contentId && /^image\/(png|jpeg|gif|webp)$/.test(a.contentType) && a.size <= MAIL_LIMITS.inlineImageBytes && p.html.includes(a.contentId)) {
      cid[a.contentId] = `data:${a.contentType};base64,${p.attachmentData[i]!.toString('base64')}`
      used.add(i)
    }
  })
  const clean = p.html ? cleanHtml(p.html, cid) : { html: '', remoteImages: 0 }
  return {
    text: p.text.slice(0, MAIL_LIMITS.textChars),
    html: clean.html.length > MAIL_LIMITS.htmlChars ? '' : clean.html,
    remoteImages: clean.remoteImages,
    attachments: p.attachments.filter((_, i) => !used.has(i)).map((a) => ({ index: a.index, fileName: a.fileName, contentType: a.contentType, size: a.size })),
  }
}

const json = (v: unknown) => JSON.stringify(v)
const firstAddr = (l: Address[]): Address => l[0] ?? { name: '', address: '' }

async function insertMessage(services: CoreServices, d: SqlDb, accountId: string, role: FolderKey, uidValidity: number, item: { uid: number; flags: string[]; size: number | null; internalDate: Date | null }, raw: Buffer, headersOnly: boolean): Promise<boolean> {
  let p: ParsedMessage
  if (headersOnly) {
    const head = parseMessage(Buffer.concat([splitMessage(raw).head, Buffer.from('\r\n\r\n')]))
    p = { ...head, text: '', html: '', attachments: [], attachmentData: [] }
  } else p = parseMessage(raw)
  const body = headersOnly ? { text: '', html: '', remoteImages: 0, attachments: [] } : storedBody(p)
  const f = flagsOf(item.flags)
  const from = firstAddr(p.from)
  const sentOn = item.internalDate ?? p.date ?? new Date()
  const hasAttachments = headersOnly ? /multipart\/(mixed|related)/i.test(String(parseHeaders(splitMessage(raw).head).get('content-type')?.[0] ?? '')) : body.attachments.length > 0
  const id = services.uid('mail')
  const r = await d.exec(
    `INSERT INTO ${T.messages()} (id, account_id, role, uid_validity, uid, message_id, in_reply_to, refs, subject, from_name, from_addr, to_list, cc_list, reply_to,
       sent_on, size, seen, flagged, answered, has_attachments, snippet, body_state, body_text, body_html, remote_images, attachments, thread_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,$14::jsonb,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26::jsonb,$27)
     ON CONFLICT (account_id, role, uid_validity, uid) DO NOTHING`,
    [id, accountId, role, uidValidity, item.uid, p.messageId, p.inReplyTo, p.references, p.subject.slice(0, 1000), from.name.slice(0, 300), from.address.slice(0, 300),
      json(p.to.slice(0, 100)), json(p.cc.slice(0, 100)), json(p.replyTo.slice(0, 10)), sentOn, item.size ?? raw.length, f.seen, f.flagged, f.answered, hasAttachments,
      headersOnly ? '' : snippetOf(body.text, p.html), headersOnly ? 'headers' : 'full', body.text, body.html, body.remoteImages, json(body.attachments),
      threadKeyOf(p.references, p.inReplyTo, p.messageId, id).slice(0, 1000)],
  )
  return r.affectedRows > 0
}

/* ------------------------------------------------------------------ sync */

interface FolderRow { role: FolderKey; path: string; uid_validity: string; last_uid: string }

/** read state and stars changed here, written to the server: per folder, by the path each folder key stands for */
async function pushDirtyFlags(c: ImapConnection, d: SqlDb, accountId: string, paths: Partial<Record<FolderKey, string>>): Promise<void> {
  const rows = await d.query<{ id: string; role: FolderKey; uid: string; uid_validity: string; seen: boolean; flagged: boolean; answered: boolean }>(
    `SELECT id, role, uid, uid_validity, seen, flagged, answered FROM ${T.messages()} WHERE account_id = $1 AND flags_dirty`, [accountId])
  for (const role of [...new Set(rows.map((r) => r.role))]) {
    const mine = rows.filter((r) => r.role === role)
    const path = paths[role]
    if (!mine.length || !path) continue
    const info = await c.select(path, false)
    const current = mine.filter((r) => Number(r.uid_validity) === info.uidValidity)
    const set = (pick: (r: (typeof current)[number]) => boolean) => uidSet(current.filter(pick).map((r) => Number(r.uid)))
    await c.uidStore(set((r) => r.seen), '+FLAGS.SILENT', ['\\Seen'])
    await c.uidStore(set((r) => !r.seen), '-FLAGS.SILENT', ['\\Seen'])
    await c.uidStore(set((r) => r.flagged), '+FLAGS.SILENT', ['\\Flagged'])
    await c.uidStore(set((r) => !r.flagged), '-FLAGS.SILENT', ['\\Flagged'])
    // answered is only ever set (a reply was sent)
    await c.uidStore(set((r) => r.answered), '+FLAGS.SILENT', ['\\Answered'])
    await d.exec(`UPDATE ${T.messages()} SET flags_dirty = false WHERE id = ANY($1::text[])`, [mine.map((r) => r.id)])
  }
}

async function syncFolder(services: CoreServices, c: ImapConnection, d: SqlDb, accountId: string, role: FolderKey, path: string): Promise<number> {
  const info = await c.select(path, true)
  const prev = (await d.query<FolderRow>(`SELECT role, path, uid_validity, last_uid FROM ${T.folders()} WHERE account_id = $1 AND role = $2`, [accountId, role]))[0]
  let last = prev && Number(prev.uid_validity) === info.uidValidity ? Number(prev.last_uid) : 0
  if (prev && (Number(prev.uid_validity) !== info.uidValidity || prev.path !== path)) {
    await d.exec(`DELETE FROM ${T.messages()} WHERE account_id = $1 AND role = $2`, [accountId, role])
    last = 0
  }
  await d.exec(
    `INSERT INTO ${T.folders()} (account_id, role, path, uid_validity, last_uid) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (account_id, role) DO UPDATE SET path = EXCLUDED.path, uid_validity = EXCLUDED.uid_validity, last_uid = EXCLUDED.last_uid`,
    [accountId, role, path, info.uidValidity, last])

  // read state and deletions of what is cached
  const cached = await d.query<{ id: string; uid: string; flags_dirty: boolean }>(
    `SELECT id, uid, flags_dirty FROM ${T.messages()} WHERE account_id = $1 AND role = $2 ORDER BY uid DESC LIMIT $3`, [accountId, role, MAIL_LIMITS.flagWindow])
  if (cached.length) {
    const present = new Map<number, string[]>()
    if (info.exists > 0) {
      const min = Math.min(...cached.map((r) => Number(r.uid)))
      for (const it of await c.uidFetch(`${min}:${Math.max(last, min)}`, '(UID FLAGS)')) present.set(it.uid, it.flags)
    }
    const gone = cached.filter((r) => !present.has(Number(r.uid))).map((r) => r.id)
    if (gone.length) await d.exec(`DELETE FROM ${T.messages()} WHERE id = ANY($1::text[])`, [gone])
    for (const r of cached) {
      const fl = present.get(Number(r.uid))
      if (!fl || r.flags_dirty) continue
      const f = flagsOf(fl)
      await d.exec(`UPDATE ${T.messages()} SET seen = $2, flagged = $3, answered = $4 WHERE id = $1 AND NOT flags_dirty AND (seen, flagged, answered) IS DISTINCT FROM ($2, $3, $4)`, [r.id, f.seen, f.flagged, f.answered])
    }
  }

  // new messages
  let uids: number[] = []
  if (info.exists > 0) {
    if (last === 0) uids = (await c.uidSearch('ALL')).sort((a, b) => a - b).slice(-(role === 'junk' ? MAIL_LIMITS.firstJunk : role.startsWith('f:') ? MAIL_LIMITS.firstFolder : MAIL_LIMITS.first))
    else uids = (await c.uidSearch(`UID ${last + 1}:*`)).filter((u) => u > last).sort((a, b) => a - b).slice(0, MAIL_LIMITS.perRun)
  }
  let added = 0
  if (uids.length) {
    const meta = await c.uidFetch(uidSet(uids), '(UID FLAGS RFC822.SIZE INTERNALDATE)')
    const byUid = new Map(meta.map((m) => [m.uid, m]))
    const small = meta.filter((m) => (m.size ?? 0) <= MAIL_LIMITS.bodyBytes).map((m) => m.uid)
    const big = meta.filter((m) => (m.size ?? 0) > MAIL_LIMITS.bodyBytes).map((m) => m.uid)
    for (let i = 0; i < small.length; i += 20) {
      for (const it of await c.uidFetch(uidSet(small.slice(i, i + 20)), '(UID BODY.PEEK[])', { timeoutMs: 120_000 })) {
        const raw = it.body['BODY[]']
        const m = byUid.get(it.uid)
        if (raw && m && await insertMessage(services, d, accountId, role, info.uidValidity, m, raw, false)) {
          added++
          // a guest's answer to a meeting invite (Accept / Decline) marks it on the event
          if (role === 'inbox') await applyInviteReplies(services, d, parseMessage(raw)).catch((e) => log('warn', `reading an invite reply failed: ${errText(e)}`))
        }
      }
    }
    for (let i = 0; i < big.length; i += 50) {
      for (const it of await c.uidFetch(uidSet(big.slice(i, i + 50)), '(UID BODY.PEEK[HEADER])')) {
        const raw = it.body['BODY[HEADER]']
        const m = byUid.get(it.uid)
        if (raw && m && await insertMessage(services, d, accountId, role, info.uidValidity, m, raw, true)) added++
      }
    }
    last = Math.max(last, ...uids)
  }
  await d.exec(`UPDATE ${T.folders()} SET last_uid = $3, synced_on = now() WHERE account_id = $1 AND role = $2`, [accountId, role, last])
  return added
}

export interface SyncResult { accountId: string; ok: boolean; problem: string | null; added: { inbox: number; sent: number; junk: number }; sentFolder: string | null }

/** INBOX and Sent of one account; one sync of an account at a time (a second call waits for the running one) */
export async function syncAccount(services: CoreServices, d: SqlDb, accountId: string): Promise<SyncResult> {
  const s = stateOf(services)
  const running = s.busy.get(accountId)
  if (running) return running
  const run = (async (): Promise<SyncResult> => {
    const a = (await d.query<AccountRow>(`SELECT * FROM ${T.accounts()} WHERE id = $1`, [accountId]))[0]
    if (!a) throw new HttpError(404, 'not-found', 'Mail account not found.')
    const result: SyncResult = { accountId, ok: false, problem: null, added: { inbox: 0, sent: 0, junk: 0 }, sentFolder: null }
    let c: ImapConnection | null = null
    try {
      c = await openAccountImap(services, d, a)
      const boxes: MailboxInfo[] = await c.list()
      const inbox = boxes.find((b) => b.name.toUpperCase() === 'INBOX')?.name ?? 'INBOX'
      const sent = findSentFolder(boxes)
      const junk = findUseFolder(boxes, 'junk')
      result.sentFolder = sent
      // the other folders opened here before: their read state goes back too
      const others = Object.fromEntries((await d.query<FolderRow>(`SELECT role, path FROM ${T.folders()} WHERE account_id = $1 AND role LIKE 'f:%'`, [accountId]))
        .filter((f) => boxes.some((b) => b.name === f.path)).map((f) => [f.role, f.path]))
      await pushDirtyFlags(c, d, accountId, { ...others, inbox, ...(sent ? { sent } : {}), ...(junk ? { junk } : {}) })
      result.added.inbox = await syncFolder(services, c, d, accountId, 'inbox', inbox)
      if (sent) result.added.sent = await syncFolder(services, c, d, accountId, 'sent', sent)
      if (junk) result.added.junk = await syncFolder(services, c, d, accountId, 'junk', junk)
      result.ok = true
      await d.exec(`UPDATE ${T.accounts()} SET last_sync_on = now(), last_error = NULL WHERE id = $1`, [accountId])
    } catch (e) {
      result.problem = mailProblem(e, 'IMAP')
      await d.exec(`UPDATE ${T.accounts()} SET last_sync_on = now(), last_error = $2 WHERE id = $1`, [accountId, result.problem]).catch(() => {})
    } finally {
      await c?.logout()
    }
    return result
  })()
  s.busy.set(accountId, run)
  try {
    return await run
  } finally {
    s.busy.delete(accountId)
  }
}

export async function syncAll(services: CoreServices, d: SqlDb): Promise<SyncResult[]> {
  const ids = await d.query<{ id: string }>(`SELECT id FROM ${T.accounts()} WHERE sync_enabled ORDER BY sort, created_on`)
  const out: SyncResult[] = []
  for (const r of ids) out.push(await syncAccount(services, d, r.id))
  return out
}

/* ------------------------------------------------------------------ the folders of a mailbox */

export interface FolderView extends FolderEntry {
  /** what the message list asks for: inbox / sent / junk (read by every sync), else 'f:' + the path (read when opened) */
  key: FolderKey
  /** from STATUS; null when the server did not say */
  unread: number | null
  total: number | null
}

const keyOfEntry = (e: FolderEntry): FolderKey => (e.kind === 'inbox' || e.kind === 'sent' || e.kind === 'junk' ? e.kind : folderKeyOf(e.path))

/**
 * The folders of one mailbox as its server lists them (LIST, RFC 6154 flags and name fallbacks: imap.ts
 * classifyFolders), with unread counts (STATUS) where the server answers. Kept for MAIL_LIMITS.folderListMs unless
 * `fresh`. The copy here of a folder that is gone from the server goes too.
 */
export async function listFolders(services: CoreServices, d: SqlDb, accountId: string, o: { fresh?: boolean } = {}): Promise<FolderView[]> {
  const s = stateOf(services)
  const cacheKey = `${currentEnvironment().schema}\u0000${accountId}`
  const hit = s.folderLists.get(cacheKey)
  if (hit && !o.fresh && Date.now() - hit.at < MAIL_LIMITS.folderListMs) return hit.folders
  const a = (await d.query<AccountRow>(`SELECT * FROM ${T.accounts()} WHERE id = $1`, [accountId]))[0]
  if (!a) throw new HttpError(404, 'not-found', 'Mail account not found.')
  let c: ImapConnection | null = null
  let out: FolderView[]
  try {
    c = await openAccountImap(services, d, a)
    const entries = classifyFolders(await c.list())
    out = []
    for (const [i, e] of entries.entries()) {
      let counts: { messages: number; unseen: number } | null = null
      if (i < MAIL_LIMITS.statusFolders) counts = await c.status(e.path).catch(() => null)
      out.push({ ...e, key: keyOfEntry(e), unread: counts?.unseen ?? null, total: counts?.messages ?? null })
    }
  } catch (e) {
    if (e instanceof HttpError) throw e
    throw new HttpError(502, 'unavailable', mailProblem(e, 'IMAP'))
  } finally {
    await c?.logout()
  }
  const keep = out.filter((f) => f.key.startsWith('f:')).map((f) => f.key)
  await d.exec(`DELETE FROM ${T.messages()} WHERE account_id = $1 AND role LIKE 'f:%' AND NOT (role = ANY($2::text[]))`, [accountId, keep])
  await d.exec(`DELETE FROM ${T.folders()} WHERE account_id = $1 AND role LIKE 'f:%' AND NOT (role = ANY($2::text[]))`, [accountId, keep])
  s.folderLists.set(cacheKey, { at: Date.now(), folders: out })
  return out
}

/**
 * Reads one folder of a mailbox now (the person opened it): Inbox, Sent and Spam with the whole account's sync; any
 * other folder on its own, the newest MAIL_LIMITS.firstFolder messages the first time, new ones after that.
 */
export async function syncNamedFolder(services: CoreServices, d: SqlDb, accountId: string, path: string): Promise<{ key: FolderKey; added: number; ok: boolean; problem: string | null }> {
  const s = stateOf(services)
  const lockKey = `${currentEnvironment().schema}\u0000${accountId}\u0000${path}`
  const running = s.folderBusy.get(lockKey)
  if (running) return running
  const run = (async () => {
    const a = (await d.query<AccountRow>(`SELECT * FROM ${T.accounts()} WHERE id = $1`, [accountId]))[0]
    if (!a) throw new HttpError(404, 'not-found', 'Mail account not found.')
    let c: ImapConnection | null = null
    let key: FolderKey = folderKeyOf(path)
    try {
      c = await openAccountImap(services, d, a)
      const entry = classifyFolders(await c.list()).find((e) => e.path === path)
      if (!entry) throw new HttpError(404, 'not-found', 'This folder is no longer on the mail server. Refresh the folder list.')
      key = keyOfEntry(entry)
      if (key.startsWith('f:')) {
        // what was read or starred here in this folder goes to the server first
        await pushDirtyFlags(c, d, accountId, { [key]: path })
        const added = await syncFolder(services, c, d, accountId, key, path)
        return { key, added, ok: true, problem: null }
      }
    } catch (e) {
      if (e instanceof HttpError) throw e
      return { key, added: 0, ok: false, problem: mailProblem(e, 'IMAP') }
    } finally {
      await c?.logout()
    }
    const r = await syncAccount(services, d, accountId)
    return { key, added: key === 'inbox' || key === 'sent' || key === 'junk' ? r.added[key] : 0, ok: r.ok, problem: r.problem }
  })()
  s.folderBusy.set(lockKey, run)
  try {
    return await run
  } finally {
    s.folderBusy.delete(lockKey)
  }
}

/* ------------------------------------------------------------------ one message from the server */

async function withFolder<T>(services: CoreServices, d: SqlDb, m: { account_id: string; role: string; uid_validity: string }, fn: (c: ImapConnection) => Promise<T>, readOnly = true): Promise<T> {
  const a = (await d.query<AccountRow>(`SELECT * FROM ${T.accounts()} WHERE id = $1`, [m.account_id]))[0]
  const f = (await d.query<FolderRow>(`SELECT role, path, uid_validity, last_uid FROM ${T.folders()} WHERE account_id = $1 AND role = $2`, [m.account_id, m.role]))[0]
  if (!a || !f) throw new HttpError(404, 'not-found', 'Message not found.')
  let c: ImapConnection | null = null
  try {
    c = await openAccountImap(services, d, a)
    const info = await c.select(f.path, readOnly)
    if (info.uidValidity !== Number(m.uid_validity)) throw new HttpError(409, 'conflict', 'The folder changed on the mail server. Refresh and open the message again.')
    return await fn(c)
  } catch (e) {
    if (e instanceof HttpError) throw e
    throw new HttpError(502, 'unavailable', mailProblem(e, 'IMAP'))
  } finally {
    await c?.logout()
  }
}

/** the whole message from the server (for a message listed from its headers, and for attachments) */
export async function fetchRaw(services: CoreServices, d: SqlDb, m: { account_id: string; role: string; uid_validity: string; uid: string }): Promise<Buffer> {
  return withFolder(services, d, m, async (c) => {
    const items = await c.uidFetch(String(Number(m.uid)), '(UID BODY.PEEK[])', { timeoutMs: 180_000 })
    const raw = items[0]?.body['BODY[]']
    if (!raw) throw new HttpError(404, 'not-found', 'The message is no longer on the mail server.')
    return raw
  })
}

/* ------------------------------------------------------------------ sending */

/* ------------------------------------------------------------------ moving and deleting on the server */

/** trash: to the Trash folder; junk: to Spam; notjunk: from Spam back to the INBOX; archive: to Archive (or All Mail); delete: for good */
export type MoveAction = 'trash' | 'junk' | 'notjunk' | 'archive' | 'delete'
export const MOVE_ACTIONS: MoveAction[] = ['trash', 'junk', 'notjunk', 'archive', 'delete']
export interface MoveRow { id: string; account_id: string; role: string; uid_validity: string; uid: string; message_id: string }
export interface MoveResult {
  /** messages moved or deleted */
  done: number
  /** Undo of this move, for MAIL_LIMITS.undoMs (null for a delete for good) */
  undo: string | null
  /** messages whose mailbox has no Trash: deleted for good only when asked again with permanent */
  noTrash: string[]
  /** what could not be done, in plain words */
  problems: string[]
}
interface UndoEntry { accountId: string; from: string; back: string; uids: number[]; messageIds: string[] }
const WHERE: Record<Exclude<MoveAction, 'delete' | 'notjunk'>, { use: 'trash' | 'junk' | 'archive'; none: string }> = {
  trash: { use: 'trash', none: 'has no Trash folder' },
  junk: { use: 'junk', none: 'has no Spam or Junk folder' },
  archive: { use: 'archive', none: 'has no Archive folder' },
}

/**
 * Moves messages on their mail servers (one connection per mailbox): to Trash, Spam or Archive, back from Spam, or
 * deleted for good. The copy here goes at once (a moved message comes back by the next sync if it is moved back).
 * Delete for good happens only with `permanent` (asked when a mailbox has no Trash) or for the action 'delete'.
 */
export async function moveMessages(services: CoreServices, d: SqlDb, rows: MoveRow[], action: MoveAction, o: { permanent?: boolean } = {}): Promise<MoveResult> {
  const out: MoveResult = { done: 0, undo: null, noTrash: [], problems: [] }
  const undo: UndoEntry[] = []
  const byAccount = new Map<string, MoveRow[]>()
  for (const r of rows) byAccount.set(r.account_id, [...(byAccount.get(r.account_id) ?? []), r])
  for (const [accountId, mine] of byAccount) {
    const a = (await d.query<AccountRow>(`SELECT * FROM ${T.accounts()} WHERE id = $1`, [accountId]))[0]
    if (!a) continue
    const folders = await d.query<FolderRow>(`SELECT role, path, uid_validity, last_uid FROM ${T.folders()} WHERE account_id = $1`, [accountId])
    let c: ImapConnection | null = null
    try {
      c = await openAccountImap(services, d, a)
      const boxes = await c.list()
      const inbox = boxes.find((b) => b.name.toUpperCase() === 'INBOX')?.name ?? 'INBOX'
      let target: string | null = null
      let forGood = action === 'delete'
      if (action === 'notjunk') target = inbox
      else if (action !== 'delete') {
        target = findUseFolder(boxes, WHERE[action].use)
        if (!target && action === 'trash') {
          if (!o.permanent) {
            out.noTrash.push(...mine.map((r) => r.id))
            continue
          }
          forGood = true
        } else if (!target) {
          out.problems.push(`${a.label || a.email} ${WHERE[action].none}.`)
          continue
        }
      }
      for (const role of [...new Set(mine.map((r) => r.role))]) {
        const f = folders.find((x) => x.role === role)
        // nothing to do for a message already where it is sent; "not spam" only for what is in Spam
        const applies = action === 'notjunk' ? role === 'junk' : !(action === 'junk' && role === 'junk')
        const here = applies ? mine.filter((r) => r.role === role && f && Number(r.uid_validity) === Number(f.uid_validity)) : []
        if (!f || !here.length || (!forGood && target === f.path)) continue
        const info = await c.select(f.path, false)
        const current = here.filter((r) => Number(r.uid_validity) === info.uidValidity)
        if (!current.length) continue
        const set = uidSet(current.map((r) => Number(r.uid)))
        if (forGood) await c.uidDelete(set)
        else {
          const moved = await c.uidMove(set, target!)
          const dest = target!
          undo.push({ accountId, from: dest, back: f.path, uids: current.map((r) => moved.get(Number(r.uid)) ?? 0).filter(Boolean), messageIds: current.map((r) => r.message_id).filter((m) => /^<[^<>\s"\\]{1,300}>$/.test(m)) })
        }
        await d.exec(`DELETE FROM ${T.messages()} WHERE id = ANY($1::text[])`, [current.map((r) => r.id)])
        out.done += current.length
      }
    } catch (e) {
      out.problems.push(`${a.label || a.email}: ${mailProblem(e, 'IMAP')}`)
    } finally {
      await c?.logout()
    }
    syncSoon(services, accountId, 500)
  }
  if (undo.length) {
    const s = stateOf(services)
    const now = Date.now()
    for (const [k, v] of s.undo) if (now - v.at > MAIL_LIMITS.undoMs) s.undo.delete(k)
    out.undo = services.uid('mundo')
    s.undo.set(out.undo, { at: now, entries: undo })
  }
  return out
}

/** puts back what a move took away (by the new UIDs the server gave, else by Message-ID); null when it is too late */
export async function undoMove(services: CoreServices, d: SqlDb, token: string): Promise<{ restored: number; problems: string[] } | null> {
  const s = stateOf(services)
  const u = s.undo.get(token)
  if (!u || Date.now() - u.at > MAIL_LIMITS.undoMs) return null
  s.undo.delete(token)
  let restored = 0
  const problems: string[] = []
  for (const e of u.entries) {
    const a = (await d.query<AccountRow>(`SELECT * FROM ${T.accounts()} WHERE id = $1`, [e.accountId]))[0]
    if (!a) continue
    let c: ImapConnection | null = null
    try {
      c = await openAccountImap(services, d, a)
      await c.select(e.from, false)
      let uids = e.uids
      if (uids.length < e.messageIds.length) {
        const found = new Set(uids)
        for (const mid of e.messageIds) for (const x of await c.uidsByMessageId(mid)) found.add(x)
        uids = [...found]
      }
      if (uids.length) {
        await c.uidMove(uidSet(uids), e.back)
        restored += uids.length
      }
    } catch (err) {
      problems.push(`${a.label || a.email}: ${mailProblem(err, 'IMAP')}`)
    } finally {
      await c?.logout()
    }
    syncSoon(services, e.accountId, 300)
  }
  return { restored, problems }
}

export interface SendInput {
  account: AccountRow
  to: string[]; cc: string[]; bcc: string[]
  subject: string; text: string
  inReplyTo?: string; references?: string
  /** a meeting invite or its cancelling (server/core/calendar) */
  calendar?: MailMessage['calendar']
}

export async function sendMail(services: CoreServices, d: SqlDb, i: SendInput): Promise<{ messageId: string; copy: 'appended' | 'provider' | 'failed'; problem: string | null }> {
  const a = i.account
  const msg: MailMessage = {
    from: { address: a.email, ...(a.from_name ? { name: a.from_name } : {}) },
    to: i.to, cc: i.cc, bcc: i.bcc, subject: i.subject, text: i.text, personal: true,
    ...(i.inReplyTo ? { inReplyTo: i.inReplyTo } : {}), ...(i.references ? { references: i.references } : {}),
    ...(i.calendar ? { calendar: i.calendar } : {}),
  }
  let mime: { data: string; messageId: string }
  try {
    mime = buildMime(msg)
  } catch (e) {
    throw new HttpError(422, 'invalid', (e as Error).message)
  }
  try {
    await sendThroughAccount(services, d, a, msg, mime)
  } catch (e) {
    if (e instanceof HttpError) throw e
    throw new HttpError(502, 'unavailable', mailProblem(e, 'SMTP'))
  }
  let copy: 'appended' | 'provider' | 'failed' = 'provider'
  let problem: string | null = null
  if (a.sent_copy === 'append') {
    let c: ImapConnection | null = null
    try {
      c = await openAccountImap(services, d, a)
      const sent = findSentFolder(await c.list())
      if (!sent) throw new ImapError('No Sent folder was found on the mail server.')
      // the copy keeps the blind copies (only the sender sees it)
      const data = i.bcc.length ? `Bcc: ${i.bcc.map((x) => `<${x}>`).join(', ')}\r\n${mime.data}` : mime.data
      await c.append(sent, Buffer.from(data, 'utf8'), ['\\Seen'], new Date())
      copy = 'appended'
    } catch (e) {
      copy = 'failed'
      problem = `The mail was sent, but no copy could be put in the Sent folder. ${mailProblem(e, 'IMAP')}`
    } finally {
      await c?.logout()
    }
  }
  return { messageId: mime.messageId, copy, problem }
}

/* ------------------------------------------------------------------ the timer and IDLE */

interface Watcher { stop: () => void }
interface MailState {
  busy: Map<string, Promise<SyncResult>>
  timer: ReturnType<typeof setInterval> | null
  watchers: Map<string, Watcher>
  intervalMs: number
  idle: boolean
  started: boolean
  /** a sync asked for soon (after IDLE news or a changed read state), per account */
  soon: Map<string, ReturnType<typeof setTimeout>>
  /** moves that can still be undone (moveMessages) */
  undo: Map<string, { at: number; entries: UndoEntry[] }>
  /** each mailbox's folder list, for a short while (listFolders) */
  folderLists: Map<string, { at: number; folders: FolderView[] }>
  /** folders being read now (syncNamedFolder) */
  folderBusy: Map<string, Promise<{ key: FolderKey; added: number; ok: boolean; problem: string | null }>>
}
const states = new WeakMap<CoreServices, MailState>()
function stateOf(services: CoreServices): MailState {
  let s = states.get(services)
  if (!s) {
    s = { busy: new Map(), timer: null, watchers: new Map(), intervalMs: 5 * 60_000, idle: true, started: false, soon: new Map(), undo: new Map(), folderLists: new Map(), folderBusy: new Map() }
    states.set(services, s)
  }
  return s
}

const mailDb = (services: CoreServices): SqlDb | null => {
  const p = personalFor(services)
  if (!p.personal || !p.activated) return null
  return services.state.db ?? null
}

/** a sync of one account in a moment (several calls make one) */
export function syncSoon(services: CoreServices, accountId: string, ms = 1500): void {
  const s = stateOf(services)
  if (s.soon.has(accountId)) return
  const t = setTimeout(() => {
    s.soon.delete(accountId)
    const d = mailDb(services)
    if (d) void syncAccount(services, d, accountId).catch((e) => log('warn', `mail sync: ${errText(e)}`))
  }, ms)
  t.unref?.()
  s.soon.set(accountId, t)
}

function watch(services: CoreServices, accountId: string): Watcher {
  let stopped = false
  let current: { stop: () => void } | null = null
  let conn: ImapConnection | null = null
  let backoff = 30_000
  const loop = async () => {
    while (!stopped) {
      try {
        const d = mailDb(services)
        if (!d) return
        const a = (await d.query<AccountRow>(`SELECT * FROM ${T.accounts()} WHERE id = $1`, [accountId]))[0]
        if (!a || !a.sync_enabled) return
        conn = await openAccountImap(services, d, a)
        if (!conn.capabilities.has('IDLE')) { await conn.logout(); return }
        const boxes = await conn.list()
        await conn.select(boxes.find((b) => b.name.toUpperCase() === 'INBOX')?.name ?? 'INBOX', true)
        backoff = 30_000
        while (!stopped && !conn.closed) {
          const idle = conn.idle(() => syncSoon(services, accountId, 500), 25 * 60_000)
          current = idle
          await idle.done
          current = null
        }
      } catch (e) {
        if (stopped) return
        log('info', `mail: waiting for new mail stopped for a moment (${errText(e).slice(0, 200)}); trying again later`)
      } finally {
        conn?.close()
        conn = null
      }
      if (stopped) return
      await new Promise((r) => { const t = setTimeout(r, backoff); t.unref?.() })
      backoff = Math.min(backoff * 2, 10 * 60_000)
    }
  }
  void loop()
  return { stop: () => { stopped = true; current?.stop(); setTimeout(() => conn?.close(), 2000).unref?.() } }
}

/** starts or stops the IDLE watchers so that they match the accounts */
export async function refreshWatchers(services: CoreServices): Promise<void> {
  const s = stateOf(services)
  if (!s.started || !s.idle) return
  const d = mailDb(services)
  const ids = d ? (await d.query<{ id: string }>(`SELECT id FROM ${T.accounts()} WHERE sync_enabled`)).map((r) => r.id) : []
  for (const [id, w] of s.watchers) if (!ids.includes(id)) { w.stop(); s.watchers.delete(id) }
  for (const id of ids) if (!s.watchers.has(id)) s.watchers.set(id, watch(services, id))
}

export interface MailOptions { intervalMs?: number; idle?: boolean; firstSyncMs?: number }

/** server/main.ts and tests: the timer, IDLE and a first sync shortly after the start */
export function startMail(services: CoreServices, o: MailOptions = {}): void {
  const s = stateOf(services)
  if (o.intervalMs !== undefined) s.intervalMs = o.intervalMs
  if (o.idle !== undefined) s.idle = o.idle
  s.started = true
  if (s.timer) clearInterval(s.timer)
  const tick = () => {
    const d = mailDb(services)
    if (!d) return
    void syncAll(services, d).catch((e) => log('warn', `mail sync: ${errText(e)}`))
    void refreshWatchers(services).catch(() => {})
  }
  if (s.intervalMs > 0) {
    s.timer = setInterval(tick, s.intervalMs)
    s.timer.unref?.()
  }
  const first = setTimeout(tick, o.firstSyncMs ?? 5000)
  first.unref?.()
}

export function stopMail(services: CoreServices): void {
  const s = states.get(services)
  if (!s) return
  s.started = false
  if (s.timer) clearInterval(s.timer)
  s.timer = null
  for (const w of s.watchers.values()) w.stop()
  s.watchers.clear()
  for (const t of s.soon.values()) clearTimeout(t)
  s.soon.clear()
}
