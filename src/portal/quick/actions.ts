/**
 * What the quick picker can do: the catalogue the person picks from in Settings ("Assistant button"), the default
 * ring, the store of the person's choice and of the side chat, and running an action.
 *
 * The choice is kept per person in this browser's localStorage under `appbuilder-quick-picker:<userId>` (the
 * project's preferences are client-side and per user too, src/platform/preferences.ts; the key starts with
 * "appbuilder" so Settings > Data and privacy clears it with the rest).
 */
import { create } from 'zustand'
import { CalendarDays,
  BotMessageSquare, ListChecks, ClipboardList, Globe, Home, LayoutGrid, LifeBuoy, ListPlus, MessageCircle, Share2, NotebookPen, Presentation, Search, Settings, Smartphone, SunMoon, Table2, UsersRound, Workflow, type LucideIcon,
} from 'lucide-react'
import { go, type Route } from '@/router'
import { usePrefs } from '@/platform/preferences'
import { useUi } from '@/runtime/ui'
import { notesApi } from '@/notes/api'
import { normalizeRing } from './logic'

export interface QuickAction {
  id: string
  label: string
  /** one line for Settings */
  hint: string
  icon: LucideIcon
  group: 'Do' | 'Go to'
}

const page = (id: string, label: string, icon: LucideIcon): QuickAction => ({ id: `go-${id}`, label, hint: `Opens ${label}.`, icon, group: 'Go to' })

export const QUICK_ACTIONS: readonly QuickAction[] = [
  { id: 'ask', label: 'Ask the assistant', hint: 'Opens the assistant in a side chat, on the page you are on.', icon: MessageCircle, group: 'Do' },
  { id: 'new-task', label: 'New task', hint: 'Opens Tasks with the cursor in "Add a task".', icon: ListPlus, group: 'Do' },
  { id: 'new-note', label: 'New note', hint: 'Makes an empty note and opens it.', icon: NotebookPen, group: 'Do' },
  { id: 'search', label: 'Search', hint: 'Puts the cursor in the search box. On a page without a list it goes to Home first.', icon: Search, group: 'Do' },
  { id: 'theme', label: 'Light or dark', hint: 'Switches between the light and the dark theme.', icon: SunMoon, group: 'Do' },
  { id: 'settings', label: 'Settings', hint: 'Opens Settings.', icon: Settings, group: 'Go to' },
  page('home', 'Home', Home),
  page('tasks', 'Tasks', ListChecks),
  page('calendar', 'Calendar', CalendarDays),
  page('notes', 'Notes', NotebookPen),
  page('whiteboards', 'Whiteboards', Presentation),
  page('clipboard', 'Clipboard', ClipboardList),
  page('browser', 'Browser', Globe),
  page('socials', 'Socials', Share2),
  page('assistant', 'Assistant', BotMessageSquare),
  page('apps', 'Apps', LayoutGrid),
  page('tables', 'Tables', Table2),
  page('flows', 'Automations', Workflow),
  page('community', 'Community', UsersRound),
  page('phonesync', 'Phone', Smartphone),
  page('help', 'Help & feedback', LifeBuoy),
]
export const QUICK_IDS = QUICK_ACTIONS.map((a) => a.id)
export const DEFAULT_RING: readonly string[] = ['ask', 'new-task', 'new-note', 'search', 'go-home', 'go-tasks', 'go-community', 'theme']
export const actionById = (id: string): QuickAction | undefined => QUICK_ACTIONS.find((a) => a.id === id)

const ROUTES: Record<string, Route> = {
  'go-home': { page: 'home' }, 'go-tasks': { page: 'u', id: 'tasks' }, 'go-calendar': { page: 'u', id: 'calendar' }, 'go-notes': { page: 'u', id: 'notes' }, 'go-whiteboards': { page: 'u', id: 'whiteboards' },
  'go-clipboard': { page: 'u', id: 'clipboard' }, 'go-browser': { page: 'u', id: 'browser' }, 'go-socials': { page: 'u', id: 'socials' }, 'go-assistant': { page: 'u', id: 'assistant' }, 'go-apps': { page: 'apps' },
  'go-tables': { page: 'tables' }, 'go-flows': { page: 'flows' }, 'go-community': { page: 'u', id: 'community' }, 'go-phonesync': { page: 'u', id: 'phonesync' },
  'go-help': { page: 'u', id: 'help' }, settings: { page: 'settings' },
}

/* ------------------------------------------------------------------ store */

const KEY = 'appbuilder-quick-picker'

function readRing(user: string): string[] {
  try {
    const t = user ? localStorage.getItem(`${KEY}:${user}`) : null
    return normalizeRing(t ? (JSON.parse(t) as { ring?: unknown }).ring : null, QUICK_IDS, DEFAULT_RING)
  } catch {
    return normalizeRing(null, QUICK_IDS, DEFAULT_RING)
  }
}

interface QuickState {
  user: string
  ring: string[]
  /** the side chat is open */
  chatOpen: boolean
  load(user: string): void
  setRing(ids: string[]): void
  resetRing(): void
  setChatOpen(open: boolean): void
}

export const useQuick = create<QuickState>((set, get) => ({
  user: '',
  ring: [...DEFAULT_RING],
  chatOpen: false,
  load(user) {
    if (user === get().user) return
    set({ user, ring: readRing(user) })
  },
  setRing(ids) {
    const ring = normalizeRing(ids, QUICK_IDS, DEFAULT_RING)
    set({ ring })
    try {
      if (get().user) localStorage.setItem(`${KEY}:${get().user}`, JSON.stringify({ v: 1, ring }))
    } catch {
      /* storage refused: the change lasts for this page only */
    }
  },
  resetRing() {
    set({ ring: [...DEFAULT_RING] })
    try {
      if (get().user) localStorage.removeItem(`${KEY}:${get().user}`)
    } catch {
      /* ignore */
    }
  },
  setChatOpen(chatOpen) { set({ chatOpen }) },
}))

/* ------------------------------------------------------------------ running */

/** focuses the first element matching `selector` once it is there and enabled (a page that is still loading) */
function focusWhenReady(selector: string, tries = 40) {
  const el = document.querySelector<HTMLInputElement>(selector)
  if (el && !el.disabled && el.offsetParent !== null) {
    el.focus()
    return
  }
  if (tries > 0) window.setTimeout(() => focusWhenReady(selector, tries - 1), 50)
}

/** runs an action of the catalogue; `fail` shows what went wrong */
export async function runQuickAction(id: string, fail: (e: unknown) => void): Promise<void> {
  const route = ROUTES[id]
  if (route) return go(route)
  switch (id) {
    case 'ask':
      useQuick.getState().setChatOpen(true)
      return
    case 'new-task':
      go({ page: 'u', id: 'tasks' })
      focusWhenReady('[data-testid="task-quick-add"]')
      return
    case 'new-note':
      try {
        const nid = await notesApi.create({ subject: 'Untitled note' })
        location.hash = `#u-notes?n=${encodeURIComponent(nid)}`
      } catch (e) {
        fail(e)
      }
      return
    case 'search': {
      const box = document.querySelector<HTMLInputElement>('[data-testid="global-search"]')
      if (!box || box.disabled || box.offsetParent === null) go({ page: 'home' })
      focusWhenReady('[data-testid="global-search"]')
      return
    }
    case 'theme':
      usePrefs.getState().set({ theme: useUi.getState().theme === 'dark' ? 'light' : 'dark' })
      return
  }
}
