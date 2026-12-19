/**
 * PA Studio's bottom bar on a phone width (PhoneNav.tsx; docs/plan/pa-phone-ui-redesign.md): which tab is lit, where the
 * Striker's quick actions sit on their arc, and which one a finger points at. Pure, so phoneBar.test.ts can check it.
 */
import type { Route } from '@/router'

export type PhoneTabKey = 'home' | 'apps' | 'community' | 'tasks'
export interface PhoneTab { key: PhoneTabKey; label: string; route: Route }

/** the four places around the Striker, left to right (the Striker is the middle one) */
export const PHONE_TABS: readonly PhoneTab[] = [
  { key: 'home', label: 'Today', route: { page: 'home' } },
  { key: 'apps', label: 'Apps', route: { page: 'u' } },
  { key: 'community', label: 'Community', route: { page: 'u', id: 'community' } },
  { key: 'tasks', label: 'Tasks', route: { page: 'u', id: 'tasks' } },
]
/** the column of each tab in the five-column bar (the Striker takes column 2) */
export const columnOf = (i: number): number => (i < 2 ? i : i + 1)

/** pages where the bar is not shown: an app run on its own and the full-window designers */
export const NO_BAR: ReadonlySet<string> = new Set(['run', 'studio', 'flow', 'datamodel', 'printtemplate'])

/**
 * The lit tab for the shell's activeNav value; -1 when the page is none of them (the pill then fades out).
 * `appOpen`: the page is one of the person's running apps (it counts as Apps).
 */
export function phoneTabIndex(active: string, appOpen = false): number {
  if (appOpen) return 1
  const key = active === 'home' ? 'home' : active === 'u' || active === 'apps' ? 'apps' : active === 'community' ? 'community' : active === 'tasks' ? 'tasks' : null
  return key ? PHONE_TABS.findIndex((t) => t.key === key) : -1
}

/** is the assistant's chat the page in view (the Striker is lit) */
export const strikerLit = (active: string): boolean => active === 'assistant'

/* ------------------------------------------------------------------ the arc */

/** how long a press waits before the arc opens (ms) */
export const LONG_PRESS_MS = 380
/** a press that moves this far before the wait is over opens the arc at once (px) */
export const DRAG_OPENS_PX = 14
/** around the Striker nothing is chosen (px): letting go there keeps the arc open, to tap an action */
export const DEAD_ZONE_PX = 28
/** the arc's radius from the Striker's middle (px) */
export const ARC_RADIUS = 108

/**
 * The angles of `n` actions on the arc above the Striker, in radians (0 = right, PI/2 = straight up), left to right.
 * They spread over 150 degrees (15 to 165) so the outer ones stay clear of the screen's edges.
 */
export function arcAngles(n: number): number[] {
  if (n <= 0) return []
  if (n === 1) return [Math.PI / 2]
  const from = (165 * Math.PI) / 180
  const to = (15 * Math.PI) / 180
  return Array.from({ length: n }, (_, i) => from + ((to - from) * i) / (n - 1))
}

/** where an action sits, from the Striker's middle (screen px: y grows downward) */
export function arcPoint(angle: number, radius = ARC_RADIUS): { x: number; y: number } {
  return { x: Math.round(Math.cos(angle) * radius), y: -Math.round(Math.sin(angle) * radius) }
}

/**
 * The action the finger points at: (dx, dy) from the Striker's middle in screen px. -1 inside the dead zone, and
 * below the Striker (a finger pulled down means "none"). Otherwise the action whose angle is nearest.
 */
export function pickAction(dx: number, dy: number, n: number, dead = DEAD_ZONE_PX): number {
  if (n <= 0 || Math.hypot(dx, dy) < dead) return -1
  if (dy > dead / 2) return -1
  const a = Math.atan2(-dy, dx)
  const angles = arcAngles(n)
  let best = -1
  let bestD = Infinity
  angles.forEach((t, i) => {
    const d = Math.abs(Math.atan2(Math.sin(a - t), Math.cos(a - t)))
    if (d < bestD) { bestD = d; best = i }
  })
  return best
}

/** the arrow keys on an open arc: left and right move along it, the ends wrap */
export function stepAction(lit: number, key: string, n: number): number {
  if (n <= 0) return -1
  if (key === 'ArrowLeft' || key === 'ArrowUp') return lit <= 0 ? n - 1 : lit - 1
  if (key === 'ArrowRight' || key === 'ArrowDown') return lit < 0 || lit >= n - 1 ? 0 : lit + 1
  return lit
}

/** the quick actions of the arc: a phone session builds nothing, so no bill there (the server keeps Business to the computer) */
export type ArcActionId = 'new-task' | 'new-note' | 'new-bill' | 'go-clipboard' | 'ask' | 'go-community'
export function arcActions(onPhone: boolean): ArcActionId[] {
  return onPhone ? ['new-task', 'new-note', 'ask', 'go-clipboard', 'go-community'] : ['new-task', 'new-note', 'ask', 'new-bill', 'go-community']
}
