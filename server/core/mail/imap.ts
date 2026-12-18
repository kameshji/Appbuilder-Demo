/**
 * A small IMAP4rev1 client (RFC 3501) for PA Studio Mail (docs/plan/personal-mail-spec.md, D93): implicit TLS (993),
 * STARTTLS (143, required when chosen) or plain to this computer only; LOGIN, AUTHENTICATE PLAIN and XOAUTH2; LIST,
 * SELECT / EXAMINE, UID SEARCH, UID FETCH, UID STORE, APPEND, IDLE, LOGOUT. Literals in both directions. No dependency.
 *
 * Safety rules: the host passes the outbound policy and the socket connects to the address that was checked; TLS 1.2
 * or later with the certificate verified (unless turned off for a test); a password is never sent over a plain
 * connection unless the server is on this computer; every value sent is quoted or a literal and may not hold CR or LF;
 * every command has a timeout; a response larger than `maxResponseBytes` closes the connection.
 */
import net from 'node:net'
import tls from 'node:tls'
import { assertOutboundHost } from '../net-policy.ts'

export type ImapSecurity = 'tls' | 'starttls' | 'none'

export interface ImapSettings {
  host: string
  port: number
  security: ImapSecurity
  username: string
  password?: string
  /** OAuth 2.0 access token: AUTHENTICATE XOAUTH2 instead of the password */
  accessToken?: string
  /** default true; false only for tests (self-signed certificates) */
  verifyCertificate?: boolean
  /** per command (default 20 s) */
  timeoutMs?: number
  /** the largest response accepted (default 40 MB) */
  maxResponseBytes?: number
}

export type ImapErrorKind = 'net' | 'auth' | 'no' | 'protocol'
export class ImapError extends Error {
  kind: ImapErrorKind
  constructor(message: string, kind: ImapErrorKind = 'protocol') {
    super(message)
    this.kind = kind
  }
}

/** a parsed IMAP value: atom or string, literal bytes, NIL, or a parenthesised list */
export type ImapValue = string | Buffer | null | ImapValue[]

interface Untagged { /** the words after "*", parsed */ values: ImapValue[]; /** the line as text (literals left out) */ text: string }

const isLoopbackHost = (h: string): boolean => h === 'localhost' || h === '::1' || /^127\./.test(h)

/* ------------------------------------------------------------------ the response reader */

/** one response: its text pieces with the literals between them */
type Pieces = (string | Buffer)[]

/** a tokenizer over response pieces into values (lists nested) */
export function parseValues(pieces: Pieces): ImapValue[] {
  const tokens: (ImapValue | '(' | ')')[] = []
  for (const p of pieces) {
    if (Buffer.isBuffer(p)) { tokens.push(p); continue }
    let i = 0
    const s = p
    while (i < s.length) {
      const c = s[i]!
      if (c === ' ') { i++; continue }
      if (c === '(' || c === ')') { tokens.push(c); i++; continue }
      if (c === '"') {
        let out = ''
        i++
        while (i < s.length && s[i] !== '"') {
          if (s[i] === '\\' && i + 1 < s.length) i++
          out += s[i]
          i++
        }
        i++
        tokens.push(out)
        continue
      }
      // an atom; a [section] inside it may hold spaces and parentheses (BODY[HEADER.FIELDS (DATE FROM)])
      let j = i
      let depth = 0
      while (j < s.length) {
        const d = s[j]!
        if (d === '[') depth++
        else if (d === ']') depth = Math.max(0, depth - 1)
        else if (depth === 0 && (d === ' ' || d === '(' || d === ')')) break
        j++
      }
      const atom = s.slice(i, j)
      tokens.push(atom.toUpperCase() === 'NIL' ? null : atom)
      i = j
    }
  }
  let k = 0
  const list = (): ImapValue[] => {
    const out: ImapValue[] = []
    while (k < tokens.length) {
      const t = tokens[k++]!
      if (t === ')') return out
      if (t === '(') out.push(list())
      else out.push(t as ImapValue)
    }
    return out
  }
  return list()
}

/** text of a value (literal bytes as UTF-8) */
export const str = (v: ImapValue | undefined): string => (v == null ? '' : Buffer.isBuffer(v) ? v.toString('utf8') : Array.isArray(v) ? '' : v)

