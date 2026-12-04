/**
 * Where the notes sit in the graph view (docs/dev/notes.md): a small force layout, deterministic (the same notes and
 * links always give the same picture). Linked notes pull together, all notes push apart, and a pull towards the middle
 * keeps notes without links near the others. The push weakens with the square of the distance, so a note
 * without links settles in a ring around the linked ones instead of far away. Positions fit a box of `size` × `size`,
 * centred on 0.
 */
import type { GraphEdge } from './vault.ts'

export interface Point { x: number; y: number }

/** the pull towards the middle (with the push of 1/d², a note without links stays about two links away) */
const GRAVITY = 0.8
/** a small graph is spread out at most this much to fill the box */
const MAX_SPREAD = 2.5

export interface LayoutOptions {
  /** the side of the box the nodes fit in */
  size?: number
  iterations?: number
}

/** positions for the node ids (in order), the links pulling them */
export function layoutGraph(ids: readonly string[], edges: readonly GraphEdge[], opts: LayoutOptions = {}): Map<string, Point> {
  const n = ids.length
  const size = opts.size ?? 600
  const out = new Map<string, Point>()
  if (!n) return out
  if (n === 1) return out.set(ids[0], { x: 0, y: 0 })
  const index = new Map(ids.map((id, i) => [id, i]))
  // start on a sunflower spiral: spread out, no randomness
  const golden = Math.PI * (3 - Math.sqrt(5))
  const xs = new Float64Array(n)
  const ys = new Float64Array(n)
  const spread = size / 2.5
  for (let i = 0; i < n; i++) {
    const r = spread * Math.sqrt((i + 0.5) / n)
    xs[i] = r * Math.cos(i * golden)
    ys[i] = r * Math.sin(i * golden)
  }
  const links = edges.map((e) => [index.get(e.source), index.get(e.target)] as const).filter((p): p is readonly [number, number] => p[0] !== undefined && p[1] !== undefined && p[0] !== p[1])
  const k = Math.sqrt((size * size) / n) * 0.55 // ideal distance
  const iterations = opts.iterations ?? (n > 400 ? 80 : n > 150 ? 160 : 300)
  const dx = new Float64Array(n)
  const dy = new Float64Array(n)
  let temp = size / 8
  const cool = temp / (iterations + 1)
  for (let it = 0; it < iterations; it++) {
    dx.fill(0)
    dy.fill(0)
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let ddx = xs[i] - xs[j]
        let ddy = ys[i] - ys[j]
        let d2 = ddx * ddx + ddy * ddy
        if (d2 < 0.01) { ddx = ((i * 7 + j) % 5) - 2 || 1; ddy = ((i + j * 3) % 5) - 2 || 1; d2 = ddx * ddx + ddy * ddy }
        const f = (k * k * k) / (d2 * Math.sqrt(d2))
        dx[i] += ddx * f; dy[i] += ddy * f
        dx[j] -= ddx * f; dy[j] -= ddy * f
      }
    }
    for (const [a, b] of links) {
      const ddx = xs[a] - xs[b]
      const ddy = ys[a] - ys[b]
      const d = Math.sqrt(ddx * ddx + ddy * ddy) || 0.01
      const f = d / k
      dx[a] -= ddx * f; dy[a] -= ddy * f
      dx[b] += ddx * f; dy[b] += ddy * f
    }
    for (let i = 0; i < n; i++) {
      // gravity towards the middle
      dx[i] -= xs[i] * GRAVITY
      dy[i] -= ys[i] * GRAVITY
      const d = Math.sqrt(dx[i] * dx[i] + dy[i] * dy[i]) || 1
      const step = Math.min(d, temp)
      xs[i] += (dx[i] / d) * step
      ys[i] += (dy[i] / d) * step
    }
    temp = Math.max(temp - cool, 0.5)
  }
  // fit into the box, centred
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, xs[i]); maxX = Math.max(maxX, xs[i])
    minY = Math.min(minY, ys[i]); maxY = Math.max(maxY, ys[i])
  }
  const span = Math.max(maxX - minX, maxY - minY, 1)
  const scale = Math.min(MAX_SPREAD, (size * 0.9) / span)
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  for (let i = 0; i < n; i++) out.set(ids[i], { x: (xs[i] - cx) * scale, y: (ys[i] - cy) * scale })
  return out
}
