/**
 * The assistant button as a carrom striker (docs/plan/personal-phone-fullscreen.md, part 2): the pure rules, no DOM.
 * The hook that uses them is src/portal/quick/useStriker.ts; the tests are striker.test.ts.
 *
 * Coordinates are the button's top-left corner in CSS px of the window. A "bounds" box is where that corner may be:
 * the usable area, less the button's size and a margin.
 */

export const STRIKER = {
  /** a press becomes a drag past this travel (finger and pen; mouse) */
  SLOP_TOUCH: 8,
  SLOP_MOUSE: 4,
  /** a tap is released within this time; a still press this long lifts the button */
  TAP_MS: 600,
  /** the release speed is measured over the samples of this last stretch of time */
  WINDOW_MS: 100,
  /** a last sample older than this at release: the finger had stopped */
  STALE_MS: 60,
  /** the samples must span at least this time */
  MIN_SPAN_MS: 16,
  /** slower than this at release: it stays where it was let go */
  MIN_FLICK: 300,
  MAX_SPEED: 4000,
  /** v(t) = v0 * e^(-FRICTION * t), t in seconds */
  FRICTION: 4.5,
  RESTITUTION: 0.45,
  /** slower than this into an edge: it stops on that axis instead of bouncing */
  MIN_BOUNCE: 60,
  STOP_SPEED: 20,
  MAX_SLIDE_MS: 1500,
  /** one frame is never counted as longer than this */
  MAX_FRAME_MS: 32,
  MARGIN: 8,
  SIZE: 48,
  NUDGE: 24,
  NUDGE_BIG: 96,
  /** a usable area lower (or narrower) than this hides the button */
  MIN_AREA: 64,
  /** the default place: bottom-right, this far in from the edges */
  DEFAULT_INSET: 20,
} as const

export interface Point { x: number; y: number }
export interface Bounds { minX: number; minY: number; maxX: number; maxY: number }
export interface Insets { top: number; right: number; bottom: number; left: number }
/** what the page takes: the bars on top (not counting the safe area), a composer at the bottom, the side chat on the right, a chat on the left (Build with AI) */
export interface Chrome { top: number; bottom: number; right: number; left?: number }
export interface Fraction { fx: number; fy: number }
export interface Sample { t: number; x: number; y: number }
export interface Velocity { vx: number; vy: number }
export interface SlideState { x: number; y: number; vx: number; vy: number; /** ms slid so far */ t?: number }

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n)
const within = (n: number, lo: number, hi: number) => (n < lo ? lo : n > hi ? hi : n)

/** where the button's top-left may be; null when the area is too small to show it */
export function usableBounds(
  viewport: { w: number; h: number }, insets: Insets, kb: number, chrome: Chrome,
  size: number = STRIKER.SIZE, margin: number = STRIKER.MARGIN,
): Bounds | null {
  const top = insets.top + chrome.top
  const bottom = viewport.h - Math.max(insets.bottom, kb) - chrome.bottom
  const left = Math.max(insets.left, chrome.left ?? 0)
  const right = viewport.w - insets.right - chrome.right
  if (bottom - top < STRIKER.MIN_AREA || right - left < STRIKER.MIN_AREA) return null
  const b = { minX: left + margin, minY: top + margin, maxX: right - margin - size, maxY: bottom - margin - size }
  // an area just big enough: no travel on that axis
  if (b.maxX < b.minX) b.maxX = b.minX
  if (b.maxY < b.minY) b.maxY = b.minY
  return b
}

export function clamp(p: Point, b: Bounds): Point {
  return { x: within(p.x, b.minX, b.maxX), y: within(p.y, b.minY, b.maxY) }
}

/** the place as fractions of the free travel (an axis without travel gives 0) */
export function toFraction(p: Point, b: Bounds): Fraction {
  const w = b.maxX - b.minX
  const h = b.maxY - b.minY
  return { fx: w > 0 ? clamp01((p.x - b.minX) / w) : 0, fy: h > 0 ? clamp01((p.y - b.minY) / h) : 0 }
}

export function fromFraction(f: Fraction, b: Bounds): Point {
  return { x: b.minX + clamp01(f.fx) * (b.maxX - b.minX), y: b.minY + clamp01(f.fy) * (b.maxY - b.minY) }
}

export const slopFor = (pointerType: string): number => (pointerType === 'mouse' ? STRIKER.SLOP_MOUSE : STRIKER.SLOP_TOUCH)

/** the travel never passed the slop and the press was let go in time */
export function isTap(travelPx: number, ms: number, pointerType: string): boolean {
  return travelPx <= slopFor(pointerType) && ms < STRIKER.TAP_MS
}

export function dragStarted(travelPx: number, pointerType: string): boolean {
  return travelPx > slopFor(pointerType)
}

