import { describe, expect, it } from 'vitest'
import { ANSWER_LIMITS, answerPlainText, checkBlock, decodeAnswer, looksJsonAnswer, normalizeAnswerText, parsePartialJson } from './assistant-answer'

const doc = (blocks: unknown[]) => JSON.stringify({ ui: 'rich', blocks })

describe('recognising a JSON answer', () => {
  it('knows an answer object, also while it starts', () => {
    expect(looksJsonAnswer('{"ui":"rich","blocks":[]}')).toBe(true)
    expect(looksJsonAnswer('  {\n  "blocks": []}')).toBe(true)
    expect(looksJsonAnswer('```json\n{"ui":"rich"')).toBe(true)
    for (const start of ['{', '{"', '{"u', '{"ui', '{"bl']) expect(looksJsonAnswer(start), start).toBe(true)
  })
  it('leaves other text alone', () => {
    expect(looksJsonAnswer('You have 2 tasks.')).toBe(false)
    expect(looksJsonAnswer('<p>Hi</p>')).toBe(false)
    expect(looksJsonAnswer('{"tool":"list_tasks","args":{}}')).toBe(false)
    expect(looksJsonAnswer('{"name":"x"}')).toBe(false)
  })
})

describe('JSON still coming in', () => {
  it('is closed where it stopped', () => {
    expect(parsePartialJson('{"ui":"rich","blocks":[{"type":"paragraph","text":"You have 2 ta')).toEqual({ ui: 'rich', blocks: [{ type: 'paragraph', text: 'You have 2 ta' }] })
    expect(parsePartialJson('{"ui":"rich","blocks":[{"type":"bullets","items":["One","Tw')).toEqual({ ui: 'rich', blocks: [{ type: 'bullets', items: ['One', 'Tw'] }] })
  })
  it('drops a key or value that is only half there', () => {
    expect(parsePartialJson('{"ui":"rich","blocks":[{"type":"paragraph","text":"Hi"},{"ty')).toEqual({ ui: 'rich', blocks: [{ type: 'paragraph', text: 'Hi' }, {}] })
    expect(parsePartialJson('{"ui":"rich","blocks":[{"type":')).toEqual({ ui: 'rich', blocks: [{}] })
    expect(parsePartialJson('{"ui":"rich","blocks":[{"type":"table","columns":["A","B"],"rows":[[1,')).toMatchObject({ blocks: [{ type: 'table', columns: ['A', 'B'], rows: [[1]] }] })
  })
  it('keeps an escaped quote inside a string', () => {
    expect(parsePartialJson('{"blocks":[{"type":"paragraph","text":"He said \\"hi')).toEqual({ blocks: [{ type: 'paragraph', text: 'He said "hi' }] })
  })
  it('shows the blocks so far', () => {
    const d = decodeAnswer('{"ui":"rich","blocks":[{"type":"heading","text":"Today"},{"type":"paragraph","text":"Two tasks', { partial: true })
    expect(d?.blocks).toEqual([{ type: 'heading', text: 'Today', level: 2 }, { type: 'paragraph', text: 'Two tasks' }])
  })
})

