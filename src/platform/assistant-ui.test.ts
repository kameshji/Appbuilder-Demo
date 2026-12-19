/**
 * The assistant's chat elements (assistant-ui.ts): the checks every element passes before it is shown, the person's
 * answers and edits, receipts, help links and the small markdown. The run loop's side is in
 * server/core/assistant/elements.test.ts.
 */
import { describe, expect, it } from 'vitest'
import { ASK_LIMITS, answerText, applyEdits, approvalItem, askAsText, checkAnswer, helpFor, inlineMd, linkKind, parseAsk, parseMd, receiptFor, viewFor, VIEW_LIMITS, waPhone, whatsappLink, billText, type AskElement } from './assistant-ui'

const choice = (o: Record<string, unknown> = {}) => ({ kind: 'choice', question: 'Which list?', options: ['Home', 'Work'], ...o })
const form = (fields: unknown[]) => ({ kind: 'form', question: 'When?', fields })

describe('questions: only a checked element is shown', () => {
  it('a choice and a form pass; names come from the labels when not given', () => {
    expect(parseAsk(choice())).toEqual({ ok: true, element: { kind: 'choice', question: 'Which list?', options: ['Home', 'Work'], multiple: false, other: true } })
    const f = parseAsk(form([{ label: 'Due date', type: 'date' }, { label: 'Time', type: 'time', optional: true }, { name: 'list', label: 'List', type: 'select', options: ['Home', 'Work'] }, { label: 'Hours', type: 'number' }, { label: 'Note' }]))
    expect(f.ok && f.element).toEqual({ kind: 'form', question: 'When?', fields: [
      { name: 'due_date', label: 'Due date', type: 'date' }, { name: 'time', label: 'Time', type: 'time', optional: true },
      { name: 'list', label: 'List', type: 'select', options: ['Home', 'Work'] }, { name: 'hours', label: 'Hours', type: 'number' }, { name: 'note', label: 'Note', type: 'text' },
    ] })
  })

  it.each([
    ['not an object', 'ask'],
    ['no question', { kind: 'choice', options: ['a', 'b'] }],
    ['a question too long', choice({ question: 'x'.repeat(ASK_LIMITS.question + 1) })],
    ['an unknown kind', { kind: 'slider', question: 'How much?' }],
    ['one option', choice({ options: ['Only'] })],
    ['nine options', choice({ options: ['1', '2', '3', '4', '5', '6', '7', '8', '9'] })],
    ['the same option twice', choice({ options: ['Home', 'home'] })],
    ['an option that is not text', choice({ options: ['Home', 5] })],
    ['a choice with fields', choice({ fields: [{ label: 'x' }] })],
    ['multiple not a boolean', choice({ multiple: 'yes' })],
    ['a form without fields', form([])],
    ['nine fields', form([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({ label: `F${n}` })))],
    ['a field without a label', form([{ type: 'text' }])],
    ['an unknown field type', form([{ label: 'Colour', type: 'color' }])],
    ['an unknown part of a field', form([{ label: 'Name', colour: 'x' }])],
    ['a slider part on a text field', form([{ label: 'Name', max: 5 }])],
    ['a slider with min above max', form([{ label: 'Budget', type: 'slider', min: 10, max: 1 }])],
    ['a multi without options', form([{ label: 'Days', type: 'multi' }])],
    ['a select without options', form([{ label: 'List', type: 'select' }])],
    ['options on a text field', form([{ label: 'Name', options: ['a'] }])],
    ['two fields with one name', form([{ label: 'Name' }, { label: 'name' }])],
    ['a form with options', { ...form([{ label: 'Name' }]), options: ['a', 'b'] }],
  ])('refused: %s', (_why, args) => {
    expect(parseAsk(args).ok).toBe(false)
  })

  it('a refused question is shown as plain text: the question and its options, never anything to run', () => {
    expect(askAsText({ kind: 'slider', question: 'Which list?', options: ['Home', 'Work'] })).toBe('Which list?\n- Home\n- Work')
    expect(askAsText(null)).toMatch(/could not show/)
    // arguments that are not JSON (seen live): the question only, never raw JSON
    expect(askAsText('{"kind":"choice","question":"How would you like it?","options":[","A","B"]}')).toBe('How would you like it?')
    expect(askAsText('{"kind":"choice","options":[')).toMatch(/could not show/)
  })
})

