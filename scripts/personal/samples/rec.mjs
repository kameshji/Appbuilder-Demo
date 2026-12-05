/**
 * Recording helpers for the tutorials: Puppeteer screencasts of the real PA Studio window (an off-screen test window,
 * never a grab of the person's desktop), a drawn pointer that follows the real mouse events and shows each click, and
 * unhurried mouse moves and typing so a viewer can follow. DEVELOPER TOOL.
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { OUT, sleep } from './lib.mjs'

export const VW = 1600, VH = 900, DPR = 1.2 // 1920 x 1080 frames

/** A pointer drawn in the page: follows mousemove, pulses on mousedown. Injected again after each navigation. */
export async function pointer(page) {
  await page.evaluate(() => {
    if (document.getElementById('__rec_ptr')) return
    const p = document.createElement('div')
    p.id = '__rec_ptr'
    p.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M5 3l14 8-6 1.6L10 19z" fill="#18181b" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>'
    Object.assign(p.style, { position: 'fixed', left: '0', top: '0', zIndex: 2147483647, pointerEvents: 'none', transform: 'translate(-200px,-200px)', filter: 'drop-shadow(0 1px 2px rgba(0,0,0,.25))' })
    const ring = document.createElement('div')
    Object.assign(ring.style, { position: 'fixed', left: '0', top: '0', width: '34px', height: '34px', margin: '-17px 0 0 -17px', borderRadius: '50%', border: '2px solid rgba(79,70,229,.9)', zIndex: 2147483646, pointerEvents: 'none', opacity: '0', transform: 'scale(.4)', transition: 'transform .35s ease-out, opacity .35s ease-out' })
    document.documentElement.append(ring, p)
    // keep the page painting: a tiny invisible animation makes the compositor send frames while nothing moves
    const d = document.createElement('div'); d.id = '__rec_tick'
    Object.assign(d.style, { position: 'fixed', right: '0', bottom: '0', width: '1px', height: '1px', opacity: '0.01', zIndex: 2147483647, pointerEvents: 'none', animation: '__rt 1s linear infinite' })
    const st = document.createElement('style'); st.textContent = '@keyframes __rt { from { transform: translateX(0) } to { transform: translateX(-1px) } }'
    document.documentElement.append(st, d)
    let x = window.__rec_xy?.[0] ?? -200, y = window.__rec_xy?.[1] ?? -200
    p.style.transform = `translate(${x - 4}px, ${y - 3}px)`
    addEventListener('mousemove', (e) => { x = e.clientX; y = e.clientY; window.__rec_xy = [x, y]; p.style.transform = `translate(${x - 4}px, ${y - 3}px)` }, true)
    addEventListener('mousedown', () => {
      ring.style.transition = 'none'; ring.style.left = x + 'px'; ring.style.top = y + 'px'; ring.style.opacity = '1'; ring.style.transform = 'scale(.4)'
      requestAnimationFrame(() => { ring.style.transition = 'transform .45s ease-out, opacity .45s ease-out'; ring.style.transform = 'scale(1.4)'; ring.style.opacity = '0' })
    }, true)
  })
}

/**
 * A screencast straight from DevTools (Page.startScreencast) at device pixels (1920 x 1080), each frame kept with its
 * time; stop() writes a 30 fps H.264 file with ffmpeg, every frame held until the next one came.
 */
