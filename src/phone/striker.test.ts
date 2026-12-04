import { describe, expect, it } from 'vitest'
import {
  STRIKER, clamp, defaultPosition, estimateVelocity, fromFraction, isTap, dragStarted, nudge, parseStored, serialize, shouldSlide, step,
  toFraction, usableBounds, type Bounds, type Sample, type SlideState,
} from './striker'

const PHONE = { w: 390, h: 844 }
const NOTCH = { top: 47, right: 0, bottom: 34, left: 0 }
const BAR = { top: 48, bottom: 0, right: 0 }
const OPEN: Bounds = { minX: -1e6, minY: -1e6, maxX: 1e6, maxY: 1e6 }

/** steps a slide to its end; returns every state on the way */
function slide(s: SlideState, dt: number, b: Bounds) {
  const out = [{ ...s, t: 0, done: false }]
  let cur = out[0]!
  for (let i = 0; i < 2000 && !cur.done; i++) {
    cur = step(cur, dt, b)
    out.push(cur)
  }
  return out
}

describe('1. isTap', () => {
  it('tells a tap from a drag and a long press', () => {
    expect(isTap(7, 200, 'touch')).toBe(true)
    expect(isTap(9, 200, 'touch')).toBe(false)
    expect(isTap(5, 200, 'mouse')).toBe(false)
    expect(isTap(3, 700, 'touch')).toBe(false)
    expect(isTap(3, 200, 'pen')).toBe(true)
    expect(dragStarted(9, 'touch')).toBe(true)
    expect(dragStarted(8, 'touch')).toBe(false)
    expect(dragStarted(5, 'mouse')).toBe(true)
  })
})

describe('2. estimateVelocity', () => {
  const steady = (speed: number, from = 0, n = 12, every = 8): Sample[] => Array.from({ length: n }, (_, i) => ({ t: from + i * every, x: (speed * (i * every)) / 1000, y: 0 }))

  it('steady 1000 px/s gives 1000 (within 1 %)', () => {
    const s = steady(1000)
    const v = estimateVelocity(s, s[s.length - 1]!.t + 4)
    expect(Math.abs(v.vx - 1000)).toBeLessThan(10)
    expect(v.vy).toBe(0)
  })
  it('counts only the samples of the last 100 ms', () => {
    // slow for 300 ms, then 2000 px/s for the last 96 ms
    const slow = Array.from({ length: 30 }, (_, i) => ({ t: i * 10, x: i * 0.5, y: 0 }))
    const x0 = slow[slow.length - 1]!.x
    const t0 = slow[slow.length - 1]!.t
    const fast = Array.from({ length: 12 }, (_, i) => ({ t: t0 + (i + 1) * 8, x: x0 + 2 * 8 * (i + 1), y: 0 }))
    const all = [...slow, ...fast]
    const now = all[all.length - 1]!.t
    const v = estimateVelocity(all, now)
    expect(Math.abs(v.vx - 2000)).toBeLessThan(20)
  })
  it('a last sample 70 ms old gives 0', () => {
    const s = steady(1000)
    expect(estimateVelocity(s, s[s.length - 1]!.t + 70)).toEqual({ vx: 0, vy: 0 })
  })
  it('one sample gives 0', () => {
    expect(estimateVelocity([{ t: 0, x: 0, y: 0 }], 5)).toEqual({ vx: 0, vy: 0 })
    expect(estimateVelocity([], 5)).toEqual({ vx: 0, vy: 0 })
  })
  it('9000 px/s is clamped to 4000 with the direction kept', () => {
    const s: Sample[] = Array.from({ length: 10 }, (_, i) => ({ t: i * 8, x: -(9000 * 0.6 * i * 8) / 1000, y: (9000 * 0.8 * i * 8) / 1000 }))
    const v = estimateVelocity(s, 72)
    expect(Math.hypot(v.vx, v.vy)).toBeCloseTo(4000, 3)
    expect(v.vx / v.vy).toBeCloseTo(-0.6 / 0.8, 5)
    expect(v.vx).toBeLessThan(0)
  })
})

