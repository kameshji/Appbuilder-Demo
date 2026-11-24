#!/usr/bin/env node
/**
 * PA Studio marketing pictures: the 30 posts (Instagram and Facebook 1080x1350, Pinterest 1000x1500 for the pins) and
 * the profile and banner images for each platform, from posts.mjs and the program's real screens. Also writes
 * posts.md (the words for each platform). Renders with scripts/brand/render.mjs (local Chrome).
 *
 *   node marketing/pa-studio/build-creatives.mjs          (PUPPETEER_CORE as for the exit checks)
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { LINK, POSTS, SITE } from './posts.mjs'

const here = import.meta.dirname
const root = path.resolve(here, '..', '..')
const pages = path.join(here, '.pages')
const out = path.join(here, 'images')
fs.rmSync(pages, { recursive: true, force: true })
fs.mkdirSync(pages, { recursive: true })
const A = '../assets' // from .pages to the assets
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const CSS = `
@font-face { font-family: Inter; src: url(${A}/fonts/Inter-var.woff2) format('woff2'); font-weight: 100 900 }
@font-face { font-family: Excalifont; src: url(${A}/fonts/Excalifont.woff2) format('woff2') }
* { box-sizing: border-box; margin: 0 }
html, body { width: var(--w); height: var(--h); overflow: hidden }
body { font-family: Inter, sans-serif; color: #fff; font-size: calc(var(--u) * 30px); -webkit-font-smoothing: antialiased;
  background: radial-gradient(120% 80% at 0% 0%, #7A35F5 0%, rgba(122,53,245,0) 55%), radial-gradient(90% 70% at 100% 100%, #EF6A4B 0%, rgba(239,106,75,0) 45%), linear-gradient(150deg, #3A0FA8 0%, #1C0659 55%, #0E0330 100%) }
body.light { color: #16151C; background: radial-gradient(100% 60% at 100% 0%, #E9DDFF 0%, rgba(233,221,255,0) 60%), #F7F4FF }
.grain { position: absolute; inset: 0; opacity: .5; background-image: radial-gradient(rgba(255,255,255,.07) 1px, transparent 1px); background-size: calc(var(--u)*22px) calc(var(--u)*22px) }
.light .grain { background-image: radial-gradient(rgba(91,33,214,.08) 1px, transparent 1px) }
.frame { position: absolute; inset: calc(var(--u)*72px); display: flex; flex-direction: column }
.brand { display: flex; align-items: center; gap: calc(var(--u)*16px); font-weight: 650; font-size: calc(var(--u)*30px); letter-spacing: -.01em }
.brand img { width: calc(var(--u)*58px); height: calc(var(--u)*58px); border-radius: calc(var(--u)*14px); box-shadow: 0 calc(var(--u)*8px) calc(var(--u)*24px) rgba(0,0,0,.25) }
.brand span { opacity: .65; font-weight: 450; font-size: .8em }
.kicker { display: inline-block; align-self: flex-start; margin-top: calc(var(--u)*64px); padding: calc(var(--u)*10px) calc(var(--u)*22px); border-radius: 999px; font-size: calc(var(--u)*24px); font-weight: 600; letter-spacing: .02em; background: rgba(255,255,255,.12); border: 1px solid rgba(255,255,255,.25) }
.light .kicker { background: #fff; border-color: #E2D6FF; color: #5B21D6 }
h1 { margin-top: calc(var(--u)*30px); font-size: calc(var(--u)*86px); line-height: 1.02; letter-spacing: -.035em; font-weight: 720 }
h1 em { font-style: normal; color: #FFB4A2 }
.light h1 em { color: #E4572E }
.accent { display: block; font-family: Excalifont, cursive; font-weight: 400; letter-spacing: 0; color: #FFB4A2; font-size: .92em; margin-top: calc(var(--u)*10px) }
.light .accent { color: #E4572E }
.sub { margin-top: calc(var(--u)*26px); font-size: calc(var(--u)*33px); line-height: 1.4; opacity: .82; max-width: 92% }
.foot { margin-top: auto; display: flex; justify-content: space-between; align-items: center; font-size: calc(var(--u)*26px); opacity: .9 }
.foot b { font-weight: 650 }
.cta { padding: calc(var(--u)*16px) calc(var(--u)*30px); border-radius: 999px; background: #fff; color: #2A0B7A; font-weight: 700 }
.light .cta { background: #5B21D6; color: #fff }
/* a window around a real screen: larger than the frame, running off the right edge */
.win.big { width: 118%; margin-top: calc(var(--u)*56px) }
.note { margin-top: calc(var(--u)*36px); display: flex; align-items: center; gap: calc(var(--u)*14px); font-family: Excalifont, cursive; font-size: calc(var(--u)*44px); color: #FFB4A2; transform: rotate(-2deg) }
.note svg { width: calc(var(--u)*90px); height: calc(var(--u)*60px); flex: none }
.win { margin-top: calc(var(--u)*46px); border-radius: calc(var(--u)*22px); overflow: hidden; background: #fff; box-shadow: 0 calc(var(--u)*40px) calc(var(--u)*90px) rgba(10,0,40,.55); border: 1px solid rgba(255,255,255,.35); transform: rotate(-1.2deg) }
.win .bar { height: calc(var(--u)*44px); background: #EFEDF6; display: flex; align-items: center; gap: calc(var(--u)*10px); padding: 0 calc(var(--u)*18px) }
.win .bar i { width: calc(var(--u)*14px); height: calc(var(--u)*14px); border-radius: 50%; background: #D9D5E6 }
.win .bar i:first-child { background: #FF8A70 }
.win img { display: block; width: 100%; height: auto }
.phone { position: absolute; right: calc(var(--u)*70px); bottom: calc(var(--u)*150px); width: calc(var(--u)*400px); padding: calc(var(--u)*14px); border-radius: calc(var(--u)*56px); background: #0B0A12; box-shadow: 0 calc(var(--u)*40px) calc(var(--u)*90px) rgba(10,0,40,.6); transform: rotate(4deg) }
.phone img { display: block; width: 100%; border-radius: calc(var(--u)*44px) }
.phone-text { max-width: 54% }
/* list */
ol { list-style: none; padding: 0; margin-top: calc(var(--u)*50px); display: grid; gap: calc(var(--u)*22px); counter-reset: n }
ol li { counter-increment: n; display: flex; align-items: center; gap: calc(var(--u)*26px); padding: calc(var(--u)*26px) calc(var(--u)*30px); border-radius: calc(var(--u)*26px); background: rgba(255,255,255,.1); border: 1px solid rgba(255,255,255,.18); font-size: calc(var(--u)*36px); font-weight: 550; line-height: 1.25 }
ol li::before { content: counter(n); flex: none; display: grid; place-items: center; width: calc(var(--u)*64px); height: calc(var(--u)*64px); border-radius: 50%; background: #fff; color: #3A0FA8; font-weight: 750 }
.light ol li { background: #fff; border-color: #E6DDFB; box-shadow: 0 calc(var(--u)*10px) calc(var(--u)*30px) rgba(60,20,160,.08) }
.light ol li::before { background: #5B21D6; color: #fff }
/* comparison */
.rows { margin-top: calc(var(--u)*54px); display: grid; gap: calc(var(--u)*18px) }
.row { display: flex; justify-content: space-between; align-items: center; padding: calc(var(--u)*30px) calc(var(--u)*34px); border-radius: calc(var(--u)*24px); background: rgba(255,255,255,.08); border: 1px solid rgba(255,255,255,.16); font-size: calc(var(--u)*34px) }
.row b { font-weight: 720 }
.row:first-child { opacity: .62; text-decoration: line-through; text-decoration-color: rgba(255,180,162,.8) }
.row:not(:first-child) { background: rgba(255,255,255,.14); border-color: rgba(255,180,162,.55) }
/* ticket */
.ticket { margin-top: calc(var(--u)*56px); display: grid; grid-template-columns: repeat(3, 1fr); border-radius: calc(var(--u)*30px); background: #fff; color: #1C0659; overflow: hidden; box-shadow: 0 calc(var(--u)*40px) calc(var(--u)*90px) rgba(10,0,40,.5); position: relative }
.ticket div { padding: calc(var(--u)*44px) calc(var(--u)*20px); text-align: center; border-left: calc(var(--u)*4px) dashed #E2D6FF }
.ticket div:first-child { border-left: 0 }
.ticket b { display: block; font-size: calc(var(--u)*84px); letter-spacing: -.04em; font-weight: 760; color: #5B21D6 }
.ticket span { font-size: calc(var(--u)*28px); font-weight: 600; opacity: .7 }
/* statement: the mark behind */
.bigmark { position: absolute; right: calc(var(--u)*-160px); bottom: calc(var(--u)*-120px); width: calc(var(--u)*760px); opacity: .14 }
.statement h1 { font-size: calc(var(--u)*104px); margin-top: calc(var(--u)*90px) }
.scribble { position: absolute; left: calc(var(--u)*72px); width: calc(var(--u)*300px); height: calc(var(--u)*40px) }
/* banners: wide formats */
.banner .frame { flex-direction: row; align-items: center; gap: calc(var(--u)*60px) }
.banner h1 { margin: 0; font-size: calc(var(--u)*70px) }
.banner .sub { font-size: calc(var(--u)*28px) }
`
const shell = (w, h, body, cls = '') => `<!DOCTYPE html><html><head><meta charset="utf-8"><style>:root{--w:${w}px;--h:${h}px;--u:${(w / 1080).toFixed(4)}}${CSS}</style></head><body class="${cls}"><div class="grain"></div>${body}</body></html>`
const brand = (light) => `<div class="brand"><img src="${A}/pa-studio-icon.svg" alt="">PA Studio <span>by Pothipath</span></div>`
const foot = (cta = 'Start free') => `<div class="foot"><b>${SITE}</b><span class="cta">${cta} →</span></div>`
const head = (p) => `<h1>${esc(p.headline)}${p.accent ? `<span class="accent">${esc(p.accent)}</span>` : ''}</h1>`

const LAYOUTS = {
  shot: (p) => `<div class="frame">${brand()}<span class="kicker">${esc(p.kicker)}</span>${head(p)}<p class="sub">${esc(p.sub)}</p><div class="win big"><div class="bar"><i></i><i></i><i></i></div><img src="${A}/shots/${p.shot}"></div><div class="note"><svg viewBox="0 0 90 60" fill="none" stroke="#FFB4A2" stroke-width="3" stroke-linecap="round"><path d="M8 52 C 20 30, 40 18, 70 12"/><path d="M58 6 L 71 12 L 60 22"/></svg>${esc(p.note ?? 'made in PA Studio, no code')}</div>${foot()}</div>`,
  phone: (p) => `<div class="frame">${brand()}<span class="kicker">${esc(p.kicker)}</span><div class="phone-text">${head(p)}<p class="sub">${esc(p.sub)}</p></div>${foot('Get the app')}</div><div class="phone"><img src="${A}/shots/${p.shot}"></div>`,
  statement: (p) => `<img class="bigmark" src="${A}/pa-studio-mark-white.svg"><div class="frame statement">${brand()}<span class="kicker">${esc(p.kicker)}</span>${head(p)}<p class="sub">${esc(p.sub)}</p>${foot()}</div>`,
  list: (p) => `<div class="frame">${brand(true)}<span class="kicker">${esc(p.kicker)}</span>${head(p)}<ol>${p.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ol>${foot()}</div>`,
  compare: (p) => `<div class="frame">${brand()}<span class="kicker">${esc(p.kicker)}</span>${head(p)}<p class="sub">${esc(p.sub)}</p><div class="rows">${p.rows.map(([a, b]) => `<div class="row"><span>${esc(a)}</span><b>${esc(b)}</b></div>`).join('')}</div>${foot('Reserve a place')}</div>`,
  ticket: (p) => `<img class="bigmark" src="${A}/pa-studio-mark-white.svg"><div class="frame">${brand()}<span class="kicker">${esc(p.kicker)}</span>${head(p)}<p class="sub">${esc(p.sub)}</p><div class="ticket">${p.counts.map(([a, b]) => `<div><b>${esc(b)}</b><span>${esc(a)}</span></div>`).join('')}</div>${foot('Reserve a place')}</div>`,
}
// lists alternate between the light and the dark look, so a grid of posts does not look all the same
const lightFor = (p) => p.layout === 'list' && p.id % 2 === 1

const jobs = []
const page = (name, w, h, body, cls) => {
  const file = path.join(pages, `${name}.html`)
  fs.writeFileSync(file, shell(w, h, body, cls))
  jobs.push({ in: file, out: path.join(out, `${name}.${name.startsWith('profile') ? 'png' : 'jpg'}`), width: w, height: h })
}
for (const p of POSTS) {
  const n = String(p.id).padStart(2, '0')
  page(`post-${n}`, 1080, 1350, LAYOUTS[p.layout](p), lightFor(p) ? 'light' : '')
  if (p.pin) page(`pin-${n}`, 1000, 1500, LAYOUTS[p.layout](p), lightFor(p) ? 'light' : '')
}

// profile pictures, banners and the link card
const wide = (title, sub, cta = 'Start free') => `<img class="bigmark" src="${A}/pa-studio-mark-white.svg"><div class="frame"><div style="display:flex;flex-direction:column;justify-content:center;height:100%;max-width:62%">${brand()}<h1 style="margin-top:calc(var(--u)*28px);font-size:calc(var(--u)*58px)">${title}</h1><p class="sub" style="font-size:calc(var(--u)*25px);margin-top:calc(var(--u)*16px)">${sub}</p><div style="margin-top:calc(var(--u)*28px);font-size:calc(var(--u)*24px)"><span class="cta">${cta} → ${SITE}</span></div></div></div>`
page('profile-1080', 1080, 1080, `<div style="position:absolute;inset:0;display:grid;place-items:center"><img src="${A}/pa-studio-mark-white.svg" style="width:62%"></div>`)
page('link-card-1200x630', 1200, 630, wide('Build the software your work needs.', 'Apps, tables and automations on your own computer. Pay once.'))
page('facebook-cover-1640x624', 1640, 624, wide('Build the software <em>your work needs.</em>', 'On your own computer, with your phone along. 600 founding places.'))
page('x-header-1500x500', 1500, 500, wide('Build the software <em>your work needs.</em>', 'Local-first app builder. Pay once.'))
page('linkedin-banner-1584x396', 1584, 396, `<img class="bigmark" src="${A}/pa-studio-mark-white.svg"><div class="frame" style="justify-content:center"><h1 style="margin:0;font-size:calc(var(--u)*64px)">Build the software <em>your work needs.</em></h1><p class="sub" style="margin-top:calc(var(--u)*16px)">PA Studio · local-first app builder · ${SITE}</p></div>`)
page('youtube-banner-2560x1440', 2560, 1440, `<img class="bigmark" src="${A}/pa-studio-mark-white.svg" style="right:20%;bottom:10%;width:calc(var(--u)*700px)"><div style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:1546px;height:423px;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center">${brand()}<h1 style="margin-top:28px;font-size:84px">Build the software <em>your work needs.</em></h1></div>`)
const story = (n, kicker, title, accent, sub, cta) => page(`story-${n}`, 1080, 1920, `<img class="bigmark" src="${A}/pa-studio-mark-white.svg"><div class="frame" style="inset:calc(var(--u)*120px) calc(var(--u)*72px)">${brand()}<span class="kicker">${kicker}</span><h1 class="statement" style="font-size:calc(var(--u)*112px);margin-top:calc(var(--u)*120px)">${title}<span class="accent">${accent}</span></h1><p class="sub">${sub}</p><div class="win" style="margin-top:calc(var(--u)*70px)"><div class="bar"><i></i><i></i><i></i></div><img src="${A}/shots/shot-home.jpg"></div><div class="foot" style="margin-top:auto"><b>${SITE}</b><span class="cta">${cta} →</span></div></div>`)
story('1-launch', 'Now open', 'Build the software', 'your work needs.', 'Apps, tables and automations on your own computer.', 'Start free')
story('2-founding', 'Founding places', '600 places.', 'Then monthly.', '300 Free, 200 Hero, 100 Super Hero. Pay once, keep it.', 'Reserve')
story('3-local', 'Local first', 'Your data stays', 'on your computer.', 'Works offline. Your AI, your key. We never see your work.', 'Learn more')

fs.writeFileSync(path.join(pages, 'jobs.json'), JSON.stringify(jobs))
const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'brand', 'render.mjs'), path.join(pages, 'jobs.json')], { stdio: 'inherit', env: process.env })
if (r.status !== 0) process.exit(r.status ?? 1)

// the words: one section per post, the caption for each platform
const md = [`# PA Studio: 30 posts for Instagram, Facebook and Pinterest`, '',
  `Pictures: \`images/post-NN.png\` (1080x1350, Instagram and Facebook) and \`images/pin-NN.png\` (1000x1500, Pinterest) for the posts marked as pins. Link: ${LINK}`, '',
  'Suggested rhythm: one post a day, in this order. Pinterest: the pins, two a week, each to the board that fits (Small business tools, No-code, Productivity).', '']
for (const p of POSTS) {
  const n = String(p.id).padStart(2, '0')
  md.push(`## ${n}. ${p.headline}${p.accent ? ' ' + p.accent : ''}`, '',
    `Picture: \`images/post-${n}.jpg\`${p.pin ? `, pin: \`images/pin-${n}.jpg\`` : ''}  `, `Alt text: ${p.alt}`, '',
    '**Instagram**', '', `${p.caption}`, '', `Free and founding places: link in bio.`, '', p.tags.join(' '), '',
    '**Facebook**', '', `${p.caption}`, '', `${LINK}`, '')
  if (p.pin) md.push('**Pinterest**', '', `Title: ${p.headline}${p.accent ? ' ' + p.accent : ''} | PA Studio`, '', `Description: ${p.caption.split('. ').slice(0, 2).join('. ').replace(/\.?$/, '.')} Build your own apps without code at ${SITE}.`, '', `Link: ${LINK}`, '')
}
fs.writeFileSync(path.join(here, 'posts.md'), md.join('\n'))
console.log(`posts.md: ${POSTS.length} posts`)
