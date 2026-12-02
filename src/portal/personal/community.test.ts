import { describe, expect, it } from 'vitest'
import {
  HANDLE_RE, circleEvent, connectionEvent, dayText, eventOpensConnections, eventText, handleFromName, isWebLink, joinProblem, linksProblem, messageEvent, newestCircleEvent, newestConnectionEvent,
  newestMessageEvent, parseLinks, parseSkills, partingWords, profileProblem, relationAction, searchProblem, skillsProblem, tidyHandle,
  type CircleChannel, type CircleRole, type CommunityEvent, type ListedConversation, type Msg, type Relation,
} from './communityApi'
import {
  LEFT_NAME, actionWords, canManage, channelNote, channelProblem, circleProblem, circlesBadge, firstChannel, invitable, peopleOf, personActions, senderName, sortChannels,
  tidyChannel,
} from './circleRules'
import {
  ASK_EVERY_MS, DELETED_TEXT, PAUSE_AFTER_MS, UNREADABLE_TEXT, atBottom, chatPhase, dayKey, dayLabel, groupByDay, isClosed, isTooFast, listTime, markDeleted, markSent,
  mergeMessages, messageText, newClientId, newestSeq, noteActivity, noteAsked, oldestSeq, pendingMessage, previewText, readTarget, sendable, shouldAsk,
  sortConversations, startChat, timeText, totalUnread, withState, type ChatMessage,
} from './communityChat'

const event = (kind: string, ref: string, seq = 1): CommunityEvent => ({ seq, kind, ref, at: '' })

describe('the Community page', () => {
  it('tidies a handle as it is typed and suggests one from the name', () => {
    expect(tidyHandle('  @Asha Rao ')).toBe('asha_rao')
    expect(tidyHandle('Asha-Rao')).toBe('asha_rao')
    expect(tidyHandle('x'.repeat(40))).toHaveLength(30)
    expect(handleFromName('Asha Rao')).toBe('asha_rao')
    expect(handleFromName('Émile Zola')).toBe('emile_zola')
    expect(handleFromName('3M Dev')).toBe('m_dev')
    expect(HANDLE_RE.test(handleFromName('Asha Rao'))).toBe(true)
  })
  it('says what stops joining', () => {
    expect(joinProblem('asha_rao', 'Asha Rao')).toBe('')
    expect(joinProblem('asha_rao', ' ')).toMatch(/name/)
    for (const h of ['ab', '1abc', 'has space', 'UPPER', '']) expect(joinProblem(h, 'Asha Rao'), h).toMatch(/handle/)
  })
  it('words a notice, and says so when a newer kind arrives than this copy knows', () => {
    expect(eventText(event('notice', 'welcome'), 'asha_rao')).toMatch(/Welcome.*@asha_rao/)
    expect(eventText(event('notice', 'other'), 'asha_rao')).toBe('A notice from PA Studio.')
    expect(eventText(event('task', 't1'), 'asha_rao')).toMatch(/update PA Studio/)
  })
  it('words a notice about a message, and opens its conversation', () => {
    const id = 'cnv_0123456789abcdef01234567'
    expect(eventText(event('message', id), 'asha_rao')).toBe('You have a new message.')
    expect(messageEvent(event('message', id))).toBe(id)
    for (const ref of ['', 'a b', '<b>', '../x', 'x'.repeat(65)]) expect(messageEvent(event('message', ref)), ref).toBeNull()
    expect(messageEvent(event('notice', id))).toBeNull()
    expect(eventOpensConnections(event('message', id))).toBe(false)
    expect(newestMessageEvent([])).toBe(0)
    expect(newestMessageEvent([event('message', id, 4), event('connection', 'request:a_b', 9), event('message', id, 6)])).toBe(6)
    expect(newestConnectionEvent([event('message', id, 4)])).toBe(0)
  })
})

