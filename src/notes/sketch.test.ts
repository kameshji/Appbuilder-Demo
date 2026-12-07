/**
 * The marker shapes of the notes graph (sketch.ts): the same seed draws the same scribble, and the shapes stay near
 * the circle or line they stand for.
 */
import { describe, expect, it } from 'vitest'
import { bowOf, markerLine, seeded, wobblyCircle } from './sketch'

const points = (d: string) => [...d.matchAll(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]) }))

describe('marker shapes', () => {
  it('a seed always draws the same; another seed draws another', () => {
    expect(wobblyCircle(10, 'a')).toBe(wobblyCircle(10, 'a'))
    expect(wobblyCircle(10, 'a')).not.toBe(wobblyCircle(10, 'b'))
    const r = seeded('x')
    const v = [r(), r(), r()]
    expect(v.every((n) => n >= 0 && n < 1)).toBe(true)
    expect(new Set(v).size).toBe(3)
  })
  it('a circle wanders a little from its radius; a filled one is closed', () => {
    for (const seed of ['n1', 'n2', 'n3']) {
      // the curve's end points (not its handles) stay within the wobble
      const ends = points(wobblyCircle(10, seed, { wobble: 0.1 })).filter((_, i) => i === 0 || i % 3 === 0)
      for (const p of ends) expect(Math.hypot(p.x, p.y)).toBeGreaterThan(8.9)
      for (const p of ends) expect(Math.hypot(p.x, p.y)).toBeLessThan(11.1)
    }
    expect(wobblyCircle(10, 'n', { closed: true }).endsWith(' Z')).toBe(true)
  })
  it('a line runs from a to b and bows by a small share of its length', () => {
    const d = markerLine(0, 0, 100, 0, 0.05)
    expect(d).toBe('M0 0 Q50 5 100 0')
    for (const s of ['e1', 'e2', 'e3']) expect(Math.abs(bowOf(s).bow)).toBeLessThanOrEqual(0.07)
  })
})
