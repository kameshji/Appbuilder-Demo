import { describe, expect, it } from 'vitest'
import { TASK_KINDS, taskKind } from './taskKind'

describe('the kind of a task, for the picture on its card', () => {
  it('reads it from the words, in English and Hinglish', () => {
    const cases: [string, string][] = [
      ['Collect ₹2,200 from Green Valley School', 'money'],
      ['Sharma ka udhaar lena', 'money'],
      ['Call Priya about the revised quote', 'call'],
      ['Rohan ko phone karo', 'call'],
      ['Visit Verma Clinic for the inverter', 'meeting'],
      ['Send revised quote to Nair Interiors', 'write'],
      ['Email the menu to Bloom Bakery', 'write'],
      ['Dispatch parcel to Indore', 'delivery'],
      ['Order 50 kg rice from the supplier', 'buy'],
      ['Maal mangwana', 'buy'],
      ['AC service at Kapoor Residence', 'repair'],
      ['Check on payments from Raja', 'money'],
      ['Follow-up with Sara on the order form', 'call'],
      ['Calling list for Monday', 'call'],
      ['Parcels delivered?', 'delivery'],
      ['Think about the new year', 'general'],
      ['Bring the during-trip bag', 'general'],
    ]
    for (const [subject, kind] of cases) expect([subject, taskKind(subject)]).toEqual([subject, kind])
  })
  it('looks at the description too, and every kind is one of the known ones', () => {
    expect(taskKind('Kapoor Residence', 'fix the fridge')).toBe('repair')
    expect(TASK_KINDS).toContain(taskKind(''))
  })
})