describe('answers: checked against the question', () => {
  const single = (parseAsk(choice()) as { element: AskElement }).element as Extract<AskElement, { kind: 'choice' }>
  const multi = (parseAsk(choice({ multiple: true, options: ['Milk', 'Bread', 'Eggs'] })) as { element: AskElement }).element as Extract<AskElement, { kind: 'choice' }>
  const f = (parseAsk(form([{ label: 'Due', type: 'date' }, { label: 'At', type: 'time', optional: true }, { label: 'Hours', type: 'number' }, { label: 'List', type: 'select', options: ['Home', 'Work'] }])) as { element: AskElement }).element

  it('a choice: one of the options; several only when it allows several', () => {
    expect(checkAnswer(single, 'Work')).toEqual({ ok: true, answer: 'Work' })
    expect(checkAnswer({ ...single, other: undefined }, 'Garden').ok).toBe(false)
    // with "Something else": the person's own words
    expect(checkAnswer({ ...single, other: true }, ' Garden ')).toEqual({ ok: true, answer: 'Garden' })
    expect(checkAnswer({ ...multi, other: true }, ['Milk', 'Bread'])).toEqual({ ok: true, answer: ['Milk', 'Bread'] })
    expect(checkAnswer(single, ['Home', 'Work']).ok).toBe(false)
    expect(checkAnswer(multi, ['Eggs', 'Milk'])).toEqual({ ok: true, answer: ['Eggs', 'Milk'] })
    expect(checkAnswer(multi, []).ok).toBe(false)
    expect(checkAnswer(multi, ['Milk', 'Milk']).ok).toBe(false)
  })

  it('the new field kinds: details and own words on a choice, a slider, chips, yes or no', () => {
    const c = parseAsk({ kind: 'choice', question: 'Plan?', options: [{ label: 'Basic', detail: '₹199 a month' }, 'Pro'], other: false })
    expect(c.ok && c.element).toEqual({ kind: 'choice', question: 'Plan?', options: ['Basic', 'Pro'], multiple: false, details: ['₹199 a month', ''] })
    const g = parseAsk(form([{ label: 'Budget', type: 'slider', min: 0, max: 5000, step: 500, unit: '₹' }, { label: 'Days', type: 'multi', options: ['Mon', 'Tue', 'Wed'] }, { label: 'Size', type: 'radio', options: ['S', 'M'] }, { label: 'Urgent', type: 'yesno' }, { label: 'Notes', type: 'longtext', placeholder: 'Anything else', optional: true }]))
    expect(g.ok).toBe(true)
    if (!g.ok || g.element.kind !== 'form') return
    expect(parseAsk(form([{ label: 'Notes (optional)', optional: true }])).ok && (parseAsk(form([{ label: 'Notes (optional)', optional: true }])) as { element: { fields: { label: string }[] } }).element.fields[0]!.label).toBe('Notes')
    expect(g.element.fields[0]).toEqual({ name: 'budget', label: 'Budget', type: 'slider', min: 0, max: 5000, step: 500, unit: '₹' })
    expect(checkAnswer(g.element, { budget: 1500, days: ['Tue', 'Mon'], size: 'M', urgent: 'Yes' })).toEqual({ ok: true, answer: { budget: 1500, days: ['Mon', 'Tue'], size: 'M', urgent: 'Yes', notes: '' } })
    expect(checkAnswer(g.element, { budget: 9000, days: [], size: 'M', urgent: 'Yes' }).ok).toBe(false)
    expect(checkAnswer(g.element, { budget: 0, days: ['Fri'], size: 'M', urgent: 'Yes' }).ok).toBe(false)
    expect(checkAnswer(g.element, { budget: 0, days: ['Mon'], size: 'L', urgent: 'Yes' }).ok).toBe(false)
    expect(checkAnswer(g.element, { budget: 0, days: ['Mon'], size: 'S', urgent: 'maybe' }).ok).toBe(false)
    expect(answerText(g.element, { budget: 1500, days: ['Mon', 'Tue'], size: 'M', urgent: 'No', notes: '' })).toBe('The person answered:\nBudget: ₹1500\nDays: Mon, Tue\nSize: M\nUrgent: No\nNotes: (left empty)')
  })
  it('a form: every value in its type; optional fields may stay empty; nothing extra', () => {
    expect(checkAnswer(f, { due: '2026-12-10', at: '', hours: '2.5', list: 'Work' })).toEqual({ ok: true, answer: { due: '2026-12-10', at: '', hours: 2.5, list: 'Work' } })
    expect(checkAnswer(f, { due: '2026-02-30', hours: 1, list: 'Work' })).toMatchObject({ ok: false, problem: expect.stringMatching(/Due must be a date/) })
    expect(checkAnswer(f, { due: '2026-12-10', at: '25:00', hours: 1, list: 'Work' }).ok).toBe(false)
    expect(checkAnswer(f, { due: '2026-12-10', hours: 'two', list: 'Work' }).ok).toBe(false)
    expect(checkAnswer(f, { due: '2026-12-10', hours: 1, list: 'Garden' }).ok).toBe(false)
    expect(checkAnswer(f, { hours: 1, list: 'Work' })).toMatchObject({ ok: false, problem: 'Fill in Due.' })
    expect(checkAnswer(f, { due: '2026-12-10', hours: 1, list: 'Work', admin: 'yes' }).ok).toBe(false)
    expect(checkAnswer(f, 'all of it').ok).toBe(false)
  })
})