/** the release speed in px/s: over the samples of the last WINDOW_MS; 0 when the finger had stopped */
export function estimateVelocity(samples: readonly Sample[], now: number): Velocity {
  const none = { vx: 0, vy: 0 }
  if (samples.length < 2) return none
  const last = samples[samples.length - 1]!
  if (now - last.t > STRIKER.STALE_MS) return none
  const inWindow = samples.filter((s) => s.t >= now - STRIKER.WINDOW_MS)
  if (inWindow.length < 2) return none
  const first = inWindow[0]!
  const dt = last.t - first.t
  if (dt < STRIKER.MIN_SPAN_MS) return none
  let vx = ((last.x - first.x) / dt) * 1000
  let vy = ((last.y - first.y) / dt) * 1000
  const speed = Math.hypot(vx, vy)
  if (speed > STRIKER.MAX_SPEED) {
    const k = STRIKER.MAX_SPEED / speed
    vx *= k
    vy *= k
  }
  return { vx, vy }
}

export function shouldSlide(v: Velocity, reducedMotion: boolean): boolean {
  return !reducedMotion && Math.hypot(v.vx, v.vy) >= STRIKER.MIN_FLICK
}

/** distance covered in `t` seconds from speed v under the friction */
const travel = (v: number, t: number) => (v * (1 - Math.exp(-STRIKER.FRICTION * t))) / STRIKER.FRICTION
/** seconds until the travel from `from` at speed v reaches `wall`; Infinity when it never does */
function timeTo(from: number, v: number, wall: number): number {
  if (v === 0) return Infinity
  const d = wall - from
  if (Math.sign(d) !== Math.sign(v) && d !== 0) return Infinity
  const ratio = (d * STRIKER.FRICTION) / v
  if (ratio <= 0) return 0
  if (ratio >= 1) return Infinity
  return -Math.log(1 - ratio) / STRIKER.FRICTION
}

/**
 * One frame of the slide: friction (exact for any frame time), bounces off the edges of the bounds, and the stop.
 * The position never leaves the bounds. When it stops, the little travel the friction had left (|v| / FRICTION, under
 * 5 px) is added, so a flick goes exactly v0 / FRICTION whatever the frame rate.
 */
export function step(state: SlideState, dtMs: number, b: Bounds): Required<SlideState> & { done: boolean } {
  let { x, y, vx, vy } = state
  const elapsed = (state.t ?? 0) + Math.max(0, dtMs)
  let left = Math.min(Math.max(0, dtMs), STRIKER.MAX_FRAME_MS) / 1000
  for (let i = 0; i < 8 && left > 0; i++) {
    const tx = vx > 0 ? timeTo(x, vx, b.maxX) : vx < 0 ? timeTo(x, vx, b.minX) : Infinity
    const ty = vy > 0 ? timeTo(y, vy, b.maxY) : vy < 0 ? timeTo(y, vy, b.minY) : Infinity
    const hit = Math.min(tx, ty)
    if (hit >= left) {
      x += travel(vx, left)
      y += travel(vy, left)
      const k = Math.exp(-STRIKER.FRICTION * left)
      vx *= k
      vy *= k
      left = 0
      break
    }
    x += travel(vx, hit)
    y += travel(vy, hit)
    const k = Math.exp(-STRIKER.FRICTION * hit)
    vx *= k
    vy *= k
    // the axis that hit its edge: back with part of the speed, or stopped when it came in slowly
    const bounce = (v: number) => (Math.abs(v) < STRIKER.MIN_BOUNCE ? 0 : -v * STRIKER.RESTITUTION)
    if (tx === hit) { x = vx > 0 ? b.maxX : b.minX; vx = bounce(vx) }
    if (ty === hit) { y = vy > 0 ? b.maxY : b.minY; vy = bounce(vy) }
    left -= hit
  }
  const p = clamp({ x, y }, b)
  x = p.x
  y = p.y
  const speed = Math.hypot(vx, vy)
  if (speed < STRIKER.STOP_SPEED || elapsed >= STRIKER.MAX_SLIDE_MS) {
    const end = clamp({ x: x + vx / STRIKER.FRICTION, y: y + vy / STRIKER.FRICTION }, b)
    return { x: end.x, y: end.y, vx: 0, vy: 0, t: elapsed, done: true }
  }
  return { x, y, vx, vy, t: elapsed, done: false }
}

/** bottom-right, DEFAULT_INSET from the edges of the usable area (today's place) */
export function defaultPosition(b: Bounds, margin: number = STRIKER.MARGIN): Point {
  const back = STRIKER.DEFAULT_INSET - margin
  return clamp({ x: b.maxX - back, y: b.maxY - back }, b)
}

/** an arrow key moves it 24 px (Shift: 96 px); Home puts it back. null: not a key of the button */
export function nudge(p: Point, key: string, shift: boolean, b: Bounds): Point | null {
  if (key === 'Home') return defaultPosition(b)
  const d = shift ? STRIKER.NUDGE_BIG : STRIKER.NUDGE
  const by: Record<string, [number, number]> = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }
  const m = by[key]
  if (!m) return null
  return clamp({ x: p.x + m[0], y: p.y + m[1] }, b)
}

