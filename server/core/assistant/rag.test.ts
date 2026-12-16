/**
 * The knowledge index's ranking without a database (rag.ts): stems, the second ranking of search by words, a source's
 * pieces as one passage. A small set of questions over a one-person business's notes checks that the right note comes
 * first (the database part is in assistant.integration.test.ts).
 */
import { describe, expect, it } from 'vitest'
import { joinParts, rankByWords, searchTerms, stem, tsQuery, type WordCandidate } from './rag.ts'

describe('words and stems', () => {
  it('English endings come off, so one form finds the other; other scripts and short words stay', () => {
    expect(['payments', 'companies', 'booked', 'paying', 'boxes', 'invoice', 'address', 'status', 'basis', 'agreed', 'rent', 'bills'].map(stem))
      .toEqual(['payment', 'compan', 'book', 'pay', 'box', 'invoice', 'address', 'status', 'basis', 'agreed', 'rent', 'bill'])
    expect(stem('किराया')).toBe('किराया')
    expect(searchTerms('Payments and the payment for bills?')).toEqual(['payment', 'bill'])
    expect(tsQuery('unpaid bills')).toBe("'unpaid':* | 'bill':*")
    // Hinglish filler words are not looked for: what is left is what the question is about
    expect(searchTerms('Sharma ji ko deposit kitna diya tha?')).toEqual(['sharma', 'deposit'])
  })
})

const notes: WordCandidate[] = [
  { id: 'rent', title: 'Shop rent', text: 'Rent of the shop is 18000 a month, paid to Mr Sharma by the 5th. Deposit 50000 held by him.', rank: 0.2 },
  { id: 'gst', title: 'Accountant', text: 'Ravi files the returns every quarter. His fee is 3000 per quarter.', rank: 0.1 },
  { id: 'supplier', title: 'Fabric supplier rates', text: 'Cotton 120 a metre, silk 450 a metre from Gupta Traders. Payment within 30 days.', rank: 0.3 },
  { id: 'loan', title: 'Bank loan', text: 'Loan EMI 9200 on the 10th from the current account. 14 payments left.', rank: 0.15 },
  { id: 'wifi', title: 'Internet', text: 'Airtel plan 999 a month; the shop pays it by UPI.', rank: 0.4 },
  { id: 'mehta', title: 'Customer Mehta', text: 'Mrs Mehta wants the silk saree blouse stitched by Diwali. Advance paid 500.', rank: 0.25 },
]
/** what PostgreSQL would hand on for a question: every note with any of its beginnings */
const candidates = (q: string): WordCandidate[] => {
  const terms = searchTerms(q)
  return notes.filter((n) => terms.some((t) => `${n.title} ${n.text}`.toLowerCase().match(/[\p{L}\p{N}]+/gu)!.some((w) => w.startsWith(t))))
}
const first = (q: string) => rankByWords(searchTerms(q), candidates(q))[0]

describe('search by words, ranked again', () => {
  it('the note with most of the question comes first, not the one PostgreSQL ranked highest for one word', () => {
    const cases: [string, string][] = [
      ['How much is the shop rent?', 'rent'],
      ['what is the silk rate from the supplier', 'supplier'],
      ['how many loan payments are left', 'loan'],
      ['accountant fee', 'gst'],
      ['When does Mehta want her blouse?', 'mehta'],
      ['internet plan cost', 'wifi'],
      ['deposit given to Sharma', 'rent'],
      ['Sharma ji ko deposit kitna diya tha?', 'rent'],
      ['silk ka rate kya hai', 'supplier'],
    ]
    for (const [q, want] of cases) expect(first(q)?.id, q).toBe(want)
  })
  it('one shared word of several is a weak fit; most of the words, or the one word asked, is strong', () => {
    expect(first('How much is the shop rent?')).toEqual({ id: 'rent', fit: 'strong' })
    expect(first('deposit')).toEqual({ id: 'rent', fit: 'strong' })
    // only "shop" is shared: the rent and the internet notes, both weak
    const weak = rankByWords(searchTerms('shop opening hours on Sunday'), candidates('shop opening hours on Sunday'))
    expect(weak.length).toBeGreaterThan(0)
    expect(weak.every((x) => x.fit === 'weak')).toBe(true)
    expect(rankByWords([], notes)).toEqual([])
  })
  it('a word in the title counts more than the same word in the text', () => {
    const r = rankByWords(['silk'], [notes[5]!, notes[2]!].map((n) => ({ ...n, title: n.id === 'supplier' ? 'Silk supplier' : n.title, rank: 0 })))
    expect(r[0]!.id).toBe('supplier')
  })
})

describe('a source as one passage', () => {
  it('pieces that follow each other keep their shared part once; a gap is marked', () => {
    const a = 'The first part of the note ends with the overlap text here'
    const b = 'the overlap text here and then the second part goes on.'
    expect(joinParts([{ part: 1, text: b }, { part: 0, text: a }])).toBe('The first part of the note ends with the overlap text here and then the second part goes on.')
    expect(joinParts([{ part: 0, text: 'Alpha.' }, { part: 3, text: 'Delta.' }])).toBe('Alpha.\n[...]\nDelta.')
    expect(joinParts([{ part: 2, text: 'Only one.' }])).toBe('Only one.')
  })
})
