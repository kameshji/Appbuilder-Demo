/**
 * Chat elements in the run loop (run.ts rule 7): a question waits for the person and is answered once; a question that
 * does not pass the check is shown as plain text and nothing runs; an edited approval is checked again; a change that
 * ran gets a receipt; an explanation gets a help link only when one fits. Scripted models, no network.
 */
import { describe, expect, it } from 'vitest'
import { ASK_SPEC } from '../../../src/platform/assistant-ui.ts'
import type { ChatResult } from './provider.ts'
import { AnswerProblem, advance, answerAsk, decide, newChatState, startRequest, type LogEntry, type RunDeps, type ToolDef } from './run.ts'
import { effective } from './settings.ts'

const strict = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false })
type Step = Partial<ChatResult>
function world(script: Step[]) {
  const ran: string[] = []
  const tools: ToolDef[] = [
    { ...ASK_SPEC, title: 'Ask you', class: 'read', trusted: true, run: async () => { throw new Error('never run') } },
    { name: 'search_notes', title: 'Search notes', class: 'read', description: 'Search notes.', parameters: strict({ query: { type: 'string' } }, ['query']), run: async (a) => { ran.push(`search:${JSON.stringify(a)}`); return ['milk'] } },
    {
      name: 'create_task', title: 'Create a task', class: 'write', description: 'Create a task.',
      parameters: strict({ subject: { type: 'string', maxLength: 50 }, due: { type: 'string', maxLength: 40 }, priority: { type: 'string', enum: ['Low', 'Normal', 'High', 'Urgent'] }, description: { type: 'string' } }, ['subject']),
      preview: async (a) => { if (String(a.subject).includes('forbidden')) throw new Error('That subject is not allowed.'); return `Create the task "${String(a.subject)}".` },
      run: async (a) => { ran.push(`task:${JSON.stringify(a)}`); return { created: 'task', id: 'a1', subject: a.subject } },
    },
    {
      name: 'delete_row', title: 'Delete a row', class: 'write', alwaysAsk: true, description: 'Delete a row.', parameters: strict({ table: { type: 'string' }, id: { type: 'string' } }, ['table', 'id']),
      preview: async () => ({ text: 'Delete the row Asha from Contacts. This table keeps no deleted rows: it cannot be undone.', consequence: 'This table keeps no deleted rows: it cannot be undone.' }),
      run: async (a) => { ran.push(`delete:${JSON.stringify(a)}`); return { deleted: 'row', table: 'contacts', id: a.id } },
    },
  ]
  const settings = effective({ provider: { kind: 'openai' }, models: { small: { id: 'free-1' }, large: { id: 'haiku-1' } } }, { tools: tools.map((t) => ({ name: t.name, write: t.class === 'write' })), skills: [] })
  const seen: string[][] = []
  const deps: RunDeps = {
    settings, system: 'SYSTEM', tools,
    chat: async (req) => {
      seen.push(req.messages.map((m) => `${m.role}:${m.content}`))
      const s = script.shift()
      if (!s) throw new Error('the script has no more answers')
      return { text: '', toolCalls: [], tokensIn: 1, tokensOut: 1, ...s }
    },
    dayUsage: async () => ({ tokens: 0, cost: 0 }), audit: async () => {},
  }
  const state = newChatState()
  return {
    state, deps, ran, seen,
    ask: async (text: string) => { startRequest(state, deps, text); await advance(state, deps) },
    entries: <K extends LogEntry['kind']>(kind: K) => state.log.filter((e): e is Extract<LogEntry, { kind: K }> => e.kind === kind),
  }
}
const call = (name: string, args: unknown, id = `c_${Math.random().toString(36).slice(2, 7)}`) => ({ toolCalls: [{ id, name, args: typeof args === 'string' ? args : JSON.stringify(args) }] })

