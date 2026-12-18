/**
 * PA Studio, the community on a paired phone (package C7 part 1): the rule on the server. Every community route is
 * named here as allowed or refused for a phone, so a new route cannot reach a phone without somebody deciding it.
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { UserContext } from '../contracts.ts'
import { COMMUNITY_PHONE_MESSAGE, communityPhoneRefusal } from './phone.ts'

const phone = { device: 'dev_1' } as unknown as UserContext
const computer = {} as unknown as UserContext
const P = '/personal/community'

const ALLOWED = [
  'GET ', 'POST /check', 'POST /phone', 'GET /people', 'GET /people/:handle', 'GET /connections', 'POST /connections', 'POST /connections/accept', 'POST /connections/ignore', 'GET /blocks', 'POST /blocks',
  'GET /conversations', 'POST /conversations', 'GET /conversations/:id/messages', 'POST /conversations/:id/messages', 'POST /conversations/:id/read', 'POST /conversations/:id/messages/:seq/delete', 'POST /conversations/:id/messages/:seq/edit', 'POST /conversations/:id/mute', 'GET /conversations/:id/devices',
  'POST /conversations/:id/messages/:seq/status', 'POST /conversations/:id/tasks', 'GET /tasks', 'GET /circles', 'GET /circles/:id', 'POST /circle-code', 'GET /conversations/:id/tasks',
  'GET /feed', 'GET /posts', 'POST /posts', 'GET /posts/:id', 'POST /posts/:id/:action', 'POST /comments/:id/delete', 'GET /pictures/:id', 'POST /reports',
  'GET /forum', 'GET /forum/posts', 'GET /forum/search', 'POST /forum/posts', 'GET /forum/posts/:id', 'POST /forum/posts/:id/:action', 'POST /forum/comments/:id/:action', 'POST /forum/vote', 'GET /forum/people/:handle', 'POST /forum/preview',
]
const REFUSED = [
  'DELETE ', 'POST /join', 'POST /profile', 'POST /photo', 'POST /connections/remove', 'POST /blocks/remove', 'POST /circles', 'POST /circles/:id', 'POST /circles/:id/channels/:channel',
  'POST /conversations/:id/devices/seen', 'POST /conversations/:id/assets', 'POST /conversations/:id/messages/:seq/take', 'GET /sharing', 'POST /sharing/seen', 'GET /listings', 'POST /listings', 'POST /listings/:id/:action',
  'GET /appeals', 'POST /appeals', 'POST /on', 'POST /name', 'POST /forum/mod',
]
const split = (k: string): [string, string] => { const i = k.indexOf(' '); return [k.slice(0, i), P + k.slice(i + 1)] }

describe('the community on a paired phone: what the server lets it do', () => {
  it('a phone reads and answers; what changes the account, a Circle or what is shared is refused', () => {
    for (const k of ALLOWED) expect(communityPhoneRefusal(...split(k), {}, phone), k).toBeNull()
    for (const k of REFUSED) {
      const r = communityPhoneRefusal(...split(k), {}, phone)
      expect([r?.status, r?.message], k).toEqual([403, COMMUNITY_PHONE_MESSAGE])
    }
  })

  it('of the Circle actions a phone has only the ones about the person: accept, decline, leave', () => {
    for (const action of ['accept', 'decline', 'leave']) expect(communityPhoneRefusal('POST', `${P}/circles/:id/:action`, { action }, phone), action).toBeNull()
    for (const action of ['delete', 'invite', 'request', 'approve', 'reject', 'remove', 'ban', 'unban', 'role', 'owner', 'channels', 'code', 'endcode', 'archive', 'unarchive', '']) expect(communityPhoneRefusal('POST', `${P}/circles/:id/:action`, { action }, phone)?.status, action).toBe(403)
  })

  it('the computer itself and everything outside the community are not this rule\'s business', () => {
    for (const k of [...ALLOWED, ...REFUSED]) expect(communityPhoneRefusal(...split(k), {}, computer), k).toBeNull()
    expect(communityPhoneRefusal('POST', `${P}/join`, {}, undefined)).toBeNull()
    for (const pattern of ['/data/:table/rows', '/personal/communityx', '/personal/cloud/sync']) expect(communityPhoneRefusal('POST', pattern, {}, phone), pattern).toBeNull()
  })

  it('every community route in the code is named above', () => {
    const dir = import.meta.dirname
    const found = new Set<string>()
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.ts') && !x.includes('.test.'))) {
      const text = fs.readFileSync(path.join(dir, f), 'utf8')
      for (const m of text.matchAll(/router\.add\('(GET|POST|DELETE)', ['`]\/personal\/community([^'`]*)['`]/g)) found.add(`${m[1]} ${m[2]}`)
    }
    // the connection actions are registered in a loop
    for (const a of ['accept', 'ignore', 'remove']) if (found.delete('POST /connections/${action}')) found.add(`POST /connections/${a}`)
    found.add('POST /connections/accept').add('POST /connections/ignore').add('POST /connections/remove')
    const named = new Set([...ALLOWED, ...REFUSED, 'POST /circles/:id/:action'])
    expect([...found].filter((k) => !named.has(k)).sort()).toEqual([])
    expect(found.size).toBeGreaterThan(35)
  })
})
