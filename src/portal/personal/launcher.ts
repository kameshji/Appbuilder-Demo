/**
 * The app launcher in the header (AppLauncher.tsx): the everyday pages as shortcuts, the three a person uses most and
 * most recently first. Use is counted on this device only (localStorage), by the shell when a page opens.
 */
import { BotMessageSquare, CalendarDays, ListChecks, ClipboardList, Globe, Mail, Presentation, NotebookPen, type LucideIcon } from 'lucide-react'
import type { Route } from '@/router'

export interface LaunchApp { key: string; label: string; icon: LucideIcon; route: Route }
/** the shortcuts, in the order of the all-apps grid; key: the shell's activeNav value of the page */
export const LAUNCH_APPS: LaunchApp[] = [
  { key: 'assistant', label: 'Chat', icon: BotMessageSquare, route: { page: 'u', id: 'assistant' } },
  { key: 'mail', label: 'Mail', icon: Mail, route: { page: 'u', id: 'mail' } },
  { key: 'tasks', label: 'Tasks', icon: ListChecks, route: { page: 'u', id: 'tasks' } },
  { key: 'calendar', label: 'Calendar', icon: CalendarDays, route: { page: 'u', id: 'calendar' } },
  { key: 'notes', label: 'Notes', icon: NotebookPen, route: { page: 'u', id: 'notes' } },
  { key: 'whiteboards', label: 'Whiteboard', icon: Presentation, route: { page: 'u', id: 'whiteboards' } },
  { key: 'browser', label: 'Browser', icon: Globe, route: { page: 'u', id: 'browser' } },
  { key: 'clipboard', label: 'Clipboard', icon: ClipboardList, route: { page: 'u', id: 'clipboard' } },
]
const KEYS = new Set(LAUNCH_APPS.map((a) => a.key))

/**
 * a menu entry (personal/nav.ts key) that the launcher opens, so the menu leaves it out from 768 px. Mail stays in the
 * menu as well (key "mailboxes"): people look for it there, and a launcher shortcut alone made it seem gone.
 */
const ALSO_IN_MENU = new Set(['mailboxes'])
export function inLauncher(navKey: string): boolean {
  return !ALSO_IN_MENU.has(navKey) && KEYS.has(navKey)
}

/** per app: how often it was opened (weighted down as it ages) and when last */
export type AppUses = Record<string, { n: number; at: number }>
const STORE = 'pa-app-use'
const DAY = 86_400_000
/** a use counts half after a week */
const HALF_LIFE = 7 * DAY

/** an opening of a page: counted when it is one of the shortcuts */
export function withUse(uses: AppUses, key: string, now: number): AppUses {
  if (!KEYS.has(key)) return uses
  const was = uses[key]
  const n = was ? was.n * 0.5 ** ((now - was.at) / HALF_LIFE) : 0
  return { ...uses, [key]: { n: n + 1, at: now } }
}

/**
 * The shortcuts in the tray: most used, recent use counting more (a use loses half its weight each week); ties by the
 * most recent; with no use yet, the grid's order (Chat, Mail, Tasks).
 */
export function topApps(uses: AppUses, now: number, count = 3): LaunchApp[] {
  const score = (k: string) => { const u = uses[k]; return u ? u.n * 0.5 ** ((now - u.at) / HALF_LIFE) : 0 }
  return LAUNCH_APPS
    .map((a, i) => ({ a, i, s: score(a.key), at: uses[a.key]?.at ?? 0 }))
    .sort((x, y) => y.s - x.s || y.at - x.at || x.i - y.i)
    .slice(0, count)
    .map((x) => x.a)
}

export function readUses(): AppUses {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? '{}') as unknown
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    const out: AppUses = {}
    for (const [k, u] of Object.entries(v as Record<string, unknown>)) {
      const x = u as { n?: unknown; at?: unknown }
      if (KEYS.has(k) && typeof x?.n === 'number' && typeof x.at === 'number' && Number.isFinite(x.n) && Number.isFinite(x.at)) out[k] = { n: x.n, at: x.at }
    }
    return out
  } catch {
    return {}
  }
}

const listeners = new Set<() => void>()
/** the shell calls this when a page opens; the launcher hears it */
export function recordAppUse(key: string, now = Date.now()): void {
  if (!KEYS.has(key)) return
  try { localStorage.setItem(STORE, JSON.stringify(withUse(readUses(), key, now))) } catch { /* private window: not kept */ }
  listeners.forEach((l) => l())
}
export function onAppUse(l: () => void): () => void {
  listeners.add(l)
  return () => { listeners.delete(l) }
}