describe('questions in the chat', () => {
  it('a checked choice waits for the person; the answer goes to the model; it is answered once', async () => {
    const w = world([call('ask_person', { kind: 'choice', question: 'Which list?', options: ['Home', 'Work'] }, 'q1'), { text: 'Added to Work.' }])
    await w.ask('add milk to a list')
    expect(w.state.pending?.ask).toEqual({ kind: 'choice', question: 'Which list?', options: ['Home', 'Work'], multiple: false, other: true })
    expect(w.entries('ask')).toMatchObject([{ callId: 'q1', answer: null }])
    expect(() => startRequest(w.state, w.deps, 'something else')).toThrow(/waiting/)
    await answerAsk(w.state, w.deps, 'q1', 'Work')
    expect(w.entries('ask')[0]!.answer).toBe('Work')
    expect(w.seen[1]).toContain('tool:The person picked: Work')
    expect(w.entries('assistant').map((e) => e.text)).toEqual(['Added to Work.'])
    await expect(answerAsk(w.state, w.deps, 'q1', 'Home')).rejects.toThrow(/not waiting/)
    expect(w.entries('ask')[0]!.answer).toBe('Work')
  })

  it('a wrong answer is refused and the question keeps waiting; a form answer is checked field by field', async () => {
    const w = world([call('ask_person', { kind: 'form', question: 'When?', fields: [{ label: 'Due', type: 'date' }, { label: 'Hours', type: 'number' }] }, 'q2'), { text: 'Planned.' }])
    await w.ask('plan the report')
    await expect(answerAsk(w.state, w.deps, 'q2', { due: 'tomorrow', hours: '2' })).rejects.toBeInstanceOf(AnswerProblem)
    expect(w.state.pending?.call.id).toBe('q2')
    await answerAsk(w.state, w.deps, 'q2', { due: '2026-12-10', hours: '2' })
    expect(w.entries('ask')[0]!.answer).toEqual({ due: '2026-12-10', hours: 2 })
    expect(w.seen[1]!.at(-1)).toBe('tool:The person answered:\nDue: 2026-12-10\nHours: 2')
  })

  it('skipped: the model is told, the question is closed', async () => {
    const w = world([call('ask_person', { kind: 'choice', question: 'Which?', options: ['A', 'B'] }, 'q3'), { text: 'Fine, I left it.' }])
    await w.ask('x')
    await answerAsk(w.state, w.deps, 'q3', null)
    expect(w.entries('ask')[0]).toMatchObject({ answer: null, skipped: true })
    expect(w.seen[1]!.at(-1)).toMatch(/did not answer/)
  })

  it('a question that does not pass the check is plain text: the calls after it never run, the request ends', async () => {
    const w = world([{ toolCalls: [
      { id: 'q4', name: 'ask_person', args: JSON.stringify({ kind: 'slider', question: 'How sure are you?', options: ['Very', 'A bit'] }) },
      { id: 't4', name: 'create_task', args: JSON.stringify({ subject: 'Guessed task' }) },
    ] }])
    await w.ask('do something')
    expect(w.state.pending).toBeNull()
    expect(w.state.request).toBeNull()
    expect(w.ran).toEqual([])
    expect(w.entries('ask')).toEqual([])
    expect(w.entries('assistant').map((e) => e.text)).toEqual(['How sure are you?\n- Very\n- A bit'])
    expect(w.state.messages.filter((m) => m.role === 'tool').map((m) => m.content)).toEqual([expect.stringMatching(/^Shown to the person as plain text/), 'Not run: the request waits for the person.'])
  })

  it('malformed question JSON is plain text too, never a retry with a guess', async () => {
    const w = world([call('ask_person', '{"kind": "choice", "question": "Which?"')])
    await w.ask('x')
    expect(w.entries('assistant').map((e) => e.text)).toEqual(['Which?'])
    expect(w.seen).toHaveLength(1)
  })

  it('a free model writes a broken question as JSON text: the person reads the question, never the JSON (seen live)', async () => {
    const w = world([{ text: '{"tool":"ask_person","args":{"kind":"choice","question":"How would you like to learn it?","options":[","Setup","Stopping"]}}' }])
    await w.ask('How do repeating tasks work?')
    expect(w.entries('assistant').map((e) => e.text)).toEqual(['How would you like to learn it?'])
    expect(w.state.pending).toBeNull()
    expect(w.ran).toEqual([])
  })
})

