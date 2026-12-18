/**
 * "@" in the chat's message box (src/platform/assistant-commands.ts): the things that can be named, read once when the
 * menu first opens (GET /assistant/mentions, and the pages of the menu), and opening one.
 */
import { useCallback, useEffect, useState } from 'react'
import { usePlatform } from '@/platform'
import { go, routeToHash } from '@/router'
import type { Mention } from '@/platform/assistant-commands'
import { idCall } from '../../identityApi'
import { openAppTab } from '../../workspace'
import { openWebPage } from '../ChatElements'
import { personalNav, type Edition } from '../nav'
import { useBusiness } from '../business'

/** the things that can be named; empty until `load` was called (the first "@") */
export function useMentionItems(): { items: Mention[]; load(): void } {
  const edition = usePlatform((s) => s.product?.edition) as Edition | undefined
  const device = usePlatform((s) => s.session?.device === true)
  const level = useBusiness()?.level ?? 'build'
  const [own, setOwn] = useState<Mention[] | null>(null)
  const [asked, setAsked] = useState(false)
  useEffect(() => {
    if (!asked) return
    let live = true
    idCall<{ items: Mention[] }>('GET', '/assistant/mentions').then((r) => { if (live) setOwn(r.items) }, () => { if (live) setOwn([]) })
    return () => { live = false }
  }, [asked])
  const load = useCallback(() => setAsked(true), [])
  const pages = edition ? personalNav(edition, device, level).flatMap((g) => g.items).filter((n) => !n.soon) : []
  return { items: [...(own ?? []), ...pages.map((n): Mention => ({ kind: 'page', id: routeToHash(n.route), name: n.label }))], load }
}

/** opens what was named: an app in its tab, a list, a note, a dashboard, an automation, a whiteboard, a page, a link */
export function openMention(m: Mention): void {
  switch (m.kind) {
    case 'app': openAppTab(m.id); return
    case 'table': go({ page: 'table', id: m.id }); return
    case 'dashboard': location.hash = `#u-dashboards?d=${encodeURIComponent(m.id)}`; return
    case 'automation': go({ page: 'flow', id: m.id }); return
    case 'note': location.hash = `#u-notes?n=${encodeURIComponent(m.id)}`; return
    case 'whiteboard': window.location.assign(`/whiteboard/?id=${encodeURIComponent(m.id)}`); return
    case 'link': if (m.detail) void openWebPage(m.detail); return
    case 'page': location.hash = m.id
  }
}