/** modified UTF-7 (RFC 3501 5.1.3) to text, for showing folder names */
export function decodeMailboxName(name: string): string {
  return name.replace(/&([^-]*)-/g, (_, b: string) => {
    if (!b) return '&'
    const bytes = Buffer.from(b.replace(/,/g, '/'), 'base64')
    let out = ''
    for (let i = 0; i + 1 < bytes.length; i += 2) out += String.fromCharCode((bytes[i]! << 8) | bytes[i + 1]!)
    return out
  })
}

/** a value for a command: an atom-safe quoted string, or a literal when it is not plain ASCII */
function arg(v: string, what: string): string | { literal: Buffer } {
  if (/[\r\n\0]/.test(v)) throw new ImapError(`${what} must not contain line breaks.`)
  if (/^[\x20-\x7e]*$/.test(v)) return `"${v.replace(/[\\"]/g, '\\$&')}"`
  return { literal: Buffer.from(v, 'utf8') }
}

/** a UID set from numbers: 1,3:5,9 */
export function uidSet(uids: number[]): string {
  const s = [...new Set(uids)].filter((n) => Number.isInteger(n) && n > 0).sort((a, b) => a - b)
  const out: string[] = []
  for (let i = 0; i < s.length;) {
    let j = i
    while (j + 1 < s.length && s[j + 1] === s[j]! + 1) j++
    out.push(i === j ? String(s[i]) : `${s[i]}:${s[j]}`)
    i = j + 1
  }
  return out.join(',')
}

/* ------------------------------------------------------------------ the connection */

export interface MailboxInfo { name: string; delimiter: string; flags: string[] }
export interface SelectInfo { exists: number; uidValidity: number; uidNext: number | null; readOnly: boolean }
export interface FetchItem { seq: number; uid: number; flags: string[]; size: number | null; internalDate: Date | null; /** BODY[...] sections by their name ("BODY[]", "BODY[HEADER]") */ body: Record<string, Buffer> }

export class ImapConnection {
  capabilities = new Set<string>()
  private socket: net.Socket | tls.TLSSocket
  private buf: Buffer = Buffer.alloc(0)
  private pieces: Pieces = []
  private literalLeft = -1
  private bytesInResponse = 0
  private tagNo = 0
  private current: { tag: string; untagged: Untagged[]; resolve: (r: { status: string; text: string; untagged: Untagged[] }) => void; reject: (e: Error) => void; onContinue?: () => void; onUntagged?: (u: Untagged) => void } | null = null
  private greeting: { resolve: (u: Untagged) => void; reject: (e: Error) => void } | null = null
  private failure: Error | null = null
  private closedHandlers: ((e: Error | null) => void)[] = []
  readonly timeoutMs: number
  readonly maxResponseBytes: number

  private s: ImapSettings
  constructor(socket: net.Socket | tls.TLSSocket, s: ImapSettings) {
    this.s = s
    this.socket = socket
    this.timeoutMs = s.timeoutMs ?? 20_000
    this.maxResponseBytes = s.maxResponseBytes ?? 40 * 1024 * 1024
    this.attach(socket)
  }

  private attach(sock: net.Socket | tls.TLSSocket) {
    sock.on('data', (d: Buffer) => this.onData(d))
    sock.on('error', (e) => this.fail(new ImapError(`Connection to ${this.s.host} failed: ${e.message}`, 'net')))
    sock.on('close', () => this.fail(new ImapError(`${this.s.host} closed the connection.`, 'net')))
  }

  private fail(e: Error) {
    if (this.failure) return
    this.failure = e
    this.greeting?.reject(e)
    this.greeting = null
    this.current?.reject(e)
    this.current = null
    for (const h of this.closedHandlers) h(e)
  }

  onClose(h: (e: Error | null) => void) { this.closedHandlers.push(h) }
  get closed(): boolean { return this.failure !== null }
  get encrypted(): boolean { return (this.socket as tls.TLSSocket).encrypted === true }