describe('the Community page: notices about connections', () => {
  it('words a request and an accepted request', () => {
    expect(eventText(event('connection', 'request:ravi_k'), 'asha_rao')).toBe('@ravi_k wants to connect.')
    expect(eventText(event('connection', 'accepted:ravi_k'), 'asha_rao')).toBe('@ravi_k accepted your request. You are connected.')
  })
  it('falls back for a connection notice it does not know, or one without a real handle', () => {
    for (const ref of ['removed:ravi_k', 'request:', 'request', ':ravi_k', 'request:<b>x</b>', 'request:Ravi K', '']) {
      expect(connectionEvent(event('connection', ref)), ref).toBeNull()
      expect(eventText(event('connection', ref), 'asha_rao'), ref).toMatch(/update PA Studio/)
    }
    expect(connectionEvent(event('notice', 'request:ravi_k'))).toBeNull()
  })
  it('offers "Open" only on a request', () => {
    expect(eventOpensConnections(event('connection', 'request:ravi_k'))).toBe(true)
    expect(eventOpensConnections(event('connection', 'accepted:ravi_k'))).toBe(false)
    expect(eventOpensConnections(event('notice', 'welcome'))).toBe(false)
  })
  it('finds the newest notice about connections', () => {
    expect(newestConnectionEvent([])).toBe(0)
    expect(newestConnectionEvent([event('notice', 'welcome', 9)])).toBe(0)
    expect(newestConnectionEvent([event('connection', 'request:a_b', 4), event('notice', 'welcome', 9), event('connection', 'accepted:a_b', 7)])).toBe(7)
  })
})

describe('the Community page: the profile', () => {
  it('turns the skills text into a list', () => {
    expect(parseSkills('')).toEqual([])
    expect(parseSkills(' , ,, ')).toEqual([])
    expect(parseSkills('Excel,  Book   keeping , c#, node.js')).toEqual(['excel', 'book keeping', 'c#', 'node.js'])
    expect(parseSkills('excel, Excel, EXCEL')).toEqual(['excel'])
    expect(parseSkills('tax\naudit; c++')).toEqual(['tax', 'audit', 'c++'])
  })
  it('says what is wrong with skills', () => {
    expect(skillsProblem([])).toBe('')
    expect(skillsProblem(['excel', 'c#', 'c++', 'node.js', 'e-mail', 'iso 9001'])).toBe('')
    expect(skillsProblem(Array.from({ length: 20 }, (_, i) => `skill ${i}`))).toBe('')
    expect(skillsProblem(Array.from({ length: 21 }, (_, i) => `skill ${i}`))).toMatch(/At most 20/)
    expect(skillsProblem(['x'.repeat(30)])).toBe('')
    expect(skillsProblem(['x'.repeat(31)])).toMatch(/at most 30 characters/)
    for (const bad of ['r&d', 'café', 'a/b', 'Excel', '<b>']) expect(skillsProblem([bad]), bad).toMatch(/cannot be saved as a skill/)
  })
  it('turns the links text into a list', () => {
    expect(parseLinks('')).toEqual([])
    expect(parseLinks('\n  \n')).toEqual([])
    expect(parseLinks(' https://a.example \r\n\nhttps://b.example/x?y=1\nhttps://a.example')).toEqual(['https://a.example', 'https://b.example/x?y=1'])
  })
  it('lets only https links be links', () => {
    for (const ok of ['https://a.example', 'https://a.example/path?q=1#top']) expect(isWebLink(ok), ok).toBe(true)
    for (const bad of ['http://a.example', 'javascript:alert(1)', 'a.example', 'https://', 'https://a b', ' https://a.example', 'HTTPS://a.example', 'data:text/html,x', '']) expect(isWebLink(bad), bad).toBe(false)
  })
  it('says what is wrong with links', () => {
    expect(linksProblem([])).toBe('')
    expect(linksProblem(Array.from({ length: 5 }, (_, i) => `https://a.example/${i}`))).toBe('')
    expect(linksProblem(Array.from({ length: 6 }, (_, i) => `https://a.example/${i}`))).toMatch(/At most 5/)
    expect(linksProblem(['https://a.example', 'www.b.example'])).toMatch(/starts with https:\/\/.*www\.b\.example/)
  })
  it('says what stops saving the profile', () => {
    const good = { name: 'Asha Rao', headline: 'Bookkeeper', about: 'Line one.\nLine two.', skills: 'excel, tax', links: 'https://a.example' }
    expect(profileProblem(good)).toBe('')
    expect(profileProblem({ ...good, headline: '', about: '', skills: '', links: '' })).toBe('')
    expect(profileProblem({ ...good, name: ' a ' })).toMatch(/name/)
    expect(profileProblem({ ...good, name: 'x'.repeat(81) })).toMatch(/80/)
    expect(profileProblem({ ...good, headline: 'x'.repeat(161) })).toMatch(/160/)
    expect(profileProblem({ ...good, about: 'x'.repeat(2001) })).toMatch(/2000/)
    expect(profileProblem({ ...good, about: 'x'.repeat(2000) })).toBe('')
    expect(profileProblem({ ...good, skills: 'excel, r&d' })).toMatch(/skill/)
    expect(profileProblem({ ...good, links: 'http://a.example' })).toMatch(/https/)
  })
})

