import { describe, expect, it } from 'vitest'
import { bridgeShape } from './bridge'
import { usableBounds } from '@/phone/striker'

const nums = (d: string) => (d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number)

describe('the liquid bridge from the chat to the striker', () => {
  const base = { wall: 400, top: 48, bottom: 860, r: 29 }
  it('a closed outline from the chat edge round the drop and back; only finite numbers', () => {
    const b = bridgeShape({ ...base, c: { x: 600, y: 400 } })!
    expect(b.fill.startsWith('M 398 ')).toBe(true)
    expect(b.fill.endsWith('Z')).toBe(true)
    expect(b.fill).toContain('A 29 29 0 1 1')
    expect(nums(b.fill).every(Number.isFinite)).toBe(true)
    // the sides only: no line along the chat's edge
    expect(b.edges).not.toContain('Z')
    expect(b.from).toEqual({ x: 400, y: 400 })
  })
  it('the neck thins as the striker goes away, down to a thread; it breathes a little', () => {
    const near = bridgeShape({ ...base, c: { x: 470, y: 400 } })!.neck
    const mid = bridgeShape({ ...base, c: { x: 800, y: 400 } })!.neck
    const far = bridgeShape({ ...base, c: { x: 2400, y: 400 } })!.neck
    expect(near).toBeGreaterThan(mid)
    expect(mid).toBeGreaterThan(far)
    expect(far).toBe(2.5)
    const still = bridgeShape({ ...base, c: { x: 800, y: 400 } })!.neck
    expect(bridgeShape({ ...base, c: { x: 800, y: 400 }, wobble: 1 })!.neck).toBeCloseTo(still * 1.08)
    expect(bridgeShape({ ...base, c: { x: 800, y: 400 }, wobble: 9 })!.neck).toBeCloseTo(still * 1.08)
  })
  it('the foot stays on the chat edge when the striker is above or below it', () => {
    expect(bridgeShape({ ...base, c: { x: 700, y: 10 } })!.from.y).toBeGreaterThan(48)
    expect(bridgeShape({ ...base, c: { x: 700, y: 2000 } })!.from.y).toBeLessThan(860)
  })
  it('nothing when the striker touches the chat or the edge is too short', () => {
    expect(bridgeShape({ ...base, c: { x: 420, y: 400 } })).toBeNull()
    expect(bridgeShape({ ...base, top: 100, bottom: 150, c: { x: 700, y: 120 } })).toBeNull()
  })
  it('the striker area starts right of the chat', () => {
    const b = usableBounds({ w: 1400, h: 860 }, { top: 0, right: 0, bottom: 0, left: 0 }, 0, { top: 48, bottom: 0, right: 0, left: 472 })!
    expect(b.minX).toBe(472 + 8)
    // a chat over the whole width (a phone): no room, the striker is hidden
    expect(usableBounds({ w: 390, h: 844 }, { top: 0, right: 0, bottom: 0, left: 0 }, 0, { top: 48, bottom: 0, right: 0, left: 390 })).toBeNull()
  })
})
