/**
 * The "liquid" mark behind the selected entry of a list (the main menu, a pill bar). When the selection moves, the mark
 * first stretches from the old entry over to the new one, then lets go of the old end and settles on the new: a drop
 * pulled across. It sits in the list's own box (the parent must be positioned) and finds the selected entry there by
 * `selector`; entries painted over it must be positioned too (relative).
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { cn } from '@/lib/utils'

export interface LiquidBox { x: number; y: number; w: number; h: number }
type Phase = 'instant' | 'glide' | 'stretch' | 'pull'

/** how long the stretch lasts before the mark lets go of the old entry */
export const STRETCH_MS = 150
/** while stretched the mark is this much thinner on each side: it reads as liquid, not a sliding box */
const THIN = 3

/** the box that covers the old entry and the new one, along the list's axis (thinner across it) */
export function stretchBox(from: LiquidBox, to: LiquidBox, axis: 'x' | 'y'): LiquidBox {
  if (axis === 'y') {
    const y = Math.min(from.y, to.y)
    return { x: to.x + THIN, w: Math.max(0, to.w - 2 * THIN), y, h: Math.max(from.y + from.h, to.y + to.h) - y }
  }
  const x = Math.min(from.x, to.x)
  return { y: to.y + THIN / 2, h: Math.max(0, to.h - THIN), x, w: Math.max(from.x + from.w, to.x + to.w) - x }
}

const near = (a: LiquidBox, b: LiquidBox) => Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.w - b.w) < 0.5 && Math.abs(a.h - b.h) < 0.5

const EASE: Record<Phase, string> = {
  instant: 'none',
  glide: 'transform 300ms var(--pa-ease), width 300ms var(--pa-ease), height 300ms var(--pa-ease), background-color 300ms',
  // the leading edge runs ahead; then the trailing edge catches up with a little overshoot
  stretch: `transform ${STRETCH_MS}ms cubic-bezier(.5,0,.75,0), width ${STRETCH_MS}ms cubic-bezier(.5,0,.75,0), height ${STRETCH_MS}ms cubic-bezier(.5,0,.75,0), background-color 300ms`,
  pull: 'transform 280ms cubic-bezier(.25,1.35,.5,1), width 280ms cubic-bezier(.25,1.35,.5,1), height 280ms cubic-bezier(.25,1.35,.5,1), background-color 300ms',
}

/**
 * selected: what is selected (a key); the mark stretches when it changes and follows the entry quietly otherwise
 * (a folded group opening, the menu widening).
 */
export function LiquidMark({ selector, selected, axis = 'y', color, className, testId }: {
  selector: string; selected: string; axis?: 'x' | 'y'; color?: string; className?: string; testId?: string
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const [state, setState] = useState<{ box: LiquidBox | null; phase: Phase }>({ box: null, phase: 'instant' })
  const last = useRef<{ box: LiquidBox | null; selected: string }>({ box: null, selected })
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const measure = (): LiquidBox | null => {
    const host = ref.current?.parentElement
    const el = host?.querySelector<HTMLElement>(selector)
    if (!host || !el) return null
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height) return null // hidden (the menu leaves out what the app launcher opens)
    const hr = host.getBoundingClientRect()
    return { x: r.left - hr.left + host.scrollLeft - host.clientLeft, y: r.top - hr.top + host.scrollTop - host.clientTop, w: r.width, h: r.height }
  }

  // after every render of the list: a new selection stretches across; anything else moves the mark along quietly
  useLayoutEffect(() => {
    const next = measure()
    const prev = last.current
    const moved = prev.selected !== selected
    last.current = { box: next, selected }
    if (!moved && (timer.current || (next && prev.box && near(next, prev.box)) || (!next && !prev.box))) return
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!next || !prev.box || reduce) { setState({ box: next, phase: 'instant' }); return }
    if (!moved) { setState({ box: next, phase: 'glide' }); return }
    setState({ box: stretchBox(prev.box, next, axis), phase: 'stretch' })
    timer.current = setTimeout(() => {
      timer.current = null
      const settled = measure()
      last.current = { box: settled, selected }
      setState({ box: settled, phase: settled ? 'pull' : 'instant' })
    }, STRETCH_MS)
  })
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])

  // the entry changes size or place without the list rendering (the menu widening as it opens, a folded group sliding
  // open above it): follow it at once, frame by frame while something in the list is moving
  useEffect(() => {
    const host = ref.current?.parentElement
    if (!host) return
    const follow = () => {
      if (timer.current) return
      const next = measure()
      const prev = last.current.box
      if ((next && prev && near(next, prev)) || (!next && !prev)) return
      last.current = { ...last.current, box: next }
      setState({ box: next, phase: 'instant' })
    }
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(follow)
    ro?.observe(host)
    host.querySelectorAll('button, [role="tab"]').forEach((b) => ro?.observe(b))
    let frame = 0
    let until = 0
    const tick = () => { follow(); frame = performance.now() < until ? requestAnimationFrame(tick) : 0 }
    const moving = (e: TransitionEvent) => {
      if (e.target === ref.current) return
      until = performance.now() + 400
      if (!frame) frame = requestAnimationFrame(tick)
    }
    host.addEventListener('transitionstart', moving)
    return () => { ro?.disconnect(); host.removeEventListener('transitionstart', moving); cancelAnimationFrame(frame) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selector])

  const b = state.box
  const style: CSSProperties = b
    ? { transform: `translate(${b.x}px, ${b.y}px)`, width: b.w, height: b.h, transition: EASE[state.phase], ...(color ? { background: color } : {}) }
    : { opacity: 0, transition: 'none' }
  return <span ref={ref} aria-hidden data-testid={testId} data-phase={state.phase} className={cn('pointer-events-none absolute left-0 top-0 rounded-md', !color && 'bg-accent', className)} style={style} />
}
