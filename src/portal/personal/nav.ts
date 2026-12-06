/**
 * Appbuilder Personal: the one-person navigation (docs/plan/personal-spec.md). One list for one person: no Dev mode /
 * User mode switch, no roles, organisation, chat, approvals or environments. Other people are met in the Community
 * (the platform account, CommunityPage.tsx), not inside the install. The pages are the suite's own pages; the
 * planned ones are placeholder pages of the module registry (modules.ts, product 'personal').
 *
 * Presentation only: what a person may do is decided on the server (the edition gate: server/core/personal/edition.ts).
 */
import {
  Archive, Bot, Cable, Mail, CheckSquare, ClipboardList, Cloud, Globe, Home, LayoutDashboard, LayoutGrid, LayoutTemplate, Network, PenLine, Printer,
  LifeBuoy, Smartphone, Store, StickyNote, Table2, UsersRound, Workflow, type LucideIcon,
} from 'lucide-react'
import type { Route } from '@/router'
import { moduleByKey } from '../modules'

export type Edition = 'free' | 'hero' | 'superhero'
export const EDITION_LABEL: Record<Edition, string> = { free: 'Free', hero: 'Hero', superhero: 'Super Hero' }

export interface PersonalNavItem {
  key: string
  label: string
  icon: LucideIcon
  route: Route
  /** the value of the shell's activeNav(route) that lights this entry up */
  active: string
  /** a planned module (placeholder page) */
  soon?: boolean
  /** only these editions list it */
  editions?: Edition[]
}
export interface PersonalNavGroup { key: string; label: string; items: PersonalNavItem[] }

const soon = (key: string, icon: LucideIcon, editions?: Edition[]): PersonalNavItem => ({
  key, label: moduleByKey(key)?.label ?? key, icon, route: { page: 'soon', id: key }, active: `soon-${key}`, soon: true, ...(editions ? { editions } : {}),
})

const GROUPS: PersonalNavGroup[] = [
  {
    key: 'work', label: 'My work', items: [
      { key: 'home', label: 'Home', icon: Home, route: { page: 'home' }, active: 'home' },
      { key: 'tasks', label: 'Tasks', icon: CheckSquare, route: { page: 'u', id: 'tasks' }, active: 'tasks' },
      { key: 'notes', label: 'Notes', icon: StickyNote, route: { page: 'u', id: 'notes' }, active: 'notes' },
      { key: 'mailboxes', label: 'Mail', icon: Mail, route: { page: 'u', id: 'mail' }, active: 'mail' },
      { key: 'whiteboards', label: 'Whiteboards', icon: PenLine, route: { page: 'u', id: 'whiteboards' }, active: 'whiteboards' },
      { key: 'clipboard', label: 'Clipboard', icon: ClipboardList, route: { page: 'u', id: 'clipboard' }, active: 'clipboard' },
      { key: 'browser', label: 'Browser', icon: Globe, route: { page: 'u', id: 'browser' }, active: 'browser' },
      { key: 'assistant', label: 'Assistant', icon: Bot, route: { page: 'u', id: 'assistant' }, active: 'assistant' },
    ],
  },
  {
    key: 'build', label: 'Build', items: [
      { key: 'apps', label: 'Apps', icon: LayoutGrid, route: { page: 'apps' }, active: 'apps' },
      { key: 'tables', label: 'Tables', icon: Table2, route: { page: 'tables' }, active: 'tables' },
      { key: 'datamodel', label: 'Data model', icon: Network, route: { page: 'datamodel' }, active: 'datamodel' },
      { key: 'flows', label: 'Automations', icon: Workflow, route: { page: 'flows' }, active: 'flows' },
      { key: 'connections', label: 'Connections', icon: Cable, route: { page: 'connections' }, active: 'connections' },
      { key: 'dashboards', label: 'Dashboards', icon: LayoutDashboard, route: { page: 'u', id: 'dashboards' }, active: 'dashboards' },
      { key: 'printtemplates', label: 'Print templates', icon: Printer, route: { page: 'printtemplates' }, active: 'printtemplates' },
      { key: 'templates', label: 'Templates', icon: LayoutTemplate, route: { page: 'templates' }, active: 'templates' },
      { key: 'marketplace', label: 'Marketplace', icon: Store, route: { page: 'marketplace' }, active: 'marketplace' },
    ],
  },
  {
    key: 'people', label: 'People', items: [
      { key: 'community', label: 'Community', icon: UsersRound, route: { page: 'u', id: 'community' }, active: 'community' },
    ],
  },
  {
    key: 'device', label: 'This device', items: [
      { key: 'phonesync', label: 'Phone', icon: Smartphone, route: { page: 'u', id: 'phonesync' }, active: 'phonesync' },
      soon('cloud', Cloud, ['hero', 'superhero']),
      { key: 'backups', label: 'Backups', icon: Archive, route: { page: 'settings', id: 'backups' }, active: 'settings' },
    ],
  },
  {
    key: 'help', label: 'Help', items: [
      { key: 'help', label: 'Help & feedback', icon: LifeBuoy, route: { page: 'u', id: 'help' }, active: 'help' },
    ],
  },
]

/** what a paired phone lists: the things it can use (the server refuses the rest whatever is listed; devices/index.ts) */
export const PHONE_NAV = ['home', 'tasks', 'notes', 'clipboard', 'assistant', 'community', 'phonesync'] as const

/** the navigation of an edition: Free lists no cloud entry. device: the session of a paired phone (use only) */
export function personalNav(edition: Edition, device = false): PersonalNavGroup[] {
  // on the phone, "Phone" is where it links to the computer (camera, microphone, speaker, location: PhoneLink.tsx)
  if (device) return GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => (PHONE_NAV as readonly string[]).includes(i.key)).map((i) => (i.key === 'phonesync' ? { ...i, label: 'Link to computer' } : i)) })).filter((g) => g.items.length > 0)
  return GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => !i.editions || i.editions.includes(edition)) }))
}

/** entries of the suite that Appbuilder Personal does not list (they stay reachable by address; the server decides access) */
export const PERSONAL_HIDDEN = ['roles', 'solutions', 'datafiles', 'approvals', 'accounts', 'reports', 'mentions', 'chat', 'agents', 'sites', 'files', 'documents', 'mail'] as const
