/* PA Studio webinar cartoons: the cast and the rig, shared by the three films.
   Flat SVG people (round heads, simple bodies, thin ink line). Each person is drawn in a 400 x 720 box;
   Cast.mount() fills every [data-person] slot before the timelines are built, so every frame is a function of time. */
(function () {
  const K = '#141A2E'
  const line = `stroke="${K}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"`

  const PEOPLE = {
    // the shop owner: glasses, moustache, saffron kurta, ochre vest
    owner: { skin: '#C98A5E', hair: '#3B3A44', top: '#C8791B', vest: '#9A5A12', pants: '#3A415A', glasses: true, moustache: true, hair_style: 'short' },
    // the helper: braid, bindi, slate kurta, soft dupatta
    helper: { skin: '#B5764E', hair: '#1E2233', top: '#5E6E93', sash: '#F1B24A', pants: '#E3D9C6', bindi: true, hair_style: 'braid' },
    // the customer: grey bun, ochre sari, cloth bag
    customer: { skin: '#A86B45', hair: '#8E8C94', top: '#9A5A12', sash: '#E3D9C6', pants: '#9A5A12', hair_style: 'bun', bag: true }
  }

  function person(kind) {
    const o = PEOPLE[kind]
    const hair = {
      short: `<path d="M110 170 Q108 92 200 84 Q292 92 290 170 Q276 128 236 122 Q200 136 160 122 Q122 130 110 170Z" fill="${o.hair}" ${line}/>`,
      braid: `<path d="M106 182 Q100 86 200 80 Q300 86 294 182 Q282 128 250 112 Q206 140 150 116 Q116 136 106 182Z" fill="${o.hair}" ${line}/>`,
      bun: `<circle cx="200" cy="78" r="38" fill="${o.hair}" ${line}/><path d="M108 176 Q104 96 200 90 Q296 96 292 176 Q280 128 200 120 Q120 128 108 176Z" fill="${o.hair}" ${line}/>`
    }[o.hair_style]
    const braid = o.hair_style === 'braid'
      ? `<path d="M272 170 Q300 260 286 380 Q280 420 292 452" fill="none" stroke="${K}" stroke-width="34" stroke-linecap="round"/>
         <path d="M272 170 Q300 260 286 380 Q280 420 292 452" fill="none" stroke="${o.hair}" stroke-width="24" stroke-linecap="round"/>
         <circle cx="293" cy="462" r="12" fill="${o.sash}" ${line}/>` : ''
    const arm = (cls, sx, sy, hx, hy) => `
      <g class="arm ${cls}">
        <path d="M${sx} ${sy} L${hx} ${hy}" stroke="${K}" stroke-width="54" stroke-linecap="round"/>
        <path d="M${sx} ${sy} L${hx} ${hy}" stroke="${o.top}" stroke-width="44" stroke-linecap="round"/>
        ${cls === 'arm-b' ? `<g class="handset" opacity="0"><rect x="${hx - 22}" y="${hy - 10}" width="38" height="66" rx="9" fill="${K}"/><rect x="${hx - 16}" y="${hy - 2}" width="26" height="44" rx="4" fill="#F1B24A"/></g>` : ''}
        <circle cx="${hx}" cy="${hy + 14}" r="21" fill="${o.skin}" ${line}/>
      </g>`
    const legs = `
      <g class="leg leg-a"><path d="M168 540 L164 688" stroke="${K}" stroke-width="44" stroke-linecap="round"/><path d="M168 540 L164 688" stroke="${o.pants}" stroke-width="34" stroke-linecap="round"/><ellipse cx="152" cy="700" rx="30" ry="13" fill="${K}"/></g>
      <g class="leg leg-b"><path d="M232 540 L236 688" stroke="${K}" stroke-width="44" stroke-linecap="round"/><path d="M232 540 L236 688" stroke="${o.pants}" stroke-width="34" stroke-linecap="round"/><ellipse cx="248" cy="700" rx="30" ry="13" fill="${K}"/></g>`
    const torso = `<path d="M128 336 Q124 292 200 290 Q276 292 272 336 L296 566 Q200 590 104 566 Z" fill="${o.top}" ${line}/>`
    const vest = o.vest ? `<path d="M140 316 Q150 300 178 296 L190 420 L180 560 Q140 560 118 552 Z" fill="${o.vest}" ${line}/><path d="M260 316 Q250 300 222 296 L210 420 L220 560 Q260 560 282 552 Z" fill="${o.vest}" ${line}/>` : ''
    const placket = `<path d="M200 296 L200 372" ${line} fill="none"/><circle cx="200" cy="330" r="4" fill="${K}"/><circle cx="200" cy="354" r="4" fill="${K}"/>`
    const sash = o.sash && !o.bag ? `<path d="M132 318 Q190 390 288 520 L296 562 L270 566 Q210 450 128 352 Z" fill="${o.sash}" ${line}/>` : ''
    const sari = o.bag ? `<path d="M130 320 Q200 420 300 500 L296 566 Q250 470 126 360Z" fill="${o.sash}" ${line}/>` : ''
    const bag = o.bag ? `<g class="bag"><path d="M58 520 Q60 460 100 462 Q140 460 142 520" fill="none" ${line}/><path d="M40 516 L160 516 L150 620 Q100 636 50 620 Z" fill="${o.sash}" ${line}/></g>` : ''
    const face = `
      <g class="head">
        <rect x="182" y="250" width="36" height="52" fill="${o.skin}" ${line}/>
        <circle cx="112" cy="188" r="20" fill="${o.skin}" ${line}/><circle cx="288" cy="188" r="20" fill="${o.skin}" ${line}/>
        <circle cx="200" cy="180" r="92" fill="${o.skin}" ${line}/>
        ${hair}
        <circle cx="146" cy="214" r="14" fill="#C8791B" opacity=".22"/><circle cx="254" cy="214" r="14" fill="#C8791B" opacity=".22"/>
        <g class="eyes">
          <g class="eye eye-a"><ellipse cx="165" cy="182" rx="10" ry="13" fill="${K}"/><circle cx="168" cy="177" r="3.4" fill="#FCFAF5"/></g>
          <g class="eye eye-b"><ellipse cx="235" cy="182" rx="10" ry="13" fill="${K}"/><circle cx="238" cy="177" r="3.4" fill="#FCFAF5"/></g>
        </g>
        ${o.glasses ? `<g fill="none" ${line} stroke-width="4"><circle cx="165" cy="182" r="27"/><circle cx="235" cy="182" r="27"/><path d="M192 180 Q200 174 208 180"/></g>` : ''}
        <g class="brows">
          <path class="brow brow-a" d="M146 ${o.glasses ? 140 : 152} Q164 ${o.glasses ? 132 : 144} 182 ${o.glasses ? 140 : 152}" fill="none" stroke="${K}" stroke-width="7" stroke-linecap="round"/>
          <path class="brow brow-b" d="M218 ${o.glasses ? 140 : 152} Q236 ${o.glasses ? 132 : 144} 254 ${o.glasses ? 140 : 152}" fill="none" stroke="${K}" stroke-width="7" stroke-linecap="round"/>
        </g>
        <path d="M200 192 Q194 212 202 216" fill="none" ${line} stroke-width="4"/>
        ${o.bindi ? `<circle cx="200" cy="134" r="6" fill="#C8791B"/>` : ''}
        <g class="mouth">
          <path class="m m-smile" d="M176 238 Q200 258 224 238" fill="none" ${line}/>
          <path class="m m-grin" d="M172 234 Q200 236 228 234 Q224 268 200 268 Q176 268 172 234Z" fill="${K}" ${line}/>
          <path class="m m-flat" d="M182 246 L218 246" fill="none" ${line}/>
          <ellipse class="m m-o" cx="200" cy="248" rx="13" ry="17" fill="${K}"/>
          <path class="m m-frown" d="M180 254 Q200 236 220 254" fill="none" ${line}/>
          <path class="m m-wobble" d="M178 250 Q189 240 200 250 Q211 260 222 248" fill="none" ${line}/>
        </g>
        ${o.moustache ? `<path d="M164 230 Q182 214 200 224 Q218 214 236 230 Q218 238 200 230 Q182 238 164 230Z" fill="${o.hair}" ${line} stroke-width="4"/>` : ''}
      </g>`
    return `<svg class="person ${kind}" viewBox="0 0 400 720" overflow="visible" xmlns="http://www.w3.org/2000/svg">
      <g class="body-g">${braid}${legs}${bag}${arm('arm-b', 272, 330, 300, 466)}${torso}${vest}${placket}${sash}${sari}${arm('arm-a', 128, 330, 100, 466)}${face}</g></svg>`
  }

  // shoulders, hips, neck and feet in the 400 x 720 box: the pivots the rig turns things around
  const PIV = { a: '128 330', b: '272 330', head: '200 296', body: '200 700', legA: '168 540', legB: '232 540' }
  const MOOD = {
    // brows: [y, rotA, rotB]   eyes: scale   mouth
    neutral: { brows: [0, 0, 0], eyes: 1, mouth: 'flat' },
    smile: { brows: [0, 0, 0], eyes: 1, mouth: 'smile' },
    happy: { brows: [-8, -4, 4], eyes: 1, mouth: 'grin' },
    shock: { brows: [-18, 0, 0], eyes: 1.35, mouth: 'o' },
    puzzled: { brows: [-6, -14, 0], eyes: 1.1, mouth: 'wobble' },
    worried: { brows: [-6, -14, 14], eyes: 1, mouth: 'wobble' },
    sad: { brows: [-2, -16, 16], eyes: 0.9, mouth: 'frown' },
    cross: { brows: [6, 14, -14], eyes: 1, mouth: 'frown' }
  }

  function Rig(tl, root) {
    const q = (s) => root.querySelector(s)
    const qa = (s) => root.querySelectorAll(s)
    gsap.set(q('.arm-a'), { svgOrigin: PIV.a }); gsap.set(q('.arm-b'), { svgOrigin: PIV.b })
    gsap.set(q('.head'), { svgOrigin: PIV.head }); gsap.set(q('.body-g'), { svgOrigin: PIV.body })
    gsap.set(q('.leg-a'), { svgOrigin: PIV.legA }); gsap.set(q('.leg-b'), { svgOrigin: PIV.legB })
    gsap.set(qa('.eye'), { transformOrigin: '50% 50%' })
    gsap.set(q('.brow-a'), { svgOrigin: '164 140' }); gsap.set(q('.brow-b'), { svgOrigin: '236 140' })
    gsap.set(qa('.m'), { opacity: 0 }); gsap.set(q('.m-flat'), { opacity: 1 })
    const r = {}
    r.el = root
    r.face = (t, mood, d = 0.22) => {
      const m = MOOD[mood]
      tl.set(qa('.m'), { opacity: 0 }, t + 0.06); tl.set(q('.m-' + m.mouth), { opacity: 1 }, t + 0.06)
      tl.to(q('.brows'), { y: m.brows[0], duration: d, ease: 'back.out(2)' }, t)
      tl.to(q('.brow-a'), { rotation: m.brows[1], duration: d, ease: 'back.out(2)' }, t)
      tl.to(q('.brow-b'), { rotation: m.brows[2], duration: d, ease: 'back.out(2)' }, t)
      tl.to(qa('.eye'), { scale: m.eyes, duration: d, ease: 'back.out(3)' }, t)
      return r
    }
    // a take: anticipation squash, the new face, an overshoot, a settle
    r.take = (t, mood, big = 1) => {
      const b = q('.body-g')
      tl.to(b, { scaleY: 1 - 0.05 * big, scaleX: 1 + 0.03 * big, duration: 0.1, ease: 'power2.in' }, t - 0.1)
      tl.to(b, { scaleY: 1 + 0.05 * big, scaleX: 1 - 0.025 * big, duration: 0.14, ease: 'power2.out' }, t)
      tl.to(b, { scaleY: 1, scaleX: 1, duration: 0.5, ease: 'elastic.out(1, 0.45)' }, t + 0.14)
      r.face(t, mood, 0.25)
      return r
    }
    r.blink = (t) => {
      tl.to(qa('.eye'), { scaleY: 0.1, duration: 0.06, ease: 'power1.in' }, t)
      tl.to(qa('.eye'), { scaleY: 1, duration: 0.09, ease: 'power1.out' }, t + 0.07)
      return r
    }
    r.blinks = (...ts) => { ts.forEach((t) => r.blink(t)); return r }
    r.look = (t, dx, dy = 0, d = 0.25) => { tl.to(q('.eyes'), { x: dx, y: dy, duration: d, ease: 'power2.out' }, t); return r }
    r.tilt = (t, deg, d = 0.35, ease = 'power2.inOut') => { tl.to(q('.head'), { rotation: deg, duration: d, ease }, t); return r }
    r.nod = (t, n = 2) => {
      tl.to(q('.head'), { y: 8, rotation: '+=0', duration: 0.12, ease: 'power1.inOut', yoyo: true, repeat: n * 2 - 1 }, t)
      return r
    }
    r.shake = (t, n = 2) => {
      tl.to(q('.head'), { rotation: 7, duration: 0.11, ease: 'sine.inOut' }, t)
      tl.to(q('.head'), { rotation: -7, duration: 0.22, ease: 'sine.inOut', yoyo: true, repeat: n * 2 - 1 }, t + 0.11)
      tl.to(q('.head'), { rotation: 0, duration: 0.12, ease: 'sine.out' }, t + 0.11 + 0.22 * n * 2)
      return r
    }
    r.arm = (t, side, deg, d = 0.35, ease = 'back.out(1.6)') => { tl.to(q('.arm-' + side), { rotation: deg, duration: d, ease }, t); return r }
    // typing: small quick taps of one or both hands, from wherever the arms already are
    r.type = (t, dur, sides = ['b']) => {
      sides.forEach((s, i) => {
        const n = Math.max(1, Math.round(dur / 0.16))
        tl.to(q('.arm-' + s), { rotation: '+=6', duration: 0.08, ease: 'sine.inOut', yoyo: true, repeat: n * 2 - 1 }, t + i * 0.07)
      })
      return r
    }
    r.shrug = (t, hold = 1.2) => {
      r.arm(t, 'a', 62, 0.3).arm(t + 0.04, 'b', -62, 0.3)
      tl.to(q('.head'), { rotation: -8, y: 6, duration: 0.3, ease: 'back.out(2)' }, t)
      r.arm(t + hold, 'a', 0, 0.4, 'power2.inOut').arm(t + hold + 0.05, 'b', 0, 0.4, 'power2.inOut')
      tl.to(q('.head'), { rotation: 0, y: 0, duration: 0.4, ease: 'power2.inOut' }, t + hold)
      return r
    }
    // breathing: a slow rise and fall while the character holds still (finite repeats only)
    r.breathe = (t0, t1, amt = 0.012) => {
      const n = Math.max(1, Math.floor((t1 - t0) / 1.8))
      tl.to(q('.body-g'), { scaleY: 1 + amt, duration: 0.9, ease: 'sine.inOut', yoyo: true, repeat: n * 2 - 1 }, t0)
      return r
    }
    // walking: the slot moves, the body bobs, the legs swing
    r.walk = (t, dx, d, slot = root) => {
      const steps = Math.max(2, Math.round(d / 0.3))
      tl.to(slot, { x: '+=' + dx, duration: d, ease: 'none' }, t)
      tl.to(q('.body-g'), { y: -10, duration: d / steps / 2, ease: 'sine.out', yoyo: true, repeat: steps * 2 - 1 }, t)
      tl.to(q('.leg-a'), { rotation: 14, duration: d / steps, ease: 'sine.inOut', yoyo: true, repeat: steps - 1 }, t)
      tl.to(q('.leg-b'), { rotation: -14, duration: d / steps, ease: 'sine.inOut', yoyo: true, repeat: steps - 1 }, t)
      tl.to(root.querySelectorAll('.leg'), { rotation: 0, duration: 0.15 }, t + d)
      return r
    }
    r.hop = (t, h = 26, slot = root) => {
      tl.to(slot, { y: -h, duration: 0.16, ease: 'power2.out' }, t)
      tl.to(slot, { y: 0, duration: 0.2, ease: 'bounce.out' }, t + 0.16)
      return r
    }
    return r
  }

  // a jute sack, tied at the neck, with its label stencilled on
  function sack(label = '') {
    return `<svg viewBox="0 0 200 240" xmlns="http://www.w3.org/2000/svg" overflow="visible" style="width:100%;height:100%">
      <path d="M58 52 Q22 70 18 150 Q14 222 100 228 Q186 222 182 150 Q178 70 142 52 Z" fill="#E3D9C6" ${line}/>
      <path d="M62 52 Q100 66 138 52 L148 22 Q100 36 52 22 Z" fill="#D8CBB2" ${line}/>
      <path d="M60 56 Q100 70 140 56" fill="none" stroke="#9A5A12" stroke-width="8" stroke-linecap="round"/>
      <path d="M40 112 Q100 124 160 112 M40 190 Q100 202 160 190" fill="none" stroke="#C8B89A" stroke-width="4"/>
      ${label ? `<text x="100" y="166" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="44" font-weight="750" fill="#9A5A12" letter-spacing="2">${label}</text>` : ''}
    </svg>`
  }

  window.Cast = {
    person,
    sack,
    Rig,
    // fill every <div data-person="owner|helper|customer"> with its drawing; flip with data-flip
    mount() {
      document.querySelectorAll('[data-person]').forEach((el) => {
        el.innerHTML = person(el.dataset.person)
        if (el.dataset.flip) el.querySelector('svg').style.transform = 'scaleX(-1)'
      })
      document.querySelectorAll('[data-sack]').forEach((el) => { el.innerHTML = sack(el.dataset.sack) })
    }
  }
})()
