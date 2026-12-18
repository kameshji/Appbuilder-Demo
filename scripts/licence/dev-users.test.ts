/** dev test users (scripts/licence/dev-users.mjs): names, plans and the licence id read from a licence file */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
// @ts-expect-error a plain .mjs script
import { NAME_RE, NOTE, licenceIdOf, planOf } from './dev-users.mjs'

describe('dev test users', () => {
  it('names start with dev-; the plan follows the ending', () => {
    expect(['dev-free', 'dev-hero', 'dev-asha-superhero'].every((n) => NAME_RE.test(n))).toBe(true)
    expect(['asha', 'dev_x', 'dev-', 'Dev-hero'].some((n) => NAME_RE.test(n))).toBe(false)
    expect([planOf('dev-free'), planOf('dev-hero'), planOf('dev-x-superhero'), planOf('dev-asha')]).toEqual(['personal-free', 'personal-hero', 'personal-superhero', 'personal-hero'])
    expect(NOTE).toBe('dev-test: ')
  })
  it('reads the licence id from a signed licence file; anything else is refused', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'devusers-'))
    const f = path.join(dir, 'dev-hero.json')
    fs.writeFileSync(f, JSON.stringify({ alg: 'ed25519', keyId: 'k', payload: Buffer.from(JSON.stringify({ v: 1, licenceId: 'lic_abc123' })).toString('base64'), signature: 'x' }))
    expect(licenceIdOf(f)).toBe('lic_abc123')
    fs.writeFileSync(f, JSON.stringify({ payload: Buffer.from('{}').toString('base64') }))
    expect(() => licenceIdOf(f)).toThrow(/not a licence file/)
    fs.rmSync(dir, { recursive: true, force: true })
  })
})
