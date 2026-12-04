/**
 * The assistant button's quick picker: the pure parts (no React, no DOM), so they can be tested on their own.
 *
 * - where the items of the ring sit, and which one a pointer movement points at (item 0 at the top, clockwise);
 * - stepping around the ring with the arrow keys;
 * - the hold of the Alt key: a tap (shorter than HOLD_MS) or Alt with another key or a mouse button is left alone,
 *   a hold opens the picker, releasing Alt runs what is highlighted (nothing when nothing is), Esc or the window
 *   losing focus cancels (on Windows Alt+Esc never reaches the page, so the screen offers Backspace instead);
 * - the person's saved choice of items: unknown ids dropped, no repeats, at most MAX_ITEMS, the default when empty.
 */

export const HOLD_MS = 200
export const MAX_ITEMS = 8
export const MIN_ITEMS = 2
/** pointer movement shorter than this (px) chooses nothing */
export const DEAD_ZONE = 18
/** the pointer "leash": the reference point follows the pointer once it is this far away (px), so changing direction answers at once */
export const LEASH = 110

/* ------------------------------------------------------------------ the ring */

/** the angle (radians, screen coordinates: y grows downwards) of item i of n; item 0 is at the top, the others clockwise */
export function itemAngle(i: number, n: number): number {
  return -Math.PI / 2 + (i * 2 * Math.PI) / n
}

/** the item a movement (dx, dy) from the reference point points at; -1 inside the dead zone or for an empty ring */
export function indexFromVector(dx: number, dy: number, n: number, deadZone = DEAD_ZONE): number {
  if (n <= 0 || !Number.isFinite(dx) || !Number.isFinite(dy)) return -1
  if (Math.hypot(dx, dy) < deadZone) return -1
  if (n === 1) return 0
  const step = (2 * Math.PI) / n
  // 0 at the top, growing clockwise
  let theta = Math.atan2(dy, dx) + Math.PI / 2
  theta = ((theta % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
  return Math.floor((theta + step / 2) / step) % n
}

/** the reference point after the pointer moved to p: it stays put until p is farther than `leash`, then it is pulled along */
export function followAnchor(anchor: { x: number; y: number }, p: { x: number; y: number }, leash = LEASH): { x: number; y: number } {
  const dx = p.x - anchor.x
  const dy = p.y - anchor.y
  const d = Math.hypot(dx, dy)
  if (d <= leash) return anchor
  const k = (d - leash) / d
  return { x: anchor.x + dx * k, y: anchor.y + dy * k }
}

/** one step around the ring (delta +1 clockwise, -1 the other way); from "nothing highlighted" the first step lands on the top or the last item */
export function stepIndex(current: number, delta: number, n: number): number {
  if (n <= 0) return -1
  if (current < 0 || current >= n) return delta >= 0 ? 0 : n - 1
  return (((current + delta) % n) + n) % n
}

/** the step an arrow key makes: Right and Down go clockwise, Left and Up the other way; 0 for any other key */
export function arrowDelta(key: string): number {
  if (key === 'ArrowRight' || key === 'ArrowDown') return 1
  if (key === 'ArrowLeft' || key === 'ArrowUp') return -1
  return 0
}

/* ------------------------------------------------------------------ the hold of the Alt key */

export type HoldState = { phase: 'idle' } | { phase: 'pressed'; since: number } | { phase: 'open' }
export type HoldEvent =
  | { type: 'altDown'; at: number; repeat?: boolean; otherModifiers?: boolean }
  | { type: 'altUp' }
  | { type: 'tick'; at: number }
  /** a key other than Alt, the arrows, Enter and Esc (while open those are handled by the picker) */
  | { type: 'otherKey' }
  | { type: 'pointerDown' }
  | { type: 'escape' }
  | { type: 'blur' }
/** what the picker should do: open, run the highlighted item (if any), close without running, or nothing */
export type HoldEffect = 'none' | 'open' | 'run' | 'cancel'

export const HOLD_IDLE: HoldState = { phase: 'idle' }

export function holdStep(s: HoldState, e: HoldEvent, holdMs = HOLD_MS): { state: HoldState; effect: HoldEffect } {
  const stay = { state: s, effect: 'none' as const }
  switch (s.phase) {
    case 'idle':
      // a held key repeats keydown: only a fresh press of Alt alone starts a hold
      if (e.type === 'altDown' && !e.repeat && !e.otherModifiers) return { state: { phase: 'pressed', since: e.at }, effect: 'none' }
      return stay
    case 'pressed':
      if (e.type === 'tick') return e.at - s.since >= holdMs ? { state: { phase: 'open' }, effect: 'open' } : stay
      if (e.type === 'altDown') return e.otherModifiers ? { state: HOLD_IDLE, effect: 'none' } : stay
      // a tap of Alt, Alt+letter, Alt+Tab, Alt with a mouse button: none of them is ours
      if (e.type === 'altUp' || e.type === 'otherKey' || e.type === 'pointerDown' || e.type === 'escape' || e.type === 'blur') return { state: HOLD_IDLE, effect: 'none' }
      return stay
    case 'open':
      if (e.type === 'altUp') return { state: HOLD_IDLE, effect: 'run' }
      if (e.type === 'escape' || e.type === 'blur') return { state: HOLD_IDLE, effect: 'cancel' }
      return stay
  }
}

/* ------------------------------------------------------------------ the saved choice */

/** the person's ring: known ids only, each once, at most MAX_ITEMS, in their order; the default when nothing usable is left */
export function normalizeRing(raw: unknown, known: readonly string[], fallback: readonly string[]): string[] {
  const list = Array.isArray(raw) ? raw : []
  const out: string[] = []
  for (const v of list) {
    if (typeof v !== 'string' || !known.includes(v) || out.includes(v)) continue
    out.push(v)
    if (out.length === MAX_ITEMS) break
  }
  return out.length ? out : fallback.filter((id) => known.includes(id)).slice(0, MAX_ITEMS)
}

/** moves item `from` to position `to` (both indexes in the list); returns a new list */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= list.length || to < 0 || to >= list.length || from === to) return [...list]
  const out = [...list]
  const [x] = out.splice(from, 1)
  out.splice(to, 0, x)
  return out
}
