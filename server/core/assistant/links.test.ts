/** the chat command "/save-link" and the addresses a saved link may have (links.ts) */
import { describe, expect, it } from 'vitest'
import { linkAddress, linkText, nameFrom, parseSaveLink, SAVE_LINK_USAGE } from './links.ts'

describe('saved links', () => {
  it('reads "/save-link <address> <what it is>", the address first, last or without https', () => {
    expect(parseSaveLink('/save-link https://www.gst.gov.in GST portal, for the monthly returns')).toEqual({ url: 'https://www.gst.gov.in', description: 'GST portal, for the monthly returns' })
    expect(parseSaveLink('/SAVE-LINK  My bank - net banking   https://bank.example.com/login.')).toEqual({ url: 'https://bank.example.com/login', description: 'My bank - net banking' })
    expect(parseSaveLink('/save-link gst.gov.in/returns - GST returns')).toEqual({ url: 'gst.gov.in/returns', description: 'GST returns' })
    expect(parseSaveLink('/save-link https://example.com')).toEqual({ url: 'https://example.com', description: '' })
    // brackets that belong to the address stay; one around it goes
    expect(parseSaveLink('/save-link https://en.wikipedia.org/wiki/Goods_and_Services_Tax_(India) GST explained')).toEqual({ url: 'https://en.wikipedia.org/wiki/Goods_and_Services_Tax_(India)', description: 'GST explained' })
    expect(parseSaveLink('/save-link GST rates (https://example.com/rates).')).toEqual({ url: 'https://example.com/rates', description: 'GST rates' })
    for (const t of ['/save-link', '/save-link please keep this one']) expect(parseSaveLink(t)).toEqual({ problem: SAVE_LINK_USAGE })
    // not the command
    for (const t of ['save-link https://example.com', '/save-links https://example.com', 'please /save-link https://example.com', 'open the GST portal']) expect(parseSaveLink(t), t).toBeNull()
  })

  it('keeps only addresses the assistant may open, without their #part', () => {
    expect(linkAddress('https://example.com/a?b=1#top')).toBe('https://example.com/a?b=1')
    expect(linkAddress('example.com')).toBe('https://example.com/')
    for (const bad of ['http://192.168.1.1', 'http://localhost:5174', 'https://nas.local/', 'ftp://example.com', 'https://user:pw@example.com', '']) expect(() => linkAddress(bad), bad).toThrow()
  })

  it('a name from the person\'s words when the page has none', () => {
    expect(nameFrom('GST portal, for the monthly returns')).toBe('GST portal')
    expect(nameFrom('My bank - net banking')).toBe('My bank')
    expect(nameFrom('the supplier order page where I place the weekly order')).toBe('the supplier order page where I')
    expect(nameFrom('')).toBe('')
  })

  it('what the index keeps of a link: its words, its site and its address', () => {
    expect(linkText({ id: 'l', url: 'https://www.gst.gov.in/', host: 'gst.gov.in', title: 'GST', description: 'Monthly returns', savedOn: '' })).toBe('Monthly returns\nSite: gst.gov.in\nAddress: https://www.gst.gov.in/')
  })
})
