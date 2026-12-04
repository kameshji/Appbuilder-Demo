/**
 * Windows Firewall and the phone door (firewall.ts): reading the rules into a state, the scripts it would run, and
 * that nothing runs off Windows. PowerShell itself is replaced here; the real check was run read-only on a Windows 11
 * computer whose installed program had two Block rules ("blocked") and for a program with no rule ("missing").
 */
import { describe, expect, it } from 'vitest'
import { allowScript, checkScript, firewall, readCheck, type PowerShell } from './firewall.ts'
import { firewallWarning, showReachChoice, tailscaleFirewallText, tailscaleStatus } from '../../../src/portal/personal/PhonePage.tsx'

const answer = (block: string[], allow: string[], category: string) => JSON.stringify({ block, allow, category })

describe('reading the firewall rules', () => {
  it('a Block rule on the door network wins over everything', () => {
    expect(readCheck(answer(['Private, Public'], [], 'Private')).state).toBe('blocked')
    expect(readCheck(answer(['Any'], ['Private'], 'Private')).state).toBe('blocked')
    expect(readCheck(answer(['Public'], ['Private'], 'Private')).state).toBe('ok') // blocks another network only
  })
  it('an Allow rule for the network: ok; none: missing; a public network without one: public', () => {
    expect(readCheck(answer([], ['Private'], 'Private'))).toEqual({ state: 'ok', network: 'Private' })
    expect(readCheck(answer([], ['Domain'], 'DomainAuthenticated')).state).toBe('ok')
    expect(readCheck(answer([], [], 'Private')).state).toBe('missing')
    expect(readCheck(answer([], ['Private'], 'Public')).state).toBe('public')
    expect(readCheck(answer([], ['Public'], 'Public')).state).toBe('ok')
  })
  it('PowerShell writes one rule as a value, not a list; nonsense is unknown', () => {
    expect(readCheck(JSON.stringify({ block: 'Private, Public', allow: null, category: 'Private' })).state).toBe('blocked')
    expect(readCheck('').state).toBe('unknown')
    expect(readCheck('not json').state).toBe('unknown')
    expect(readCheck(answer([], [], '')).state).toBe('unknown') // no network for the address
  })
})

describe('the scripts', () => {
  const program = String.raw`C:\Users\Asha O'Neil\Programs\PA Studio\PA Studio.exe`
  it('name the program as a quoted value (a quote in the path cannot end the string)', () => {
    for (const s of [checkScript(program, '192.168.1.9'), allowScript(program)]) {
      expect(s).toContain(String.raw`'C:\Users\Asha O''Neil\Programs\PA Studio\PA Studio.exe'`)
      expect(s).toContain('-ieq') // Windows keeps the path in lower case
    }
  })
  it('allowing removes the Block rules and opens private networks only, TCP only', () => {
    const s = allowScript(program)
    expect(s).toMatch(/Action -eq 'Block' \} \| Remove-NetFirewallRule/)
    expect(s).toMatch(/New-NetFirewallRule .*-Direction Inbound -Action Allow .*-Protocol TCP -Profile Private /)
    expect(s).not.toMatch(/Public|Any|Domain/)
  })
})

describe('firewall()', () => {
  const calls: { script: string; elevated: boolean }[] = []
  const run = (code: number, out: string): PowerShell => async (script, elevated) => { calls.push({ script, elevated }); return { code, out } }

  it('off Windows nothing runs', async () => {
    calls.length = 0
    const f = firewall({ platform: 'linux', program: '/x', run: run(0, answer([], [], 'Private')) })
    expect(await f.check('192.168.1.9')).toEqual({ state: 'unknown', network: '' })
    expect(await f.allow()).toBe(false)
    expect(calls).toHaveLength(0)
  })
  it('the check runs without elevation, only for an IPv4 address', async () => {
    calls.length = 0
    const f = firewall({ platform: 'win32', program: 'C:/x.exe', run: run(0, answer(['Private'], [], 'Private')) })
    expect((await f.check('192.168.1.9')).state).toBe('blocked')
    expect(calls).toEqual([{ script: checkScript('C:/x.exe', '192.168.1.9'), elevated: false }])
    expect((await f.check("1.2.3.4'; Remove-Item x")).state).toBe('unknown')
    expect(calls).toHaveLength(1)
  })
  it('allowing asks Windows (elevated); "no" there is reported as not done', async () => {
    calls.length = 0
    expect(await firewall({ platform: 'win32', program: 'C:/x.exe', run: run(0, '') }).allow()).toBe(true)
    expect(await firewall({ platform: 'win32', program: 'C:/x.exe', run: run(1, '') }).allow()).toBe(false)
    expect(calls.map((c) => c.elevated)).toEqual([true, true])
  })
})

describe('the Phone page says what to do', () => {
  it('blocked and missing offer the fix; public explains; ok and unknown say nothing', () => {
    expect(firewallWarning('blocked')).toMatchObject({ fix: true, title: expect.stringContaining('blocking') })
    expect(firewallWarning('missing')?.fix).toBe(true)
    expect(firewallWarning('public')).toMatchObject({ fix: false, text: expect.stringContaining('Private') })
    expect(firewallWarning('ok')).toBeNull()
    expect(firewallWarning('unknown')).toBeNull()
  })
})

describe('the Phone page and Tailscale', () => {
  const t = (on: boolean, address: string | null, url: string | null) => ({ on, address, url })
  it('the choice shows only when this computer has a Tailscale address, or when it is chosen (to switch it back)', () => {
    expect(showReachChoice(undefined)).toBe(false)
    expect(showReachChoice(t(false, null, null))).toBe(false)
    expect(showReachChoice(t(false, '100.101.102.103', null))).toBe(true)
    expect(showReachChoice(t(true, null, null))).toBe(true)
  })
  it('says where phones come in, and says so when Tailscale is not there now', () => {
    expect(tailscaleStatus(t(false, '100.101.102.103', null), true)).toBeNull()
    expect(tailscaleStatus(t(true, null, null), true)).toMatchObject({ problem: true, text: expect.stringContaining('not connected on this computer now') })
    expect(tailscaleStatus(t(true, null, null), false)?.problem).toBe(true)
    expect(tailscaleStatus(t(true, '100.101.102.103', null), false)).toBeNull()
    expect(tailscaleStatus(t(true, '100.101.102.103', null), true)).toMatchObject({ problem: true, text: expect.stringContaining('tries again') })
    expect(tailscaleStatus(t(true, '100.101.102.103', 'https://100.101.102.103:54442'), true)).toEqual({ problem: false, text: expect.stringContaining('https://100.101.102.103:54442') })
  })
  it('every firewall state has its text; only blocked and missing offer the fix; a public network is explained, never opened', () => {
    expect(tailscaleFirewallText('ok')).toMatchObject({ fix: false, warn: false })
    expect(tailscaleFirewallText('blocked')).toMatchObject({ fix: true, warn: true, text: expect.stringContaining('blocking') })
    expect(tailscaleFirewallText('missing')).toMatchObject({ fix: true, warn: true })
    expect(tailscaleFirewallText('public')).toMatchObject({ fix: false, warn: true, text: expect.stringContaining('never opens a public network') })
    expect(tailscaleFirewallText('unknown')).toMatchObject({ fix: false, warn: false, text: expect.stringContaining('could not find out') })
    for (const s of ['ok', 'blocked', 'missing', 'public', 'unknown'] as const) expect(tailscaleFirewallText(s).text).not.toMatch(/controls?/i)
  })
})
