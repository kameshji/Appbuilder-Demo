/** The ready-made apps that ship with PA Studio for Today (samples.ts). */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { SAMPLES, sampleList } from './samples.ts'

describe('ready-made apps', () => {
  it('both packages ship with the server and are the same files as the gift page (docs/samples)', () => {
    const list = sampleList()
    expect(list.map((s) => s.id)).toEqual(['rentals', 'daily-rounds'])
    for (const s of SAMPLES) {
      const here = fs.readFileSync(path.join(import.meta.dirname, 'samples', `${s.id}.app.yaml`), 'utf8')
      expect(here.startsWith('kind: appbuilder/app'), s.id).toBe(true)
      expect(here, s.id).toContain(`name: ${s.name}`)
      expect(here, s.id).toBe(fs.readFileSync(path.join(import.meta.dirname, '..', '..', '..', 'docs', 'samples', `${s.id}.app.yaml`), 'utf8'))
    }
    expect(list.every((s) => s.bytes > 1000)).toBe(true)
  })
})