describe('approval items and edits', () => {
  it('a task as an item with its fields; fields the model left out can be filled in', () => {
    const item = approvalItem('create_task', { subject: 'Call the bank', due: '2026-12-01' })!
    expect(item.kind).toBe('task')
    expect(item.fields.map((f) => [f.path, f.value, f.editable])).toEqual([['subject', 'Call the bank', true], ['due', '2026-12-01', true], ['remind_at', '', true], ['repeat', '', true], ['priority', '', true], ['description', '', true]])
    expect(item.fields.find((f) => f.path === 'priority')!.options).toContain('High')
  })

  it('ids are not shown; rows show their values; a message shows its recipient, not editable', () => {
    expect(approvalItem('update_task', { id: 't1', status: 'Done' })!.fields.map((f) => f.path)).not.toContain('id')
    expect(approvalItem('create_row', { table: 'contacts', values: { Name: 'Asha', Age: 31 } })!.fields.map((f) => [f.path, f.value, f.editable])).toEqual([['table', 'contacts', false], ['values.Name', 'Asha', true], ['values.Age', '31', true]])
    expect(approvalItem('send_message', { to: '@ravi', text: 'Hi' })!.fields.map((f) => [f.path, f.editable])).toEqual([['to', false], ['text', true]])
  })

  it('edits change only editable fields, in their type', () => {
    expect(applyEdits('create_task', { subject: 'Call', due: '2026-12-01' }, { subject: 'Call the bank ', priority: 'High', due: '' })).toEqual({ ok: true, args: { subject: 'Call the bank', priority: 'High' } })
    expect(applyEdits('create_row', { table: 'contacts', values: { Name: 'Asha', Age: 31 } }, { 'values.Age': '32' })).toEqual({ ok: true, args: { table: 'contacts', values: { Name: 'Asha', Age: 32 } } })
    expect(applyEdits('send_message', { to: '@ravi', text: 'Hi' }, { text: 'Hello' })).toEqual({ ok: true, args: { to: '@ravi', text: 'Hello' } })
  })

  it.each([
    ['the recipient of a message', 'send_message', { to: '@ravi', text: 'Hi' }, { to: '@someone_else' }],
    ['the table of a row', 'create_row', { table: 'contacts', values: { Name: 'A' } }, { table: 'users' }],
    ['a column the model did not set', 'create_row', { table: 'contacts', values: { Name: 'A' } }, { 'values.IsAdmin': 'true' }],
    ['a number column with text', 'create_row', { table: 'contacts', values: { Age: 31 } }, { 'values.Age': 'old' }],
    ['the row of a delete', 'delete_row', { table: 'contacts', id: 'r1' }, { id: 'r2' }],
    ['a tool without edits', 'some_new_tool', { x: 'a' }, { x: 'b' }],
    ['a value that is not text', 'create_task', { subject: 'A' }, { subject: 5 }],
  ])('refused edit: %s', (_why, tool, args, edits) => {
    expect(applyEdits(tool, args, edits).ok).toBe(false)
  })
})

