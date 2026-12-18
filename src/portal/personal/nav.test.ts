import { describe, expect, it } from 'vitest'
import { parseRoute, routeToHash } from '@/router'
import { MODULES, modeOfRoute, moduleByKey, modulesFor } from '../modules'
import { settingsSections } from '../Settings'
import { limitText, updatesText } from './api'
import { PERSONAL_HIDDEN, navIsActive, personalNav } from './nav'
import { inLauncher } from './launcher'
import { atLimit, boardAddress, countText } from './WhiteboardsPage'
import { areaRect, tabLabel } from './BrowserPage'
import { argLines, toolOutcome, usageText } from './AssistantPage'
import { codeText, fingerprintText, qrImage, secondsLeft } from './PhonePage'
import { codeDigits, readStoredDevice } from './PhoneConnect'
import { broughtItems, canCopy, clipCountText, clipDataAddress, sizeText } from './ClipboardPage'

const keys = (e: 'free' | 'hero' | 'superhero') => personalNav(e).flatMap((g) => g.items.map((i) => i.key))

describe('Appbuilder Personal navigation', () => {
  it('is one list for one person: work, build, people (the community), this device, help', () => {
    expect(personalNav('free').map((g) => g.key)).toEqual(['work', 'build', 'people', 'device', 'help'])
    expect(keys('free')).toEqual([
      'home', 'assistant', 'mailboxes', 'tasks', 'calendar', 'business', 'notes', 'whiteboards', 'clipboard', 'browser', 'socials',
      'apps', 'tables', 'datamodel', 'flows', 'connections', 'dashboards', 'templates', 'marketplace',
      'community',
      'phonesync', 'backups',
      'help',
    ])
  })
  it('Mail stays in the menu on a computer (not only in the header launcher), at both levels', () => {
    // what the shell shows from 768 px: the entries the launcher does not take over
    const desktop = (g: ReturnType<typeof personalNav>) => g.flatMap((x) => x.items).filter((i) => !inLauncher(i.key)).map((i) => i.label)
    expect(desktop(personalNav('free'))).toContain('Mail')
    expect(desktop(personalNav('hero', false, 'ask')).slice(0, 2)).toEqual(['Today', 'Mail'])
  })
  it('one Templates entry for app and print templates (one page with a pill bar)', () => {
    const tpl = personalNav('free').flatMap((g) => g.items).find((i) => i.key === 'templates')!
    expect(tpl.label).toBe('Templates')
    expect(navIsActive(tpl, 'templates')).toBe(true)
    expect(navIsActive(tpl, 'printtemplates')).toBe(true)
    expect(navIsActive(tpl, 'apps')).toBe(false)
  })
  it('the Ask level (AI first): Today, Chat, Mail, Tasks, Calendar, Business, Notes first; More and Build folded into one line each', () => {
    const ask = personalNav('hero', false, 'ask')
    expect(ask.map((g) => [g.key, !!g.folded])).toEqual([['work', false], ['more', true], ['build', true], ['people', false], ['device', false], ['help', false]])
    expect(ask[0]!.items.map((i) => i.label)).toEqual(['Today', 'Chat', 'Mail', 'Tasks', 'Calendar', 'Business', 'Notes'])
    expect(ask[1]!.items.map((i) => i.key)).toEqual(['whiteboards', 'clipboard', 'browser', 'socials'])
    // nothing is lost: the same entries as the Build level, only folded
    const flat = (g: ReturnType<typeof personalNav>) => g.flatMap((x) => x.items.map((i) => i.key)).sort()
    expect(flat(ask)).toEqual(flat(personalNav('hero')))
    expect(personalNav('hero').some((g) => g.folded)).toBe(false)
    // a paired phone is the same at both levels
    expect(personalNav('free', true, 'ask')).toEqual(personalNav('free', true))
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
    expect(personal).toEqual(['whiteboards', 'mailboxes', 'calendar', 'clipboard', 'browser', 'socials', 'assistant', 'phonesync', 'cloud'])
    for (const mode of ['dev', 'user'] as const) {
      for (const k of personal) {
        expect(modulesFor(mode).map((m) => m.key), k).not.toContain(k)
        if (moduleByKey(k)!.status === 'soon') expect(modeOfRoute({ page: 'soon', id: k }, mode), k).toBe(mode)
      }
    }
    // Whiteboards is built (P3): a page of its own, like Tasks and Notes
    expect(moduleByKey('whiteboards')).toMatchObject({ status: 'live', route: { page: 'u', id: 'whiteboards' } })
    // so is the Clipboard (P4)
    expect(moduleByKey('clipboard')).toMatchObject({ status: 'live', route: { page: 'u', id: 'clipboard' } })
    expect(personalNav('free').flatMap((g) => g.items).find((i) => i.key === 'clipboard')).toMatchObject({ route: { page: 'u', id: 'clipboard' }, active: 'clipboard' })
  })
  it('a paired phone (P7) lists what it can use and nothing that builds; the Phone page and the connect screen', () => {
    for (const e of ['free', 'hero', 'superhero'] as const) {
      const phone = personalNav(e, true)
      expect(phone.map((g) => g.key)).toEqual(['work', 'people', 'device'])
      expect(phone[0]!.items.map((i) => i.key)).toEqual(['home', 'assistant', 'tasks', 'notes', 'clipboard'])
      expect(phone[1]!.items.map((i) => i.key)).toEqual(['community'])
      // the Phone page of a phone links it to the computer (camera, microphone, speaker, location)
      expect(phone[2]!.items.map((i) => [i.key, i.label])).toEqual([['phonesync', 'Link to computer']])
      expect(phone[0]!.items.some((i) => i.soon)).toBe(false)
    }
    // nothing of the Build group, no whiteboards, no browser, no cloud, no backups
    const all = personalNav('superhero').flatMap((g) => g.items.map((i) => i.key))
    const phoneKeys = personalNav('superhero', true).flatMap((g) => g.items.map((i) => i.key))
    for (const k of ['apps', 'tables', 'datamodel', 'flows', 'dashboards', 'templates', 'backups', 'cloud', 'browser', 'whiteboards']) {
      expect(all, k).toContain(k)
      expect(phoneKeys, k).not.toContain(k)
    }
    expect(moduleByKey('phonesync')).toMatchObject({ status: 'live', label: 'Phone', route: { page: 'u', id: 'phonesync' } })
    expect(codeText('12345678')).toBe('1234 5678')
    expect(qrImage('<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>')).toBe('data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3Crect%2F%3E%3C%2Fsvg%3E')
    expect(fingerprintText('ab12cd34ef56ab78' + 'f'.repeat(48))).toBe('ab12 cd34 ef56 ab78')
    expect(secondsLeft('2026-11-21T10:02:00.000Z', Date.parse('2026-11-21T10:00:30.400Z'))).toBe(90)
    expect(secondsLeft('2026-11-21T10:02:00.000Z', Date.parse('2026-11-21T10:05:00.000Z'))).toBe(0)
    expect(codeDigits(' 1234 5678 ')).toBe('12345678')
    expect(codeDigits('1234-5678')).toBe('12345678')
    for (const v of ['', '1234567', '123456789', 'abcdefgh']) expect(codeDigits(v), v).toBe('')
    expect(readStoredDevice(JSON.stringify({ deviceId: 'dev_1', token: 'abd_x', name: 'P' }))).toEqual({ deviceId: 'dev_1', token: 'abd_x', name: 'P' })
    for (const v of [null, '', 'not json', '{}', JSON.stringify({ deviceId: 'x', token: 'abd_x' }), JSON.stringify({ deviceId: 'dev_1', token: 'other' }), '[]', 'null']) expect(readStoredDevice(v), String(v)).toBeNull()
  })
  it('the Assistant page (P6): live; today\'s usage; a tool call as lines a person can check before approving; what happened to it', () => {
    expect(moduleByKey('assistant')).toMatchObject({ status: 'live', route: { page: 'u', id: 'assistant' } })
    expect(usageText({ tokens: 0, cost: 0, calls: 0 })).toBe('0 tokens today')
    expect(usageText({ tokens: 1, cost: 0, calls: 1 })).toBe('1 token today')
    expect(usageText({ tokens: 12400, cost: 0, calls: 9 })).toBe('12,400 tokens today')
    expect(usageText({ tokens: 12400, cost: 0.00312, calls: 9 })).toBe('12,400 tokens today, cost 0.0031')
    expect(usageText({ tokens: 9_000_000, cost: 12.5, calls: 900 })).toBe('9,000,000 tokens today, cost 12.50')
    expect(argLines('{"subject":"Call the bank","due":"2026-12-01","n":3,"flag":true}')).toEqual(['subject: Call the bank', 'due: 2026-12-01', 'n: 3', 'flag: true'])
    expect(argLines('{"table":"Expenses","values":{"What":"Taxi","Amount":450}}')).toEqual(['table: Expenses', 'values.What: Taxi', 'values.Amount: 450'])
    expect(argLines('{}')).toEqual(['(no arguments)'])
    expect(argLines('{"list":[1,2]}')).toEqual(['list: [1,2]'])
    // what is not an object is shown as it came, never hidden
    expect(argLines('not json {')).toEqual(['not json {'])
    expect(argLines('[1]')).toEqual(['[1]'])
    expect(toolOutcome({ decision: 'waiting', outcome: 'waiting', note: '' })).toBe('Waiting for your answer')
    expect(toolOutcome({ decision: 'rejected', outcome: 'rejected', note: '' })).toBe('Rejected by you: nothing was changed')
    expect(toolOutcome({ decision: 'approved', outcome: 'ok', note: '' })).toBe('Done, approved by you')
    expect(toolOutcome({ decision: 'always', outcome: 'ok', note: '' })).toBe('Done (always allowed)')
    expect(toolOutcome({ decision: 'auto', outcome: 'ok', note: '' })).toBe('Done')
    expect(toolOutcome({ decision: 'auto', outcome: 'error', note: 'no such table' })).toBe('Did not work: no such table')
  })
  it('the Browser page (P5): live, one entry for web and social profiles; tab names; the page area', () => {
    expect(moduleByKey('browser')).toMatchObject({ status: 'live', route: { page: 'u', id: 'browser' } })
    expect(moduleByKey('social')).toBeUndefined()
    expect(tabLabel({ title: 'Example Domain', url: 'https://example.com/' })).toBe('Example Domain')
    expect(tabLabel({ title: '', url: 'https://example.com/a/b/' })).toBe('example.com/a/b')
    expect(tabLabel({ title: 'about:blank', url: '' })).toBe('New tab')
    expect(tabLabel({ title: '  ', url: '' })).toBe('New tab')
    expect(areaRect({ left: 240.4, top: 180.6, width: 1000.2, height: 600 })).toEqual({ x: 240, y: 181, width: 1000, height: 600 })
    expect(areaRect({ left: 0, top: 0, width: 49, height: 600 })).toBeNull()
    expect(areaRect({ left: 0, top: 0, width: 600, height: 10 })).toBeNull()
  })
  it('the Clipboard page: sizes, the count, what can be copied back, what a paste or drop brings', () => {
    expect([sizeText(0), sizeText(1), sizeText(1023), sizeText(1024), sizeText(1536), sizeText(1024 * 1024), sizeText(1.5 * 1024 * 1024), sizeText(25 * 1024 * 1024), sizeText(1024 ** 3)])
      .toEqual(['0 bytes', '1 byte', '1023 bytes', '1 KB', '2 KB', '1 MB', '1.5 MB', '25 MB', '1 GB'])
    expect(clipCountText(0, 0)).toBe('No clips yet')
    expect(clipCountText(1, 12 * 1024)).toBe('1 clip, 12 KB')
    expect(clipCountText(14, 3.2 * 1024 * 1024)).toBe('14 clips, 3.2 MB')
    // text everywhere; images only in the desktop window and only PNG and JPEG; files are downloaded
    expect([canCopy({ kind: 'text' }, false), canCopy({ kind: 'text' }, true)]).toEqual([true, true])
    expect([canCopy({ kind: 'image', mime: 'image/png' }, true), canCopy({ kind: 'image', mime: 'image/jpeg' }, true), canCopy({ kind: 'image', mime: 'image/gif' }, true), canCopy({ kind: 'image', mime: 'image/png' }, false)]).toEqual([true, true, false, false])
    expect([canCopy({ kind: 'file', mime: 'application/octet-stream' }, true), canCopy({ kind: 'file' }, false)]).toEqual([false, false])
    const f = new File(['x'], 'a.txt')
    expect(broughtItems({ files: [f], getData: () => 'ignored when there are files' })).toEqual({ files: [f], text: '' })
    expect(broughtItems({ files: [], getData: (t) => (t === 'text/plain' ? ' pasted text ' : '') })).toEqual({ files: [], text: ' pasted text ' })
    expect(broughtItems({ files: null, getData: () => '  \n ' })).toEqual({ files: [], text: '' })
    expect(broughtItems({ getData: () => { throw new Error('no data') } })).toEqual({ files: [], text: '' })
    expect(broughtItems(null)).toEqual({ files: [], text: '' })
    expect(clipDataAddress('clip_a b')).toBe('/api/v1/clipboard/clip_a%20b/data')
    expect(clipDataAddress('clip_1', true)).toBe('/api/v1/clipboard/clip_1/data?download=1')
  })
  it('the Whiteboards page says how many boards there are and when the licence is full', () => {
    expect(countText(0, 3)).toBe('0 of 3 whiteboards')
    expect(countText(3, 3)).toBe('3 of 3 whiteboards')
    expect(countText(1, null)).toBe('1 whiteboard')
    expect(countText(4, null)).toBe('4 whiteboards')
    expect([atLimit(2, 3), atLimit(3, 3), atLimit(9, 3), atLimit(99, null)]).toEqual([false, true, true, false])
    expect(boardAddress('wb_a b&c')).toBe('/whiteboard/?id=wb_a%20b%26c')
  })
  it('Settings: the Edition and Updates sections only in Personal (Updates for administrators), and no Chat section there', () => {
    const admin = { isAdmin: true, isMaker: true }
    expect(settingsSections(admin)).not.toContain('edition')
    expect(settingsSections(admin)).toContain('chat')
    expect(settingsSections(admin, true)).toContain('edition')
    expect(settingsSections(admin, true).slice(0, 2)).toEqual(['profile', 'business'])
    expect(settingsSections(admin)).not.toContain('business')
    expect(settingsSections(admin, true)).not.toContain('chat')
    expect(settingsSections(admin)).not.toContain('updates')
    expect(settingsSections(admin, true)).toContain('updates')
    expect(settingsSections({ isAdmin: false, isMaker: true }, true)).not.toContain('updates')
    // no admin console in Personal: what one computer needs are sections of Settings (administrators only)
    const computer = ['backups', 'email', 'jobs', 'flows', 'events', 'logs', 'usage']
    expect(settingsSections(admin, true)).not.toContain('admin')
    expect(settingsSections(admin, true).slice(-computer.length)).toEqual(computer)
    expect(settingsSections(admin).filter((s) => computer.includes(s))).toEqual([])
    expect(settingsSections({ isAdmin: false, isMaker: true }, true).filter((s) => computer.includes(s))).toEqual([])
    // the Assistant button section (src/portal/quick) is PA Studio's own as well
    expect(settingsSections(admin, true)).toContain('quick')
    expect(settingsSections(admin)).not.toContain('quick')
    // and the Trash (rows the assistant deleted, 30 days)
    expect(settingsSections({ isAdmin: false, isMaker: false }, true)).toContain('trash')
    expect(settingsSections(admin)).not.toContain('trash')
    // and WhatsApp Business through the official API (administrators only), held back until the owner releases it:
    // shown only when this computer switched it on for testing (server/core/personal/previews.ts)
    const on = ['whatsapp-business']
    expect(settingsSections(admin, true)).not.toContain('whatsapp-business')
    expect(settingsSections(admin, true, on)).toContain('whatsapp-business')
    expect(settingsSections(admin, false, on)).not.toContain('whatsapp-business')
    expect(settingsSections({ isAdmin: false, isMaker: true }, true, on)).not.toContain('whatsapp-business')
    expect(settingsSections(admin, true, on).filter((s) => s !== 'business' && s !== 'whatsapp-business' && s !== 'edition' && s !== 'updates' && s !== 'quick' && s !== 'trash' && !computer.includes(s))).toEqual(settingsSections(admin).filter((s) => s !== 'chat' && s !== 'admin'))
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

describe('Socials', () => {
  it('turns a WhatsApp link into the same chat on WhatsApp Web', async () => {
    const { whatsAppWebUrl, networkOf } = await import('./socials')
    expect(whatsAppWebUrl('https://wa.me/919826011111?text=Namaste%20Ravi')).toBe('https://web.whatsapp.com/send?phone=919826011111&text=Namaste+Ravi')
    expect(whatsAppWebUrl('https://wa.me/?text=Bill%20%E2%82%B9500')).toBe('https://web.whatsapp.com/send?text=Bill+%E2%82%B9500')
    expect(whatsAppWebUrl('https://api.whatsapp.com/send?phone=919826011111')).toBe('https://web.whatsapp.com/send?phone=919826011111')
    expect(whatsAppWebUrl('https://wa.me/evil.example')).toBeNull()
    expect(whatsAppWebUrl('https://example.com/?text=x')).toBeNull()
    expect(networkOf({ social: true, home: 'https://web.whatsapp.com/' })?.key).toBe('whatsapp')
    expect(networkOf({ social: false, home: 'https://web.whatsapp.com/' })).toBeNull()
    expect(networkOf({ social: true, home: 'https://web.whatsapp.com/', name: 'WhatsApp Business' })?.key).toBe('whatsappbusiness')
    const { whatsAppProfile } = await import('./socials')
    const wa = { id: 'a', name: 'WhatsApp', social: true, home: 'https://web.whatsapp.com/' }
    const wab = { id: 'b', name: 'WhatsApp Business', social: true, home: 'https://web.whatsapp.com/' }
    expect(whatsAppProfile([wa])?.id).toBe('a')
    expect(whatsAppProfile([wa, wab])?.id).toBe('b')
  })
})

describe('Socials: unread chats', () => {
  it('reads the unread count from page titles only, per social account', async () => {
    const { unreadOf, socialUnread, newlyUnread } = await import('./socials')
    expect(unreadOf('(18) WhatsApp')).toBe(18)
    expect(unreadOf('(9+) Facebook')).toBe(9)
    expect(unreadOf('WhatsApp')).toBe(0)
    expect(unreadOf('Prices (2024) list')).toBe(0)
    const profiles = [
      { id: 'a', name: 'WhatsApp', social: true, home: 'https://web.whatsapp.com/' },
      { id: 'b', name: 'Instagram', social: true, home: 'https://www.instagram.com/' },
      { id: 'c', name: 'Browsing', social: false, home: '' },
    ]
    const st = { profiles, tabs: [{ id: 't1', profileId: 'a', title: '(3) WhatsApp' }, { id: 't2', profileId: 'b', title: 'Instagram' }, { id: 't3', profileId: 'c', title: '(7) Some news' }] }
    const u = socialUnread(st)
    expect(u).toEqual({ total: 3, byProfile: { a: 3, b: 0 } })
    expect(newlyUnread({ total: 1, byProfile: { a: 1 } }, u, profiles)).toEqual([{ name: 'WhatsApp', n: 3 }])
    expect(newlyUnread(u, { total: 2, byProfile: { a: 2, b: 0 } }, profiles)).toEqual([])
  })
})
