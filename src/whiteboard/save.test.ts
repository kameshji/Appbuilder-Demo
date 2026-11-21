import { describe, expect, it } from 'vitest'
import { createSaver, fingerprint, sceneToSave, type SaveFailure, type SaveResult, type SaveState, type SceneLike } from './save'

const el = (id: string, version = 1, more: Record<string, unknown> = {}) => ({ id, version, ...more })
const scene = (elements: SceneLike['elements'], o: Partial<SceneLike> = {}): SceneLike => ({ elements, appState: {}, files: {}, ...o })

/** a saver with a clock that only moves when the test says so, and a server whose answers the test gives */
function harness(answers: (SaveResult | SaveFailure | Error)[] = []) {
  const timers: { fn: () => void; ms: number }[] = []
  const puts: { scene: SceneLike; version: number }[] = []
  const states: SaveState[] = []
  const waiting: ((r: SaveResult | SaveFailure | Error) => void)[] = []
  const saver = createSaver({
    version: 1, initial: scene([]), delayMs: 800,
    put(s, version) {
      puts.push({ scene: s, version })
      const next = answers.shift()
      if (next) return next instanceof Error ? Promise.reject(next) : Promise.resolve(next)
      return new Promise((resolve, reject) => waiting.push((r) => (r instanceof Error ? reject(r) : resolve(r))))
    },
    onState: (s) => states.push(s),
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length },
    clearTimer: (t) => { timers[(t as number) - 1] = { fn: () => {}, ms: -1 } },
  })
  const tick = async () => { const t = timers.splice(0); for (const x of t) x.fn(); await new Promise((r) => setTimeout(r, 0)) }
  return { saver, puts, states, tick, timers, answer: async (r: SaveResult | SaveFailure | Error) => { waiting.shift()!(r); await new Promise((x) => setTimeout(x, 0)) } }
}

describe('what is saved', () => {
  it('deleted elements are left out; only the kept view settings; only the images still used', () => {
    const out = sceneToSave(
      [el('a'), el('gone', 3, { isDeleted: true }), el('img', 1, { fileId: 'f1' }), el('old image', 2, { fileId: 'f2', isDeleted: true })],
      { viewBackgroundColor: '#fff', zoom: { value: 2 }, scrollX: 5, selectedElementIds: { a: true }, collaborators: new Map(), openMenu: 'canvas' },
      { f1: { dataURL: 'data:image/png;base64,AA' }, f2: { dataURL: 'data:image/png;base64,BB' }, f3: { dataURL: 'data:image/png;base64,CC' } },
    )
    expect(out.elements.map((e) => e.id)).toEqual(['a', 'img'])
    expect(out.appState).toEqual({ viewBackgroundColor: '#fff', zoom: { value: 2 }, scrollX: 5 })
    expect(Object.keys(out.files)).toEqual(['f1'])
  })
  it('the fingerprint changes with the drawing, not with scrolling or zooming', () => {
    const a = scene([el('a'), el('b')], { appState: { scrollX: 0, zoom: { value: 1 } } })
    expect(fingerprint(scene([el('a'), el('b')], { appState: { scrollX: 400, zoom: { value: 3 } } }))).toBe(fingerprint(a))
    expect(fingerprint(scene([el('a'), el('b', 2)]))).not.toBe(fingerprint(a))
    expect(fingerprint(scene([el('a')]))).not.toBe(fingerprint(a))
    expect(fingerprint(scene([el('a'), el('b'), el('c')]))).not.toBe(fingerprint(a))
    expect(fingerprint(scene([el('a'), el('b')], { files: { f: {} } }))).not.toBe(fingerprint(a))
    expect(fingerprint(scene([el('a'), el('b')], { appState: { viewBackgroundColor: '#000' } }))).not.toBe(fingerprint(a))
  })
})

