/**
 * The platform at the gateway, part C2 (gateway/site/app/people.php; docs/plan/personal-community-spec.md section 9),
 * under PHP's own web server: the profile's parts and who sees them, finding people, connections (ask, accept,
 * ignore, remove) and blocking. The rule under test throughout: somebody a caller may not see answers exactly like
 * somebody who does not exist, and never shows up in a search. Skipped without php.
 */
import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { DeviceKey } from './gateway-sign.ts'
import { code, gatewayKit, havePhp, roomInThisMinute, startTestGateway, type Sent, type TestGateway } from './gateway-testkit.ts'

// each test talks to a real PHP server (and some to a whole install): slow when the full suite runs beside it
vi.setConfig({ testTimeout: 30_000 })

if (!havePhp) console.warn('people.php.test.ts SKIPPED: php with sodium and pdo_sqlite is not on the PATH.')

const SECRET = `'ticket_secret' => '${randomBytes(32).toString('base64')}'`

function peopleKit(g: () => TestGateway) {
  const k = gatewayKit(g)
  /** a person: a registered computer with an account */
  const person = async (handle: string, name: string, headline = ''): Promise<{ pc: DeviceKey; id: string; handle: string }> => {
    const { pc } = await k.computer('personal-free')
    const r = await k.send(pc, 'POST', '/v1/pf/account', { handle, name, headline })
    if (r.status !== 201) throw new Error(`account ${handle}: ${code(r)}`)
    return { pc, id: r.data.account.id as string, handle }
  }
  const search = async (pc: DeviceKey, q: string): Promise<string[]> => {
    const r = await k.send(pc, 'GET', `/v1/pf/people?q=${encodeURIComponent(q)}`)
    if (r.status !== 200) throw new Error(`search ${q}: ${code(r)}`)
    return (r.data.people as { handle: string }[]).map((p) => p.handle)
  }
  const view = (pc: DeviceKey, handle: string): Promise<Sent> => k.send(pc, 'GET', `/v1/pf/people/${handle}`)
  const lastEvent = (id: string): number => JSON.parse(k.sql(`SELECT last_event FROM pf_accounts WHERE account_id = '${id}'`))[0][0] as number
  const lists = async (pc: DeviceKey) => {
    const d = (await k.send(pc, 'GET', '/v1/pf/connections')).data as Record<'connections' | 'incoming' | 'outgoing', { handle: string }[]>
    return { connections: d.connections.map((x) => x.handle), incoming: d.incoming.map((x) => x.handle), outgoing: d.outgoing.map((x) => x.handle) }
  }
  return { ...k, person, search, view, lastEvent, lists }
}

