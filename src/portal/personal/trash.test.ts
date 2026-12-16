import { describe, expect, it } from 'vitest'
import { daysLeft, trashBatchOf, trashLines } from './trash'
import { shortValue, trashItem } from '../../../server/core/recycle'
import type { TableDef } from '@/platform/contracts'

describe('the Trash notification', () => {
  it('names its batch from the link; other notifications have none', () => {
    expect(trashBatchOf({ kind: 'trash', link: '#settings-trash?batch=del_01abc' })).toBe('del_01abc')
    expect(trashBatchOf({ kind: 'trash', link: '#settings-trash' })).toBeNull()
    expect(trashBatchOf({ kind: 'app', link: '#settings-trash?batch=del_01abc' })).toBeNull()
    expect(trashBatchOf({ kind: 'trash', link: null })).toBeNull()
  })
  it('reads its body back as the title and the fields', () => {
    expect(trashLines('Meera Iyer\nCity: Pune\nNote: a: b\n')).toEqual({ title: 'Meera Iyer', fields: [['City', 'Pune'], ['Note', 'a: b']] })
    expect(trashLines('')).toEqual({ title: '', fields: [] })
    expect([daysLeft(0), daysLeft(1), daysLeft(30)]).toEqual(['today', '1 day', '30 days'])
  })
  it('a row in a few words: the title, the first filled-in fields, no system columns, long values cut', () => {
    const def = { id: 't1', name: 'Customers', displayName: 'Customers', primaryColumn: 'Name', columns: [
      { name: 'Name', displayName: 'Name', type: 'text' }, { name: 'Notes', displayName: 'Notes', type: 'multiline' }, { name: 'Photo', displayName: 'Photo', type: 'image' },
      { name: 'City', displayName: 'City', type: 'text' }, { name: 'owner', displayName: 'Owner', type: 'lookup', system: true },
    ] } as unknown as TableDef
    const it1 = trashItem(def, { id: 'r1', Name: 'Meera', Notes: 'x'.repeat(300), Photo: 'p.png', City: '', owner: 'u1' })
    expect(it1.title).toBe('Meera')
    expect(it1.fields.map(([k]) => k)).toEqual(['Name', 'Notes'])
    expect(it1.fields[1]![1]).toHaveLength(120)
    expect(trashItem(def, { id: 'r2', City: 'Pune' }).title).toBe('Pune')
    expect([shortValue(null), shortValue(4500), shortValue(['a', 'b']), shortValue('a\n b')]).toEqual(['', '4500', 'a, b', 'a b'])
  })
})
