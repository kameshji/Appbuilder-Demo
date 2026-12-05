/**
 * A small design kit for the sample apps' canvas screens, in PA Studio's quiet look (docs/plan/personal-look.md):
 * a white rail and top bar, a page one step quieter, hairlines instead of shadows, indigo only for the place you are
 * and the main action, muted status chips. Every helper returns ordinary UI components of an app definition (AppDef);
 * nothing marks them as generated, the Studio edits them like any other. DEVELOPER TOOL.
 */
export const C = {
  page: '=RGBA(247, 247, 248, 1)',
  white: '=RGBA(255, 255, 255, 1)',
  line: '=RGBA(228, 228, 231, 1)',
  ink: '=RGBA(24, 24, 27, 1)',
  muted: '=RGBA(113, 113, 122, 1)',
  faint: '=RGBA(161, 161, 170, 1)',
  brand: '=RGBA(79, 70, 229, 1)',
  brandSoft: '=RGBA(238, 242, 255, 1)',
  none: '=Color.Transparent',
}
/** status chip colours: [text, ground] */
export const TONE = {
  green: ['RGBA(21, 128, 61, 1)', 'RGBA(220, 252, 231, 1)'],
  amber: ['RGBA(180, 83, 9, 1)', 'RGBA(254, 243, 199, 1)'],
  red: ['RGBA(185, 28, 28, 1)', 'RGBA(254, 226, 226, 1)'],
  blue: ['RGBA(67, 56, 202, 1)', 'RGBA(238, 242, 255, 1)'],
  grey: ['RGBA(82, 82, 91, 1)', 'RGBA(244, 244, 245, 1)'],
}
export const W = 1600
export const H = 900
export const RAIL = 232
export const TOP = 64

export const q = (s) => JSON.stringify(String(s))
let seq = 0
const id = () => `s${(++seq).toString(36)}${Math.random().toString(36).slice(2, 7)}`
const n = (v) => `=${Math.round(v)}`
export const geo = (x, y, w, h) => ({ X: n(x), Y: n(y), Width: n(w), Height: n(h) })

export const node = (name, type, props, children = []) => ({ id: id(), name, type, props, children })
export const rect = (name, x, y, w, h, p = {}) => node(name, 'Rectangle', { ...geo(x, y, w, h), Fill: C.white, Radius: '=12', BorderColor: C.line, BorderWidth: '=1', ...p })
export const label = (name, x, y, w, h, text, p = {}) => node(name, 'Label', { ...geo(x, y, w, h), Text: text, Size: '=14', Color: C.ink, ...p })
export const icon = (name, x, y, s, ic, p = {}) => node(name, 'Icon', { ...geo(x, y, s, s), Icon: `=${q(ic)}`, Color: C.muted, Size: n(s), ...p })
export const button = (name, x, y, w, h, text, onSelect, p = {}) => node(name, 'Button', { ...geo(x, y, w, h), Text: `=${q(text)}`, Style: '=ButtonStyle.Primary', Radius: '=8', OnSelect: `=${onSelect}`, ...p })

/** A status chip: a rounded label whose colours follow a Switch over the status. `cases` = [[value, tone], ...] */
export function chip(name, x, y, w, valueFx, cases, p = {}) {
  const sw = (i) => `Switch(${valueFx}, ${cases.map(([v, t]) => `${q(v)}, ${TONE[t][i]}`).join(', ')}, ${TONE.grey[i]})`
  return node(name, 'Badge', { ...geo(x, y, w, 24), Text: `=${valueFx}`, Size: '=12', TextColor: `=${sw(0)}`, Color: `=${sw(1)}`, ...p })
}

/**
 * The left rail and the top bar of one screen. `nav` = [{ screen, label, icon }]; `active` is this screen's name.
 * Each screen carries its own copy (UI component names are unique across the app, so they get the screen's prefix).
 */
export const group = (name, x, y, w, h, kids, p = {}) => node(name, 'Container', { ...geo(x, y, w, h), Fill: C.none, BorderWidth: '=0', Radius: '=0', Shadow: '=false', ...p }, kids)

export function chrome(pfx, app, nav, active, title, subtitle) {
  const rail = [
    rect(`${pfx}RailLine`, RAIL - 1, 0, 1, H, { Radius: '=0', BorderWidth: '=0', Fill: C.line }),
    rect(`${pfx}Mark`, 20, 16, 32, 32, { Fill: C.brand, BorderWidth: '=0', Radius: '=8' }),
    icon(`${pfx}MarkIcon`, 27, 23, 18, app.icon, { Color: C.white }),
    label(`${pfx}AppName`, 62, 16, RAIL - 74, 32, `=${q(app.name)}`, { Size: '=16', FontWeight: '=FontWeight.Semibold' }),
  ]
  nav.forEach((it, i) => {
    const y = 80 + i * 44
    const on = it.screen === active
    rail.push(rect(`${pfx}Nav${i}Bg`, 12, y, RAIL - 24, 38, { Fill: on ? C.brandSoft : C.none, BorderWidth: '=0', Radius: '=8' }))
    rail.push(icon(`${pfx}Nav${i}Icon`, 24, y + 10, 18, it.icon, { Color: on ? C.brand : C.muted }))
    rail.push(label(`${pfx}Nav${i}Text`, 54, y + 4, RAIL - 80, 30, `=${q(it.label)}`, { Size: '=14', Color: on ? C.brand : C.ink, FontWeight: on ? '=FontWeight.Semibold' : '=FontWeight.Normal' }))
    rail.push(button(`${pfx}Nav${i}`, 12, y, RAIL - 24, 38, '', on ? 'false' : `Navigate(${it.screen})`, { Style: '=ButtonStyle.Ghost', Fill: C.none, Tooltip: `=${q(it.label)}` }))
  })
  rail.push(label(`${pfx}Foot`, 20, H - 44, RAIL - 40, 28, `=${q(app.foot)}`, { Size: '=12', Color: C.faint }))
  const top = [
    rect(`${pfx}TopLine`, 0, TOP - 1, W - RAIL, 1, { Radius: '=0', BorderWidth: '=0', Fill: C.line }),
    label(`${pfx}Title`, 28, 10, 520, 26, `=${q(title)}`, { Size: '=20', FontWeight: '=FontWeight.Semibold' }),
    label(`${pfx}Sub`, 28, 34, 620, 22, subtitle, { Size: '=13', Color: C.muted }),
  ]
  return [group(`${pfx}Rail`, 0, 0, RAIL, H, rail, { Fill: C.white }), group(`${pfx}TopBar`, RAIL, 0, W - RAIL, TOP, top, { Fill: C.white })]
}

/** A stat card: small grey label with an icon, a large value, a muted note under it. */
export function stat(name, x, y, w, h, title, ic, valueFx, noteFx) {
  return [group(`${name}Card`, x, y, w, h, [
    icon(`${name}Icon`, 18, 18, 18, ic),
    label(`${name}Label`, 44, 14, w - 60, 24, `=${q(title)}`, { Size: '=13', Color: C.muted }),
    label(`${name}Value`, 18, 42, w - 36, 38, valueFx, { Size: '=28', FontWeight: '=FontWeight.Semibold' }),
    label(`${name}Note`, 18, h - 34, w - 36, 22, noteFx, { Size: '=12', Color: C.muted }),
  ], { Fill: C.white, BorderColor: C.line, BorderWidth: '=1', Radius: '=12' })]
}

export const money = (fx) => `"₹ " & Text(${fx}, "#,##0")`

export function screen(name, kids, p = {}) {
  return node(name, 'Screen', { Fill: C.page, ...p }, kids)
}
