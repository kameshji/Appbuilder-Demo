#!/usr/bin/env node
/**
 * The Pothipath PA Studio site: the templates + site.config.json -> pastudio-site/dist.
 *   index.template.html -> dist/index.html        docs.template.html -> dist/docs/index.html
 * Every page gets the same head, header and footer from here. No dependencies. `node pastudio-site/build.mjs`; it
 * lists every value that is still a placeholder.
 */
import { createHash } from 'node:crypto'
import { flowSketch, sketches } from './sketch.mjs'
import { readArticles, writeArticles } from './articles.mjs'
import fs from 'node:fs'
import path from 'node:path'

const here = import.meta.dirname
const cfg = JSON.parse(fs.readFileSync(path.join(here, 'site.config.json'), 'utf8'))
const dist = path.join(here, 'dist')
const unset = (v) => !v || /_TO_BE_SET$/.test(String(v))
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const warnings = new Set()
const money = (n) => `${cfg.currency ?? ''}${Number(n).toLocaleString('en-US', { minimumFractionDigits: String(n).includes('.') ? 2 : 0, maximumFractionDigits: 2 })}`

const price = (key, label) => {
  if (unset(cfg.prices?.[key])) { warnings.add(`prices.${key}: the ${label} price`); return 'Soon' }
  return esc(money(cfg.prices[key]))
}
/** a paid card's button: Kelviq's checkout when its link is set, else the founding reservation (the overlay) */
const editionButton = (key, label, primary) => {
  const url = cfg.checkout?.[key]
  const cls = primary ? 'btn btn-primary' : 'btn btn-outline'
  if (typeof url === 'string' && url.startsWith('https://')) return `<a class="${cls}" href="${esc(url)}" data-edition="${key}">Buy ${label} · ${esc(money(cfg.prices[key]))}</a>`
  return `<a class="${cls} reserve-open" href="${esc(new URL(cfg.signupUrl).origin)}/reserve?edition=${key}" data-edition="${key}">Reserve a founding place</a>`
}
const buy = (label) => {
  if (unset(cfg.salesEmail)) { warnings.add('salesEmail: where "Buy" goes'); return { href: '#pricing', label: `${label}: soon` } }
  const subject = encodeURIComponent(`${cfg.name}: buying ${label}`)
  const body = encodeURIComponent(`Hello,\n\nI would like to buy ${cfg.name} ${label}.\n\nName:\nE-mail address I signed up with:\n`)
  return { href: `mailto:${cfg.salesEmail}?subject=${subject}&body=${body}`, label: `Buy ${label}` }
}

// the stylesheet's name carries a hash of its contents: the host's cache keeps files for a day, and a changed
// stylesheet under the old name was served stale (seen on 22 Nov 2026)
// the icons too: a new logo under the old file name stayed in browsers for a day (24 Nov 2026)
const hashed = (file) => { const dot = file.lastIndexOf("."), base = file.slice(0, dot), ext = file.slice(dot + 1); return `${base}.${createHash('sha256').update(fs.readFileSync(path.join(here, 'assets', file))).digest('hex').slice(0, 10)}.${ext}` }
const ICONS = { 'icon.svg': hashed('icon.svg'), 'favicon-32.png': hashed('favicon-32.png'), 'apple-touch-icon.png': hashed('apple-touch-icon.png') }
const cssText = fs.readFileSync(path.join(here, 'assets', 'site.css'), 'utf8').replace('url(icon.svg)', `url(${ICONS['icon.svg']})`)
const cssName = `site.${createHash('sha256').update(cssText).digest('hex').slice(0, 10)}.css`
// the one script (scroll reveals, tabs that move on by themselves); the page works without it
const jsName = `site.${createHash('sha256').update(fs.readFileSync(path.join(here, 'assets', 'site.js'))).digest('hex').slice(0, 10)}.js`
// the home page has its own look (the carrom board and the pinball story, 15 Dec 2026): its own stylesheet and script,
// after GSAP, ScrollTrigger and anime.js, kept here under their version numbers (the CSP allows only our own scripts)
const homeCssName = `home.${createHash('sha256').update(fs.readFileSync(path.join(here, 'assets', 'home.css'))).digest('hex').slice(0, 10)}.css`
const homeJsName = `home.${createHash('sha256').update(fs.readFileSync(path.join(here, 'assets', 'home.js'))).digest('hex').slice(0, 10)}.js`
const VENDOR = ['vendor/gsap-3.15.1.min.js', 'vendor/ScrollTrigger-3.15.1.min.js', 'vendor/anime-5.0.1.umd.min.js']