describe('the Community page: people', () => {
  it('needs 2 to 60 characters to search', () => {
    expect(searchProblem('')).toMatch(/at least 2/)
    expect(searchProblem(' a ')).toMatch(/at least 2/)
    expect(searchProblem('ab')).toBe('')
    expect(searchProblem('x'.repeat(60))).toBe('')
    expect(searchProblem('x'.repeat(61))).toMatch(/at most 60/)
  })
  it('offers one action for a person, by how they stand to me', () => {
    expect(relationAction('none')).toEqual({ label: 'Connect', act: 'connect' })
    expect(relationAction('incoming')).toEqual({ label: 'Accept', act: 'accept' })
    expect(relationAction('outgoing')).toEqual({ label: 'Request sent', act: null })
    expect(relationAction('connected')).toEqual({ label: 'Connected', act: null })
    expect(relationAction('self').act).toBeNull()
    expect(relationAction('later' as Relation).act).toBeNull()
  })
  it('says honestly what removing, taking back and blocking do', () => {
    const who = { handle: 'ravi_k', name: 'Ravi K' }
    expect(partingWords('remove', who)).toMatchObject({ title: 'Remove Ravi K from your connections?', confirm: 'Remove' })
    expect(partingWords('remove', who).sentence).toMatch(/ends for both of you/)
    expect(partingWords('takeBack', who)).toMatchObject({ confirm: 'Take back' })
    expect(partingWords('takeBack', who).sentence).toMatch(/@ravi_k is withdrawn/)
    expect(partingWords('block', who)).toMatchObject({ title: 'Block Ravi K?', confirm: 'Block' })
    expect(partingWords('block', who).sentence).toMatch(/neither of you finds or sees the other.*not told/)
  })
  it('writes a day, and nothing for a broken date', () => {
    expect(dayText('2026-11-30T10:00:00Z')).toMatch(/2026/)
    for (const bad of [undefined, null, '', 'soon']) expect(dayText(bad)).toBe('')
  })
})

const T0 = 1_000_000
const msg = (seq: number, mine = false, text: string | null = `m${seq}`, more: Partial<Msg> = {}): Msg => ({ seq, mine, text, at: '2026-11-30T10:00:00Z', deleted: false, ...more })
const seqs = (list: ChatMessage[]) => list.map((m) => m.seq ?? m.clientId)
const local = (y: number, mo: number, d: number, h = 12, mi = 0) => new Date(y, mo - 1, d, h, mi).toISOString()

