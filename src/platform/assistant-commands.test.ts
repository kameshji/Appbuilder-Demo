/** the chat's "/" commands and "@" names (assistant-commands.ts) */
import { describe, expect, it } from 'vitest'
import { CHAT_COMMANDS, HELP_TEXT, mentionFits, mentionQuery, mentionsIn, slashFits, splitCommand, type Mention } from './assistant-commands'

describe('"/" commands', () => {
  it('offered only while the first word is typed', () => {
    expect(slashFits('/').map((c) => c.name)).toEqual(CHAT_COMMANDS.map((c) => c.name))
    for (const t of ['/s', '/SAVE', '/save-l']) expect(slashFits(t).map((c) => c.name), t).toEqual(['/save-link', '/skill'].filter((n) => n.startsWith(t.toLowerCase())))
    expect(slashFits('/n').map((c) => c.name)).toEqual(['/note', '/new'])
    for (const t of ['', 'save', '/x', '/save-link', '/note ', '/task call', 'hello /s']) expect(slashFits(t), t).toEqual([])
  })

  it('a message is split into the command and the rest; other text is not a command', () => {
    expect(splitCommand('/task call Ravi kal 5 baje')).toMatchObject({ command: { name: '/task', where: 'server' }, rest: 'call Ravi kal 5 baje' })
    expect(splitCommand('  /NOTE Line one\nline two ')).toMatchObject({ command: { name: '/note' }, rest: 'Line one\nline two' })
    expect(splitCommand('/new')).toMatchObject({ command: { name: '/new', where: 'page' }, rest: '' })
    for (const t of ['/unknown thing', 'note this', 'a /task', '/']) expect(splitCommand(t), t).toBeNull()
  })

  it('help names every command and @', () => {
    for (const c of CHAT_COMMANDS) expect(HELP_TEXT).toContain(c.name)
    expect(HELP_TEXT).toContain('@ and a name')
  })
})

describe('"@" names', () => {
  const items: Mention[] = [
    { kind: 'table', id: 't1', name: 'Sales' }, { kind: 'app', id: 'a1', name: 'Shop sales app' }, { kind: 'note', id: 'n1', name: 'Chair order' },
    { kind: 'dashboard', id: 'd1', name: 'Wholesales' }, { kind: 'page', id: '#u-tasks', name: 'Tasks' },
  ]
  it('the word after "@" at the cursor', () => {
    expect(mentionQuery('@')).toBe('')
    expect(mentionQuery('how much in @Sa')).toBe('Sa')
    expect(mentionQuery('@Chair or')).toBe('Chair or')
    for (const t of ['mail me at x@y', 'no at', '@ Sales', 'two @@x', '@line\nnext']) expect(mentionQuery(t), t).toBeNull()
    // a question after a picked name: nothing fits, so no menu
    expect(mentionFits(items, mentionQuery('@Sales how much')!)).toEqual([])
  })
  it('names that start with it first, then a word that starts with it, then any', () => {
    expect(mentionFits(items, 'sal').map((m) => m.id)).toEqual(['t1', 'a1', 'd1'])
    expect(mentionFits(items, 'ch').map((m) => m.id)).toEqual(['n1'])
    expect(mentionFits(items, '', 2)).toHaveLength(2)
  })
  it('the named ones still in the text, and what is left of it', () => {
    expect(mentionsIn('@Sales how much this month?', items)).toEqual({ mentions: [items[0]], rest: 'how much this month?' })
    expect(mentionsIn('@Chair order', items)).toEqual({ mentions: [items[2]], rest: '' })
    // a picked name taken out of the text again is not sent
    expect(mentionsIn('how much this month?', items).mentions).toEqual([])
  })
})