/** the parts every page shares; `base` is the way back to the site's top from the page ("" or "../") */
function shared(base, current) {
  const link = (href, text, key) => `<a href="${base}${href}"${current === key ? ' aria-current="page"' : ''}>${text}</a>`
  const footerLinks = [
    link('docs/', 'Docs', 'docs'),
    link('articles/', 'Articles', 'articles'),
    link('support/', 'Help and feedback', 'support'),
    cfg.privacyUrl ? `<a href="${esc(cfg.privacyUrl)}">Privacy notice</a>` : (warnings.add('privacyUrl: the privacy notice (a lawyer writes it)'), ''),
    cfg.termsUrl ? `<a href="${esc(cfg.termsUrl)}">Terms</a>` : (warnings.add('termsUrl: the terms (a lawyer writes them)'), ''),
    link('refunds/', 'Refunds', 'refunds'),
    unset(cfg.salesEmail) ? '' : `<a href="mailto:${esc(cfg.salesEmail)}">${esc(cfg.salesEmail)}</a>`,
    '<a href="https://pothipath.com/">pothipath.com</a>',
  ].filter(Boolean).join('')
  return {
    head: [
      '<meta charset="utf-8">', '<meta name="viewport" content="width=device-width, initial-scale=1">',
      `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; img-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; frame-src https://www.youtube-nocookie.com; connect-src ${new URL(cfg.signupUrl).origin}; base-uri 'none'; form-action ${new URL(cfg.signupUrl).origin}">`,
      '<meta name="referrer" content="no-referrer">', '<meta name="theme-color" content="#F7F6F2">',
      `<link rel="preload" href="${base}assets/fonts/Inter-var.woff2" as="font" type="font/woff2" crossorigin>`,
      `<link rel="stylesheet" href="${base}assets/${cssName}">`, `<script src="${base}assets/${jsName}" defer></script>`, `<link rel="icon" href="${base}assets/${ICONS['icon.svg']}" type="image/svg+xml">`, `<link rel="icon" href="${base}assets/${ICONS['favicon-32.png']}" sizes="32x32" type="image/png">`, `<link rel="apple-touch-icon" href="${base}assets/${ICONS['apple-touch-icon.png']}">`,
      `<meta property="og:title" content="${esc(cfg.name)}">`, `<meta property="og:description" content="${esc(cfg.tagline)}">`, `<meta property="og:image" content="${esc(cfg.url)}/assets/og.jpg">`, '<meta name="twitter:card" content="summary_large_image">',
    ].join('\n'),
    header: `<header class="top"><div class="shell">
  <a class="brand" href="${base || './'}"><b>PA Studio</b><span>by Pothipath</span></a>
  <nav aria-label="Site">${link('#gallery', 'The product')}${link('#editions', 'Editions')}${link('security/', 'Security', 'security')}${link('docs/', 'Docs', 'docs')}${link('articles/', 'Articles', 'articles')}${link('support/', 'Support', 'support')}</nav>
  <a class="btn btn-primary" href="${esc(cfg.signupUrl)}">Get it free</a>
</div></header>`,
    footer: `<footer><div class="shell"><div>&copy; ${new Date().getFullYear()} Pothipath Studio &middot; ${esc(cfg.name)} ${esc(cfg.version)}</div><div>${footerLinks}</div></div></footer>`,
  }
}

