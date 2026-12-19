import { describe, expect, it } from 'vitest'
import { ARC_RADIUS, DEAD_ZONE_PX, arcActions, arcAngles, arcPoint, columnOf, phoneTabIndex, pickAction, stepAction, strikerLit } from './phoneBar'

describe('phone bar tabs', () => {
  it('lights the tab of the page in view', () => {
    expect(phoneTabIndex('home')).toBe(0)
    expect(phoneTabIndex('u')).toBe(1)
    expect(phoneTabIndex('apps')).toBe(1)
    expect(phoneTabIndex('community')).toBe(2)
    expect(phoneTabIndex('tasks')).toBe(3)
  })
  it('lights nothing for other pages, and Apps for a running app', () => {
    expect(phoneTabIndex('notes')).toBe(-1)
    expect(phoneTabIndex('assistant')).toBe(-1)
    expect(phoneTabIndex('notes', true)).toBe(1)
  })
  it('keeps the middle column for the Striker', () => {
    expect([0, 1, 2, 3].map(columnOf)).toEqual([0, 1, 3, 4])
  })
  it('lights the Striker on the chat', () => {
    expect(strikerLit('assistant')).toBe(true)
    expect(strikerLit('home')).toBe(false)
  })
})

describe('the Striker arc', () => {
  it('spreads the actions from left to right over the top', () => {
    const a = arcAngles(5)
    expect(a).toHaveLength(5)
    expect(a[0]).toBeGreaterThan(a[4]!)
    expect(a[2]).toBeCloseTo(Math.PI / 2)
    expect(arcAngles(1)).toEqual([Math.PI / 2])
    expect(arcAngles(0)).toEqual([])
  })
  it('places them above the Striker, the first on the left', () => {
    const [first, , mid, , last] = arcAngles(5).map((t) => arcPoint(t))
    expect(first!.x).toBeLessThan(0)
    expect(last!.x).toBeGreaterThan(0)
    expect(mid!.x).toBe(0)
    expect(mid!.y).toBe(-ARC_RADIUS)
    for (const p of [first!, last!]) expect(p.y).toBeLessThan(0)
  })
  it('picks the action in the finger\'s direction', () => {
    expect(pickAction(0, -80, 5)).toBe(2)
    expect(pickAction(-80, -20, 5)).toBe(0)
    expect(pickAction(80, -20, 5)).toBe(4)
    expect(pickAction(-50, -60, 5)).toBe(1)
    expect(pickAction(50, -60, 5)).toBe(3)
  })
  it('picks nothing near the Striker or below it', () => {
    expect(pickAction(5, -5, 5)).toBe(-1)
    expect(pickAction(0, -(DEAD_ZONE_PX - 1), 5)).toBe(-1)
    expect(pickAction(0, 60, 5)).toBe(-1)
    expect(pickAction(0, -80, 0)).toBe(-1)
  })
  it('moves along the arc with the arrow keys, wrapping at the ends', () => {
    expect(stepAction(-1, 'ArrowRight', 5)).toBe(0)
    expect(stepAction(4, 'ArrowRight', 5)).toBe(0)
    expect(stepAction(0, 'ArrowLeft', 5)).toBe(4)
    expect(stepAction(2, 'ArrowLeft', 5)).toBe(1)
    expect(stepAction(2, 'Enter', 5)).toBe(2)
  })
  it('offers no bill on a phone session', () => {
    expect(arcActions(true)).not.toContain('new-bill')
    expect(arcActions(false)).toContain('new-bill')
    expect(arcActions(true)).toHaveLength(5)
  })
})
