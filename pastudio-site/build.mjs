#!/usr/bin/env node
/**
 * The Pothipath PA Studio page: index.template.html + site.config.json -> pastudio-site/dist (index.html, assets).
 * No dependencies. `node pastudio-site/build.mjs`; it lists every value that is still a placeholder.
 */
import fs from 'node:fs'
import path from 'node:path'

const here = import.meta.dirname
const cfg = JSON.parse(fs.readFileSync(path.join(here, 'site.config.json'), 'utf8'))
const dist = path.join(here, 'dist')
const unset = (v) => !v || /_TO_BE_SET$/.test(String(v))
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const warnings = []

const price = (key, label) => {
  if (unset(cfg.prices?.[key])) { warnings.push(`prices.${key}: the ${label} price`); return 'Price coming soon' }
  return esc(`${cfg.currency ?? ''}${cfg.prices[key]}`)
}
const buy = (label) => {
  if (unset(cfg.salesEmail)) { warnings.push('salesEmail: where "Buy" goes'); return { href: '#pricing', label: `${label}: soon` } }
  const subject = encodeURIComponent(`${cfg.name}: buying ${label}`)
  const body = encodeURIComponent(`Hello,\n\nI would like to buy ${cfg.name} ${label}.\n\nName:\nE-mail address I signed up with:\n`)
  return { href: `mailto:${cfg.salesEmail}?subject=${subject}&body=${body}`, label: `Buy ${label}` }
}
const hero = buy('Hero')
const superhero = buy('Super Hero')
const footer = [
  cfg.privacyUrl ? `<a href="${esc(cfg.privacyUrl)}">Privacy notice</a>` : (warnings.push('privacyUrl: the privacy notice (a lawyer writes it)'), ''),
  cfg.termsUrl ? `<a href="${esc(cfg.termsUrl)}">Terms</a>` : (warnings.push('termsUrl: the terms (a lawyer writes them)'), ''),
  unset(cfg.salesEmail) ? '' : `<a href="mailto:${esc(cfg.salesEmail)}">${esc(cfg.salesEmail)}</a>`,
].filter(Boolean).join(' &middot; ')

const values = {
  name: esc(cfg.name), short: esc(cfg.short), tagline: esc(cfg.tagline), url: esc(cfg.url.replace(/\/+$/, '')), signupUrl: esc(cfg.signupUrl),
  version: esc(cfg.version), year: String(new Date().getFullYear()),
  heroPrice: price('hero', 'Hero'), superheroPrice: price('superhero', 'Super Hero'), priceNote: 'One-time price, no subscription',
  heroBuy: esc(hero.href), heroBuyLabel: esc(hero.label), superheroBuy: esc(superhero.href), superheroBuyLabel: esc(superhero.label),
  footerLinks: footer,
}
let html = fs.readFileSync(path.join(here, 'index.template.html'), 'utf8')
html = html.replace(/\{\{(\w+)\}\}/g, (m, k) => {
  if (!(k in values)) throw new Error(`The template asks for {{${k}}}, which the build does not know.`)
  return values[k]
})
fs.rmSync(dist, { recursive: true, force: true })
fs.mkdirSync(dist, { recursive: true })
fs.writeFileSync(path.join(dist, 'index.html'), html)
fs.cpSync(path.join(here, 'assets'), path.join(dist, 'assets'), { recursive: true })
fs.writeFileSync(path.join(dist, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${values.url}/sitemap.xml\n`)
fs.writeFileSync(path.join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${values.url}/</loc></url></urlset>\n`)
console.log(`Built ${path.join(dist, 'index.html')}`)
for (const w of [...new Set(warnings)]) console.log(`  still to set in site.config.json: ${w}`)
