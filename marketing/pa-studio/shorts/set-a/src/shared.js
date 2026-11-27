/* PA Studio shorts, set A: the motion shared by the three videos. Everything is a tween on one paused GSAP timeline,
   so a frame is a pure function of the time. power3.out is cubic-bezier(.25,1,.5,1). */
window.PA = (() => {
  const E = 'power3.out'
  /** lines rise in, one after the other */
  const rise = (tl, sel, at, o = {}) => tl.fromTo(sel, { y: o.y ?? 80, opacity: 0 }, { y: 0, opacity: 1, duration: o.d ?? 0.75, ease: E, stagger: o.s ?? 0.11 }, at)
  /** a scene's words leave upwards */
  const leave = (tl, sel, at, o = {}) => tl.fromTo(sel, { x: 0, y: 0, opacity: 1 }, { x: o.x ?? 0, y: o.y ?? -110, opacity: 0, duration: o.d ?? 0.42, ease: 'power2.in', immediateRender: false }, at)
  /** a screen slides and scales in */
  const slideIn = (tl, sel, at, o = {}) => tl.fromTo(sel, { x: o.x ?? 760, y: o.y ?? 0, scale: o.scale ?? 0.88, opacity: 0 }, { x: 0, y: 0, scale: 1, opacity: 1, duration: o.d ?? 1.05, ease: E }, at)
  /** the hook: on screen in the first frame, settling */
  const hook = (tl, h1, rest) => {
    tl.fromTo(h1, { scale: 1.05, y: 30 }, { scale: 1, y: 0, duration: 1.0, ease: E }, 0)
    if (rest) rise(tl, rest, 0.12, { y: 50, d: 0.6, s: 0.1 })
  }
  /** the background breathes for the whole video */
  const ambient = (tl, dur) => {
    tl.fromTo('#glow-a', { x: 0, y: 0, scale: 1 }, { x: 170, y: 130, scale: 1.18, duration: dur, ease: 'sine.inOut' }, 0)
    tl.fromTo('#glow-b', { x: 0, y: 0, scale: 1 }, { x: -150, y: -170, scale: 1.14, duration: dur, ease: 'sine.inOut' }, 0)
    tl.fromTo('#bigmark', { rotation: -5, x: 50, y: 30 }, { rotation: 5, x: -30, y: -30, duration: dur, ease: 'none' }, 0)
    tl.fromTo('#brand .brand-in', { opacity: 0.4, x: -24 }, { opacity: 1, x: 0, duration: 0.7, ease: E }, 0)
  }
  /** the last scene: words, then the button, then the address; the button breathes once */
  const cta = (tl, at) => {
    rise(tl, '#cta .r', at + 0.05, { s: 0.13 })
    tl.fromTo('#cta .cta-pill', { scale: 1 }, { scale: 1.07, duration: 0.45, ease: 'sine.inOut', yoyo: true, repeat: 3 }, at + 1.7)
  }
  return { E, rise, leave, slideIn, hook, ambient, cta }
})()