/** the remembered place (localStorage pa.fab.pos.v1); null for anything that is not one (the default is used) */
export function parseStored(text: string | null | undefined): Fraction | null {
  if (!text) return null
  let v: unknown
  try { v = JSON.parse(text) } catch { return null }
  if (!v || typeof v !== 'object') return null
  const { fx, fy } = v as Record<string, unknown>
  const ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1
  return ok(fx) && ok(fy) ? { fx, fy } : null
}

export function serialize(f: Fraction): string {
  return JSON.stringify({ fx: Math.round(clamp01(f.fx) * 10000) / 10000, fy: Math.round(clamp01(f.fy) * 10000) / 10000 })
}

export const STORAGE_KEY = 'pa.fab.pos.v1'

/* ------------------------------------------------------------------ the pull shot (a slingshot from the border ring)
 * Press on the button's border ring and pull back: an aim line shows where it will go, with its bounces; the further
 * back, the harder the shot; letting go launches it the other way with the slide and bounce above. A press in the middle
 * is the drag, flick and tap as before.
 */
export const PULL = {
  /** the ring: this far inside the button's edge, and this far outside it (finger wider than mouse) */
  RING_IN_MOUSE: 6,
  RING_OUT_MOUSE: 8,
  RING_IN_TOUCH: 10,
  RING_OUT_TOUCH: 14,
  /** a shorter pull is no shot (the press is a tap or nothing) */
  MIN_PULL: 12,
  /** a longer pull gives no more force */
  MAX_PULL: 160,
  /** the launch speed from the shortest to the longest pull, px/s */
  MIN_SHOT: STRIKER.MIN_FLICK,
  MAX_SHOT: STRIKER.MAX_SPEED,
  /** the aim line is simulated in steps of this many ms */
  AIM_STEP_MS: 16,
} as const

export type Zone = 'ring' | 'body' | 'none'

/** where a press at (x, y) falls on a button with this box: its border ring, its middle, or outside both */
export function zoneAt(x: number, y: number, box: { left: number; top: number; width: number; height: number }, pointerType: string): Zone {
  const touch = pointerType !== 'mouse'
  const inner = touch ? PULL.RING_IN_TOUCH : PULL.RING_IN_MOUSE
  const outer = touch ? PULL.RING_OUT_TOUCH : PULL.RING_OUT_MOUSE
  // signed distance to the box's edge: negative inside
  const dx = Math.max(box.left - x, x - (box.left + box.width))
  const dy = Math.max(box.top - y, y - (box.top + box.height))
  const d = dx <= 0 && dy <= 0 ? Math.max(dx, dy) : Math.hypot(Math.max(dx, 0), Math.max(dy, 0))
  if (d > outer) return 'none'
  return d >= -inner ? 'ring' : 'body'
}

export interface Shot { vx: number; vy: number; /** 0..1: how hard (the share of the longest pull) */ power: number; /** the pull, capped */ pull: number }

/**
 * The shot of a pull: (dx, dy) is from where the ring was pressed to where the pointer is now. The button goes the other
 * way; the speed grows evenly from MIN_SHOT at MIN_PULL to MAX_SHOT at MAX_PULL and stays there. null: too short.
 */
export function pullToShot(dx: number, dy: number): Shot | null {
  const len = Math.hypot(dx, dy)
  if (!(len >= PULL.MIN_PULL)) return null
  const pull = Math.min(len, PULL.MAX_PULL)
  const power = (pull - PULL.MIN_PULL) / (PULL.MAX_PULL - PULL.MIN_PULL)
  const speed = PULL.MIN_SHOT + power * (PULL.MAX_SHOT - PULL.MIN_SHOT)
  return { vx: (-dx / len) * speed, vy: (-dy / len) * speed, power, pull }
}

export interface AimPath {
  /** the button's top-left along the way, from where it is to where it stops */
  points: Point[]
  /** indexes into points where it bounced off an edge */
  bounces: number[]
  rest: Point
}

/** where a shot from p at velocity v goes: the same physics as the slide (step), so the line is the path it will take */
export function aimPath(p: Point, v: Velocity, b: Bounds, stepMs: number = PULL.AIM_STEP_MS): AimPath {
  const points: Point[] = [clamp(p, b)]
  const bounces: number[] = []
  let s: SlideState = { ...points[0]!, vx: v.vx, vy: v.vy, t: 0 }
  for (let i = 0; i < 2000; i++) {
    const r = step(s, stepMs, b)
    // a speed that turned sign (and was not stopped) is a bounce off an edge
    if (!r.done && ((Math.sign(r.vx) !== Math.sign(s.vx) && s.vx !== 0 && r.vx !== 0) || (Math.sign(r.vy) !== Math.sign(s.vy) && s.vy !== 0 && r.vy !== 0))) bounces.push(points.length)
    points.push({ x: r.x, y: r.y })
    s = r
    if (r.done) break
  }
  return { points, bounces, rest: points[points.length - 1]! }
}
