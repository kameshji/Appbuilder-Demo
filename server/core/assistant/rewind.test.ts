/** the chat taken back to one of the person's messages (run.ts rewindTo): the page's log and the model's conversation stay in step */
import { describe, expect, it } from 'vitest'
import { newChatState, rewindTo, type ChatState } from './run.ts'

const at = '2026-12-15T10:00:00.000Z'
/** two exchanges: hello -> (a tool call) -> answer; then thanks -> answer */
function twoTurns(): ChatState {
  const s = newChatState()
  s.messages = [
    { role: 'user', content: 'hello' },
    { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'add_task', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: 'done' },
    { role: 'assistant', content: 'Hi' },
    { role: 'user', content: 'thanks' },
    { role: 'assistant', content: 'Welcome' },
  ]
  s.log = [
    { kind: 'user', text: 'hello', at },
    { kind: 'tool', callId: 'c1', name: 'add_task', title: 'Add a task', class: 'change', args: '{}', decision: 'auto', outcome: 'ok', note: '', at, undo: 'can' },
    { kind: 'assistant', text: 'Hi', at, model: 'm', tier: 'small' },
    { kind: 'user', text: 'thanks', at },
    { kind: 'assistant', text: 'Welcome', at, model: 'm', tier: 'small' },
  ]
  s.undo = { c1: { plan: 1 } }
  return s
}

describe('rewinding a chat', () => {
  it('to an answer keeps that exchange and drops what came after', () => {
    const s = twoTurns()
    expect(rewindTo(s, 0, 'answer')).toBe(3)
    expect(s.log.map((e) => e.kind)).toEqual(['user', 'tool', 'assistant'])
    expect(s.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant'])
    expect(s.undo).toEqual({ c1: { plan: 1 } })
  })
  it('before a message takes it away too, with the undo plans of what goes', () => {
    const s = twoTurns()
    expect(rewindTo(s, 0, 'before')).toBe(0)
    expect(s.log).toEqual([])
    expect(s.messages).toEqual([])
    expect(s.undo).toEqual({})
  })
  it('before the second message keeps the first exchange', () => {
    const s = twoTurns()
    expect(rewindTo(s, 3, 'before')).toBe(3)
    expect(s.messages.at(-1)).toEqual({ role: 'assistant', content: 'Hi' })
  })
  it('to the last answer changes nothing', () => {
    const s = twoTurns()
    expect(rewindTo(s, 3, 'answer')).toBe(5)
    expect(s.log).toHaveLength(5)
    expect(s.messages).toHaveLength(6)
  })
  it('only a message of the person can be gone back to', () => {
    expect(() => rewindTo(twoTurns(), 2, 'answer')).toThrow()
    expect(() => rewindTo(twoTurns(), 9, 'answer')).toThrow()
  })
})
