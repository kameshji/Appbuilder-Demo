/**
 * PA Studio's bottom bar below 640 px (docs/plan/pa-phone-ui-redesign.md): Today, Apps, the Striker, Community, Tasks.
 *
 * - The chosen tab has a soft pill under it that slides to the next one (transform only); its icon lifts a little.
 * - The Striker (our carrom-striker mark) rests raised in a cradle in the middle of the bar.
 *   Tap: the Chat (assistant). Long-press: an arc of quick actions opens above it. Keep the finger down and drag: the
 *   action in that direction lights up (a haptic tick when it changes); letting go runs it. Letting go near the Striker
 *   keeps the arc open to tap an action; the scrim, Escape or Back closes it. Keyboard: Enter or Space opens the chat,
 *   Shift+F10 or the menu key opens the arc, the arrows move along it, Enter runs.
 * - Reduced motion: nothing slides or grows; things simply appear.
 * - With the keyboard up on a touch screen (a text field has the focus) the bar steps away, so composers sit on it.
 * The rules (which tab, the arc's angles, which action a finger points at) are in phoneBar.ts.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { ClipboardList, Home, LayoutGrid, ListChecks, ListPlus, NotebookPen, ReceiptText, Sparkles, UsersRound, type LucideIcon } from 'lucide-react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { go } from '@/router'
import { cn } from '@/lib/utils'
import { usePlatform } from '@/platform'
import { useReducedMotion } from '@/platform/preferences'
import { QUICK_ACTION_EVENT, phoneHaptic } from '@/phone/app-bridge'
import { useBackClose } from '@/phone/back'
import { errMsg, useToast } from '../kit'
import { runQuickAction } from '../quick/actions'
import { useWorkspace } from '../workspace'
import { PaStudioIcon } from './PaStudioIcon'
import { useOnPhone } from './useOnPhone'
import { fetchConversations } from './communityApi'
import { totalUnread } from './communityChat'
import {
  ARC_RADIUS, DRAG_OPENS_PX, LONG_PRESS_MS, NO_BAR, PHONE_TABS, arcActions, arcAngles, arcPoint, columnOf, phoneTabIndex, pickAction, stepAction, strikerLit,
  type ArcActionId, type PhoneTabKey,
} from './phoneBar'

/* ------------------------------------------------------------------ when the bar shows */

const PHONE_QUERY = '(max-width: 639.98px)'
function subscribePhone(cb: () => void) {
  const m = window.matchMedia(PHONE_QUERY)
  m.addEventListener('change', cb)
  return () => m.removeEventListener('change', cb)
}
/** below 640 px: the phone layout of PA Studio */
export const usePhoneWidth = (): boolean => useSyncExternalStore(subscribePhone, () => window.matchMedia(PHONE_QUERY).matches, () => false)

/** the unread messages of the community, told by the Community page while it is open and read now and then by the bar */
export const useCommunityUnread = create<{ n: number; set(n: number): void }>((set) => ({ n: 0, set: (n) => set({ n }) }))

const TEXT_FIELD = 'textarea, [contenteditable=""], [contenteditable="true"], input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=range]):not([type=file]):not([type=color])'
/** a text field has the focus on a touch screen: its keyboard is up */
function useKeyboardUp(): boolean {
  const [up, setUp] = useState(false)
  useEffect(() => {
    if (!window.matchMedia('(pointer: coarse)').matches) return
    const look = () => { const el = document.activeElement; setUp(!!el && el instanceof HTMLElement && el.matches(TEXT_FIELD)) }
    const later = () => { window.setTimeout(look, 0) }
    document.addEventListener('focusin', look)
    document.addEventListener('focusout', later)
    return () => { document.removeEventListener('focusin', look); document.removeEventListener('focusout', later) }
  }, [])
  return up
}

/* ------------------------------------------------------------------ the arc's actions */

const ARC: Record<ArcActionId, { label: string; icon: LucideIcon }> = {
  'new-task': { label: 'New task', icon: ListPlus },
  'new-note': { label: 'New note', icon: NotebookPen },
  'new-bill': { label: 'New bill', icon: ReceiptText },
  'go-clipboard': { label: 'Clipboard', icon: ClipboardList },
  'go-community': { label: 'Message', icon: UsersRound },
  ask: { label: 'Ask', icon: Sparkles },
}
const TAB_ICON: Record<PhoneTabKey, LucideIcon> = { home: Home, apps: LayoutGrid, community: UsersRound, tasks: ListChecks }