describe('receipts, help topics and links', () => {
  it('a receipt links to the page of what was made', () => {
    expect(receiptFor('create_task', { created: 'task', id: 'a1', subject: 'Call the bank' })).toEqual({ title: 'Task: Call the bank', href: '#u-tasks' })
    expect(receiptFor('write_note', { title: 'Ideas' })).toEqual({ title: 'Note: Ideas', href: '#u-notes' })
    expect(receiptFor('search_knowledge', {})).toBeNull()
    expect(receiptFor('delete_row', { deleted: 'row', table: 'PeopleIKnow', title: 'People I know', id: 'r1' })).toEqual({ title: 'List: People I know', href: '#tables' })
    expect(receiptFor('create_row', { created: 'row', table: 'Contacts', id: 'r2' })).toEqual({ title: 'List: Contacts', href: '#tables' })
  })

  it('help: the topic the question is about, or none', () => {
    expect(helpFor('How do repeating tasks work?')).toEqual({ title: 'Tasks', href: '#u-tasks' })
    expect(helpFor('how do I restore a backup')).toEqual({ title: 'Backups', href: '#settings-backups' })
    expect(helpFor('What is the capital of France?')).toBeNull()
  })

  it('links: help topics of this app and web addresses; anything else is text', () => {
    expect(linkKind('#u-notes')).toBe('internal')
    expect(linkKind('#u-made-up-page')).toBeNull()
    expect(linkKind('https://example.com/a')).toBe('external')
    expect(linkKind('javascript:alert(1)')).toBeNull()
    expect(linkKind('https://user:pw@example.com')).toBeNull()
    expect(linkKind('data:text/html,x')).toBeNull()
  })
})

describe('answers: a small, safe markdown', () => {
  it('bold, code, help links and web addresses become marks and chips; a made-up link stays text', () => {
    // a bold or italic span that is only a link is the link (seen live on Claude Haiku)
    expect(inlineMd('It is at **https://docs.python.org/3/**.')).toEqual([{ t: 'text', v: 'It is at ' }, { t: 'link', text: 'docs.python.org/3', href: 'https://docs.python.org/3/', kind: 'external' }, { t: 'text', v: '.' }])
    expect(inlineMd('*[Tasks](#u-tasks)*')).toEqual([{ t: 'link', text: 'Tasks', href: '#u-tasks', kind: 'internal' }])
    expect(inlineMd('**see https://a.example**')).toEqual([{ t: 'strong', v: 'see https://a.example' }])
    expect(inlineMd('**Tip:** see [Tasks](#u-tasks), `due`, https://example.com/docs. And [this](#u-secret) or [x](javascript:alert(1)).')).toEqual([
      { t: 'strong', v: 'Tip:' }, { t: 'text', v: ' see ' }, { t: 'link', text: 'Tasks', href: '#u-tasks', kind: 'internal' }, { t: 'text', v: ', ' }, { t: 'code', v: 'due' }, { t: 'text', v: ', ' },
      { t: 'link', text: 'example.com/docs', href: 'https://example.com/docs', kind: 'external' }, { t: 'text', v: '. And this or x).' },
    ])
  })

  it('paragraphs, lists, headings and code blocks', () => {
    expect(parseMd('# Steps\n1. Open Tasks\n2. Pick one\n\n- a\n- b\nText\nmore\n\n```\ncode <b>\n```').map((b) => b.t)).toEqual(['h', 'ol', 'ul', 'p', 'pre'])
    expect(parseMd('```\n<script>x</script>\n```')).toEqual([{ t: 'pre', v: '<script>x</script>' }])
    // a table (seen live with MiniMax M3); a lone | line stays text
    const tb = parseMd('Totals:\n\n| Status | Amount |\n|---|---:|\n| Shipped | **7,510** |\n| New | 4,350 |\n\nDone.')
    expect(tb.map((b) => b.t)).toEqual(['p', 'table', 'p'])
    expect(tb[1]).toEqual({ t: 'table', head: [[{ t: 'text', v: 'Status' }], [{ t: 'text', v: 'Amount' }]], rows: [[[{ t: 'text', v: 'Shipped' }], [{ t: 'strong', v: '7,510' }]], [[{ t: 'text', v: 'New' }], [{ t: 'text', v: '4,350' }]]] })
    expect(parseMd('| just a line |').map((b) => b.t)).toEqual(['p'])
  })
})

