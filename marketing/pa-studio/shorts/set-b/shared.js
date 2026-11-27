/* PA Studio shorts, set B: the shared motion. Every tween sits on one paused GSAP timeline, so a frame is a pure
   function of the time (HyperFrames seeks it frame by frame). power3.out is cubic-bezier(.25,1,.5,1). */
const EO = 'power3.out'

/** lines rise in, one after the other */
function rise(tl, sel, t, o = {}) {
  tl.fromTo(sel, { y: o.y ?? 70, opacity: 0 }, { y: 0, opacity: 1, duration: o.d ?? 0.7, ease: EO, stagger: o.s ?? 0.1 }, t)
}
/** and leave upwards, just before the scene ends */
function leave(tl, sel, t, o = {}) {
  tl.fromTo(sel, { y: 0, opacity: 1 }, { y: o.y ?? -60, opacity: 0, duration: o.d ?? 0.32, ease: 'power2.in', stagger: o.s ?? 0.03, immediateRender: false }, t)
}
/** a screen slides and scales in from the right */
function slideIn(tl, sel, t, o = {}) {
  tl.fromTo(sel, { x: o.x ?? 420, y: o.y ?? 40, scale: o.scale ?? 0.92, opacity: 0 }, { x: 0, y: 0, scale: 1, opacity: 1, duration: o.d ?? 0.95, ease: EO }, t)
}
/** pops (pills, ticks) */
function pop(tl, sel, t, o = {}) {
  tl.fromTo(sel, { scale: 0.6, opacity: 0 }, { scale: 1, opacity: 1, duration: o.d ?? 0.5, ease: 'back.out(2)', stagger: o.s ?? 0.08 }, t)
}
/** the background never stands still: the glows drift for the whole video */
function drift(tl, dur) {
  tl.fromTo('.g1', { x: 0, y: 0, scale: 1 }, { x: 150, y: 190, scale: 1.18, duration: dur, ease: 'sine.inOut' }, 0)
  tl.fromTo('.g2', { x: 0, y: 0, scale: 1 }, { x: -210, y: -170, scale: 1.2, duration: dur, ease: 'sine.inOut' }, 0)
  tl.fromTo('.bigmark', { rotation: -4, scale: 1 }, { rotation: 5, scale: 1.08, duration: dur, ease: 'none' }, 0)
}
/** the last scene: the same on every video (#cta, starting at t) */
function cta(tl, t) {
  rise(tl, '#cta .r', t + 0.05, { s: 0.11 })
  tl.fromTo('#cta .cta-pill', { scale: 1 }, { scale: 1.05, duration: 0.5, ease: 'sine.inOut', yoyo: true, repeat: 3 }, t + 1.2)
  tl.fromTo('#cta .arrow', { x: 0 }, { x: 12, duration: 0.5, ease: 'sine.inOut', yoyo: true, repeat: 3 }, t + 1.2)
}