describe('3. shouldSlide', () => {
  it('needs 300 px/s and no reduced motion', () => {
    expect(shouldSlide({ vx: 299, vy: 0 }, false)).toBe(false)
    expect(shouldSlide({ vx: 300, vy: 0 }, false)).toBe(true)
    expect(shouldSlide({ vx: 0, vy: -300 }, false)).toBe(true)
    expect(shouldSlide({ vx: 4000, vy: 0 }, true)).toBe(false)
  })
})

describe('4. step: friction and stop', () => {
  it('1000 px/s with no wall travels 222 px (within 2 px)', () => {
    const run = slide({ x: 0, y: 0, vx: 1000, vy: 0 }, 16, OPEN)
    expect(Math.abs(run[run.length - 1]!.x - 1000 / STRIKER.FRICTION)).toBeLessThan(2)
  })
  it('the same travel within 1 px at 8, 16 and 32 ms frames', () => {
    const ends = [8, 16, 32].map((dt) => slide({ x: 0, y: 0, vx: 1000, vy: 0 }, dt, OPEN).at(-1)!.x)
    expect(Math.max(...ends) - Math.min(...ends)).toBeLessThan(1)
    // frames longer than 32 ms count as 32 ms: a stalled frame does not throw it further
    expect(step({ x: 0, y: 0, vx: 1000, vy: 0 }, 200, OPEN).x).toBeCloseTo(step({ x: 0, y: 0, vx: 1000, vy: 0 }, 32, OPEN).x, 6)
  })
  it('the speed never rises', () => {
    const run = slide({ x: 0, y: 0, vx: 2500, vy: -1200 }, 16, OPEN)
    for (let i = 1; i < run.length; i++) expect(Math.hypot(run[i]!.vx, run[i]!.vy)).toBeLessThanOrEqual(Math.hypot(run[i - 1]!.vx, run[i - 1]!.vy) + 1e-9)
  })
  it('is done under 20 px/s', () => {
    const r = step({ x: 0, y: 0, vx: 19, vy: 0 }, 16, OPEN)
    expect(r.done).toBe(true)
    expect(r.vx).toBe(0)
    const run = slide({ x: 0, y: 0, vx: 1000, vy: 0 }, 16, OPEN)
    const beforeEnd = run[run.length - 2]!
    expect(Math.hypot(beforeEnd.vx, beforeEnd.vy)).toBeGreaterThanOrEqual(STRIKER.STOP_SPEED)
  })
  it('is done by 1.5 s', () => {
    const run = slide({ x: 0, y: 0, vx: 4000, vy: 0 }, 16, OPEN)
    expect(run.at(-1)!.t).toBeLessThanOrEqual(STRIKER.MAX_SLIDE_MS + 16)
    expect(step({ x: 0, y: 0, vx: 3000, vy: 0, t: 1495 }, 16, OPEN).done).toBe(true)
  })
})

