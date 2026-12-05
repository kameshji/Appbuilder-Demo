/**
 * The assistant button moves like a carrom striker (docs/plan/personal-phone-fullscreen.md, part 2): drag it, flick it
 * and it slides on, slows down and bounces off the edges, and it rests wherever it stops, inside the usable area (never
 * under the bars, the keyboard or a composer marked `data-fab-avoid`). The rules are in src/phone/striker.ts (pure,
 * tested); this hook does the DOM: pointer events, one requestAnimationFrame loop while it slides, the place in
 * localStorage (`pa.fab.pos.v1`, fractions of the usable area with the keyboard closed), and the listeners that move it
 * back inside when the area changes (resize, rotation, the keyboard, a composer, the side chat).
 *
 * The pull shot: a press on the button's border ring (or just outside it) and a pull back draws an aim line with its
 * bounces (an SVG laid over the page, written straight to the DOM); the further back, the harder; letting go launches it
 * the other way with the same slide. A press in the middle is the drag, flick and tap above. The ring lights up under a
 * mouse.
 *
 * The position is `transform: translate3d()` on the seat (a fixed wrapper at 0, 0), written straight to its style: no
 * React state per frame. The button inside keeps its own transform for the Alt picker.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import {
  STORAGE_KEY, STRIKER, aimPath, clamp, defaultPosition, dragStarted, estimateVelocity, fromFraction, isTap, nudge, parseStored, pullToShot, serialize,
  shouldSlide, step, toFraction, usableBounds, zoneAt, type Bounds, type Fraction, type Insets, type Point, type Sample, type Shot, type SlideState,
} from '@/phone/striker'

type StrikerState = 'rest' | 'held' | 'drag' | 'slide' | 'aim'

export interface StrikerOptions {
  /** the seat is on screen (the hook does nothing while it is not) */
  active: boolean
  /** no drag while the Alt picker is open; a slide stops */
  disabled: boolean
  reduced: boolean
  /** px taken off the right (the open side chat on a wide screen) */
  rightTaken: number
  /** a tap on the border ring (no pull): what a tap on the button does */
  onTap?: () => void
}

export interface Striker {
  /** true when the click that comes now ends a drag, a flick or a long press: it must not open the chat */
  swallowClick(): boolean
}

/** the safe-area insets, read from an element padded with env() (the only way to read them) */
let probe: HTMLDivElement | null = null
function safeInsets(): Insets {
  if (!probe || !probe.isConnected) {
    probe = document.createElement('div')
    probe.setAttribute('aria-hidden', 'true')
    probe.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)'
    document.body.appendChild(probe)
  }
  const cs = getComputedStyle(probe)
  return { top: parseFloat(cs.paddingTop) || 0, right: parseFloat(cs.paddingRight) || 0, bottom: parseFloat(cs.paddingBottom) || 0, left: parseFloat(cs.paddingLeft) || 0 }
}

