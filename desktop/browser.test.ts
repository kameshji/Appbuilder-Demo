/**
 * The rules of the in-app browser (desktop/browser.mjs) that do not need Electron: what the address bar means, what a
 * tab may load, how the browser names itself, profiles in their file, permission answers, the page area.
 * The browser in a real Electron: scripts/exit-check/personal-p5.mjs.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  DEFAULT_PROFILE, MAX_PROFILES, SEARCH_URL, addressFromInput, browserUserAgent, cleanBounds, loadBrowserFile, newProfile, permissionDecision, permissionKey, saveBrowserFile, tabMayLoad,
  tabMayRequest, webAddress, cleanMessage, isWhatsAppProfile, sendQuestion, approveQuestion, whatsAppSendScript, WHATSAPP_SENT_SCRIPT,
} from './browser.mjs'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-browser-'))
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))
const SERVER = 'http://127.0.0.1:51234'

describe('the address bar', () => {
  it('loads web addresses: as typed, https when no scheme is given, http for this device and plain IP addresses', () => {
    const url = (s: string) => addressFromInput(s).url
    expect(url('https://example.com/a?b=1#c')).toBe('https://example.com/a?b=1#c')
    expect(url('HTTP://Example.com')).toBe('http://example.com/')
    expect(url('  example.com  ')).toBe('https://example.com/')
    expect(url('web.whatsapp.com')).toBe('https://web.whatsapp.com/')
    expect(url('example.co.uk/path?x=1')).toBe('https://example.co.uk/path?x=1')
    expect(url('example.com:8443/x')).toBe('https://example.com:8443/x')
    expect(url('localhost:3000/app')).toBe('http://localhost:3000/app')
    expect(url('192.168.1.10')).toBe('http://192.168.1.10/')
    expect(url('127.0.0.1:8080/x')).toBe('http://127.0.0.1:8080/x')
  })
  it('searches words', () => {
    const url = (s: string) => addressFromInput(s).url
    expect(url('weather tomorrow')).toBe(SEARCH_URL + 'weather%20tomorrow')
    expect(url('what is 2:3 as a ratio')).toBe(SEARCH_URL + encodeURIComponent('what is 2:3 as a ratio'))
    expect(url('appbuilder')).toBe(SEARCH_URL + 'appbuilder')
    expect(url('1.5')).toBe(SEARCH_URL + '1.5')
    expect(url('a&b=c #d')).toBe(SEARCH_URL + 'a%26b%3Dc%20%23d')
    expect(addressFromInput('cats', 'https://search.example/?q=').url).toBe('https://search.example/?q=cats')
  })
  it('refuses everything that is not the web, and never sends it to a search site', () => {
    for (const s of ['file:///C:/Users/me/secret.txt', 'C:\\Users\\me\\secret.txt', 'javascript:alert(1)', 'data:text/html,<script>1</script>', 'chrome://settings', 'about:blank', 'mailto:a@b.c', 'ftp://example.com/x', 'view-source:https://example.com', 'blob:https://example.com/1']) {
      const r = addressFromInput(s)
      expect(r.url, s).toBeUndefined()
      expect(r.problem, s).toMatch(/Only web addresses/)
    }
    for (const s of ['', '   ', null, undefined, 5]) expect(addressFromInput(s).problem, String(s)).toMatch(/Type an address/)
    expect(addressFromInput('https://').problem).toMatch(/not a web address/)
    expect(addressFromInput('x'.repeat(2001)).problem).toMatch(/too long/)
  })
  it('a web address is http or https with a host', () => {
    expect(webAddress('https://example.com')).toBe('https://example.com/')
    for (const s of ['', 'example.com', 'file:///x', 'javascript:1', 'https://', 'ws://example.com']) expect(webAddress(s), s).toBeNull()
  })
})

describe('what a tab may load', () => {
  it('the web, but never the shell\'s own server, by any name of this device', () => {
    for (const u of ['https://example.com/', 'http://example.com:51234/', 'http://127.0.0.1:8080/', 'http://localhost:3000/', 'http://192.168.1.5:51234/', 'wss://example.com/socket']) expect(tabMayLoad(u, SERVER), u).toBe(true)
    for (const u of [SERVER, SERVER + '/api/v1/status', 'http://localhost:51234/', 'http://LOCALHOST:51234/x', 'http://127.0.0.2:51234/', 'http://[::1]:51234/', 'http://0.0.0.0:51234/', 'http://app.localhost:51234/', 'http://localhost.:51234/', 'ws://127.0.0.1:51234/api/v1/live', 'https://127.0.0.1:51234/']) {
      expect(tabMayLoad(u, SERVER), u).toBe(false)
    }
  })
  it('no files, no other schemes, nothing that is not an address', () => {
    for (const u of ['file:///C:/x.html', 'javascript:alert(1)', 'data:text/html,x', 'chrome://gpu', 'about:blank', 'devtools://x', '', 'not an address', 'ftp://example.com/']) expect(tabMayLoad(u, SERVER), u).toBe(false)
  })
  it('a page may carry data: and blob: content of its own; requests follow the same rule otherwise', () => {
    for (const u of ['data:image/png;base64,AAAA', 'blob:https://example.com/1', 'about:blank', 'about:srcdoc', 'https://cdn.example.com/x.js']) expect(tabMayRequest(u, SERVER), u).toBe(true)
    for (const u of [SERVER + '/api/v1/query', 'http://localhost:51234/', 'file:///C:/x', 'chrome://x']) expect(tabMayRequest(u, SERVER), u).toBe(false)
  })
  it('before the server has a port there is still no file access', () => {
    expect(tabMayLoad('https://example.com/', '')).toBe(true)
    expect(tabMayLoad('file:///x', '')).toBe(false)
  })
})

describe('how the browser names itself to a web site', () => {
  it('as Chrome, without the names of the shell', () => {
    const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) AppbuilderPersonal/0.9.0 Chrome/146.0.7680.65 Electron/45.4.1 Safari/537.36'
    expect(browserUserAgent(ua)).toBe('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.7680.65 Safari/537.36')
    expect(browserUserAgent('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) appbuilder-demo/0.9.0 Chrome/146.0.0.0 Electron/45.4.1 Safari/537.36')).not.toMatch(/Electron|appbuilder/i)
  })
})

describe('profiles in their file', () => {
  it('a new folder starts with the "Browsing" profile; what is saved comes back', () => {
    const file = path.join(tmp, 'a', 'browser.json')
    expect(loadBrowserFile(file)).toEqual({ profiles: [DEFAULT_PROFILE], permissions: {} })
    const wa = { id: 'abc123def456', name: 'WhatsApp', social: true, home: 'https://web.whatsapp.com/' }
    const key = permissionKey(wa.id, 'https://web.whatsapp.com', 'notifications')
    saveBrowserFile(file, { profiles: [DEFAULT_PROFILE, wa], permissions: { [key]: 'allow' } })
    expect(loadBrowserFile(file)).toEqual({ profiles: [DEFAULT_PROFILE, wa], permissions: { [key]: 'allow' } })
    expect(fs.existsSync(file + '.tmp')).toBe(false)
  })
  it('a damaged or tampered file never gives a broken profile, a second default, or answers for unknown profiles', () => {
    const file = path.join(tmp, 'bad.json')
    fs.writeFileSync(file, 'not json')
    expect(loadBrowserFile(file).profiles).toEqual([DEFAULT_PROFILE])
    fs.writeFileSync(file, JSON.stringify({
      profiles: [
        { id: 'browsing', name: 'Renamed default', social: true, home: 'https://evil.example/' }, { id: '../../x', name: 'Path' }, { id: 'ok12', name: '' }, { id: 'ok34', name: 'Fine', home: 'file:///C:/x', social: 'yes' },
        { id: 'ok34', name: 'Twice' }, null, 'x', { id: 'UPPER', name: 'Case' },
      ],
      permissions: { 'ok34|https://a.example|notifications': 'allow', 'gone|https://a.example|media': 'allow', 'ok34|https://a.example|geolocation': 'allow', 'ok34|not an origin|media': 'allow', 'ok34|https://a.example/path|media': 'allow', 'ok34|https://b.example|media': 'maybe' },
    }))
    expect(loadBrowserFile(file)).toEqual({ profiles: [DEFAULT_PROFILE, { id: 'ok34', name: 'Fine', social: false, home: '' }], permissions: { 'ok34|https://a.example|notifications': 'allow' } })
    fs.writeFileSync(file, JSON.stringify({ profiles: Array.from({ length: 40 }, (_x, i) => ({ id: `p${1000 + i}`, name: `P ${i}` })) }))
    expect(loadBrowserFile(file).profiles).toHaveLength(MAX_PROFILES)
  })
  it('a new profile: a name of its own; a social account needs its site; the start address is a web address', () => {
    const have = [DEFAULT_PROFILE]
    expect(newProfile({ name: '  Work   mail ' }, have, 'id0001')).toEqual({ profile: { id: 'id0001', name: 'Work mail', social: false, home: '' } })
    expect(newProfile({ name: 'WhatsApp', social: true, home: 'web.whatsapp.com' }, have, 'id0002')).toEqual({ profile: { id: 'id0002', name: 'WhatsApp', social: true, home: 'https://web.whatsapp.com/' } })
    expect(newProfile({ name: '' }, have).problem).toMatch(/name/)
    expect(newProfile({}, have).problem).toMatch(/name/)
    expect(newProfile(null, have).problem).toMatch(/name/)
    expect(newProfile({ name: 'browsing' }, have).problem).toMatch(/already/)
    expect(newProfile({ name: 'Insta', social: true }, have).problem).toMatch(/needs the address/)
    for (const home of ['file:///C:/x', 'javascript:alert(1)', 'just some words']) expect(newProfile({ name: 'X', home }, have).problem, home).toMatch(/not a web address/)
    expect(newProfile({ name: 'One more' }, Array.from({ length: MAX_PROFILES }, (_x, i) => ({ ...DEFAULT_PROFILE, id: `p${i}`, name: `P${i}` }))).problem).toMatch(/at most/)
    expect(newProfile({ name: 'x'.repeat(100) }, have, 'id0003').profile!.name).toHaveLength(40)
    expect(newProfile({ name: 'Auto' }, have).profile!.id).toMatch(/^[a-f0-9]{12}$/)
  })
})

describe('permissions of a page in a tab', () => {
  const stored = { [permissionKey('p1', 'https://chat.example', 'notifications')]: 'allow', [permissionKey('p1', 'https://chat.example', 'media')]: 'deny' }
  it('full screen and writing to the clipboard are allowed; notifications, camera and microphone are asked; the rest is refused', () => {
    expect(permissionDecision('fullscreen', 'https://a.example/x', 'p1', {})).toBe('allow')
    expect(permissionDecision('clipboard-sanitized-write', 'http://a.example/', 'p1', {})).toBe('allow')
    expect(permissionDecision('persistent-storage', 'https://web.whatsapp.com/', 'p1', {})).toBe('allow')
    expect(permissionDecision('notifications', 'https://a.example/x', 'p1', {})).toBe('ask')
    expect(permissionDecision('media', 'https://a.example/x', 'p1', {})).toBe('ask')
    for (const p of ['geolocation', 'clipboard-read', 'midi', 'midiSysex', 'pointerLock', 'openExternal', 'hid', 'serial', 'usb', 'display-capture', 'window-management', 'unknown', 'idle-detection', 'storage-access', 'top-level-storage-access', 'fileSystem', 'speaker-selection']) {
      expect(permissionDecision(p, 'https://a.example/', 'p1', { [permissionKey('p1', 'https://a.example', p)]: 'allow' }), p).toBe('deny')
    }
  })
  it('an answer is kept per site and per profile', () => {
    expect(permissionDecision('notifications', 'https://chat.example/app', 'p1', stored)).toBe('allow')
    expect(permissionDecision('media', 'https://chat.example/app', 'p1', stored)).toBe('deny')
    expect(permissionDecision('notifications', 'https://chat.example/app', 'p2', stored)).toBe('ask')
    expect(permissionDecision('notifications', 'https://other.example/', 'p1', stored)).toBe('ask')
    expect(permissionDecision('notifications', 'https://chat.example:8443/', 'p1', stored)).toBe('ask')
  })
  it('only a secure page can ask', () => {
    expect(permissionDecision('notifications', 'http://a.example/', 'p1', {})).toBe('deny')
    expect(permissionDecision('media', 'http://localhost:3000/', 'p1', {})).toBe('ask')
    expect(permissionDecision('media', 'http://127.0.0.1:3000/', 'p1', {})).toBe('ask')
    for (const u of ['', 'not a url', 'file:///x', 'data:text/html,x']) expect(permissionDecision('media', u, 'p1', {}), u).toBe('deny')
  })
})

describe('the page area', () => {
  const win = { width: 1360, height: 860 }
  it('whole pixels, inside the window', () => {
    expect(cleanBounds({ x: 240.4, y: 180.6, width: 1000, height: 600 }, win)).toEqual({ x: 240, y: 181, width: 1000, height: 600 })
    expect(cleanBounds({ x: 1000, y: 500, width: 1000, height: 1000 }, win)).toEqual({ x: 1000, y: 500, width: 360, height: 360 })
    expect(cleanBounds({ x: -20, y: -5, width: 300, height: 300 }, win)).toEqual({ x: 0, y: 0, width: 300, height: 300 })
  })
  it('nothing to show: no rectangle, a wrong one, one that is too small or outside', () => {
    for (const b of [null, undefined, 'x', {}, { x: 0, y: 0, width: 'wide', height: 100 }, { x: 0, y: 0, width: Infinity, height: 100 }, { x: 0, y: 0, width: NaN, height: 100 }, { x: 0, y: 0, width: 40, height: 400 }, { x: 0, y: 0, width: 400, height: 10 }, { x: 1340, y: 0, width: 400, height: 400 }, { x: 5000, y: 0, width: 400, height: 400 }]) {
      expect(cleanBounds(b, win), JSON.stringify(b)).toBeNull()
    }
  })
})

describe('WhatsApp: send for the owner (opt-in)', () => {
  const wa = { id: 'wa0001', name: 'WhatsApp', social: true, home: 'https://web.whatsapp.com/' }
  it('only a WhatsApp account of Socials can send, and the switches are kept only where they belong', () => {
    expect(isWhatsAppProfile(wa)).toBe(true)
    expect(isWhatsAppProfile({ ...wa, social: false })).toBe(false)
    expect(isWhatsAppProfile({ ...wa, home: 'https://www.instagram.com/' })).toBe(false)
    const file = path.join(tmp, 'switches.json')
    const ig = { id: 'ig0001', name: 'Instagram', social: true, home: 'https://www.instagram.com/', keepOpen: true, sendForMe: true }
    const plain = { id: 'pl0001', name: 'Work', social: false, home: '', keepOpen: true, sendForMe: true }
    fs.writeFileSync(file, JSON.stringify({ profiles: [{ ...wa, keepOpen: true, sendForMe: true }, ig, plain] }))
    const got = loadBrowserFile(file).profiles
    expect(got[1]).toEqual({ ...wa, keepOpen: true, sendForMe: true })
    expect(got[2]).toEqual({ id: 'ig0001', name: 'Instagram', social: true, home: 'https://www.instagram.com/', keepOpen: true })
    expect(got[3]).toEqual({ id: 'pl0001', name: 'Work', social: false, home: '' })
  })
  it('a message needs a full number and some text; the question shows both', () => {
    expect(cleanMessage({ phone: '+91 96441 89829', text: ' Namaste\r\nRavi ' })).toEqual({ phone: '919644189829', text: 'Namaste\nRavi' })
    expect(cleanMessage({ phone: '12345', text: 'x' }).problem).toBeTruthy()
    expect(cleanMessage({ phone: '919644189829', text: '  ' }).problem).toBeTruthy()
    expect(cleanMessage({ phone: '919644189829', text: 'x'.repeat(4001) }).problem).toBeTruthy()
    const q = sendQuestion('WhatsApp', '919644189829', 'Namaste Ravi')
    expect(q.message).toContain('+919644189829')
    expect(q.detail).toContain('Namaste Ravi')
  })
  it('the official API: the question shows the number, the customer, the exact text and the cost note', () => {
    const q = approveQuestion({ to: '+910000000002', customer: 'Ramesh', kind: 'template', preview: 'Namaste Ramesh, Rs 500 is due.', cost: 'A utility template.' })!
    expect(q.message).toBe('Send this template message to +910000000002 (Ramesh)?')
    expect(q.detail).toContain('Namaste Ramesh, Rs 500 is due.')
    expect(q.detail).toContain('A utility template.')
    expect(approveQuestion({ to: '12', preview: 'x' })).toBeNull()
    expect(approveQuestion({ to: '+910000000002', preview: ' ' })).toBeNull()
  })
  // the page script against a stand-in for WhatsApp Web's page: it presses Send only when the box holds the approved text
  const page = (o: { side?: boolean; qr?: boolean; dialog?: string; box?: string | null; button?: boolean }) => {
    const pressed = { n: 0 }
    const el = (text: string) => ({ innerText: text, textContent: text, closest: () => ({ click: () => { pressed.n++ } }) })
    const document = {
      querySelector: (sel: string) => {
        if (sel.includes('dialog')) return o.dialog ? el(o.dialog) : null
        if (sel.includes('#side')) return o.side ? {} : null
        if (sel.includes('data-ref')) return o.qr ? {} : null
        if (sel.includes('contenteditable')) return o.box == null ? null : el(o.box)
        if (sel.includes('Send')) return o.button ? el('') : null
        return null
      },
    }
    return { run: (script: string) => new Function('document', `return ${script}`)(document) as string, pressed }
  }
  it('presses Send only for the approved text, and says why not otherwise', () => {
    const text = 'Namaste Ravi,\n₹ 450 baki hai.'
    expect(page({ qr: true }).run(whatsAppSendScript(text, true))).toBe('signed-out')
    expect(page({}).run(whatsAppSendScript(text, true))).toBe('wait')
    expect(page({ side: true, dialog: 'Phone number shared via url is invalid.' }).run(whatsAppSendScript(text, true))).toBe('invalid')
    expect(page({ side: true, box: '' }).run(whatsAppSendScript(text, true))).toBe('wait')
    const other = page({ side: true, box: 'Something else', button: true })
    expect(other.run(whatsAppSendScript(text, true))).toBe('different')
    expect(other.pressed.n).toBe(0)
    expect(page({ side: true, box: 'Namaste Ravi,\u00a0 ₹ 450 baki hai.', button: true }).run(whatsAppSendScript(text, false))).toBe('ready')
    expect(page({ side: true, box: 'Namaste Ravi, ₹ 450 baki hai.' }).run(whatsAppSendScript(text, true))).toBe('no-button')
    const ok = page({ side: true, box: 'Namaste Ravi, ₹ 450 baki hai.', button: true })
    expect(ok.run(whatsAppSendScript(text, true))).toBe('pressed')
    expect(ok.pressed.n).toBe(1)
    expect(page({ side: true, box: '' }).run(WHATSAPP_SENT_SCRIPT)).toBe('empty')
  })
})
