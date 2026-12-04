import { describe, expect, it } from 'vitest'
import { canvasMenuTarget, isMenuKey, keyboardMenuTarget, menuAnchor, type CanvasHit, type CanvasState } from './menuTarget'

// a screen with a container, a gallery template child, a form card, a dialog, a locked and a hidden item
const ids = new Set(['scr', 'Container1', 'Label1', 'Gallery1', 'Title1', 'Form1', 'Card1', 'Dialog1', 'Locked1', 'Hidden1'])
const exists = (id: string) => ids.has(id)
const hit = (p: Partial<CanvasHit> = {}): CanvasHit => ({ nodeId: null, onHandle: false, onChrome: false, editable: false, ...p })
const state = (p: Partial<CanvasState> = {}): CanvasState => ({ design: true, gestureActive: false, screenId: 'scr', selection: [], exists, ...p })

describe('canvas right-click target', () => {
  it('opens for the innermost UI component under the pointer, whatever holds it', () => {
    for (const id of ['Label1', 'Title1', 'Card1', 'Dialog1', 'Container1', 'Gallery1', 'Form1'])
      expect(canvasMenuTarget(hit({ nodeId: id }), state())).toEqual({ kind: 'open', id })
  })
  it('opens for locked and hidden items too, as the Tree view does', () => {
    expect(canvasMenuTarget(hit({ nodeId: 'Locked1' }), state())).toEqual({ kind: 'open', id: 'Locked1' })
    expect(canvasMenuTarget(hit({ nodeId: 'Hidden1' }), state())).toEqual({ kind: 'open', id: 'Hidden1' })
  })
  it('targets the clicked item, not the rest of a multi-selection', () => {
    expect(canvasMenuTarget(hit({ nodeId: 'Label1' }), state({ selection: ['Card1', 'Title1'] }))).toEqual({ kind: 'open', id: 'Label1' })
  })
  it('shows the screen menu on empty canvas or the screen itself', () => {
    expect(canvasMenuTarget(hit(), state())).toEqual({ kind: 'open', id: 'scr' })
    expect(canvasMenuTarget(hit({ nodeId: 'scr' }), state())).toEqual({ kind: 'open', id: 'scr' })
  })
  it('falls back to the screen when the element is not in the app any more', () => {
    expect(canvasMenuTarget(hit({ nodeId: 'gone' }), state())).toEqual({ kind: 'open', id: 'scr' })
  })
  it('shows nothing when there is no screen to offer', () => {
    expect(canvasMenuTarget(hit(), state({ screenId: 'none' }))).toEqual({ kind: 'none' })
  })
  it('uses the selected UI component for a right-click on its resize handle', () => {
    expect(canvasMenuTarget(hit({ onHandle: true }), state({ selection: ['Card1'] }))).toEqual({ kind: 'open', id: 'Card1' })
  })
  it('never shows the browser menu over UI components, but keeps it for text fields and outside design', () => {
    expect(canvasMenuTarget(hit({ nodeId: 'Label1' }), state()).kind).toBe('open')
    expect(canvasMenuTarget(hit({ nodeId: 'Label1', editable: true }), state())).toEqual({ kind: 'native' })
    expect(canvasMenuTarget(hit({ nodeId: 'Label1' }), state({ design: false }))).toEqual({ kind: 'native' })
  })
  it('does not interrupt a drag and stays off the canvas toolbars', () => {
    expect(canvasMenuTarget(hit({ nodeId: 'Label1' }), state({ gestureActive: true }))).toEqual({ kind: 'none' })
    expect(canvasMenuTarget(hit({ onChrome: true }), state())).toEqual({ kind: 'none' })
  })
})

describe('keyboard menu', () => {
  const k = (key: string, mods: Partial<Record<'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey', boolean>> = {}) => ({
    key,
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    ...mods,
  })
  it('opens with Shift+F10 or the Menu key only', () => {
    expect(isMenuKey(k('F10', { shiftKey: true }))).toBe(true)
    expect(isMenuKey(k('ContextMenu'))).toBe(true)
    expect(isMenuKey(k('F10'))).toBe(false)
    expect(isMenuKey(k('F10', { shiftKey: true, ctrlKey: true }))).toBe(false)
    expect(isMenuKey(k('ContextMenu', { altKey: true }))).toBe(false)
  })
  it('targets the last selected UI component, else the screen', () => {
    expect(keyboardMenuTarget(['Card1', 'Label1'], 'scr', exists)).toBe('Label1')
    expect(keyboardMenuTarget(['Card1', 'gone'], 'scr', exists)).toBe('Card1')
    expect(keyboardMenuTarget([], 'scr', exists)).toBe('scr')
    expect(keyboardMenuTarget([], 'none', exists)).toBeNull()
  })
  it('places the menu inside the visible part of the UI component', () => {
    const view = { w: 1000, h: 800 }
    expect(menuAnchor({ left: 100, top: 200, width: 80, height: 30 }, view)).toEqual({ x: 112, y: 212 })
    expect(menuAnchor({ left: -50, top: -100, width: 2000, height: 2000 }, view)).toEqual({ x: 12, y: 12 })
    expect(menuAnchor({ left: 100, top: 200, width: 10, height: 6 }, view)).toEqual({ x: 105, y: 203 })
    expect(menuAnchor({ left: 2000, top: 2000, width: 10, height: 10 }, view)).toEqual({ x: 500, y: 400 })
    expect(menuAnchor(null, view)).toEqual({ x: 500, y: 400 })
  })
})
