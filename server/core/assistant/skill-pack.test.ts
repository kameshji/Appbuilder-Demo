/** skill pack 1 (docs/plan/small-business-skills-fit.md): the follow-up lists, the mail text the model reads, and that every skill names real tools */
import { describe, expect, it } from 'vitest'
import { lapsedCustomers, overdueCustomers } from './business-tools.ts'
import { mailText, MAIL_TEXT_MAX } from './mail-tools.ts'
import { BUILTIN_SKILLS } from './skills.ts'
import { TOOL_LIST } from './tools.ts'

const P = [
  { id: 'a', name: 'Asha', phone: '9876543210', email: '' },
  { id: 'b', name: 'Bala', phone: '', email: 'bala@example.com' },
  { id: 'c', name: 'Chetan', phone: '9000000000', email: '' },
]
const sale = (partyId: string | null, date: string, total: number, paid: number, opening = false) => ({ direction: 'sale' as const, partyId, date, total, paid, due: total - paid, opening })

describe('who to chase', () => {
  it('oldest dues first, with days waiting and how they usually pay; cash bills only counted', () => {
    const r = overdueCustomers([
      sale('a', '2026-12-01', 1000, 0), sale('a', '2026-10-01', 2000, 2000),
      sale('b', '2026-11-01', 500, 100), sale('c', '2026-12-10', 300, 300), sale(null, '2026-12-05', 50, 0),
      { ...sale('a', '2026-09-01', 999, 0), direction: 'purchase' as const },
    ], P, '2026-12-18')
    expect(r.list.map((g) => [g.party.name, g.due, g.days, g.bills, g.paidShare])).toEqual([['Bala', 400, 47, 1, 20], ['Asha', 1000, 17, 1, 67]])
    expect(r.cashBillsUnpaid).toBe(1)
  })
  it('quiet customers: last sale older than the days asked, biggest buyers first; opening balances are not sales', () => {
    const sales = [sale('a', '2026-08-01', 5000, 5000), sale('b', '2026-12-01', 900, 900), sale('c', '2026-07-01', 800, 800), sale('c', '2026-01-01', 99999, 0, true)]
    expect(lapsedCustomers(sales, P, '2026-12-18', 60).map((g) => [g.party.name, g.quiet])).toEqual([['Asha', 139], ['Chetan', 170]])
    expect(lapsedCustomers(sales, P, '2026-12-18', 200)).toEqual([])
  })
})

describe('mail the model reads', () => {
  it('plain text without the quoted earlier mail, cut to a limit; only a preview when the body is not fetched', () => {
    const t = mailText({ body_state: 'full', body_text: 'Please send the bill.\n\nOn Mon, Ravi wrote:\n> old text', body_html: '', snippet: '' })
    expect(t.text).toContain('Please send the bill.')
    expect(t.text).not.toContain('old text')
    expect(mailText({ body_state: 'full', body_text: '', body_html: '<p>Hello <b>there</b></p>', snippet: '' }).text).toContain('Hello there')
    expect(mailText({ body_state: 'full', body_text: 'x'.repeat(MAIL_TEXT_MAX + 10), body_html: '', snippet: '' }).cut).toBe(true)
    expect(mailText({ body_state: 'head', body_text: '', body_html: '', snippet: 'Just a preview' })).toMatchObject({ text: 'Just a preview', whole: false })
  })
})

describe('skills of pack 1', () => {
  it('are built in, and every tool they name exists', () => {
    const names = TOOL_LIST.map((t) => t.name)
    for (const id of ['weekly-brief', 'invoice-chase', 'win-back', 'inbox-triage', 'customer-reply', 'save-report']) expect(BUILTIN_SKILLS.map((s) => s.id)).toContain(id)
    for (const s of BUILTIN_SKILLS) for (const t of s.tools) expect(names, `${s.id} names ${t}`).toContain(t)
  })
  it('the mail tools only read; save_skill asks first; WhatsApp is a draft the person sends', () => {
    const by = (n: string) => TOOL_LIST.find((t) => t.name === n)!
    expect([by('list_mail').class, by('read_mail').class]).toEqual(['read', 'read'])
    expect(by('save_skill').class).toBe('write')
    expect(by('draft_whatsapp').class).toBe('read')
    expect(BUILTIN_SKILLS.find((s) => s.id === 'invoice-chase')!.instructions).toMatch(/presses Send there themselves/)
  })
})