describe('saving', () => {
  it('a person who never stops drawing is saved all the same: reports many times a second do not push the save away', async () => {
    const h = harness([{ ok: true, version: 2 }, { ok: true, version: 3 }])
    for (let i = 1; i <= 50; i++) h.saver.changed(scene([el('a', i)]))
    // one timer for all of them, not fifty restarts
    expect(h.timers.filter((t) => t.ms >= 0)).toHaveLength(1)
    await h.tick()
    expect(h.puts).toHaveLength(1)
    expect(h.puts[0]!.scene.elements[0]).toMatchObject({ version: 50 })
    for (let i = 51; i <= 60; i++) h.saver.changed(scene([el('a', i)]))
    await h.tick()
    expect(h.puts).toHaveLength(2)
    expect(h.puts[1]).toMatchObject({ version: 2 })
    expect(h.saver.state()).toBe('saved')
  })
  it('saves once on the version it has, with the newest scene, and counts the version up', async () => {
    const h = harness([{ ok: true, version: 2 }])
    h.saver.changed(scene([el('a')]))
    h.saver.changed(scene([el('a'), el('b')]))
    h.saver.changed(scene([el('a'), el('b'), el('c')]))
    expect(h.puts).toHaveLength(0)
    expect(h.saver.state()).toBe('dirty')
    await h.tick()
    expect(h.puts).toHaveLength(1)
    expect(h.puts[0]).toMatchObject({ version: 1 })
    expect(h.puts[0]!.scene.elements).toHaveLength(3)
    expect(h.saver.state()).toBe('saved')
    expect(h.saver.version()).toBe(2)
  })
  it('opening a board saves nothing, although the editor reports the scene with its own defaults filled in', async () => {
    const h = harness([])
    h.saver.changed(scene([], { appState: { viewBackgroundColor: '#ffffff' } }))
    await h.tick()
    await h.saver.flush()
    expect(h.puts).toHaveLength(0)
    expect(h.saver.state()).toBe('saved')
    // the very first stroke after that is a change (nothing is swallowed as "the state at opening")
    h.saver.changed(scene([el('a')], { appState: { viewBackgroundColor: '#ffffff' } }))
    expect(h.saver.state()).toBe('dirty')
    // and another background is a change too
    const g = harness([])
    g.saver.changed(scene([], { appState: { viewBackgroundColor: '#000000' } }))
    expect(g.saver.state()).toBe('dirty')
  })
  it('something drawn and removed again before the save: nothing is sent and the board counts as saved', async () => {
    const h = harness()
    h.saver.changed(scene([el('a')]))
    expect(h.saver.state()).toBe('dirty')
    h.saver.changed(scene([]))
    await h.tick()
    expect(h.puts).toHaveLength(0)
    expect(h.saver.state()).toBe('saved')
  })
  it('nothing is sent when nothing was drawn (scrolling, zooming)', async () => {
    const h = harness()
    h.saver.changed(scene([], { appState: { scrollX: 300 } }))
    await h.tick()
    await h.saver.flush()
    expect(h.puts).toHaveLength(0)
    expect(h.saver.state()).toBe('saved')
  })
  it('changes made while a save is under way are saved right after it, on the new version; never two saves at once', async () => {
    const h = harness()
    h.saver.changed(scene([el('a')]))
    await h.tick()
    expect(h.puts).toHaveLength(1)
    h.saver.changed(scene([el('a'), el('b')]))
    await h.tick()
    // the first save has not answered: the second must not have started
    expect(h.puts).toHaveLength(1)
    await h.answer({ ok: true, version: 2 })
    expect(h.puts).toHaveLength(2)
    expect(h.puts[1]).toMatchObject({ version: 2 })
    await h.answer({ ok: true, version: 3 })
    expect(h.saver.state()).toBe('saved')
    expect(h.saver.version()).toBe(3)
  })
  it('changed in another window: saving stops for good and nothing more is sent', async () => {
    const h = harness([{ ok: false, conflict: true, message: 'changed in another window' }])
    h.saver.changed(scene([el('a')]))
    await h.tick()
    expect(h.saver.state()).toBe('conflict')
    h.saver.changed(scene([el('a'), el('b')]))
    await h.tick()
    await h.saver.flush()
    expect(h.puts).toHaveLength(1)
    expect(h.saver.state()).toBe('conflict')
    expect(h.saver.version()).toBe(1)
  })
  it('the server cannot be reached: the drawing is kept and saved with the next change or when the page is left', async () => {
    const h = harness([new Error('network'), { ok: false, conflict: false, message: 'HTTP 503' }, { ok: true, version: 2 }])
    h.saver.changed(scene([el('a')]))
    await h.tick()
    expect(h.saver.state()).toBe('error')
    await h.saver.flush()
    expect(h.saver.state()).toBe('error')
    expect(h.puts).toHaveLength(2)
    await h.saver.flush()
    expect(h.puts).toHaveLength(3)
    expect(h.puts[2]).toMatchObject({ version: 1 })
    expect(h.puts[2]!.scene.elements).toHaveLength(1)
    expect(h.saver.state()).toBe('saved')
  })
  it('leaving the page saves at once what was waiting for the pause', async () => {
    const h = harness([{ ok: true, version: 2 }])
    h.saver.changed(scene([el('a')]))
    await h.saver.flush()
    expect(h.puts).toHaveLength(1)
    expect(h.saver.state()).toBe('saved')
    // and the timer that was waiting does nothing more
    await h.tick()
    expect(h.puts).toHaveLength(1)
  })
})