describe('the Community page: the active conversation rule', () => {
  it('asks once a second and pauses after two minutes', () => {
    expect(ASK_EVERY_MS).toBe(1000)
    expect(PAUSE_AFTER_MS).toBe(120_000)
  })
  it('is active when opened and asks at once', () => {
    const s = startChat(T0)
    expect(chatPhase(s, T0)).toBe('active')
    expect(shouldAsk(s, T0, false, false)).toBe(true)
  })
  it('pauses exactly 120 s after the last activity', () => {
    const s = startChat(T0)
    expect(chatPhase(s, T0 + 119_999)).toBe('active')
    expect(chatPhase(s, T0 + 120_000)).toBe('paused')
    expect(chatPhase(s, T0 + 500_000)).toBe('paused')
  })
  it('counts the two minutes again from every activity', () => {
    const s = noteActivity(startChat(T0), T0 + 119_000)
    expect(chatPhase(s, T0 + 120_000)).toBe('active')
    expect(chatPhase(s, T0 + 238_999)).toBe('active')
    expect(chatPhase(s, T0 + 239_000)).toBe('paused')
  })
  it('asks at most once per 1000 ms', () => {
    const s = noteAsked(startChat(T0), T0)
    for (const later of [0, 1, 250, 999]) expect(shouldAsk(s, T0 + later, false, false), String(later)).toBe(false)
    expect(shouldAsk(s, T0 + 1000, false, false)).toBe(true)
    // a screen that looks every 250 ms starts one request a second, not four
    let state = startChat(T0)
    let asked = 0
    for (let t = T0; t < T0 + 10_000; t += 250) if (shouldAsk(state, t, false, false)) { asked++; state = noteAsked(state, t) }
    expect(asked).toBe(10)
  })
  it('never asks while one request is on its way', () => {
    const s = noteAsked(startChat(T0), T0)
    expect(shouldAsk(s, T0 + 5000, false, true)).toBe(false)
    expect(shouldAsk(startChat(T0), T0, false, true)).toBe(false)
    expect(shouldAsk(s, T0 + 5000, false, false)).toBe(true)
  })
  it('never asks while the window is hidden, and asks at once when it is shown again', () => {
    const s = noteAsked(startChat(T0), T0)
    for (const later of [1000, 30_000, 119_999]) expect(shouldAsk(s, T0 + later, true, false), String(later)).toBe(false)
    expect(shouldAsk(s, T0 + 30_000, false, false)).toBe(true)
    // shown again after the two minutes went by: paused, so it stays quiet
    expect(shouldAsk(s, T0 + 120_000, false, false)).toBe(false)
  })
  it('never asks while paused', () => {
    const s = noteAsked(startChat(T0), T0 + 119_500)
    for (const later of [120_000, 121_000, 900_000]) expect(shouldAsk(s, T0 + later, false, false), String(later)).toBe(false)
  })
  it('is active again after an activity or "Continue", and asks at once', () => {
    const paused = noteAsked(startChat(T0), T0 + 119_900)
    const back = noteActivity(paused, T0 + 300_000)
    expect(chatPhase(back, T0 + 300_000)).toBe('active')
    expect(shouldAsk(back, T0 + 300_000, false, false)).toBe(true)
    // just past the two minutes, less than a second after the last request: still at once
    const quick = noteActivity(paused, T0 + 120_100)
    expect(shouldAsk(quick, T0 + 120_100, false, false)).toBe(true)
    expect(shouldAsk(noteActivity(paused, T0 + 300_000), T0 + 300_000, true, false)).toBe(false)
  })
  it('does not ask faster because of an activity while active', () => {
    const s = noteActivity(noteAsked(startChat(T0), T0 + 5000), T0 + 5300)
    expect(shouldAsk(s, T0 + 5300, false, false)).toBe(false)
    expect(shouldAsk(s, T0 + 6000, false, false)).toBe(true)
  })
  it('keeps asking when the clock is set back', () => {
    expect(shouldAsk(noteAsked(startChat(T0), T0 + 5000), T0 + 100, false, false)).toBe(true)
  })
  it('knows "too fast" and "no longer connected" among what the server refuses', () => {
    expect(isTooFast({ code: 'rate_limited' })).toBe(true)
    for (const e of [{ code: 'denied' }, new Error('x'), null, undefined, 'rate_limited']) expect(isTooFast(e)).toBe(false)
    expect(isClosed({ code: 'denied' })).toBe(true)
    expect(isClosed({ code: 'not-found' })).toBe(true)
    for (const e of [{ code: 'conflict' }, { code: 'rate_limited' }, { code: 'unavailable' }, null]) expect(isClosed(e)).toBe(false)
  })
})

