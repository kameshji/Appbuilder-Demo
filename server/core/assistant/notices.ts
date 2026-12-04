/**
 * Proactive notices of PA Studio (docs/plan/personal-assistant-tools.md, "Notices"): things the person may want to know,
 * put in the bell by the server WITHOUT a model (no token cost; works with the internet off). One timed job
 * (`personal.notices`, every 5 minutes, Personal only) looks at what is on this computer and writes a notification
 * through the ordinary notification service, so the person's switch per kind (Settings > Notifications) holds.
 *
 *   notice-backup     the last good backup is more than 7 days old, or there has been none for 7 days. At most once a
 *                     week for the same situation.
 *   notice-limit      the Free edition's limit on tables, automations or whiteboards is nearly reached (or reached).
 *                     Once per count: it says it again only when one more is made.
 *   notice-community  new messages, connection requests, Circle invitations, shared tasks or mentions that the
 *                     community's own timer has already brought to this computer (community/index.ts). Each event once;
 *                     at most one such notice an hour (what comes in between is told together in the next one).
 *
 * Already there and not repeated here: task reminders and the daily "overdue and due today" notice (tasks/service.ts,
 * kind `task`), the notice of a failed automation run (flows/engine.ts, kind `flow`).
 *
 * Rules: a kind switched off is not even looked at; a marker per thing (ab_counters) and the notification's idempotency
 * key make sure the same notice never comes twice; nothing to say, nothing written; plain words; the link opens the page.
 */
import type { CoreServices } from '../services.ts'
import type { SqlDb } from '../contracts.ts'
import type { PlatformEvent } from '../cloud/gateway-client.ts'
import { BUILTIN_SCHEDULES } from '../kernel.ts'
import { DEFAULT_ENVIRONMENT_ID, currentEnvironment } from '../env-context.ts'
import { isSystemTableId } from '../../../src/platform/system-tables.ts'
import { EDITION_LABEL, personalFor } from '../personal/edition.ts'
import { communityEvents } from '../community/index.ts'
import { errText, log } from '../util.ts'

export const NOTICES_JOB = 'personal.notices'
export const NOTICES_SCHEDULE = 'sched_personal_notices'
export const NOTICE_KINDS = { backup: 'notice-backup', limit: 'notice-limit', community: 'notice-community' } as const
export const BACKUP_DUE_DAYS = 7
export const COMMUNITY_GAP_MS = 60 * 60_000
/** events older than this when first seen are not told any more (a computer that was off for a week) */
export const COMMUNITY_RECENT_MS = 2 * 86_400_000
const DAY = 86_400_000

export interface NoticeOptions {
  now?: Date
  /** the community's events (tests); default: what the community's timer brought to this computer */
  events?: () => PlatformEvent[]
}
export interface NoticeSummary { sent: string[]; skipped?: string }

