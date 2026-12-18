import { describe, expect, it } from 'vitest'
import { PlatformError } from '@/platform'
import type { CommunityAnswer } from '@/phone/cloud-bridge'
import { asTab, communityTabs } from './phoneRules'
import { AWAY_LINE, AWAY_OFFLINE, AWAY_REFUSED, bridgeResult, communityRoute, isAway, isNetworkFailure, makeCommunityCall, splitPath, type Situation } from './communityTransport'
import {
  HANDLE_RE, circleEvent, connectionEvent, dayText, eventOpensConnections, eventText, handleFromName, isWebLink, joinProblem, linksProblem, messageEvent, newestCircleEvent, newestConnectionEvent,
  newestMessageEvent, newestTaskEvent, taskEvent, parseLinks, parseSkills, partingWords, profileProblem, relationAction, searchProblem, skillsProblem, tidyHandle,
  type CircleChannel, type CircleRole, type CommunityEvent, type ListedConversation, type Msg, type Post, type Relation,
} from './communityApi'
import {
  LEFT_NAME, actionWords, canManage, channelNote, channelProblem, circleProblem, circlesBadge, firstChannel, invitable, peopleOf, personActions, senderName, sortChannels,
  tidyChannel,
} from './circleRules'
import {
  ASK_EVERY_MS, DELETED_TEXT, PAUSE_AFTER_MS, UNREADABLE_TEXT, atBottom, chatPhase, dayKey, dayLabel, groupByDay, isClosed, isTooFast, listTime, markDeleted, markSent,
  mergeMessages, messageText, newClientId, newestSeq, noteActivity, noteAsked, oldestSeq, pendingMessage, previewText, readTarget, sendable, shouldAsk,
  sortConversations, startChat, timeText, totalUnread, withState, type ChatMessage, LIVE_ASK_EVERY_MS, LIVE_PAUSE_AFTER_MS } from './communityChat'