describe('the Community page: the messages of a conversation', () => {
  it('makes an id per message that the server accepts', () => {
    const ids = Array.from({ length: 200 }, () => newClientId())
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]{16,40}$/)
    expect(new Set(ids).size).toBe(200)
  })
  it('says what can be sent', () => {
    expect(sendable('')).toBe('')
    expect(sendable(' \n\t ')).toBe('')
    expect(sendable('  Hello\r\nthere  ')).toBe('Hello\nthere')
    expect(sendable('x'.repeat(4000))).toHaveLength(4000)
    expect(sendable('x'.repeat(4001))).toBe('')
  })
  it('keeps the messages in order, each once', () => {
    expect(mergeMessages([], [])).toEqual([])
    expect(seqs(mergeMessages([msg(3), msg(4)], [msg(5), msg(6)]))).toEqual([3, 4, 5, 6])
    expect(seqs(mergeMessages([msg(5), msg(6)], [msg(4), msg(3)]))).toEqual([3, 4, 5, 6])
    expect(seqs(mergeMessages([msg(3), msg(4)], [msg(4), msg(5), msg(5)]))).toEqual([3, 4, 5])
    // the newer copy of a message wins
    expect(mergeMessages([msg(4, false, 'old')], [msg(4, false, null, { deleted: true })])[0]).toMatchObject({ seq: 4, text: null, deleted: true })
  })
  it('keeps mine that are on their way after the others, in the order written', () => {
    const a = pendingMessage('first', 'client_id_aaaaaaaa', '2026-11-30T10:01:00Z')
    const b = pendingMessage('second', 'client_id_bbbbbbbb', '2026-11-30T10:02:00Z')
    expect(a).toMatchObject({ seq: null, mine: true, text: 'first', state: 'sending', deleted: false })
    let list = mergeMessages([msg(1)], [a])
    list = mergeMessages(list, [b])
    list = mergeMessages(list, [msg(2), msg(3)])
    expect(seqs(list)).toEqual([1, 2, 3, 'client_id_aaaaaaaa', 'client_id_bbbbbbbb'])
    // the same one again does not double it
    expect(seqs(mergeMessages(list, [a]))).toEqual([1, 2, 3, 'client_id_aaaaaaaa', 'client_id_bbbbbbbb'])
  })
  it('puts the real message in the place of mine when the server took it', () => {
    const a = pendingMessage('first', 'client_id_aaaaaaaa', '2026-11-30T10:01:00Z')
    const b = pendingMessage('second', 'client_id_bbbbbbbb', '2026-11-30T10:02:00Z')
    const list = markSent(mergeMessages([msg(1)], [a, b]), 'client_id_aaaaaaaa', 2, '2026-11-30T10:01:05Z')
    expect(seqs(list)).toEqual([1, 2, 'client_id_bbbbbbbb'])
    expect(list[1]).toMatchObject({ seq: 2, mine: true, text: 'first', at: '2026-11-30T10:01:05Z', clientId: 'client_id_aaaaaaaa' })
    expect(list[1].state).toBeUndefined()
    // an id that is not waiting changes nothing
    expect(markSent(list, 'client_id_zzzzzzzz', 9, '')).toBe(list)
    // the real one with its clientId among the incoming does the same
    expect(seqs(mergeMessages(list, [{ ...msg(3, true, 'second'), clientId: 'client_id_bbbbbbbb' }]))).toEqual([1, 2, 3])
  })
  it('does not double mine when it comes back from the server before the answer to the send', () => {
    const a = pendingMessage('first', 'client_id_aaaaaaaa', '2026-11-30T10:01:00Z')
    const early = mergeMessages(mergeMessages([msg(1)], [a]), [msg(2, true, 'first')])
    expect(seqs(early)).toEqual([1, 2, 'client_id_aaaaaaaa'])
    const done = markSent(early, 'client_id_aaaaaaaa', 2, '2026-11-30T10:01:05Z')
    expect(seqs(done)).toEqual([1, 2])
    // and the other way round: answered first, fetched after
    const late = mergeMessages(markSent(mergeMessages([msg(1)], [a]), 'client_id_aaaaaaaa', 2, ''), [msg(2, true, 'first')])
    expect(seqs(late)).toEqual([1, 2])
    expect(late[1].clientId).toBe('client_id_aaaaaaaa')
  })
  it('keeps the order when my message is answered before an earlier one of the other person is fetched', () => {
    const a = pendingMessage('mine', 'client_id_aaaaaaaa', '')
    const sent = markSent(mergeMessages([msg(8)], [a]), 'client_id_aaaaaaaa', 10, '')
    expect(seqs(mergeMessages(sent, [msg(9), msg(10, true, 'mine')]))).toEqual([8, 9, 10])
  })
  it('marks one of mine as not sent and as being sent again, with the same id and text', () => {
    const a = pendingMessage('first', 'client_id_aaaaaaaa', '')
    const failed = withState(mergeMessages([msg(1)], [a]), 'client_id_aaaaaaaa', 'failed')
    expect(failed[1]).toMatchObject({ seq: null, state: 'failed', text: 'first', clientId: 'client_id_aaaaaaaa' })
    expect(withState(failed, 'client_id_aaaaaaaa', 'sending')[1]).toMatchObject({ state: 'sending', text: 'first', clientId: 'client_id_aaaaaaaa' })
    expect(failed[0].state).toBeUndefined()
  })
  it('takes the text of a deleted message away', () => {
    const list = markDeleted([msg(1), msg(2, true)], 2)
    expect(list[1]).toMatchObject({ seq: 2, text: null, deleted: true })
    expect(list[0]).toMatchObject({ seq: 1, text: 'm1', deleted: false })
  })
  it('finds the newest and the oldest message of the server', () => {
    const list = mergeMessages([msg(7), msg(5)], [pendingMessage('x', 'client_id_aaaaaaaa', '')])
    expect(newestSeq(list)).toBe(7)
    expect(oldestSeq(list)).toBe(5)
    expect(newestSeq([])).toBe(0)
    expect(oldestSeq([])).toBeNull()
    expect(oldestSeq([pendingMessage('x', 'client_id_aaaaaaaa', '')])).toBeNull()
  })
  it('marks as read once per new newest message of the other person', () => {
    expect(readTarget([], 0)).toBeNull()
    expect(readTarget([msg(1), msg(2)], 0)).toBe(2)
    expect(readTarget([msg(1), msg(2)], 2)).toBeNull()
    expect(readTarget([msg(1), msg(2), msg(3)], 2)).toBe(3)
    // what I sent is read already; one of mine on its way changes nothing
    expect(readTarget([msg(1), msg(2, true)], 0)).toBeNull()
    expect(readTarget(mergeMessages([msg(1), msg(2)], [pendingMessage('x', 'client_id_aaaaaaaa', '')]), 2)).toBeNull()
  })
  it('knows when the view is at its newest message', () => {
    expect(atBottom(1000, 600, 400)).toBe(true)
    expect(atBottom(1000, 560, 400)).toBe(true)
    expect(atBottom(1000, 500, 400)).toBe(false)
    expect(atBottom(300, 0, 400)).toBe(true)
  })
})

