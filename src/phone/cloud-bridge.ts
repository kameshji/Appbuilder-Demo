/**
 * Cloud sync as the pages see it, inside the Appbuilder Personal phone app (phone/android, Cloud.java).
 *
 * Away from home the pages cannot reach the computer, and they must not reach anything else: they belong to the
 * computer's address. So the APP talks to the cloud gateway, and it holds the keys; a page never sees one. A page
 * hands the app an entry and later gets the computer's answer.
 *
 * The channel: the page can only say "I have something" (`AppbuilderPhone.cloud()`, no arguments). The app then asks
 * the MAIN page for the requests (`__appbuilderCloudOut`) and gives each answer to the main page
 * (`__appbuilderCloudIn`). Nothing a frame inside a page could call carries an entry or an answer.
 *
 * In a plain browser, and in an app without this, nothing here is available and every function says so.
 */

/** an entry as the computer applies it (server/core/cloud/index.ts CloudWrite, without v and kind) */
export interface CloudEntry {
  /** the exactly-once key of the entry: the same one a send at home carries */
  key: string
  op: 'create' | 'update'
  table: string
  rowId?: string
  environmentId?: string
  body: Record<string, unknown>
}
/** the computer's answer to one entry */
export interface CloudOutcome { v: 1; kind: 'outcome'; key: string; ok: boolean; status: number; data: unknown }
export type CloudSent = { ok: true } | { ok: false; reason: 'offline' | 'not_enrolled' | 'refused'; message: string }

interface CloudWindow {
  AppbuilderPhone?: { cloud?: unknown }
  __appbuilderCloudOut?: () => string
  __appbuilderCloudIn?: (answer: unknown) => void
}
const w = (): CloudWindow | null => (typeof window === 'undefined' ? null : (window as unknown as CloudWindow))

/** the app around these pages can talk to the cloud (whether this phone is set up for it is another question) */
export function cloudAvailable(): boolean {
  return typeof w()?.AppbuilderPhone?.cloud === 'function'
}

type Answer = { id?: unknown; ok?: unknown } & Record<string, unknown>
const waiting = new Map<string, { resolve(a: Answer): void; timer: ReturnType<typeof setTimeout> }>()
let queue: Record<string, unknown>[] = []
let counter = 0
let installed = false

function install(win: CloudWindow): void {
  if (installed) return
  installed = true
  win.__appbuilderCloudOut = () => {
    if (!queue.length) return ''
    const out = JSON.stringify(queue)
    queue = []
    return out
  }
  win.__appbuilderCloudIn = (answer) => {
    if (!answer || typeof answer !== 'object') return
    const a = answer as Answer
    const hit = typeof a.id === 'string' ? waiting.get(a.id) : undefined
    if (!hit) return
    waiting.delete(a.id as string)
    clearTimeout(hit.timer)
    hit.resolve(a)
  }
}

/** one request to the app; an answer that does not come in time counts as "the cloud cannot be reached" */
function ask(type: string, extra: Record<string, unknown> = {}, timeoutMs = 60_000): Promise<Answer> {
  const win = w()
  if (!win || !cloudAvailable()) return Promise.resolve({ ok: false, reason: 'offline', message: 'The cloud is not available here.' })
  install(win)
  const id = `c${Date.now().toString(36)}${(++counter).toString(36)}`
  return new Promise<Answer>((resolve) => {
    const timer = setTimeout(() => {
      waiting.delete(id)
      queue = queue.filter((q) => q.id !== id)
      resolve({ ok: false, reason: 'offline', message: 'The cloud did not answer.' })
    }, timeoutMs)
    waiting.set(id, { resolve, timer })
    queue.push({ id, type, ...extra })
    try {
      ;(win.AppbuilderPhone!.cloud as () => void)()
    } catch {
      /* the timeout answers */
    }
  })
}

/** is this phone set up for the cloud (the computer enrolled it at home)? */
export async function cloudEnrolled(): Promise<boolean> {
  const a = await ask('state', {}, 10_000)
  return a.ok === true && a.enrolled === true
}

/** hand one entry to the cloud. ok: the gateway has it; the computer applies it when it is on. */
export async function cloudSend(entry: CloudEntry): Promise<CloudSent> {
  const a = await ask('send', { entry })
  if (a.ok === true) return { ok: true }
  const reason = a.reason === 'not_enrolled' || a.reason === 'refused' ? a.reason : 'offline'
  return { ok: false, reason, message: typeof a.message === 'string' ? a.message : 'The cloud cannot be reached now.' }
}

