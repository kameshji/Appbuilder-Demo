import { describe, expect, it } from 'vitest'
import { groupSteps, noticeTone, readableArgs, stepCount, stepWords } from './steps'
import { looksHtml } from './html'
import type { Live } from './stream'

describe('steps in plain words', () => {
  it('turns a tool title into what was done', () => {
    expect(stepWords('List tasks')).toBe('Looked at your tasks')
    expect(stepWords('Search the web')).toBe('Searched the web')
    expect(stepWords('Find contacts')).toBe('Looked for your contacts')
    expect(stepWords('Read note')).toBe('Read your note')
  })
  it('leaves a title that is not a known verb as it is', () => {
    expect(stepWords('Weather')).toBe('Weather')
    expect(stepWords('Make a bill')).toBe('Make a bill')
  })
  it('says how much a step found', () => {
    expect(stepCount({ type: 'table', title: 't', columns: ['a'], rows: [['1'], ['2']], more: true })).toBe('2+ found')
    expect(stepCount({ type: 'table', title: 't', columns: ['a'], rows: [], more: false })).toBe('none found')
    expect(stepCount(undefined)).toBe('')
  })
  it('shows a step done twice in a row once', () => {
    expect(groupSteps([{ title: 'List tasks', args: '{}' }, { title: 'List tasks', args: '{}' }, { title: 'Find contacts', args: '{}' }]).map((g) => [g.words, g.count])).toEqual([['Looked at your tasks', 2], ['Looked for your contacts', 1]])
  })
  it('shows what was asked as lines, never as JSON', () => {
    expect(readableArgs('{"table_name":"Customers","limit":5,"where":{"city":"Pune"}}')).toEqual([['Table name', 'Customers'], ['Limit', '5'], ['Where', 'City Pune']])
    expect(readableArgs('{"tags":["a","b"],"empty":""}')).toEqual([['Tags', 'a, b']])
    expect(readableArgs('not json')).toEqual([['Asked', 'not json']])
    expect(readableArgs('')).toEqual([])
  })
})

describe('notices', () => {
  it('get a tone from what they say', () => {
    expect(noticeTone('Stopped: the daily limit is reached.')).toBe('warn')
    expect(noticeTone('Switched to a larger model for this answer.')).toBe('accent')
    expect(noticeTone('Chat renamed.')).toBe('neutral')
  })
})

describe('HTML answers', () => {
  it('are told apart from markdown', () => {
    expect(looksHtml('<p>You have <strong>2</strong> tasks.</p>')).toBe(true)
    expect(looksHtml('<ul><li>One</li></ul>')).toBe(true)
    expect(looksHtml('You have **2** tasks.')).toBe(false)
    expect(looksHtml('3 < 4 and 5 > 2')).toBe(false)
    expect(looksHtml('<script>alert(1)</script>')).toBe(false)
  })
})

describe('a streamed answer', () => {
  it('grows from its lines and ends with the saved chat', async () => {
    const { applyEvent } = await import('./stream')
    let l: Live = { status: '', thinking: '', text: '', entries: [], started: 0 }
    l = applyEvent(l, { t: 'status', text: 'Reading your tasks' }).live
    l = applyEvent(l, { t: 'thinking', d: 'Two ' }).live
    l = applyEvent(l, { t: 'thinking', d: 'tasks.' }).live
    l = applyEvent(l, { t: 'entry', entry: { kind: 'tool', title: 'List tasks' } }).live
    l = applyEvent(l, { t: 'text', d: '<p>You have ' }).live
    l = applyEvent(l, { t: 'text', d: '2 tasks.</p>' }).live
    expect(l).toMatchObject({ status: '', thinking: 'Two tasks.', text: '<p>You have 2 tasks.</p>' })
    expect(l.entries).toHaveLength(1)
    expect(applyEvent(l, { t: 'done', chat: { id: 'c' } }).chat).toEqual({ id: 'c' })
    expect(applyEvent(l, { t: 'error', message: 'No model' }).error).toBe('No model')
    expect(applyEvent(l, { t: 'reset' }).live.text).toBe('')
    // a step that ran takes the place of its waiting entry
    const w = applyEvent(l, { t: 'entry', entry: { kind: 'tool', callId: 'c1', title: 'Add a task' } }).live
    expect(applyEvent(w, { t: 'entry', entry: { kind: 'tool', callId: 'c1', title: 'Add a task', class: 'write' } }).live.entries).toHaveLength(2)
    // a finished answer between steps clears what was live
    expect(applyEvent(l, { t: 'entry', entry: { kind: 'assistant', text: 'x' } }).live.text).toBe('')
  })
})
