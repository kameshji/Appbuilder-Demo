/**
 * The name of a chat (PA Studio): a short title made from the first exchange, without a model call. The person's first
 * message, with greetings and polite openings taken off, cut to a few words; when that leaves nothing ("hi"), what the
 * assistant did or said first. Shown in the list of chats.
 */
import { answerPlainText } from '../../../src/platform/assistant-answer.ts'
import type { LogEntry } from './run.ts'

export const TITLE_WORDS = 7
export const TITLE_MAX = 48
export const DEFAULT_TITLE = 'New chat'

const OPENINGS = [
  /^(hi|hello|hey|hiya|good (morning|afternoon|evening)|namaste|ok(ay)?|so|well|um+)\b[\s,!.]*/i,
  /^(please|pls|kindly)\b[\s,]*/i,
  /^(can|could|would|will) you( please)?\b\s*/i,
  /^(i( would|'d) like (you )?to|i want (you )?to|i need (you )?to|i need|help me( to)?|let'?s|tell me|show me)\b\s*/i,
  /^(quickly|just)\b\s*/i,
]
const TAIL = /[\s,;:!?.]+$/
/** small words a title does not end on */
const LOOSE_END = /\s+(a|an|the|to|in|on|at|for|of|and|or|with|my|your|our|this|that|from|by|is|are)$/i

/** "can you please list my open tasks for this week?" -> "List my open tasks for this week" */
export function titleFromText(text: string): string {
  // the first sentence or line that still says something once the openings are gone ("Hello! How can I help?")
  for (const sentence of text.split(/(?<=[.!?])\s+|\n+/)) {
    const t = sentenceTitle(sentence)
    if (t) return t
  }
  return ''
}

function sentenceTitle(sentence: string): string {
  let t = sentence.replace(/\s+/g, ' ').trim()
  for (let changed = true; changed;) {
    changed = false
    for (const re of OPENINGS) {
      const next = t.replace(re, '')
      if (next !== t) {
        t = next
        changed = true
      }
    }
  }
  t = t.replace(TAIL, '').replace(/^["'`]+|["'`]+$/g, '').trim()
  if (!t) return ''
  let out = t.split(' ').slice(0, TITLE_WORDS).join(' ')
  if (out.length > TITLE_MAX) out = out.slice(0, TITLE_MAX).replace(/\s+\S*$/, '') || out.slice(0, TITLE_MAX)
  out = out.replace(TAIL, '')
  for (let next = out.replace(LOOSE_END, ''); next !== out && next; next = out.replace(LOOSE_END, '')) out = next
  return out.charAt(0).toUpperCase() + out.slice(1)
}

/** the title of a chat from its first exchange */
export function chatTitle(log: LogEntry[]): string {
  const first = log.find((e) => e.kind === 'user')
  const own = first && first.kind === 'user' ? titleFromText(first.text) : ''
  if (own && own.split(' ').length >= 2) return own
  // what the assistant did (a receipt) or said first
  const receipt = log.find((e) => e.kind === 'tool' && e.link)
  if (receipt && receipt.kind === 'tool' && receipt.link) return titleFromText(receipt.link.title) || own || DEFAULT_TITLE
  const answer = log.find((e) => e.kind === 'assistant')
  const said = answer && answer.kind === 'assistant' ? titleFromText(answerPlainText(answer.text).replace(/[*_#`>[\]()]/g, '')) : ''
  return own || said || DEFAULT_TITLE
}
