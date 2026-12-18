/**
 * Each PA Studio page's own colour (the --app-* tokens in index.css): its icon in the menu and in the app launcher.
 * Keys are the menu's keys (personal/nav.ts) and the launcher's (launcher.ts).
 */
const KEYS = new Set([
  'home', 'assistant', 'mail', 'tasks', 'calendar', 'business', 'notes', 'whiteboards', 'clipboard', 'browser', 'socials',
  'apps', 'tables', 'datamodel', 'flows', 'connections', 'dashboards', 'printtemplates', 'templates', 'marketplace',
  'community', 'phonesync', 'cloud', 'backups', 'help',
])
/** the menu calls Mail "mailboxes" */
const ALIAS: Record<string, string> = { mailboxes: 'mail' }

/** the colour of a page, as a CSS value; undefined for a page without one */
export function appColor(key: string): string | undefined {
  const k = ALIAS[key] ?? key
  return KEYS.has(k) ? `var(--app-${k})` : undefined
}

/** a light wash of the page's colour (a tile's background) */
export function appTint(key: string, percent = 14): string | undefined {
  const c = appColor(key)
  return c ? `color-mix(in oklch, ${c} ${percent}%, transparent)` : undefined
}
