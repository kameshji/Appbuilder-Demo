/**
 * A home-screen widget or a pinned app icon of the phone app (Widgets.java) opens PA Studio at a page, an app or a
 * quick action. MainActivity leaves it in window.__paOpen and fires "appbuilder-open"; the shell takes it once it is
 * up (Shell.tsx). Checked again here: the same rule as Widgets.OPEN. #u-tasks?open=<id>: a task with steps left
 * (TasksPage opens it).
 */
export const WIDGET_OPEN = /^(#u(-[A-Za-z0-9_-]{1,80})?|#u-tasks\?open=[A-Za-z0-9_-]{1,80}|quick:(new-task|new-note))$/

export type WidgetTarget = { kind: 'hash'; hash: string } | { kind: 'quick'; id: 'new-task' | 'new-note' }

export function widgetTarget(v: unknown): WidgetTarget | null {
  if (typeof v !== 'string' || !WIDGET_OPEN.test(v)) return null
  return v.startsWith('quick:') ? { kind: 'quick', id: v.slice(6) as 'new-task' | 'new-note' } : { kind: 'hash', hash: v }
}

/** takes what is waiting (once) and anything that comes later; returns the cleanup */
export function onWidgetOpen(run: (t: WidgetTarget) => void): () => void {
  const w = window as unknown as { __paOpen?: unknown }
  const take = () => {
    const t = widgetTarget(w.__paOpen)
    w.__paOpen = undefined
    if (t) run(t)
  }
  take()
  window.addEventListener('appbuilder-open', take)
  return () => window.removeEventListener('appbuilder-open', take)
}
