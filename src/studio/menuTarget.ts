/**
 * Which UI component a context menu opens for. Pure, so the canvas, the keyboard shortcut and the tests share it.
 * The menu itself is the Tree view's menu (NodeMenu.tsx): every entry point opens that one menu.
 */

/** what is under the pointer on the design canvas */
export interface CanvasHit {
  /** innermost [data-node-id] under the pointer (the same element a left click selects), or null for empty canvas */
  nodeId: string | null
  /** a resize handle of the selected UI component */
  onHandle: boolean
  /** canvas chrome: toolbars and banners floating over the canvas */
  onChrome: boolean
  /** a text field, which keeps the browser's own menu (cut, copy, paste) */
  editable: boolean
}

export interface CanvasState {
  design: boolean
  /** a drag, resize, marquee or pan is under way */
  gestureActive: boolean
  screenId: string
  selection: string[]
  exists: (id: string) => boolean
}

export type MenuDecision =
  /** let the browser show its own menu */
  | { kind: 'native' }
  /** show no menu at all */
  | { kind: 'none' }
  /** select `id` and open the menu for it */
  | { kind: 'open'; id: string }

export function canvasMenuTarget(hit: CanvasHit, s: CanvasState): MenuDecision {
  if (!s.design || hit.editable) return { kind: 'native' }
  if (s.gestureActive || hit.onChrome) return { kind: 'none' }
  if (hit.onHandle && s.selection.length === 1 && s.exists(s.selection[0])) return { kind: 'open', id: s.selection[0] }
  if (hit.nodeId && s.exists(hit.nodeId)) return { kind: 'open', id: hit.nodeId }
  // empty canvas around the screen, or the screen itself: the screen's menu
  return s.exists(s.screenId) ? { kind: 'open', id: s.screenId } : { kind: 'none' }
}

export interface KeyLike {
  key: string
  shiftKey: boolean
  ctrlKey: boolean
  altKey: boolean
  metaKey: boolean
}

/** Shift+F10 or the Menu key */
export function isMenuKey(e: KeyLike): boolean {
  if (e.ctrlKey || e.altKey || e.metaKey) return false
  return e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)
}

/** the UI component the keyboard menu opens for: the last selected one, else the screen */
export function keyboardMenuTarget(selection: string[], screenId: string, exists: (id: string) => boolean): string | null {
  for (let i = selection.length - 1; i >= 0; i--) if (exists(selection[i])) return selection[i]
  return exists(screenId) ? screenId : null
}

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

/** where the keyboard menu appears: just inside the top-left of the part of the UI component that is on screen */
export function menuAnchor(r: Box | null, view: { w: number; h: number }): { x: number; y: number } {
  const center = { x: Math.round(view.w / 2), y: Math.round(view.h / 2) }
  if (!r) return center
  const left = Math.max(0, r.left)
  const top = Math.max(0, r.top)
  const right = Math.min(view.w, r.left + r.width)
  const bottom = Math.min(view.h, r.top + r.height)
  if (right <= left || bottom <= top) return center
  return { x: Math.round(left + Math.min(12, (right - left) / 2)), y: Math.round(top + Math.min(12, (bottom - top) / 2)) }
}
