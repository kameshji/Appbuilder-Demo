import { describe, expect, it } from 'vitest'
import { addStep, openSteps, stepsOf, toggleStep } from './taskSteps'

describe('task steps', () => {
  it('reads checklist lines, plain or rich text', () => {
    expect(stepsOf('Order for Ravi\n- [ ] call him\n- [x] send quote\n[ ] deliver')).toEqual([
      { text: 'call him', done: false }, { text: 'send quote', done: true }, { text: 'deliver', done: false },
    ])
    expect(openSteps('<ul><li>[ ] one</li><li>[x] two</li></ul>')).toBe(1)
    expect(openSteps('no steps here, just [a note]')).toBe(0)
    expect(openSteps(null)).toBe(0)
  })
  it('ticks and adds steps', () => {
    const t = 'Intro\n- [ ] a\n- [ ] b'
    expect(toggleStep(t, 1)).toBe('Intro\n- [ ] a\n- [x] b')
    expect(toggleStep(toggleStep(t, 0), 0)).toBe(t)
    expect(addStep(t, ' c ')).toBe(t + '\n- [ ] c')
    expect(addStep('', 'first')).toBe('- [ ] first')
    expect(addStep(t, '  ')).toBe(t)
  })
})