describe('checking blocks', () => {
  it('reads every block type', () => {
    const d = decodeAnswer(doc([
      { type: 'heading', text: 'Money owed', level: 1 },
      { type: 'paragraph', text: 'Three customers owe **₹12,500**.' },
      { type: 'bullets', items: ['Call Mehta ji', { text: 'Send bills', items: ['Sharma', 'Gupta'] }] },
      { type: 'numbered', items: ['Open Tasks', 'Add'] },
      { type: 'checklist', items: [{ text: 'Order cloth', done: true }, 'Pay rent'] },
      { type: 'table', columns: ['Customer', 'Owes'], rows: [['Mehta', '₹4,500'], { Customer: 'Sharma', Owes: 8000 }] },
      { type: 'facts', items: [{ label: 'Phone', value: '98xxxxxx01' }] },
      { type: 'stats', items: [{ label: 'Owed', value: '₹12,500', note: '3 customers' }] },
      { type: 'callout', tone: 'warning', title: 'Overdue', text: 'Mehta is 30 days late.' },
      { type: 'quote', text: 'Pay by Friday', by: 'Mehta' },
      { type: 'code', text: 'SUM(Amount)', language: 'sql' },
      { type: 'divider' },
    ]))!
    expect(d.blocks.map((b) => b.type)).toEqual(['heading', 'paragraph', 'bullets', 'numbered', 'checklist', 'table', 'facts', 'stats', 'callout', 'quote', 'code', 'divider'])
    expect(d.blocks[4]).toEqual({ type: 'checklist', items: [{ text: 'Order cloth', done: true }, { text: 'Pay rent', done: false }] })
    expect(d.blocks[5]).toEqual({ type: 'table', columns: ['Customer', 'Owes'], rows: [['Mehta', '₹4,500'], ['Sharma', '8000']] })
  })
  it('takes the names models often use instead', () => {
    expect(checkBlock({ type: 'list', items: ['a'], ordered: true })).toEqual({ type: 'numbered', items: [{ text: 'a' }] })
    expect(checkBlock({ type: 'h3', text: 'x' })).toEqual({ type: 'heading', text: 'x', level: 3 })
    expect(checkBlock({ type: 'facts', items: { Phone: '1', City: 'Pune' } })).toEqual({ type: 'facts', items: [{ label: 'Phone', value: '1' }, { label: 'City', value: 'Pune' }] })
    expect(checkBlock('A plain line')).toEqual({ type: 'paragraph', text: 'A plain line' })
    expect(checkBlock({ type: 'table', rows: [{ A: 1, B: 2 }] })).toEqual({ type: 'table', columns: ['A', 'B'], rows: [['1', '2']] })
  })
  it('keeps how many rows a table shows first, only when there are more', () => {
    const rows = [['A', '1'], ['B', '2'], ['C', '3'], ['D', '4']]
    expect(checkBlock({ type: 'table', columns: ['N', 'V'], rows, show: 3 })).toMatchObject({ show: 3 })
    expect(checkBlock({ type: 'table', columns: ['N', 'V'], rows, show: 9 })).not.toHaveProperty('show')
    expect(checkBlock({ type: 'table', columns: ['N', 'V'], rows, show: 0 })).not.toHaveProperty('show')
  })
  it('reads a change on a figure, good or not', () => {
    expect(checkBlock({ type: 'stats', items: [{ label: 'Sales', value: '₹45,000', change: '+12%' }, { label: 'Costs', value: '₹9,000', change: '+5%', good: false }, { label: 'Orders', value: '30', change: '-3' }, { label: 'Owed', value: '₹1' }] })).toEqual({ type: 'stats', items: [
      { label: 'Sales', value: '₹45,000', change: '+12%', good: true },
      { label: 'Costs', value: '₹9,000', change: '+5%', good: false },
      { label: 'Orders', value: '30', change: '-3', good: false },
      { label: 'Owed', value: '₹1' },
    ] })
  })
  it('reads next-step buttons, at most three', () => {
    expect(checkBlock({ type: 'actions', items: [{ label: 'Remind Sharma', say: 'Send Sharma a reminder' }, 'Show all', { label: '' }, 'a', 'b'] })).toEqual({ type: 'actions', items: [{ label: 'Remind Sharma', say: 'Send Sharma a reminder' }, { label: 'Show all', say: 'Show all' }] })
    expect(answerPlainText(doc([{ type: 'paragraph', text: 'Hi' }, { type: 'actions', items: ['Go'] }]))).toBe('Hi')
  })
  it('drops what cannot be shown and caps sizes', () => {
    expect(checkBlock({ type: 'image', src: 'x' })).toBeNull()
    expect(checkBlock({ type: 'bullets', items: [] })).toBeNull()
    expect(checkBlock({ type: 'callout', tone: 'pink', text: 'x' })).toEqual({ type: 'callout', tone: 'info', text: 'x' })
    const many = decodeAnswer(doc(Array.from({ length: 100 }, () => ({ type: 'paragraph', text: 'x' }))))!
    expect(many.blocks).toHaveLength(ANSWER_LIMITS.blocks)
  })
  it('reads a fenced answer and a bare text field', () => {
    expect(decodeAnswer('```json\n{"ui":"rich","blocks":["Hi"]}\n```')?.blocks).toEqual([{ type: 'paragraph', text: 'Hi' }])
    expect(decodeAnswer('{"ui":"rich","text":"Hi"}')?.blocks).toEqual([{ type: 'paragraph', text: 'Hi' }])
  })
})

describe('storing and copying', () => {
  it('stores a JSON answer in one clean shape and other text as it is', () => {
    expect(normalizeAnswerText('```json\n{"ui":"rich","blocks":[{"type":"p","text":"Hi"}]}\n```')).toBe('{"ui":"rich","blocks":[{"type":"paragraph","text":"Hi"}]}')
    expect(normalizeAnswerText('You have **2** tasks.')).toBe('You have **2** tasks.')
    expect(normalizeAnswerText('{"ui":"rich","blocks":[]}')).toBe('{"ui":"rich","blocks":[]}')
  })
  it('copies as plain text', () => {
    expect(answerPlainText(doc([{ type: 'heading', text: 'Owed' }, { type: 'bullets', items: ['**Mehta** ₹4,500'] }, { type: 'table', columns: ['A', 'B'], rows: [['1', '2']] }]))).toBe('Owed\n\n- Mehta ₹4,500\n\nA\tB\n1\t2')
    expect(answerPlainText('Plain')).toBe('Plain')
  })
})
