/**
 * The black hole that takes the striker home (useStriker.ts): a while after the striker was left away from its cradle,
 * at a random moment, a small black hole opens in the cradle, the striker trembles, then drifts toward it on an
 * inward spiral, slowly at first and faster and faster, spinning, until it drops in; the hole closes behind it with a
 * flash. Comic-book alien tech: a dark core, a violet ring of light, speed lines turning around it (index.css,
 * .pa-hole). Nothing of this runs for anyone who asks for less motion (the caller checks).
 */
import type { Point } from '@/phone/striker'

/** when the next pull comes, after the striker came to rest away from home (ms) */
export const nextPull = () => 25_000 + Math.random() * 50_000

const GRAB = 520 // the tremble before it moves
const PULL = 2300 // the spiral in

export interface Pull { cancel(): void }

/** open the hole at `home` (the striker's top left there; `size` its side) and draw the striker in; `move` writes a
 * position, `spin` turns and scales the button, `done` runs once it is home (not when cancelled) */
export function blackHolePull(o: { from: Point; home: Point; size: number; move(p: Point): void; spin(deg: number, scale: number): void; done(): void }): Pull {
  const c = { x: o.home.x + o.size / 2, y: o.home.y + o.size / 2 }
  const hole = document.createElement('div')
  hole.className = 'pa-hole'
  hole.setAttribute('aria-hidden', 'true')
  hole.setAttribute('data-testid', 'assistant-fab-hole')
  hole.style.left = `${c.x}px`
  hole.style.top = `${c.y}px`
  hole.innerHTML = '<i class="pa-hole-lines"></i><i class="pa-hole-ring"></i><i class="pa-hole-core"></i>'
  document.body.appendChild(hole)
  requestAnimationFrame(() => hole.setAttribute('data-open', ''))

  let raf = 0
  let stopped = false
  const t0 = performance.now()
  const d = { x: o.from.x - o.home.x, y: o.from.y - o.home.y }
  const turns = Math.PI * (1.2 + Math.random() * 0.8) * (Math.random() < 0.5 ? -1 : 1)
  const close = (flash: boolean) => {
    hole.setAttribute('data-closing', flash ? 'flash' : '')
    window.setTimeout(() => hole.remove(), 600)
  }
  const frame = (now: number) => {
    if (stopped) return
    const t = now - t0
    if (t < GRAB) {
      // grabbed: a tremble that grows
      const a = 1.5 + 2.5 * (t / GRAB)
      o.move({ x: o.from.x + (Math.random() - 0.5) * a * 2, y: o.from.y + (Math.random() - 0.5) * a * 2 })
      o.spin((Math.random() - 0.5) * 8, 1)
      raf = requestAnimationFrame(frame)
      return
    }
    const u = Math.min(1, (t - GRAB) / PULL)
    // slowly at first, then ever faster: the pull of the hole
    const e = u * u * u
    const r = 1 - e
    const th = turns * e
    const cos = Math.cos(th), sin = Math.sin(th)
    o.move({ x: o.home.x + (d.x * cos - d.y * sin) * r, y: o.home.y + (d.x * sin + d.y * cos) * r })
    o.spin(720 * e * Math.sign(turns), 1 - 0.25 * Math.sin(Math.PI * e))
    if (u < 1) { raf = requestAnimationFrame(frame); return }
    o.spin(0, 1)
    close(true)
    o.done()
  }
  raf = requestAnimationFrame(frame)
  return {
    cancel() {
      if (stopped) return
      stopped = true
      cancelAnimationFrame(raf)
      o.spin(0, 1)
      close(false)
    },
  }
}
