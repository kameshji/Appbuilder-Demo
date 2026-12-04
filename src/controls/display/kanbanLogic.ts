/**
 * The pure part of the Kanban UI component (kanban.tsx): which columns there are, which card is in which column, and
 * where a moved card lands. No React here, so it is tested on its own (kanbanLogic.test.ts).
 */
import type { FxRecord } from '@/contracts'
import { fieldText } from './helpers'

/** the column name of a card whose group field is empty */
export const NO_VALUE = 'No value'

/** a card on the board: the record and its place in Items (0-based), which is its key while Items stays the same */
export interface Card { rec: FxRecord; index: number }
export interface Column { name: string; cards: Card[] }

/** "To do, Doing, Done" -> ['To do', 'Doing', 'Done']: trimmed, empty parts dropped, each once */
export function parseColumns(text: string): string[] {
  const out: string[] = []
  for (const part of text.split(',')) {
    const name = part.trim()
    if (name && !out.includes(name)) out.push(name)
  }
  return out
}

/**
 * The board from Items. The columns are the ones named in `columnsText` in that order; without it, the values of
 * the group field in the order they first appear. A value that is not named still gets a column at the end, so no
 * card is ever hidden. A card with an empty value goes to the column "No value".
 */
export function buildBoard(items: FxRecord[], groupField: string, columnsText: string): Column[] {
  const named = parseColumns(columnsText)
  const columns: Column[] = named.map((name) => ({ name, cards: [] }))
  const byName = new Map(columns.map((c) => [c.name.toLowerCase(), c]))
  items.forEach((rec, index) => {
    const raw = groupField.trim() ? fieldText(rec, groupField).trim() : ''
    const name = raw || NO_VALUE
    let col = byName.get(name.toLowerCase())
    if (!col) {
      col = { name, cards: [] }
      columns.push(col)
      byName.set(name.toLowerCase(), col)
    }
    col.cards.push({ rec, index })
  })
  return columns
}

/** one move the person made: the card (its index in Items) went to a column, at a place in it (0-based) */
export interface Move { index: number; to: string; at: number }

/**
 * The board with the moves the person made since Items last changed (they show at once, before the app's OnMove has
 * saved them and Items has been read again). A move of a card that is no longer there is skipped.
 */
export function applyMoves(board: Column[], moves: readonly Move[]): Column[] {
  const cols = board.map((c) => ({ name: c.name, cards: c.cards.slice() }))
  for (const m of moves) {
    const target = cols.find((c) => c.name === m.to)
    const from = cols.find((c) => c.cards.some((x) => x.index === m.index))
    if (!target || !from) continue
    const card = from.cards.splice(from.cards.findIndex((x) => x.index === m.index), 1)[0]!
    target.cards.splice(Math.max(0, Math.min(m.at, target.cards.length)), 0, card)
  }
  return cols
}

/** where the card at `from` (column, place) lands for a step with the keyboard: left/right to the next column, up/down in its column */
export function stepMove(board: Column[], col: number, pos: number, dir: 'left' | 'right' | 'up' | 'down'): { col: number; at: number } | null {
  const here = board[col]
  if (!here || !here.cards[pos]) return null
  if (dir === 'up') return pos > 0 ? { col, at: pos - 1 } : null
  if (dir === 'down') return pos < here.cards.length - 1 ? { col, at: pos + 1 } : null
  const next = col + (dir === 'left' ? -1 : 1)
  if (next < 0 || next >= board.length) return null
  return { col: next, at: Math.min(pos, board[next]!.cards.length) }
}

/**
 * The place in a column where a dragged card would land, from the pointer's height and the middles of the cards in
 * that column (the dragged card itself left out).
 */
export function dropIndex(middles: readonly number[], y: number): number {
  let i = 0
  while (i < middles.length && y > middles[i]!) i++
  return i
}