describe('views in the chat: built only from what a tool returned', () => {
  it('tasks become a table, capped, with a link to Tasks', () => {
    const rows = Array.from({ length: 25 }, (_, i) => ({ subject: `T${i}`, due: '2026-12-08T00:00:00.000Z', status: 'Open', priority: 'Normal' }))
    const v = viewFor('list_tasks', rows)
    expect(v).toMatchObject({ type: 'table', title: 'Tasks', columns: ['Task', 'Due', 'Status', 'Priority'], more: true, href: '#u-tasks' })
    expect(v?.type === 'table' && v.rows.length).toBe(VIEW_LIMITS.rows)
    expect(v?.type === 'table' && v.rows[0]).toEqual(['T0', '2026-12-08', 'Open', 'Normal'])
    expect(viewFor('list_tasks', [])).toBeNull()
  })
  it('rows of a list use the column titles, at most 8 columns, long cells cut', () => {
    const columns = Array.from({ length: 10 }, (_, i) => ({ name: `c${i}`, title: `Col ${i}` }))
    const v = viewFor('read_rows', { table: 'stock', title: 'Stock', columns, rows: [{ c0: 'x'.repeat(200), c1: true, c2: null }], more: false })
    expect(v?.type).toBe('table')
    if (v?.type !== 'table') return
    expect(v.columns).toHaveLength(VIEW_LIMITS.columns)
    expect(v.columns[0]).toBe('Col 0')
    expect(v.rows[0]![0]!.length).toBe(VIEW_LIMITS.cell)
    expect(v.rows[0]!.slice(1, 3)).toEqual(['Yes', ''])
  })
  it('a summary becomes a bar chart; values that are not numbers are left out', () => {
    const v = viewFor('summarize_table', { table: 'bills', title: 'Bills', measure: 'Amount', groups: [{ label: 'Paid', value: 1200 }, { label: '', value: 300 }, { label: 'Bad', value: 'x' }] })
    expect(v).toEqual({ type: 'chart', title: 'Bills', labels: ['Paid', '(empty)'], values: [1200, 300], measure: 'Amount', href: '#tables' })
  })
  it('a changed item with a record becomes a card; anything else has no view', () => {
    expect(viewFor('create_task', { subject: 'Call', record: [['Task', 'Call'], ['Due', '2026-12-09'], ['bad']] })).toEqual({ type: 'card', title: 'Task', fields: [['Task', 'Call'], ['Due', '2026-12-09']], href: '#u-tasks' })
    expect(viewFor('search_notes', ['a'])).toBeNull()
    expect(viewFor('create_task', 'done')).toBeNull()
  })
})

describe('phase 3: new lists, amounts and totals', () => {
  it('lists just made become a lists view; a summary keeps its total', () => {
    expect(viewFor('set_up_lists', { created: 'lists', lists: [{ table: 'Udhaar', title: 'Udhaar', columns: ['Customer', 'Amount'] }, { title: 'no table' }] })).toEqual({ type: 'lists', title: 'New list', lists: [{ table: 'Udhaar', title: 'Udhaar', columns: ['Customer', 'Amount'] }] })
    expect(viewFor('summarize_table', { title: 'Udhaar', measure: 'Amount minus Paid', total: 700, groups: [{ label: 'Ramesh', value: 500 }, { label: 'Asha', value: 200 }] })).toMatchObject({ type: 'chart', total: 700 })
    expect(receiptFor('set_up_lists', { title: 'Udhaar, Stock' })).toEqual({ title: 'Lists: Udhaar, Stock', href: '#tables' })
  })
  it('an amount can be edited as a number; the plan of lists comes back whole and must be a list', () => {
    expect(approvalItem('add_to_row', { table: 'Udhaar', id: 'r1', column: 'Paid', amount: 500 })?.fields).toEqual([
      { path: 'table', label: 'List', value: 'Udhaar', editable: false },
      { path: 'column', label: 'Column', value: 'Paid', editable: false },
      { path: 'amount', label: 'Amount', value: '500', editable: true, kind: 'number' },
    ])
    expect(applyEdits('add_to_row', { table: 'Udhaar', id: 'r1', column: 'Paid', amount: 500 }, { amount: '450' })).toEqual({ ok: true, args: { table: 'Udhaar', id: 'r1', column: 'Paid', amount: 450 } })
    expect(applyEdits('add_to_row', { amount: 500 }, { amount: 'five' })).toEqual({ ok: false, problem: 'Amount must be a number.' })
    expect(applyEdits('add_to_row', { amount: 500, column: 'Paid' }, { column: 'Amount' })).toMatchObject({ ok: false })
    const lists = [{ name: 'Stock', columns: [{ name: 'Item', type: 'text' }] }]
    expect(applyEdits('set_up_lists', { lists: [] }, { lists: JSON.stringify(lists) })).toEqual({ ok: true, args: { lists } })
    expect(applyEdits('set_up_lists', { lists: [] }, { lists: '{"a":1}' })).toMatchObject({ ok: false })
  })
})

