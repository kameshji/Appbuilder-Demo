import { describe, expect, it } from 'vitest'
import { parseRoute, routeToHash } from '@/router'
import { MODULES, modeOfRoute, moduleByKey, modulesFor } from '../modules'
import { settingsSections } from '../Settings'
import { limitText, updatesText } from './api'
import { PERSONAL_HIDDEN, personalNav } from './nav'

const keys = (e: 'free' | 'hero' | 'superhero') => personalNav(e).flatMap((g) => g.items.map((i) => i.key))

describe('Appbuilder Personal navigation', () => {
  it('is one list for one person: work, build, this device', () => {
    expect(personalNav('free').map((g) => g.key)).toEqual(['work', 'build', 'device'])
    expect(keys('free')).toEqual([
      'home', 'tasks', 'notes', 'whiteboard', 'clipboard', 'browser', 'assistant', 'social',
      'apps', 'tables', 'datamodel', 'flows', 'dashboards', 'printtemplates', 'templates',
      'phonesync', 'backups',
    ])
  })
  it('Free lists no cloud entry; Hero and Super Hero do, and are otherwise the same list', () => {
    expect(keys('free')).not.toContain('cloud')
    expect(keys('hero')).toContain('cloud')
    expect(keys('superhero')).toEqual(keys('hero'))
    expect(keys('hero').filter((k) => k !== 'cloud')).toEqual(keys('free'))
  })
  it('lists nothing made for several people', () => {
    for (const e of ['free', 'hero', 'superhero'] as const) for (const k of PERSONAL_HIDDEN) expect(keys(e), k).not.toContain(k)
  })
  it('every entry opens a real route, and planned ones a placeholder page that exists', () => {
    const all = personalNav('superhero').flatMap((g) => g.items)
    expect(new Set(all.map((i) => i.key)).size).toBe(all.length)
    for (const i of all) {
      // the route survives the address bar
      expect(parseRoute(routeToHash(i.route)), i.key).toEqual(i.route)
      if (i.soon) {
        expect(moduleByKey(i.key), i.key).toMatchObject({ status: 'soon', product: 'personal' })
        expect(i.label).toBe(moduleByKey(i.key)!.label)
        expect(i.active).toBe(`soon-${i.key}`)
      }
    }
    // flows are called Automations here
    expect(all.find((i) => i.key === 'flows')!.label).toBe('Automations')
  })
  it('the Personal modules stay out of the suite menus and keep the current mode', () => {
    const personal = MODULES.filter((m) => m.product === 'personal').map((m) => m.key)
    expect(personal).toEqual(['whiteboard', 'clipboard', 'browser', 'assistant', 'social', 'phonesync', 'cloud'])
    for (const mode of ['dev', 'user'] as const) {
      for (const k of personal) {
        expect(modulesFor(mode).map((m) => m.key), k).not.toContain(k)
        expect(modeOfRoute({ page: 'soon', id: k }, mode), k).toBe(mode)
      }
    }
  })
  it('Settings: the Edition section only in Personal, and no Chat section there', () => {
    const admin = { isAdmin: true, isMaker: true }
    expect(settingsSections(admin)).not.toContain('edition')
    expect(settingsSections(admin)).toContain('chat')
    expect(settingsSections(admin, true)).toContain('edition')
    expect(settingsSections(admin, true)).not.toContain('chat')
    expect(settingsSections(admin, true).filter((s) => s !== 'edition')).toEqual(settingsSections(admin).filter((s) => s !== 'chat'))
  })
  it('what the Edition page says about limits and updates', () => {
    expect(limitText(5, 'tables')).toBe('5 tables')
    expect(limitText(null, 'tables')).toBe('No limit')
    expect(updatesText({ edition: 'superhero', updatesUntil: null, updatesForLife: true })).toBe('Updates for life.')
    expect(updatesText({ edition: 'hero', updatesUntil: '2028-11-21T00:00:00.000Z', updatesForLife: false })).toBe('Updates until 2028-11-21.')
    expect(updatesText({ edition: 'hero', updatesUntil: null, updatesForLife: false })).toMatch(/2 years/)
    expect(updatesText({ edition: 'free', updatesUntil: null, updatesForLife: false })).toMatch(/after the Hero and Super Hero/)
  })
})
