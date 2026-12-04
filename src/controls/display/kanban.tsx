/**
 * Kanban: cards in columns, from a table. The column of a card is the value of one field (GroupField, e.g. Status);
 * Columns names the columns and their order (empty: the values as they come). A card shows a title, a description,
 * a tag and a footer from fields of the record, and optionally a colour on its left edge.
 *
 * Moving a card: drag it with the mouse or a pen; with the keyboard, Ctrl and an arrow key on a card; on a touch
 * screen (and for anybody), the card's move button opens "Move to". The card moves on the board at once; MovedItem,
 * MovedFrom, MovedTo and MovedIndex are set and OnMove runs, where the app saves it, for example
 *   Patch(Tasks, Kanban1.MovedItem, {Status: Kanban1.MovedTo})
 * When Items changes (read again after the save) the board is drawn from it again.
 *
 * Loading: while Loading is true a loading sign stands over the board (in place of it while there are no cards):
 * LoadingIcon (any icon name, or an animated icon "anim:<id>"; default LoaderCircle) turning when SpinIcon is true,
 * with LoadingText under it, in the accent colour.
 *
 * Pure parts in kanbanLogic.ts.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { ArrowRightLeft, Columns3, LoaderCircle } from 'lucide-react'
import { createPortal } from 'react-dom'
import type { ControlRenderProps, ControlType } from '@/contracts'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { useDevice } from '@/phone/env'
import { toBool, toColor, toNum, toRecords, toText } from '../util'
import { DynIcon, fieldText, tableSignature } from './helpers'
import { applyMoves, buildBoard, dropIndex, stepMove, type Card, type Column, type Move } from './kanbanLogic'

interface Drag { index: number; fromCol: number; x: number; y: number; dx: number; dy: number; width: number; overCol: number | null; at: number }

function KanbanRender({ props, mode, setOutput, fire }: ControlRenderProps) {
  const run = mode === 'run'
  const touch = useDevice().touch
  const items = toRecords(props.Items)
  const sig = tableSignature(items)
  const groupField = toText(props.GroupField)
  const columnsText = toText(props.Columns)
  const titleF = toText(props.TitleField)
  const descF = toText(props.DescriptionField)
  const tagF = toText(props.TagField)
  const footF = toText(props.FooterField)
  const colorF = toText(props.ColorField)
  const allowMove = toBool(props.AllowMove, true)
  const showCounts = toBool(props.ShowCounts, true)
  const dense = toBool(props.Dense, false)
  const colWidth = Math.max(160, toNum(props.ColumnWidth, 272))
  const accent = toColor(props.AccentColor) ?? 'var(--primary)'
  const emptyText = toText(props.EmptyText)
  const loading = toBool(props.Loading, false)

  // the moves since Items last changed; the selected card (its index in Items)
  const [moves, setMoves] = useState<Move[]>([])
  const [selected, setSelected] = useState<number | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const justDragged = useRef(false)
  useEffect(() => { setMoves([]); setSelected(null) }, [sig, groupField, columnsText])

  const board = useMemo(() => applyMoves(buildBoard(items, groupField, columnsText), moves), [sig, groupField, columnsText, moves]) // eslint-disable-line react-hooks/exhaustive-deps

  const select = (card: Card, col: Column) => {
    if (!run) return
    setSelected(card.index)
    setOutput('Selected', card.rec)
    setOutput('SelectedColumn', col.name)
    fire('OnSelect')
  }
  /** put the card at `index` into column `to` at place `at`, and tell the app */
  const move = (index: number, to: number, at: number) => {
    const fromCol = board.findIndex((c) => c.cards.some((x) => x.index === index))
    const from = board[fromCol]
    const target = board[to]
    if (!from || !target) return
    const pos = from.cards.findIndex((x) => x.index === index)
    // the place counted without the card itself, when it stays in its column
    const place = fromCol === to && at > pos ? at - 1 : at
    if (fromCol === to && place === pos) return
    const rec = from.cards[pos]!.rec
    setMoves((m) => [...m, { index, to: target.name, at: place }])
    setOutput('MovedItem', rec)
    setOutput('MovedFrom', from.name)
    setOutput('MovedTo', target.name)
    setOutput('MovedIndex', place + 1)
    fire('OnMove')
  }

  /* ---- dragging with a mouse or a pen (a touch screen uses the move button: a finger scrolls the board) ---- */
  const startDrag = (e: ReactPointerEvent<HTMLDivElement>, card: Card, col: number) => {
    if (!run || !allowMove || e.pointerType === 'touch' || e.button !== 0) return
    const el = e.currentTarget
    const box = el.getBoundingClientRect()
    const sx = e.clientX
    const sy = e.clientY
    let started = false
    const where = (x: number, y: number): { overCol: number | null; at: number } => {
      const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-kanban-col]')
      if (!hit || !root.current?.contains(hit)) return { overCol: null, at: 0 }
      const ci = Number(hit.dataset.kanbanCol)
      const middles = [...hit.querySelectorAll<HTMLElement>('[data-kanban-card]')]
        .filter((c) => Number(c.dataset.kanbanCard) !== card.index)
        .map((c) => { const r = c.getBoundingClientRect(); return r.top + r.height / 2 })
      return { overCol: ci, at: dropIndex(middles, y) }
    }
    const onMove = (ev: PointerEvent) => {
      if (!started && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return
      started = true
      setDrag({ index: card.index, fromCol: col, x: ev.clientX, y: ev.clientY, dx: sx - box.left, dy: sy - box.top, width: box.width, ...where(ev.clientX, ev.clientY) })
    }
    const finish = (ev: PointerEvent, drop: boolean) => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('keydown', onKey, true)
      if (started) {
        justDragged.current = true
        window.setTimeout(() => { justDragged.current = false }, 0)
        const w = where(ev.clientX, ev.clientY)
        if (drop && w.overCol !== null) {
          // the place among the other cards of the column, counted with the card itself when it stays there
          const stays = w.overCol === col
          const pos = board[col]!.cards.findIndex((x) => x.index === card.index)
          move(card.index, w.overCol, stays && w.at >= pos ? w.at + 1 : w.at)
        }
      }
      setDrag(null)
    }
    const onUp = (ev: PointerEvent) => finish(ev, true)
    const onCancel = (ev: PointerEvent) => finish(ev, false)
    // Esc while dragging puts the card back
    const onKey = (ev: globalThis.KeyboardEvent) => { if (ev.key === 'Escape' && started) { ev.preventDefault(); finish(new PointerEvent('pointercancel'), false) } }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('keydown', onKey, true)
  }

  /* ---- the keyboard: Enter or Space selects, Ctrl and an arrow moves ---- */
  const onCardKey = (e: KeyboardEvent<HTMLDivElement>, card: Card, col: number, pos: number) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(card, board[col]!); return }
    if (!allowMove || !e.ctrlKey) return
    const dir = e.key === 'ArrowLeft' ? 'left' : e.key === 'ArrowRight' ? 'right' : e.key === 'ArrowUp' ? 'up' : e.key === 'ArrowDown' ? 'down' : null
    if (!dir) return
    e.preventDefault()
    const step = stepMove(board, col, pos, dir)
    if (!step) return
    // in its own column the place is counted with the card, as in `move`
    move(card.index, step.col, step.col === col && step.at > pos ? step.at + 1 : step.at)
    // the focus follows the card to its new place
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-kanban-card="${card.index}"]`)?.focus())
  }

  const cardPad = dense ? 'px-2.5 py-2' : 'px-3 py-2.5'
  const dragged = drag ? items[drag.index] : undefined
  const noCards = items.length === 0

  return (
    <div ref={root} className="relative size-full" data-testid="kanban">
      <div
        className={cn('flex size-full gap-3', run ? 'overflow-x-auto' : 'pointer-events-none overflow-hidden', loading && !noCards && 'opacity-50')}
        aria-busy={loading || undefined}
      >
        {board.length === 0 && !loading && (
          <div className="flex size-full flex-col items-center justify-center gap-2 text-muted-foreground">
            <Columns3 className="size-6 opacity-60" strokeWidth={1.5} />
            <span className="text-sm">{emptyText || 'No cards'}</span>
          </div>
        )}
        {board.map((col, ci) => {
          const over = drag?.overCol === ci
          return (
            <section
              key={col.name} data-kanban-col={ci} aria-label={col.name}
              className={cn('flex h-full flex-none flex-col rounded-lg bg-muted/60 transition-[box-shadow]', over && 'shadow-[inset_0_0_0_2px_var(--kanban-accent)]')}
              style={{ width: colWidth, '--kanban-accent': accent } as CSSProperties}
            >
              <header className="flex items-center gap-2 px-3 pb-1.5 pt-2.5">
                <h3 className="min-w-0 flex-1 truncate text-sm font-medium">{col.name}</h3>
                {showCounts && <span className="text-xs tabular-nums text-muted-foreground" data-testid={`kanban-count-${ci}`}>{col.cards.length}</span>}
              </header>
              <div className={cn('flex min-h-0 flex-1 flex-col gap-2 px-2 pb-2', run && 'overflow-y-auto')} role="list">
                {col.cards.map((card, pos) => {
                  const title = fieldText(card.rec, titleF)
                  const desc = descF ? fieldText(card.rec, descF) : ''
                  const tag = tagF ? fieldText(card.rec, tagF) : ''
                  const foot = footF ? fieldText(card.rec, footF) : ''
                  const edge = colorF ? toColor(fieldText(card.rec, colorF)) : undefined
                  const isDragged = drag?.index === card.index
                  return (
                    <div key={card.index} role="listitem">
                      {over && drag && drag.at === pos && !isDragged && <DropLine />}
                      <div
                        data-kanban-card={card.index}
                        data-testid={`kanban-card-${card.index + 1}`}
                        tabIndex={run ? 0 : -1}
                        data-selected={selected === card.index ? 'true' : undefined}
                        aria-roledescription={allowMove ? 'Movable card' : undefined}
                        aria-keyshortcuts={allowMove ? 'Control+ArrowLeft Control+ArrowRight Control+ArrowUp Control+ArrowDown' : undefined}
                        onPointerDown={(e) => startDrag(e, card, ci)}
                        onClick={() => { if (!justDragged.current) select(card, col) }}
                        onKeyDown={(e) => onCardKey(e, card, ci, pos)}
                        className={cn(
                          'group relative select-none rounded-md border border-border bg-card text-sm outline-none transition-[border-color,opacity]',
                          cardPad,
                          run && 'cursor-pointer hover:border-foreground/20 focus-visible:ring-2 focus-visible:ring-ring/40',
                          run && allowMove && !touch && 'active:cursor-grabbing',
                          selected === card.index && 'border-[var(--kanban-accent)] hover:border-[var(--kanban-accent)]',
                          isDragged && 'opacity-40',
                        )}
                        style={edge ? { boxShadow: `inset 3px 0 0 0 ${edge}` } : undefined}
                      >
                        <CardBody title={title} desc={desc} tag={tag} foot={foot} dense={dense} />
                        {run && allowMove && board.length > 1 && (
                          <MoveMenu
                            columns={board} current={ci} touch={touch}
                            onMove={(to) => move(card.index, to, board[to]!.cards.length)}
                          />
                        )}
                      </div>
                    </div>
                  )
                })}
                {over && drag && drag.at >= col.cards.filter((c) => c.index !== drag.index).length && <DropLine />}
                {col.cards.length === 0 && emptyText && <p className="px-1 py-2 text-xs text-muted-foreground">{emptyText}</p>}
              </div>
            </section>
          )
        })}
      </div>

      {loading && <LoadingSign props={props} run={run} accent={accent} />}

      {drag && dragged && createPortal(
        // the card under the pointer while it is dragged (on the page itself, so no scaled frame moves it)
        <div
          aria-hidden
          className={cn('pointer-events-none fixed z-[400] rotate-[1.5deg] rounded-md border border-border bg-card text-sm shadow-lg', cardPad)}
          style={{ left: drag.x - drag.dx, top: drag.y - drag.dy, width: drag.width }}
        >
          <CardBody title={fieldText(dragged, titleF)} desc={descF ? fieldText(dragged, descF) : ''} tag={tagF ? fieldText(dragged, tagF) : ''} foot={footF ? fieldText(dragged, footF) : ''} dense={dense} />
        </div>,
        document.body,
      )}
    </div>
  )
}

function CardBody({ title, desc, tag, foot, dense }: { title: string; desc: string; tag: string; foot: string; dense: boolean }) {
  return (
    <>
      <div className="pr-6 font-medium leading-snug [overflow-wrap:anywhere]">{title}</div>
      {desc && <div className={cn('mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]', dense ? 'line-clamp-1' : 'line-clamp-2')}>{desc}</div>}
      {(tag || foot) && (
        <div className="mt-2 flex items-center gap-2 text-xs">
          {tag && <span className="truncate rounded-full bg-muted px-2 py-0.5 text-muted-foreground">{tag}</span>}
          {foot && <span className="ml-auto truncate text-muted-foreground">{foot}</span>}
        </div>
      )}
    </>
  )
}

function DropLine() {
  return <div aria-hidden className="mb-2 h-0.5 rounded-full" style={{ background: 'var(--kanban-accent)' }} />
}

/** "Move to": the way a finger moves a card, and a way for anybody; shown on touch, else when the card is hovered or focused */
function MoveMenu({ columns, current, touch, onMove }: { columns: Column[]; current: number; touch: boolean; onMove(to: number): void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button" aria-label="Move to another column"
          onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}
          className={cn(
            'absolute right-1.5 top-1.5 inline-flex items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:opacity-100',
            touch ? 'size-8' : 'size-6 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100',
          )}
          data-testid="kanban-move"
        >
          <ArrowRightLeft className="size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuLabel>Move to</DropdownMenuLabel>
        {columns.map((c, i) => (i === current ? null : (
          <DropdownMenuItem key={c.name} onSelect={() => onMove(i)} data-testid={`kanban-move-to-${i}`}>{c.name}</DropdownMenuItem>
        )))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** the loading sign: the chosen icon (turning unless SpinIcon is false or it is an animated icon), and a line */
function LoadingSign({ props, run, accent }: { props: ControlRenderProps['props']; run: boolean; accent: string }) {
  const icon = toText(props.LoadingIcon).trim()
  const animated = icon.startsWith('anim:')
  const spin = run && toBool(props.SpinIcon, true) && !animated
  const text = toText(props.LoadingText)
  const size = Math.max(12, toNum(props.LoadingIconSize, 28))
  return (
    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2" role="status" aria-live="polite" data-testid="kanban-loading">
      <span style={{ color: accent }}>
        <DynIcon name={icon} fallback={LoaderCircle} className={cn(spin && 'motion-safe:animate-spin')} style={{ width: size, height: size }} />
      </span>
      {text ? <span className="text-sm text-muted-foreground">{text}</span> : <span className="sr-only">Loading</span>}
    </div>
  )
}

const SAMPLE = '=Table('
  + '{Title: "Write the brief", Status: "To do", Tag: "Docs", Due: "Mon"}, '
  + '{Title: "Pick the colours", Status: "To do", Tag: "Design"}, '
  + '{Title: "Draw the logo", Status: "Doing", Description: "Two ideas, then one", Tag: "Design", Due: "Wed"}, '
  + '{Title: "Send the invoice", Status: "Done", Tag: "Money"})'

export const Kanban: ControlType = {
  type: 'Kanban',
  label: 'Kanban',
  icon: Columns3,
  category: 'Data',
  props: [
    { name: 'Items', kind: 'table', group: 'Data', default: SAMPLE },
    { name: 'GroupField', label: 'Column field', kind: 'text', group: 'Data', default: '="Status"' },
    { name: 'Columns', kind: 'text', group: 'Data', default: '="To do, Doing, Done"' },
    { name: 'TitleField', kind: 'text', group: 'Data', default: '="Title"' },
    { name: 'DescriptionField', kind: 'text', group: 'Data', default: '="Description"' },
    { name: 'TagField', kind: 'text', group: 'Data', default: '="Tag"' },
    { name: 'FooterField', kind: 'text', group: 'Data', default: '="Due"' },
    { name: 'ColorField', kind: 'text', group: 'Data', default: '=""', simple: false },
    { name: 'AllowMove', label: 'Cards can be moved', kind: 'boolean', group: 'Behaviour', default: '=true' },
    { name: 'OnSelect', kind: 'action', group: 'Behaviour', default: '=false' },
    { name: 'OnMove', kind: 'action', group: 'Behaviour', default: '=false' },
    { name: 'Loading', kind: 'boolean', group: 'Behaviour', default: '=false' },
    { name: 'LoadingIcon', kind: 'icon', group: 'Content', default: '="LoaderCircle"' },
    { name: 'LoadingText', kind: 'text', group: 'Content', default: '="Loading cards"' },
    { name: 'SpinIcon', label: 'Turn the loading icon', kind: 'boolean', group: 'Style', default: '=true' },
    { name: 'LoadingIconSize', kind: 'number', group: 'Style', default: '=28', simple: false },
    { name: 'EmptyText', kind: 'text', group: 'Content', default: '="No cards"' },
    { name: 'ShowCounts', kind: 'boolean', group: 'Content', default: '=true' },
    { name: 'ColumnWidth', kind: 'number', group: 'Layout', default: '=272' },
    { name: 'Dense', kind: 'boolean', group: 'Style', default: '=false' },
    { name: 'AccentColor', kind: 'color', group: 'Style', default: '=Blank()', simple: false },
  ],
  outputs: [
    { name: 'Selected', initial: null },
    { name: 'SelectedColumn', initial: '' },
    { name: 'MovedItem', initial: null },
    { name: 'MovedFrom', initial: '' },
    { name: 'MovedTo', initial: '' },
    { name: 'MovedIndex', initial: 0 },
  ],
  defaultSize: { width: 860, height: 420 },
  primaryProp: 'Items',
  render: KanbanRender,
}