  private onData(d: Buffer) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d
    this.bytesInResponse += d.length
    if (this.bytesInResponse > this.maxResponseBytes) {
      this.fail(new ImapError('The mail server sent more than this client accepts in one response.', 'protocol'))
      this.socket.destroy()
      return
    }
    for (;;) {
      if (this.literalLeft >= 0) {
        if (this.buf.length < this.literalLeft) return
        this.pieces.push(this.buf.subarray(0, this.literalLeft))
        this.buf = this.buf.subarray(this.literalLeft)
        this.literalLeft = -1
        continue
      }
      const nl = this.buf.indexOf('\r\n')
      if (nl < 0) return
      const line = this.buf.subarray(0, nl).toString('utf8')
      this.buf = this.buf.subarray(nl + 2)
      const lit = /\{(\d+)\+?\}$/.exec(line)
      if (lit) {
        this.pieces.push(line.slice(0, lit.index))
        this.literalLeft = Number(lit[1])
        continue
      }
      this.pieces.push(line)
      const pieces = this.pieces
      this.pieces = []
      this.bytesInResponse = this.buf.length
      this.onResponse(pieces)
    }
  }

  private onResponse(pieces: Pieces) {
    const text = pieces.filter((p): p is string => typeof p === 'string').join('')
    if (text.startsWith('+')) {
      this.current?.onContinue?.()
      return
    }
    if (text.startsWith('* ')) {
      const first = pieces[0] as string
      const u: Untagged = { values: parseValues([first.slice(2), ...pieces.slice(1)]), text: text.slice(2) }
      const cap = /\[CAPABILITY ([^\]]+)\]/i.exec(text)
      if (cap) this.setCaps(cap[1]!)
      if (/^CAPABILITY /i.test(u.text)) this.setCaps(u.text.slice(11))
      if (this.greeting) {
        const g = this.greeting
        this.greeting = null
        g.resolve(u)
        return
      }
      if (/^BYE\b/i.test(u.text) && !this.current) return
      if (this.current) {
        if (this.current.onUntagged) this.current.onUntagged(u)
        else this.current.untagged.push(u)
      }
      return
    }
    const m = /^(\S+) (OK|NO|BAD)\b ?(.*)$/i.exec(text)
    if (m && this.current && m[1] === this.current.tag) {
      const c = this.current
      this.current = null
      const cap = /\[CAPABILITY ([^\]]+)\]/i.exec(m[3]!)
      if (cap) this.setCaps(cap[1]!)
      c.resolve({ status: m[2]!.toUpperCase(), text: m[3]!, untagged: c.untagged })
    }
  }

  private setCaps(list: string) {
    this.capabilities = new Set(list.trim().toUpperCase().split(/\s+/))
  }

  waitGreeting(): Promise<Untagged> {
    return new Promise((resolve, reject) => {
      if (this.failure) return reject(this.failure)
      const t = setTimeout(() => { reject(new ImapError(`${this.s.host} did not greet in time.`, 'net')); this.socket.destroy() }, this.timeoutMs)
      this.greeting = { resolve: (u) => { clearTimeout(t); resolve(u) }, reject: (e) => { clearTimeout(t); reject(e) } }
    })
  }

  /**
   * Sends one command: parts are joined with spaces; a literal waits for the server's "+" before its bytes go.
   * Resolves on the tagged OK; NO and BAD reject (with `shown` instead of the command in the message).
   */
  async command(parts: (string | { literal: Buffer })[], o: { shown?: string; timeoutMs?: number; onUntagged?: (u: Untagged) => void; acceptNo?: boolean } = {}): Promise<{ status: string; text: string; untagged: Untagged[] }> {
    if (this.failure) throw this.failure
    if (this.current) throw new ImapError('One command at a time.')
    const tag = `A${(++this.tagNo).toString().padStart(4, '0')}`
    const chunks: (string | Buffer)[][] = [[]]
    let line = `${tag}`
    for (const p of parts) {
      if (typeof p === 'string') line += ' ' + p
      else {
        chunks[chunks.length - 1]!.push(`${line} {${p.literal.length}}\r\n`)
        chunks.push([p.literal])
        line = ''
      }
    }
    chunks[chunks.length - 1]!.push(line + '\r\n')
    const shown = o.shown ?? (typeof parts[0] === 'string' ? parts[0] : 'command')
    return new Promise((resolve, reject) => {
      let step = 0
      const timeout = o.timeoutMs ?? this.timeoutMs
      let t: NodeJS.Timeout | null = timeout > 0 ? setTimeout(() => {
        this.current = null
        reject(new ImapError(`The mail server did not answer "${shown}" in time.`, 'net'))
        this.socket.destroy()
      }, timeout) : null
      const done = () => { if (t) clearTimeout(t); t = null }
      this.current = {
        tag,
        untagged: [],
        resolve: (r) => {
          done()
          if (r.status === 'OK' || (o.acceptNo && r.status === 'NO')) resolve(r)
          else reject(new ImapError(`The mail server refused ${shown}: ${r.status} ${r.text.slice(0, 300)}`, 'no'))
        },
        reject: (e) => { done(); reject(e) },
        onContinue: () => {
          step++
          if (step < chunks.length) for (const c of chunks[step]!) this.socket.write(c)
        },
        onUntagged: o.onUntagged,
      }
      for (const c of chunks[0]!) this.socket.write(c)
    })
  }

  async upgrade(): Promise<void> {
    const plain = this.socket as net.Socket
    plain.removeAllListeners('data')
    plain.removeAllListeners('close')
    plain.removeAllListeners('error')
    const secure = await new Promise<tls.TLSSocket>((resolve, reject) => {
      const s = tls.connect({ socket: plain, servername: net.isIP(this.s.host) ? undefined : this.s.host, rejectUnauthorized: this.s.verifyCertificate !== false, minVersion: 'TLSv1.2' }, () => resolve(s))
      s.once('error', (e) => reject(new ImapError(`TLS failed: ${e.message}`, 'net')))
      setTimeout(() => reject(new ImapError('TLS negotiation timed out.', 'net')), this.timeoutMs).unref()
    })
    this.socket = secure
    this.attach(secure)
  }

  /** signs in with the password (LOGIN, or AUTHENTICATE PLAIN when LOGIN is disabled) or the access token (XOAUTH2) */
  async login(): Promise<void> {
    const s = this.s
    if (!this.encrypted && !isLoopbackHost(s.host)) throw new ImapError('Refusing to send the password over an unencrypted connection. Use TLS or STARTTLS.', 'auth')
    if (/[\r\n\0]/.test(s.username)) throw new ImapError('The user name must not contain line breaks.', 'auth')
    try {
      if (s.accessToken !== undefined) {
        if (/[\x00-\x1f]/.test(s.accessToken)) throw new ImapError('The access token is not valid.', 'auth')
        const token = Buffer.from(`user=${s.username}\x01auth=Bearer ${s.accessToken}\x01\x01`, 'utf8').toString('base64')
        // an error challenge ("+ <base64 JSON>") is answered with an empty line; the server then fails the command
        const tag = this.command(['AUTHENTICATE', 'XOAUTH2', token], { shown: 'the OAuth 2.0 sign-in' })
        if (this.current) this.current.onContinue = () => this.socket.write('\r\n')
        await tag
      } else if (this.capabilities.has('LOGINDISABLED') || (!this.capabilities.has('IMAP4REV1') && this.capabilities.has('AUTH=PLAIN'))) {
        const token = Buffer.from(`\0${s.username}\0${s.password ?? ''}`, 'utf8').toString('base64')
        const tag = this.command(['AUTHENTICATE', 'PLAIN'], { shown: 'the sign-in' })
        if (this.current) this.current.onContinue = () => this.socket.write(token + '\r\n')
        await tag
      } else {
        await this.command(['LOGIN', arg(s.username, 'The user name'), arg(s.password ?? '', 'The password')], { shown: 'the sign-in (user name and password hidden)' })
      }
    } catch (e) {
      if (e instanceof ImapError && e.kind === 'no') throw new ImapError(e.message, 'auth')
      throw e
    }
    if (!this.capabilities.size || !this.capabilities.has('IMAP4REV1')) await this.command(['CAPABILITY'])
  }

  async list(): Promise<MailboxInfo[]> {
    const r = await this.command(['LIST', '""', '"*"'])
    const out: MailboxInfo[] = []
    for (const u of r.untagged) {
      if (str(u.values[0]).toUpperCase() !== 'LIST') continue
      const flags = Array.isArray(u.values[1]) ? u.values[1].map((f) => str(f)) : []
      out.push({ flags, delimiter: str(u.values[2]), name: str(u.values[3]) })
    }
    return out
  }

  /** STATUS (RFC 3501 6.3.10): the number of messages and of unread ones, without selecting the folder */
  async status(name: string): Promise<{ messages: number; unseen: number }> {
    const r = await this.command(['STATUS', arg(name, 'The folder'), '(MESSAGES UNSEEN)'], { shown: `STATUS ${name}` })
    const out = { messages: 0, unseen: 0 }
    for (const u of r.untagged) {
      if (str(u.values[0]).toUpperCase() !== 'STATUS') continue
      const l = u.values[2]
      if (!Array.isArray(l)) continue
      for (let i = 0; i + 1 < l.length; i += 2) {
        const k = str(l[i]).toUpperCase()
        if (k === 'MESSAGES') out.messages = Number(str(l[i + 1])) || 0
        if (k === 'UNSEEN') out.unseen = Number(str(l[i + 1])) || 0
      }
    }
    return out
  }

  /** SELECT (read-write) or EXAMINE (read-only) a mailbox by the name the server listed */
  async select(name: string, readOnly = true): Promise<SelectInfo> {
    const r = await this.command([readOnly ? 'EXAMINE' : 'SELECT', arg(name, 'The folder')], { shown: `${readOnly ? 'EXAMINE' : 'SELECT'} ${name}` })
    let exists = 0
    let uidValidity = 0
    let uidNext: number | null = null
    for (const u of r.untagged) {
      const m = /^(\d+) EXISTS/i.exec(u.text)
      if (m) exists = Number(m[1])
      const v = /\[UIDVALIDITY (\d+)\]/i.exec(u.text)
      if (v) uidValidity = Number(v[1])
      const n = /\[UIDNEXT (\d+)\]/i.exec(u.text)
      if (n) uidNext = Number(n[1])
    }
    return { exists, uidValidity, uidNext, readOnly: /\[READ-ONLY\]/i.test(r.text) || readOnly }
  }

  /** UID SEARCH with a criteria string built by this module (never from outside) */
  async uidSearch(criteria: string): Promise<number[]> {
    if (/[\r\n]/.test(criteria)) throw new ImapError('Bad search.')
    const r = await this.command(['UID', 'SEARCH', criteria])
    const out: number[] = []
    for (const u of r.untagged) {
      if (!/^SEARCH\b/i.test(u.text)) continue
      for (const w of u.text.slice(6).trim().split(/\s+/)) if (/^\d+$/.test(w)) out.push(Number(w))
    }
    return out
  }

  /** UID FETCH: items such as "(UID FLAGS RFC822.SIZE INTERNALDATE BODY.PEEK[])" */
  async uidFetch(set: string, items: string, o: { timeoutMs?: number } = {}): Promise<FetchItem[]> {
    if (!set) return []
    if (!/^[\d,:*]+$/.test(set) || /[\r\n]/.test(items)) throw new ImapError('Bad fetch.')
    const r = await this.command(['UID', 'FETCH', set, items], { timeoutMs: o.timeoutMs })
    const out: FetchItem[] = []
    for (const u of r.untagged) {
      if (u.values.length < 3 || str(u.values[1]).toUpperCase() !== 'FETCH' || !Array.isArray(u.values[2])) continue
      const l = u.values[2]
      const item: FetchItem = { seq: Number(str(u.values[0])), uid: 0, flags: [], size: null, internalDate: null, body: {} }
      for (let i = 0; i + 1 < l.length; i += 2) {
        const key = str(l[i]).toUpperCase()
        const v = l[i + 1]
        if (key === 'UID') item.uid = Number(str(v))
        else if (key === 'FLAGS') item.flags = Array.isArray(v) ? v.map((f) => str(f)) : []
        else if (key === 'RFC822.SIZE') item.size = Number(str(v))
        else if (key === 'INTERNALDATE') {
          const d = parseInternalDate(str(v))
          item.internalDate = d
        } else if (key.startsWith('BODY[') || key === 'RFC822') {
          // BODY[]<0> -> BODY[]
          const name = key.replace(/<\d+>$/, '')
          item.body[name] = Buffer.isBuffer(v) ? v : Buffer.from(str(v), 'utf8')
        }
      }
      if (item.uid) out.push(item)
    }
    return out
  }

  async uidStore(set: string, change: '+FLAGS.SILENT' | '-FLAGS.SILENT', flags: string[]): Promise<void> {
    if (!set) return
    if (!/^[\d,:]+$/.test(set) || flags.some((f) => !/^\\?[A-Za-z$]+$/.test(f))) throw new ImapError('Bad store.')
    await this.command(['UID', 'STORE', set, change, `(${flags.join(' ')})`])
  }

  /**
   * Moves messages to another folder: UID MOVE (RFC 6851) when the server has it, else UID COPY, \Deleted and an
   * expunge of just these UIDs (UID EXPUNGE with UIDPLUS; plain EXPUNGE otherwise, as every client does).
   * Returns the new UIDs in the folder when the server tells them (COPYUID), old UID -> new UID.
   */
  async uidMove(set: string, to: string): Promise<Map<number, number>> {
    if (!/^[\d,:]+$/.test(set)) throw new ImapError('Bad move.')
    let r: { text: string; untagged: Untagged[] }
    if (this.capabilities.has('MOVE')) r = await this.command(['UID', 'MOVE', set, arg(to, 'The folder')])
    else {
      r = await this.command(['UID', 'COPY', set, arg(to, 'The folder')])
      await this.uidStore(set, '+FLAGS.SILENT', ['\\Deleted'])
      await this.expungeUids(set)
    }
    return copyUids([r.text, ...r.untagged.map((u) => u.text)])
  }

  /** removes messages for good: \Deleted, then an expunge of just these UIDs where the server can (UIDPLUS) */
  async uidDelete(set: string): Promise<void> {
    if (!/^[\d,:]+$/.test(set)) throw new ImapError('Bad delete.')
    await this.uidStore(set, '+FLAGS.SILENT', ['\\Deleted'])
    await this.expungeUids(set)
  }

  private async expungeUids(set: string): Promise<void> {
    if (this.capabilities.has('UIDPLUS')) await this.command(['UID', 'EXPUNGE', set])
    else await this.command(['EXPUNGE'])
  }

  /** the UIDs of the messages with this Message-ID header in the selected folder */
  async uidsByMessageId(messageId: string): Promise<number[]> {
    if (!/^<[^<>\s"\\]{1,300}>$/.test(messageId)) return []
    return this.uidSearch(`HEADER Message-ID "${messageId}"`)
  }

  /** APPEND a whole message (CRLF line ends) to a mailbox */
  async append(name: string, message: Buffer, flags: string[] = ['\\Seen'], date?: Date): Promise<void> {
    if (flags.some((f) => !/^\\?[A-Za-z$]+$/.test(f))) throw new ImapError('Bad flags.')
    const parts: (string | { literal: Buffer })[] = ['APPEND', arg(name, 'The folder'), `(${flags.join(' ')})`]
    if (date) parts.push(`"${internalDate(date)}"`)
    parts.push({ literal: message })
    await this.command(parts, { shown: `APPEND to ${name}`, timeoutMs: Math.max(this.timeoutMs, 60_000) })
  }

  /**
   * IDLE (RFC 2177) until `stop()` is called or `maxMs` passes: `onChange` is called for EXISTS, EXPUNGE and FETCH.
   * Resolves when the server confirms the end of IDLE.
   */
  idle(onChange: () => void, maxMs: number): { done: Promise<void>; stop: () => void } {
    let stopped = false
    let started = false
    const stop = () => {
      if (stopped) return
      stopped = true
      if (started && !this.failure) this.socket.write('DONE\r\n')
    }
    const p = this.command(['IDLE'], {
      timeoutMs: 0,
      onUntagged: (u) => { if (/^\d+ (EXISTS|EXPUNGE|FETCH)\b/i.test(u.text)) onChange() },
    })
    if (this.current) this.current.onContinue = () => { started = true; if (stopped) this.socket.write('DONE\r\n') }
    const t = setTimeout(stop, maxMs)
    t.unref?.()
    return { done: p.then(() => undefined).finally(() => clearTimeout(t)), stop }
  }

  async logout(): Promise<void> {
    try {
      if (!this.failure) await this.command(['LOGOUT'], { timeoutMs: 3000 })
    } catch { /* closing anyway */ }
    this.close()
  }

  close() {
    this.socket.end()
    this.socket.destroy()
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
function internalDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getUTCDate())}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} +0000`
}
function parseInternalDate(s: string): Date | null {
  const m = /^\s*(\d{1,2})-([A-Za-z]{3})-(\d{4}) (\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/.exec(s)
  if (!m) return null
  const mon = MONTHS.findIndex((x) => x.toLowerCase() === m[2]!.toLowerCase())
  if (mon < 0) return null
  const off = (Number(m[8]) * 60 + Number(m[9])) * (m[7] === '-' ? -1 : 1)
  return new Date(Date.UTC(Number(m[3]), mon, Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6])) - off * 60_000)
}

function connectSocket(s: ImapSettings, address: string | undefined, timeoutMs: number): Promise<net.Socket | tls.TLSSocket> {
  const host = address ?? s.host
  return new Promise((resolve, reject) => {
    const onErr = (e: Error) => reject(new ImapError(`Could not connect to ${s.host}:${s.port}: ${e.message}`, 'net'))
    const sock = s.security === 'tls'
      ? tls.connect({ host, port: s.port, servername: net.isIP(s.host) ? undefined : s.host, rejectUnauthorized: s.verifyCertificate !== false, minVersion: 'TLSv1.2' }, () => { sock.off('error', onErr); resolve(sock) })
      : net.connect({ host, port: s.port }, () => { sock.off('error', onErr); resolve(sock) })
    sock.once('error', onErr)
    sock.setTimeout(timeoutMs, () => { sock.destroy(); reject(new ImapError(`Could not connect to ${s.host}:${s.port} in time.`, 'net')) })
    sock.once('connect', () => sock.setTimeout(0))
    sock.once('secureConnect', () => sock.setTimeout(0))
  })
}

/** connects, upgrades with STARTTLS when chosen, and signs in */
export async function openImap(s: ImapSettings): Promise<ImapConnection> {
  if (!s.host || !Number.isInteger(s.port) || s.port < 1 || s.port > 65535) throw new ImapError('The IMAP host or port is not valid.')
  if (s.security === 'none' && !isLoopbackHost(s.host)) throw new ImapError('A plain IMAP connection is allowed only to this computer. Use TLS or STARTTLS.', 'auth')
  let addrs: string[]
  try {
    addrs = await assertOutboundHost(s.host, 'IMAP server')
  } catch (e) {
    throw new ImapError((e as Error).message, 'net')
  }
  const timeoutMs = s.timeoutMs ?? 20_000
  const socket = await connectSocket(s, addrs[0], timeoutMs)
  const c = new ImapConnection(socket, s)
  try {
    const g = await c.waitGreeting()
    if (/^BYE\b/i.test(g.text)) throw new ImapError(`${s.host} refused the connection: ${g.text.slice(0, 200)}`, 'net')
    if (!/^(OK|PREAUTH)\b/i.test(g.text)) throw new ImapError(`${s.host} is not an IMAP server (${g.text.slice(0, 100)}).`, 'protocol')
    if (s.security === 'starttls') {
      if (!c.capabilities.size) await c.command(['CAPABILITY'])
      if (!c.capabilities.has('STARTTLS')) throw new ImapError('The IMAP server does not offer STARTTLS. Choose TLS (port 993) instead.', 'net')
      await c.command(['STARTTLS'])
      await c.upgrade()
      c.capabilities.clear()
      await c.command(['CAPABILITY'])
    } else if (!c.capabilities.size) await c.command(['CAPABILITY'])
    if (!/^PREAUTH\b/i.test(g.text)) await c.login()
    return c
  } catch (e) {
    c.close()
    throw e
  }
}

/** the Sent folder: the special-use flag \Sent first, then the usual names */
const SENT_NAMES = ['sent', 'sent items', 'sent messages', 'sent mail', 'sent-mail', 'sentmail', 'inbox.sent', 'inbox.sent items', 'inbox.sent messages', 'gesendet', 'gesendete objekte', 'envoyés', 'enviados', 'posta inviata']
export function findSentFolder(boxes: MailboxInfo[]): string | null {
  return findFolder(boxes, '\\sent', SENT_NAMES)
}

/** the other folders mail is moved to: the special-use flag (RFC 6154) first, then the usual names */
export type FolderUse = 'trash' | 'junk' | 'archive'
const FOLDER_FLAGS: Record<FolderUse, string[]> = { trash: ['\\trash'], junk: ['\\junk'], archive: ['\\archive', '\\all'] }
const FOLDER_NAMES: Record<FolderUse, string[]> = {
  trash: ['trash', 'deleted items', 'deleted messages', 'deleted', 'bin', 'inbox.trash', 'inbox.deleted items', 'inbox.deleted messages', 'papierkorb', 'corbeille', 'papelera'],
  junk: ['junk', 'spam', 'junk e-mail', 'junk email', 'junk mail', 'bulk mail', 'inbox.junk', 'inbox.spam', 'inbox.junk e-mail'],
  archive: ['archive', 'archives', 'all mail', 'inbox.archive', 'inbox.archives', 'archiv'],
}
export function findUseFolder(boxes: MailboxInfo[], use: FolderUse): string | null {
  for (const flag of FOLDER_FLAGS[use]) {
    const hit = findFolder(boxes, flag, [])
    if (hit) return hit
  }
  return findFolder(boxes, '', FOLDER_NAMES[use])
}

/** what a folder is for, as the folder list shows it */
export type FolderKind = 'inbox' | 'sent' | 'drafts' | 'archive' | 'junk' | 'trash' | 'other'
export interface FolderEntry {
  /** the name on the server (for SELECT) */
  path: string
  /** the name shown: the last part of the path, decoded ("[Gmail]/Sent Mail" -> "Sent Mail") */
  name: string
  kind: FolderKind
  /** how deep under other folders (0 = top) among the person's own folders */
  depth: number
}
const KIND_ORDER: FolderKind[] = ['inbox', 'sent', 'drafts', 'archive', 'junk', 'trash']
const DRAFT_NAMES = ['drafts', 'draft', 'inbox.drafts', 'entwürfe', 'brouillons', 'borradores']

/**
 * The folders of a mailbox in the order a mail program shows them: Inbox, Sent, Drafts, Archive, Spam, Trash (each
 * found by its special-use flag, RFC 6154, else by the usual names), then the account's own folders by name. Folders
 * that cannot be opened (\Noselect, \NonExistent: Gmail's "[Gmail]") are left out.
 */
export function classifyFolders(boxes: MailboxInfo[]): FolderEntry[] {
  const selectable = boxes.filter((b) => !b.flags.some((f) => /^\\(noselect|nonexistent)$/i.test(f)))
  const special = new Map<string, FolderKind>()
  const inbox = selectable.find((b) => b.name.toUpperCase() === 'INBOX')
  if (inbox) special.set(inbox.name, 'inbox')
  const put = (kind: FolderKind, path: string | null) => { if (path && !special.has(path)) special.set(path, kind) }
  put('sent', findSentFolder(selectable))
  put('drafts', findFolder(selectable, '\\drafts', DRAFT_NAMES))
  put('archive', findUseFolder(selectable, 'archive'))
  put('junk', findUseFolder(selectable, 'junk'))
  put('trash', findUseFolder(selectable, 'trash'))
  const out: FolderEntry[] = []
  const last = (b: MailboxInfo) => {
    const parts = b.delimiter ? b.name.split(b.delimiter) : [b.name]
    return decodeMailboxName(parts[parts.length - 1] || b.name)
  }
  for (const kind of KIND_ORDER) {
    for (const [path, k] of special) {
      if (k !== kind) continue
      const b = selectable.find((x) => x.name === path)!
      out.push({ path, name: kind === 'inbox' ? 'Inbox' : last(b), kind, depth: 0 })
    }
  }
  // by the whole path, so a folder's children follow it
  const own = selectable.filter((b) => !special.has(b.name))
    .sort((a, b) => decodeMailboxName(a.name).localeCompare(decodeMailboxName(b.name), undefined, { sensitivity: 'base' }))
  for (const b of own) {
    const parts = b.delimiter ? b.name.split(b.delimiter) : [b.name]
    // Gmail's own labels live under "[Gmail]/"; INBOX.x on Courier / Dovecot style servers: not deeper for that
    const top = parts[0]!.toUpperCase() === 'INBOX' || /^\[.*\]$/.test(parts[0]!) ? 1 : 0
    out.push({ path: b.name, name: last(b), kind: 'other', depth: Math.max(0, Math.min(3, parts.length - 1 - top)) })
  }
  return out
}

/** COPYUID response codes (RFC 4315) as old UID -> new UID */
export function copyUids(texts: string[]): Map<number, number> {
  const out = new Map<number, number>()
  const expand = (set: string): number[] => set.split(',').flatMap((p) => {
    const [a, b] = p.split(':').map(Number)
    if (!a) return []
    if (!b) return [a]
    const lo = Math.min(a, b), hi = Math.max(a, b)
    return hi - lo > 10_000 ? [] : Array.from({ length: hi - lo + 1 }, (_, i) => lo + i)
  })
  for (const t of texts) {
    const m = /\[COPYUID \d+ ([\d,:]+) ([\d,:]+)\]/i.exec(t)
    if (!m) continue
    const from = expand(m[1]!), to = expand(m[2]!)
    if (from.length === to.length) from.forEach((u, i) => out.set(u, to[i]!))
  }
  return out
}

function findFolder(boxes: MailboxInfo[], flag: string, names: string[]): string | null {
  const flagged = flag ? boxes.find((b) => b.flags.some((f) => f.toLowerCase() === flag) && !b.flags.some((f) => f.toLowerCase() === '\\noselect')) : undefined
  if (flagged) return flagged.name
  const selectable = boxes.filter((b) => !b.flags.some((f) => f.toLowerCase() === '\\noselect'))
  for (const want of names) {
    const hit = selectable.find((b) => decodeMailboxName(b.name).toLowerCase() === want)
      ?? selectable.find((b) => {
        const parts = b.delimiter ? b.name.split(b.delimiter) : [b.name]
        return decodeMailboxName(parts[parts.length - 1]!).toLowerCase() === want
      })
    if (hit) return hit.name
  }
  return null
}