describe('5. step: bounce', () => {
  const b: Bounds = { minX: 8, minY: 103, maxX: 334, maxY: 754 }
  it('hits maxX at 1000 px/s and leaves at -450; vy unchanged by the wall', () => {
    const r = step({ x: b.maxX, y: 400, vx: 1000, vy: 200 }, 1, b)
    expect(Math.abs(r.vx + 450)).toBeLessThan(4.5)
    // vy only lost what the friction takes in 1 ms
    expect(r.vy).toBeCloseTo(200 * Math.exp(-STRIKER.FRICTION * 0.001), 6)
    // over a whole frame the friction acts the same with or without the wall
    const f = step({ x: b.maxX - 1, y: 400, vx: 1000, vy: 0 }, 16, b)
    expect(f.vx).toBeCloseTo(-450 * Math.exp(-STRIKER.FRICTION * 0.016), 6)
    expect(f.x).toBeLessThanOrEqual(b.maxX)
  })
  it('slower than 60 px/s into the wall: stops on that axis, no bounce', () => {
    const r = step({ x: b.maxX, y: 400, vx: 50, vy: 500 }, 16, b)
    expect(r.vx).toBe(0)
    expect(r.x).toBe(b.maxX)
    expect(r.vy).toBeGreaterThan(0)
  })
  it('the position is never outside the bounds, also from a corner', () => {
    const starts: SlideState[] = [
      { x: b.minX, y: b.minY, vx: -3000, vy: -3000 },
      { x: b.maxX, y: b.maxY, vx: 4000, vy: 2500 },
      { x: 100, y: 500, vx: -4000, vy: 900 },
      { x: b.maxX, y: b.minY, vx: 2800, vy: -2800 },
    ]
    for (const s of starts) {
      for (const dt of [8, 16, 32]) {
        for (const p of slide(s, dt, b)) {
          expect(p.x).toBeGreaterThanOrEqual(b.minX)
          expect(p.x).toBeLessThanOrEqual(b.maxX)
          expect(p.y).toBeGreaterThanOrEqual(b.minY)
          expect(p.y).toBeLessThanOrEqual(b.maxY)
        }
      }
    }
  })
  it('a fast flick into the wall comes back off it', () => {
    const run = slide({ x: 300, y: 400, vx: 3000, vy: 0 }, 16, b)
    // the frame of the hit ends already on the way back (the bounce happens inside the frame)
    const back = run.findIndex((p) => p.vx < 0)
    expect(back).toBeGreaterThan(0)
    expect(run[back]!.x).toBeLessThan(b.maxX)
    expect(run[back]!.x).toBeGreaterThan(300)
    expect(run.at(-1)!.x).toBeLessThan(run[back]!.x)
  })
})

describe('6. usableBounds', () => {
  it('390 x 844, insets 47/0/34/0, a 48 px bar', () => {
    expect(usableBounds(PHONE, NOTCH, 0, BAR)).toEqual({ minX: 8, minY: 47 + 48 + 8, maxX: 390 - 8 - 48, maxY: 844 - 34 - 8 - 48 })
  })
  it('the keyboard (300) wins over the inset (34)', () => {
    expect(usableBounds(PHONE, NOTCH, 300, BAR)!.maxY).toBe(844 - 300 - 8 - 48)
  })
  it('a composer adds to the bottom', () => {
    expect(usableBounds(PHONE, NOTCH, 0, { ...BAR, bottom: 60 })!.maxY).toBe(844 - 34 - 60 - 8 - 48)
    expect(usableBounds(PHONE, NOTCH, 300, { ...BAR, bottom: 60 })!.maxY).toBe(844 - 300 - 60 - 8 - 48)
  })
  it('the side chat takes 448 off the right', () => {
    expect(usableBounds({ w: 1360, h: 900 }, { top: 0, right: 0, bottom: 0, left: 0 }, 0, { top: 48, bottom: 0, right: 448 })!.maxX).toBe(1360 - 448 - 8 - 48)
  })
  it('null when lower than 64 px', () => {
    expect(usableBounds({ w: 844, h: 390 }, { top: 0, right: 47, bottom: 21, left: 47 }, 300, BAR)).toBeNull()
    expect(usableBounds({ w: 390, h: 47 + 48 + 34 + 63 }, NOTCH, 0, BAR)).toBeNull()
    expect(usableBounds({ w: 390, h: 47 + 48 + 34 + 64 }, NOTCH, 0, BAR)).not.toBeNull()
  })
})

