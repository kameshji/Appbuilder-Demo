/**
 * Shapes that look drawn by hand with a marker, for the notes graph (NotesGraph.tsx): a circle that wobbles a little
 * and overshoots where the pen started, and a line that bows a little. Deterministic: the same seed always draws the
 * same shape, so a note keeps its own scribble.
 */

/** a number from 0 to 1 for a seed and a draw (mulberry32 over a hash of the seed) */
export function seeded(seed: string): () => number {
  let h = 1779033703 ^ seed.length
  for (let i = 0; i < seed.length; i++) { h = Math.imul(h ^ seed.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19) }
  let a = h >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const f = (n: number) => Math.round(n * 100) / 100

/** a smooth path through the points (Catmull-Rom as cubic Béziers) */
function smooth(pts: readonly { x: number; y: number }[]): string {
  let d = `M${f(pts[0].x)} ${f(pts[0].y)}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)]
    d += ` C${f(p1.x + (p2.x - p0.x) / 6)} ${f(p1.y + (p2.y - p0.y) / 6)} ${f(p2.x - (p3.x - p1.x) / 6)} ${f(p2.y - (p3.y - p1.y) / 6)} ${f(p2.x)} ${f(p2.y)}`
  }
  return d
}

/**
 * A circle of radius r drawn in one stroke: the radius wanders by up to `wobble` of itself and the pen goes a little
 * past where it started. closed: no overshoot (a filled blob).
 */
export function wobblyCircle(r: number, seed: string, { wobble = 0.1, closed = false }: { wobble?: number; closed?: boolean } = {}): string {
  const rnd = seeded(seed)
  const steps = 12
  const start = rnd() * Math.PI * 2
  const sweep = Math.PI * 2 + (closed ? 0 : 0.25 + rnd() * 0.35)
  const pts: { x: number; y: number }[] = []
  for (let i = 0; i <= steps; i++) {
    const a = start + (sweep * i) / steps
    const rr = r * (1 + (rnd() - 0.5) * 2 * wobble)
    pts.push({ x: Math.cos(a) * rr, y: Math.sin(a) * rr })
  }
  if (closed) pts[pts.length - 1] = pts[0]
  return smooth(pts) + (closed ? ' Z' : '')
}

/** how far a link bows sideways, as a share of its length (from -0.07 to 0.07), and the jitter of its second stroke */
export function bowOf(seed: string): { bow: number; jitter: number } {
  const rnd = seeded(seed)
  return { bow: (rnd() - 0.5) * 0.14, jitter: (rnd() - 0.5) * 0.05 }
}

/** a line from a to b that bows by `bow` of its length (a quadratic curve) */
export function markerLine(ax: number, ay: number, bx: number, by: number, bow: number): string {
  const dx = bx - ax, dy = by - ay
  const cx = (ax + bx) / 2 - dy * bow
  const cy = (ay + by) / 2 + dx * bow
  return `M${f(ax)} ${f(ay)} Q${f(cx)} ${f(cy)} ${f(bx)} ${f(by)}`
}
