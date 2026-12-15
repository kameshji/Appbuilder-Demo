// PA Studio home page. The story is told as a game: a carrom board in the hero (pocket a coin and the feature opens
// beside the board) and a pinball table below it (the striker drops from the board and bounces from bumper to bumper
// as the page scrolls; each bumper it hits lights up and counts as found). GSAP and ScrollTrigger move the striker and
// the screens; anime.js does the hits. Without this script the page is a plain, complete page.
;(() => {
  'use strict'
  const doc = document.documentElement
  doc.classList.add('js')
  const $ = (s, r = document) => r.querySelector(s)
  const $$ = (s, r = document) => [...r.querySelectorAll(s)]
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
  const A = window.anime || null
  const G = window.gsap || null
  if (G && window.ScrollTrigger) G.registerPlugin(window.ScrollTrigger)

  // ---- the header gets a line once the page moves
  const bar = $('#bar-top')
  const onScroll = () => bar && bar.classList.toggle('scrolled', scrollY > 8)
  addEventListener('scroll', onScroll, { passive: true }); onScroll()

  // ---- what each coin opens
  const heroPrice = $('[data-game]')?.dataset.heroPrice || ''
  const FEATURES = {
    1: { title: 'Apps by chat', text: '“Make me an app for my clients” gives you a working app. Change it by chatting; Undo takes it back.', img: 'assets/story-app.jpg' },
    2: { title: 'A Today page', text: 'One box to ask anything, then what is due today, jobs for your business and your apps.', img: 'assets/story-today.jpg' },
    3: { title: 'Lists from a sentence', text: '“I run a shop, I want to track stock and who owes me” sets up the lists, after your yes.', img: 'assets/story-lists.jpg' },
    4: { title: 'Answers you can read', text: 'Tables, cards and charts right in the chat. Approve all takes several changes at once.', img: 'assets/story-owes.jpg' },
    5: { title: 'Mail, WhatsApp, bills', text: 'E-mail from your own account, WhatsApp messages you send yourself, bills to print.', img: 'assets/story-phone-bill.jpg', tall: true },
    6: { title: 'On your phone', text: 'Pair your Android phone once. It opens on the chat and works without a signal.', img: 'assets/story-phone-today.jpg', tall: true },
    7: { title: 'From a spreadsheet', text: 'Bring the CSV or Excel file you have. It becomes a table, then an app.', img: 'assets/shot-app-clients.jpg' },
    8: { title: 'Your data stays home', text: 'Tables, files, apps and automations live on your computer and work offline.', img: 'assets/story-hero.jpg' },
    9: { title: 'The queen: pay once', text: `Hero is ${heroPrice} once for the first 200 founding members, with 2 years of updates. Later members pay monthly.`, queen: true },
  }

  // ---- found: one set for the board and the table, shown in the list, the score and the bumpers
  const found = new Set()
  const scoreEl = $('[data-score]')
  function markFound(id) {
    id = Number(id)
    if (found.has(id)) return false
    found.add(id)
    $(`.coins button[data-coin="${id}"]`)?.classList.add('got')
    const dot = $(`[data-dot="${id}"]`)
    if (dot) { dot.classList.add('got'); if (A && !reduce) A.animate(dot, { scale: [1, 1.8, 1], duration: 600, ease: 'outElastic(1, .5)' }) }
    const n = [...found].filter((x) => x <= 8).length
    const text = $('[data-score-text]')
    if (text) text.innerHTML = n === 8 ? '<b>All 8</b> found. Nice shot.' : `<b data-found>${n}</b> of 8 found`
    return true
  }

  // ---- the pocket card beside the board
  const pocket = $('[data-pocket]')
  function showCard(id) {
    const f = FEATURES[id]
    if (!pocket || !f) return
    const link = f.queen ? '<a href="#editions">See the editions</a>' : `<a href="#f-${id}">See it in the story</a>`
    const img = f.img ? `<img src="${f.img}" alt="" width="320" height="200">` : ''
    pocket.innerHTML = `<div class="pocket-card${f.tall ? ' tall' : ''}">${img}<b><i class="cn ${id === 9 ? 'queen' : id % 2 ? 'dark' : 'cream'}"></i>${f.title}</b><p>${f.text}</p>${link}</div>`
    const card = pocket.firstElementChild
    if (A && !reduce) A.animate(card, { opacity: [0, 1], y: [18, 0], scale: [.94, 1], duration: 650, ease: 'outBack(1.7)' })
  }

  // =====================================================================================================
  // The carrom board. Board units: 1000 x 1000. The striker is pulled back like a sling and let go.
  // =====================================================================================================
  const canvas = $('#carrom')
  const game = canvas && (() => {
    const ctx = canvas.getContext('2d')
    const FRAME = 64, LO = FRAME, HI = 1000 - FRAME
    const POCKET_R = 38
    const POCKETS = [[LO + 34, LO + 34], [HI - 34, LO + 34], [LO + 34, HI - 34], [HI - 34, HI - 34]]
    const HOME = { x: 500, y: 792 }
    const COIN_R = 30, STRIKER_R = 39
    let coins = [], striker, aim = null, running = false, last = 0, hintShown = true, shots = 0
    const hint = $('[data-hint]')

    function rack() {
      coins = []
      coins.push({ id: 9, x: 500, y: 500, vx: 0, vy: 0, r: COIN_R, m: 1, kind: 'queen', s: 1 })
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 - Math.PI / 2
        coins.push({ id: i + 1, x: 500 + Math.cos(a) * 63, y: 500 + Math.sin(a) * 63, vx: 0, vy: 0, r: COIN_R, m: 1, kind: i % 2 ? 'cream' : 'dark', s: 1 })
      }
      striker = { x: HOME.x, y: HOME.y, vx: 0, vy: 0, r: STRIKER_R, m: 2.3, kind: 'striker', s: 1 }
      draw()
    }

    // ---- drawing
    let k = 1
    function size() {
      const w = canvas.clientWidth || 500, dpr = Math.min(devicePixelRatio || 1, 2)
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(w * dpr)
      k = canvas.width / 1000
      draw()
    }
    const wood = (() => {
      // the board's grain, drawn once into its own canvas
      const c = document.createElement('canvas'); c.width = c.height = 512
      const g = c.getContext('2d')
      const grd = g.createLinearGradient(0, 0, 512, 512); grd.addColorStop(0, '#EFD9AC'); grd.addColorStop(1, '#E3C58F')
      g.fillStyle = grd; g.fillRect(0, 0, 512, 512)
      g.globalAlpha = .07; g.strokeStyle = '#8A5A2B'
      for (let i = 0; i < 70; i++) { g.lineWidth = Math.random() * 2 + .4; g.beginPath(); const y = Math.random() * 512; g.moveTo(0, y); g.bezierCurveTo(170, y + (Math.random() * 30 - 15), 340, y + (Math.random() * 30 - 15), 512, y + (Math.random() * 20 - 10)); g.stroke() }
      return c
    })()
    function drawBoard() {
      // frame
      ctx.fillStyle = '#5B3622'; ctx.fillRect(0, 0, 1000, 1000)
      const fg = ctx.createLinearGradient(0, 0, 0, 1000); fg.addColorStop(0, 'rgba(255,255,255,.10)'); fg.addColorStop(1, 'rgba(0,0,0,.18)')
      ctx.fillStyle = fg; ctx.fillRect(0, 0, 1000, 1000)
      // playing surface
      ctx.drawImage(wood, LO, LO, HI - LO, HI - LO)
      ctx.strokeStyle = 'rgba(62,36,22,.35)'; ctx.lineWidth = 3; ctx.strokeRect(LO + 1.5, LO + 1.5, HI - LO - 3, HI - LO - 3)
      ctx.strokeStyle = '#3E2416'; ctx.lineWidth = 2.4
      // the four base lines, with their red end circles
      for (let side = 0; side < 4; side++) {
        ctx.save(); ctx.translate(500, 500); ctx.rotate((side * Math.PI) / 2); ctx.translate(-500, -500)
        ctx.beginPath(); ctx.moveTo(270, 774); ctx.lineTo(730, 774); ctx.moveTo(270, 810); ctx.lineTo(730, 810); ctx.stroke()
        for (const x of [270, 730]) { ctx.beginPath(); ctx.arc(x, 792, 18, 0, Math.PI * 2); ctx.fillStyle = '#C8402A'; ctx.fill(); ctx.stroke() }
        // the arrow from the corner
        ctx.beginPath(); ctx.moveTo(LO + 92, HI - 92); ctx.lineTo(LO + 250, HI - 250); ctx.stroke()
        ctx.beginPath(); ctx.moveTo(LO + 250, HI - 250); ctx.lineTo(LO + 250, HI - 228); ctx.moveTo(LO + 250, HI - 250); ctx.lineTo(LO + 228, HI - 250); ctx.stroke()
        ctx.restore()
      }
      // centre circles
      ctx.beginPath(); ctx.arc(500, 500, 118, 0, Math.PI * 2); ctx.stroke()
      ctx.beginPath(); ctx.arc(500, 500, 110, 0, Math.PI * 2); ctx.lineWidth = 1.2; ctx.stroke(); ctx.lineWidth = 2.4
      ctx.beginPath(); ctx.arc(500, 500, 22, 0, Math.PI * 2); ctx.strokeStyle = '#C8402A'; ctx.stroke(); ctx.strokeStyle = '#3E2416'
      // pockets
      for (const [x, y] of POCKETS) {
        ctx.beginPath(); ctx.arc(x, y, POCKET_R + 6, 0, Math.PI * 2); ctx.fillStyle = '#3E2416'; ctx.fill()
        const pg = ctx.createRadialGradient(x - 6, y - 6, 4, x, y, POCKET_R); pg.addColorStop(0, '#0d0a09'); pg.addColorStop(1, '#241612')
        ctx.beginPath(); ctx.arc(x, y, POCKET_R, 0, Math.PI * 2); ctx.fillStyle = pg; ctx.fill()
      }
    }
    function drawDisc(o) {
      if (o.s <= 0.01) return
      const r = o.r * o.s
      ctx.save(); ctx.translate(o.x, o.y)
      ctx.beginPath(); ctx.arc(3, 5, r, 0, Math.PI * 2); ctx.fillStyle = 'rgba(40,20,10,.28)'; ctx.fill()
      const col = { dark: ['#2A2523', '#4A4240'], cream: ['#F4E7CD', '#D6C095'], queen: ['#D9472A', '#F49077'], striker: ['#FFFFFF', '#4F46E5'] }[o.kind]
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fillStyle = col[0]; ctx.fill()
      ctx.lineWidth = r * .13; ctx.strokeStyle = col[1]
      ctx.beginPath(); ctx.arc(0, 0, r * .62, 0, Math.PI * 2); ctx.stroke()
      if (o.kind === 'striker') { ctx.beginPath(); ctx.arc(0, 0, r * .9, 0, Math.PI * 2); ctx.lineWidth = r * .08; ctx.stroke(); ctx.beginPath(); ctx.arc(0, 0, r * .25, 0, Math.PI * 2); ctx.fillStyle = col[1]; ctx.fill() }
      const sh = ctx.createRadialGradient(-r * .35, -r * .4, r * .1, 0, 0, r); sh.addColorStop(0, 'rgba(255,255,255,.35)'); sh.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fillStyle = sh; ctx.fill()
      ctx.restore()
    }
    function drawAim() {
      if (!aim) return
      const dx = striker.x - aim.x, dy = striker.y - aim.y
      const len = Math.min(Math.hypot(dx, dy), 260)
      if (len < 6) return
      const ux = dx / Math.hypot(dx, dy), uy = dy / Math.hypot(dx, dy)
      // the pull-back band
      ctx.strokeStyle = 'rgba(79,70,229,.55)'; ctx.lineWidth = 5; ctx.lineCap = 'round'
      ctx.beginPath(); ctx.moveTo(striker.x, striker.y); ctx.lineTo(striker.x - ux * len * .6, striker.y - uy * len * .6); ctx.stroke()
      // where it will go
      ctx.setLineDash([6, 14]); ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(62,36,22,.55)'
      ctx.beginPath(); ctx.moveTo(striker.x + ux * (STRIKER_R + 6), striker.y + uy * (STRIKER_R + 6)); ctx.lineTo(striker.x + ux * (STRIKER_R + 60 + len * 1.6), striker.y + uy * (STRIKER_R + 60 + len * 1.6)); ctx.stroke()
      ctx.setLineDash([])
      // power ring
      ctx.beginPath(); ctx.arc(striker.x, striker.y, STRIKER_R + 10, -Math.PI / 2, -Math.PI / 2 + (len / 260) * Math.PI * 2)
      ctx.strokeStyle = '#EF6A4B'; ctx.lineWidth = 5; ctx.stroke()
    }
    function draw() {
      ctx.setTransform(k, 0, 0, k, 0, 0)
      drawBoard()
      for (const c of coins) drawDisc(c)
      if (striker) drawDisc(striker)
      drawAim()
    }

    // ---- physics
    const bodies = () => [...coins.filter((c) => !c.gone), striker]
    function step(dt) {
      const all = bodies()
      for (const o of all) {
        if (o.falling) continue
        o.x += o.vx * dt; o.y += o.vy * dt
        const sp = Math.hypot(o.vx, o.vy)
        if (sp > 0) {
          const ns = Math.max(0, sp * Math.exp(-1.05 * dt) - 70 * dt)
          o.vx *= ns / sp; o.vy *= ns / sp
        }
        // walls
        if (o.x < LO + o.r) { o.x = LO + o.r; o.vx = Math.abs(o.vx) * .72 }
        if (o.x > HI - o.r) { o.x = HI - o.r; o.vx = -Math.abs(o.vx) * .72 }
        if (o.y < LO + o.r) { o.y = LO + o.r; o.vy = Math.abs(o.vy) * .72 }
        if (o.y > HI - o.r) { o.y = HI - o.r; o.vy = -Math.abs(o.vy) * .72 }
        // pockets
        for (const [px, py] of POCKETS) {
          if (Math.hypot(o.x - px, o.y - py) < POCKET_R - o.r * .25) { sink(o, px, py); break }
        }
      }
      // collisions
      for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
        const a = all[i], b = all[j]
        if (a.falling || b.falling) continue
        const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy), min = a.r + b.r
        if (d === 0 || d >= min) continue
        const nx = dx / d, ny = dy / d, over = (min - d) / 2
        a.x -= nx * over; a.y -= ny * over; b.x += nx * over; b.y += ny * over
        const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny
        if (rel > 0) continue
        const imp = (-(1 + .9) * rel) / (1 / a.m + 1 / b.m)
        a.vx -= (imp / a.m) * nx; a.vy -= (imp / a.m) * ny
        b.vx += (imp / b.m) * nx; b.vy += (imp / b.m) * ny
      }
    }
    function sink(o, px, py) {
      o.falling = true; o.vx = o.vy = 0
      const done = () => { o.gone = true; if (o === striker) { o.falling = false; o.gone = false; o.s = 1; o.x = HOME.x; o.y = HOME.y } }
      if (G) G.to(o, { x: px, y: py, s: 0, duration: .35, ease: 'power2.in', onUpdate: draw, onComplete: () => { done(); draw() } })
      else { o.s = 0; done() }
      if (o.kind !== 'striker') pocketed(o.id, px, py)
    }
    function moving() { return bodies().some((o) => o.falling || Math.hypot(o.vx, o.vy) > 6) }
    function loop(t) {
      const dt = Math.min(.05, (t - last) / 1000 || .016); last = t
      const n = 4
      for (let i = 0; i < n; i++) step(dt / n)
      draw()
      if (moving()) requestAnimationFrame(loop)
      else { running = false; for (const o of bodies()) { o.vx = o.vy = 0 } settle() }
    }
    function run() { if (running) return; running = true; last = performance.now(); requestAnimationFrame(loop) }
    function settle() {
      // the striker goes back to its base line for the next shot
      if (Math.hypot(striker.x - HOME.x, striker.y - HOME.y) < 2) return
      if (G) G.to(striker, { x: HOME.x, y: HOME.y, duration: .6, ease: 'power3.inOut', onUpdate: draw })
      else { striker.x = HOME.x; striker.y = HOME.y; draw() }
    }
    function shoot(vx, vy) {
      striker.vx = vx; striker.vy = vy; shots++
      if (hintShown && hint) { hint.classList.add('gone'); hintShown = false }
      run()
    }

    // ---- pointer: press anywhere, pull back, let go
    const toBoard = (e) => { const r = canvas.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * 1000, y: ((e.clientY - r.top) / r.height) * 1000 } }
    canvas.addEventListener('pointerdown', (e) => {
      if (running) return
      canvas.setPointerCapture(e.pointerId)
      aim = toBoard(e); canvas.classList.add('aiming'); draw()
    })
    canvas.addEventListener('pointermove', (e) => { if (aim) { aim = toBoard(e); draw() } })
    const release = () => {
      if (!aim) return
      const dx = striker.x - aim.x, dy = striker.y - aim.y, d = Math.hypot(dx, dy)
      aim = null; canvas.classList.remove('aiming')
      if (d < 14) { draw(); return }
      const power = Math.min(d, 260) / 260
      shoot((dx / d) * power * 2900, (dy / d) * power * 2900)
    }
    canvas.addEventListener('pointerup', release)
    canvas.addEventListener('pointercancel', () => { aim = null; canvas.classList.remove('aiming'); draw() })

    // ---- buttons
    $('[data-break]')?.addEventListener('click', () => {
      if (running) return
      if (!coins.some((c) => !c.gone && !c.falling)) rack()
      const target = coins.find((c) => !c.gone) || { x: 500, y: 500 }
      const dx = target.x - striker.x + (Math.random() * 16 - 8), dy = target.y - striker.y, d = Math.hypot(dx, dy)
      shoot((dx / d) * 2700, (dy / d) * 2700)
    })
    $('[data-rack]')?.addEventListener('click', () => { if (!running) rack() })
    // a coin from the list: a clean shot that sends it to the nearest pocket
    for (const b of $$('.coins button')) b.addEventListener('click', () => {
      const id = Number(b.dataset.coin)
      const c = coins.find((x) => x.id === id && !x.gone && !x.falling)
      if (!c || running) { showCard(id); markFound(id); return }
      const [px, py] = POCKETS.reduce((best, p) => (Math.hypot(p[0] - c.x, p[1] - c.y) < Math.hypot(best[0] - c.x, best[1] - c.y) ? p : best))
      if (G && !reduce) G.to(c, { x: px, y: py, duration: .55, ease: 'power2.in', onUpdate: draw, onComplete: () => sink(c, px, py) })
      else sink(c, px, py)
    })

    addEventListener('resize', size)
    rack(); size()
    return { draw }
  })()

  function pocketed(id) {
    markFound(id)
    showCard(id)
    // the pocket flash: a ring that opens on the board's edge
    const btn = $(`.coins button[data-coin="${id}"]`)
    if (btn && A && !reduce) A.animate(btn, { backgroundColor: ['#ECEBFF', 'rgba(0,0,0,0)'], duration: 1200, ease: 'outQuad' })
  }

  // =====================================================================================================
  // The pinball table: the striker bounces down a lane from bumper to bumper as the page scrolls
  // =====================================================================================================
  const lane = $('[data-lane]')
  const ST = window.ScrollTrigger
  if (lane && G && ST) {
    const ball = $('[data-ball]', lane)
    const rails = $('[data-rails]', lane)
    const posts = $$('.post', lane)
    const flip = $('.flippers', lane)
    let samples = [], doneLen = 0, trail = null
    for (const p of posts) { const ring = document.createElement('i'); ring.className = 'ring'; p.append(ring); const plus = document.createElement('i'); plus.className = 'plus'; plus.textContent = '+1 found'; p.append(plus) }

    function build() {
      const wr = lane.getBoundingClientRect()
      const laneW = parseFloat(getComputedStyle(doc).getPropertyValue('--lane')) || 120
      const mid = laneW / 2
      const ballR = ball.offsetWidth / 2 || 17
      const pts = [{ x: mid, y: 0 }]
      for (const p of posts) {
        const r = p.getBoundingClientRect()
        const cx = r.left + r.width / 2 - wr.left, cy = r.top + r.height / 2 - wr.top
        const R = r.width / 2 + ballR
        const dir = cx < mid ? 1 : -1
        pts.push({ x: cx + dir * R * .72, y: cy - R * .7 })
      }
      if (flip) { const r = flip.getBoundingClientRect(); pts.push({ x: mid, y: r.top - wr.top + 24 }) }
      // a smooth line through the points (Catmull-Rom), drawn as the lane's rail
      let d = `M${pts[0].x},${pts[0].y}`
      for (let i = 0; i < pts.length - 1; i++) {
        const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2
        d += ` C${p1.x + (p2.x - p0.x) / 6},${p1.y + (p2.y - p0.y) / 6} ${p2.x - (p3.x - p1.x) / 6},${p2.y - (p3.y - p1.y) / 6} ${p2.x},${p2.y}`
      }
      rails.setAttribute('viewBox', `0 0 ${laneW} ${wr.height}`)
      rails.innerHTML = `<path d="${d}"/><path class="done" d="${d}"/>`
      const path = rails.firstElementChild
      trail = rails.lastElementChild
      const L = path.getTotalLength()
      doneLen = L
      trail.style.strokeDasharray = `${L} ${L}`; trail.style.strokeDashoffset = `${L}`
      samples = []
      let maxY = -1
      for (let i = 0; i <= 600; i++) { const q = path.getPointAtLength((i / 600) * L); maxY = Math.max(maxY, q.y); samples.push({ x: q.x, y: maxY, l: (i / 600) * L }) }
    }
    function at(y) {
      // the sample at this height (the samples rise steadily)
      let lo = 0, hi = samples.length - 1
      if (!samples.length) return { x: 0, y, l: 0 }
      while (lo < hi) { const m = (lo + hi) >> 1; if (samples[m].y < y) lo = m + 1; else hi = m }
      return samples[lo]
    }
    const qx = G.quickTo(ball, 'x', { duration: .25, ease: 'power3' })
    const qy = G.quickTo(ball, 'y', { duration: .25, ease: 'power3' })
    G.set(ball, { x: 60, y: 0 })
    ST.create({
      trigger: lane, start: 'top 55%', end: 'bottom 55%',
      onRefresh: build,
      onUpdate: (self) => {
        if (!samples.length) build()
        const y = self.progress * samples[samples.length - 1].y
        const s = at(y)
        if (reduce) G.set(ball, { x: s.x, y }); else { qx(s.x); qy(y) }
        G.set(ball, { rotation: y * .8 })
        if (trail) trail.style.strokeDashoffset = `${doneLen - s.l}`
      },
    })

    // a hit: the bumper lights, its ring opens, "+1 found" rises, and the screen beside it takes the knock
    posts.forEach((p, i) => {
      const row = p.closest('.row')
      const id = Number(row?.dataset.coin)
      ST.create({
        trigger: p, start: 'top 55%',
        onEnter: () => {
          const first = markFound(id)
          p.classList.add('lit')
          if (!A || reduce) return
          A.animate(p, { scale: [1, 1.32, 1], duration: 700, ease: 'outElastic(1, .45)' })
          A.animate($('.ring', p), { scale: [1, 2.4], opacity: [.9, 0], duration: 800, ease: 'outExpo' })
          if (first) A.animate($('.plus', p), { y: [0, -34], opacity: [0, 1, 0], duration: 1100, ease: 'outCubic' })
          const fig = $('.shot, .apps, .paths', row)
          if (fig) A.animate(fig, { x: [row.classList.contains('flip') ? -10 : 10, 0], duration: 600, ease: 'outElastic(1, .4)' })
        },
        onLeaveBack: () => p.classList.remove('lit'),
      })
      // the row's screen slides in from the far side, as if knocked there
      if (!reduce) {
        const fig = $('.shot, .apps, .paths', row)
        if (fig) G.from(fig, { x: row.classList.contains('flip') ? -70 : 70, opacity: 0, rotation: row.classList.contains('flip') ? -2 : 2, duration: .9, ease: 'power3.out', scrollTrigger: { trigger: row, start: 'top 78%' } })
        const txt = $('.row-text', row)
        if (txt) G.from(txt.children, { y: 24, opacity: 0, duration: .7, stagger: .08, ease: 'power2.out', scrollTrigger: { trigger: row, start: 'top 78%' } })
      }
    })
    // the flippers flick once as the striker reaches them
    if (flip && A && !reduce) ST.create({ trigger: flip, start: 'top 60%', onEnter: () => {
      A.animate($('.fl.l', flip), { rotate: [24, -18, 24], duration: 500, ease: 'outQuad' })
      A.animate($('.fl.r', flip), { rotate: [-24, 18, -24], duration: 500, delay: 80, ease: 'outQuad' })
    } })
    // images arrive late (lazy): measure again when they do
    let t
    for (const img of $$('img', lane)) if (!img.complete) img.addEventListener('load', () => { clearTimeout(t); t = setTimeout(() => ST.refresh(), 150) })
  } else if (lane) {
    // without GSAP: each bumper counts when it comes into view
    const io = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { e.target.querySelector('.post')?.classList.add('lit'); markFound(e.target.dataset.coin) } }, { rootMargin: '0px 0px -45% 0px' })
    for (const r of $$('.row', lane)) io.observe(r)
  }

  // ---- the hero's single entrance: the board settles in, then the coins
  if (G && !reduce) {
    G.from('.hero-copy > *', { y: 26, opacity: 0, duration: .8, stagger: .08, ease: 'power3.out' })
    G.from('.board', { y: 40, rotation: -3, opacity: 0, duration: 1, ease: 'power3.out', delay: .15 })
    G.from('.game-side > *', { x: 24, opacity: 0, duration: .7, stagger: .1, ease: 'power2.out', delay: .4 })
  }

  // ---- app tabs (made from a spreadsheet)
  const tabs = $$('.app-tabs [role="tab"]')
  function select(tab, focus) {
    for (const t of tabs) { const on = t === tab; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; const pane = document.getElementById(t.getAttribute('aria-controls')); if (pane) pane.hidden = !on }
    if (focus) tab.focus()
    const pane = document.getElementById(tab.getAttribute('aria-controls'))
    if (pane && A && !reduce) A.animate(pane, { opacity: [0, 1], y: [10, 0], duration: 450, ease: 'outCubic' })
  }
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => select(t))
    t.addEventListener('keydown', (e) => {
      const n = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0
      if (n) { e.preventDefault(); select(tabs[(i + n + tabs.length) % tabs.length], true) }
    })
  })

  // ---- the score at the foot of the screen: after the hero, not over the editions or the closing
  if (scoreEl && 'IntersectionObserver' in window) {
    const seen = new Map()
    const upd = () => { const show = !seen.get('top') && !seen.get('editions') && !seen.get('closing'); scoreEl.hidden = !show }
    const io = new IntersectionObserver((es) => { for (const e of es) seen.set(e.target.id || e.target.className, e.isIntersecting); upd() }, { threshold: 0 })
    for (const el of [$('#top'), $('#editions'), $('.closing')]) if (el) io.observe(el)
  }

  // ---- founding places: the counts come from the licence server; without them the full numbers stay
  const form = $('#reserve-form')
  const state = { places: null }
  function paint() {
    const p = state.places; if (!p) return
    for (const k of Object.keys(p)) {
      const v = p[k]; if (!v) continue
      for (const el of $$(`[data-left="${k}"]`)) el.textContent = String(v.left)
      for (const el of $$(`[data-cap="${k}"]`)) el.textContent = String(v.cap)
      for (const el of $$(`[data-bar="${k}"]`)) el.style.width = `${Math.max(2, Math.round((v.taken / v.cap) * 100))}%`
    }
    const sel = form?.elements.edition?.value || 'hero'
    const left = $('[data-left-sel]'); if (left && p[sel]) left.textContent = String(p[sel].left)
  }
  if (form) {
    fetch(new URL('/v1/places', form.action), { mode: 'cors', credentials: 'omit' })
      .then((r) => (r.ok ? r.json() : null)).then((d) => { if (d?.places) { state.places = d.places; paint() } }).catch(() => {})
  }

  // ---- choosing the edition: the cards, the switch and the button agree
  const NAMES = { hero: 'Hero', superhero: 'Super Hero' }
  function choose(ed) {
    for (const c of $$('[data-ed]')) c.classList.toggle('is-on', c.dataset.ed === ed)
    for (const b of $$('[data-pick]')) { const on = b.dataset.pick === ed; b.setAttribute('aria-pressed', String(on)); b.textContent = on ? `${NAMES[b.dataset.pick]} selected` : `Choose ${NAMES[b.dataset.pick]}` }
    const r = form && form.querySelector(`input[name="edition"][value="${ed}"]`); if (r) r.checked = true
    const s = $('[data-submit]'); if (s) s.textContent = `Hold my ${NAMES[ed]} place`
    paint()
  }
  for (const b of $$('[data-pick]')) b.addEventListener('click', () => choose(b.dataset.pick))
  for (const r of $$('input[name="edition"]')) r.addEventListener('change', () => choose(r.value))

  // ---- sending the reservation: in the background so the answer shows here; if that fails, the plain way
  if (form) {
    const box = form.closest('.rbox'), done = $('.rdone', box), error = $('.rsv-error', form), submit = $('[data-submit]', form)
    form.addEventListener('submit', async (e) => {
      e.preventDefault()
      error.hidden = true
      const label = submit.textContent
      submit.disabled = true; submit.textContent = 'Sending…'
      const body = new URLSearchParams(new FormData(form)); body.set('via', 'site')
      let answer = null
      try { answer = await (await fetch(form.action, { method: 'POST', body, mode: 'cors', credentials: 'omit' })).json() }
      catch { submit.disabled = false; submit.textContent = label; HTMLFormElement.prototype.submit.call(form); return }
      submit.disabled = false; submit.textContent = label
      if (answer?.state === 'sent') {
        $('[data-sentto]', done).textContent = form.elements.email.value.trim()
        form.hidden = true; done.hidden = false; done.focus({ preventScroll: true })
        if (A && !reduce) A.animate($('.done-ico', done), { scale: [0, 1], rotate: [-90, 0], duration: 700, ease: 'outBack(2)' })
        return
      }
      error.textContent = answer?.message || 'Something went wrong. Please try again.'
      error.hidden = false
    })
    $('[data-done]', box)?.addEventListener('click', () => { form.reset(); choose('hero'); done.hidden = true; form.hidden = false })
  }
})()
