/**
 * The pages' side of the phone app (app-bridge.ts): what counts as a key record, where a key may come from, and that
 * nothing of it exists in a plain browser.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { asPhoneKey, injectedKey, offerKey, phoneApp, phoneClipLink, phoneKnob, phoneListen, phoneSaveFile, phoneShare } from './app-bridge'
import { createPlatformFacade } from '@/platform'

type W = { AppbuilderPhone?: unknown; __appbuilderPhoneBoot?: unknown; __appbuilderOfferKey?: () => string; __appbuilderSpeech?: (t: string | null) => void }
const g = globalThis as unknown as { window?: W }
const KEY = { userId: 'usr_1', key: 'k'.repeat(43), epoch: 2 }
afterEach(() => { delete g.window })

describe('the phone app as the pages see it', () => {
  it('a key record: a person, a key of some length, a whole epoch; anything else is not one', () => {
    expect(asPhoneKey({ ...KEY, extra: 'dropped' })).toEqual(KEY)
    for (const bad of [null, undefined, 'x', 5, [], {}, { ...KEY, userId: '' }, { ...KEY, key: 'short' }, { ...KEY, epoch: 1.5 }, { ...KEY, epoch: -1 }, { ...KEY, epoch: '2' }, { userId: 'u', key: KEY.key }]) {
      expect(asPhoneKey(bad), JSON.stringify(bad)).toBeNull()
    }
  })
  it('in a plain browser there is no app, no key in front of the page, and nothing is offered', () => {
    expect(phoneApp()).toBeNull()
    expect(injectedKey()).toBeNull()
    g.window = {}
    expect(phoneApp()).toBeNull()
    expect(injectedKey()).toBeNull()
    offerKey(KEY)
    expect(g.window.__appbuilderOfferKey).toBeUndefined()
    // something that only looks like the app (no reconnect) is not the app
    g.window = { AppbuilderPhone: {} }
    expect(phoneApp()).toBeNull()
  })
  it('inside the app: the key the app put in front of the page is read (only a well-formed one); the key of this session is offered to the app', () => {
    g.window = { AppbuilderPhone: { reconnect() {} }, __appbuilderPhoneBoot: KEY }
    expect(phoneApp()).not.toBeNull()
    expect(injectedKey()).toEqual(KEY)
    g.window.__appbuilderPhoneBoot = { ...KEY, key: '' }
    expect(injectedKey()).toBeNull()
    offerKey({ ...KEY, epoch: 3 })
    expect(JSON.parse(g.window.__appbuilderOfferKey!())).toEqual({ ...KEY, epoch: 3 })
  })
  it('inside the app the pages never fall back to the browser-only demo mode when the computer cannot be reached', async () => {
    const made: string[] = []
    const fake = (kind: string) => () => { made.push(kind); return { subscribe: () => () => {}, onDataError: () => () => {}, init: async () => {}, getState: () => ({ mode: kind }) } as never }
    // a plain browser without a server: demo mode, as always
    await createPlatformFacade({ probe: async () => false, makeDemo: fake('demo'), makeRemote: fake('server') }).init()
    expect(made).toEqual(['demo'])
    // the phone app, the computer away: still the server's pages (they start from what the phone kept, or say there is no connection)
    g.window = { AppbuilderPhone: { reconnect() {} } }
    await createPlatformFacade({ probe: async () => false, makeDemo: fake('demo'), makeRemote: fake('server') }).init()
    g.window = { __appbuilderPhoneBoot: KEY }
    await createPlatformFacade({ probe: async () => false, makeDemo: fake('demo'), makeRemote: fake('server') }).init()
    expect(made).toEqual(['demo', 'server', 'server'])
  })
})

describe('the phone app: its own speech input and share menu (phase 5)', () => {
  it('outside the app, or an older app without them, there is neither', () => {
    expect(phoneListen()).toBeNull()
    expect(phoneShare()).toBeNull()
    g.window = { AppbuilderPhone: { reconnect() {} } }
    expect(phoneListen()).toBeNull()
    expect(phoneShare()).toBeNull()
  })
  it('the words the app hears come back once; nothing heard is null', () => {
    const asked: string[] = []
    g.window = { AppbuilderPhone: { listen: (l: string) => asked.push(l) } }
    const got: (string | null)[] = []
    phoneListen()!('hi-IN', (t) => got.push(t))
    expect(asked).toEqual(['hi-IN'])
    g.window.__appbuilderSpeech!('kal 500 diye')
    expect(got).toEqual(['kal 500 diye'])
    expect(g.window.__appbuilderSpeech).toBeUndefined()
    phoneListen()!('en-IN', (t) => got.push(t))
    g.window.__appbuilderSpeech!(null)
    phoneListen()!('en-IN', (t) => got.push(t))
    g.window.__appbuilderSpeech!('   ')
    expect(got).toEqual(['kal 500 diye', null, null])
  })
  it('share hands the text to the app', () => {
    const shared: string[] = []
    g.window = { AppbuilderPhone: { share: (t: string) => shared.push(t) } }
    phoneShare()!('Bill for Ramesh')
    expect(shared).toEqual(['Bill for Ramesh'])
  })
  it('a file the computer sent is saved by the app, not by the page (an older app has no saveFile)', () => {
    expect(phoneSaveFile()).toBeNull()
    g.window = { AppbuilderPhone: { share() {} } }
    expect(phoneSaveFile()).toBeNull()
    const saved: string[][] = []
    g.window = { AppbuilderPhone: { saveFile: (u: string, n: string) => saved.push([u, n]) } }
    phoneSaveFile()!('https://192.168.1.9:56664/api/v1/personal/clipboard/c1/data?download=1', 'bill.pdf')
    expect(saved).toEqual([['https://192.168.1.9:56664/api/v1/personal/clipboard/c1/data?download=1', 'bill.pdf']])
  })
})

describe('the clipboard link while PA Studio is closed (phoneClipLink)', () => {
  it('is there only in an app that has it; switches, and tells about the battery', () => {
    g.window = { AppbuilderPhone: { reconnect() {} } }
    expect(phoneClipLink()).toBeNull()
    let on = false
    const asked: string[] = []
    g.window = { AppbuilderPhone: { clipLink: () => (on ? 'on' : 'off'), setClipLink: (v: boolean) => { on = v }, clipLinkFree: () => false, openBatterySettings: () => { asked.push('battery') } } } as unknown as W
    const l = phoneClipLink()!
    expect([l.on(), l.free()]).toEqual([false, false])
    l.set(true)
    expect(l.on()).toBe(true)
    l.openBattery()
    expect(asked).toEqual(['battery'])
  })

  it('an app that throws is taken as off', () => {
    g.window = { AppbuilderPhone: { clipLink: () => { throw new Error('gone') }, setClipLink: () => { throw new Error('gone') } } } as unknown as W
    const l = phoneClipLink()!
    expect(l.on()).toBe(false)
    expect(() => l.set(true)).not.toThrow()
    expect(l.free()).toBe(false)
  })
})

describe('the Striker knob over other apps (phoneKnob)', () => {
  it('is there only in an app that has it; tells the permission apart; an app that throws is off', () => {
    g.window = { AppbuilderPhone: { reconnect() {} } }
    expect(phoneKnob()).toBeNull()
    let state = 'off'
    g.window = { AppbuilderPhone: { knob: () => state, setKnob: (v: boolean) => { state = v ? 'needs-permission' : 'off' } } } as unknown as W
    const k = phoneKnob()!
    expect(k.state()).toBe('off')
    expect(k.settings).toBeNull()
    k.set(true)
    expect(k.state()).toBe('needs-permission')
    state = 'something else'
    expect(k.state()).toBe('off')
    g.window = { AppbuilderPhone: { knob: () => { throw new Error('gone') }, setKnob: () => { throw new Error('gone') } } } as unknown as W
    expect(phoneKnob()!.state()).toBe('off')
    expect(() => phoneKnob()!.set(true)).not.toThrow()
  })
})