const E = (t: string): string => `"${currentEnvironment().schema}"."${t}"`
const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`

async function counter(d: SqlDb, k: string): Promise<number | null> {
  const r = await d.query<{ v: string | number }>(`SELECT v FROM ${E('ab_counters')} WHERE k = $1`, [k])
  return r.length ? Number(r[0]!.v) : null
}
const setCounter = (d: SqlDb, k: string, v: number) => d.exec(`INSERT INTO ${E('ab_counters')} (k, v) VALUES ($1, $2) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v`, [k, Math.floor(v)])

/** what one run found to say: the marker that stops a repeat is written after the notification */
interface Notice { kind: string; title: string; body: string; link: string; marker: string; markerValue?: number; after?: (d: SqlDb) => Promise<void> }

async function backupNotice(d: SqlDb, now: Date): Promise<Notice | null> {
  // the backups are the install's (schema ab): looked at once, from the default environment
  if (currentEnvironment().id !== DEFAULT_ENVIRONMENT_ID) return null
  let last: Date | null = null
  try {
    const r = await d.query<{ at: Date | string | null }>(`SELECT max(created_on) AS at FROM "ab"."backups" WHERE state = 'ok'`)
    last = r[0]?.at ? new Date(r[0].at) : null
  } catch {
    return null
  }
  if (last && now.getTime() - last.getTime() < BACKUP_DUE_DAYS * DAY) return null
  const week = Math.floor(now.getTime() / (7 * DAY))
  if (!last) {
    // no backup yet: told once this computer has been without one for a week
    const first = await counter(d, 'notice.backup.first')
    if (first === null) {
      await setCounter(d, 'notice.backup.first', now.getTime())
      return null
    }
    if (now.getTime() - first < BACKUP_DUE_DAYS * DAY) return null
    return { kind: NOTICE_KINDS.backup, title: 'You have no backup yet', body: 'A backup keeps your work safe if this computer breaks or is lost. Make one in Backups.', link: '#settings-backups', marker: `notice.backup:none:w${week}` }
  }
  const days = Math.floor((now.getTime() - last.getTime()) / DAY)
  return { kind: NOTICE_KINDS.backup, title: `Your last backup is ${days} days old`, body: 'Make a new one in Backups, so your recent work is safe too.', link: '#settings-backups', marker: `notice.backup:${last.toISOString()}:w${week}` }
}

const LIMITS = [
  { what: 'tables', word: 'tables', link: '#tables' },
  { what: 'flows', word: 'automations', link: '#flows' },
  { what: 'whiteboards', word: 'whiteboards', link: '#u-whiteboards' },
] as const
/** nearly: the last fifth of the places, at least the last one */
export const nearLimit = (count: number, max: number): boolean => count >= max - Math.max(1, Math.floor(max * 0.2))

async function limitNotices(services: CoreServices, d: SqlDb): Promise<Notice[]> {
  const st = personalFor(services)
  if (!st.activated || !st.entitlements) return []
  const out: Notice[] = []
  for (const l of LIMITS) {
    const max = st.entitlements[l.what]
    if (max === null || max === undefined) continue
    let count: number
    try {
      count = l.what === 'tables'
        ? (await services.meta.tables.list()).filter((t) => !isSystemTableId(t.id)).length
        : Number((await d.query<{ n: string | number }>(`SELECT count(*) AS n FROM ${E(l.what === 'flows' ? 'ab_flows' : 'ab_whiteboards')}`))[0]?.n ?? 0)
    } catch {
      continue
    }
    if (!nearLimit(count, max)) continue
    const edition = EDITION_LABEL[st.edition ?? 'free'] ?? 'Free'
    out.push(count >= max
      ? { kind: NOTICE_KINDS.limit, title: `You have reached the limit of ${max} ${l.word}`, body: `The ${edition} edition allows ${max} ${l.word}. Delete one you no longer need, or upgrade, to add another.`, link: l.link, marker: `notice.limit:${l.what}:${max}:${count}` }
      : { kind: NOTICE_KINDS.limit, title: `You have ${count} of ${max} ${l.word}`, body: `The ${edition} edition allows ${max} ${l.word}. You can add ${max - count} more.`, link: l.link, marker: `notice.limit:${l.what}:${max}:${count}` })
  }
  return out
}

/** what an event of the community is, in words; null for what is not worth a notice (likes, welcome, Circle members) */
function eventKind(e: PlatformEvent): string | null {
  if (e.kind === 'message') return 'message'
  if (e.kind === 'asset') return 'asset'
  if (e.kind === 'task') return 'task'
  if (e.kind === 'invite') return 'invite'
  if (e.kind === 'connection') return e.ref.startsWith('request:') ? 'request' : e.ref.startsWith('accepted:') ? 'accepted' : null
  if (e.kind === 'post' && e.ref.startsWith('mention:')) return 'mention'
  return null
}
export function communityText(events: PlatformEvent[]): string {
  const n = (k: string) => events.filter((e) => eventKind(e) === k).length
  const parts = [
    n('message') ? plural(n('message'), 'new message') : '', n('request') ? plural(n('request'), 'connection request') : '',
    n('accepted') ? `${plural(n('accepted'), 'person', 'people')} accepted your connection request` : '', n('invite') ? plural(n('invite'), 'invitation') + ' to a Circle' : '',
    n('asset') ? plural(n('asset'), 'shared template') : '', n('task') ? plural(n('task'), 'change') + ' to shared tasks' : '', n('mention') ? plural(n('mention'), 'mention') + ' in posts' : '',
  ].filter(Boolean)
  if (!parts.length) return ''
  return `You have ${parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`}.`
}