export function recorder(page) {
  let mouse = { x: VW / 2, y: VH / 2 }, file = '', cdp = null, frames = [], dir = '', t0 = 0, marks = {}
  const api = {
    async start(name) {
      dir = path.join(OUT, 'rec', `${name}.frames`)
      fs.rmSync(dir, { recursive: true, force: true })
      fs.mkdirSync(dir, { recursive: true })
      file = path.join(OUT, 'rec', `${name}.mp4`)
      await pointer(page)
      await page.mouse.move(mouse.x, mouse.y)
      frames = []
      marks = {}
      cdp = await page.createCDPSession()
      cdp.on('Page.screencastFrame', (f) => {
        const t = f.metadata.timestamp ?? Date.now() / 1000
        if (!t0) t0 = t
        const fn = path.join(dir, `${String(frames.length).padStart(6, '0')}.jpg`)
        fs.writeFileSync(fn, Buffer.from(f.data, 'base64'))
        frames.push({ fn, t })
        cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {})
      })
      t0 = 0
      await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: Math.round(VW * DPR), maxHeight: Math.round(VH * DPR), everyNthFrame: 1 })
      await sleep(600)
      return file
    },
    async stop() {
      await sleep(700)
      await cdp.send('Page.stopScreencast').catch(() => {})
      const end = Date.now() / 1000
      await cdp.detach().catch(() => {})
      const fwd = (p) => p.split(path.sep).join('/')
      const lines = []
      frames.forEach((f, i) => { lines.push(`file '${fwd(f.fn)}'`, `duration ${Math.max(0.001, (frames[i + 1]?.t ?? Math.max(f.t + 0.04, end)) - f.t).toFixed(4)}`) })
      lines.push(`file '${fwd(frames.at(-1).fn)}'`)
      const list = lines.join('\n') + '\n'
      const lf = path.join(dir, 'list.txt')
      fs.writeFileSync(lf, list)
      const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', lf, '-vf', 'fps=30,scale=1920:1080:flags=lanczos,format=yuv420p', '-c:v', 'libx264', '-crf', '16', '-preset', 'medium', file], { encoding: 'utf8' })
      if (r.status !== 0) throw new Error(r.stderr)
      fs.rmSync(dir, { recursive: true, force: true })
      fs.writeFileSync(file.replace(/\.mp4$/, '.marks.json'), JSON.stringify(Object.fromEntries(Object.entries(marks).map(([k, t]) => [k, +(t - frames[0].t).toFixed(2)])), null, 1))
      console.log('recorded', file, frames.length, 'frames')
    },
    async box(sel) {
      const el = typeof sel === 'string' ? await page.waitForSelector(sel, { timeout: 15_000, visible: true }) : sel
      let b = await el.boundingBox()
      if (!b) throw new Error(`no box for ${sel}`)
      if (b.y < 0 || b.y + b.height > VH || b.x < 0 || b.x + b.width > VW) {
        // off screen (a long side panel): scroll it into view the way a person would, smoothly
        await el.evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'smooth' }))
        await sleep(700)
        b = await el.boundingBox()
      }
      return b
    },
    /** move the pointer smoothly to the centre of an element (or to x,y) */
    async to(sel, dx = 0, dy = 0) {
      const t = Array.isArray(sel) ? { x: sel[0], y: sel[1] } : await api.box(sel).then((b) => ({ x: b.x + b.width / 2 + dx, y: b.y + b.height / 2 + dy }))
      const d = Math.hypot(t.x - mouse.x, t.y - mouse.y)
      await page.mouse.move(t.x, t.y, { steps: Math.max(12, Math.round(d / 14)) })
      mouse = t
      await sleep(180)
    },
    async click(sel, dx = 0, dy = 0) { await api.to(sel, dx, dy); await page.mouse.down(); await sleep(70); await page.mouse.up(); await sleep(450) },
    async type(text, delay = 55) { await page.keyboard.type(text, { delay }); await sleep(300) },
    async key(k) { await page.keyboard.press(k); await sleep(250) },
    /** the element whose text is exactly t: the last one in the page, or the first with first = true */
    async text(t, root = 'body', first = false) {
      const h = await page.waitForFunction((t, root, first) => { const m = [...document.querySelector(root).querySelectorAll('button, [role=button], [role=tab], [role=option], [role=radio], a, label, span, div, p, h1, h2, h3, li, td')].filter((e) => e.offsetParent && e.textContent.trim() === t); return (first ? m[0] : m.pop()) ?? null }, { timeout: 15_000 }, t, root, first)
      return h.asElement()
    },
    async clickText(t, root, first) { await api.click(await api.text(t, root ?? 'body', first)) },
    hold: (ms) => sleep(ms),
    /** a named moment in the take: the voice-over line with this name starts here */
    mark(name) { marks[name] = Date.now() / 1000 },
  }
  return api
}
