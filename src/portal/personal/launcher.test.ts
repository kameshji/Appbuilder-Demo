/**
 * The header's app launcher (launcher.ts): which three shortcuts the tray shows, from use on this device.
 */
import { describe, expect, it } from 'vitest'
import { LAUNCH_APPS, inLauncher, topApps, withUse, type AppUses } from './launcher'

const DAY = 86_400_000
const keys = (u: AppUses, now: number) => topApps(u, now).map((a) => a.key)

describe('the app launcher: most used and recent first', () => {
  it('the eight shortcuts of the grid, and with no use yet Chat, Mail, Tasks', () => {
    expect(LAUNCH_APPS.map((a) => a.label)).toEqual(['Chat', 'Mail', 'Tasks', 'Calendar', 'Notes', 'Whiteboard', 'Browser', 'Clipboard'])
    expect(keys({}, 0)).toEqual(['assistant', 'mail', 'tasks'])
  })
  it('opening a page counts; other pages are not counted', () => {
    let u: AppUses = {}
    u = withUse(u, 'browser', 1000)
    u = withUse(u, 'home', 1000)
    u = withUse(u, 'tables', 1000)
    expect(Object.keys(u)).toEqual(['browser'])
    expect(keys(u, 2000)).toEqual(['browser', 'assistant', 'mail'])
  })
  it('more use wins; use long ago counts less than use today', () => {
    let u: AppUses = {}
    for (let i = 0; i < 4; i++) u = withUse(u, 'notes', 0)
    u = withUse(u, 'clipboard', 0)
    u = withUse(u, 'whiteboards', 0)
    const now = 1000
    // a tie at the same moment: the grid's order (Whiteboard before Clipboard)
    expect(keys(u, now)).toEqual(['notes', 'whiteboards', 'clipboard'])
    // four uses three weeks ago weigh 0.5, under two uses today
    const later = 21 * DAY
    u = withUse(withUse(u, 'tasks', later), 'tasks', later)
    expect(keys(u, later)[0]).toBe('tasks')
  })
  it('the menu leaves out what the launcher opens; Today and Mail stay', () => {
    expect(['assistant', 'tasks', 'calendar', 'notes', 'whiteboards', 'clipboard', 'browser'].every(inLauncher)).toBe(true)
    expect(['home', 'apps', 'community', 'mailboxes'].some(inLauncher)).toBe(false)
    // Mail is still a shortcut in the launcher too
    expect(LAUNCH_APPS.some((a) => a.key === 'mail')).toBe(true)
  })
  it('a tie goes to the most recent', () => {
    let u: AppUses = {}
    u = withUse(u, 'mail', 1000)
    u = withUse(u, 'browser', 1000 + 1)
    expect(keys(u, 1000 + 1).slice(0, 2)).toEqual(['browser', 'mail'])
  })
})
