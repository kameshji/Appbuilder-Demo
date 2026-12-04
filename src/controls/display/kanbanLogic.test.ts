import { describe, expect, it } from 'vitest'
import { NO_VALUE, applyMoves, buildBoard, dropIndex, parseColumns, stepMove } from './kanbanLogic'

const items = [
  { Title: 'Brief', Status: 'To do' },
  { Title: 'Logo', Status: 'Doing' },
  { Title: 'Copy', Status: 'to do' },
  { Title: 'Launch', Status: '' },
  { Title: 'Invoice', Status: 'Done' },
]
const names = (b: ReturnType<typeof buildBoard>) => b.map((c) => `${c.name}:${c.cards.map((x) => x.rec.Title).join('|')}`)

describe('Kanban columns', () => {
  it('reads a list of column names', () => {
    expect(parseColumns(' To do, Doing ,, Done, Doing ')).toEqual(['To do', 'Doing', 'Done'])
    expect(parseColumns('')).toEqual([])
  })
  it('without names: the values in the order they first appear, ignoring case, empty ones in "No value"', () => {
    expect(names(buildBoard(items, 'Status', ''))).toEqual(['To do:Brief|Copy', 'Doing:Logo', `${NO_VALUE}:Launch`, 'Done:Invoice'])
  })
  it('with names: their order, empty columns kept, other values added at the end', () => {
    expect(names(buildBoard(items, 'status', 'Done, Review, To do'))).toEqual(['Done:Invoice', 'Review:', 'To do:Brief|Copy', 'Doing:Logo', `${NO_VALUE}:Launch`])
  })
  it('without a group field every card is in one column', () => {
    expect(names(buildBoard(items, '', ''))).toEqual([`${NO_VALUE}:Brief|Logo|Copy|Launch|Invoice`])
  })
})

describe('Kanban moves', () => {
  const board = buildBoard(items, 'Status', 'To do, Doing, Done')
  it('moves a card to another column at a place, and moves in order', () => {
    expect(names(applyMoves(board, [{ index: 0, to: 'Done', at: 0 }]))).toEqual(['To do:Copy', 'Doing:Logo', 'Done:Brief|Invoice', `${NO_VALUE}:Launch`])
    expect(names(applyMoves(board, [{ index: 0, to: 'Done', at: 9 }, { index: 1, to: 'To do', at: 0 }]))).toEqual(['To do:Logo|Copy', 'Doing:', 'Done:Invoice|Brief', `${NO_VALUE}:Launch`])
  })
  it('skips a move of a card or to a column that is not there, and leaves the board it was given alone', () => {
    expect(names(applyMoves(board, [{ index: 42, to: 'Done', at: 0 }, { index: 1, to: 'Nowhere', at: 0 }]))).toEqual(names(board))
    expect(board[0]!.cards.length).toBe(2)
  })
  it('a step with the keyboard', () => {
    expect(stepMove(board, 0, 1, 'right')).toEqual({ col: 1, at: 1 })
    expect(stepMove(board, 0, 0, 'left')).toBeNull()
    expect(stepMove(board, 0, 1, 'up')).toEqual({ col: 0, at: 0 })
    expect(stepMove(board, 0, 1, 'down')).toBeNull()
    expect(stepMove(board, 2, 0, 'right')).toEqual({ col: 3, at: 0 })
  })
  it('the place of a drop from the middles of the cards', () => {
    expect(dropIndex([100, 200, 300], 50)).toBe(0)
    expect(dropIndex([100, 200, 300], 150)).toBe(1)
    expect(dropIndex([100, 200, 300], 999)).toBe(3)
    expect(dropIndex([], 10)).toBe(0)
  })
})
