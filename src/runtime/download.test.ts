import { describe, expect, it } from 'vitest'
import { DATA_URL_MAX, cleanName, dataUrlFile } from './download'

describe('Download of a data: address', () => {
  it('a CSV made by a formula becomes a named file with its text', async () => {
    const csv = 'Date,Project,Hours\n2026-12-14,"Sharma, Sweets",2.5\n'
    const made = dataUrlFile(`data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`, 'Timesheet 2026-12-14')
    expect(made?.text).toBe(csv)
    expect(made?.file.name).toBe('Timesheet 2026-12-14.csv')
    expect(made?.file.type).toBe('text/csv')
    expect(await made!.file.text()).toBe(csv)
  })
  it('base64 and Unicode', async () => {
    const made = dataUrlFile(`data:text/plain;base64,${btoa('hello')}`, 'a.txt')
    expect(made?.text).toBe('hello')
    expect(dataUrlFile(`data:text/csv,${encodeURIComponent('₹ 1,200 — Priyā')}`, 'x')?.text).toBe('₹ 1,200 — Priyā')
  })
  it('a binary type has no text (the phone app shares text only)', () => {
    expect(dataUrlFile(`data:application/octet-stream;base64,${btoa('xyz')}`, 'b.bin')?.text).toBeNull()
  })
  it('refuses what is not a data: address, broken escapes and oversized files', () => {
    expect(dataUrlFile('https://example.com/a.csv', 'a')).toBeNull()
    expect(dataUrlFile('data:text/csv,%E0%A4', 'a')).toBeNull()
    expect(dataUrlFile(`data:text/csv,${'a'.repeat(DATA_URL_MAX)}`, 'a')).toBeNull()
  })
  it('file names: no path or reserved characters, the extension of the type when missing', () => {
    expect(cleanName('../../evil:name?.csv', 'text/csv')).toBe('.._.._evil_name_.csv')
    expect(cleanName('', 'text/csv')).toBe('download.csv')
    expect(cleanName('notes', 'application/x-unknown')).toBe('notes')
    expect(cleanName('Week 51.txt', 'text/csv')).toBe('Week 51.txt')
  })
})
