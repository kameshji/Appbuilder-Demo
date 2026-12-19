/**
 * The phone's narration tile (Narration.tsx), in place of the menu button: PA Studio says, in one short line with an
 * emoji, what is going on (a change waiting for the person's OK, tasks running late, copies to sort, new messages) or
 * nudges a little (a greeting, "say hi to someone", "jot something down?"). A tap opens the line's question with its
 * choices. The rules here have no React, so they are tested on their own (narrationLines.test.ts).
 */

export interface NarrationFacts {
  /** the hour of the day, 0-23 */
  hour: number
  /** the person's first name, when known */
  name?: string
  /** tasks due today, and how many of them are late */
  due: number
  late: number
  /** the assistant's chats that stop for the person (newest first) */
  waiting: { id: string; title: string; waiting?: 'approve' | 'answer' | '' }[]
  /** copies waiting to be sorted on the Clipboard */
  unsorted: number
  /** new messages in the Community */
  unread: number
}

export type NarrationAction =
  | { kind: 'go'; id: string }
  | { kind: 'chat'; id: string }
  | { kind: 'quick'; id: 'new-task' | 'new-note' }
  | { kind: 'later' }

export interface NarrationChoice { emoji: string; label: string; action: NarrationAction }
export interface NarrationLine {
  /** the same id for the same kind of line, so "Later" puts it away for this visit */
  id: string
  emoji: string
  /** what the tile says (short: it is one line on a phone) */
  text: string
  /** what the popup asks */
  ask: string
  choices: NarrationChoice[]
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`
const LATER: NarrationChoice = { emoji: '⏰', label: 'Later', action: { kind: 'later' } }

/** the greeting of the hour, with its emoji */
export function hello(hour: number, name?: string): { emoji: string; text: string } {
  const who = name ? `, ${name}` : ''
  if (hour < 5) return { emoji: '🌙', text: `Up late${who}?` }
  if (hour < 12) return { emoji: '☀️', text: `Good morning${who}!` }
  if (hour < 17) return { emoji: '🌤️', text: `Good afternoon${who}!` }
  if (hour < 21) return { emoji: '🌇', text: `Good evening${who}!` }
  return { emoji: '🌙', text: `Winding down${who}?` }
}

/**
 * The lines of the moment, the most pressing first: what waits for the person, then what is new, then a greeting and
 * small nudges (there are always some). dismissed: the ids put away with "Later" on this visit.
 */
export function narrationLines(f: NarrationFacts, dismissed: ReadonlySet<string> = new Set()): NarrationLine[] {
  const lines: NarrationLine[] = []
  const waiting = f.waiting.filter((c) => c.waiting === 'approve' || c.waiting === 'answer')
  if (waiting.length) {
    const first = waiting[0]!
    lines.push({
      id: 'waiting',
      emoji: '🫣',
      text: waiting.length === 1 ? 'Psst… something needs your OK' : `Psst… ${waiting.length} things need your OK`,
      ask: first.waiting === 'answer' ? `I have a question for you in “${first.title}”. Shall we look?` : `I stopped at “${first.title}” for your OK. Shall we look?`,
      choices: [{ emoji: '👀', label: 'Show me', action: { kind: 'chat', id: first.id } }, LATER],
    })
  }
  if (f.late > 0) {
    lines.push({
      id: 'late',
      emoji: '⏰',
      text: `${plural(f.late, 'task')} running late`,
      ask: `${plural(f.late, 'task is', 'tasks are')} past ${f.late === 1 ? 'its' : 'their'} time. Shall we sort ${f.late === 1 ? 'it' : 'them'} out?`,
      choices: [{ emoji: '📋', label: 'Open my tasks', action: { kind: 'go', id: 'tasks' } }, LATER],
    })
  } else if (f.due > 0) {
    lines.push({
      id: 'due',
      emoji: '📋',
      text: `${plural(f.due, 'task')} for today. You've got this! 💪`,
      ask: `${plural(f.due, 'task is', 'tasks are')} due today. Want to tick ${f.due === 1 ? 'it' : 'them'} off?`,
      choices: [{ emoji: '✅', label: 'Open my tasks', action: { kind: 'go', id: 'tasks' } }, { emoji: '➕', label: 'Add another', action: { kind: 'quick', id: 'new-task' } }, LATER],
    })
  }
  if (f.unread > 0) {
    lines.push({
      id: 'unread',
      emoji: '💬',
      text: `${plural(f.unread, 'new message')} for you`,
      ask: `${f.unread === 1 ? 'Someone wrote' : 'People wrote'} to you in the Community. Read ${f.unread === 1 ? 'it' : 'them'} now?`,
      choices: [{ emoji: '💬', label: 'Open messages', action: { kind: 'go', id: 'community' } }, LATER],
    })
  }
  if (f.unsorted > 0) {
    lines.push({
      id: 'clips',
      emoji: '📎',
      text: `Psst… ${plural(f.unsorted, 'copy', 'copies')} to sort`,
      ask: `You copied ${f.unsorted === 1 ? 'something' : `${f.unsorted} things`}. Shall we put ${f.unsorted === 1 ? 'it' : 'them'} somewhere useful?`,
      choices: [{ emoji: '🗂️', label: 'Sort them', action: { kind: 'go', id: 'clipboard' } }, LATER],
    })
  }
  const h = hello(f.hour, f.name)
  lines.push({
    id: 'hello',
    emoji: h.emoji,
    text: h.text,
    ask: 'What shall we start with?',
    choices: [
      { emoji: '➕', label: 'New task', action: { kind: 'quick', id: 'new-task' } },
      { emoji: '📝', label: 'New note', action: { kind: 'quick', id: 'new-note' } },
      { emoji: '✨', label: 'Ask PA Studio', action: { kind: 'go', id: 'assistant' } },
    ],
  })
  lines.push({
    id: 'say-hi',
    emoji: '👋',
    text: 'Say hi to someone today?',
    ask: 'A quick hello keeps people close. Who will it be?',
    choices: [{ emoji: '👋', label: 'Open Community', action: { kind: 'go', id: 'community' } }, LATER],
  })
  lines.push({
    id: 'jot',
    emoji: '💡',
    text: 'Psst… want to jot something down?',
    ask: 'An idea, a to-do, a reminder? Catch it before it flies off.',
    choices: [{ emoji: '📝', label: 'New note', action: { kind: 'quick', id: 'new-note' } }, { emoji: '➕', label: 'New task', action: { kind: 'quick', id: 'new-task' } }, LATER],
  })
  const shown = lines.filter((l) => !dismissed.has(l.id))
  // the greeting always stays, so the tile never goes blank
  return shown.length ? shown : lines.filter((l) => l.id === 'hello')
}

/** how long one line stays before the next one comes (ms) */
export const LINE_MS = 6500