import { applyChanged, canEdit, markEdited, newDeviceLine, newDevices, readMark } from './communityChat'
import {
  SHARING_LABEL, TASK_ACTION_STATUS, assetKindLabel, bytesText, dueMoment, installsText, mayShare, reportProblem, shareable, sharingLabel, sharingState, sideOfListed, sideOfMessage, sortTasks,
  taskActions, taskProblem, taskStatusLabel, taskStatuses, withTaskStatuses,
} from './shareRules'
import {
  COMMENT_MAX, PHOTO_SIDE, PICTURE_SEND_BYTES, POST_MAX, POST_PICTURE_SIDE, addPage, agoText, base64Bytes, commentProblem, commentsLabel, dataUrlBase64, fitInside, initials,
  hiddenLine, isHttpsLink, lastStamp, likeLabel, moderationText, pictureSrc, pictureSteps, postEvent, postProblem, reportBody, reportNote, reportTitle,
} from './postRules'
import { APPEAL_MAX, APPEAL_MIN, MENTIONS_MAX, POST_PICTURES_MAX, REPOST_GONE, appealBody, appealLine, appealProblem, appealTitle, mentionParts, mentionsOf, postNoticeText, repostTarget } from './postRules'
import { memberEvent } from './communityApi'
import { CIRCLE_ARCHIVED_NOTE, TASKS_ONLY_NOTE, archiveWords, codeProblem, codeUse, isTasksChannel, joinedWords, newCodeProblem, tidyCode } from './circleRules'
import { TERM_LABEL, lentLine, sideOfChannelTask, termHint } from './shareRules'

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
    expect(eventText(event('poll', 'p1'), 'asha_rao')).toMatch(/update PA Studio/)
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
  it('while the doorbell is live: asks every 250 ms (its own server answers from memory) and pauses only after 30 minutes', () => {
    expect(LIVE_ASK_EVERY_MS).toBe(250)
    expect(LIVE_PAUSE_AFTER_MS).toBe(30 * 60_000)
    const s = noteAsked(startChat(T0), T0)
    expect(shouldAsk(s, T0 + 249, false, false, true)).toBe(false)
    expect(shouldAsk(s, T0 + 250, false, false, true)).toBe(true)
    expect(shouldAsk(s, T0 + 250, true, false, true)).toBe(false)
    expect(chatPhase(s, T0 + 120_000, true)).toBe('active')
    expect(chatPhase(s, T0 + 30 * 60_000 - 1, true)).toBe('active')
    expect(chatPhase(s, T0 + 30 * 60_000, true)).toBe('paused')
    // not live any more: the two-minute rule again
    expect(chatPhase(s, T0 + 120_000, false)).toBe('paused')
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

describe('the Community page: changed messages, "Read" and device codes', () => {
  it('puts a changed message in the place of the copy that is shown, and leaves out one that is not shown', () => {
    const list = mergeMessages([msg(5), { ...msg(6, true), clientId: 'client_id_aaaaaaaa' }, msg(7)], [pendingMessage('x', 'client_id_bbbbbbbb', '')])
    const next = applyChanged(list, [msg(6, true, 'new text', { edited: '2026-11-30T10:05:00Z' }), msg(7, false, null, { deleted: true }), msg(2, false, 'older than the view')])
    expect(seqs(next)).toEqual([5, 6, 7, 'client_id_bbbbbbbb'])
    expect(next[1]).toMatchObject({ seq: 6, text: 'new text', edited: '2026-11-30T10:05:00Z', clientId: 'client_id_aaaaaaaa' })
    expect(next[2]).toMatchObject({ seq: 7, text: null, deleted: true })
    // nothing of it is shown: the same list
    expect(applyChanged(list, [msg(2)])).toBe(list)
    expect(applyChanged(list, [])).toBe(list)
  })
  it('marks my message as edited once the server took the new text', () => {
    const list = markEdited([msg(1), msg(2, true, 'old')], 2, 'new', '2026-11-30T10:05:00Z')
    expect(list[1]).toMatchObject({ seq: 2, text: 'new', edited: '2026-11-30T10:05:00Z' })
    expect(list[0].edited).toBeUndefined()
    expect(markEdited([msg(2, true, null, { deleted: true })], 2, 'new', 'x')[0]).toMatchObject({ text: null, deleted: true })
  })
  it('offers "Edit" only on a plain message of mine that is shown, for the time the server gives', () => {
    const at = new Date('2026-11-30T10:00:00Z').getTime()
    const min = 60_000
    expect(canEdit(msg(1, true), at + 14 * min, 15 * min)).toBe(true)
    expect(canEdit(msg(1, true, 'x', { kind: 'text' }), at + 14 * min, 15 * min)).toBe(true)
    expect(canEdit(msg(1, true), at + 15 * min, 15 * min)).toBe(false)
    // the time is not known yet: not offered
    expect(canEdit(msg(1, true), at, 0)).toBe(false)
    expect(canEdit(msg(1, false), at, 15 * min)).toBe(false)
    expect(canEdit(msg(1, true, null, { deleted: true }), at, 15 * min)).toBe(false)
    expect(canEdit(msg(1, true, null, { unreadable: true }), at, 15 * min)).toBe(false)
    expect(canEdit(msg(1, true, 'x', { kind: 'task' }), at, 15 * min)).toBe(false)
    expect(canEdit(msg(1, true, 'x', { kind: 'asset' }), at, 15 * min)).toBe(false)
    expect(canEdit(msg(1, true, 'x', { at: 'not a date' }), at, 15 * min)).toBe(false)
    // one of mine that is still on its way
    expect(canEdit(pendingMessage('x', 'client_id_aaaaaaaa', '2026-11-30T10:00:00Z'), at, 15 * min)).toBe(false)
  })
  it('puts "Read" under the last of my messages the other person has read', () => {
    const list = mergeMessages([msg(1, true), msg(2), msg(3, true), msg(4, true), msg(5)], [pendingMessage('x', 'client_id_aaaaaaaa', '')])
    expect(readMark(list, 0)).toBeNull()
    expect(readMark(list, null)).toBeNull()
    expect(readMark(list, undefined)).toBeNull()
    expect(readMark(list, 1)).toBe(1)
    expect(readMark(list, 2)).toBe(1)
    expect(readMark(list, 3)).toBe(3)
    expect(readMark(list, 99)).toBe(4)
    // none of mine is read; a deleted one carries no mark
    expect(readMark([msg(1), msg(2, true)], 1)).toBeNull()
    expect(readMark([msg(1, true), msg(2, true, null, { deleted: true })], 2)).toBe(1)
  })
  it('says when the other person uses a new device, in a direct message only', () => {
    const codes = { kind: 'dm', mine: [{ id: 'dev_a', code: '11111 22222 33333 44444', here: true }], theirs: [{ id: 'dev_b', code: '1', isNew: false }, { id: 'dev_c', code: '2', isNew: true }] }
    expect(newDevices(null)).toEqual([])
    expect(newDevices(codes).map((d) => d.id)).toEqual(['dev_c'])
    expect(newDevices({ ...codes, kind: 'channel' })).toEqual([])
    expect(newDevices({ ...codes, theirs: [codes.theirs[0]!] })).toEqual([])
    expect(newDeviceLine('ravi_k')).toBe('@ravi_k uses a new device. Compare its code with them if you want to be sure.')
    expect(newDeviceLine('ravi_k', 2)).toBe('@ravi_k uses new devices. Compare their codes with them if you want to be sure.')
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

describe('the Community page: codes, archiving, who joined, tasks channels and the term of a shared template', () => {
  const cir = 'cir_0123456789abcdef01234567'
  it('takes an invitation code as it is typed by hand, and says what stops it', () => {
    expect(tidyCode(' abcde-fghjk mnpqr-stuvw ')).toBe('ABCDEFGHJKMNPQRSTUVW')
    expect(codeProblem('abcde-fghjk-mnpqr-stuvw')).toBe('')
    expect(codeProblem('ABCDE FGHJK MNPQR 23456')).toBe('')
    expect(codeProblem('  ')).toMatch(/Type the code/)
    // too short, too long, and the letters a code never has (I, L, O, 0, 1)
    for (const bad of ['ABCDE-FGHJK', 'ABCDE-FGHJK-MNPQR-STUVW-X', 'ABCDE-FGHJK-MNPQR-STUVI', 'ABCDE-FGHJK-MNPQR-STUV0', 'ABCDE-FGHJK-MNPQR-STU<>']) expect(codeProblem(bad), bad).toMatch(/20 letters and digits/)
    expect(joinedWords('Builders', 'member')).toBe('You are in Builders.')
    expect(joinedWords('Builders', 'requested')).toMatch(/asked to join Builders.*admin/)
  })
  it('checks the days and the people of a new code, and words how far one is used', () => {
    expect(newCodeProblem(7, 25)).toBe('')
    expect(newCodeProblem(1, 1)).toBe('')
    expect(newCodeProblem(30, 100)).toBe('')
    for (const days of [0, 31, 2.5, Number.NaN]) expect(newCodeProblem(days, 25), String(days)).toMatch(/1 to 30 days/)
    for (const uses of [0, 101, 1.5, Number.NaN]) expect(newCodeProblem(7, uses), String(uses)).toMatch(/1 to 100 people/)
    expect(codeUse({ uses: 25, used: 3 })).toBe('Used by 3 of 25 people')
    expect(codeUse({ uses: 1, used: 0 })).toBe('Used by 0 of 1 person')
  })
  it('an archived Circle is read only in every channel, whatever the channel allows', () => {
    const ch = { open: true, archived: false, post: 'everyone' as const }
    expect(channelNote(ch)).toBe('')
    expect(channelNote(ch, true)).toBe(CIRCLE_ARCHIVED_NOTE)
    expect(channelNote({ ...ch, post: 'admins', open: false }, true)).toBe(CIRCLE_ARCHIVED_NOTE)
    expect(archiveWords('Builders', false)).toMatchObject({ title: 'Archive Builders?', confirm: 'Archive' })
    expect(archiveWords('Builders', false).sentence).toMatch(/read only.*still read.*leave/)
    expect(archiveWords('Builders', true)).toMatchObject({ title: 'Bring Builders back?', confirm: 'Bring back' })
  })
  it('words a notice that somebody joined or left, and opens the Circle', () => {
    expect(memberEvent(event('member', `joined:${cir}:ravi_k`))).toEqual({ what: 'joined', circle: cir, handle: 'ravi_k' })
    expect(eventText(event('member', `joined:${cir}:ravi_k`), 'asha_rao')).toBe('@ravi_k joined a Circle you are in.')
    expect(eventText(event('member', `left:${cir}:ravi_k`), 'asha_rao')).toBe('@ravi_k left a Circle you are in.')
    expect(circleEvent(event('member', `left:${cir}:ravi_k`))).toBe(cir)
    // anything else in its place is not shown as if it were a name
    for (const ref of ['', cir, `kicked:${cir}:ravi_k`, `joined:${cir}:<b>`, `joined:a b:ravi_k`, `joined:${cir}`]) {
      expect(memberEvent(event('member', ref)), ref).toBeNull()
      expect(circleEvent(event('member', ref)), ref).toBeNull()
      expect(eventText(event('member', ref), 'asha_rao'), ref).toMatch(/update PA Studio/)
    }
    expect(memberEvent(event('invite', `joined:${cir}:ravi_k`))).toBeNull()
    expect(newestCircleEvent([event('invite', cir, 4), event('member', `joined:${cir}:ravi_k`, 8)])).toBe(8)
  })
  it('knows a tasks channel, and what stands in place of its composer', () => {
    expect(isTasksChannel({ type: 'tasks' })).toBe(true)
    expect(isTasksChannel({ type: 'chat' })).toBe(false)
    expect(isTasksChannel({})).toBe(false) // an older answer without a type is a conversation
    expect(TASKS_ONLY_NOTE).toMatch(/tasks only/)
    const t = { mine: false, from: { handle: 'asha_rao', name: 'Asha' } }
    expect(sideOfChannelTask(t, 'asha_rao')).toEqual({ forMe: false, fromMe: true })
    expect(sideOfChannelTask({ ...t, mine: true, from: { handle: 'ravi_k', name: 'Ravi' } }, 'asha_rao')).toEqual({ forMe: true, fromMe: false })
    expect(sideOfChannelTask(t, 'meera_s')).toEqual({ forMe: false, fromMe: false })
    expect(sideOfChannelTask(t, '')).toEqual({ forMe: false, fromMe: false })
    // somebody who is neither is offered nothing
    expect(taskActions('open', sideOfChannelTask(t, 'meera_s'))).toEqual([])
    expect(taskActions('open', sideOfChannelTask(t, 'asha_rao'))).toEqual(['cancel'])
  })
  it('words the two terms of a template shared into a Circle honestly', () => {
    expect(TERM_LABEL).toEqual({ copy: 'Keep a copy', member: 'Use while a member of this Circle' })
    expect(termHint('copy', 'Builders')).toMatch(/keeps it/)
    expect(termHint('member', 'Builders')).toMatch(/member of Builders.*their own PA Studio removes it.*already made from it stays/)
    expect(lentLine('Builders')).toBe('Yours while you are a member of Builders')
    expect(lentLine('')).toBe('Yours while you are a member of its Circle')
  })
})

describe('the Community page: working together', () => {
  const forMe = { forMe: true, fromMe: false }
  const fromMe = { forMe: false, fromMe: true }
  const neither = { forMe: false, fromMe: false }
  it('offers the person a task is for: done or decline, then open again, and nothing once it is cancelled', () => {
    expect(taskActions('open', forMe)).toEqual(['done', 'decline'])
    expect(taskActions('done', forMe)).toEqual(['reopen'])
    expect(taskActions('declined', forMe)).toEqual(['reopen'])
    expect(taskActions('cancelled', forMe)).toEqual([])
  })
  it('offers whoever gave a task: cancel, or open again', () => {
    expect(taskActions('open', fromMe)).toEqual(['cancel'])
    expect(taskActions('cancelled', fromMe)).toEqual(['reopen'])
    expect(taskActions('done', fromMe)).toEqual(['reopen'])
    expect(taskActions('declined', fromMe)).toEqual(['reopen', 'cancel'])
    for (const a of taskActions('declined', fromMe)) expect(['open', 'cancelled']).toContain(TASK_ACTION_STATUS[a])
  })
  it('offers nothing on a task between other people, and each thing once to somebody who is both', () => {
    for (const st of ['open', 'done', 'declined', 'cancelled'] as const) expect(taskActions(st, neither), st).toEqual([])
    expect(taskActions('open', { forMe: true, fromMe: true })).toEqual(['done', 'decline', 'cancel'])
    expect(taskActions('done', { forMe: true, fromMe: true })).toEqual(['reopen'])
  })
  it('knows how I stand to a task from its message, and from the list', () => {
    const task = { title: 'Send the list', details: '', due: null, assignee: 'acc_me', status: 'open' as const }
    expect(sideOfMessage({ mine: false, task }, 'acc_me')).toEqual(forMe)
    expect(sideOfMessage({ mine: true, task: { ...task, assignee: 'acc_other' } }, 'acc_me')).toEqual(fromMe)
    expect(sideOfMessage({ mine: false, task: { ...task, assignee: 'acc_other' } }, 'acc_me')).toEqual(neither)
    expect(sideOfMessage({ mine: false, task }, '')).toEqual(neither)
    expect(sideOfListed({ mine: true })).toEqual(forMe)
    expect(sideOfListed({ mine: false })).toEqual(fromMe)
  })
  it('words a status, and maps each press to the status it asks for', () => {
    expect(taskStatusLabel('open')).toBe('Open')
    expect(taskStatusLabel('declined')).toBe('Declined')
    expect(taskStatusLabel('later')).toBe('later')
    expect(TASK_ACTION_STATUS).toEqual({ done: 'done', decline: 'declined', reopen: 'open', cancel: 'cancelled' })
  })
  it('says what stops giving a task, and sends a due day as a moment on that day', () => {
    expect(taskProblem({ assignee: 'ravi_k', title: 'Send the list', details: '' })).toBe('')
    expect(taskProblem({ assignee: '', title: 'Send the list', details: '' })).toMatch(/who/)
    expect(taskProblem({ assignee: 'ravi_k', title: '  ', details: '' })).toMatch(/title/)
    expect(taskProblem({ assignee: 'ravi_k', title: 'x'.repeat(201), details: '' })).toMatch(/200/)
    expect(taskProblem({ assignee: 'ravi_k', title: 'x', details: 'y'.repeat(2001) })).toMatch(/2000/)
    expect(dueMoment('')).toBeUndefined()
    expect(dueMoment('tomorrow')).toBeUndefined()
    expect(dayKey(dueMoment('2026-12-24') ?? '')).toBe('2026-12-24')
  })
  it('puts the statuses the server has now on the task cards of this conversation only', () => {
    const task = { title: 't', details: '', due: null, assignee: 'a', status: 'open' as const }
    const list = [{ seq: 1, task }, { seq: 2 }, { seq: 3, task }, { seq: null, task }]
    const now = taskStatuses([{ conversation: 'c1', seq: 1, status: 'done' }, { conversation: 'c2', seq: 3, status: 'cancelled' }, { conversation: 'c1', seq: 2, status: 'done' }], 'c1')
    const out = withTaskStatuses(list, now)
    expect(out.map((m) => m.task?.status)).toEqual(['done', undefined, 'open', 'open'])
    expect(list[0]?.task?.status).toBe('open')
    expect(withTaskStatuses(out, now)).toBe(out) // nothing changed: the same list, so nothing is drawn again
  })
  it('lists open tasks first, then the newest change first', () => {
    const l = sortTasks([{ status: 'done', updatedAt: '2026-12-02T10:00:00Z' }, { status: 'open', updatedAt: '2026-12-01T10:00:00Z' }, { status: 'cancelled', updatedAt: '2026-12-03T10:00:00Z' }, { status: 'open', updatedAt: '2026-12-02T09:00:00Z' }] as const)
    expect(l.map((t) => `${t.status} ${t.updatedAt.slice(8, 10)}`)).toEqual(['open 02', 'open 01', 'cancelled 03', 'done 02'])
  })
  it('words the kind and the size of a shared template', () => {
    expect(assetKindLabel('app')).toBe('App')
    expect(assetKindLabel('flow')).toBe('Automation')
    expect(assetKindLabel('hologram')).toBe('Template')
    expect(bytesText(0)).toBe('0 bytes')
    expect(bytesText(1)).toBe('1 byte')
    expect(bytesText(812)).toBe('812 bytes')
    expect(bytesText(1434)).toBe('1.4 KB')
    expect(bytesText(250_000)).toBe('244 KB')
    expect(bytesText(2_400_000)).toBe('2.3 MB')
    expect(bytesText(Number.NaN)).toBe('0 bytes')
    expect(installsText(1)).toBe('1 install')
    expect(installsText(12)).toBe('12 installs')
  })
  it('shares only a published template I made myself, and never a connection', () => {
    const t = (id: string, o: Partial<{ status: 'draft' | 'published' | 'inactive'; kind: 'app' | 'connection'; origin: { from: string; name: string; via: 'conversation' | 'listing' } | null }> = {}) => ({ id, status: 'published' as const, kind: 'app' as const, ...o })
    const all = [t('ok'), t('draft', { status: 'draft' }), t('off', { status: 'inactive' }), t('conn', { kind: 'connection' }), t('theirs', { origin: { from: 'ravi_k', name: 'Ravi', via: 'conversation' } }), t('mine', { origin: null })]
    expect(shareable(all).map((x) => x.id)).toEqual(['ok', 'mine'])
    expect(mayShare(t('x', { origin: { from: 'ravi_k', name: 'Ravi', via: 'listing' } }))).toBe(false)
  })
  it('says where a template stands: private, shared, public, or hidden after reports', () => {
    expect(sharingState(undefined)).toBe('private')
    expect(sharingState({ listing: null, shared: 0 })).toBe('private')
    expect(sharingState({ listing: null, shared: 2 })).toBe('shared')
    expect(sharingState({ listing: { id: 'l1', status: 'listed', installs: 3 }, shared: 2 })).toBe('public')
    expect(sharingState({ listing: { id: 'l1', status: 'hidden', installs: 3 }, shared: 0 })).toBe('hidden')
    expect(SHARING_LABEL.hidden).toBe('Hidden after reports')
    // a hidden one says who hid it: the reports alone, or we after looking at one
    expect(sharingLabel({ listing: { id: 'l1', status: 'hidden', installs: 3 }, shared: 0 })).toBe('Hidden after reports')
    expect(sharingLabel({ listing: { id: 'l1', status: 'hidden', decided: true, installs: 3 }, shared: 0 })).toBe('Hidden after we looked')
    expect(sharingLabel({ listing: { id: 'l1', status: 'listed', installs: 3 }, shared: 2 })).toBe('Public')
    expect(sharingLabel(undefined)).toBe('Private')
  })
  it('asks for a reason of 5 to 300 characters before a report', () => {
    expect(reportProblem('spam')).toMatch(/5/)
    expect(reportProblem('  spam ')).toMatch(/5/)
    expect(reportProblem('It is spam.')).toBe('')
    expect(reportProblem('x'.repeat(301))).toMatch(/300/)
  })
  it('words the notices about a task and a shared template, and says what each opens', () => {
    const id = 'cnv_0123456789abcdef01234567'
    expect(eventText(event('task', id), 'asha_rao')).toMatch(/task/)
    expect(eventText(event('asset', id), 'asha_rao')).toMatch(/shared a template/)
    expect(taskEvent(event('task', id))).toBe(true)
    expect(taskEvent(event('message', id))).toBe(false)
    expect(messageEvent(event('asset', id))).toBe(id) // opens its conversation like a message
    expect(messageEvent(event('task', id))).toBeNull()
    expect(newestTaskEvent([event('task', id, 4), event('message', id, 9), event('task', id, 6)])).toBe(6)
    expect(newestMessageEvent([event('asset', id, 7), event('message', id, 3)])).toBe(7)
  })
})

describe('posts, pictures and reports', () => {
  const post = (id: string, stamp: number): Post => ({ id, by: { handle: 'asha_rao', name: 'Asha Rao', photo: null }, body: 'x', link: null, listing: null, image: null, visibility: 'public', likes: 0, liked: false, comments: 0, at: '', stamp, mine: false })

  it('checks a post and a comment before they are sent', () => {
    expect(postProblem({ body: '   ', link: '' })).toMatch(/Write/)
    expect(postProblem({ body: 'Hello', link: '' })).toBe('')
    expect(postProblem({ body: 'x'.repeat(POST_MAX + 1), link: '' })).toMatch(/2000/)
    expect(postProblem({ body: 'Hello', link: 'http://example.com' })).toMatch(/https/)
    expect(postProblem({ body: 'Hello', link: 'https://example.com/a b' })).toMatch(/https/)
    expect(postProblem({ body: 'Hello', link: ' https://example.com/a ' })).toBe('')
    expect(postProblem({ body: 'Hello', link: `https://example.com/${'a'.repeat(300)}` })).toMatch(/300/)
    expect(commentProblem(' ')).toMatch(/Write/)
    expect(commentProblem('Nice.')).toBe('')
    expect(commentProblem('x'.repeat(COMMENT_MAX + 1))).toMatch(/500/)
  })

  it('lets only an https link be clicked', () => {
    expect(isHttpsLink('https://example.com/a?b=1')).toBe(true)
    expect(isHttpsLink('http://example.com')).toBe(false)
    expect(isHttpsLink('javascript:alert(1)')).toBe(false)
    expect(isHttpsLink('https://exa mple.com')).toBe(false)
    expect(isHttpsLink(' https://example.com')).toBe(false)
    expect(isHttpsLink(null)).toBe(false)
  })

  it('words likes, comments, the time and the initials', () => {
    expect(likeLabel(0, false)).toBe('Like')
    expect(likeLabel(3, false)).toBe('Like (3)')
    expect(likeLabel(1, true)).toBe('Liked (1)')
    expect(commentsLabel(0)).toBe('Comments (0)')
    expect(commentsLabel(12)).toBe('Comments (12)')
    const now = Date.parse('2026-12-02T12:00:00Z')
    expect(agoText('2026-12-02T11:59:40Z', now)).toBe('Just now')
    expect(agoText('2026-12-02T11:55:00Z', now)).toBe('5 min ago')
    expect(agoText('2026-12-02T09:00:00Z', now)).toBe('3 h ago')
    expect(agoText('2026-11-20T09:00:00Z', now)).toMatch(/2026/)
    expect(agoText('nonsense', now)).toBe('')
    expect(agoText(null, now)).toBe('')
    expect(initials('Asha Rao')).toBe('AR')
    expect(initials('  asha  ')).toBe('A')
    expect(initials('Asha Devi Rao')).toBe('AR')
    expect(initials('')).toBe('?')
    // a note in brackets and signs are no initials
    expect(initials('PA Studio Test (dev)')).toBe('PT')
    expect(initials('Asha [admin] Rao!')).toBe('AR')
    expect(initials('(dev)')).toBe('?')
    expect(initials('मीना शर्मा')).toBe('मश')
  })

  it('adds the next page without showing a post twice', () => {
    const list = [post('a', 30), post('b', 20)]
    const next = addPage(list, { posts: [post('b', 20), post('c', 10)], more: false })
    expect(next.map((p) => p.id)).toEqual(['a', 'b', 'c'])
    expect(lastStamp(next)).toBe(10)
    expect(lastStamp([])).toBeNull()
  })

  it('makes a picture small: the long side, the steps, the bytes', () => {
    expect(fitInside(4000, 3000, POST_PICTURE_SIDE)).toEqual({ width: 1280, height: 960 })
    expect(fitInside(3000, 4000, PHOTO_SIDE)).toEqual({ width: 384, height: 512 })
    expect(fitInside(200, 100, PHOTO_SIDE)).toEqual({ width: 200, height: 100 }) // never made larger
    expect(fitInside(5000, 1, 512)).toEqual({ width: 512, height: 1 })
    expect(fitInside(0, 0, 512)).toEqual({ width: 1, height: 1 })
    const steps = pictureSteps(PHOTO_SIDE)
    expect(steps[0]).toEqual({ side: 512, quality: 0.85 })
    expect(steps.every((s, i) => i === 0 || s.side < steps[i - 1]!.side || (s.side === steps[i - 1]!.side && s.quality < steps[i - 1]!.quality))).toBe(true)
    expect(steps[steps.length - 1]!.side).toBeLessThan(512)
    expect(base64Bytes('')).toBe(0)
    expect(base64Bytes('QQ==')).toBe(1)
    expect(base64Bytes('QUI=')).toBe(2)
    expect(base64Bytes('QUJD')).toBe(3)
    expect(PICTURE_SEND_BYTES).toBeLessThan(400_000)
    expect(dataUrlBase64('data:image/jpeg;base64,QUJD')).toBe('QUJD')
    expect(dataUrlBase64('data:,')).toBe('')
    expect(dataUrlBase64('https://example.com/a.jpg')).toBe('')
  })

  it('shows a picture only as data of a type a picture can have', () => {
    expect(pictureSrc({ mime: 'image/png', data: 'QUJD' })).toBe('data:image/png;base64,QUJD')
    expect(pictureSrc({ mime: 'image/svg+xml', data: 'QUJD' })).toBe('')
    expect(pictureSrc({ mime: 'text/html', data: 'QUJD' })).toBe('')
    expect(pictureSrc({ mime: 'image/jpeg', data: '"><script>' })).toBe('')
    expect(pictureSrc(null)).toBe('')
  })

  it('says what a report is about and what is sent with it', () => {
    expect(reportTitle({ kind: 'account', name: 'Asha Rao' })).toBe('Report Asha Rao')
    expect(reportTitle({ kind: 'post', name: 'Asha Rao' })).toMatch(/post of Asha Rao/)
    expect(reportTitle({ kind: 'comment' })).toBe('Report this comment')
    expect(reportTitle({ kind: 'circle', name: 'Bookkeepers' })).toBe('Report Bookkeepers')
    expect(reportTitle({ kind: 'message', name: 'Asha Rao' })).toMatch(/message of Asha Rao/)
    expect(reportNote('post')).toBe('We look at reports ourselves.')
    expect(reportNote('message')).toBe('We look at reports ourselves. For a message we receive its text, because we cannot read messages otherwise.')
    expect(reportBody({ kind: 'account', ref: 'asha_rao', name: 'Asha Rao' }, ' It is spam. ')).toEqual({ kind: 'account', ref: 'asha_rao', reason: 'It is spam.' })
    expect(reportBody({ kind: 'message', conversation: 'cnv_1', seq: 7, name: 'Asha Rao' }, 'It is spam.')).toEqual({ kind: 'message', conversation: 'cnv_1', seq: 7, reason: 'It is spam.' })
  })

  it('words the notices about a post and about our decisions after a report', () => {
    const id = 'pst_0123456789abcdef01234567'
    expect(postEvent(event('post', id))).toBe(id)
    expect(postEvent(event('post', 'no/such'))).toBeNull()
    expect(postEvent(event('message', id))).toBeNull()
    expect(eventText(event('post', id), 'asha_rao')).toMatch(/commented/)
    // "hide" is told only when we decided; what the reports alone hid says so on the post itself
    expect(moderationText('moderation-hide-post')).toBe('We looked at a report and hid one of your posts.')
    expect(moderationText('moderation-restore-post')).toBe('One of your posts is shown again.')
    expect(moderationText('moderation-hide-listing')).toBe('We looked at a report and hid one of your public templates.')
    expect(moderationText('moderation-hide-comment')).toMatch(/hid one of your comments/)
    expect(hiddenLine(true)).toBe('We looked at a report and hid this post. Only you see it.')
    expect(hiddenLine(false)).toBe('Hidden after reports, until we have looked. Only you see it.')
    expect(moderationText('moderation-suspend-account')).toBe('Your account was suspended. Write to support to learn why.')
    expect(moderationText('moderation-unsuspend-account')).toBe('Your account works again.')
    expect(moderationText('moderation-dismiss-post')).toBe('We made a decision about something of yours after a report.')
    expect(moderationText('moderation-hide-account')).toBe('We made a decision about something of yours after a report.')
    expect(moderationText('moderation-hide-planet')).toBe('We made a decision about something of yours after a report.')
    expect(moderationText('moderation-')).toBe('We made a decision about something of yours after a report.')
    expect(moderationText('welcome')).toBeNull()
    expect(eventText(event('notice', 'moderation-suspend-account'), 'asha_rao')).toMatch(/suspended/)
    expect(eventText(event('notice', 'welcome'), 'asha_rao')).toMatch(/Welcome/)
    expect(eventText(event('notice', 'other'), 'asha_rao')).toBe('A notice from PA Studio.')
  })
  it('finds the people a text mentions and cuts the text there; the rest stays text', () => {
    expect(mentionsOf('Hello @asha_rao and @Ravi_K, and @asha_rao again')).toEqual(['asha_rao', 'ravi_k'])
    // not an address, not inside a word, not a handle that is too short
    expect(mentionsOf('Write to me@asha_rao.com, or see a@b, x@@ravi_k, user.@ravi_k and @ab')).toEqual([])
    expect(mentionsOf('(@asha_rao) "@ravi_k": @third_one!')).toEqual(['asha_rao', 'ravi_k', 'third_one'])
    expect(mentionParts('Hi @Asha_Rao, <b>look</b>')).toEqual([{ text: 'Hi ' }, { text: '@Asha_Rao', handle: 'asha_rao' }, { text: ', <b>look</b>' }])
    expect(mentionParts('@asha_rao')).toEqual([{ text: '@asha_rao', handle: 'asha_rao' }])
    expect(mentionParts('No one here')).toEqual([{ text: 'No one here' }])
    expect(mentionParts('')).toEqual([])
    // the pieces put together are the text again: nothing is added or lost
    const text = 'One @asha_rao\ntwo @ravi_k three me@x.com'
    expect(mentionParts(text).map((p) => p.text).join('')).toBe(text)
    const six = ['aaa', 'bbb', 'ccc', 'ddd', 'eee', 'fff'].map((h) => `@${h}`).join(' ')
    expect(MENTIONS_MAX).toBe(5)
    expect(postProblem({ body: six, link: '' })).toMatch(/at most 5 people/)
    expect(commentProblem(six)).toMatch(/at most 5 people/)
    expect(postProblem({ body: six.slice(0, six.lastIndexOf(' ')), link: '' })).toBe('')
  })
  it('knows which post may be reposted, and that a repost may go without words', () => {
    const p = { id: 'pst_1', visibility: 'public' as const }
    expect(repostTarget(p)).toBe('pst_1')
    expect(repostTarget({ ...p, visibility: 'connections' })).toBeNull()
    expect(repostTarget({ ...p, hidden: true })).toBeNull()
    // a repost of a repost points at the original; none when the original is gone
    const original = { ...post('pst_0', 1), visibility: 'public' as const }
    expect(repostTarget({ ...p, repost: { available: true, post: original } })).toBe('pst_0')
    expect(repostTarget({ ...p, repost: { available: true, post: { ...original, visibility: 'connections' } } })).toBeNull()
    expect(repostTarget({ ...p, repost: { available: false } })).toBeNull()
    expect(REPOST_GONE).toBe('This post is no longer available.')
    expect(postProblem({ body: ' ', link: '', repost: true })).toBe('')
    expect(postProblem({ body: ' ', link: '' })).toMatch(/Write/)
    expect(postProblem({ body: 'x'.repeat(POST_MAX + 1), link: '', repost: true })).toMatch(/2000/)
    expect(POST_PICTURES_MAX).toBe(4)
  })
  it('words the notices for a mention and a like, and opens the post they name', () => {
    const id = 'pst_0123456789abcdef01234567'
    expect(postEvent(event('post', `mention:${id}`))).toBe(id)
    expect(postEvent(event('post', `like:${id}`))).toBe(id)
    expect(postEvent(event('post', `other:${id}`))).toBeNull()
    expect(postEvent(event('post', 'mention:no/such'))).toBeNull()
    expect(postEvent(event('notice', `like:${id}`))).toBeNull()
    expect(postNoticeText(`mention:${id}`)).toBe('Somebody mentioned you in a post.')
    expect(postNoticeText(`like:${id}`)).toBe('Somebody liked one of your posts.')
    expect(postNoticeText(id)).toBe('Somebody commented on one of your posts.')
    expect(eventText(event('post', `mention:${id}`), 'asha_rao')).toMatch(/mentioned you/)
    expect(eventText(event('post', `like:${id}`), 'asha_rao')).toMatch(/liked/)
    expect(eventText(event('post', id), 'asha_rao')).toMatch(/commented/)
  })
  it('an appeal: 10 to 1000 characters, what is sent, and what the lines and the answer say', () => {
    expect(appealProblem('Too short')).toMatch(/10/)
    expect(appealProblem('   Too short     ')).toMatch(/10/)
    expect(appealProblem('This breaks no rule.')).toBe('')
    expect(appealProblem('x'.repeat(APPEAL_MAX))).toBe('')
    expect(appealProblem('x'.repeat(APPEAL_MAX + 1))).toMatch(/1000/)
    expect(APPEAL_MIN).toBe(10)
    expect(appealBody({ kind: 'account' }, '  This breaks no rule. ')).toEqual({ kind: 'account', text: 'This breaks no rule.' })
    expect(appealBody({ kind: 'post', ref: 'pst_1', text: 'shown only' }, 'This breaks no rule.')).toEqual({ kind: 'post', ref: 'pst_1', text: 'This breaks no rule.' })
    expect(appealTitle('account')).toBe('Appeal the suspension')
    expect(appealTitle('listing')).toBe('Appeal: your public template was hidden')
    expect(appealLine({ kind: 'post', appealed: false, answered: false })).toBe('Your post was hidden. You can appeal once.')
    expect(appealLine({ kind: 'comment', appealed: true, answered: false })).toBe('Your comment was hidden. Your appeal is with us. We will answer it.')
    expect(appealLine({ kind: 'listing', appealed: true, answered: true })).toBe('Your public template was hidden. We looked at your appeal and it stays hidden.')
    // the answer that changes nothing
    expect(moderationText('moderation-keep-post')).toBe('We looked at your appeal. One of your posts stays hidden.')
    expect(moderationText('moderation-keep-listing')).toBe('We looked at your appeal. One of your public templates stays hidden.')
    expect(moderationText('moderation-keep-account')).toBe('We looked at your appeal. Your account stays suspended.')
    expect(moderationText('moderation-keep-planet')).toBe('We made a decision about something of yours after a report.')
  })
})

describe('the Community page on a paired phone', () => {
  it('has its own tabs in its own order, without Public templates, and opens with Messages', async () => {
    const { COMMUNITY_TABS, PHONE_TABS, asTab, communityTabs, firstTab, phoneTabs } = await import('./phoneRules')
    expect(communityTabs(true)).toEqual(['messages', 'circles', 'tasks', 'home', 'people', 'notices', 'profile'])
    expect(communityTabs(false)).toEqual(['home', 'profile', 'people', 'circles', 'messages', 'tasks', 'public', 'notices'])
    expect(phoneTabs(COMMUNITY_TABS)).toEqual([...PHONE_TABS])
    expect(phoneTabs(['public', 'profile', 'messages'])).toEqual(['messages', 'profile'])
    expect(firstTab(true)).toBe('messages')
    expect(firstTab(false)).toBe('home')
    // a tab the phone does not have is never opened
    expect(asTab('public', true)).toBe('messages')
    expect(asTab('public', true, 'profile')).toBe('profile')
    expect(asTab('public', false)).toBe('public')
    expect(asTab('circles', true)).toBe('circles')
    expect(asTab('nothing', false, 'profile')).toBe('profile')
    expect(asTab('nothing', true, 'public')).toBe('messages')
  })

  it('offers on the computer only what changes the account, a Circle or what is shared', async () => {
    const { COMPUTER_ONLY, circleParts, offered, partingOffered } = await import('./phoneRules')
    for (const what of COMPUTER_ONLY) {
      expect(offered(what, true), what).toBe(false)
      expect(offered(what, false), what).toBe(true)
    }
    for (const what of ['join', 'leave', 'editProfile', 'photo', 'newCircle', 'findCircles', 'circleSettings', 'circlePeople', 'shareTemplate', 'takeTemplate', 'publicTemplates', 'unblock', 'removeConnection']) {
      expect(COMPUTER_ONLY as readonly string[], what).toContain(what)
    }
    // a Circle: the channels and the list of people stay; Settings is for who manages it, on the computer
    expect(circleParts(true, false)).toEqual(['channels', 'people', 'settings'])
    expect(circleParts(false, false)).toEqual(['channels', 'people'])
    expect(circleParts(true, true)).toEqual(['channels', 'people'])
    // a phone blocks; it does not end a connection or take a request back
    expect(partingOffered('block', true)).toBe(true)
    expect(partingOffered('remove', true)).toBe(false)
    expect(partingOffered('takeBack', true)).toBe(false)
    for (const what of ['block', 'remove', 'takeBack'] as const) expect(partingOffered(what, false)).toBe(true)
  })

  it('says where the rest is done', async () => {
    const { ADD_ON_COMPUTER, JOIN_ON_COMPUTER } = await import('./phoneRules')
    expect(JOIN_ON_COMPUTER).toBe('Open the community on your computer first. Then the topics, your messages, tasks and Circles show up here.')
    expect(ADD_ON_COMPUTER).toBe('Add it on the computer.')
  })
})

describe('the way a community call takes (the computer, or the phone app away from home)', () => {
  const home: Situation = { onPhone: true, reachable: true, bridge: true }
  const away: Situation = { onPhone: true, reachable: false, bridge: true }
  const netDown = () => new PlatformError('unavailable', 'The server cannot be reached.')
  /** a transport whose parts are played here; `log` is what was asked of whom */
  function transport(s: Situation, computer: () => Promise<unknown>, answer: CommunityAnswer = { ok: true, status: 200, data: { via: 'app' } }) {
    const log: unknown[][] = []
    let unreachable = 0
    const call = makeCommunityCall({
      situation: () => s,
      computer: (method, path, body) => { log.push(['computer', method, path, body]); return computer() },
      bridge: (method, path, query, body) => { log.push(['app', method, path, query, body]); return Promise.resolve(answer) },
      noteUnreachable: () => { unreachable++ },
    })
    return { call, log, unreachable: () => unreachable }
  }

  it('goes through the app only on a phone that cannot reach the computer and has the app around it', () => {
    expect(communityRoute(away)).toBe('bridge')
    expect(communityRoute(home)).toBe('computer')
    expect(communityRoute({ onPhone: false, reachable: false, bridge: true })).toBe('computer')
    expect(communityRoute({ onPhone: true, reachable: false, bridge: false })).toBe('computer')
    expect(communityRoute({ onPhone: false, reachable: true, bridge: false })).toBe('computer')
    expect(isAway(away)).toBe(true)
    expect(isAway(home)).toBe(false)
  })

  it('takes a path apart into the path and its query', () => {
    expect(splitPath('')).toEqual({ path: '', query: {} })
    expect(splitPath('/conversations/cnv_x/messages?after=12')).toEqual({ path: '/conversations/cnv_x/messages', query: { after: '12' } })
    expect(splitPath('/people?q=asha%20rao')).toEqual({ path: '/people', query: { q: 'asha rao' } })
    expect(splitPath('/feed?scope=public&before=5')).toEqual({ path: '/feed', query: { scope: 'public', before: '5' } })
  })

  it('turns the answer of the app into the same result or the same kind of error', () => {
    expect(bridgeResult({ ok: true, status: 200, data: { tasks: [] } })).toEqual({ tasks: [] })
    expect(bridgeResult({ ok: true, status: 201, data: { seq: 3 } })).toEqual({ seq: 3 })
    const failed = (a: CommunityAnswer): PlatformError => { try { bridgeResult(a) } catch (e) { return e as PlatformError } throw new Error('no error') }
    const refused = failed({ ok: true, status: 403, data: { error: { code: 'denied', message: AWAY_REFUSED } } })
    expect(refused).toBeInstanceOf(PlatformError)
    expect([refused.code, refused.message]).toEqual(['denied', 'This works when the phone reaches your computer.'])
    expect(failed({ ok: true, status: 403, data: { error: { code: 'community_not_joined', message: 'Join first.' } } }).code).toBe('community_not_joined')
    expect(failed({ ok: true, status: 400, data: { error: { code: 'invalid', message: 'Type a title.', field: 'title' } } })).toMatchObject({ code: 'invalid', message: 'Type a title.', field: 'title' })
    const bare = failed({ ok: true, status: 404, data: null })
    expect([bare.code, bare.message]).toEqual(['not-found', 'The server answered 404'])
    expect(failed({ ok: true, status: 500, data: 'text' }).code).toBe('storage')
    const offline = failed({ ok: false, reason: 'offline', message: 'The cloud did not answer.' })
    expect([offline.code, offline.message]).toEqual(['unavailable', 'No connection. Try again when the phone is online.'])
    expect(failed({ ok: false, reason: 'not_enrolled', message: 'Set up cloud sync on the computer.' }).message).toBe('Set up cloud sync on the computer.')
    expect(failed({ ok: false, reason: 'refused', message: 'Too large.' })).toMatchObject({ code: 'denied', message: 'Too large.' })
  })

  it('tells a computer that gave no answer from one that answered with an error', () => {
    expect(isNetworkFailure(netDown())).toBe(true)
    expect(isNetworkFailure(new PlatformError('unavailable', 'The community cannot be reached now.'))).toBe(false)
    expect(isNetworkFailure(new PlatformError('denied', 'No.'))).toBe(false)
    expect(isNetworkFailure(new Error('The server cannot be reached.'))).toBe(false)
  })

  it('asks the computer at home and on the computer, and hands its errors on unchanged', async () => {
    const t = transport(home, () => Promise.resolve({ via: 'computer' }))
    expect(await t.call('GET', '/people?q=asha')).toEqual({ via: 'computer' })
    expect(t.log).toEqual([['computer', 'GET', '/people?q=asha', undefined]])
    const denied = new PlatformError('denied', 'No.')
    const t2 = transport(home, () => Promise.reject(denied))
    await expect(t2.call('POST', '/check', {})).rejects.toBe(denied)
    expect(t2.log.length).toBe(1)
    // the computer itself, and a phone without the app: a network failure stays what it is
    for (const s of [{ onPhone: false, reachable: true, bridge: true }, { onPhone: true, reachable: true, bridge: false }, { onPhone: true, reachable: false, bridge: false }]) {
      const t3 = transport(s, () => Promise.reject(netDown()))
      await expect(t3.call('GET', '')).rejects.toMatchObject({ code: 'unavailable', message: 'The server cannot be reached.' })
      expect(t3.log.map((l) => l[0])).toEqual(['computer'])
      expect(t3.unreachable()).toBe(0)
    }
  })

  it('asks the app away from home: the path, the query and the body, and nothing of the computer', async () => {
    const t = transport(away, () => Promise.reject(new Error('not asked')))
    expect(await t.call('GET', '/conversations/cnv_x/messages?after=4')).toEqual({ via: 'app' })
    expect(await t.call('POST', '/conversations/cnv_x/messages', { text: 'hi', clientId: 'c1' })).toEqual({ via: 'app' })
    expect(await t.call('GET', '')).toEqual({ via: 'app' })
    expect(t.log).toEqual([
      ['app', 'GET', '/conversations/cnv_x/messages', { after: '4' }, undefined],
      ['app', 'POST', '/conversations/cnv_x/messages', {}, { text: 'hi', clientId: 'c1' }],
      ['app', 'GET', '', {}, undefined],
    ])
    const t2 = transport(away, () => Promise.reject(new Error('not asked')), { ok: true, status: 403, data: { error: { code: 'denied', message: AWAY_REFUSED } } })
    await expect(t2.call('GET', '/feed')).rejects.toMatchObject({ code: 'denied', message: AWAY_REFUSED })
    // what the app has no request for is refused without asking it
    await expect(t2.call('DELETE', '')).rejects.toMatchObject({ code: 'denied', message: AWAY_REFUSED })
    expect(t2.log.length).toBe(1)
  })

  it('tries a call once more through the app when the computer gives no answer on a phone', async () => {
    const t = transport(home, () => Promise.reject(netDown()))
    expect(await t.call('GET', '/tasks')).toEqual({ via: 'app' })
    expect(t.log).toEqual([['computer', 'GET', '/tasks', undefined], ['app', 'GET', '/tasks', {}, undefined]])
    expect(t.unreachable()).toBe(1)
    const t2 = transport(home, () => Promise.reject(netDown()), { ok: false, reason: 'offline', message: 'The cloud did not answer.' })
    await expect(t2.call('GET', '/tasks')).rejects.toMatchObject({ code: 'unavailable', message: AWAY_OFFLINE })
    expect(t2.log.length).toBe(2)
  })

  it('keeps the tabs of a phone away from home, except the topics, which wait for the computer', () => {
    expect(communityTabs(true, true)).toEqual(communityTabs(true).filter((t) => t !== 'home'))
    expect(communityTabs(true)).toContain('home')
    expect(communityTabs(false, true)).toEqual(communityTabs(false))
    expect(asTab('home', true, 'profile', true)).toBe('profile')
    expect(asTab('home', true, 'profile')).toBe('home')
    expect(asTab('tasks', true, undefined, true)).toBe('tasks')
    expect(AWAY_LINE).toBe('Away from your computer: the community works through the cloud. Your profile, new Circles and sharing wait until you are home.')
  })
})
