/**
 * A fake IMAP4rev1 server for tests (never used at run time): enough of RFC 3501 for PA Studio Mail's client.
 * CAPABILITY, NOOP, LOGOUT, STARTTLS (with a certificate), LOGIN, AUTHENTICATE PLAIN / XOAUTH2, LIST (special-use flags),
 * SELECT / EXAMINE, UID SEARCH (ALL, UID n:*), UID FETCH (UID FLAGS RFC822.SIZE INTERNALDATE BODY[] BODY[HEADER],
 * with PEEK), UID STORE, UID SEARCH HEADER Message-ID, UID MOVE / COPY / EXPUNGE (MOVE and UIDPLUS, COPYUID), EXPUNGE,
 * APPEND, IDLE / DONE, CLOSE, STATUS (MESSAGES UNSEEN). Synchronising literals in commands, literals in answers.
 * `deliver` puts a message into a mailbox and tells IDLE sessions at once.
 */
import net from 'node:net'
import tls from 'node:tls'
import { parseValues, str, type ImapValue } from './imap.ts'

export interface FakeMessage { uid: number; flags: Set<string>; internalDate: Date; raw: Buffer }
export interface FakeMailbox { name: string; specialUse?: string; uidValidity: number; uidNext: number; messages: FakeMessage[] }
export interface FakeUser { password: string; mailboxes: Map<string, FakeMailbox> }

export interface FakeImapOptions {
  /** PEM key and certificate: STARTTLS is offered, or implicit TLS when implicitTls */
  tls?: { key: string; cert: string }
  implicitTls?: boolean
  /** default true */
  idle?: boolean
  /** XOAUTH2 accepts this token */
  oauthToken?: string
  /** the name of the Sent folder and whether LIST marks it \Sent (default "Sent", marked) */
  sentName?: string
  sentFlag?: boolean
  /** no Trash folder (default: Trash marked \Trash) */
  noTrash?: boolean
  /** default true: MOVE and UIDPLUS are offered; false: only COPY and EXPUNGE */
  move?: boolean
}

export interface FakeImap {
  port: number
  users: Map<string, FakeUser>
  addUser(user: string, password: string): FakeUser
  mailbox(user: string, name: string): FakeMailbox
  /** a new message in a mailbox (IDLE sessions on it hear EXISTS) */
  deliver(user: string, mailbox: string, raw: string | Buffer, flags?: string[], date?: Date): FakeMessage
  /** a further folder (Drafts, a folder of the person's own, "Clients/Acme" nested with "/") */
  addFolder(user: string, name: string, specialUse?: string): FakeMailbox
  /** removes a message (IDLE sessions hear EXPUNGE) */
  expunge(user: string, mailbox: string, uid: number): void
  /** a new UIDVALIDITY: every UID is new */
  renumber(user: string, mailbox: string): void
  /** commands received, credentials hidden */
  log: string[]
  /** sessions now in IDLE */
  idling(): number
  /** sign-ins so far */
  logins: number
  close(): Promise<void>
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const internalDate = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()} ${d.toISOString().slice(11, 19)} +0000`
const quote = (s: string) => `"${s.replace(/[\\"]/g, '\\$&')}"`

function inSet(set: string, uid: number, max: number): boolean {
  for (const part of set.split(',')) {
    const [a, b] = part.split(':')
    const lo = a === '*' ? max : Number(a)
    const hi = b === undefined ? lo : b === '*' ? max : Number(b)
    if (uid >= Math.min(lo, hi) && uid <= Math.max(lo, hi)) return true
  }
  return false
}

