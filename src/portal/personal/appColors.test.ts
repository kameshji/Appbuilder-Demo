/**
 * Each page's own colour (appColors.ts): every menu entry and launcher shortcut has one, and index.css defines it.
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { appColor, appTint } from './appColors'
import { LAUNCH_APPS } from './launcher'
import { personalNav } from './nav'

const css = fs.readFileSync(path.resolve(__dirname, '../../index.css'), 'utf8')

describe('page colours', () => {
  it('every menu entry and every launcher shortcut has a colour that index.css defines', () => {
    const keys = [...personalNav('superhero').flatMap((g) => g.items.map((i) => i.key)), ...LAUNCH_APPS.map((a) => a.key)]
    for (const k of keys) {
      const c = appColor(k)
      expect(c, k).toMatch(/^var\(--app-[a-z]+\)$/)
      expect(css, k).toContain(`${c!.slice(4, -1)}: oklch(`)
    }
  })
  it('Mail is one colour under both names; an unknown page has none', () => {
    expect(appColor('mailboxes')).toBe(appColor('mail'))
    expect(appColor('nope')).toBeUndefined()
    expect(appTint('tasks', 20)).toBe('color-mix(in oklch, var(--app-tasks) 20%, transparent)')
  })
})
