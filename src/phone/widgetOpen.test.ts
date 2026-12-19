import { afterEach, describe, expect, it, vi } from 'vitest'
import { onWidgetOpen, widgetTarget } from './widgetOpen'

const w = globalThis as unknown as { window?: unknown; __paOpen?: unknown }

describe('what a home-screen widget may open (widgetOpen.ts)', () => {
  it('pages, apps and two quick actions; nothing else', () => {
    expect(widgetTarget('#u-tasks')).toEqual({ kind: 'hash', hash: '#u-tasks' })
    expect(widgetTarget('#u-app_3f9a-x')).toEqual({ kind: 'hash', hash: '#u-app_3f9a-x' })
    expect(widgetTarget('#u')).toEqual({ kind: 'hash', hash: '#u' })
    expect(widgetTarget('#u-tasks?open=act_9f2-x')).toEqual({ kind: 'hash', hash: '#u-tasks?open=act_9f2-x' })
    expect(widgetTarget('quick:new-note')).toEqual({ kind: 'quick', id: 'new-note' })
    for (const bad of ['#settings', "#u-x';alert(1)//", 'quick:delete-all', 'javascript:1', '#u-a?b=1', '#u-notes?open=x', '#u-tasks?open=a&b=1', '', null, 5]) expect(widgetTarget(bad), String(bad)).toBeNull()
  })

  describe('handing over', () => {
    afterEach(() => { delete w.__paOpen })
    it('takes what waited before the page was up, once, and what comes later', () => {
      const target = new EventTarget()
      vi.stubGlobal('window', Object.assign(target, { __paOpen: '#u-notes' }))
      const seen: unknown[] = []
      const stop = onWidgetOpen((t) => seen.push(t))
      expect(seen).toEqual([{ kind: 'hash', hash: '#u-notes' }])
      ;(window as unknown as { __paOpen: string }).__paOpen = 'quick:new-task'
      window.dispatchEvent(new Event('appbuilder-open'))
      window.dispatchEvent(new Event('appbuilder-open'))
      expect(seen).toEqual([{ kind: 'hash', hash: '#u-notes' }, { kind: 'quick', id: 'new-task' }])
      stop()
      vi.unstubAllGlobals()
    })
  })
})
