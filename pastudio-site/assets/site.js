// PA Studio site: blocks rise into view as they are scrolled to, and the app tabs move on by themselves. Nothing
// here is needed to read the page: without this script everything is simply shown at once.
// founding places: the counts come from the licence server; without them each card shows its full number
(() => {
  const cards = document.querySelectorAll('[data-places]')
  const form = document.querySelector('form.rsv-form')
  if (!cards.length || !form) return
  fetch(new URL('/v1/places', form.action), { mode: 'cors', credentials: 'omit' })
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      for (const card of cards) {
        const p = data?.places?.[card.dataset.places]
        if (!p) continue
        card.querySelector('[data-left]').textContent = String(p.left)
        card.querySelector('[data-bar]').style.width = `${Math.round((p.taken / p.cap) * 100)}%`
        if (p.left === 0) card.classList.add('gone')
      }
      // the same count wherever else it is quoted (the bar at the foot of the screen)
      for (const el of document.querySelectorAll('[data-left-for]')) {
        const p = data?.places?.[el.dataset.leftFor]
        if (p) { el.textContent = String(p.left); if (p.left === 0) el.closest('[data-nudge]')?.remove() }
      }
    })
    .catch(() => {})
})()

// reserving a founding place: the card grows to fill the screen and becomes the form; the other cards step back.
// Without this script the button opens the licence server's own form page.
;(() => {
  const overlay = document.querySelector('.rsv')
  const tiers = document.querySelector('.tiers')
  if (!overlay || !tiers || !overlay.animate) return
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  const ease = 'cubic-bezier(.25, 1, .5, 1)'
  const fill = (k) => overlay.querySelector(`[data-fill="${k}"]`)
  let open = null // { card, button, ghost }

  const ghostFor = (card) => {
    const r = card.getBoundingClientRect()
    const g = document.createElement('div')
    g.className = 'rsv-ghost' + (card.classList.contains('main') ? ' dark' : '')
    Object.assign(g.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` })
    document.body.append(g)
    return { g, r }
  }
  const full = () => ({ left: '0px', top: '0px', width: `${innerWidth}px`, height: `${innerHeight}px`, borderRadius: '0px' })
  const at = (r, radius) => ({ left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, borderRadius: radius })

  function show(button) {
    if (open) return
    const card = button.closest('.tier')
    const edition = button.dataset.edition
    // the edition's own details into the form
    const name = card.querySelector('h3').textContent
    const free = edition === 'free'
    fill('name').textContent = name
    fill('amount').innerHTML = card.querySelector('.amount').innerHTML
    // Free goes to the sign-up (an e-mail address, a mailed link to the licence file); the paid editions reserve
    const form = overlay.querySelector('form')
    form.action = new URL(free ? '/signup' : '/reserve', form.action).href
    for (const l of overlay.querySelectorAll('[data-paid]')) { l.hidden = free; l.querySelector('input').disabled = free }
    fill('heading').textContent = free ? 'Get your free licence' : 'Hold your place'
    fill('agree').textContent = free ? 'Keep my e-mail address to send me my licence and messages about it.' : 'Keep my name and address to hold my place and write to me about it.'
    fill('submit').textContent = free ? 'Send me the link →' : `Hold my ${name} place →`
    fill('note').textContent = free ? 'We mail you a link: it gives you your licence file and the download. Nothing to pay.' : 'We mail you a link to confirm your address; then we write with how to pay. Nothing is charged here.'
    fill('list').innerHTML = card.querySelector('ul').innerHTML
    const places = card.querySelector('[data-places]')
    fill('left').innerHTML = places ? places.querySelector('.places-top span').innerHTML : ''
    fill('bar').style.width = places ? places.querySelector('[data-bar]').style.width : '0%'
    overlay.querySelector('input[name=edition]').value = edition
    overlay.dataset.edition = edition
    const radius = getComputedStyle(card).borderRadius
    tiers.classList.add('focus')
    card.classList.add('picked')
    document.documentElement.classList.add('rsv-lock')
    const { g, r } = ghostFor(card)
    open = { card, button, g, r, radius }
    const grow = still ? null : g.animate([at(r, radius), full()], { duration: 650, easing: ease, fill: 'forwards' })
    const reveal = () => {
      overlay.hidden = false
      overlay.animate([{ opacity: 0 }, { opacity: 1 }], { duration: still ? 0 : 380, easing: 'ease-out', fill: 'both' })
      overlay.querySelector('input:not([type=hidden]):not(:disabled):not([tabindex="-1"])').focus({ preventScroll: true })
    }
    if (grow) grow.finished.then(reveal); else reveal()
  }

  function hide() {
    if (!open) return
    const { card, button, g, radius } = open
    const r = card.getBoundingClientRect()
    const fade = overlay.animate([{ opacity: 1 }, { opacity: 0 }], { duration: still ? 0 : 220, easing: 'ease-in', fill: 'both' })
    fade.finished.then(() => {
      overlay.hidden = true
      tiers.classList.remove('focus')
      const back = still ? null : g.animate([full(), at(r, radius)], { duration: 520, easing: ease, fill: 'forwards' })
      const done = () => { g.remove(); card.classList.remove('picked'); document.documentElement.classList.remove('rsv-lock'); button.focus({ preventScroll: true }) }
      if (back) back.finished.then(done); else done()
    })
    open = null
  }

  // sending: in the background, so the answer shows here; if the licence server cannot be reached this way, the form
  // is sent the plain way and its own page answers
  const form = overlay.querySelector('form')
  const done = overlay.querySelector('.rsv-done')
  const error = overlay.querySelector('.rsv-error')
  const submit = fill('submit')
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    error.hidden = true
    const label = submit.textContent
    submit.disabled = true
    submit.textContent = 'Sending…'
    const body = new URLSearchParams(new FormData(form))
    body.set('via', 'site')
    let answer = null
    try {
      const r = await fetch(form.action, { method: 'POST', body, mode: 'cors', credentials: 'omit' })
      answer = await r.json()
    } catch {
      submit.disabled = false
      submit.textContent = label
      HTMLFormElement.prototype.submit.call(form) // the plain way
      return
    }
    submit.disabled = false
    submit.textContent = label
    if (answer?.state === 'sent') {
      const free = overlay.dataset.edition === 'free'
      fill('sentto').textContent = form.elements.email.value.trim()
      fill('sentwhat').textContent = free ? 'It gives you your licence file and the download.' : 'Open it to hold your place.'
      form.hidden = true
      done.hidden = false
      done.querySelector('.rsv-finish').focus({ preventScroll: true })
      return
    }
    error.textContent = answer?.message || 'Something went wrong. Please try again.'
    error.hidden = false
  })
  overlay.querySelector('.rsv-finish').addEventListener('click', () => hide())
  // every opening starts with an empty form
  const reset = () => { form.reset(); form.hidden = false; done.hidden = true; error.hidden = true }

  for (const b of document.querySelectorAll('.reserve-open')) b.addEventListener('click', (e) => { e.preventDefault(); reset(); show(b) })
  overlay.querySelector('.rsv-close').addEventListener('click', hide)
  addEventListener('keydown', (e) => {
    if (!open) return
    if (e.key === 'Escape') hide()
    if (e.key === 'Tab') { // keep the focus inside the form
      const f = [...overlay.querySelectorAll('button, input:not([type=hidden]):not([tabindex="-1"])')]
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus() }
      else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus() }
    }
  })
  addEventListener('resize', () => { if (open) Object.assign(open.g.style, { width: `${innerWidth}px`, height: `${innerHeight}px` }) })
})()

;(() => {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  if (still || !('IntersectionObserver' in window)) return
  document.documentElement.classList.add('reveal-on')

  // reveal: siblings that come into view together are staggered by 60 ms
  const seen = new IntersectionObserver((entries) => {
    let i = 0
    for (const e of entries) {
      if (!e.isIntersecting) continue
      e.target.style.setProperty('--reveal-i', String(i++))
      e.target.setAttribute('data-revealed', '')
      seen.unobserve(e.target)
    }
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.12 })
  for (const el of document.querySelectorAll('[data-reveal]')) seen.observe(el)

  // tabs: when the active tab's progress line is full, the next tab is chosen; a click or hover pauses it
  for (const tabs of document.querySelectorAll('.tabs')) {
    const radios = [...tabs.querySelectorAll(':scope > input[type=radio]')]
    tabs.classList.add('auto')
    tabs.addEventListener('animationend', (e) => {
      if (e.animationName !== 'tab-progress' || tabs.classList.contains('held')) return
      const at = radios.findIndex((r) => r.checked)
      radios[(at + 1) % radios.length].checked = true
    })
    tabs.addEventListener('click', (e) => { if (e.target.closest('label')) tabs.classList.add('held') })
  }
})()

// help and feedback (support/): sent in the background, the answer shown in place; without the script the licence
// server's own page answers
;(() => {
  for (const form of document.querySelectorAll('form.contact-form')) {
    const answer = form.querySelector('.contact-answer')
    const button = form.querySelector('button[type=submit]')
    form.addEventListener('submit', async (e) => {
      e.preventDefault()
      const label = button.textContent
      button.disabled = true
      button.textContent = 'Sending…'
      const body = new URLSearchParams(new FormData(form))
      body.set('via', 'site')
      let a = null
      try {
        a = await (await fetch(form.action, { method: 'POST', body, mode: 'cors', credentials: 'omit' })).json()
      } catch {
        button.disabled = false
        button.textContent = label
        HTMLFormElement.prototype.submit.call(form) // the plain way
        return
      }
      button.disabled = false
      button.textContent = label
      answer.hidden = false
      answer.textContent = a?.message || 'Something went wrong. Please try again.'
      answer.classList.toggle('ok', a?.state === 'sent')
      if (a?.state === 'sent') { form.reset(); form.classList.add('done') }
    })
  }
})()

// the hero's screens: a strip that snaps (it can be swiped without this script); the script adds the tabs' progress,
// moves on when a tab's line is full, and stops for good once the reader picks a screen
;(() => {
  for (const car of document.querySelectorAll('[data-carousel]')) {
    const track = car.querySelector('.car-track')
    const slides = [...track.children]
    const tabs = [...car.querySelectorAll('[data-go]')]
    const title = car.querySelector('[data-car-title]')
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    let at = 0
    let lock = 0
    car.classList.add('js')
    if (!still) car.classList.add('auto')
    const mark = (i) => {
      at = i
      tabs.forEach((t, k) => { t.setAttribute('aria-selected', String(k === i)); t.classList.toggle('on', k === i); t.tabIndex = k === i ? 0 : -1 })
      if (title) title.textContent = slides[i].dataset.title || ''
      const tab = tabs[i]
      const strip = tab.parentElement
      if (strip.scrollWidth > strip.clientWidth) strip.scrollTo({ left: tab.offsetLeft - (strip.clientWidth - tab.offsetWidth) / 2, behavior: still ? 'auto' : 'smooth' })
    }
    const go = (i) => {
      i = (i + slides.length) % slides.length
      lock = Date.now() + 900
      mark(i)
      track.scrollTo({ left: slides[i].offsetLeft, behavior: still ? 'auto' : 'smooth' })
    }
    const hold = () => car.classList.add('held')
    tabs.forEach((t, k) => t.addEventListener('click', () => { hold(); go(k) }))
    car.querySelector('.car-nav.prev').addEventListener('click', () => { hold(); go(at - 1) })
    car.querySelector('.car-nav.next').addEventListener('click', () => { hold(); go(at + 1) })
    car.querySelector('.car-tabs').addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
      e.preventDefault(); hold(); go(at + (e.key === 'ArrowRight' ? 1 : -1)); tabs[at].focus()
    })
    track.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); hold(); go(at + (e.key === 'ArrowRight' ? 1 : -1)) }
    })
    track.addEventListener('pointerdown', hold)
    track.addEventListener('wheel', (e) => { if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) hold() }, { passive: true })
    // a swipe: the slide that is mostly in view becomes the chosen one
    const seen = new IntersectionObserver((entries) => {
      if (Date.now() < lock) return
      for (const e of entries) if (e.isIntersecting) mark(slides.indexOf(e.target))
    }, { root: track, threshold: 0.6 })
    for (const s of slides) seen.observe(s)
    // the progress line runs only while the screens are on screen
    new IntersectionObserver(([e]) => car.classList.toggle('run', e.isIntersecting), { threshold: 0.35 }).observe(car)
    car.addEventListener('animationend', (e) => {
      if (e.animationName !== 'car-progress' || car.classList.contains('held')) return
      go(at + 1)
    })
    mark(0)
  }
})()

// the founding-price bar at the foot of the screen: shown between the first screen and the editions, until hidden
;(() => {
  const bar = document.querySelector('[data-nudge]')
  const hero = document.querySelector('.demo-band') || document.querySelector('.hero')
  const editions = document.querySelector('#editions')
  if (!bar || !hero || !('IntersectionObserver' in window)) return
  try { if (sessionStorage.getItem('nudge-off')) { bar.remove(); return } } catch {}
  let pastHero = false
  let inEditions = false
  const end = document.querySelector('.closing')
  let atEnd = false
  const update = () => { bar.hidden = !(pastHero && !inEditions && !atEnd) }
  new IntersectionObserver(([e]) => { pastHero = !e.isIntersecting && e.boundingClientRect.top < 0; update() }).observe(hero)
  if (editions) new IntersectionObserver(([e]) => { inEditions = e.isIntersecting; update() }, { threshold: 0.05 }).observe(editions)
  if (end) new IntersectionObserver(([e]) => { atEnd = e.isIntersecting; update() }).observe(end)
  bar.querySelector('.nudge-x').addEventListener('click', () => { bar.remove(); try { sessionStorage.setItem('nudge-off', '1') } catch {} })
})()