const hero = buy('Hero')
const superhero = buy('Super Hero')
const values = {
  name: esc(cfg.name), short: esc(cfg.short), tagline: esc(cfg.tagline), url: esc(cfg.url.replace(/\/+$/, '')), signupUrl: esc(cfg.signupUrl),
  version: esc(cfg.version), currency: esc(cfg.currency ?? ''),
  heroButton: editionButton('hero', 'Hero', true), superheroButton: editionButton('superhero', 'Super Hero', false),
  // upsell arithmetic, from the prices: Hero spread over its two years of updates, and what Super Hero costs on top
  heroMonthly: unset(cfg.prices?.hero) ? '' : esc(money((Number(cfg.prices.hero) / 24).toFixed(2))),
  superheroExtra: unset(cfg.prices?.hero) || unset(cfg.prices?.superhero) ? '' : esc(money(Math.round(Number(cfg.prices.superhero) - Number(cfg.prices.hero)))),
  heroCheckout: typeof cfg.checkout?.hero === 'string' && cfg.checkout.hero.startsWith('https://') ? esc(cfg.checkout.hero) : '#editions',
  superheroCheckout: typeof cfg.checkout?.superhero === 'string' && cfg.checkout.superhero.startsWith('https://') ? esc(cfg.checkout.superhero) : '#editions',
  heroPrice: price('hero', 'Hero'), superheroPrice: price('superhero', 'Super Hero'), priceNote: 'One-time price, no subscription',
  heroBuy: esc(hero.href), heroBuyLabel: esc(hero.label), superheroBuy: esc(superhero.href), superheroBuyLabel: esc(superhero.label),
  salesEmail: esc(cfg.salesEmail),
  sketches: sketches(),
  flow: flowSketch(),
  cloudUrl: esc(new URL(cfg.signupUrl).origin),
  helpLine: unset(cfg.salesEmail) ? 'Write to us at the address in your sign-up e-mail.' : `Write to us at <a href="mailto:${esc(cfg.salesEmail)}">${esc(cfg.salesEmail)}</a>.`,
}
function render(template, out, base, current) {
  const all = { ...values, ...shared(base, current) }
  all.homeHead = all.head
    .replace(`<link rel="stylesheet" href="${base}assets/${cssName}">`, `<link rel="preload" href="${base}assets/fonts/BricolageGrotesque-var.woff2" as="font" type="font/woff2" crossorigin>\n<link rel="stylesheet" href="${base}assets/${homeCssName}">`)
    .replace(`<script src="${base}assets/${jsName}" defer></script>`, [...VENDOR, homeJsName].map((f) => `<script src="${base}assets/${f}" defer></script>`).join('\n'))
  const html = fs.readFileSync(path.join(here, template), 'utf8').replace(/\{\{(\w+)\}\}/g, (m, k) => {
    if (!(k in all)) throw new Error(`${template} asks for {{${k}}}, which the build does not know.`)
    return all[k]
  })
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, html)
}

fs.rmSync(dist, { recursive: true, force: true })
fs.mkdirSync(dist, { recursive: true })
fs.cpSync(path.join(here, 'assets'), path.join(dist, 'assets'), { recursive: true })
fs.rmSync(path.join(dist, 'assets', 'site.css'))
fs.writeFileSync(path.join(dist, 'assets', cssName), cssText)
// the icons under their hashed names; icon.svg stays too, for anything that still asks for it
for (const [plain, name] of Object.entries(ICONS)) fs.copyFileSync(path.join(here, 'assets', plain), path.join(dist, 'assets', name))
fs.renameSync(path.join(dist, 'assets', 'site.js'), path.join(dist, 'assets', jsName))
fs.renameSync(path.join(dist, 'assets', 'home.css'), path.join(dist, 'assets', homeCssName))
fs.renameSync(path.join(dist, 'assets', 'home.js'), path.join(dist, 'assets', homeJsName))
render('index.template.html', path.join(dist, 'index.html'), '', 'home')
render('docs.template.html', path.join(dist, 'docs', 'index.html'), '../', 'docs')
render('security.template.html', path.join(dist, 'security', 'index.html'), '../', 'security')
render('support.template.html', path.join(dist, 'support', 'index.html'), '../', 'support')
for (const p of ['privacy', 'terms', 'refunds', 'thanks']) render(`${p}.template.html`, path.join(dist, p, 'index.html'), '../', p)
// the webinar gift (6 Dec 2026): not in the sitemap or the menus; the link is given at the end of a live session
render('gift.template.html', path.join(dist, 'gift', 'index.html'), '../', 'gift')
fs.copyFileSync(path.join(here, '..', 'docs', 'samples', 'pa-studio-sample-apps.zip'), path.join(dist, 'gift', 'pa-studio-sample-apps.zip'))
const articlePages = writeArticles({ dist, list: readArticles(path.join(here, 'articles')), shared, url: values.url, short: cfg.short })
fs.writeFileSync(path.join(dist, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${values.url}/sitemap.xml\n`)
fs.writeFileSync(path.join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${values.url}/</loc></url><url><loc>${values.url}/docs/</loc></url><url><loc>${values.url}/security/</loc></url><url><loc>${values.url}/support/</loc></url><url><loc>${values.url}/privacy/</loc></url><url><loc>${values.url}/terms/</loc></url><url><loc>${values.url}/refunds/</loc></url><url><loc>${values.url}/articles/</loc></url>${articlePages.map((p) => `<url><loc>${values.url}/${p}</loc></url>`).join('')}</urlset>\n`)
console.log(`Built ${dist} (index.html, docs/index.html, security/index.html, support/index.html, privacy/, terms/, refunds/, ${articlePages.length} articles)`)
for (const w of warnings) console.log(`  still to set in site.config.json: ${w}`)