describe('approvals with edits, confirms and receipts', () => {
  it('the person edits fields, then approves: the edited call runs; the model keeps its own call and reads what the person changed', async () => {
    const w = world([call('create_task', { subject: 'Call bank', due: '2026-12-01' }, 't1'), { text: 'Done.' }])
    await w.ask('remind me to call the bank')
    await decide(w.state, w.deps, 't1', 'approve', { subject: 'Call the bank about the loan', priority: 'High' })
    expect(w.ran).toEqual(['task:{"subject":"Call the bank about the loan","due":"2026-12-01","priority":"High"}'])
    expect(w.entries('tool')[0]).toMatchObject({ edited: true, outcome: 'ok', link: { title: 'Task: Call the bank about the loan', href: '#u-tasks' } })
    expect(w.state.messages.flatMap((m) => m.tool_calls ?? []).map((c) => c.function.arguments)).toEqual(['{"subject":"Call bank","due":"2026-12-01"}'])
    expect(w.state.messages.find((m) => m.role === 'tool')!.content).toMatch(/^PA Studio: the person changed your call before approving it: subject = "Call the bank about the loan", priority = "High"\.[^\n]*\n<tool_result/)
  })

  it.each([
    ['a field that may not be edited', { id: 'x' }],
    ['a value the tool refuses', { priority: 'Whenever' }],
    ['a value too long for the tool', { subject: 'x'.repeat(60) }],
    ['a value the preview refuses', { subject: 'forbidden thing' }],
  ])('refused edit (%s): nothing runs, the call keeps waiting', async (_why, edits) => {
    const w = world([call('create_task', { subject: 'Call bank' }, 't2')])
    await w.ask('x')
    await expect(decide(w.state, w.deps, 't2', 'approve', edits)).rejects.toBeInstanceOf(AnswerProblem)
    expect(w.ran).toEqual([])
    expect(w.state.pending?.call.id).toBe('t2')
  })

  it('calls with the same id (JSON text is always call_text_0): each answer lands on its own call (seen live)', async () => {
    const w = world([
      { text: '{"tool": "create_task", "args": {"subject": "First"}}' }, { text: 'Added.' },
      { text: '{"tool": "ask_person", "args": {"kind": "choice", "question": "Which?", "options": ["A", "B"]}}' },
      { text: '{"tool": "create_task", "args": {"subject": "Second"}}' }, { text: 'Fine.' },
    ])
    await w.ask('first')
    const first = w.state.pending!.call.id
    await decide(w.state, w.deps, first, 'approve')
    await w.ask('second')
    const q = w.state.pending!.call.id
    expect(q).not.toBe(first)
    await answerAsk(w.state, w.deps, q, 'B')
    const second = w.state.pending!.call.id
    expect(new Set([first, q, second]).size).toBe(3)
    await decide(w.state, w.deps, second, 'reject')
    expect(w.entries('tool').map((e) => [JSON.parse(e.args).subject, e.outcome])).toEqual([['First', 'ok'], ['Second', 'rejected']])
    expect(w.entries('ask').map((e) => e.answer)).toEqual(['B'])
    expect(w.ran).toEqual(['task:{"subject":"First"}'])
  })

  it('a delete carries its consequence in one line', async () => {
    const w = world([call('delete_row', { table: 'contacts', id: 'r1' }, 'd1')])
    await w.ask('delete Asha')
    expect(w.state.pending).toMatchObject({ consequence: 'This table keeps no deleted rows: it cannot be undone.', preview: expect.stringMatching(/^Delete the row Asha/) })
  })

  it('a question is not approved or rejected; an approval is not answered', async () => {
    const w = world([call('ask_person', { kind: 'choice', question: 'Which?', options: ['A', 'B'] }, 'q5')])
    await w.ask('x')
    await expect(decide(w.state, w.deps, 'q5', 'approve')).rejects.toThrow(/not waiting/)
    const v = world([call('create_task', { subject: 'A' }, 't5')])
    await v.ask('x')
    await expect(answerAsk(v.state, v.deps, 't5', 'A')).rejects.toThrow(/not waiting/)
  })
})

describe('explanations', () => {
  it('CANNOT from the large model is said in plain words, never the bare keyword (seen live)', async () => {
    const w = world([{ text: 'CANNOT' }])
    startRequest(w.state, w.deps, 'Give me the link to the Python docs', { large: true })
    await advance(w.state, w.deps)
    expect(w.entries('assistant').map((e) => e.text)).toEqual([expect.stringMatching(/^I cannot do that with the tools I have here/)])
  })

  it('an explanation gets the help topic of the question', async () => {
    const w = world([{ text: 'A repeating task makes its next one when you mark it done.' }])
    await w.ask('How do repeating tasks work?')
    expect(w.entries('assistant')[0]!.help).toEqual({ title: 'Tasks', href: '#u-tasks' })
  })

  it('no help link when no topic fits, or when the answer came after tools ran', async () => {
    const w = world([{ text: 'Paris.' }])
    await w.ask('What is the capital of France?')
    expect(w.entries('assistant')[0]!.help).toBeUndefined()
    const v = world([call('search_notes', { query: 'milk' }), { text: 'You noted milk.' }])
    await v.ask('what did I note about milk in my notes?')
    expect(v.entries('assistant')[0]!.help).toBeUndefined()
  })

  it('a how-question answered after read tools only still gets its help topic (seen live); never after a change', async () => {
    const w = world([call('search_notes', { query: 'repeat' }), { text: 'A repeating task makes its next one when you mark it done.' }])
    await w.ask('How do repeating tasks work?')
    expect(w.entries('assistant')[0]!.help).toEqual({ title: 'Tasks', href: '#u-tasks' })
    const v = world([call('create_task', { subject: 'Weekly review' }, 't9'), { text: 'Added a weekly review task.' }])
    await v.ask('How about a weekly review task?')
    await decide(v.state, v.deps, 't9', 'approve')
    expect(v.entries('assistant')[0]!.help).toBeUndefined()
  })
})
