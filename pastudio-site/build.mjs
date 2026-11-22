#!/usr/bin/env node
/**
 * The Pothipath PA Studio site: the templates + site.config.json -> pastudio-site/dist.
 *   index.template.html -> dist/index.html        docs.template.html -> dist/docs/index.html
 * Every page gets the same head, header and footer from here. No dependencies. `node pastudio-site/build.mjs`; it
 * lists every value that is still a placeholder.
 */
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
const buy = (label) => {
  if (unset(cfg.salesEmail)) { warnings.add('salesEmail: where "Buy" goes'); return { href: '#pricing', label: `${label}: soon` } }
  const subject = encodeURIComponent(`${cfg.name}: buying ${label}`)
  const body = encodeURIComponent(`Hello,\n\nI would like to buy ${cfg.name} ${label}.\n\nName:\nE-mail address I signed up with:\n`)
  return { href: `mailto:${cfg.salesEmail}?subject=${subject}&body=${body}`, label: `Buy ${label}` }
}

/** the parts every page shares; `base` is the way back to the site's top from the page ("" or "../") */
function shared(base, current) {
  const link = (href, text, key) => `<a href="${base}${href}"${current === key ? ' aria-current="page"' : ''}>${text}</a>`
  const footerLinks = [
    link('docs/', 'Docs', 'docs'),
    cfg.privacyUrl ? `<a href="${esc(cfg.privacyUrl)}">Privacy notice</a>` : (warnings.add('privacyUrl: the privacy notice (a lawyer writes it)'), ''),
    cfg.termsUrl ? `<a href="${esc(cfg.termsUrl)}">Terms</a>` : (warnings.add('termsUrl: the terms (a lawyer writes them)'), ''),
    unset(cfg.salesEmail) ? '' : `<a href="mailto:${esc(cfg.salesEmail)}">Contact</a>`,
  ].filter(Boolean).join('')
  return {
    head: [
      '<meta charset="utf-8">', '<meta name="viewport" content="width=device-width, initial-scale=1">',
      `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'">`,
      '<meta name="referrer" content="no-referrer">', '<meta name="theme-color" content="#4f46e5">',
      `<link rel="stylesheet" href="${base}assets/site.css">`, `<link rel="icon" href="${base}assets/icon.svg" type="image/svg+xml">`,
      `<meta property="og:title" content="${esc(cfg.name)}">`, `<meta property="og:description" content="${esc(cfg.tagline)}">`, `<meta property="og:image" content="${esc(cfg.url)}/assets/home.png">`,
    ].join('\n'),
    header: `<header class="top"><div class="wrap">
  <a class="logo" href="${base || './'}"><span class="mark">PA</span><span class="long">Pothipath <span class="light">PA Studio</span></span><span class="shortname">PA Studio</span></a>
  <nav class="links" aria-label="Site">${link('#features', 'Features')}${link('#phone', 'Phone')}${link('#pricing', 'Pricing')}${link('docs/', 'Docs', 'docs')}</nav>
  <a class="btn primary small" href="${esc(cfg.signupUrl)}">Get it free</a>
</div></header>`,
    footer: `<footer><div class="wrap"><div>&copy; ${new Date().getFullYear()} Pothipath &middot; ${esc(cfg.name)}</div><div>${footerLinks}</div></div></footer>`,
  }
}

const hero = buy('Hero')
const superhero = buy('Super Hero')
const values = {
  name: esc(cfg.name), short: esc(cfg.short), tagline: esc(cfg.tagline), url: esc(cfg.url.replace(/\/+$/, '')), signupUrl: esc(cfg.signupUrl),
  version: esc(cfg.version), currency: esc(cfg.currency ?? ''),
  heroPrice: price('hero', 'Hero'), superheroPrice: price('superhero', 'Super Hero'), priceNote: 'One-time price, no subscription',
  heroBuy: esc(hero.href), heroBuyLabel: esc(hero.label), superheroBuy: esc(superhero.href), superheroBuyLabel: esc(superhero.label),
  helpLine: unset(cfg.salesEmail) ? 'Write to us at the address in your sign-up e-mail.' : `Write to us at <a href="mailto:${esc(cfg.salesEmail)}">${esc(cfg.salesEmail)}</a>.`,
}
function render(template, out, base, current) {
  const all = { ...values, ...shared(base, current) }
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
render('index.template.html', path.join(dist, 'index.html'), '', 'home')
render('docs.template.html', path.join(dist, 'docs', 'index.html'), '../', 'docs')
fs.writeFileSync(path.join(dist, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${values.url}/sitemap.xml\n`)
fs.writeFileSync(path.join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${values.url}/</loc></url><url><loc>${values.url}/docs/</loc></url></urlset>\n`)
console.log(`Built ${dist} (index.html, docs/index.html)`)
for (const w of warnings) console.log(`  still to set in site.config.json: ${w}`)