async function communityNotice(services: CoreServices, d: SqlDb, now: Date, o: NoticeOptions): Promise<Notice | null> {
  if (currentEnvironment().id !== DEFAULT_ENVIRONMENT_ID) return null
  const events = (o.events ?? (() => communityEvents(services)))()
  const seen = (await counter(d, 'notice.community.seq')) ?? 0
  const fresh = events.filter((e) => e.seq > seen)
  if (!fresh.length) return null
  const top = Math.max(...fresh.map((e) => e.seq))
  const told = fresh.filter((e) => eventKind(e) !== null && now.getTime() - Date.parse(e.at) < COMMUNITY_RECENT_MS)
  if (!told.length) {
    // only what is not worth a notice: passed over, quietly
    await setCounter(d, 'notice.community.seq', top)
    return null
  }
  // one notice an hour at most: what comes in between waits and is told together
  const lastAt = (await counter(d, 'notice.community.at')) ?? 0
  if (now.getTime() - lastAt < COMMUNITY_GAP_MS) return null
  return {
    kind: NOTICE_KINDS.community, title: 'New in the community', body: communityText(told), link: '#u-community', marker: 'notice.community.seq', markerValue: top,
    after: async (x) => { await setCounter(x, 'notice.community.at', now.getTime()) },
  }
}

/** one run: looks, and tells the person what is new (Personal only; never throws for one notice that fails) */
export async function runNotices(services: CoreServices, o: NoticeOptions = {}): Promise<NoticeSummary> {
  if (!personalFor(services).personal) return { sent: [], skipped: 'Not PA Studio.' }
  const d = services.state.db
  const svc = services.notifications
  if (!d || !svc) return { sent: [], skipped: 'No database yet.' }
  const now = o.now ?? new Date()
  const person = (await services.meta.users.list()).find((u) => (u as { kind?: string }).kind !== 'service' && u.status !== 'disabled')
  if (!person) return { sent: [], skipped: 'Nobody signed up yet.' }
  const prefs = await svc.settings(person.id)
  const on = (kind: string): boolean => prefs.kinds[kind] !== false
  const found: Notice[] = []
  const look = async (kind: string, fn: () => Promise<Notice | Notice[] | null>) => {
    if (!on(kind)) return
    try {
      const r = await fn()
      if (r) found.push(...(Array.isArray(r) ? r : [r]))
    } catch (e) {
      log('warn', `notice ${kind}: ${errText(e)}`)
    }
  }
  await look(NOTICE_KINDS.backup, () => backupNotice(d, now))
  await look(NOTICE_KINDS.limit, () => limitNotices(services, d))
  await look(NOTICE_KINDS.community, () => communityNotice(services, d, now, o))
  const sent: string[] = []
  for (const n of found) {
    try {
      // a marker of a thing already told: never again (community: the newest event told)
      if (n.markerValue === undefined && (await counter(d, n.marker)) !== null) continue
      await svc.notify({ userIds: [person.id] }, {
        kind: n.kind, title: n.title, body: n.body, link: n.link, environmentId: currentEnvironment().id, source: 'system',
        idempotencyKey: `${n.marker}:${n.markerValue ?? 1}`,
      })
      await setCounter(d, n.marker, n.markerValue ?? 1)
      await n.after?.(d)
      sent.push(n.kind)
    } catch (e) {
      log('warn', `notice ${n.kind}: ${errText(e)}`)
    }
  }
  return { sent }
}

/** the job and, in PA Studio, its schedule (assistant/index.ts calls this once per server) */
export function registerNotices(services: CoreServices): void {
  services.kernel.jobs.register<Record<string, never>>({
    type: NOTICES_JOB,
    description: 'PA Studio: notices you may want to know (an old backup, an edition limit nearly reached, news from the community). No model is used.',
    concurrency: 1, maxAttempts: 1, timeoutMs: 60_000, parse: () => ({}),
    handler: () => runNotices(services),
  })
  if (personalFor(services).personal && !BUILTIN_SCHEDULES.some((x) => x.id === NOTICES_SCHEDULE)) {
    BUILTIN_SCHEDULES.push({ id: NOTICES_SCHEDULE, name: 'Things you may want to know', description: 'Every 5 minutes: puts in the bell what you may want to know (an old backup, an edition limit nearly reached, news from the community). Once each.', cron: '*/5 * * * *', jobType: NOTICES_JOB, payload: {}, enabled: true })
  }
}
