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

/**
 * "Where your data goes", for the dark band: the same hand drawing in light ink, each box with a small icon that
 * moves, the links drawn as marker arrows with dots running along them (SMIL, so no script). The strokes carry
 * pathLength="1" so the stylesheet can draw them in when the card comes into view.
 */
export function flowSketch() {
  const LIGHT = '#ECEBF5', MUTED = '#9A99AA', VIO = '#A8A2FF', CO = '#FF8A70', SUN = '#FFD43B', GRN = '#8CE99A', BG = '#1C1B2B'
  const ink = (d) => g.toPaths(d).map((p) => `<path class="ink" pathLength="1" d="${p.d}" stroke="${p.stroke}" stroke-width="${p.strokeWidth}" fill="${p.fill ?? 'none'}" stroke-linecap="round" stroke-linejoin="round"/>`).join('')
  const L = (m = {}) => o({ stroke: LIGHT, strokeWidth: 1.5, ...m })
  const box = (x, y, w, h, m) => ink(g.rectangle(x, y, w, h, L(m)))
  const t = (x, y, s, size, fill, anchor = 'middle', more = '') => `<text x="${x}" y="${y}" font-family="Excalifont, 'Comic Sans MS', cursive" font-size="${size}" fill="${fill}" text-anchor="${anchor}"${more}>${s}</text>`
  const badge = (cx, cy, inner) => ink(g.ellipse(cx, cy, 40, 40, L({ fill: BG, fillStyle: 'solid', stroke: VIO }))) + `<g transform="translate(${cx} ${cy})">${inner}</g>`
  const node = (k, body) => `<g class="fs-node" style="--k:${k}s">${body}</g>`
  const arrow = (pts, m) => ink(g.curve(pts, L({ stroke: VIO, strokeWidth: 1.6, roughness: 0.8, ...m })))
  const head = (pts) => ink(g.linearPath(pts, L({ stroke: VIO, strokeWidth: 1.6, roughness: 0.4 })))
  const dot = (d, color, dur, begin, back = false) => `<circle class="dot" r="3.2" fill="${color}"><animateMotion dur="${dur}s" begin="${begin}s" repeatCount="indefinite" path="${d}"${back ? ' keyPoints="1;0" keyTimes="0;1" calcMode="linear"' : ''}/></circle>`

  // icons, drawn around (0, 0)
  const spark = `<g class="fs-twinkle">${ink(g.path('M0 -12 Q2 -2 12 0 Q2 2 0 12 Q-2 2 -12 0 Q-2 -2 0 -12Z', L({ stroke: SUN, fill: SUN, fillStyle: 'solid', roughness: 0.6 })))}</g>`
    + `<g class="fs-twinkle late">${ink(g.path('M9 -13 Q10 -10 13 -9 Q10 -8 9 -5 Q8 -8 5 -9 Q8 -10 9 -13Z', L({ stroke: SUN, fill: SUN, fillStyle: 'solid', roughness: 0.4 })))}</g>`
  const shield = ink(g.path('M0 -12 L10 -8 L10 0 Q10 8 0 13 Q-10 8 -10 0 L-10 -8 Z', L({ stroke: LIGHT, roughness: 0.6 })))
    + `<g class="fs-check">${ink(g.linearPath([[-5, 0], [-1, 5], [6, -5]], L({ stroke: GRN, strokeWidth: 2.2, roughness: 0.3 })))}</g>`
  const laptop = ink(g.rectangle(-17, -14, 34, 22, L({ roughness: 0.7 }))) + ink(g.linearPath([[-23, 10], [23, 10]], L({ strokeWidth: 2, roughness: 0.5 })))
    + `<g class="fs-type">${[[-12, -9, 18, VIO], [-12, -4, 24, CO], [-12, 1, 14, GRN]].map(([x, y, w, c], i) => `<rect x="${x}" y="${y}" width="${w}" height="2.4" rx="1.2" fill="${c}" style="animation-delay:${i * 0.5}s"/>`).join('')}</g>`
  const phone = `<g class="fs-buzz">${ink(g.rectangle(-8, -13, 16, 26, L({ roughness: 0.6 })))}${ink(g.linearPath([[-3, 9], [3, 9]], L({ roughness: 0.3 })))}</g><circle class="fs-ping" cx="8" cy="-12" r="4" fill="${CO}"/>`
  const lock = `<g class="fs-lock">${ink(g.rectangle(-6, -2, 12, 9, L({ stroke: CO, fill: BG, fillStyle: 'solid', roughness: 0.5 })))}${ink(g.arc(0, -2, 8, 10, Math.PI, Math.PI * 2, false, L({ stroke: CO, roughness: 0.4 })))}</g>`

  const AI = 'M178 116 Q148 100 112 84', LIC = 'M342 116 Q372 100 408 84', PH = 'M260 224 L260 262'
  const body = [
    node(0, box(140, 114, 240, 110, { stroke: VIO, strokeWidth: 2, fill: 'rgba(124,116,255,.16)', fillStyle: 'hachure', hachureGap: 7, fillWeight: 0.8 })
      + `<g transform="translate(260 140)">${laptop}</g>` + t(260, 178, 'Your computer', 22, LIGHT)
      + t(260, 198, 'tables, apps, files, automations', 13.5, MUTED) + t(260, 214, 'and the work they do', 13.5, MUTED)),
    node(0.35, box(10, 16, 186, 64) + t(103, 46, 'Your AI provider', 18, LIGHT) + t(103, 66, 'or Ollama on your computer', 13, MUTED) + badge(18, 20, spark)),
    node(0.55, box(324, 16, 186, 64) + t(417, 46, 'Pothipath', 18, LIGHT) + t(417, 66, 'licence and updates', 13, MUTED) + badge(502, 20, shield)),
    node(0.75, box(186, 262, 148, 52) + t(280, 294, 'Your phone', 18, LIGHT) + `<g transform="translate(208 288)">${phone}</g>`),
    node(0.9, arrow([[178, 116], [148, 100], [112, 84]]) + head([[122, 80], [112, 84], [118, 93]])
      + t(10, 146, 'only what you ask,', 14, CO, 'start', ' transform="rotate(-4 10 146)"') + t(12, 163, 'with your key', 14, CO, 'start', ' transform="rotate(-4 12 163)"')),
    node(1.05, arrow([[342, 116], [372, 100], [408, 84]]) + head([[398, 80], [408, 84], [402, 93]])
      + t(392, 146, 'once a week:', 14, CO, 'start', ' transform="rotate(4 392 146)"') + t(394, 163, 'licence check', 14, CO, 'start', ' transform="rotate(4 394 163)"')),
    node(1.2, arrow([[260, 224], [262, 243], [260, 262]], { strokeDasharray: undefined }) + `<g transform="translate(260 243)">${lock}</g>`
      + t(276, 248, 'your Wi-Fi, or sealed via our cloud', 14, CO, 'start')),
    dot(AI, CO, 2.6, 0) + dot(AI, VIO, 2.6, 1.3, true) + dot(LIC, GRN, 5, 0.6) + dot(PH, CO, 2.2, 0) + dot(PH, VIO, 2.2, 1.1, true),
  ].join('')
  return `<svg class="flow flow-sk" viewBox="0 0 520 324" role="img" aria-label="Your data stays on your computer. Only your questions go to the AI provider you chose, with your key. Pothipath receives a weekly licence check. Your phone reaches the computer over your Wi-Fi, or sealed through our cloud.">${body}</svg>`
}
