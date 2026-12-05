import { describe, expect, it } from 'vitest'
import { PULL, STRIKER, aimPath, pullToShot, step, zoneAt, type Bounds, type SlideState } from './striker'

const BOX = { left: 100, top: 100, width: 48, height: 48 }
const B: Bounds = { minX: 8, minY: 64, maxX: 334, maxY: 780 }
const OPEN: Bounds = { minX: -1e6, minY: -1e6, maxX: 1e6, maxY: 1e6 }
const speed = (s: { vx: number; vy: number }) => Math.hypot(s.vx, s.vy)

describe('10. zoneAt: the border ring and the middle', () => {
  it('mouse: the middle is the body; 6 px in to 8 px out is the ring; further out is nothing', () => {
    expect(zoneAt(124, 124, BOX, 'mouse')).toBe('body')
    expect(zoneAt(107, 124, BOX, 'mouse')).toBe('body')
    expect(zoneAt(105, 124, BOX, 'mouse')).toBe('ring')
    expect(zoneAt(100, 124, BOX, 'mouse')).toBe('ring')
    expect(zoneAt(93, 124, BOX, 'mouse')).toBe('ring')
    expect(zoneAt(91, 124, BOX, 'mouse')).toBe('none')
    expect(zoneAt(124, 155, BOX, 'mouse')).toBe('ring')
  })
  it('a finger gets a wider ring: 10 px in and 14 px out', () => {
    expect(zoneAt(109, 124, BOX, 'touch')).toBe('ring')
    expect(zoneAt(111, 124, BOX, 'touch')).toBe('body')
    expect(zoneAt(87, 124, BOX, 'touch')).toBe('ring')
    expect(zoneAt(85, 124, BOX, 'touch')).toBe('none')
    expect(zoneAt(109, 124, BOX, 'pen')).toBe('ring')
  })
  it('outside a corner the distance is to the corner', () => {
    // 8 px out on both axes: 11.3 px from the corner
    expect(zoneAt(92, 92, BOX, 'mouse')).toBe('none')
    expect(zoneAt(92, 92, BOX, 'touch')).toBe('ring')
    expect(zoneAt(95, 95, BOX, 'mouse')).toBe('ring')
  })
  it('the middle of a finger ring is still big enough to drag and tap (28 x 28 px)', () => {
    expect(zoneAt(111, 111, BOX, 'touch')).toBe('body')
    expect(zoneAt(137, 137, BOX, 'touch')).toBe('body')
  })
})

describe('11. pullToShot: further back, more force, the other way', () => {
  it('a pull shorter than MIN_PULL is no shot', () => {
    expect(pullToShot(0, 0)).toBeNull()
    expect(pullToShot(PULL.MIN_PULL - 0.5, 0)).toBeNull()
    expect(pullToShot(Number.NaN, 0)).toBeNull()
  })
  it('the shortest pull gives MIN_SHOT, the longest MAX_SHOT, evenly between', () => {
    expect(speed(pullToShot(PULL.MIN_PULL, 0)!)).toBeCloseTo(PULL.MIN_SHOT, 6)
    expect(speed(pullToShot(PULL.MAX_PULL, 0)!)).toBeCloseTo(PULL.MAX_SHOT, 6)
    const mid = (PULL.MIN_PULL + PULL.MAX_PULL) / 2
    expect(speed(pullToShot(mid, 0)!)).toBeCloseTo((PULL.MIN_SHOT + PULL.MAX_SHOT) / 2, 6)
    expect(pullToShot(mid, 0)!.power).toBeCloseTo(0.5, 6)
  })
  it('the force grows with the pull and is capped past MAX_PULL', () => {
    const lens = [12, 30, 60, 100, 159]
    const speeds = lens.map((l) => speed(pullToShot(l, 0)!))
    for (let i = 1; i < speeds.length; i++) expect(speeds[i]!).toBeGreaterThan(speeds[i - 1]!)
    const far = pullToShot(0, 400)!
    expect(speed(far)).toBeCloseTo(STRIKER.MAX_SPEED, 6)
    expect(far.pull).toBe(PULL.MAX_PULL)
    expect(far.power).toBe(1)
  })
  it('the button goes opposite to the pull, in the same line', () => {
    const down = pullToShot(0, 50)!
    expect(down.vy).toBeLessThan(0)
    expect(Math.abs(down.vx)).toBeLessThan(1e-9)
    const s = pullToShot(30, -40)! // pulled right and up: goes left and down
    expect(s.vx).toBeLessThan(0)
    expect(s.vy).toBeGreaterThan(0)
    expect(s.vy / s.vx).toBeCloseTo(-40 / 30, 9)
  })
})

describe('12. aimPath: the line is the path the slide will take', () => {
  it('starts where the button is and, with no edge, ends v / FRICTION away', () => {
    const a = aimPath({ x: 0, y: 0 }, { vx: 1000, vy: 0 }, OPEN)
    expect(a.points[0]).toEqual({ x: 0, y: 0 })
    expect(a.rest.x).toBeCloseTo(1000 / STRIKER.FRICTION, 0)
    expect(a.bounces).toEqual([])
  })
  it('the slide stepped at real frame times stops where the line ends (within 2 px)', () => {
    const p = { x: 200, y: 500 }
    const v = { vx: -2600, vy: -1500 }
    const a = aimPath(p, v, B)
    for (const dt of [8, 16.7, 32]) {
      let s: SlideState & { done?: boolean } = { ...p, ...v, t: 0 }
      for (let i = 0; i < 2000 && !s.done; i++) s = step(s, dt, B)
      expect(Math.abs(s.x - a.rest.x)).toBeLessThan(2)
      expect(Math.abs(s.y - a.rest.y)).toBeLessThan(2)
    }
  })
  it('marks the bounce off an edge, at the edge, and the line turns there', () => {
    const a = aimPath({ x: 200, y: 400 }, { vx: 3000, vy: 0 }, B)
    expect(a.bounces.length).toBeGreaterThanOrEqual(1)
    const i = a.bounces[0]!
    expect(a.points[i]!.x).toBeGreaterThan(B.maxX - 50)
    expect(a.rest.x).toBeLessThan(a.points[i]!.x)
  })
  it('every point is inside the bounds, also from a corner and at full force', () => {
    for (const [x, y, vx, vy] of [[8, 64, -4000, -4000], [334, 780, 2800, 2800], [170, 400, 4000, 1200], [170, 400, -500, 3900]] as const) {
      const a = aimPath({ x, y }, { vx, vy }, B)
      for (const q of a.points) {
        expect(q.x).toBeGreaterThanOrEqual(B.minX)
        expect(q.x).toBeLessThanOrEqual(B.maxX)
        expect(q.y).toBeGreaterThanOrEqual(B.minY)
        expect(q.y).toBeLessThanOrEqual(B.maxY)
      }
    }
  })
  it('no speed: it stays where it is', () => {
    const a = aimPath({ x: 100, y: 100 }, { vx: 0, vy: 0 }, B)
    expect(a.rest).toEqual({ x: 100, y: 100 })
    expect(a.points.length).toBeLessThanOrEqual(2)
  })
})
