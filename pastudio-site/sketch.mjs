/**
 * The hero's whiteboard pieces: UI components of the app maker drawn the way Excalidraw draws (rough.js, the library
 * Excalidraw itself uses, MIT; Excalifont for the hand lettering). Drawn once at build time into plain SVG, so the page
 * carries no drawing code. Fixed seeds: every build draws the same strokes.
 */
import rough from 'roughjs'

const g = rough.generator()
const INK = '#1e1e1e'
// Excalidraw's own light fills
const VIOLET = '#d0bfff', BLUE = '#a5d8ff', GREEN = '#b2f2bb', YELLOW = '#ffec99', RED = '#ffc9c9', CORAL = '#ff8787', ACCENT = '#6965db'
let seed = 7
const o = (more = {}) => ({ seed: seed++, roughness: 1.1, stroke: INK, strokeWidth: 1.4, bowing: 1, ...more })
const paths = (d) => g.toPaths(d).map((p) => `<path d="${p.d}" stroke="${p.stroke}" stroke-width="${p.strokeWidth}" fill="${p.fill ?? 'none'}" stroke-linecap="round" stroke-linejoin="round"/>`).join('')
const rect = (x, y, w, h, m) => paths(g.rectangle(x, y, w, h, o(m)))
const line = (x1, y1, x2, y2, m) => paths(g.line(x1, y1, x2, y2, o(m)))
const ellipse = (x, y, w, h, m) => paths(g.ellipse(x, y, w, h, o(m)))
const lin = (pts, m) => paths(g.linearPath(pts, o(m)))
const curve = (pts, m) => paths(g.curve(pts, o(m)))
const text = (x, y, s, size = 18, fill = INK, anchor = 'start') => `<text x="${x}" y="${y}" font-family="Excalifont, 'Comic Sans MS', cursive" font-size="${size}" fill="${fill}" text-anchor="${anchor}">${s}</text>`
const hach = (fill, gap = 6) => ({ fill, fillStyle: 'hachure', hachureGap: gap, fillWeight: 1.2 })
const svg = (w, h, body, label) => `<svg viewBox="-4 -4 ${w + 8} ${h + 8}" width="${w + 8}" height="${h + 8}" role="img" aria-label="${label}">${body}</svg>`

const PIECES = [
  { name: 'A button', x: 7, y: 10, r: -6, w: 118, h: 46, body: () => rect(2, 2, 114, 42, hach(VIOLET)) + text(59, 30, 'Save', 20, INK, 'middle') },
  { name: 'A text box with a label', x: 2, y: 40, r: 3, w: 220, h: 74, body: () => text(4, 16, 'Customer', 16, '#5c5c66') + rect(2, 26, 216, 44) + text(12, 55, 'Kapoor Residence', 17) + line(198, 36, 198, 60, { stroke: ACCENT, strokeWidth: 1.6, roughness: 0.6 }) },
  { name: 'A toggle', x: 17, y: 80, r: -3, w: 118, h: 44, body: () => rect(2, 8, 64, 30, { fill: GREEN, fillStyle: 'solid' }) + ellipse(50, 23, 24, 24, { fill: '#ffffff', fillStyle: 'solid' }) + text(78, 30, 'Paid', 18) },
  { name: 'A drop-down', x: 79, y: 9, r: 5, w: 176, h: 46, body: () => rect(2, 2, 172, 42) + text(14, 30, 'Status: Active', 18) + lin([[146, 18], [154, 27], [162, 18]]) },
  { name: 'A small table', x: 84, y: 49, r: -4, w: 200, h: 112, body: () => rect(2, 2, 196, 108) + rect(2, 2, 196, 30, hach(BLUE, 7)) + line(2, 32, 198, 32) + line(2, 70, 198, 70) + line(92, 2, 92, 110) + text(12, 24, 'Item', 16) + text(102, 24, 'On hand', 16) + text(12, 58, 'Buttons', 16) + text(102, 58, '35', 16, '#c2492c') + text(12, 96, 'Zips', 16) + text(102, 96, '260', 16) },
  { name: 'A bar chart', x: 88, y: 76, r: 6, w: 150, h: 112, body: () => line(10, 4, 10, 104) + line(10, 104, 146, 104) + rect(24, 54, 26, 50, hach(YELLOW, 5)) + rect(62, 30, 26, 74, hach(BLUE, 5)) + rect(100, 12, 26, 92, hach(GREEN, 5)) },
  { name: 'A date picker', x: 6, y: 60, r: 7, w: 136, h: 118, body: () => rect(2, 2, 132, 114) + text(68, 24, 'November', 16, INK, 'middle') + line(2, 34, 134, 34) + [0, 1, 2].map((r) => [0, 1, 2, 3].map((c) => text(22 + c * 30, 58 + r * 24, String(16 + r * 4 + c), 14, '#5c5c66', 'middle')).join('')).join('') + ellipse(82, 77, 30, 24, { stroke: CORAL, strokeWidth: 1.8 }) },
  { name: 'A check box', x: 68, y: 86, r: -5, w: 116, h: 40, body: () => rect(2, 7, 26, 26) + lin([[7, 20], [13, 28], [26, 10]], { stroke: ACCENT, strokeWidth: 2.2 }) + text(38, 28, 'Done', 18) },
  { name: 'A new-record button', x: 64, y: 3, r: -2, w: 96, h: 40, body: () => rect(2, 2, 92, 36, hach(RED, 6)) + text(48, 27, '+ New', 18, INK, 'middle') },
  { name: 'A slider', x: 3, y: 91, r: 2, w: 150, h: 34, body: () => line(4, 17, 146, 17, { strokeWidth: 2 }) + line(4, 17, 96, 17, { stroke: ACCENT, strokeWidth: 3 }) + ellipse(96, 17, 22, 22, { fill: '#ffffff', fillStyle: 'solid', stroke: ACCENT }) },
  { name: 'A hand-written note', x: 72, y: 65, r: -8, w: 126, h: 54, body: () => text(4, 22, 'my stock app', 20, '#c2492c') + curve([[8, 34], [40, 46], [86, 40], [118, 30]], { stroke: '#c2492c', strokeWidth: 1.6, roughness: 0.9 }) + lin([[108, 26], [118, 30], [110, 39]], { stroke: '#c2492c', strokeWidth: 1.6, roughness: 0.6 }) },
]

/** the pieces as HTML: each is placed in percent of the hero, rotated, and knows where the blast starts (the centre) */
export function sketches() {
  return PIECES.map((p, i) => {
    const dx = (50 - p.x) * 6, dy = (45 - p.y) * 4 // the piece flies out from the centre to its place
    return `<div class="wb-piece" style="--x:${p.x}%;--y:${p.y}%;--r:${p.r}deg;--dx:${dx}%;--dy:${dy}%;--d:${(i * 0.07).toFixed(2)}s;--f:${(5 + (i % 4)).toFixed(1)}s">${svg(p.w, p.h, p.body(), p.name)}</div>`
  }).join('\n      ')
}
