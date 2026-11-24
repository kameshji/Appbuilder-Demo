/**
 * The site's articles: pastudio-site/articles/*.md (a few lines of front matter, then plain markdown: ## and ###
 * headings, paragraphs, - and 1. lists, **bold**, *italic*, `code`, [links](...)). Each becomes articles/<name>/,
 * with an index at articles/. No library: the markdown used here is small and kept that way.
 */
import fs from 'node:fs'
import path from 'node:path'

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const inline = (s) => esc(s)
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  .replace(/\*([^*]+)\*/g, '<em>$1</em>')
  .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, t, u) => `<a href="${u.replace(/&amp;/g, '&')}">${t}</a>`)

export function markdown(md) {
  const out = []
  let para = [], list = null
  const flush = () => {
    if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`)
    para = []
    if (list) out.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i)}</li>`).join('')}</${list.tag}>`)
    list = null
  }
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trimEnd()
    let m
    if (!line.trim()) { flush(); continue }
    if ((m = /^(#{2,3}) (.+)$/.exec(line))) { flush(); const id = m[2].toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''); out.push(`<h${m[1].length} id="${id}">${inline(m[2])}</h${m[1].length}>`); continue }
    if ((m = /^- (.+)$/.exec(line)) || (m = /^(\d+)\. (.+)$/.exec(line))) {
      const tag = line.startsWith('- ') ? 'ul' : 'ol'
      if (para.length || (list && list.tag !== tag)) flush()
      list ??= { tag, items: [] }
      list.items.push(m[m.length - 1])
      continue
    }
    if (list && /^\s+\S/.test(raw)) { list.items[list.items.length - 1] += ' ' + line.trim(); continue }
    if (list) flush()
    para.push(line.trim())
  }
  flush()
  return out.join('\n')
}

/** the articles, newest first: { slug, title, description, date, image, html } */
export function readArticles(dir) {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => {
    const text = fs.readFileSync(path.join(dir, f), 'utf8')
    const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text)
    if (!m) throw new Error(`${f}: front matter missing`)
    const meta = Object.fromEntries(m[1].split(/\r?\n/).map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()] }))
    for (const k of ['title', 'description', 'date']) if (!meta[k]) throw new Error(`${f}: ${k} missing`)
    return { slug: f.replace(/\.md$/, ''), ...meta, html: markdown(m[2]) }
  }).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.title.localeCompare(b.title)))
}

const dateText = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

/** the pages: write articles/index.html and articles/<slug>/index.html with the site's shared parts */
export function writeArticles({ dist, list, shared, url, short }) {
  const page = (base, current, title, description, canonical, body, image) => {
    const s = shared(base, current)
    return `<!DOCTYPE html>
<html lang="en">
<head>
${s.head.replace(/<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${esc(title)}">`).replace(/<meta property="og:description"[^>]*>/, `<meta property="og:description" content="${esc(description)}">`).replace(/<meta property="og:image"[^>]*>/, `<meta property="og:image" content="${url}/assets/${image ?? 'og.jpg'}">`)}
<title>${esc(title)} · ${esc(short)} by Pothipath</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${canonical}">
</head>
<body>
${s.header}
${body}
${s.footer}
</body>
</html>
`
  }
  fs.mkdirSync(path.join(dist, 'articles'), { recursive: true })
  const cards = list.map((a) => `<a class="article-card" href="${a.slug}/">${a.image ? `<img src="../assets/${a.image}" alt="" loading="lazy">` : ''}<span class="date">${dateText(a.date)}</span><h2>${esc(a.title)}</h2><p>${esc(a.description)}</p></a>`).join('\n')
  fs.writeFileSync(path.join(dist, 'articles', 'index.html'), page('../', 'articles', 'Articles', `Guides and ideas for building your own software with ${short}.`, `${url}/articles/`,
    `<main class="shell articles"><span class="label">Articles</span><h1>Build the software your work needs.</h1><p class="lead">Guides, walkthroughs and ideas for running your work on software you own.</p><div class="article-grid">${cards}</div></main>`))
  for (const a of list) {
    const others = list.filter((o) => o !== a).map((o) => `<a href="../${o.slug}/">${esc(o.title)}</a>`).join('')
    fs.mkdirSync(path.join(dist, 'articles', a.slug), { recursive: true })
    fs.writeFileSync(path.join(dist, 'articles', a.slug, 'index.html'), page('../../', 'articles', a.title, a.description, `${url}/articles/${a.slug}/`,
      `<main class="shell docs"><nav aria-label="More articles"><span class="label">More articles</span>${others}<a href="../">All articles</a></nav><article><span class="label">Article · ${dateText(a.date)}</span><h1>${esc(a.title)}</h1><p class="lead">${esc(a.description)}</p>${a.image ? `<img class="article-hero" src="../../assets/${a.image}" alt="">` : ''}${a.html}<p class="article-cta"><a class="btn btn-primary" href="../../">Start PA Studio free →</a></p></article></main>`, a.image))
  }
  return list.map((a) => `articles/${a.slug}/`)
}
