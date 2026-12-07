/**
 * The graph of PA Studio's notes: a note is a marker-drawn circle, a link a marker line (src/notes/sketch.ts); laid out
 * by src/notes/graphLayout.ts, then alive: on opening the notes spread out from the middle and the lines draw
 * themselves, the notes float a little, and a note can be dragged (its linked notes follow on springs; it stays where it
 * is dropped). The ink boils faintly, like a hand-drawn animation. Click a note to open it; drag the paper to move
 * around, wheel or the buttons to zoom. "This note" shows only the open note and the notes within two links of it.
 * With reduced motion the notes sit still and the ink does not move.
 */
import { useEffect, useId, useMemo, useRef, useState, type PointerEvent, type WheelEvent } from 'react'
import { Maximize, Minus, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Segmented } from '@/portal/kit'
import { cn } from '@/lib/utils'
import { layoutGraph, type Point } from '@/notes/graphLayout'
import { bowOf, markerLine, seeded, wobblyCircle } from '@/notes/sketch'
import { localGraph, type GraphData } from '@/notes/vault'

type Scope = 'all' | 'local'
interface Body { x: number; y: number; vx: number; vy: number; hx: number; hy: number; phase: number }

/** the pull of a note to its place, of a link to its length, and how fast motion dies away (per 1/60 s) */
const HOME = 0.012
const LINK = 0.02
const DAMP = 0.86
/** how far a note floats from its place, in pixels */
const DRIFT = 2.2
/** how often the ink changes (ms) */
const BOIL_MS = 220

const INK = 'var(--app-notes)'
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
/** a note's radius on screen, in pixels (more links, a bigger note) */
const radiusOf = (degree: number) => Math.min(12, 4.5 + Math.sqrt(degree) * 2.2)
/** a link's two strokes, from the edge of one note's circle to the other's (the pen stops a hair short) */
function strokes(a: Point, b: Point, ra: number, rb: number, bow: number, jitter: number): [string, string] {
  const dx = b.x - a.x, dy = b.y - a.y
  const d = Math.hypot(dx, dy) || 1
  const ux = dx / d, uy = dy / d
  const s = Math.min(ra + 1.5, d / 2), e = Math.min(rb + 1.5, d / 2)
  const ax = a.x + ux * s, ay = a.y + uy * s, bx = b.x - ux * e, by = b.y - uy * e
  return [markerLine(ax, ay, bx, by, bow), markerLine(ax + 0.6 * uy, ay - 0.6 * ux, bx - 0.6 * uy, by + 0.6 * ux, bow + jitter)]
}
const title = (t: string) => { const s = t || 'Untitled'; return s.length > 28 ? `${s.slice(0, 27)}…` : s }