describe('phase 4: e-mail, reminders and WhatsApp', () => {
  it('a phone number as WhatsApp wants it: a 10-digit Indian mobile gets 91; junk is no number', () => {
    expect(waPhone('98765 43210')).toBe('919876543210')
    expect(waPhone('098765-43210')).toBe('919876543210')
    expect(waPhone('+91 98765 43210')).toBe('919876543210')
    expect(waPhone('0044 20 7946 0958')).toBe('442079460958')
    expect(waPhone('12345')).toBe('')
    expect(waPhone('')).toBe('')
  })
  it('the WhatsApp link carries the text, and the number only when there is one', () => {
    expect(whatsappLink('500 baaki & thanks', '9876543210')).toBe('https://wa.me/919876543210?text=500%20baaki%20%26%20thanks')
    expect(whatsappLink('hi')).toBe('https://wa.me/?text=hi')
  })
  it('a drafted WhatsApp message is a share view; e-mail and reminders are asked with their fields', () => {
    expect(viewFor('draft_whatsapp', { draft: 'whatsapp', text: 'Hello', phone: '919876543210', to: '' })).toEqual({ type: 'share', title: 'WhatsApp message', text: 'Hello', phone: '919876543210', to: '' })
    expect(viewFor('draft_whatsapp', { text: '' })).toBeNull()
    expect(receiptFor('send_email', { sent: 'email', subject: 'Bill' })).toMatchObject({ title: 'E-mail: Bill', href: '#u-mail' })
    const mail = approvalItem('send_email', { to: 'a@b.test', subject: 'Bill', text: 'Hi' })!
    expect(mail.fields.filter((f) => f.editable).map((f) => f.path)).toEqual(['to', 'subject', 'text'])
    const task = approvalItem('create_task', { subject: 'Rent', remind_at: '2026-12-08T09:00', repeat: 'monthly' })!
    expect(task.fields.map((f) => f.label)).toEqual(expect.arrayContaining(['Remind at', 'Repeats']))
  })
})

describe('phase 5: bills', () => {
  const result = { bill: true, title: 'Bill for Ramesh', from: 'Sharma Kirana', to: 'Ramesh', date: '7 Dec 2026', lines: [{ item: 'Rice 5 kg', qty: 2, rate: 300, amount: 600 }, { item: 'Oil', qty: null, rate: null, amount: 150 }], total: 750, paid: 200, due: 550, note: '', phone: '9876543210' }
  it('a bill result is a bill view; the number made whole', () => {
    expect(viewFor('make_bill', result)).toEqual({ type: 'bill', title: 'Bill for Ramesh', from: 'Sharma Kirana', to: 'Ramesh', date: '7 Dec 2026', lines: result.lines, total: 750, paid: 200, due: 550, note: '', phone: '919876543210' })
    expect(viewFor('make_bill', { ...result, lines: [] })).toBeNull()
  })
  it('the bill as text for WhatsApp or e-mail', () => {
    expect(billText(viewFor('make_bill', result) as Extract<ReturnType<typeof viewFor>, { type: 'bill' }>).split(String.fromCharCode(10))).toEqual([
      'Bill from Sharma Kirana to Ramesh, 7 Dec 2026', '- Rice 5 kg (2 x 300): 600', '- Oil: 150', 'Total: 750', 'Paid: 200', 'Due: 550',
    ])
  })
})

describe('phase 5: automations on the approval card', () => {
  it('the kind is in plain words; when it runs can be edited', () => {
    const item = approvalItem('set_up_automation', { recipe: 'daily_brief', every: 'day', time: '08:30' })!
    expect(item.kind).toBe('automation')
    expect(item.fields.map((f) => [f.path, f.value, f.editable])).toEqual([['recipe', 'Morning brief', false], ['every', 'day', true], ['time', '08:30', true], ['on', '', true]])
    expect(approvalItem('set_up_automation', { recipe: 'something_else' })!.fields[0]!.value).toBe('something_else')
  })
})