export async function startFakeImap(o: FakeImapOptions = {}): Promise<FakeImap> {
  const users = new Map<string, FakeUser>()
  const log: string[] = []
  let validity = 1000
  const idlers = new Set<{ user: string; box: string; write: (s: string) => void }>()
  const sentName = o.sentName ?? 'Sent'
  const sockets = new Set<net.Socket>()
  let logins = 0

  const addUser = (user: string, password: string): FakeUser => {
    const u: FakeUser = { password, mailboxes: new Map() }
    u.mailboxes.set('INBOX', { name: 'INBOX', uidValidity: ++validity, uidNext: 1, messages: [] })
    u.mailboxes.set(sentName, { name: sentName, ...(o.sentFlag === false ? {} : { specialUse: '\\Sent' }), uidValidity: ++validity, uidNext: 1, messages: [] })
    u.mailboxes.set('Archive', { name: 'Archive', specialUse: '\\Archive', uidValidity: ++validity, uidNext: 1, messages: [] })
    // a Spam folder without the special-use flag (found by its name), and Trash marked \Trash
    u.mailboxes.set('Spam', { name: 'Spam', uidValidity: ++validity, uidNext: 1, messages: [] })
    if (!o.noTrash) u.mailboxes.set('Trash', { name: 'Trash', specialUse: '\\Trash', uidValidity: ++validity, uidNext: 1, messages: [] })
    users.set(user, u)
    return u
  }
  const mailbox = (user: string, name: string): FakeMailbox => {
    const b = users.get(user)?.mailboxes.get(name)
    if (!b) throw new Error(`no mailbox ${user}/${name}`)
    return b
  }
  const deliver = (user: string, box: string, raw: string | Buffer, flags: string[] = [], date = new Date()): FakeMessage => {
    const b = mailbox(user, box)
    const m: FakeMessage = { uid: b.uidNext++, flags: new Set(flags), internalDate: date, raw: Buffer.isBuffer(raw) ? raw : Buffer.from(raw.replace(/\r?\n/g, '\r\n'), 'utf8') }
    b.messages.push(m)
    for (const i of idlers) if (i.user === user && i.box === box) i.write(`* ${b.messages.length} EXISTS\r\n`)
    return m
  }
  const addFolder = (user: string, name: string, specialUse?: string): FakeMailbox => {
    const u = users.get(user)
    if (!u) throw new Error(`no user ${user}`)
    const b: FakeMailbox = { name, ...(specialUse ? { specialUse } : {}), uidValidity: ++validity, uidNext: 1, messages: [] }
    u.mailboxes.set(name, b)
    return b
  }
  const expunge = (user: string, box: string, uid: number) => {
    const b = mailbox(user, box)
    const at = b.messages.findIndex((m) => m.uid === uid)
    if (at < 0) return
    b.messages.splice(at, 1)
    for (const i of idlers) if (i.user === user && i.box === box) i.write(`* ${at + 1} EXPUNGE\r\n`)
  }
  const renumber = (user: string, box: string) => {
    const b = mailbox(user, box)
    b.uidValidity = ++validity
    b.uidNext = 1
    for (const m of b.messages) m.uid = b.uidNext++
  }

  const caps = (secure: boolean) => ['IMAP4rev1', 'LITERAL+', 'SPECIAL-USE', ...(o.move === false ? [] : ['MOVE', 'UIDPLUS']), ...(o.idle === false ? [] : ['IDLE']), ...(o.tls && !secure ? ['STARTTLS'] : []), 'AUTH=PLAIN', ...(o.oauthToken ? ['AUTH=XOAUTH2'] : [])].join(' ')

  const session = (raw: net.Socket) => {
    let sock: net.Socket = raw
    let secure = o.implicitTls === true
    let upgraded = false
    let buf = Buffer.alloc(0)
    let user: string | null = null
    let box: FakeMailbox | null = null
    let readOnly = true
    let pending: { pieces: (string | Buffer)[]; need: number } | null = null
    let auth: { tag: string; mech: string } | null = null
    let idle: { tag: string; entry: { user: string; box: string; write: (s: string) => void } } | null = null
    const write = (s: string | Buffer) => { if (!sock.destroyed) sock.write(s) }
    sockets.add(raw)
    raw.on('close', () => { sockets.delete(raw); if (idle) idlers.delete(idle.entry) })

    const onData = (d: Buffer) => {
      buf = Buffer.concat([buf, d])
      for (;;) {
        if (pending && pending.need > 0) {
          if (buf.length < pending.need) return
          pending.pieces.push(buf.subarray(0, pending.need))
          buf = buf.subarray(pending.need)
          pending.need = 0
          continue
        }
        const nl = buf.indexOf('\r\n')
        if (nl < 0) return
        const line = buf.subarray(0, nl).toString('utf8')
        buf = buf.subarray(nl + 2)
        if (idle) {
          if (line.trim().toUpperCase() === 'DONE') {
            idlers.delete(idle.entry)
            write(`${idle.tag} OK IDLE terminated\r\n`)
            idle = null
          }
          continue
        }
        if (auth) { finishAuth(line); continue }
        const lit = /\{(\d+)(\+?)\}$/.exec(line)
        const pieces = pending?.pieces ?? []
        pending = null
        if (lit) {
          pieces.push(line.slice(0, lit.index))
          pending = { pieces, need: Number(lit[1]) }
          if (lit[2] !== '+') write('+ Ready\r\n')
          continue
        }
        pieces.push(line)
        handle(pieces)
        if (upgraded) { upgraded = false; return }
      }
    }

    const finishAuth = (line: string) => {
      const a = auth!
      auth = null
      const text = Buffer.from(line.trim(), 'base64').toString('utf8')
      if (a.mech === 'PLAIN') {
        const [, u, p] = text.split('\0')
        return signIn(a.tag, u ?? '', p ?? '')
      }
      if (line.trim() === '') return write(`${a.tag} NO [AUTHENTICATIONFAILED] Invalid token\r\n`)
      const m = /^user=([^\x01]*)\x01auth=Bearer ([^\x01]*)\x01\x01$/.exec(text)
      if (m && o.oauthToken && m[2] === o.oauthToken && users.has(m[1]!)) {
        user = m[1]!
        logins++
        return write(`${a.tag} OK AUTHENTICATE completed\r\n`)
      }
      write(`+ ${Buffer.from(JSON.stringify({ status: '401' })).toString('base64')}\r\n`)
      auth = { tag: a.tag, mech: 'XOAUTH2-FAILED' }
    }
    const signIn = (tag: string, u: string, p: string) => {
      const known = users.get(u)
      if (!known || known.password !== p) return write(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`)
      user = u
      logins++
      write(`${tag} OK [CAPABILITY ${caps(secure)}] Logged in\r\n`)
    }

    /** removes a message from a mailbox and says so to this session and to IDLE sessions on it */
    const expungeHere = (b: FakeMailbox, uid: number) => {
      const at = b.messages.findIndex((m) => m.uid === uid)
      if (at < 0) return
      b.messages.splice(at, 1)
      if (box === b) write(`* ${at + 1} EXPUNGE\r\n`)
      for (const i of idlers) if (i.user === user && i.box === b.name) i.write(`* ${at + 1} EXPUNGE\r\n`)
    }
    const fetchItems = (m: FakeMessage, seq: number, items: string, setSeen: boolean) => {
      const parts: (string | Buffer)[] = [`* ${seq} FETCH (UID ${m.uid}`]
      const want = items.toUpperCase()
      if (setSeen && !readOnly && /BODY\[\]/.test(want) && !/BODY\.PEEK/.test(want)) m.flags.add('\\Seen')
      if (/\bFLAGS\b/.test(want)) parts.push(` FLAGS (${[...m.flags].join(' ')})`)
      if (/RFC822\.SIZE/.test(want)) parts.push(` RFC822.SIZE ${m.raw.length}`)
      if (/INTERNALDATE/.test(want)) parts.push(` INTERNALDATE "${internalDate(m.internalDate)}"`)
      if (/BODY(\.PEEK)?\[HEADER\]/.test(want)) {
        const i = m.raw.indexOf('\r\n\r\n')
        const head = i < 0 ? m.raw : m.raw.subarray(0, i + 4)
        parts.push(` BODY[HEADER] {${head.length}}\r\n`, head)
      }
      if (/BODY(\.PEEK)?\[\]/.test(want)) parts.push(` BODY[] {${m.raw.length}}\r\n`, m.raw)
      parts.push(')\r\n')
      for (const p of parts) write(p)
    }

    const handle = (pieces: (string | Buffer)[]) => {
      const first = pieces[0] as string
      const sp = first.indexOf(' ')
      const tag = sp < 0 ? first : first.slice(0, sp)
      const values = parseValues([sp < 0 ? '' : first.slice(sp + 1), ...pieces.slice(1)])
      const cmd = str(values[0]).toUpperCase()
      log.push(cmd === 'LOGIN' ? 'LOGIN (hidden)' : cmd === 'AUTHENTICATE' ? `AUTHENTICATE ${str(values[1])}` : `${cmd} ${values.slice(1).map((v) => (Buffer.isBuffer(v) ? `{${v.length}}` : Array.isArray(v) ? '(...)' : str(v))).join(' ')}`.trim())
      const ok = (text = 'completed') => write(`${tag} OK ${cmd} ${text}\r\n`)
      const no = (text: string) => write(`${tag} NO ${text}\r\n`)
      const bad = (text: string) => write(`${tag} BAD ${text}\r\n`)
      if (cmd === 'CAPABILITY') { write(`* CAPABILITY ${caps(secure)}\r\n`); return ok() }
      if (cmd === 'NOOP') return ok()
      if (cmd === 'LOGOUT') { write('* BYE Logging out\r\n'); ok(); sock.end(); return }
      if (cmd === 'STARTTLS') {
        if (!o.tls || secure) return bad('not now')
        ok('Begin TLS')
        raw.removeAllListeners('data')
        const t = new tls.TLSSocket(raw, { isServer: true, key: o.tls.key, cert: o.tls.cert })
        sock = t
        secure = true
        upgraded = true
        t.on('data', onData)
        t.on('error', () => t.destroy())
        return
      }
      if (cmd === 'LOGIN') return signIn(tag, str(values[1]), str(values[2]))
      if (cmd === 'AUTHENTICATE') {
        const mech = str(values[1]).toUpperCase()
        if (mech !== 'PLAIN' && !(mech === 'XOAUTH2' && o.oauthToken)) return no('mechanism not supported')
        auth = { tag, mech }
        if (values[2] !== undefined) return finishAuth(str(values[2]))
        write('+ \r\n')
        return
      }
      if (!user) return bad('sign in first')
      const u = users.get(user)!
      if (cmd === 'LIST') {
        for (const b of u.mailboxes.values()) {
          const flags = ['\\HasNoChildren', ...(b.specialUse ? [b.specialUse] : [])]
          write(`* LIST (${flags.join(' ')}) "/" ${quote(b.name)}\r\n`)
        }
        return ok()
      }
      if (cmd === 'STATUS') {
        const b = u.mailboxes.get(str(values[1]))
        if (!b) return no('no such mailbox')
        write(`* STATUS ${quote(b.name)} (MESSAGES ${b.messages.length} UNSEEN ${b.messages.filter((m) => !m.flags.has('\\Seen')).length})\r\n`)
        return ok()
      }
      if (cmd === 'SELECT' || cmd === 'EXAMINE') {
        const b = u.mailboxes.get(str(values[1]))
        if (!b) { box = null; return no('no such mailbox') }
        box = b
        readOnly = cmd === 'EXAMINE'
        write(`* ${b.messages.length} EXISTS\r\n* 0 RECENT\r\n* FLAGS (\\Seen \\Answered \\Flagged \\Deleted \\Draft)\r\n* OK [UIDVALIDITY ${b.uidValidity}] UIDs valid\r\n* OK [UIDNEXT ${b.uidNext}] Predicted next UID\r\n`)
        return write(`${tag} OK [${readOnly ? 'READ-ONLY' : 'READ-WRITE'}] ${cmd} completed\r\n`)
      }
      if (cmd === 'CLOSE') { box = null; return ok() }
      if (cmd === 'EXPUNGE') {
        if (!box || readOnly) return no('select first')
        for (const m of box.messages.filter((x) => x.flags.has('\\Deleted'))) expungeHere(box, m.uid)
        return ok()
      }
      if (cmd === 'APPEND') {
        const b = u.mailboxes.get(str(values[1]))
        if (!b) return no('[TRYCREATE] no such mailbox')
        const flags = Array.isArray(values[2]) ? (values[2] as ImapValue[]).map((f) => str(f)) : []
        const data = values[values.length - 1]
        if (!Buffer.isBuffer(data)) return bad('message expected')
        const m = deliver(user, b.name, data, flags)
        return write(`${tag} OK [APPENDUID ${b.uidValidity} ${m.uid}] APPEND completed\r\n`)
      }
      if (cmd === 'IDLE') {
        if (o.idle === false) return bad('IDLE not supported')
        if (!box) return bad('select first')
        const entry = { user, box: box.name, write: (s: string) => write(s) }
        idlers.add(entry)
        idle = { tag, entry }
        write('+ idling\r\n')
        return
      }
      if (cmd === 'UID') {
        if (!box) return bad('select first')
        const sub = str(values[1]).toUpperCase()
        const max = box.messages.length ? box.messages[box.messages.length - 1]!.uid : 0
        if (sub === 'SEARCH') {
          const crit = values.slice(2).map((v) => str(v)).join(' ').toUpperCase()
          let uids = box.messages.map((m) => m.uid)
          const m = /^UID (\S+)$/.exec(crit)
          const h = /^HEADER MESSAGE-ID (\S+)$/.exec(crit)
          if (m) uids = uids.filter((x) => inSet(m[1]!, x, max))
          else if (h) uids = box.messages.filter((x) => new RegExp(`^Message-ID:\\s*${h[1]!.replace(/[^A-Z0-9]/g, '\\$&')}\\s*$`, 'im').test(x.raw.toString('utf8'))).map((x) => x.uid)
          else if (crit !== 'ALL') return bad('search not supported')
          write(`* SEARCH${uids.length ? ' ' + uids.join(' ') : ''}\r\n`)
          return ok()
        }
        if (sub === 'FETCH') {
          const set = str(values[2])
          const items = Array.isArray(values[3]) ? (values[3] as ImapValue[]).map((v) => str(v)).join(' ') : str(values[3])
          box.messages.forEach((m, i) => { if (inSet(set, m.uid, max)) fetchItems(m, i + 1, items, true) })
          return ok()
        }
        if (sub === 'STORE') {
          if (readOnly) return no('read-only')
          const set = str(values[2])
          const change = str(values[3]).toUpperCase()
          const flags = Array.isArray(values[4]) ? (values[4] as ImapValue[]).map((f) => str(f)) : []
          for (const m of box.messages) {
            if (!inSet(set, m.uid, max)) continue
            for (const f of flags) {
              if (change.startsWith('+')) m.flags.add(f)
              else m.flags.delete(f)
            }
          }
          return ok()
        }
        if (sub === 'MOVE' || sub === 'COPY') {
          if (sub === 'MOVE' && o.move === false) return bad('MOVE not supported')
          if (sub === 'MOVE' && readOnly) return no('read-only')
          const set = str(values[2])
          const dest = u.mailboxes.get(str(values[3]))
          if (!dest) return no('[TRYCREATE] no such mailbox')
          const picked = box.messages.filter((m) => inSet(set, m.uid, max))
          const from: number[] = [], to: number[] = []
          for (const m of picked) {
            const n = deliver(user, dest.name, m.raw, [...m.flags].filter((f) => f !== '\\Deleted'), m.internalDate)
            from.push(m.uid)
            to.push(n.uid)
          }
          const code = picked.length && o.move !== false ? `[COPYUID ${dest.uidValidity} ${from.join(',')} ${to.join(',')}] ` : ''
          if (sub === 'COPY') return write(`${tag} OK ${code}COPY completed\r\n`)
          if (code) write(`* OK ${code}moved\r\n`)
          for (const uid of from) expungeHere(box, uid)
          return ok()
        }
        if (sub === 'EXPUNGE') {
          if (o.move === false) return bad('UIDPLUS not supported')
          if (readOnly) return no('read-only')
          const set = str(values[2])
          for (const m of box.messages.filter((x) => x.flags.has('\\Deleted') && inSet(set, x.uid, max))) expungeHere(box, m.uid)
          return ok()
        }
        return bad('unknown UID command')
      }
      bad('unknown command')
    }

    raw.on('data', onData)
    raw.on('error', () => raw.destroy())
    write(`* OK [CAPABILITY ${caps(secure)}] Fake IMAP ready\r\n`)
  }

  const server = o.implicitTls && o.tls
    ? tls.createServer({ key: o.tls.key, cert: o.tls.cert }, (s) => session(s))
    : net.createServer((s) => session(s))
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  const port = (server.address() as net.AddressInfo).port
  return {
    port, users, addUser, addFolder, mailbox, deliver, expunge, renumber, log,
    idling: () => idlers.size,
    get logins() { return logins },
    async close() {
      for (const s of sockets) s.destroy()
      await new Promise<void>((r) => server.close(() => r()))
    },
  }
}
