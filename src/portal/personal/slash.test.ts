/** the chat's commands offered while "/" is typed (AssistantBits.tsx) */
import { describe, expect, it } from 'vitest'
import { slashFits } from './AssistantBits'

describe('chat commands', () => {
  it('offers /save-link while its name is being typed, and not after', () => {
    for (const t of ['/', '/s', '/SAVE', '/save-l']) expect(slashFits(t).map((c) => c.name), t).toEqual(['/save-link'])
    for (const t of ['', 'save', '/x', '/save-link', '/save-link ', '/save-link https://example.com', 'hello /s']) expect(slashFits(t), t).toEqual([])
  })
})
