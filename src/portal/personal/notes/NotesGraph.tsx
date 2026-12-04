/**
 * The graph of PA Studio's notes: a dot per note, a line per link (src/notes/vault.ts buildGraph, laid out by
 * src/notes/graphLayout.ts). Click a dot to open the note; drag to move around, wheel or the buttons to zoom. "This
 * note" shows only the open note and the notes within two links of it.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent, type WheelEvent } from 'react'
import { Maximize, Minus, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Segmented } from '@/portal/kit'
import { cn } from '@/lib/utils'
import { layoutGraph } from '@/notes/graphLayout'
import { localGraph, type GraphData } from '@/notes/vault'

type Scope = 'all' | 'local'

export function NotesGraph({ graph, openId, onOpen, className }: { graph: GraphData; openId: string | null; onOpen(id: string): void; className?: string }) {
  const [scope, setScope] = useState<Scope>('all')
  const [view, setView] = useState({ k: 1, x: 0, y: 0 })
  const [hover, setHover] = useState<string | null>(null)
  const svg = useRef<SVGSVGElement>(null)
  const area = useRef<HTMLDivElement>(null)
  // one unit is one pixel: labels keep their size whatever the pane's size
  const [box, setBox] = useState({ w: 320, h: 480 })
  useEffect(() => {
    const el = area.current
    if (!el || typeof ResizeObserver !== 'function') return
    const ro = new ResizeObserver(() => { if (el.clientWidth && el.clientHeight) setBox({ w: el.clientWidth, h: el.clientHeight }) })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const drag = useRef<{ px: number; py: number; x: number; y: number; moved: boolean } | null>(null)

  const g = useMemo(() => (scope === 'local' ? localGraph(graph, openId) : graph), [scope, graph, openId])
  // the layout depends on the notes and links only, not on which one is open
  const shape = `${g.nodes.map((n) => n.id).join(',')}|${g.edges.map((e) => `${e.source}-${e.target}`).join(',')}`
  // room around the dots for their names
  const size = Math.max(160, Math.min(box.w - 140, box.h - 80))
  const pos = useMemo(() => layoutGraph(g.nodes.map((n) => n.id), g.edges, { size }), [shape, size]) // eslint-disable-line react-hooks/exhaustive-deps

  const near = useMemo(() => {
    const focus = hover ?? openId
    const s = new Set<string>()
    if (!focus) return s
    s.add(focus)
    for (const e of g.edges) {
      if (e.source === focus) s.add(e.target)
      if (e.target === focus) s.add(e.source)
    }
    return s
  }, [g.edges, hover, openId])

  const zoom = (f: number) => setView((v) => ({ ...v, k: Math.max(0.3, Math.min(4, v.k * f)) }))
  const onWheel = (e: WheelEvent) => zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15)
  const onDown = (e: PointerEvent) => {
    drag.current = { px: e.clientX, py: e.clientY, x: view.x, y: view.y, moved: false }
  }
  const onMove = (e: PointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.px
    const dy = e.clientY - d.py
    if (!d.moved && Math.hypot(dx, dy) < 4) return
    if (!d.moved) (e.currentTarget as Element).setPointerCapture?.(e.pointerId)
    d.moved = true
    setView((v) => ({ ...v, x: d.x + dx, y: d.y + dy }))
  }
  const onUp = () => { setTimeout(() => { drag.current = null }, 0) }

  const labels = g.nodes.length <= 60 || view.k >= 1.4

  return (
    <div className={cn('flex h-full min-h-0 flex-col', className)} data-testid="notes-graph">
      <div className="flex items-center gap-2 px-3 pt-3 pb-2">
        <span className="mr-auto text-[13px] font-medium text-muted-foreground">Graph</span>
        <Segmented size="sm" label="Graph of" value={scope} onChange={(v) => setScope(v)} options={[{ value: 'all', label: 'All' }, { value: 'local', label: 'This note' }]} />
      </div>
      <div ref={area} className="relative min-h-0 flex-1">
        {!g.nodes.length ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">{scope === 'local' ? 'Open a note to see its links.' : 'No notes yet.'}</p>
        ) : (
          <svg
            ref={svg} viewBox={`${-box.w / 2} ${-box.h / 2} ${box.w} ${box.h}`} className="size-full touch-none select-none" role="img" aria-label={`Graph of ${g.nodes.length} notes and ${g.edges.length} links`}
            onWheel={onWheel} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp}
          >
            <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
              {g.edges.map((e) => {
                const a = pos.get(e.source)
                const b = pos.get(e.target)
                if (!a || !b) return null
                const lit = near.size > 0 && near.has(e.source) && near.has(e.target) && (e.source === (hover ?? openId) || e.target === (hover ?? openId))
                return <line key={`${e.source}-${e.target}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className={lit ? 'stroke-primary/70' : 'stroke-border'} strokeWidth={(lit ? 1.4 : 1) / view.k} />
              })}
              {g.nodes.map((n) => {
                const p = pos.get(n.id)
                if (!p) return null
                const open = n.id === openId
                const lit = near.has(n.id)
                const dim = near.size > 0 && !lit
                const r = Math.min(12, 4 + Math.sqrt(n.degree) * 2.2)
                return (
                  <g
                    key={n.id} transform={`translate(${p.x} ${p.y})`} className="cursor-pointer" data-testid="graph-node" data-id={n.id} data-open={open || undefined}
                    onPointerEnter={() => setHover(n.id)} onPointerLeave={() => setHover((h) => (h === n.id ? null : h))}
                    onClick={() => { if (!drag.current?.moved) onOpen(n.id) }}
                  >
                    <title>{n.title || 'Untitled'}</title>
                    <circle r={(r + 6) / view.k} className="fill-transparent" />
                    <circle r={r / view.k} className={cn(open ? 'fill-primary' : lit ? 'fill-primary/60' : 'fill-muted-foreground/45', dim && 'opacity-40')} />
                    {(labels || lit) && (
                      <text y={(r + 11) / view.k} textAnchor="middle" fontSize={11 / view.k} className={cn(open ? 'fill-foreground font-medium' : 'fill-muted-foreground', dim && 'opacity-50')}>
                        {(n.title || 'Untitled').length > 28 ? `${(n.title || 'Untitled').slice(0, 27)}…` : n.title || 'Untitled'}
                      </text>
                    )}
                  </g>
                )
              })}
            </g>
          </svg>
        )}
        <div className="absolute bottom-2 left-2 flex gap-1 rounded-md border border-border bg-background p-0.5">
          <Button variant="ghost" size="icon-sm" onClick={() => zoom(1.25)} aria-label="Zoom in" title="Zoom in"><Plus /></Button>
          <Button variant="ghost" size="icon-sm" onClick={() => zoom(0.8)} aria-label="Zoom out" title="Zoom out"><Minus /></Button>
          <Button variant="ghost" size="icon-sm" onClick={() => setView({ k: 1, x: 0, y: 0 })} aria-label="Fit the graph" title="Fit"><Maximize /></Button>
        </div>
      </div>
    </div>
  )
}
