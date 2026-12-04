import { describe, expect, it } from 'vitest'
import {
  DEAD_ZONE, HOLD_IDLE, HOLD_MS, MAX_ITEMS, arrowDelta, followAnchor, holdStep, indexFromVector, itemAngle, moveItem, normalizeRing, stepIndex,
  type HoldEvent, type HoldState,
} from './logic'

describe('the ring: pointer direction to item', () => {
  it('points at every item along its own angle, for 2 to 8 items, however far away', () => {
    for (let n = 2; n <= 8; n++) {
      for (let i = 0; i < n; i++) {
        const a = itemAngle(i, n)
        for (const r of [DEAD_ZONE + 1, 60, 400, 5000]) expect(indexFromVector(Math.cos(a) * r, Math.sin(a) * r, n)).toBe(i)
      }
    }
  })
  it('item 0 is at the top and the others go clockwise', () => {
    expect(indexFromVector(0, -50, 4)).toBe(0)
    expect(indexFromVector(50, 0, 4)).toBe(1)
    expect(indexFromVector(0, 50, 4)).toBe(2)
    expect(indexFromVector(-50, 0, 4)).toBe(3)
    expect(indexFromVector(0, -50, 2)).toBe(0)
    expect(indexFromVector(0, 50, 2)).toBe(1)
  })
  it('splits the ring halfway between neighbours', () => {
    const n = 8
    const step = (2 * Math.PI) / n
    for (let i = 0; i < n; i++) {
      const a = itemAngle(i, n)
      const before = a - step / 2 + 0.01
      const after = a + step / 2 - 0.01
      expect(indexFromVector(Math.cos(before) * 100, Math.sin(before) * 100, n)).toBe(i)
      expect(indexFromVector(Math.cos(after) * 100, Math.sin(after) * 100, n)).toBe(i)
    }
  })
  it('chooses nothing in the dead zone, for an empty ring or a broken vector', () => {
    expect(indexFromVector(0, 0, 8)).toBe(-1)
    expect(indexFromVector(DEAD_ZONE - 1, 0, 8)).toBe(-1)
    expect(indexFromVector(5, 5, 3, 10)).toBe(-1)
    expect(indexFromVector(100, 0, 0)).toBe(-1)
    expect(indexFromVector(Number.NaN, 0, 4)).toBe(-1)
  })
  it('a ring of one item: any direction outside the dead zone', () => {
    expect(indexFromVector(-80, 30, 1)).toBe(0)
  })
  it('the reference point follows a pointer that goes past the leash', () => {
    expect(followAnchor({ x: 0, y: 0 }, { x: 50, y: 0 }, 100)).toEqual({ x: 0, y: 0 })
    expect(followAnchor({ x: 0, y: 0 }, { x: 300, y: 0 }, 100)).toEqual({ x: 200, y: 0 })
    // far to the right, then a small move up: the direction is now mostly up
    const anchor = followAnchor({ x: 0, y: 0 }, { x: 300, y: 0 }, 100)
    const dx = 300 - anchor.x
    expect(indexFromVector(dx - 100, -60, 4)).toBe(0)
  })
})

describe('the ring: arrow keys', () => {
  it('steps around and wraps', () => {
    expect(stepIndex(0, 1, 5)).toBe(1)
    expect(stepIndex(4, 1, 5)).toBe(0)
    expect(stepIndex(0, -1, 5)).toBe(4)
    expect(stepIndex(2, -1, 5)).toBe(1)
  })
  it('from nothing highlighted, the first step lands on the top or the last item', () => {
    expect(stepIndex(-1, 1, 6)).toBe(0)
    expect(stepIndex(-1, -1, 6)).toBe(5)
    expect(stepIndex(-1, 1, 0)).toBe(-1)
  })
  it('maps the arrows', () => {
    expect(arrowDelta('ArrowRight')).toBe(1)
    expect(arrowDelta('ArrowDown')).toBe(1)
    expect(arrowDelta('ArrowLeft')).toBe(-1)
    expect(arrowDelta('ArrowUp')).toBe(-1)
    expect(arrowDelta('a')).toBe(0)
  })
})