const SVG = 'http://www.w3.org/2000/svg'
/** the aim line of a pull: the band from the button to the pointer, the path it will take, its bounces, where it stops */
function drawAim(svg: SVGSVGElement | null, from: Point, pointer: Point, shot: Shot | null, b: Bounds | null): SVGSVGElement {
  if (!svg) {
    svg = document.createElementNS(SVG, 'svg')
    svg.setAttribute('data-testid', 'assistant-fab-aim')
    svg.setAttribute('aria-hidden', 'true')
    svg.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:229;overflow:visible'
    document.body.appendChild(svg)
  }
  const half = STRIKER.SIZE / 2
  const c = { x: from.x + half, y: from.y + half }
  const parts: string[] = [
    `<line data-aim="band" x1="${c.x}" y1="${c.y}" x2="${pointer.x}" y2="${pointer.y}" stroke="var(--muted-foreground)" stroke-opacity="0.45" stroke-width="1.5" stroke-linecap="round" />`,
  ]
  if (shot && b) {
    const a = aimPath(from, shot, b)
    // the path up to its second bounce (a striker's line shows the first one), as a dotted line
    const end = a.bounces.length > 1 ? a.bounces[1]! : a.points.length - 1
    const pts = a.points.slice(0, end + 1).filter((_, i, l) => i % 2 === 0 || i === l.length - 1).map((q) => `${Math.round((q.x + half) * 10) / 10},${Math.round((q.y + half) * 10) / 10}`).join(' ')
    parts.push(`<polyline data-aim="path" points="${pts}" fill="none" stroke="var(--foreground)" stroke-opacity="${0.25 + 0.3 * shot.power}" stroke-width="2" stroke-dasharray="1 7" stroke-linecap="round" stroke-linejoin="round" />`)
    for (const i of a.bounces.slice(0, 2)) { const q = a.points[i]!; parts.push(`<circle data-aim="bounce" cx="${q.x + half}" cy="${q.y + half}" r="3.5" fill="var(--muted-foreground)" fill-opacity="0.6" />`) }
    if (end === a.points.length - 1) parts.push(`<rect data-aim="rest" x="${a.rest.x}" y="${a.rest.y}" width="${STRIKER.SIZE}" height="${STRIKER.SIZE}" rx="${STRIKER.SIZE * 0.22}" fill="none" stroke="var(--muted-foreground)" stroke-opacity="0.5" stroke-width="1.5" stroke-dasharray="3 4" />`)
    svg.setAttribute('data-power', String(Math.round(shot.power * 100) / 100))
    svg.setAttribute('data-bounces', String(a.bounces.length))
    svg.setAttribute('data-rest', `${Math.round(a.rest.x)},${Math.round(a.rest.y)}`)
  } else {
    svg.removeAttribute('data-power')
    svg.removeAttribute('data-bounces')
    svg.removeAttribute('data-rest')
  }
  svg.innerHTML = parts.join('')
  return svg
}

function readStored(): Fraction | null {
  try { return parseStored(localStorage.getItem(STORAGE_KEY)) } catch { return null }
}
function writeStored(f: Fraction) {
  try { localStorage.setItem(STORAGE_KEY, serialize(f)) } catch { /* private mode: the place is not kept */ }
}

/** the usable area now, and the same with the keyboard closed (the remembered place is a fraction of that one) */
function measure(rightTaken: number): { now: Bounds | null; rest: Bounds | null } {
  const vw = document.documentElement.clientWidth || window.innerWidth
  const vh = window.innerHeight
  const insets = safeInsets()
  const kb = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--kb')) || 0
  const header = document.querySelector('[data-fab-top]')
  const hr = header?.getBoundingClientRect()
  const top = hr && hr.height > 0 ? Math.max(0, hr.bottom - insets.top) : 0
  // a composer at the bottom of the screen (not one that only happens to be marked, higher up)
  const floor = vh - Math.max(insets.bottom, kb)
  let bottom = 0
  for (const el of document.querySelectorAll('[data-fab-avoid]')) {
    const r = el.getBoundingClientRect()
    if (r.width > 0 && r.height > 0 && r.bottom >= floor - 4) bottom = Math.max(bottom, r.height)
  }
  const chrome = { top, bottom, right: rightTaken }
  return { now: usableBounds({ w: vw, h: vh }, insets, kb, chrome), rest: usableBounds({ w: vw, h: vh }, insets, 0, chrome) }
}