async function runArc(id: ArcActionId, fail: (e: unknown) => void): Promise<void> {
  if (id === 'ask') return go({ page: 'u', id: 'assistant' })
  if (id === 'new-bill') { location.hash = '#u-business?tab=bills&new=1'; return }
  return runQuickAction(id, fail)
}

/* ------------------------------------------------------------------ the bar */

export function PhoneNav({ active, routePage, routeId }: { active: string; routePage: string; routeId?: string }) {
  const phone = usePhoneWidth()
  const tabs = useWorkspace((s) => s.tabs)
  const keyboard = useKeyboardUp()
  const reduced = useReducedMotion()
  const unread = useCommunityUnread((s) => s.n)
  const setUnread = useCommunityUnread((s) => s.set)
  const signedIn = usePlatform((s) => !!s.currentUserId)
  const appOpen = routePage === 'u' && !!routeId && tabs.includes(routeId)
  const shown = phone && signedIn && !NO_BAR.has(routePage)
  const { toast: say } = useToast()

  // a quick action tapped on the Striker knob over other apps (the phone app opens PA Studio and hands it over)
  useEffect(() => {
    const run = (e: Event) => {
      const id = (e as CustomEvent<unknown>).detail
      if (typeof id === 'string' && id in ARC) void runArc(id as ArcActionId, (err) => say(errMsg(err), 'error'))
    }
    window.addEventListener(QUICK_ACTION_EVENT, run)
    return () => window.removeEventListener(QUICK_ACTION_EVENT, run)
  }, [say])

  // the unread count of the community, read every 30 s while the bar is shown (the computer's own server answers from memory)
  useEffect(() => {
    if (!shown) return
    let alive = true
    const look = () => { fetchConversations().then((r) => { if (alive) setUnread(totalUnread(r.conversations)) }, () => {}) }
    look()
    const t = window.setInterval(look, 30_000)
    return () => { alive = false; window.clearInterval(t) }
  }, [shown, setUnread])

  if (!shown) return null
  const lit = phoneTabIndex(active, appOpen)
  // the pill: one fifth of the bar, moved a column at a time
  const pill: CSSProperties = { transform: `translateX(${(lit < 0 ? 0 : columnOf(lit)) * 100}%)` }
  return (
    <nav
      aria-label="Bottom" data-testid="phone-nav" data-keyboard={keyboard ? '' : undefined}
      className={cn('pa-phone-nav relative z-[60] shrink-0 border-t border-border bg-background/92 pb-[env(safe-area-inset-bottom)] backdrop-blur-md sm:hidden', keyboard && 'hidden')}
    >
      <div className="relative grid h-[60px] grid-cols-5">
        {/* the chosen tab's pill, sliding under the tabs */}
        <div aria-hidden className={cn('pointer-events-none absolute inset-y-0 left-0 w-1/5', !reduced && 'transition-transform duration-[420ms] ease-fluid')} style={pill} data-testid="phone-nav-pill" data-at={lit}>
          <span className={cn('absolute left-1/2 top-[7px] h-8 w-14 -translate-x-1/2 rounded-full bg-primary/12 dark:bg-primary/22', !reduced && 'transition-opacity duration-300', lit < 0 ? 'opacity-0' : 'opacity-100')} />
        </div>
        {PHONE_TABS.map((t, i) => {
          const on = i === lit
          const Icon = TAB_ICON[t.key]
          const count = t.key === 'community' ? unread : 0
          return (
            <button
              key={t.key} type="button" onClick={() => go(t.route)} aria-current={on ? 'page' : undefined} data-testid={`phone-nav-${t.key}`}
              style={{ gridColumn: columnOf(i) + 1, gridRow: 1 }}
              className="relative flex flex-col items-center justify-start gap-1 pt-[11px] text-[11px] outline-none focus-visible:[&>span:first-child]:ring-2 focus-visible:[&>span:first-child]:ring-ring/50"
            >
              <span className="relative grid h-[26px] w-14 place-items-center rounded-full">
                <Icon className={cn('size-[22px]', !reduced && 'transition-[transform,color] duration-300 ease-fluid', on ? '-translate-y-px text-primary' : 'text-muted-foreground')} strokeWidth={on ? 2.1 : 1.8} aria-hidden />
                {count > 0 && <span className="absolute right-2.5 top-0 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] font-semibold leading-4 text-primary-foreground ring-2 ring-background tabular-nums" data-testid="phone-nav-community-count">{count > 99 ? '99+' : count}</span>}
              </span>
              <span className={cn('leading-none', !reduced && 'transition-colors duration-300', on ? 'font-medium text-foreground' : 'text-muted-foreground')}>{t.label}</span>
              {count > 0 && <span className="sr-only">, {count} unread</span>}
            </button>
          )
        })}
        <div style={{ gridColumn: 3, gridRow: 1 }} className="relative flex justify-center">
          <Striker lit={strikerLit(active)} reduced={reduced} />
        </div>
      </div>
    </nav>
  )
}

