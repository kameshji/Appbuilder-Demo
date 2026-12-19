import { describe, expect, it } from 'vitest'
import { hello, narrationLines, type NarrationFacts } from './narrationLines'

const calm: NarrationFacts = { hour: 10, name: 'Asha', due: 0, late: 0, waiting: [], unsorted: 0, unread: 0 }
const ids = (f: NarrationFacts, later?: Set<string>) => narrationLines(f, later).map((l) => l.id)

describe('the narration tile (narrationLines.ts)', () => {
  it('on a calm day it greets and nudges, always with an emoji', () => {
    const lines = narrationLines(calm)
    expect(lines.map((l) => l.id)).toEqual(['hello', 'say-hi', 'jot'])
    expect(lines[0]!.text).toBe('Good morning, Asha!')
    for (const l of lines) {
      expect(l.emoji).not.toBe('')
      expect(l.choices.length).toBeGreaterThan(0)
      for (const c of l.choices) expect(c.emoji).not.toBe('')
    }
  })

  it('what waits for the person comes first: an OK, late tasks, messages, copies', () => {
    const f: NarrationFacts = { ...calm, late: 2, due: 3, unread: 1, unsorted: 4, waiting: [{ id: 'c1', title: 'Price list', waiting: 'approve' }, { id: 'c2', title: 'Old', waiting: '' }] }
    expect(ids(f).slice(0, 4)).toEqual(['waiting', 'late', 'unread', 'clips'])
    const [w, late, unread, clips] = narrationLines(f)
    expect(w!.text).toBe('Psst… something needs your OK')
    expect(w!.choices[0]!.action).toEqual({ kind: 'chat', id: 'c1' })
    expect(late!.text).toBe('2 tasks running late')
    expect(unread!.text).toBe('1 new message for you')
    expect(clips!.text).toBe('Psst… 4 copies to sort')
  })

  it('tasks due today, none late, cheer the person on', () => {
    const [due] = narrationLines({ ...calm, due: 1 })
    expect(due!.id).toBe('due')
    expect(due!.text).toContain('1 task for today')
  })

  it('"Later" puts a line away for the visit, but the greeting never goes', () => {
    expect(ids({ ...calm, unread: 2 }, new Set(['unread', 'say-hi']))).toEqual(['hello', 'jot'])
    expect(ids(calm, new Set(['hello', 'say-hi', 'jot']))).toEqual(['hello'])
  })

  it('the greeting follows the hour', () => {
    expect(hello(3).emoji).toBe('🌙')
    expect(hello(14, 'Ravi').text).toBe('Good afternoon, Ravi!')
    expect(hello(19).text).toBe('Good evening!')
  })
})
