import { describe, expect, it } from 'vitest'
import { domainMatches, presetKeyFor } from './detect'
import { folderLabel } from './api'

const PRESETS = [
  { key: 'stackcp' },
  { key: 'gmail', domains: ['gmail.com', 'googlemail.com'] },
  { key: 'outlook', domains: ['outlook.*', 'hotmail.*', 'live.*', 'msn.com', 'passport.com'] },
  { key: 'yahoo', domains: ['yahoo.*', 'ymail.com', 'rocketmail.com'] },
  { key: 'zoho', domains: ['zoho.com', 'zohomail.com'] },
  { key: 'zoho-in', domains: ['zoho.in', 'zohomail.in'] },
  { key: 'icloud', domains: ['icloud.com', 'me.com', 'mac.com'] },
  { key: 'other' },
]

describe('the provider from the address', () => {
  it('common domains pick their provider; own domains pick none', () => {
    const k = (e: string) => presetKeyFor(e, PRESETS)
    expect(['a@gmail.com', 'a@Googlemail.com'].map(k)).toEqual(['gmail', 'gmail'])
    expect(['a@yahoo.co.in', 'a@ymail.com', 'a@rocketmail.com'].map(k)).toEqual(['yahoo', 'yahoo', 'yahoo'])
    expect(['a@zohomail.com', 'a@zoho.in'].map(k)).toEqual(['zoho', 'zoho-in'])
    expect(['a@me.com', 'a@mac.com', 'a@icloud.com'].map(k)).toEqual(['icloud', 'icloud', 'icloud'])
    expect(['a@hotmail.co.uk', 'a@live.com', 'a@msn.com', 'a@outlook.com'].map(k)).toEqual(['outlook', 'outlook', 'outlook', 'outlook'])
    expect(['a@kameshji.in', 'a@yahoo.example.com', 'a', '@gmail.com'].map(k)).toEqual([null, null, null, null])
    expect(domainMatches('outlook.in', ['outlook.*'])).toBe(true)
  })
  it('folder names for the reader', () => {
    expect(['inbox', 'sent', 'junk', 'f:Drafts', 'f:Clients/Acme', 'f:INBOX.Invoices', 'f:[Gmail]/All Mail'].map(folderLabel))
      .toEqual(['Inbox', 'Sent', 'Spam', 'Drafts', 'Acme', 'Invoices', 'All Mail'])
  })
})