/* ------------------------------------------------------------------ the community */

/**
 * The answer to one community request. ok: the app got an answer; `status` and `data` are what the computer's route
 * of that name answers (for an error status `data` is `{ error: { code, message } }`). Not ok: the app could not ask.
 */
export type CommunityAnswer = { ok: true; status: number; data: unknown } | { ok: false; reason: 'offline' | 'not_enrolled' | 'refused'; message: string }

/**
 * One call of the Community page, made by the app while the computer cannot be reached. `path` is the part after
 * /personal/community ('' for the view, '/conversations/cnv_x/messages'); the app refuses what only works at home
 * with status 403.
 */
export async function communityRequest(method: 'GET' | 'POST', path: string, query?: Record<string, string>, body?: unknown): Promise<CommunityAnswer> {
  const a = await ask('community', { method, path, query: query ?? {}, ...(body !== undefined ? { body } : {}) })
  if (a.ok === true && typeof a.status === 'number') return { ok: true, status: a.status, data: a.data }
  const reason = a.reason === 'not_enrolled' || a.reason === 'refused' ? a.reason : 'offline'
  return { ok: false, reason, message: typeof a.message === 'string' ? a.message : 'The cloud cannot be reached now.' }
}

/* ------------------------------------------------------------------ the computer's answers */

/** answers collected and not yet used, by their number in the phone's mailbox */
const held = new Map<number, CloudOutcome>()
/** numbers already handed to the outbox and not yet confirmed to the gateway (it hands them out again until then) */
const taken = new Set<number>()
let highest = 0
let confirmed = 0
let lastCollect = 0
let collecting: Promise<void> | null = null

function asOutcome(v: unknown): CloudOutcome | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  return o.v === 1 && o.kind === 'outcome' && typeof o.key === 'string' && typeof o.ok === 'boolean' && typeof o.status === 'number' ? { v: 1, kind: 'outcome', key: o.key, ok: o.ok, status: o.status, data: o.data } : null
}

/**
 * Everything up to the first answer still held is confirmed to the gateway. Called at the START of a collection: what
 * was handed out by `cloudOutcomeFor` before has been dealt with by then (the outbox writes an item's result before it
 * goes on to the next).
 */
async function confirm(): Promise<void> {
  const upTo = held.size ? Math.min(...held.keys()) - 1 : highest
  if (upTo <= confirmed) return
  const a = await ask('ack', { upTo })
  if (a.ok !== true) return
  confirmed = upTo
  for (const n of [...taken]) if (n <= confirmed) taken.delete(n)
}

async function collect(known: (key: string) => boolean): Promise<void> {
  await confirm()
  const a = await ask('collect')
  if (a.ok !== true || !Array.isArray(a.outcomes)) return
  for (const x of a.outcomes as { seq?: unknown; outcome?: unknown }[]) {
    const seq = typeof x?.seq === 'number' ? x.seq : 0
    const o = asOutcome(x?.outcome)
    // an answer for an entry this phone no longer waits for (it was sent at home meanwhile, or discarded) is done with
    if (seq > confirmed && !taken.has(seq) && o && known(o.key)) held.set(seq, o)
  }
  if (typeof a.upTo === 'number' && a.upTo > highest) highest = a.upTo
  lastCollect = Date.now()
}

/**
 * The computer's answer for this entry, if it has come. `known` says which keys the outbox still waits for. At most
 * one collection every few seconds, however many entries ask.
 */
export async function cloudOutcomeFor(key: string, known: (key: string) => boolean): Promise<CloudOutcome | null> {
  if (!cloudAvailable()) return null
  if (Date.now() - lastCollect > 4000) {
    collecting ??= collect(known).finally(() => { collecting = null })
    await collecting
  }
  for (const [seq, o] of held) {
    if (o.key !== key) continue
    held.delete(seq)
    taken.add(seq)
    return o
  }
  return null
}

/** tests */
export function resetCloudBridge(): void {
  for (const x of waiting.values()) clearTimeout(x.timer)
  waiting.clear()
  queue = []
  held.clear()
  taken.clear()
  highest = 0
  confirmed = 0
  lastCollect = 0
  collecting = null
  installed = false
}
