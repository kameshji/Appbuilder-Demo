/**
 * The chat's shortcuts, shared by the page and the server.
 *
 *  - "/" commands do one thing at once, without the model. Those marked `server` are done by the server
 *    (server/core/assistant/commands.ts) and kept in the chat with an Undo where there is one; those marked `page` are
 *    done by the page (AssistantPage.tsx: a new chat, a new bill, a question with the web or a skill).
 *  - "@" names something of the workspace (an app, a list, a note, a dashboard, an automation, a whiteboard, a saved link,
 *    a page). Sent alone it opens it; sent with a question, the assistant answers about it (the server adds what it is).
 */
export interface ChatCommand { name: string; args: string; about: string; where: 'server' | 'page' }

export const CHAT_COMMANDS: readonly ChatCommand[] = [
  { name: '/note', args: 'text', about: 'Write a note', where: 'server' },
  { name: '/task', args: 'what  when', about: 'Add a task; a time makes it a reminder ("kal 5 baje")', where: 'server' },
  { name: '/clip', args: 'text', about: 'Keep text on the Clipboard page', where: 'server' },
  { name: '/save-link', args: 'address  what it is', about: 'Save a link; ask for it by name later and it opens', where: 'server' },
  { name: '/find', args: 'words', about: 'Search your notes, tasks, clips, lists and saved links', where: 'server' },
  { name: '/bill', args: '', about: 'Make a new bill', where: 'page' },
  { name: '/web', args: 'question', about: 'Ask, with a search of the web', where: 'page' },
  { name: '/skill', args: 'name  question', about: 'Run one of your skills', where: 'page' },
  { name: '/new', args: '', about: 'Start a new chat', where: 'page' },
  { name: '/help', args: '', about: 'Show these commands and @', where: 'server' },
]

/** "/task call Ravi kal" -> { command, rest: "call Ravi kal" }; null when the text is not one of the commands */
export function splitCommand(text: string): { command: ChatCommand; rest: string } | null {
  const m = /^(\/[a-z-]+)(?:\s+([\s\S]*))?$/i.exec(text.trim())
  if (!m) return null
  const command = CHAT_COMMANDS.find((c) => c.name === m[1]!.toLowerCase())
  return command ? { command, rest: (m[2] ?? '').trim() } : null
}

/** the commands that fit what is typed: only while the first word is being typed */
export const slashFits = (text: string): ChatCommand[] =>
  /^\/[a-z-]*$/i.test(text) ? CHAT_COMMANDS.filter((c) => c.name.startsWith(text.toLowerCase()) && c.name !== text.toLowerCase()) : []

/** /help: every command and @, as the chat shows it */
export const HELP_TEXT = [
  'Shortcuts in the message box:',
  ...CHAT_COMMANDS.map((c) => `${c.name}${c.args ? ` ${c.args.replace(/\s{2,}/g, ', ')}` : ''}: ${c.about}.`),
  '@ and a name: opens an app, list, note, dashboard, automation, whiteboard, saved link or page. With a question ("@Sales how much this month?") the assistant answers about it.',
].join('\n')

/* ------------------------------------------------------------------ @ */

export const MENTION_KINDS = ['app', 'table', 'dashboard', 'automation', 'whiteboard', 'note', 'link', 'page'] as const
export type MentionKind = (typeof MENTION_KINDS)[number]
/** something that can be named with @; detail: the address of a link, the folder of a note */
export interface Mention { kind: MentionKind; id: string; name: string; detail?: string }
export const MENTION_WORD: Record<MentionKind, string> = { app: 'App', table: 'List', dashboard: 'Dashboard', automation: 'Automation', whiteboard: 'Whiteboard', note: 'Note', link: 'Saved link', page: 'Page' }

/** the words after "@" being typed at the cursor (text up to the cursor), or null. Names have spaces ("@Chair or"):
 * the menu shows while something fits, so a question after a picked name ("@Sales how much") closes it */
export function mentionQuery(before: string): string | null {
  const m = /(^|\s)@([^@\n]{0,40})$/.exec(before)
  return m && !/^\s/.test(m[2]!) ? m[2]! : null
}

/** the ones that fit the typed word: names that start with it first, then names with a word that starts with it */
export function mentionFits(items: readonly Mention[], query: string, max = 8): Mention[] {
  const q = query.toLowerCase()
  if (!q) return items.slice(0, max)
  const starts = items.filter((i) => i.name.toLowerCase().startsWith(q))
  const words = items.filter((i) => !starts.includes(i) && i.name.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(q)))
  const inside = items.filter((i) => !starts.includes(i) && !words.includes(i) && i.name.toLowerCase().includes(q))
  return [...starts, ...words, ...inside].slice(0, max)
}

/** the named ones still in the text, and the text without them (empty: the person only wants it opened) */
export function mentionsIn(text: string, picked: readonly Mention[]): { mentions: Mention[]; rest: string } {
  const mentions = picked.filter((m, i) => text.includes(`@${m.name}`) && picked.findIndex((x) => x.kind === m.kind && x.id === m.id) === i)
  let rest = text
  for (const m of [...mentions].sort((a, b) => b.name.length - a.name.length)) rest = rest.split(`@${m.name}`).join(' ')
  return { mentions, rest: rest.replace(/\s+/g, ' ').trim() }
}
