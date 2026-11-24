const fs = require('fs')
const t = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const out = process.argv[3]
const [top, mid, bot] = t.paths
// each stroke is lightest at its round head, darkest at its tail (as in the drawing)
const grads = (id, light, dark) => `<linearGradient id="${id}a" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${light}"/><stop offset="1" stop-color="${dark}"/></linearGradient>`
  + `<linearGradient id="${id}b" x1="0" y1="0.3" x2="1" y2="0.7"><stop offset="0" stop-color="${light}"/><stop offset="1" stop-color="${dark}"/></linearGradient>`
  + `<linearGradient id="${id}c" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="${light}"/><stop offset="1" stop-color="${dark}"/></linearGradient>`
const mark = (id) => `<path fill="url(#${id}a)" d="${top}"/><path fill="url(#${id}b)" d="${mid}"/><path fill="url(#${id}c)" d="${bot}"/>`
const flat = (fill) => `<g fill="${fill}"><path d="${top}"/><path d="${mid}"/><path d="${bot}"/></g>`
const H = t.h.toFixed(2)
const files = {
  'pa-studio-mark.svg': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 ${H}"><defs>${grads('m', '#8E42F8', '#3A0C99')}</defs>${mark('m')}</svg>`,
  'pa-studio-mark-white.svg': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 ${H}">${flat('#FFFFFF')}</svg>`,
  'pa-studio-mark-mono.svg': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 ${H}">${flat('#5B21D6')}</svg>`,
  // the app icon: a deep violet tile, the mark in light violet, as in the picture with the rounded square
  'pa-studio-icon.svg': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6A2BEA"/><stop offset=".55" stop-color="#2E0A86"/><stop offset="1" stop-color="#16053F"/></linearGradient>${grads('i', '#A774FF', '#6526EC')}</defs><rect width="1024" height="1024" rx="228" fill="url(#bg)"/><g transform="translate(232 ${(512 - 5.6 * t.h / 2).toFixed(1)}) scale(5.6)">${mark('i')}</g></svg>`,
}
for (const [n, s] of Object.entries(files)) fs.writeFileSync(`${out}/${n}`, s)
console.log(Object.keys(files).join(' '))