describe('7. toFraction / fromFraction', () => {
  const portrait = usableBounds(PHONE, NOTCH, 0, BAR)!
  const landscape = usableBounds({ w: 844, h: 390 }, { top: 0, right: 47, bottom: 21, left: 47 }, 0, BAR)!
  it('round trip', () => {
    const p = { x: 123, y: 456 }
    const back = fromFraction(toFraction(p, portrait), portrait)
    expect(back.x).toBeCloseTo(p.x, 9)
    expect(back.y).toBeCloseTo(p.y, 9)
  })
  it('a portrait place maps into landscape bounds, inside them', () => {
    for (const p of [{ x: portrait.minX, y: portrait.minY }, { x: portrait.maxX, y: portrait.maxY }, { x: 200, y: 600 }]) {
      const q = fromFraction(toFraction(p, portrait), landscape)
      expect(q.x).toBeGreaterThanOrEqual(landscape.minX)
      expect(q.x).toBeLessThanOrEqual(landscape.maxX)
      expect(q.y).toBeGreaterThanOrEqual(landscape.minY)
      expect(q.y).toBeLessThanOrEqual(landscape.maxY)
    }
    const br = fromFraction(toFraction({ x: portrait.maxX, y: portrait.maxY }, portrait), landscape)
    expect(br).toEqual({ x: landscape.maxX, y: landscape.maxY })
  })
  it('fractions below 0 or above 1 are clamped', () => {
    expect(fromFraction({ fx: -0.5, fy: 1.7 }, portrait)).toEqual({ x: portrait.minX, y: portrait.maxY })
    expect(toFraction({ x: -100, y: 5000 }, portrait)).toEqual({ fx: 0, fy: 1 })
  })
  it('an axis without travel', () => {
    const flat: Bounds = { minX: 10, minY: 20, maxX: 10, maxY: 300 }
    expect(toFraction({ x: 10, y: 160 }, flat)).toEqual({ fx: 0, fy: 0.5 })
    expect(fromFraction({ fx: 0.8, fy: 0 }, flat)).toEqual({ x: 10, y: 20 })
  })
})

describe('8. parseStored', () => {
  it('a good value', () => {
    expect(parseStored('{"fx":0.25,"fy":1}')).toEqual({ fx: 0.25, fy: 1 })
    expect(parseStored(serialize({ fx: 0.123456, fy: 0 }))).toEqual({ fx: 0.1235, fy: 0 })
  })
  it('missing, broken, NaN or out of range: null (the default)', () => {
    for (const bad of [null, undefined, '', '{', 'null', '[]', '"x"', '{"fx":0.5}', '{"fx":"0.5","fy":0.5}', '{"fx":NaN,"fy":0}', '{"fx":-0.1,"fy":0.5}', '{"fx":0.5,"fy":1.01}', '{"fx":1e999,"fy":0}']) {
      expect(parseStored(bad)).toBeNull()
    }
  })
})

describe('9. nudge', () => {
  const b = usableBounds(PHONE, NOTCH, 0, BAR)!
  const p = { x: 200, y: 400 }
  it('24 and 96 px steps', () => {
    expect(nudge(p, 'ArrowLeft', false, b)).toEqual({ x: 176, y: 400 })
    expect(nudge(p, 'ArrowRight', true, b)).toEqual({ x: 296, y: 400 })
    expect(nudge(p, 'ArrowUp', false, b)).toEqual({ x: 200, y: 376 })
    expect(nudge(p, 'ArrowDown', true, b)).toEqual({ x: 200, y: 496 })
    expect(nudge(p, 'a', false, b)).toBeNull()
  })
  it('stops at the bounds', () => {
    expect(nudge({ x: b.minX + 5, y: b.minY + 5 }, 'ArrowLeft', true, b)).toEqual({ x: b.minX, y: b.minY + 5 })
    expect(nudge({ x: b.maxX, y: b.maxY }, 'ArrowDown', false, b)).toEqual({ x: b.maxX, y: b.maxY })
  })
  it('Home gives the default: bottom-right, 20 px in', () => {
    const d = nudge(p, 'Home', false, b)
    expect(d).toEqual(defaultPosition(b))
    expect(d).toEqual(clamp({ x: 390 - 20 - 48, y: 844 - 34 - 20 - 48 }, b))
  })
})
