/**
 * The small picture of a person's app on a phone (PhoneAppTile.tsx): a line icon and the colour of the page it is most
 * like, guessed from the app's name. An app has no icon of its own yet; this keeps the tiles easy to tell apart
 * without inventing colours (the colours are the pages' own, appColors.ts).
 */
export type GlyphKind = 'bill' | 'stock' | 'people' | 'tasks' | 'notes' | 'calendar' | 'money' | 'shop' | 'app'

const WORDS: [GlyphKind, RegExp][] = [
  ['bill', /\b(bills?|invoices?|receipts?|quotes?|quotations?|estimates?|gst)\b/i],
  ['stock', /\b(stock|inventory|items?|products?|warehouse|godown|materials?)\b/i],
  ['money', /\b(expenses?|payments?|accounts?|ledgers?|cash|budget|salary|payroll|udhar|khata)\b/i],
  ['people', /\b(customers?|clients?|contacts?|suppliers?|vendors?|staff|employees?|members?|students?|patients?|leads?|crm)\b/i],
  ['calendar', /\b(bookings?|appointments?|calendar|schedules?|events?|attendance|visits?)\b/i],
  ['tasks', /\b(tasks?|to-?dos?|jobs?|orders?|tickets?|requests?|projects?)\b/i],
  ['shop', /\b(shop|store|sales?|pos|menu|catalogue|catalog)\b/i],
  ['notes', /\b(notes?|diary|journal|log|docs?|documents?)\b/i],
]

/** the kind of an app, from its name (the first matching group wins; 'app' when nothing matches) */
export function glyphOf(name: string): GlyphKind {
  for (const [kind, re] of WORDS) if (re.test(name)) return kind
  return 'app'
}

/** the page whose colour the glyph takes (a key of appColors.ts) */
export const GLYPH_COLOR: Record<GlyphKind, string> = {
  bill: 'business', stock: 'tables', money: 'dashboards', people: 'community', calendar: 'calendar', tasks: 'tasks', shop: 'marketplace', notes: 'notes', app: 'apps',
}
