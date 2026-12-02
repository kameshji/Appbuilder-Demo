import { describe, expect, it } from 'vitest'
import { HANDLE_RE, eventText, handleFromName, joinProblem, tidyHandle } from './CommunityPage'

describe('the Community page', () => {
  it('tidies a handle as it is typed and suggests one from the name', () => {
    expect(tidyHandle('  @Asha Rao ')).toBe('asha_rao')
    expect(tidyHandle('Asha-Rao')).toBe('asha_rao')
    expect(tidyHandle('x'.repeat(40))).toHaveLength(30)
    expect(handleFromName('Asha Rao')).toBe('asha_rao')
    expect(handleFromName('Émile Zola')).toBe('emile_zola')
    expect(handleFromName('3M Dev')).toBe('m_dev')
    expect(HANDLE_RE.test(handleFromName('Asha Rao'))).toBe(true)
  })
  it('says what stops joining', () => {
    expect(joinProblem('asha_rao', 'Asha Rao')).toBe('')
    expect(joinProblem('asha_rao', ' ')).toMatch(/name/)
    for (const h of ['ab', '1abc', 'has space', 'UPPER', '']) expect(joinProblem(h, 'Asha Rao'), h).toMatch(/handle/)
  })
  it('words a notice, and says so when a newer kind arrives than this copy knows', () => {
    expect(eventText({ seq: 1, kind: 'notice', ref: 'welcome', at: '' }, 'asha_rao')).toMatch(/Welcome.*@asha_rao/)
    expect(eventText({ seq: 2, kind: 'message', ref: 'c1', at: '' }, 'asha_rao')).toMatch(/update PA Studio/)
  })
})