describe('the Community page: the list of conversations', () => {
  const listed = (handle: string, lastAt: string, unread = 0): ListedConversation => ({ id: `cnv_${handle}`, with: { handle, name: handle, headline: '' }, unread, lastSeq: 0, readSeq: 0, lastAt, last: null })
  it('shows the newest conversation first and adds up what is unread', () => {
    const list = [listed('a_a', '2026-11-28T10:00:00Z', 2), listed('b_b', '2026-11-30T10:00:00Z'), listed('c_c', 'soon', 3), listed('d_d', '2026-11-29T10:00:00Z', 1)]
    expect(sortConversations(list).map((c) => c.with.handle)).toEqual(['b_b', 'd_d', 'a_a', 'c_c'])
    expect(list[0].with.handle).toBe('a_a')
    expect(totalUnread(list)).toBe(6)
    expect(totalUnread([])).toBe(0)
    expect(totalUnread(null)).toBe(0)
  })
  it('writes one line about the last message', () => {
    expect(previewText(null)).toBe('No messages yet.')
    expect(previewText(msg(1, false, 'Hello there'))).toBe('Hello there')
    expect(previewText(msg(1, true, 'Hello there'))).toBe('You: Hello there')
    expect(previewText(msg(1, true, 'Line one\n\n  line two'))).toBe('You: Line one line two')
    expect(previewText(msg(1, false, 'x'.repeat(500)))).toBe(`${'x'.repeat(140)}...`)
    expect(previewText(msg(1, true, null, { deleted: true }))).toBe(DELETED_TEXT)
    expect(previewText(msg(1, false, null, { unreadable: true }))).toBe(UNREADABLE_TEXT)
  })
  it('says what a deleted or an unreadable message shows', () => {
    expect(DELETED_TEXT).toBe('This message was deleted.')
    expect(UNREADABLE_TEXT).toBe('This message cannot be opened on this computer.')
    expect(messageText(msg(1, false, 'a <b>plain</b> text'))).toBe('a <b>plain</b> text')
    expect(messageText(msg(1, false, null, { deleted: true }))).toBe(DELETED_TEXT)
    expect(messageText(msg(1, false, null, { unreadable: true }))).toBe(UNREADABLE_TEXT)
    expect(messageText(msg(1, false, null))).toBe('')
  })
  it('writes the time for today and the date for another day', () => {
    const now = new Date(2026, 10, 30, 15, 0).getTime()
    expect(dayKey(local(2026, 11, 30, 9, 5))).toBe('2026-11-30')
    expect(dayKey(local(2026, 1, 2, 0, 0))).toBe('2026-01-02')
    expect(dayKey('soon')).toBe('')
    expect(timeText(local(2026, 11, 30, 9, 5))).toMatch(/9.05/)
    expect(timeText('soon')).toBe('')
    expect(listTime(local(2026, 11, 30, 9, 5), now)).toBe(timeText(local(2026, 11, 30, 9, 5)))
    expect(listTime(local(2026, 11, 29, 23, 59), now)).toMatch(/2026/)
    expect(listTime('soon', now)).toBe('')
  })
  it('names the days on the dividers', () => {
    const now = new Date(2026, 11, 1, 0, 30).getTime()
    expect(dayLabel(local(2026, 12, 1, 0, 5), now)).toBe('Today')
    expect(dayLabel(local(2026, 11, 30, 23, 55), now)).toBe('Yesterday')
    expect(dayLabel(local(2026, 11, 29), now)).toMatch(/2026/)
    expect(dayLabel('soon', now)).toBe('')
  })
  it('cuts the messages where the day changes', () => {
    const at = (seq: number, iso: string) => ({ seq, at: iso })
    const groups = groupByDay([at(1, local(2026, 11, 29, 9)), at(2, local(2026, 11, 29, 23, 59)), at(3, local(2026, 11, 30, 0, 1)), at(4, local(2026, 12, 1))])
    expect(groups.map((g) => [g.day, g.items.map((m) => m.seq)])).toEqual([['2026-11-29', [1, 2]], ['2026-11-30', [3]], ['2026-12-01', [4]]])
    expect(groups[0].at).toBe(local(2026, 11, 29, 9))
    expect(groupByDay([])).toEqual([])
  })
})