export function useStriker(seat: RefObject<HTMLDivElement | null>, button: RefObject<HTMLButtonElement | null>, opts: StrikerOptions): Striker {
  const o = useRef(opts)
  o.current = opts
  const pos = useRef<Point | null>(null)
  const bounds = useRef<Bounds | null>(null)
  const restBounds = useRef<Bounds | null>(null)
  const remembered = useRef<Fraction | null>(null)
  const state = useRef<StrikerState>('rest')
  const raf = useRef(0)
  const swallowUntil = useRef(0)
  const transitionTimer = useRef(0)

  const setState = useCallback((s: StrikerState) => {
    state.current = s
    seat.current?.setAttribute('data-state', s)
  }, [seat])

  const write = useCallback((p: Point, animate = false) => {
    pos.current = p
    const el = seat.current
    if (!el) return
    window.clearTimeout(transitionTimer.current)
    if (animate && !o.current.reduced) {
      el.style.transition = 'transform 200ms ease-out'
      transitionTimer.current = window.setTimeout(() => { el.style.transition = '' }, 230)
    } else el.style.transition = ''
    el.style.transform = `translate3d(${Math.round(p.x * 100) / 100}px, ${Math.round(p.y * 100) / 100}px, 0)`
  }, [seat])

  const stopSlide = useCallback(() => {
    if (raf.current) cancelAnimationFrame(raf.current)
    raf.current = 0
  }, [])

  /** it came to rest: remember the place */
  const rest = useCallback(() => {
    stopSlide()
    setState('rest')
    const b = restBounds.current ?? bounds.current
    if (pos.current && b) {
      remembered.current = toFraction(pos.current, b)
      writeStored(remembered.current)
    }
  }, [setState, stopSlide])

  /** the area changed (or the first time): put it where it belongs, without changing the remembered place */
  const relayout = useCallback((first = false) => {
    const el = seat.current
    if (!el) return
    const m = measure(o.current.rightTaken)
    bounds.current = m.now
    restBounds.current = m.rest
    if (!m.now) { el.style.visibility = 'hidden'; return }
    el.style.visibility = ''
    if (state.current === 'drag' || state.current === 'held') {
      if (pos.current) write(clamp(pos.current, m.now))
      return
    }
    if (state.current === 'slide') return // the next step keeps it inside
    const target = remembered.current && m.rest ? clamp(fromFraction(remembered.current, m.rest), m.now) : defaultPosition(m.now)
    const cur = pos.current
    if (!cur || Math.abs(cur.x - target.x) > 0.5 || Math.abs(cur.y - target.y) > 0.5) write(target, !first && !!cur)
  }, [seat, write])

  // the first placement, before the first paint
  useLayoutEffect(() => {
    if (!opts.active) return
    remembered.current = readStored()
    pos.current = null
    setState('rest')
    relayout(true)
  }, [opts.active, relayout, setState])

  useEffect(() => { if (opts.active) seat.current?.toggleAttribute('data-reduced', opts.reduced) }, [opts.active, opts.reduced, seat])
  // the side chat opened or closed
  useEffect(() => { if (opts.active) relayout() }, [opts.active, opts.rightTaken, relayout])
  // the picker opened: no slide, no drag
  useEffect(() => {
    if (opts.disabled && state.current !== 'rest') rest()
    if (opts.disabled) seat.current?.removeAttribute('data-ring-hover')
  }, [opts.disabled, rest, seat])

  // the area: resize, rotation, the keyboard (visualViewport), and anything on the page that adds or takes a composer
  useEffect(() => {
    if (!opts.active) return
    let queued = 0
    const soon = () => { if (!queued) queued = requestAnimationFrame(() => { queued = 0; relayout() }) }
    window.addEventListener('resize', soon)
    window.addEventListener('orientationchange', soon)
    const vv = window.visualViewport
    vv?.addEventListener('resize', soon)
    vv?.addEventListener('scroll', soon)
    const mo = new MutationObserver(soon)
    mo.observe(document.body, { childList: true, subtree: true })
    // --kb is written on the root's style by src/phone/env.ts
    const kbo = new MutationObserver(soon)
    kbo.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] })
    return () => {
      if (queued) cancelAnimationFrame(queued)
      window.removeEventListener('resize', soon)
      window.removeEventListener('orientationchange', soon)
      vv?.removeEventListener('resize', soon)
      vv?.removeEventListener('scroll', soon)
      mo.disconnect()
      kbo.disconnect()
    }
  }, [opts.active, relayout])

  // the pointer and the keys
  useEffect(() => {
    const btn = button.current
    const host = seat.current
    if (!opts.active || !btn || !host) return
    let g: null | {
      id: number; type: string; sx: number; sy: number; st: number; gx: number; gy: number
      travel: number; dragging: boolean; caught: boolean; lifted: boolean; samples: Sample[]; timer: number
      aim: boolean; el: Element
    } = null
    let aimSvg: SVGSVGElement | null = null
    const clearAim = () => { aimSvg?.remove(); aimSvg = null; window.removeEventListener('keydown', onAimKey, true) }
    // Escape while aiming: no shot
    const onAimKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !g?.aim) return
      e.preventDefault()
      e.stopPropagation()
      const was = g
      g = null
      if (was.el.hasPointerCapture?.(was.id)) was.el.releasePointerCapture(was.id)
      swallowUntil.current = performance.now() + 400
      clearAim()
      setState('rest')
    }

    const slide = (v: { vx: number; vy: number }) => {
      if (!pos.current) return
      setState('slide')
      let s: SlideState = { x: pos.current.x, y: pos.current.y, vx: v.vx, vy: v.vy, t: 0 }
      let last = performance.now()
      const frame = (now: number) => {
        const b = bounds.current
        if (!b) { rest(); return }
        const r = step(s, now - last, b)
        last = now
        s = r
        write({ x: r.x, y: r.y })
        if (r.done) { raf.current = 0; rest() } else raf.current = requestAnimationFrame(frame)
      }
      raf.current = requestAnimationFrame(frame)
    }
    const end = (e: PointerEvent, cancelled: boolean) => {
      if (!g || e.pointerId !== g.id) return
      const was = g
      g = null
      window.clearTimeout(was.timer)
      if (was.el.hasPointerCapture?.(e.pointerId)) was.el.releasePointerCapture(e.pointerId)
      if (was.aim) {
        clearAim()
        swallowUntil.current = performance.now() + 400
        const shot = cancelled || o.current.disabled ? null : pullToShot(e.clientX - was.sx, e.clientY - was.sy)
        if (!shot) {
          setState('rest')
          // pressed on the ring and let go without a pull: a tap
          if (!cancelled && isTap(was.travel, e.timeStamp - was.st, was.type)) o.current.onTap?.()
          return
        }
        if (o.current.reduced) {
          // no slide: straight to where the line said it would stop
          const b = bounds.current
          if (b && pos.current) write(aimPath(pos.current, shot, b).rest)
          rest()
        } else slide(shot)
        return
      }
      if (cancelled) {
        // put down in place
        swallowUntil.current = performance.now() + 400
        if (was.dragging || was.caught || was.lifted) rest(); else setState('rest')
        return
      }
      if (!was.dragging) {
        const tap = !was.caught && !was.lifted && isTap(was.travel, e.timeStamp - was.st, was.type)
        if (!tap) swallowUntil.current = performance.now() + 400
        if (was.caught || was.lifted) rest(); else setState('rest')
        return
      }
      swallowUntil.current = performance.now() + 400
      const v = estimateVelocity(was.samples, e.timeStamp)
      if (shouldSlide(v, o.current.reduced)) slide(v)
      else rest()
    }
    const onDown = (e: PointerEvent) => {
      if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0) || o.current.disabled || g) return
      const type = e.pointerType || 'mouse'
      const zone = zoneAt(e.clientX, e.clientY, btn.getBoundingClientRect(), type)
      if (zone === 'none') return
      swallowUntil.current = 0
      // a press catches a sliding button: it stops at once, and this press is a drag (or, on the ring, an aim)
      const caught = state.current === 'slide'
      stopSlide()
      if (!pos.current) relayout(true)
      const p = pos.current ?? { x: 0, y: 0 }
      const el = e.target instanceof Element && host.contains(e.target) ? e.target : btn
      g = {
        id: e.pointerId, type, sx: e.clientX, sy: e.clientY, st: e.timeStamp, gx: e.clientX - p.x, gy: e.clientY - p.y,
        travel: 0, dragging: false, caught, lifted: false, samples: [{ t: e.timeStamp, x: p.x, y: p.y }], timer: 0,
        aim: zone === 'ring', el,
      }
      try { el.setPointerCapture(e.pointerId) } catch { /* the pointer is gone already */ }
      if (g.aim) {
        e.preventDefault()
        setState('aim')
        host.removeAttribute('data-ring-hover')
        window.addEventListener('keydown', onAimKey, true)
        return
      }
      if (caught) setState('held')
      // a long still press lifts it; letting go then puts it down and opens nothing
      const mine = g
      g.timer = window.setTimeout(() => { if (g === mine && !mine.dragging) { mine.lifted = true; setState('held') } }, 600)
    }
    const onMove = (e: PointerEvent) => {
      if (!g) {
        // a mouse over the ring lights it up
        if (e.pointerType === 'mouse' && !o.current.disabled) host.toggleAttribute('data-ring-hover', zoneAt(e.clientX, e.clientY, btn.getBoundingClientRect(), 'mouse') === 'ring')
        return
      }
      if (e.pointerId !== g.id) return
      g.travel = Math.max(g.travel, Math.hypot(e.clientX - g.sx, e.clientY - g.sy))
      if (g.aim) {
        if (o.current.disabled) { clearAim(); return }
        const shot = pullToShot(e.clientX - g.sx, e.clientY - g.sy)
        if (pos.current) aimSvg = drawAim(aimSvg, pos.current, { x: e.clientX, y: e.clientY }, shot, bounds.current)
        return
      }
      if (!g.dragging) {
        if (!dragStarted(g.travel, g.type)) return
        g.dragging = true
        window.clearTimeout(g.timer)
        setState('drag')
      }
      const b = bounds.current
      if (!b) return
      const p = clamp({ x: e.clientX - g.gx, y: e.clientY - g.gy }, b)
      write(p)
      g.samples.push({ t: e.timeStamp, x: p.x, y: p.y })
      if (g.samples.length > 32) g.samples.splice(0, g.samples.length - 32)
    }
    const onUp = (e: PointerEvent) => end(e, false)
    const onCancel = (e: PointerEvent) => end(e, true)
    const onClick = (e: MouseEvent) => {
      if (performance.now() < swallowUntil.current) {
        swallowUntil.current = 0
        e.preventDefault()
        e.stopPropagation()
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || o.current.disabled) return
      swallowUntil.current = 0
      const b = bounds.current
      if (!b || !pos.current) return
      const p = nudge(pos.current, e.key, e.shiftKey, b)
      if (!p) return
      e.preventDefault()
      stopSlide()
      write(p, true)
      rest()
    }
    const onMenu = (e: Event) => { if (g || state.current !== 'rest') e.preventDefault() }
    const onOut = (e: PointerEvent) => { if (!(e.relatedTarget instanceof Node && host.contains(e.relatedTarget))) host.removeAttribute('data-ring-hover') }
    // the seat hears the button and the ring around it
    host.addEventListener('pointerdown', onDown)
    host.addEventListener('pointermove', onMove)
    host.addEventListener('pointerup', onUp)
    host.addEventListener('pointercancel', onCancel)
    host.addEventListener('pointerout', onOut)
    host.addEventListener('contextmenu', onMenu)
    btn.addEventListener('click', onClick)
    btn.addEventListener('keydown', onKey)
    return () => {
      if (g) window.clearTimeout(g.timer)
      clearAim()
      host.removeAttribute('data-ring-hover')
      host.removeEventListener('pointerdown', onDown)
      host.removeEventListener('pointermove', onMove)
      host.removeEventListener('pointerup', onUp)
      host.removeEventListener('pointercancel', onCancel)
      host.removeEventListener('pointerout', onOut)
      host.removeEventListener('contextmenu', onMenu)
      btn.removeEventListener('click', onClick)
      btn.removeEventListener('keydown', onKey)
      stopSlide()
    }
  }, [opts.active, button, seat, relayout, rest, setState, stopSlide, write])

  useEffect(() => () => { stopSlide(); window.clearTimeout(transitionTimer.current) }, [stopSlide])

  return { swallowClick: () => performance.now() < swallowUntil.current }
}