describe('the hold of the Alt key', () => {
  const run = (events: HoldEvent[]) => {
    let s: HoldState = HOLD_IDLE
    const effects: string[] = []
    for (const e of events) {
      const r = holdStep(s, e)
      s = r.state
      if (r.effect !== 'none') effects.push(r.effect)
    }
    return { state: s, effects }
  }
  it('a tap does nothing', () => {
    const r = run([{ type: 'altDown', at: 0 }, { type: 'tick', at: 100 }, { type: 'altUp' }, { type: 'tick', at: 400 }])
    expect(r.effects).toEqual([])
    expect(r.state.phase).toBe('idle')
  })
  it('a hold opens, releasing runs', () => {
    const r = run([{ type: 'altDown', at: 0 }, { type: 'tick', at: HOLD_MS - 1 }, { type: 'tick', at: HOLD_MS }, { type: 'altUp' }])
    expect(r.effects).toEqual(['open', 'run'])
    expect(r.state.phase).toBe('idle')
  })
  it('Alt with another key, a mouse button or another modifier is left alone', () => {
    expect(run([{ type: 'altDown', at: 0 }, { type: 'otherKey' }, { type: 'tick', at: 1000 }]).effects).toEqual([])
    expect(run([{ type: 'altDown', at: 0 }, { type: 'pointerDown' }, { type: 'tick', at: 1000 }]).effects).toEqual([])
    expect(run([{ type: 'altDown', at: 0, otherModifiers: true }, { type: 'tick', at: 1000 }]).effects).toEqual([])
    expect(run([{ type: 'altDown', at: 0 }, { type: 'altDown', at: 50, otherModifiers: true }, { type: 'tick', at: 1000 }]).effects).toEqual([])
  })
  it('key repeat does not restart or start a hold', () => {
    expect(run([{ type: 'altDown', at: 0, repeat: true }, { type: 'tick', at: 1000 }]).effects).toEqual([])
    const r = run([{ type: 'altDown', at: 0 }, { type: 'altDown', at: 150, repeat: true }, { type: 'tick', at: HOLD_MS }])
    expect(r.effects).toEqual(['open'])
  })
  it('the window losing focus cancels, before and after opening', () => {
    expect(run([{ type: 'altDown', at: 0 }, { type: 'blur' }, { type: 'tick', at: 1000 }]).effects).toEqual([])
    const r = run([{ type: 'altDown', at: 0 }, { type: 'tick', at: 300 }, { type: 'blur' }, { type: 'altUp' }])
    expect(r.effects).toEqual(['open', 'cancel'])
  })
  it('Esc cancels and the release after it runs nothing', () => {
    const r = run([{ type: 'altDown', at: 0 }, { type: 'tick', at: 300 }, { type: 'escape' }, { type: 'altUp' }])
    expect(r.effects).toEqual(['open', 'cancel'])
  })
  it('while open, other keys and clicks keep it open', () => {
    const r = run([{ type: 'altDown', at: 0 }, { type: 'tick', at: 300 }, { type: 'otherKey' }, { type: 'pointerDown' }, { type: 'tick', at: 900 }])
    expect(r.effects).toEqual(['open'])
    expect(r.state.phase).toBe('open')
  })
})

describe('the saved choice', () => {
  const known = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']
  const fallback = ['a', 'b', 'c']
  it('drops unknown ids, repeats and non-strings, keeps the order', () => {
    expect(normalizeRing(['c', 'x', 'a', 'c', 3, null, 'b'], known, fallback)).toEqual(['c', 'a', 'b'])
  })
  it('keeps at most 8', () => {
    expect(normalizeRing(known, known, fallback)).toHaveLength(MAX_ITEMS)
    expect(normalizeRing(known, known, fallback)).toEqual(known.slice(0, 8))
  })
  it('gives the default when empty or broken', () => {
    expect(normalizeRing([], known, fallback)).toEqual(fallback)
    expect(normalizeRing(['zz'], known, fallback)).toEqual(fallback)
    expect(normalizeRing('a,b', known, fallback)).toEqual(fallback)
    expect(normalizeRing(null, known, fallback)).toEqual(fallback)
  })
  it('moves an item', () => {
    expect(moveItem(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a'])
    expect(moveItem(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'c', 'b'])
    expect(moveItem(['a', 'b', 'c'], 5, 1)).toEqual(['a', 'b', 'c'])
  })
})