/* ------------------------------------------------------------------ the Striker and its arc */

function Striker({ lit, reduced }: { lit: boolean; reduced: boolean }) {
  const onPhone = useOnPhone()
  const { toast } = useToast()
  const actions = arcActions(onPhone)
  const btn = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [hot, setHot] = useState(-1)
  const [center, setCenter] = useState<{ x: number; y: number } | null>(null)
  const press = useRef<{ id: number; x: number; y: number; timer: number; opened: boolean; hot: number } | null>(null)

  const close = useCallback(() => { setOpen(false); setHot(-1) }, [])
  useBackClose(open, close)
  const measure = () => { const r = btn.current?.getBoundingClientRect(); if (r) setCenter({ x: r.left + r.width / 2, y: r.top + r.height / 2 }) }
  const openArc = () => { measure(); setOpen(true); setHot(-1); phoneHaptic('open') }
  const run = (i: number) => {
    const id = actions[i]
    close()
    if (!id) return
    phoneHaptic('run')
    void runArc(id, (e) => toast(errMsg(e), 'error'))
  }
  const choose = (i: number) => {
    if (press.current) press.current.hot = i
    setHot((was) => { if (was !== i && i >= 0) phoneHaptic('tick'); return i })
  }

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return
    btn.current?.setPointerCapture(e.pointerId)
    const timer = window.setTimeout(() => { if (press.current) { press.current.opened = true; openArc() } }, LONG_PRESS_MS)
    press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, timer, opened: false, hot: -1 }
  }
  const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const p = press.current
    if (!p || p.id !== e.pointerId) return
    if (!p.opened) {
      // a press that sets off in a direction opens the arc at once
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG_OPENS_PX) return
      window.clearTimeout(p.timer)
      p.opened = true
      openArc()
    }
    const r = btn.current?.getBoundingClientRect()
    if (!r) return
    choose(pickAction(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2), actions.length))
  }
  const onPointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    const p = press.current
    if (!p || p.id !== e.pointerId) return
    window.clearTimeout(p.timer)
    press.current = null
    if (!p.opened) { go({ page: 'u', id: 'assistant' }); return }
    // let go on an action: it runs; near the Striker: the arc stays open to tap one
    if (p.hot >= 0) run(p.hot)
  }
  const onPointerCancel = () => { const p = press.current; if (p) window.clearTimeout(p.timer); press.current = null }
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (open) {
      if (e.key === 'Escape') { e.preventDefault(); close(); return }
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (hot >= 0) run(hot); return }
      if (e.key.startsWith('Arrow')) { e.preventDefault(); choose(stepAction(hot, e.key, actions.length)); return }
      return
    }
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) { e.preventDefault(); openArc(); return }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go({ page: 'u', id: 'assistant' }) }
  }

  return (
    <>
      {/* the cradle: a round cut into the bar's top edge, the Striker sits in it, raised */}
      <span aria-hidden className="pa-cradle pointer-events-none absolute -top-[22px] left-1/2 size-[68px] -translate-x-1/2 rounded-full" />
      <button
        ref={btn} type="button" data-testid="phone-nav-striker" data-open={open ? '' : undefined} data-lit={lit ? '' : undefined}
        aria-label="Chat with the assistant" aria-haspopup="menu" aria-expanded={open}
        aria-describedby="phone-nav-striker-hint"
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel}
        onContextMenu={(e) => e.preventDefault()} onKeyDown={onKeyDown}
        className={cn(
          'pa-striker-btn absolute -top-4 left-1/2 z-10 grid size-14 -translate-x-1/2 touch-none select-none place-items-center rounded-full outline-none [-webkit-touch-callout:none]',
          'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
          !reduced && 'transition-transform duration-300 ease-fluid active:scale-95',
          open && !reduced && 'scale-[0.92]',
        )}
      >
        <PaStudioIcon round className={cn('size-full rounded-full shadow-[0_8px_22px_-8px_oklch(0.4_0.2_280/0.7)]', lit && 'ring-2 ring-primary/40 ring-offset-2 ring-offset-background')} />
      </button>
      <span id="phone-nav-striker-hint" className="sr-only">Hold for quick actions, then slide to one and let go.</span>
      {/* on the body: the bar's blur would make it the box of anything fixed inside it */}
      {open && center && createPortal(<Arc actions={actions} hot={hot} center={center} reduced={reduced} onRun={run} onHover={choose} onClose={close} />, document.body)}
    </>
  )
}

