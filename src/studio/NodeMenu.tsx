import { useCallback } from 'react'
import { ArrowDownToLine, ArrowUpToLine, Copy, Lock, Pencil, Trash2, Unlock } from 'lucide-react'
import type { ControlNode } from '@/contracts'
import { evaluatorOf, useStore } from '@/runtime/store'
import { useUi } from '@/runtime/ui'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { menuAnchor } from './menuTarget'

/**
 * The one context menu for a UI component or screen. The Tree view and the design canvas both open it,
 * so they always offer the same actions.
 */
export function openNodeMenu(id: string, x: number, y: number) {
  useStore.getState().select([id])
  useUi.setState({ nodeMenu: { x, y, id } })
}

/** open the menu from the keyboard, next to the UI component on the canvas (or its Tree view row) */
export function openNodeMenuAtNode(id: string) {
  const st = useStore.getState()
  const isScreen = evaluatorOf(st).byId.get(id)?.node.type === 'Screen'
  const el =
    (isScreen
      ? document.querySelector<HTMLElement>('[data-testid="screen-frame"]')
      : document.querySelector<HTMLElement>(`[data-testid="screen-frame"] [data-node-id="${CSS.escape(id)}"]`)) ??
    document.querySelector<HTMLElement>(`[data-tree-id="${CSS.escape(id)}"]`)
  const r = el?.getBoundingClientRect() ?? null
  const p = menuAnchor(r && { left: r.left, top: r.top, width: r.width, height: r.height }, { w: window.innerWidth, h: window.innerHeight })
  openNodeMenu(id, p.x, p.y)
}

/** start renaming in the Tree view (opened if needed) */
export function startRename(id: string) {
  useUi.setState({ pane: 'tree', renaming: id })
}

function nodeMenuItems(n: ControlNode, screens: number, locked: string[]): MenuItem[] {
  const st = useStore.getState()
  if (n.type === 'Screen')
    return [
      { label: 'Rename', icon: <Pencil />, onSelect: () => startRename(n.id) },
      { label: 'Delete', icon: <Trash2 />, danger: true, disabled: screens < 2, onSelect: () => st.deleteScreen(n.id) },
    ]
  const isLocked = locked.includes(n.id)
  return [
    { label: 'Rename', icon: <Pencil />, onSelect: () => startRename(n.id) },
    { label: 'Duplicate', icon: <Copy />, onSelect: () => st.duplicate([n.id]) },
    { label: 'Copy', icon: <Copy />, onSelect: () => st.copy([n.id]) },
    { label: isLocked ? 'Unlock' : 'Lock', icon: isLocked ? <Unlock /> : <Lock />, onSelect: () => useUi.getState().toggleLock(n.id) },
    { label: 'Bring to front', icon: <ArrowUpToLine />, onSelect: () => st.reorder(n.id, 'front') },
    { label: 'Send to back', icon: <ArrowDownToLine />, onSelect: () => st.reorder(n.id, 'back') },
    { label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => st.remove([n.id]) },
  ]
}

/** mounted once in the Studio */
export function NodeMenu() {
  const menu = useUi((s) => s.nodeMenu)
  const locked = useUi((s) => s.locked)
  const readOnly = useStore((s) => s.readOnly)
  const screens = useStore((s) => s.app.screens.length)
  const node = useStore((s) => (menu ? evaluatorOf(s).byId.get(menu.id)?.node : undefined))
  const close = useCallback(() => useUi.setState({ nodeMenu: null }), [])
  if (!menu || !node) return null
  return (
    // read-only Studio: the actions show but are disabled, as in the Tree view
    <fieldset disabled={readOnly} className="contents">
      <ContextMenu x={menu.x} y={menu.y} items={nodeMenuItems(node, screens, locked)} onClose={close} />
    </fieldset>
  )
}
