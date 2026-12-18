// PA Studio home page (18 Dec 2026): a day with PA Studio. The Striker sits at the foot of the screen, as in the phone
// app: tap it and the parts of the page open around it; hold it and slide towards one, and letting go goes there.
// Also: the header's line, the app tabs, the founding places and the reservation form. Without this script the page
// is a plain, complete page (the Striker is not shown).
;(() => {
  'use strict'
  document.documentElement.classList.add('js')
  const $ = (s, r = document) => r.querySelector(s)
  const $$ = (s, r = document) => [...r.querySelectorAll(s)]
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches

  // ---- the header gets a line once the page moves
  const bar = $('#bar-top')
  const onScroll = () => bar && bar.classList.toggle('scrolled', scrollY > 8)
  addEventListener('scroll', onScroll, { passive: true }); onScroll()

  const go = (href) => {
    const el = document.getElementById(href.slice(1)); if (!el) return
    el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
    history.replaceState(null, '', href)
  }

  // =====================================================================================================
  // The Striker: tap opens the arc; hold opens it too, and sliding lights the part in that direction; letting go
  // on a lit part goes there. Escape, a tap outside, or choosing a part closes it.
  // =====================================================================================================
  const dock = $('[data-dock]'), striker = $('[data-striker]'), arc = $('[data-arc]'), tip = $('[data-tip]')
  if (dock && striker && arc) {
    const items = $$('a', arc)
    const R = innerWidth < 640 ? 112 : 128
    // a half circle above the Striker, from the left (160°) to the right (20°)
    const angles = items.map((_, i) => 160 - (140 / (items.length - 1)) * i)
    items.forEach((a, i) => {
      const t = (angles[i] * Math.PI) / 180
      a.style.setProperty('--x', `${Math.round(Math.cos(t) * R)}px`)
      a.style.setProperty('--y', `${Math.round(-Math.sin(t) * R)}px`)
      a.tabIndex = -1
    })
    let open = false, hot = -1, closeTimer = 0
    const setHot = (i, buzz) => {
      if (i === hot) return
      hot = i
      items.forEach((a, k) => a.classList.toggle('hot', k === i))
      if (buzz && i >= 0 && navigator.vibrate) navigator.vibrate(8)
    }
    const show = () => {
      if (open) return
      open = true; clearTimeout(closeTimer)
      arc.hidden = false; striker.setAttribute('aria-expanded', 'true')
      items.forEach((a) => (a.tabIndex = 0))
      requestAnimationFrame(() => requestAnimationFrame(() => arc.classList.add('open')))
      if (tip) tip.classList.add('gone')
    }
    const hide = () => {
      if (!open) return
      open = false; setHot(-1)
      arc.classList.remove('open'); striker.setAttribute('aria-expanded', 'false')
      items.forEach((a) => (a.tabIndex = -1))
      closeTimer = setTimeout(() => { if (!open) arc.hidden = true }, reduce ? 0 : 260)
    }
    const pick = (i) => { const a = items[i]; hide(); if (a) go(a.getAttribute('href')) }

    // the part in the pointer's direction, once it is far enough from the Striker
    const aim = (x, y) => {
      const r = striker.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2
      const dx = x - cx, dy = cy - y, d = Math.hypot(dx, dy)
      if (d < 38 || dy < -20) return -1
      const deg = (Math.atan2(Math.max(dy, 0), dx) * 180) / Math.PI
      let best = -1, gap = 999
      angles.forEach((a, i) => { const g = Math.abs(a - deg); if (g < gap) { gap = g; best = i } })
      return gap < 30 ? best : -1
    }

    let press = null // { id, timer, held, wasOpen }
    striker.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      e.preventDefault()
      striker.setPointerCapture(e.pointerId)
      press = { id: e.pointerId, held: false, wasOpen: open, timer: setTimeout(() => { if (press) { press.held = true; show() } }, 260) }
    })
    striker.addEventListener('pointermove', (e) => {
      if (!press || e.pointerId !== press.id) return
      const i = aim(e.clientX, e.clientY)
      if (i >= 0 && !open) { press.held = true; clearTimeout(press.timer); show() }
      if (open) setHot(i, true)
    })
    const end = (e) => {
      if (!press || e.pointerId !== press.id) return
      clearTimeout(press.timer)
      const p = press; press = null
      if (p.held) { if (hot >= 0) pick(hot); return } // held: a lit part goes there; none lit, the arc stays open
      if (p.wasOpen) hide(); else show() // a tap
    }
    striker.addEventListener('pointerup', end)
    striker.addEventListener('pointercancel', (e) => { if (press && e.pointerId === press.id) { clearTimeout(press.timer); press = null; setHot(-1) } })
    striker.addEventListener('contextmenu', (e) => e.preventDefault())
    // the keyboard: Enter or Space toggles (a click without a pointer), the arrows move along the arc
    striker.addEventListener('click', (e) => { if (e.detail === 0) { if (open) hide(); else { show(); setTimeout(() => items[0]?.focus(), 40) } } })
    arc.addEventListener('click', (e) => { const a = e.target.closest('a'); if (!a) return; e.preventDefault(); pick(items.indexOf(a)) })
    arc.addEventListener('keydown', (e) => {
      const i = items.indexOf(document.activeElement)
      const n = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
      if (n && i >= 0) { e.preventDefault(); items[(i + n + items.length) % items.length].focus() }
    })
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) { hide(); striker.focus() } })
    addEventListener('pointerdown', (e) => { if (open && !dock.contains(e.target)) hide() })

    // out of the way over the first screen, the reservation form, the closing and the footer
    const seen = new Map()
    const place = () => {
      const away = scrollY < innerHeight * 0.55 || seen.get('editions') || seen.get('closing') || seen.get('foot')
      dock.classList.toggle('away', !!away)
      if (away) hide()
      // the hint shows once, for a few seconds, the first time the Striker comes up
      if (!away && tip && !tipTimer) tipTimer = setTimeout(() => tip.classList.add('gone'), 6000)
    }
    let tipTimer = 0
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((es) => { for (const x of es) seen.set(x.target.dataset.zone, x.isIntersecting); place() }, { threshold: 0 })
      const zones = [['editions', $('#reserve')], ['closing', $('.closing')], ['foot', $('footer')]]
      for (const [k, el] of zones) if (el) { el.dataset.zone = k; io.observe(el) }
    }
    addEventListener('scroll', place, { passive: true }); place()
  }

  // ---- app tabs (made from a spreadsheet)
  const tabs = $$('.app-tabs [role="tab"]')
  function select(tab, focus) {
    for (const t of tabs) { const on = t === tab; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; const pane = document.getElementById(t.getAttribute('aria-controls')); if (pane) pane.hidden = !on }
    if (focus) tab.focus()
    const pane = document.getElementById(tab.getAttribute('aria-controls'))
    if (pane && !reduce && pane.animate) pane.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.2,.8,.2,1)' })
  }
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => select(t))
    t.addEventListener('keydown', (e) => {
      const n = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0
      if (n) { e.preventDefault(); select(tabs[(i + n + tabs.length) % tabs.length], true) }
    })
  })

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
        return
      }
      error.textContent = answer?.message || 'Something went wrong. Please try again.'
      error.hidden = false
    })
    $('[data-done]', box)?.addEventListener('click', () => { form.reset(); choose('hero'); done.hidden = true; form.hidden = false })
  }
})()