describe('the Community page: Circles', () => {
  const member = (id: string, role: CircleRole) => ({ id, handle: id, name: `Name ${id}`, headline: '', role, since: '' })
  const people = [member('own', 'owner'), member('adm', 'admin'), member('adm2', 'admin'), member('mem', 'member'), member('mem2', 'member')]
  const channel = (id: string, more: Partial<CircleChannel> = {}): CircleChannel => ({ id, name: id, post: 'everyone', archived: false, lastSeq: 0, readSeq: 0, unread: 0, lastAt: '', open: true, ...more })

  it('lets the owner do everything with the others, and nothing with themselves', () => {
    const me = { role: 'owner' as const }
    expect(personActions(me, people[0], 'own')).toEqual([])
    expect(personActions(me, people[1], 'own')).toEqual(['makeMember', 'remove', 'ban', 'handOver'])
    expect(personActions(me, people[3], 'own')).toEqual(['makeAdmin', 'remove', 'ban', 'handOver'])
  })
  it('lets an admin remove and ban plain members only', () => {
    const me = { role: 'admin' as const }
    expect(personActions(me, people[0], 'adm')).toEqual([])
    expect(personActions(me, people[1], 'adm')).toEqual([])
    expect(personActions(me, people[2], 'adm')).toEqual([])
    expect(personActions(me, people[3], 'adm')).toEqual(['remove', 'ban'])
  })
  it('lets a member do nothing with anybody', () => {
    for (const p of people) expect(personActions({ role: 'member' }, p, 'mem'), p.id).toEqual([])
  })
  it('never offers anything for the owner or for a role it does not know', () => {
    for (const role of ['owner', 'admin', 'member'] as const) expect(personActions({ role }, people[0], 'x'), role).toEqual([])
    expect(personActions({ role: 'later' as CircleRole }, people[3], 'x')).toEqual([])
    expect(canManage({ role: 'owner' })).toBe(true)
    expect(canManage({ role: 'admin' })).toBe(true)
    expect(canManage({ role: 'member' })).toBe(false)
  })
  it('asks before removing, banning and handing over, and not before changing a role', () => {
    const who = { handle: 'ravi_k', name: 'Ravi K' }
    expect(actionWords('remove', who, 'Builders')).toMatchObject({ title: 'Remove Ravi K from Builders?', confirm: 'Remove' })
    expect(actionWords('ban', who, 'Builders')?.sentence).toMatch(/@ravi_k.*cannot come back/)
    expect(actionWords('handOver', who, 'Builders')?.sentence).toMatch(/@ravi_k becomes the owner/)
    expect(actionWords('makeAdmin', who, 'Builders')).toBeNull()
    expect(actionWords('makeMember', who, 'Builders')).toBeNull()
  })
  it('names who wrote a message, and says so when they left', () => {
    expect(senderName(people, 'adm')).toBe('Name adm')
    expect(LEFT_NAME).toBe('Somebody who left')
    for (const gone of ['nobody', '', undefined]) expect(senderName(people, gone)).toBe(LEFT_NAME)
    expect(senderName([], 'adm')).toBe(LEFT_NAME)
  })
  it('says why a channel takes nothing from me', () => {
    expect(channelNote(channel('a'))).toBe('')
    expect(channelNote(channel('a', { post: 'admins', open: true }))).toBe('')
    expect(channelNote(channel('a', { post: 'admins', open: false }))).toBe('Only admins write here.')
    expect(channelNote(channel('a', { archived: true, open: false }))).toBe('This channel is archived.')
    expect(channelNote(channel('a', { post: 'admins', archived: true, open: false }))).toBe('This channel is archived.')
    expect(channelNote(channel('a', { open: false }))).toMatch(/right now/)
  })
  it('shows archived channels last and opens the first one in use', () => {
    const list = [channel('old', { archived: true }), channel('general'), channel('news', { post: 'admins' })]
    expect(sortChannels(list).map((c) => c.id)).toEqual(['general', 'news', 'old'])
    expect(firstChannel(list)?.id).toBe('general')
    expect(firstChannel([channel('old', { archived: true })])?.id).toBe('old')
    expect(firstChannel([])).toBeNull()
  })
  it('says what stops making a Circle or a channel', () => {
    expect(circleProblem('Builders', '')).toBe('')
    expect(circleProblem(' a ', '')).toMatch(/name/)
    expect(circleProblem('x'.repeat(60), 'y'.repeat(300))).toBe('')
    expect(circleProblem('x'.repeat(61), '')).toMatch(/60/)
    expect(circleProblem('Builders', 'y'.repeat(301))).toMatch(/300/)
    expect(tidyChannel('# General Talk')).toBe('general-talk')
    expect(tidyChannel('x'.repeat(40))).toHaveLength(30)
    for (const ok of ['general', 'q-and-a', 'a', '2026', 'x'.repeat(30)]) expect(channelProblem(ok), ok).toBe('')
    for (const bad of ['', 'General', 'a b', 'a_b', 'café', 'x'.repeat(31)]) expect(channelProblem(bad), bad).toMatch(/small letters/)
  })
  it('counts what is new in my Circles and words the number of people', () => {
    const card = { name: 'c', about: '', visibility: 'private' as const, members: 2 }
    expect(circlesBadge(null)).toBe(0)
    expect(circlesBadge({ circles: [{ ...card, id: 'a', role: 'owner', unread: 3 }, { ...card, id: 'b', role: 'member', unread: 0 }], invitations: [{ ...card, id: 'c', by: null }], requests: [{ ...card, id: 'd' }], limits: { join: 5, own: 1, members: 50 } })).toBe(4)
    expect(peopleOf(3, 50)).toBe('3 of 50 people')
  })
  it('offers only connections who are not in, invited or banned', () => {
    const mine = [{ handle: 'adm' }, { handle: 'inv' }, { handle: 'ban' }, { handle: 'free' }]
    expect(invitable(mine, { people, invited: [member('inv', 'member')], banned: [member('ban', 'member')] })).toEqual([{ handle: 'free' }])
    expect(invitable(mine, { people }).map((p) => p.handle)).toEqual(['inv', 'ban', 'free'])
  })
  it('words a notice about a Circle, and opens it', () => {
    const id = 'crc_0123456789abcdef01234567'
    expect(eventText(event('invite', id), 'asha_rao')).toBe('Something new in a Circle: an invitation or a request.')
    expect(circleEvent(event('invite', id))).toBe(id)
    for (const ref of ['', 'a b', '<b>', '../x']) expect(circleEvent(event('invite', ref)), ref).toBeNull()
    expect(circleEvent(event('message', id))).toBeNull()
    expect(messageEvent(event('invite', id))).toBeNull()
    expect(newestCircleEvent([])).toBe(0)
    expect(newestCircleEvent([event('invite', id, 4), event('connection', 'request:a_b', 9), event('message', id, 6)])).toBe(6)
  })
})