describe.skipIf(!havePhp)('people at the gateway (PHP): profiles, search, connections, blocking', () => {
  let gw: TestGateway
  const k = peopleKit(() => gw)
  beforeAll(async () => { gw = await startTestGateway([SECRET]) }, 30_000)
  afterAll(() => gw?.stop())

  it('the profile: about, skills and links are checked and kept; each part is shown to everybody or to connections', async () => {
    const a = await k.person('profile_parts', 'Profile Parts')
    const own = (await k.send(a.pc, 'GET', '/v1/pf/account')).data.profile
    expect(own).toEqual({ photo: null, about: '', skills: [], links: [], listed: true, visibility: { about: 'public', skills: 'public', links: 'public' } })
    const up = await k.send(a.pc, 'POST', '/v1/pf/profile', {
      about: '  I build stock apps.\r\n\r\n\r\n\r\nSince 2019.\u0007  ', skills: ['Inventory', ' billing ', 'inventory', 'C#', 'node.js'],
      links: ['https://example.com/me', 'https://example.org/x?y=1'], visibility: { links: 'connections' },
    })
    expect(code(up)).toBe('200 ok')
    expect(up.data.profile).toEqual({
      photo: null, about: 'I build stock apps.\n\nSince 2019.', skills: ['inventory', 'billing', 'c#', 'node.js'], links: ['https://example.com/me', 'https://example.org/x?y=1'],
      listed: true, visibility: { about: 'public', skills: 'public', links: 'connections' },
    })
    // only what is sent changes
    expect((await k.send(a.pc, 'POST', '/v1/pf/profile', { headline: 'Maker' })).data.profile.skills).toHaveLength(4)
    const bad: unknown[] = [
      { skills: ['<b>'] }, { skills: ['x'.repeat(31)] }, { skills: Array.from({ length: 21 }, (_, i) => `s${i}`) }, { skills: 'inventory' }, { skills: [7] },
      { links: ['http://example.com'] }, { links: ['https://user:pw@example.com'] }, { links: ['javascript:alert(1)'] }, { links: ['https://localhost'] }, { links: ['https://example.com/a b'] },
      { links: Array.from({ length: 6 }, (_, i) => `https://example.com/${i}`) }, { about: 7 }, { visibility: { about: 'everyone' } }, { visibility: 'public' }, { listed: 'yes' },
    ]
    for (const b of bad) expect(code(await k.send(a.pc, 'POST', '/v1/pf/profile', b)), JSON.stringify(b)).toBe('400 bad_request')
    expect((await k.send(a.pc, 'GET', '/v1/pf/account')).data.profile.skills).toEqual(['inventory', 'billing', 'c#', 'node.js'])
  })

  it('search finds people by handle, name, headline and public skills; never the caller, never by what is not public', async () => {
    const me = await k.person('searcher_one', 'Searcher One')
    const asha = await k.person('asha_stock', 'Asha Rao', 'Stock and Billing apps')
    const ravi = await k.person('ravi_k', 'Ravi Kumar', 'Clinic software')
    await k.send(asha.pc, 'POST', '/v1/pf/profile', { skills: ['inventory', 'gst'] })
    await k.send(ravi.pc, 'POST', '/v1/pf/profile', { skills: ['secretskill'], about: 'hiddenabout word', visibility: { skills: 'connections' } })
    expect(await k.search(me.pc, 'asha')).toEqual(['asha_stock'])
    expect(await k.search(me.pc, '@ASHA_st')).toEqual(['asha_stock'])
    expect(await k.search(me.pc, 'rao')).toEqual(['asha_stock'])
    expect(await k.search(me.pc, 'STOCK AND bill')).toEqual(['asha_stock'])
    expect(await k.search(me.pc, 'gst')).toEqual(['asha_stock'])
    expect(await k.search(me.pc, 'clinic')).toEqual(['ravi_k'])
    // not by skills shown to connections only, not by "about", not oneself
    expect(await k.search(me.pc, 'secretskill')).toEqual([])
    expect(await k.search(me.pc, 'hiddenabout')).toEqual([])
    expect(await k.search(me.pc, 'searcher')).toEqual([])
    // typed marks are text, not patterns; too short is refused
    expect(await k.search(me.pc, 'a%a')).toEqual([])
    expect(await k.search(me.pc, 'ravi_')).toEqual(['ravi_k'])
    expect(await k.search(me.pc, 'ravi__')).toEqual([])
    for (const q of ['a', ' ', '%']) expect(code(await k.send(me.pc, 'GET', `/v1/pf/people?q=${encodeURIComponent(q)}`)), q).toBe('400 bad_request')
    // the exact handle first, then handles that start with the text
    await k.person('stock', 'Zed Zed')
    await k.person('stock_room', 'Yan Yan')
    expect(await k.search(me.pc, 'stock')).toEqual(['stock', 'stock_room', 'asha_stock'])
    // every result says how the caller stands to that person
    const r = await k.send(me.pc, 'GET', '/v1/pf/people?q=asha')
    expect(r.data).toEqual({ people: [{ handle: 'asha_stock', name: 'Asha Rao', headline: 'Stock and Billing apps', relation: 'none' }], more: false })
  })

  it('a profile that is not listed, and a suspended account, never appear: in search or by handle, exactly like nobody', async () => {
    const me = await k.person('looker_one', 'Looker One')
    const hidden = await k.person('hidden_person', 'Hidden Person', 'Findme headline')
    const nobody = await k.view(me.pc, 'no_such_person')
    expect(code(nobody)).toBe('404 not_found')
    expect(await k.search(me.pc, 'findme')).toEqual(['hidden_person'])
    expect((await k.view(me.pc, 'hidden_person')).data.person).toMatchObject({ handle: 'hidden_person', relation: 'none' })
    expect(code(await k.send(hidden.pc, 'POST', '/v1/pf/profile', { listed: false }))).toBe('200 ok')
    expect(await k.search(me.pc, 'findme')).toEqual([])
    expect(await k.search(me.pc, 'hidden_person')).toEqual([])
    expect((await k.view(me.pc, 'hidden_person')).data).toEqual(nobody.data)
    expect((await k.send(me.pc, 'POST', '/v1/pf/connections', { handle: 'hidden_person' })).data).toEqual(nobody.data)
    expect((await k.send(me.pc, 'POST', '/v1/pf/blocks', { handle: 'hidden_person' })).data).toEqual(nobody.data)
    // the hidden person sees themself, and may ask: then the one asked sees who it is
    expect((await k.view(hidden.pc, 'hidden_person')).data.person).toMatchObject({ relation: 'self' })
    expect(code(await k.send(hidden.pc, 'POST', '/v1/pf/connections', { handle: 'looker_one', note: 'We met at the fair' }))).toBe('201 ok')
    expect((await k.view(me.pc, 'hidden_person')).data.person).toMatchObject({ handle: 'hidden_person', relation: 'incoming', note: 'We met at the fair' })
    expect(await k.search(me.pc, 'findme')).toEqual([])
    // listed again, then suspended by us
    await k.send(hidden.pc, 'POST', '/v1/pf/connections/remove', { handle: 'looker_one' })
    await k.send(hidden.pc, 'POST', '/v1/pf/profile', { listed: true })
    expect(await k.search(me.pc, 'findme')).toEqual(['hidden_person'])
    k.sql(`UPDATE pf_accounts SET status = 'suspended' WHERE account_id = '${hidden.id}'`)
    expect(await k.search(me.pc, 'findme')).toEqual([])
    expect((await k.view(me.pc, 'hidden_person')).data).toEqual(nobody.data)
  })

  it('connecting: ask with a note, the other is told, accept, both are told; parts "for connections" open up; either can end it', async () => {
    const a = await k.person('conn_asker', 'Conn Asker')
    const b = await k.person('conn_asked', 'Conn Asked')
    await k.send(b.pc, 'POST', '/v1/pf/profile', { about: 'Private about', skills: ['open'], links: ['https://example.com/b'], visibility: { about: 'connections', links: 'connections' } })
    expect((await k.view(a.pc, 'conn_asked')).data.person).toEqual({ handle: 'conn_asked', name: 'Conn Asked', headline: '', relation: 'none', about: '', skills: ['open'], links: [], photo: null })
    expect(code(await k.send(a.pc, 'POST', '/v1/pf/connections', { handle: 'conn_asker' }))).toBe('400 bad_request')
    expect(code(await k.send(a.pc, 'POST', '/v1/pf/connections', { handle: 'nobody_here' }))).toBe('404 not_found')
    expect(code(await k.send(a.pc, 'POST', '/v1/pf/connections', { handle: 'conn_asked', note: 7 }))).toBe('400 bad_request')
    const before = k.lastEvent(b.id)
    const ask = await k.send(a.pc, 'POST', '/v1/pf/connections', { handle: '@Conn_Asked', note: '  Saw your\tstock app ' })
    expect([code(ask), ask.data]).toEqual(['201 ok', { relation: 'outgoing' }])
    // asking twice changes nothing and tells nobody twice
    expect(code(await k.send(a.pc, 'POST', '/v1/pf/connections', { handle: 'conn_asked' }))).toBe('200 ok')
    expect(k.lastEvent(b.id)).toBe(before + 1)
    expect(JSON.parse(k.sql(`SELECT kind, ref FROM pf_events WHERE account_id = '${b.id}' ORDER BY seq DESC LIMIT 1`))).toEqual([['connection', 'request:conn_asker']])
    expect(await k.lists(a.pc)).toEqual({ connections: [], incoming: [], outgoing: ['conn_asked'] })
    expect(await k.lists(b.pc)).toEqual({ connections: [], incoming: ['conn_asker'], outgoing: [] })
    expect((await k.send(b.pc, 'GET', '/v1/pf/connections')).data.incoming[0]).toMatchObject({ handle: 'conn_asker', name: 'Conn Asker', note: 'Saw your stock app', relation: 'incoming' })
    // not yet connected: the parts for connections stay closed; only the one asked can accept
    expect((await k.view(a.pc, 'conn_asked')).data.person).toMatchObject({ relation: 'outgoing', about: '', links: [] })
    expect(code(await k.send(a.pc, 'POST', '/v1/pf/connections/accept', { handle: 'conn_asked' }))).toBe('404 not_found')
    const aBefore = k.lastEvent(a.id)
    expect((await k.send(b.pc, 'POST', '/v1/pf/connections/accept', { handle: 'conn_asker' })).data).toEqual({ relation: 'connected' })
    expect(k.lastEvent(a.id)).toBe(aBefore + 1)
    expect(JSON.parse(k.sql(`SELECT ref FROM pf_events WHERE account_id = '${a.id}' ORDER BY seq DESC LIMIT 1`))).toEqual([['accepted:conn_asked']])
    expect(await k.lists(a.pc)).toEqual({ connections: ['conn_asked'], incoming: [], outgoing: [] })
    expect(await k.lists(b.pc)).toEqual({ connections: ['conn_asker'], incoming: [], outgoing: [] })
    const seen = (await k.view(a.pc, 'conn_asked')).data.person
    expect(seen).toMatchObject({ relation: 'connected', about: 'Private about', links: ['https://example.com/b'] })
    expect(seen.since).toMatch(/^\d{4}-\d\d-\d\dT/)
    // the one who asked ends it; nothing is left, and it can start again from either side
    expect((await k.send(a.pc, 'POST', '/v1/pf/connections/remove', { handle: 'conn_asked' })).data).toEqual({ relation: 'none' })
    expect(await k.lists(b.pc)).toEqual({ connections: [], incoming: [], outgoing: [] })
    expect(code(await k.send(a.pc, 'POST', '/v1/pf/connections/remove', { handle: 'conn_asked' }))).toBe('404 not_found')
    // when both ask, the second asking connects them
    expect(code(await k.send(b.pc, 'POST', '/v1/pf/connections', { handle: 'conn_asker' }))).toBe('201 ok')
    expect((await k.send(a.pc, 'POST', '/v1/pf/connections', { handle: 'conn_asked' })).data).toEqual({ relation: 'connected' })
  })

  it('ignoring ends a request for good: the sender still sees it as sent, cannot send it again, and the other is never told twice', async () => {
    const a = await k.person('keeps_asking', 'Keeps Asking')
    const b = await k.person('ignores_it', 'Ignores It')
    await k.send(a.pc, 'POST', '/v1/pf/connections', { handle: 'ignores_it' })
    const told = k.lastEvent(b.id)
    expect((await k.send(b.pc, 'POST', '/v1/pf/connections/ignore', { handle: 'keeps_asking' })).data).toEqual({ relation: 'none' })
    expect(code(await k.send(b.pc, 'POST', '/v1/pf/connections/ignore', { handle: 'keeps_asking' }))).toBe('404 not_found')
    expect(await k.lists(b.pc)).toEqual({ connections: [], incoming: [], outgoing: [] })
    expect((await k.view(b.pc, 'keeps_asking')).data.person).toMatchObject({ relation: 'none' })
    // for the sender nothing changed
    expect(await k.lists(a.pc)).toEqual({ connections: [], incoming: [], outgoing: ['ignores_it'] })
    expect((await k.view(a.pc, 'ignores_it')).data.person).toMatchObject({ relation: 'outgoing' })
    expect(code(await k.send(a.pc, 'POST', '/v1/pf/connections', { handle: 'ignores_it' }))).toBe('200 ok')
    // taking it back and asking again reaches nobody
    expect((await k.send(a.pc, 'POST', '/v1/pf/connections/remove', { handle: 'ignores_it' })).data).toEqual({ relation: 'none' })
    expect(await k.lists(a.pc)).toEqual({ connections: [], incoming: [], outgoing: [] })
    expect((await k.send(a.pc, 'POST', '/v1/pf/connections', { handle: 'ignores_it' })).data).toEqual({ relation: 'outgoing' })
    expect(k.lastEvent(b.id)).toBe(told)
    expect(await k.lists(b.pc)).toEqual({ connections: [], incoming: [], outgoing: [] })
    // the one who ignored may change their mind and ask
    const aTold = k.lastEvent(a.id)
    expect(code(await k.send(b.pc, 'POST', '/v1/pf/connections', { handle: 'keeps_asking' }))).toBe('201 ok')
    expect(k.lastEvent(a.id)).toBe(aTold + 1)
    expect(await k.lists(a.pc)).toEqual({ connections: [], incoming: ['ignores_it'], outgoing: [] })
  })

  it('blocking: the connection ends, neither finds or sees the other, exactly like nobody, and the blocked one is not told', async () => {
    const a = await k.person('the_blocker', 'The Blocker', 'Blockword')
    const b = await k.person('the_blocked', 'The Blocked', 'Blockword')
    const c = await k.person('by_stander', 'By Stander')
    await k.send(a.pc, 'POST', '/v1/pf/connections', { handle: 'the_blocked' })
    await k.send(b.pc, 'POST', '/v1/pf/connections/accept', { handle: 'the_blocker' })
    const nobody = (await k.view(a.pc, 'no_such_person')).data
    const told = k.lastEvent(b.id)
    expect((await k.send(a.pc, 'POST', '/v1/pf/blocks', { handle: 'the_blocked' })).data).toEqual({ blocked: 'the_blocked' })
    expect(code(await k.send(a.pc, 'POST', '/v1/pf/blocks', { handle: 'the_blocker' }))).toBe('400 bad_request')
    expect(k.lastEvent(b.id)).toBe(told)
    for (const [x, other] of [[a, 'the_blocked'], [b, 'the_blocker']] as const) {
      expect(await k.search(x.pc, 'blockword'), other).toEqual([])
      expect(await k.search(x.pc, other), other).toEqual([])
      expect((await k.view(x.pc, other)).data, other).toEqual(nobody)
      expect((await k.send(x.pc, 'POST', '/v1/pf/connections', { handle: other })).data, other).toEqual(nobody)
      expect(await k.lists(x.pc), other).toEqual({ connections: [], incoming: [], outgoing: [] })
    }
    // the blocked one cannot block back somebody they cannot see; everybody else sees both
    expect((await k.send(b.pc, 'POST', '/v1/pf/blocks', { handle: 'the_blocker' })).data).toEqual(nobody)
    expect((await k.search(c.pc, 'blockword')).sort()).toEqual(['the_blocked', 'the_blocker'])
    // only the blocker has the list, and only the blocker can lift it
    expect((await k.send(a.pc, 'GET', '/v1/pf/blocks')).data.blocked).toMatchObject([{ handle: 'the_blocked', name: 'The Blocked' }])
    expect((await k.send(b.pc, 'GET', '/v1/pf/blocks')).data.blocked).toEqual([])
    expect(code(await k.send(b.pc, 'POST', '/v1/pf/blocks/remove', { handle: 'the_blocker' }))).toBe('404 not_found')
    expect((await k.send(a.pc, 'POST', '/v1/pf/blocks/remove', { handle: 'the_blocked' })).data).toEqual({ unblocked: 'the_blocked' })
    expect(await k.search(b.pc, 'the_blocker')).toEqual(['the_blocker'])
    expect((await k.view(a.pc, 'the_blocked')).data.person).toMatchObject({ relation: 'none' })
  })

  it('every change needs the device\'s signature; a ticket reads none of this; a deleted account leaves nothing behind', async () => {
    const a = await k.person('leaves_soon', 'Leaves Soon', 'Leaveword')
    const b = await k.person('stays_here', 'Stays Here')
    await k.send(a.pc, 'POST', '/v1/pf/connections', { handle: 'stays_here' })
    await k.send(b.pc, 'POST', '/v1/pf/connections/accept', { handle: 'leaves_soon' })
    await k.send(b.pc, 'POST', '/v1/pf/blocks', { handle: 'leaves_soon' })
    const t = await k.ticket(a.pc)
    for (const [method, uri] of [['GET', '/v1/pf/people?q=stays'], ['GET', '/v1/pf/people/stays_here'], ['GET', '/v1/pf/connections'], ['POST', '/v1/pf/connections'], ['POST', '/v1/pf/blocks'], ['GET', '/v1/pf/blocks']] as const) {
      expect(code(await k.raw(method, uri, { 'X-Ab-Ticket': t }, method === 'POST' ? '{"handle":"stays_here"}' : '')), `${method} ${uri}`).toBe('401 unsigned')
    }
    expect(code(await k.send(a.pc, 'DELETE', '/v1/pf/account'))).toBe('200 ok')
    for (const [table, where] of [['pf_profiles', `account_id = '${a.id}'`], ['pf_search', `account_id = '${a.id}'`], ['pf_connections', `a = '${a.id}' OR b = '${a.id}'`], ['pf_blocks', `blocker = '${a.id}' OR blocked = '${a.id}'`]] as const) {
      expect(JSON.parse(k.sql(`SELECT COUNT(*) FROM ${table} WHERE ${where}`))[0][0], table).toBe(0)
    }
    expect(await k.search(b.pc, 'leaveword')).toEqual([])
    expect((await k.send(b.pc, 'GET', '/v1/pf/blocks')).data.blocked).toEqual([])
  })

  it('a search answers at most 20 people and says when there are more', async () => {
    const me = await k.person('counts_them', 'Counts Them')
    for (let i = 0; i < 22; i++) await k.person(`crowd_${String(i).padStart(2, '0')}`, 'Crowd Member', 'Crowdword')
    const r = await k.send(me.pc, 'GET', '/v1/pf/people?q=crowdword')
    expect(r.data.people).toHaveLength(20)
    expect(r.data.more).toBe(true)
    expect(r.data.people[0].handle).toBe('crowd_00')
  }, 120_000)
})

