// PA Studio site: blocks rise into view as they are scrolled to, and the app tabs move on by themselves. Nothing
// here is needed to read the page: without this script everything is simply shown at once.
// founding places: the counts come from the licence server; without them each card shows its full number
(() => {
  const cards = document.querySelectorAll('[data-places]')
  const form = document.querySelector('form.reserve-form')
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
    })
    .catch(() => {})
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
