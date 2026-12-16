/**
 * The liquid blob between the Build with AI chat and the striker (QuickAssistant.tsx): while the chat is open, the
 * striker stays in its station in the menu island and a drop of the chat reaches out to it. The shape is pure geometry
 * here (tested), drawn for a striker right of the edge; QuickAssistant mirrors it for the station, left of the chat,
 * and draws it every frame from where the chat's edge and the striker are.
 *
 * It is drawn like two metaballs joining: a wide foot on the chat's edge, a neck that thins the further away the striker
 * is (a thread when far, a thick bridge when near), and a round drop around the striker. Every join is a cubic curve
 * whose handles follow the edge or the circle, so the outline has no corners. `wobble` (-1..1) breathes the neck a
 * little, so it looks alive; 0 holds it still.
 */
export interface P { x: number; y: number }
export interface BridgeIn {
  /** x of the chat's right edge, and the top and bottom of that edge */
  wall: number
  top: number
  bottom: number
  /** the centre of the striker and the radius of the drop around it */
  c: P
  r: number
  wobble?: number
}
export interface Bridge {
  /** the closed outline, to fill */
  fill: string
  /** the two long sides only (not along the chat's edge), to stroke */
  edges: string
  /** where the bridge leaves the chat (for a gradient) */
  from: P
  /** half the width of the neck */
  neck: number
}

const r1 = (n: number) => Math.round(n * 10) / 10
const pt = (p: P) => `${r1(p.x)} ${r1(p.y)}`
const add = (a: P, b: P, k = 1): P => ({ x: a.x + b.x * k, y: a.y + b.y * k })
const rot = (v: P, a: number): P => ({ x: v.x * Math.cos(a) - v.y * Math.sin(a), y: v.x * Math.sin(a) + v.y * Math.cos(a) })
const dot = (a: P, b: P) => a.x * b.x + a.y * b.y

/** the bridge, or null when the striker touches the chat or the edge is too short to grow from */
export function bridgeShape(i: BridgeIn): Bridge | null {
  const { wall, top, bottom, c, r } = i
  if (c.x - r <= wall + 2 || bottom - top < 80) return null
  // the foot is as high as the drop, a little more when near; it stays on the edge
  const foot = Math.min(56, Math.max(r + 6, r * 1.6))
  const y0 = Math.min(Math.max(c.y, top + foot + 6), bottom - foot - 6)
  const A: P = { x: wall, y: y0 }
  const d = Math.hypot(c.x - A.x, c.y - A.y)
  const u: P = { x: (c.x - A.x) / d, y: (c.y - A.y) / d }
  const n: P = { x: -u.y, y: u.x }
  // the neck thins with the distance: 0.6 of the radius when touching, a thread of 2.5 px far away
  const breathe = 1 + 0.08 * Math.max(-1, Math.min(1, i.wobble ?? 0))
  const neck = Math.max(2.5, r * 0.6 / (1 + d / 220)) * breathe
  const M = add(A, u, d * 0.45)
  // where the sides meet the drop: wide when near, closer together when stretched
  const spread = (38 + 34 * Math.exp(-d / 180)) * Math.PI / 180
  const back: P = { x: -u.x, y: -u.y }
  let qa = add(c, rot(back, spread), r)
  let qb = add(c, rot(back, -spread), r)
  // qPlus on the +n side (below for a striker to the right), qMinus on the other
  if (dot({ x: qa.x - c.x, y: qa.y - c.y }, n) < 0) [qa, qb] = [qb, qa]
  const qPlus = qa, qMinus = qb
  /** the tangent of the drop at q that points back toward the chat */
  const tangent = (q: P): P => {
    const v = { x: (q.x - c.x) / r, y: (q.y - c.y) / r }
    const t = { x: -v.y, y: v.x }
    return dot(t, back) >= 0 ? t : { x: -t.x, y: -t.y }
  }
  const pMinus: P = { x: wall - 2, y: y0 - foot }
  const pPlus: P = { x: wall - 2, y: y0 + foot }
  const nMinus = add(M, n, -neck), nPlus = add(M, n, neck)
  const flare = Math.min(d * 0.3, 90)
  const s = Math.min(d * 0.2, 80)
  const s2 = Math.min(d * 0.22, r * 1.4)
  const sideMinus = `C ${pt({ x: pMinus.x + flare, y: pMinus.y })} ${pt(add(nMinus, u, -s))} ${pt(nMinus)} C ${pt(add(nMinus, u, s))} ${pt(add(qMinus, tangent(qMinus), s2))} ${pt(qMinus)}`
  const sidePlus = `C ${pt(add(qPlus, tangent(qPlus), s2))} ${pt(add(nPlus, u, s))} ${pt(nPlus)} C ${pt(add(nPlus, u, -s))} ${pt({ x: pPlus.x + flare, y: pPlus.y })} ${pt(pPlus)}`
  // round the far side of the drop: the long way, clockwise on the screen
  const arc = `A ${r1(r)} ${r1(r)} 0 1 1 ${pt(qPlus)}`
  return {
    fill: `M ${pt(pMinus)} ${sideMinus} ${arc} ${sidePlus} Z`,
    edges: `M ${pt(pMinus)} ${sideMinus} M ${pt(qPlus)} ${sidePlus}`,
    from: A,
    neck,
  }
}