function Arc({ actions, hot, center, reduced, onRun, onHover, onClose }: { actions: ArcActionId[]; hot: number; center: { x: number; y: number }; reduced: boolean; onRun(i: number): void; onHover(i: number): void; onClose(): void }) {
  // appear: the actions grow out of the Striker on the next frame
  const [shown, setShown] = useState(reduced)
  useEffect(() => { if (reduced) return; const f = requestAnimationFrame(() => setShown(true)); return () => cancelAnimationFrame(f) }, [reduced])
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const angles = arcAngles(actions.length)
  return (
    <div className="fixed inset-0 z-[320]" data-testid="phone-nav-arc">
      <button type="button" aria-label="Close quick actions" tabIndex={-1} onClick={onClose} className={cn('absolute inset-0 cursor-default bg-background/55 backdrop-blur-[3px]', !reduced && 'transition-opacity duration-300', shown ? 'opacity-100' : 'opacity-0')} data-testid="phone-nav-arc-scrim" />
      {/* a quiet half ring behind the actions */}
      <span aria-hidden className={cn('pointer-events-none absolute rounded-full border border-primary/15 bg-primary/[0.04]', !reduced && 'transition-[opacity,transform] duration-[420ms] ease-fluid', shown ? 'scale-100 opacity-100' : 'scale-50 opacity-0')}
        style={{ left: center.x - ARC_RADIUS - 34, top: center.y - ARC_RADIUS - 34, width: (ARC_RADIUS + 34) * 2, height: (ARC_RADIUS + 34) * 2 }} />
      {/* the Striker stays sharp in the middle, above the scrim */}
      <span aria-hidden className="pointer-events-none absolute size-14 -translate-x-1/2 -translate-y-1/2" style={{ left: center.x, top: center.y }}>
        <PaStudioIcon round className="size-full rounded-full shadow-[0_8px_22px_-8px_oklch(0.4_0.2_280/0.7)]" />
      </span>
      <div role="menu" aria-label="Quick actions" className="absolute inset-0 pointer-events-none">
        {actions.map((id, i) => {
          const a = ARC[id]
          const p = arcPoint(angles[i]!)
          const on = i === hot
          return (
            <button
              key={id} type="button" role="menuitem" data-testid={`phone-nav-arc-${id}`} data-hot={on ? '' : undefined}
              onClick={() => onRun(i)} onPointerEnter={() => onHover(i)}
              className={cn('pointer-events-auto absolute flex w-[76px] flex-col items-center gap-1.5 outline-none', !reduced && 'transition-[transform,opacity] duration-[420ms] ease-fluid')}
              style={{ left: center.x, top: center.y, transform: shown ? `translate(${p.x}px, ${p.y}px) translate(-50%, -50%)` : 'translate(-50%, -50%) scale(0.4)', opacity: shown ? 1 : 0, transitionDelay: reduced ? undefined : `${i * 18}ms` }}
            >
              <span className={cn('grid size-12 place-items-center rounded-full border shadow-sm', !reduced && 'transition-[transform,background-color,color,border-color] duration-200 ease-fluid', on ? 'scale-110 border-primary bg-primary text-primary-foreground shadow-[0_8px_20px_-8px_oklch(0.45_0.2_280/0.8)]' : 'border-border bg-card text-foreground')}>
                <a.icon className="size-5" aria-hidden />
              </span>
              <span className={cn('rounded-full px-1.5 text-[11px] leading-4', on ? 'bg-foreground font-medium text-background' : 'text-foreground')}>{a.label}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
