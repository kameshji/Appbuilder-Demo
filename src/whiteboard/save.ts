/**
 * Saving a whiteboard (Appbuilder Personal P3): what counts as a change, and the rule for saves in flight. No React,
 * no Excalidraw: tested in save.test.ts.
 *
 * A change is saved at most `delayMs` after it was made, also while the person keeps drawing. One save runs at a time. Changes made while a save is in flight are saved right after it, on the version the server
 * answered with. A save refused because the board was changed in another window (409) stops saving for good: the
 * person reloads to see that version; nothing is overwritten.
 */

export interface SceneLike {
  elements: readonly { id: string; version?: number; isDeleted?: boolean }[]
  appState: Record<string, unknown>
  files: Record<string, unknown>
}

/** the view settings that are stored with a board (the server keeps the same list) */
export const KEPT_APP_STATE = ['viewBackgroundColor', 'gridSize', 'gridStep', 'gridModeEnabled', 'scrollX', 'scrollY', 'zoom', 'theme'] as const

/** what is sent to the server: the elements that still exist, the kept view settings, and the files those elements use */
export function sceneToSave(elements: SceneLike['elements'], appState: Record<string, unknown>, files: Record<string, unknown>): SceneLike {
  const kept = elements.filter((e) => !e.isDeleted)
  const used = new Set(kept.map((e) => (e as { fileId?: unknown }).fileId).filter((x): x is string => typeof x === 'string'))
  const state: Record<string, unknown> = {}
  for (const k of KEPT_APP_STATE) if (appState[k] !== undefined) state[k] = appState[k]
  return { elements: kept, appState: state, files: Object.fromEntries(Object.entries(files).filter(([id]) => used.has(id))) }
}

/**
 * A fingerprint of the drawing itself: changes when an element is added, removed or edited, or an image arrives or
 * goes, or the background changes. Scrolling and zooming alone do not change it (they are stored with the next real
 * change, not on every wheel turn).
 */
/** the editor's own background for a board that has none stored: opening such a board is not a change */
export const DEFAULT_BACKGROUND = '#ffffff'

export function fingerprint(s: SceneLike): string {
  let sum = 0
  for (const e of s.elements) sum += (e.version ?? 0) + e.id.length
  return `${s.elements.length}:${sum}:${Object.keys(s.files).sort().join(',')}:${String(s.appState.viewBackgroundColor ?? DEFAULT_BACKGROUND)}`
}

export type SaveState = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict'
export interface SaveResult { ok: true; version: number }
export interface SaveFailure { ok: false; conflict: boolean; message: string }

export interface Saver {
  /** the drawing changed: saved at most `delayMs` later */
  changed(scene: SceneLike): void
  /** save now what is waiting (the page is being left) */
  flush(): Promise<void>
  state(): SaveState
  version(): number
}

export function createSaver(o: {
  version: number
  initial: SceneLike
  delayMs?: number
  put(scene: SceneLike, version: number): Promise<SaveResult | SaveFailure>
  onState(state: SaveState, message?: string): void
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (t: unknown) => void
}): Saver {
  const setT = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearT = o.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>))
  let version = o.version
  let savedPrint = fingerprint(o.initial)
  let pending: SceneLike | null = null
  let timer: unknown = null
  let running: Promise<void> | null = null
  let st: SaveState = 'saved'
  const set = (s: SaveState, message?: string) => {
    if (st === 'conflict') return
    st = s
    o.onState(s, message)
  }

  async function run(): Promise<void> {
    while (pending && st !== 'conflict') {
      const scene = pending
      pending = null
      const print = fingerprint(scene)
      if (print === savedPrint) continue
      set('saving')
      let r: SaveResult | SaveFailure
      try {
        r = await o.put(scene, version)
      } catch (e) {
        r = { ok: false, conflict: false, message: e instanceof Error ? e.message : String(e) }
      }
      if (r.ok) {
        version = r.version
        savedPrint = print
        set(pending ? 'dirty' : 'saved')
      } else if (r.conflict) {
        pending = null
        set('conflict', r.message)
      } else {
        // kept for the next change or flush: nothing is dropped because the server could not be reached
        if (!pending) pending = scene
        set('error', r.message)
        return
      }
    }
    // a change that was undone before it was saved (drawn and removed again) leaves nothing to save
    if (st === 'dirty' && !pending) set('saved')
  }
  const start = (): Promise<void> => {
    if (!running) running = run().finally(() => { running = null })
    return running
  }

  return {
    changed(scene) {
      if (st === 'conflict') return
      if (fingerprint(scene) === savedPrint && !pending) return
      pending = scene
      if (st !== 'saving') set('dirty')
      // the editor reports changes many times a second while a person draws: the timer is NOT restarted by each of
      // them (it would never fire); the newest scene is saved at most delayMs after the first unsaved change
      if (timer === null) timer = setT(() => { timer = null; void start() }, o.delayMs ?? 800)
    },
    async flush() {
      if (timer !== null) { clearT(timer); timer = null }
      await start()
    },
    state: () => st,
    version: () => version,
  }
}
