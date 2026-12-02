import { describe, expect, it } from 'vitest'
import {
  HANDLE_RE, connectionEvent, dayText, eventOpensConnections, eventText, handleFromName, isWebLink, joinProblem, linksProblem, newestConnectionEvent, parseLinks,
  parseSkills, partingWords, profileProblem, relationAction, searchProblem, skillsProblem, tidyHandle, type CommunityEvent, type Relation,
} from './communityApi'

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
    expect(eventText(event('message', 'c1'), 'asha_rao')).toMatch(/update PA Studio/)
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
