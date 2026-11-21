import { describe, expect, it } from 'vitest'
import { parseRoute, routeToHash } from '@/router'
import { MODULES, modeOfRoute, moduleByKey, modulesFor } from '../modules'
import { settingsSections } from '../Settings'
import { PERSONAL_HIDDEN, personalNav } from './nav'

const keys = (e: 'hero' | 'superhero') => personalNav(e).flatMap((g) => g.items.map((i) => i.key))

describe('Appbuilder Personal navigation', () => {
  it('is one list for one person: work, build, this device', () => {
    expect(personalNav('hero').map((g) => g.key)).toEqual(['work', 'build', 'device'])
    expect(keys('hero')).toEqual([
      'home', 'tasks', 'notes', 'whiteboard', 'clipboard', 'browser', 'assistant', 'social',
      'apps', 'tables', 'datamodel', 'flows', 'dashboards', 'printtemplates', 'templates',
      'phonesync', 'backups',
    ])
  })
  it('Hero lists no cloud entry; Super Hero does', () => {
    expect(keys('hero')).not.toContain('cloud')
    expect(keys('superhero')).toContain('cloud')
    expect(keys('superhero').filter((k) => k !== 'cloud')).toEqual(keys('hero'))
  })
  it('lists nothing made for several people', () => {
    for (const e of ['hero', 'superhero'] as const) for (const k of PERSONAL_HIDDEN) expect(keys(e), k).not.toContain(k)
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
})