export function NotesGraph({ graph, openId, onOpen, className }: { graph: GraphData; openId: string | null; onOpen(id: string): void; className?: string }) {
  const [scope, setScope] = useState<Scope>('all')
  const [view, setView] = useState({ k: 1, x: 0, y: 0 })
  const viewRef = useRef(view)
  viewRef.current = view
  const [hover, setHover] = useState<string | null>(null)
  const svg = useRef<SVGSVGElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const uid = useId().replace(/:/g, '')
  // one unit is one pixel: labels keep their size whatever the pane's size
  const [box, setBox] = useState({ w: 320, h: 480 })
  useEffect(() => {
    const el = area.current
    if (!el || typeof ResizeObserver !== 'function') return
    const ro = new ResizeObserver(() => { if (el.clientWidth && el.clientHeight) setBox({ w: el.clientWidth, h: el.clientHeight }) })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // panning the paper, or dragging a note
  const drag = useRef<{ px: number; py: number; x: number; y: number; moved: boolean; node?: string } | null>(null)

  const g = useMemo(() => (scope === 'local' ? localGraph(graph, openId) : graph), [scope, graph, openId])
  // the layout depends on the notes and links only, not on which one is open
  const shape = `${g.nodes.map((n) => n.id).join(',')}|${g.edges.map((e) => `${e.source}-${e.target}`).join(',')}`
  // room around the notes for their names
  const size = Math.max(160, Math.min(box.w - 140, box.h - 80))
  const pos = useMemo(() => layoutGraph(g.nodes.map((n) => n.id), g.edges, { size }), [shape, size]) // eslint-disable-line react-hooks/exhaustive-deps

  // the live positions: a note keeps where it is when the layout changes; a new one comes out of the middle
  const bodies = useRef(new Map<string, Body>())
  const rest = useRef(new Map<string, number>())
  useMemo(() => {
    const still = reducedMotion()
    const next = new Map<string, Body>()
    for (const [id, p] of pos) {
      const was = bodies.current.get(id)
      const phase = seeded(id)() * Math.PI * 2
      next.set(id, was ? { ...was, hx: p.x, hy: p.y } : { x: still ? p.x : p.x * 0.15, y: still ? p.y : p.y * 0.15, vx: 0, vy: 0, hx: p.x, hy: p.y, phase })
    }
    bodies.current = next
    rest.current = new Map(g.edges.map((e) => {
      const a = pos.get(e.source), b = pos.get(e.target)
      return [`${e.source}-${e.target}`, a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0]
    }))
  }, [pos]) // eslint-disable-line react-hooks/exhaustive-deps
  // a new picture draws itself in (the lines, then the notes)
  const [drawKey, setDrawKey] = useState(0)
  useEffect(() => { setDrawKey((k) => k + 1) }, [shape])

  const nodeEls = useRef(new Map<string, SVGGElement>())
  const labelEls = useRef(new Map<string, SVGGElement>())
  const edgeEls = useRef(new Map<string, SVGPathElement[]>())
  const turb = useRef<SVGFETurbulenceElement>(null)
  const bows = useMemo(() => new Map(g.edges.map((e) => [`${e.source}-${e.target}`, bowOf(`${e.source}-${e.target}`)])), [g.edges])

  const radius = useMemo(() => new Map(g.nodes.map((n) => [n.id, radiusOf(n.degree)])), [g.nodes])
  const place = () => {
    const k = viewRef.current.k
    for (const [id, b] of bodies.current) {
      const t = `translate(${b.x.toFixed(2)} ${b.y.toFixed(2)})`
      nodeEls.current.get(id)?.setAttribute('transform', t)
      labelEls.current.get(id)?.setAttribute('transform', t)
    }
    for (const e of g.edges) {
      const key = `${e.source}-${e.target}`
      const a = bodies.current.get(e.source), b = bodies.current.get(e.target), w = bows.get(key)
      const els = edgeEls.current.get(key)
      if (!a || !b || !w || !els) continue
      const [d0, d1] = strokes(a, b, (radius.get(e.source) ?? 6) / k, (radius.get(e.target) ?? 6) / k, w.bow, w.jitter)
      els[0]?.setAttribute('d', d0)
      els[1]?.setAttribute('d', d1)
    }
  }

  // the motion: springs home and along the links, a slow float, the dragged note under the pointer
  useEffect(() => {
    if (!g.nodes.length) return
    const still = reducedMotion()
    let frame = 0
    let last = performance.now()
    let boilAt = 0
    let seed = 1
    const step = (now: number) => {
      frame = requestAnimationFrame(step)
      const el = svg.current
      if (!el || document.hidden || !el.getClientRects().length) { last = now; return }
      const dt = Math.min(3, (now - last) / (1000 / 60))
      last = now
      const B = bodies.current
      const held = drag.current?.moved ? drag.current.node : undefined
      for (const e of g.edges) {
        const a = B.get(e.source), b = B.get(e.target)
        if (!a || !b) continue
        const dx = b.x - a.x, dy = b.y - a.y
        const d = Math.hypot(dx, dy) || 0.01
        const f = ((d - (rest.current.get(`${e.source}-${e.target}`) ?? d)) / d) * LINK * dt
        a.vx += dx * f; a.vy += dy * f
        b.vx -= dx * f; b.vy -= dy * f
      }
      const t = now / 1000
      for (const [id, b] of B) {
        if (id === held) { b.vx = 0; b.vy = 0; continue }
        const fx = still ? b.hx : b.hx + Math.sin(t * 0.7 + b.phase) * DRIFT
        const fy = still ? b.hy : b.hy + Math.cos(t * 0.55 + b.phase * 1.3) * DRIFT
        b.vx = (b.vx + (fx - b.x) * HOME * dt) * DAMP ** dt
        b.vy = (b.vy + (fy - b.y) * HOME * dt) * DAMP ** dt
        b.x += b.vx * dt
        b.y += b.vy * dt
      }
      place()
      // the ink boils: a new grain now and then
      if (!still && now - boilAt > BOIL_MS && turb.current) { boilAt = now; seed = (seed % 7) + 1; turb.current.setAttribute('seed', String(seed)) }
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shape, bows, radius])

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

  // the pointer in the graph's own units
  const toGraph = (clientX: number, clientY: number): Point => {
    const r = svg.current!.getBoundingClientRect()
    const v = viewRef.current
    return { x: (clientX - r.left - r.width / 2 - v.x) / v.k, y: (clientY - r.top - r.height / 2 - v.y) / v.k }
  }
  const zoom = (f: number) => setView((v) => ({ ...v, k: Math.max(0.3, Math.min(4, v.k * f)) }))
  const onWheel = (e: WheelEvent) => zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15)
  const onDown = (e: PointerEvent, node?: string) => {
    drag.current = { px: e.clientX, py: e.clientY, x: view.x, y: view.y, moved: false, node }
  }
  const onMove = (e: PointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.px
    const dy = e.clientY - d.py
    if (!d.moved && Math.hypot(dx, dy) < 4) return
    if (!d.moved) svg.current?.setPointerCapture?.(e.pointerId)
    d.moved = true
    if (d.node) {
      const b = bodies.current.get(d.node)
      if (b) { const p = toGraph(e.clientX, e.clientY); b.x = p.x; b.y = p.y }
      return
    }
    setView((v) => ({ ...v, x: d.x + dx, y: d.y + dy }))
  }
  const onUp = () => {
    const d = drag.current
    // a dropped note stays where it is put
    if (d?.moved && d.node) { const b = bodies.current.get(d.node); if (b) { b.hx = b.x; b.hy = b.y } }
    setTimeout(() => { drag.current = null }, 0)
  }

  const labels = g.nodes.length <= 60 || view.k >= 1.4
  const focus = hover ?? openId
  const k = view.k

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
            onWheel={onWheel} onPointerDown={(e) => onDown(e)} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={onUp}
          >
            <defs>
              {/* the marker's grain: the ink's edge wavers a little */}
              <filter id={`ink-${uid}`} x="-20%" y="-20%" width="140%" height="140%">
                <feTurbulence ref={turb} type="fractalNoise" baseFrequency="0.04" numOctaves={2} seed={1} result="grain" />
                <feDisplacementMap in="SourceGraphic" in2="grain" scale={1.8} xChannelSelector="R" yChannelSelector="G" />
              </filter>
            </defs>
            <g transform={`translate(${view.x} ${view.y}) scale(${k})`}>
              <g filter={`url(#ink-${uid})`} key={drawKey}>
                {g.edges.map((e, i) => {
                  const key = `${e.source}-${e.target}`
                  const a = bodies.current.get(e.source), b = bodies.current.get(e.target), w = bows.get(key)
                  if (!a || !b || !w) return null
                  const lit = !!focus && (e.source === focus || e.target === focus)
                  const dim = !!focus && !lit
                  const delay = { animationDelay: `${Math.min(600, i * 12)}ms` }
                  const [d0, d1] = strokes(a, b, (radius.get(e.source) ?? 6) / k, (radius.get(e.target) ?? 6) / k, w.bow, w.jitter)
                  return (
                    <g key={key} className={cn('transition-opacity duration-300', dim && 'opacity-40')}>
                      <path
                        ref={(el) => { const l = edgeEls.current.get(key) ?? []; l[0] = el!; edgeEls.current.set(key, l) }}
                        d={d0} pathLength={1} className="pa-ink-draw" style={delay}
                        fill="none" stroke={lit ? INK : 'var(--muted-foreground)'} strokeOpacity={lit ? 0.85 : 0.4} strokeWidth={(lit ? 2.2 : 1.6) / k} strokeLinecap="round"
                      />
                      <path
                        ref={(el) => { const l = edgeEls.current.get(key) ?? []; l[1] = el!; edgeEls.current.set(key, l) }}
                        d={d1} pathLength={1} className="pa-ink-draw" style={delay}
                        fill="none" stroke={lit ? INK : 'var(--muted-foreground)'} strokeOpacity={lit ? 0.4 : 0.18} strokeWidth={0.9 / k} strokeLinecap="round"
                      />
                    </g>
                  )
                })}
                {g.nodes.map((n, i) => {
                  const b = bodies.current.get(n.id)
                  if (!b) return null
                  const open = n.id === openId
                  const lit = near.has(n.id)
                  const dim = near.size > 0 && !lit
                  const r = radiusOf(n.degree) / k
                  return (
                    <g
                      key={n.id} ref={(el) => { if (el) nodeEls.current.set(n.id, el); else nodeEls.current.delete(n.id) }}
                      transform={`translate(${b.x} ${b.y})`} className="cursor-grab active:cursor-grabbing" data-testid="graph-node" data-id={n.id} data-open={open || undefined}
                      onPointerEnter={() => setHover(n.id)} onPointerLeave={() => setHover((h) => (h === n.id ? null : h))}
                      onPointerDown={(e) => { e.stopPropagation(); onDown(e, n.id) }}
                      onClick={() => { if (!drag.current?.moved) onOpen(n.id) }}
                    >
                      <title>{n.title || 'Untitled'}</title>
                      <circle r={r + 6 / k} fill="transparent" />
                      <g className={cn('pa-ink-pop transition-opacity duration-300', dim && 'opacity-40')} style={{ animationDelay: `${150 + Math.min(700, i * 18)}ms` }}>
                        {/* a felt-tip fill, then the pen's circle round it */}
                        <path d={wobblyCircle(r * 0.92, `${n.id}f`, { closed: true, wobble: 0.12 })} fill={INK} fillOpacity={open ? 0.9 : lit ? 0.45 : 0.22} />
                        <path d={wobblyCircle(r, n.id)} fill="none" stroke={open || lit ? INK : 'var(--muted-foreground)'} strokeOpacity={open || lit ? 0.95 : 0.6} strokeWidth={(open ? 2 : 1.4) / k} strokeLinecap="round" />
                        {open && <path d={wobblyCircle(r + 4 / k, `${n.id}o`, { wobble: 0.08 })} fill="none" stroke={INK} strokeOpacity={0.5} strokeWidth={1.2 / k} strokeLinecap="round" />}
                      </g>
                    </g>
                  )
                })}
              </g>
              {/* names stay crisp: outside the ink's grain */}
              <g className="pointer-events-none" key={`l${drawKey}`}>
                {g.nodes.map((n, i) => {
                  const b = bodies.current.get(n.id)
                  const lit = near.has(n.id)
                  if (!b || !(labels || lit)) return null
                  const open = n.id === openId
                  const dim = near.size > 0 && !lit
                  const r = radiusOf(n.degree)
                  return (
                    <g key={n.id} ref={(el) => { if (el) labelEls.current.set(n.id, el); else labelEls.current.delete(n.id) }} transform={`translate(${b.x} ${b.y})`} className={cn('transition-opacity duration-300', dim && 'opacity-50')}>
                      <text y={(r + 12) / k} textAnchor="middle" fontSize={11 / k} className={cn('pa-ink-fade', open ? 'fill-foreground font-medium' : 'fill-muted-foreground')} style={{ animationDelay: `${300 + Math.min(700, i * 18)}ms` }}>
                        {title(n.title)}
                      </text>
                    </g>
                  )
                })}
              </g>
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