describe.skipIf(!havePhp)('people at the gateway (PHP): the brakes', () => {
  it('searches a minute, new requests a day, and requests waiting for an answer are limited per account', async () => {
    const gw = await startTestGateway([SECRET, `'rate_search' => 2`, `'connect_per_day' => 3`, `'connect_per_day_new' => 3`, `'connect_pending_max' => 2`])
    const k = peopleKit(() => gw)
    try {
      const me = await k.person('eager_one', 'Eager One')
      for (const h of ['target_a', 'target_b', 'target_c', 'target_d']) await k.person(h, 'Target')
      await roomInThisMinute(10)
      expect(code(await k.send(me.pc, 'GET', '/v1/pf/people?q=target'))).toBe('200 ok')
      expect(code(await k.send(me.pc, 'GET', '/v1/pf/people?q=target'))).toBe('200 ok')
      expect(code(await k.send(me.pc, 'GET', '/v1/pf/people?q=target'))).toBe('429 rate_limited')
      expect(code(await k.send(me.pc, 'POST', '/v1/pf/connections', { handle: 'target_a' }))).toBe('201 ok')
      expect(code(await k.send(me.pc, 'POST', '/v1/pf/connections', { handle: 'target_b' }))).toBe('201 ok')
      // two are waiting: no third until one is answered or taken back
      expect(code(await k.send(me.pc, 'POST', '/v1/pf/connections', { handle: 'target_c' }))).toBe('409 too_many_requests')
      expect(code(await k.send(me.pc, 'POST', '/v1/pf/connections/remove', { handle: 'target_a' }))).toBe('200 ok')
      // and the day's count goes on: the tries above counted
      expect(code(await k.send(me.pc, 'POST', '/v1/pf/connections', { handle: 'target_c' }))).toBe('429 rate_limited')
    } finally {
      gw.stop()
    }
  }, 120_000)
})
