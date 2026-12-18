/**
 * The assistant button of PA Studio (mounted once by the Shell): a floating button with the logo, bottom right.
 *
 * - Click: the assistant in a side chat (the Assistant page's own chat, ChatTab of AssistantPage.tsx), on top of the
 *   page you are on. The button again, Esc or the close button closes it.
 * - Hold Alt (HOLD_MS): the button glides to the middle of the window and a ring of quick actions opens around it.
 *   Moving the pointer in a direction (from wherever it is) or the arrow keys highlight an action; letting go of Alt
 *   runs it. Backspace or Delete clears the highlight; letting go with nothing highlighted, Esc or the window losing
 *   focus closes it without running anything. The actions are the person's choice (Settings > Assistant button;
 *   actions.ts).
 *
 * - Drag it anywhere, or flick it: it slides on and bounces off the edges like a carrom striker, and stays where it
 *   stops (useStriker.ts, src/phone/striker.ts). Arrow keys move it, Home puts it back. A drag or a flick never opens
 *   the chat.
 *
 * Where it shows: PA Studio only, signed in (the Shell is drawn after sign-in), on every page of the Shell except the
 * full-window designers (Studio, automation designer, data model, print template designer), whose canvases use the
 * corner and the Alt key themselves, and Settings. Below 640 px the button is not drawn here: the Striker rests in the
 * bottom bar (personal/PhoneNav.tsx), which opens the chat and the quick actions; the side chat stays (the "ask" action).
 *
 * Windows: a tap of Alt is left alone (the window menu keeps working). Once the picker is open, the release of Alt
 * and the arrows are taken (preventDefault), so the menu bar does not get the focus and Alt+Left does not go back.
 * Esc is not offered on screen: with Alt held, Windows takes Alt+Esc itself (the window goes behind the others and
 * the page never sees the Esc; the picker then closes because the window lost focus). Seen with real key presses on
 * 4 Dec 2026. Backspace is not a Windows shortcut with Alt.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { usePlatform } from '@/platform'
import { useReducedMotion } from '@/platform/preferences'
import { useRoute, go } from '@/router'
import { cn } from '@/lib/utils'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { errMsg, useToast } from '../kit'
import { PaStudioIcon } from '../personal/PaStudioIcon'
import { ChatTab, loadAssistantOverview, type Overview } from '../personal/AssistantPage'
import { useAppChat } from '../personal/AppChat'
import { setAiOpen, useAiSplit } from '../personal/AiSplit'
import { useWorkspace } from '../workspace'
import { useOnPhone } from '../personal/useOnPhone'
import { useStriker } from './useStriker'
import { bridgeShape } from './bridge'
import { useAgentWorking } from '../personal/chat/stream'
import { actionById, runQuickAction, useQuick } from './actions'
import { HOLD_IDLE, HOLD_MS, arrowDelta, followAnchor, holdStep, indexFromVector, itemAngle, stepIndex, type HoldEvent, type HoldState } from './logic'

/** pages where the button is not shown: full-window designers and pages outside the Shell */
// pages with no striker at all (an app run on its own, with no menu around it)
const NO_BUTTON = new Set(['run'])
// pages where the striker stays (it is the menu's first item, resting in the island's cradle) but opens no side chat:
// the designers and Settings have their own panes, and the Assistant page is the chat already; a tap there opens the Assistant page
const NO_SIDE_CHAT = new Set(['studio', 'settings', 'chat', 'flow', 'datamodel', 'printtemplate'])

function subscribeWide(cb: () => void) {
  const m = window.matchMedia('(min-width: 768px)')
  m.addEventListener('change', cb)
  return () => m.removeEventListener('change', cb)
}
const useWide = () => useSyncExternalStore(subscribeWide, () => window.matchMedia('(min-width: 768px)').matches, () => true)
function subscribeSm(cb: () => void) {
  const m = window.matchMedia('(min-width: 640px)')
  m.addEventListener('change', cb)
  return () => m.removeEventListener('change', cb)
}
const useSm = () => useSyncExternalStore(subscribeSm, () => window.matchMedia('(min-width: 640px)').matches, () => true)
/** the hint under the button's name (aria-describedby and title) */
const MOVE_HINT = 'Drag to move. Pull from the border to shoot it. Arrow keys move it. Home puts it back.'

export function QuickAssistant() {
  const personal = usePlatform((s) => s.product?.kind === 'personal')
  const userId = usePlatform((s) => s.currentUserId)
  const route = useRoute()
  const onPhone = useOnPhone()
  const wide = useWide()
  const chatOpen = useQuick((s) => s.chatOpen)
  const setChatOpen = useQuick((s) => s.setChatOpen)
  const load = useQuick((s) => s.load)
  useEffect(() => { load(userId || '') }, [load, userId])

  // on the Assistant page the chat is on screen already (full height at every width) and the button would cover its send button
  const onAssistant = route.page === 'u' && 'id' in route && route.id === 'assistant'
  // the same beside an open app with its "Change with AI" chat (AppChat.tsx)
  const appChatOpen = useAppChat((st) => st.open)
  const tabs = useWorkspace((st) => st.tabs)
  const besideApp = appChatOpen && route.page === 'u' && 'id' in route && !!route.id && tabs.includes(route.id)
  // the Build with AI chat open (a builder, or beside a running app): the striker stays in its station in the menu
  // island, lit up as open and joined to the chat by a liquid blob (bridge.ts); a tap closes the chat
  const aiOpen = useAiSplit((st) => st.open && st.hosts > 0)
  const tethered = aiOpen || besideApp
  const shown = personal && !!userId && !NO_BUTTON.has(route.page)
  // a page in the Build with AI layout (AiSplit.tsx) has the chat on its left: the button opens and closes that one
  const aiHere = useAiSplit((st) => st.hosts > 0)
  const sideChat = shown && !NO_SIDE_CHAT.has(route.page) && !onAssistant && !besideApp && !aiHere
  const pickerOn = shown && wide && !onPhone
  // the agent is thinking or writing an answer: the striker spins
  const working = useAgentWorking()
  // leaving for a designer or Settings closes the side chat
  useEffect(() => { if (!sideChat) setChatOpen(false) }, [sideChat, setChatOpen])

  const fab = useRef<HTMLButtonElement>(null)
  const seat = useRef<HTMLDivElement>(null)
  const picker = usePicker(pickerOn, fab)
  const reduced = useReducedMotion()
  const sm = useSm()
  // the button moves like a carrom striker; the open side chat (448 px from 640 px) is taken off the right
  const toggleAi = () => setAiOpen(!useAiSplit.getState().open)
  const striker = useStriker(seat, fab, { active: shown && sm, disabled: picker.open, reduced, tethered, rightTaken: chatOpen && sm ? 448 : 0, onTap: () => { if (aiHere || tethered) toggleAi(); else if (sideChat) setChatOpen(!chatOpen); else if (!onAssistant) go({ page: 'u', id: 'assistant' }) } })

  if (!shown) return null
  // below 640 px the Striker rests in the bottom bar (personal/PhoneNav.tsx); only the side chat stays here
  if (!sm) return <SideChat open={chatOpen} onOpenChange={setChatOpen} fab={fab} />
  return (
    <>
      {/* the seat is moved (transform: translate3d, written by useStriker); the picker moves the button inside it */}
      <div
        ref={seat}
        data-testid="assistant-fab-seat"
        data-fab-seat=""
        data-tethered={tethered ? '' : undefined}
        data-working={working ? '' : undefined}
        className={cn('pointer-events-none', picker.open ? 'z-[310]' : chatOpen ? 'z-[255] max-sm:hidden' : 'z-[230]')}
      >
        {/* open: a slow glow around it says the chat it belongs to is open (index.css) */}
        {(tethered || working) && !picker.open && <span aria-hidden data-fab-live="" data-testid="assistant-fab-live" />}
        {/* the border ring: press it and pull back for a shot (useStriker); wider for a finger (phone.css) */}
        {!picker.open && <span aria-hidden data-fab-ring="" data-testid="assistant-fab-ring" />}
        <button
          ref={fab}
          type="button"
          data-testid="assistant-fab"
          aria-label={tethered ? 'Close the chat' : chatOpen ? 'Close the assistant' : 'Open the assistant'}
          aria-expanded={tethered || chatOpen}
          aria-describedby="assistant-fab-hint"
          title={pickerOn ? `Open the assistant (hold Alt for quick actions). ${MOVE_HINT}` : `Open the assistant. ${MOVE_HINT}`}
          onClick={() => { if (striker.swallowClick()) return; if (aiHere || tethered) toggleAi(); else setChatOpen(!chatOpen) }}
          style={picker.fabStyle}
          className={cn(
            'pointer-events-auto grid size-12 cursor-grab place-items-center rounded-full shadow-lg outline-none active:cursor-grabbing',
            'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
          )}
        >
          <PaStudioIcon round className="size-full" />
        </button>
        <span id="assistant-fab-hint" className="sr-only">{MOVE_HINT}</span>
      </div>
      {tethered && !picker.open && <LiquidBridge seat={seat} reduced={reduced} />}
      {picker.open && <PickerRing picker={picker} />}
      <SideChat open={chatOpen} onOpenChange={setChatOpen} fab={fab} />
    </>
  )
}

/* ------------------------------------------------------------------ the liquid bridge */

/**
 * A drop of the chat's surface reaching out to the striker (bridge.ts): drawn every frame from where the chat's edge and
 * the striker are, so it follows a drag, a slide and the chat's handle. It breathes a little unless motion is reduced.
 */
function LiquidBridge({ seat, reduced }: { seat: React.RefObject<HTMLDivElement | null>; reduced: boolean }) {
  const fill = useRef<SVGPathElement>(null)
  const edges = useRef<SVGPathElement>(null)
  const grad = useRef<SVGLinearGradientElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const group = useRef<SVGGElement>(null)
  useEffect(() => {
    let raf = 0
    let last = ''
    const t0 = performance.now()
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame)
      const pane = document.querySelector('[data-fab-left]')?.getBoundingClientRect()
      const btn = seat.current?.querySelector('button')?.getBoundingClientRect()
      const hidden = !pane || !btn || pane.width === 0 || btn.width === 0 || seat.current?.style.visibility === 'hidden'
      // the striker in its station, left of the chat: drawn mirrored (x negated, the group flipped back)
      const cx = btn ? btn.left + btn.width / 2 : 0
      const flip = !!pane && cx < pane.left + pane.width / 2
      const b = hidden ? null : bridgeShape({
        wall: flip ? -pane.left : pane.right, top: pane.top, bottom: pane.bottom,
        c: { x: flip ? -cx : cx, y: btn.top + btn.height / 2 }, r: btn.width / 2 + 5,
        wobble: reduced ? 0 : Math.sin(((now - t0) / 2600) * Math.PI * 2),
      })
      const key = b ? `${flip}${b.fill}` : ''
      if (key === last) return
      last = key
      svg.current?.style.setProperty('visibility', b ? 'visible' : 'hidden')
      if (!b) return
      group.current?.setAttribute('transform', flip ? 'scale(-1 1)' : '')
      fill.current?.setAttribute('d', b.fill)
      edges.current?.setAttribute('d', b.edges)
      const g = grad.current
      if (g && btn) {
        g.setAttribute('x1', String(b.from.x)); g.setAttribute('y1', String(b.from.y))
        g.setAttribute('x2', String(flip ? -cx : cx)); g.setAttribute('y2', String(btn.top + btn.height / 2))
      }
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [seat, reduced])
  return (
    <svg ref={svg} aria-hidden data-testid="assistant-fab-bridge" className="pointer-events-none fixed inset-0 z-[228] h-full w-full overflow-visible" style={{ visibility: 'hidden' }}>
      <defs>
        <linearGradient ref={grad} id="pa-fab-bridge" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="var(--pa-accent)" stopOpacity="0.22" />
          <stop offset="1" stopColor="var(--pa-accent)" stopOpacity="0.5" />
        </linearGradient>
      </defs>
      <g ref={group}>
        <path ref={fill} fill="url(#pa-fab-bridge)" />
        <path ref={edges} fill="none" stroke="var(--pa-accent)" strokeOpacity="0.35" strokeWidth="1" />
      </g>
    </svg>
  )
}

/* ------------------------------------------------------------------ the side chat */

function SideChat({ open, onOpenChange, fab }: { open: boolean; onOpenChange(v: boolean): void; fab: React.RefObject<HTMLButtonElement | null> }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full gap-0 p-0 sm:max-w-md"
        data-testid="assistant-side-chat"
        // the button closes the panel itself (a click on it is not "outside")
        onInteractOutside={(e) => { if (fab.current?.contains(e.target as Node)) e.preventDefault() }}
        // the panel itself takes the focus; the message box takes it once the chat is loaded (SideChatBody)
        onOpenAutoFocus={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement | null)?.focus() }}
      >
        <SheetHeader className="border-b border-border">
          <SheetTitle>Assistant</SheetTitle>
          <SheetDescription>
            The same chats as the Assistant page.{' '}
            <button type="button" className="font-medium text-foreground underline-offset-2 hover:underline" onClick={() => { onOpenChange(false); go({ page: 'u', id: 'assistant' }) }} data-testid="assistant-side-chat-page">Open the page</button>
          </SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col p-3 max-sm:p-0">{open && <SideChatBody onOpenPage={() => { onOpenChange(false); go({ page: 'u', id: 'assistant' }) }} />}</div>
      </SheetContent>
    </Sheet>
  )
}

function SideChatBody({ onOpenPage }: { onOpenPage(): void }) {
  const [ov, setOv] = useState<Overview | null>(null)
  const [error, setError] = useState('')
  const refresh = useCallback(() => loadAssistantOverview().then((o) => { setOv(o); setError('') }, (e) => setError(errMsg(e))), [])
  useEffect(() => { void refresh() }, [refresh])
  const loaded = !!ov
  useEffect(() => { if (loaded) document.querySelector<HTMLElement>('[data-testid="assistant-side-chat"] [data-testid="assistant-text"]')?.focus() }, [loaded])
  if (error && !ov) return <p className="text-sm text-destructive">{error}</p>
  if (!ov) return <p className="text-sm text-muted-foreground">Loading...</p>
  return (
    <>
      {!ov.settings.models.small.id && (
        <p className="mb-3 rounded-md border border-border bg-muted px-3 py-2 text-sm max-sm:m-3 max-sm:mb-0" data-testid="assistant-side-chat-setup">
          No model is set yet. <button type="button" className="font-medium underline" onClick={onOpenPage}>Choose one on the Assistant page</button>, under "Model and limits".
        </p>
      )}
      <ChatTab ov={ov} onUsed={() => void refresh()} compact />
    </>
  )
}

/* ------------------------------------------------------------------ the picker */

interface Picker {
  open: boolean
  ids: string[]
  active: number
  setActive(i: number): void
  choose(i: number): void
  cancel(): void
  fabStyle: CSSProperties | undefined
  reduced: boolean
  menuRef: React.RefObject<HTMLDivElement | null>
}

function usePicker(enabled: boolean, fab: React.RefObject<HTMLButtonElement | null>): Picker {
  const ring = useQuick((s) => s.ring)
  const reduced = useReducedMotion()
  const { fail } = useToast()
  const [open, setOpen] = useState(false)
  const [active, setActiveState] = useState(-1)
  const [glide, setGlide] = useState<{ x: number; y: number } | null>(null)
  const hold = useRef<HoldState>(HOLD_IDLE)
  const timer = useRef(0)
  const activeRef = useRef(-1)
  const anchor = useRef<{ x: number; y: number } | null>(null)
  const lastPointerIdx = useRef(-1)
  const ringRef = useRef(ring)
  ringRef.current = ring
  const menuRef = useRef<HTMLDivElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)

  const setActive = useCallback((i: number) => { activeRef.current = i; setActiveState(i) }, [])

  const close = useCallback(() => {
    window.clearTimeout(timer.current)
    hold.current = HOLD_IDLE
    setOpen(false)
    setGlide(null)
    setActive(-1)
    anchor.current = null
    lastPointerIdx.current = -1
    const back = returnFocus.current
    returnFocus.current = null
    if (back && back.isConnected) back.focus({ preventScroll: true })
  }, [setActive])

  const choose = useCallback((i: number) => {
    const id = ringRef.current[i]
    close()
    if (id) void runQuickAction(id, (e) => fail(e))
  }, [close, fail])

  const show = useCallback(() => {
    // a dialog or a menu of the page is open (the side chat too): its keys are its own
    if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) {
      hold.current = HOLD_IDLE
      return
    }
    const r = fab.current?.getBoundingClientRect()
    setGlide(r ? { x: window.innerWidth / 2 - (r.left + r.width / 2), y: window.innerHeight / 2 - (r.top + r.height / 2) } : null)
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setActive(-1)
    anchor.current = null
    lastPointerIdx.current = -1
    setOpen(true)
  }, [fab, setActive])

  const dispatch = useCallback((e: HoldEvent) => {
    const r = holdStep(hold.current, e)
    hold.current = r.state
    if (r.state.phase === 'pressed' && e.type === 'altDown' && !e.repeat) {
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => dispatch({ type: 'tick', at: performance.now() }), HOLD_MS + 5)
    }
    if (r.state.phase !== 'pressed') window.clearTimeout(timer.current)
    if (r.effect === 'open') show()
    else if (r.effect === 'run') {
      if (activeRef.current >= 0) choose(activeRef.current)
      else close()
    } else if (r.effect === 'cancel') close()
  }, [show, choose, close])

  useEffect(() => {
    if (!enabled) {
      if (hold.current.phase !== 'idle') close()
      return
    }
    const onDown = (e: KeyboardEvent) => {
      const phase = hold.current.phase
      if (e.key === 'Alt') {
        if (phase === 'open') e.preventDefault()
        dispatch({ type: 'altDown', at: performance.now(), repeat: e.repeat, otherModifiers: e.ctrlKey || e.shiftKey || e.metaKey })
        return
      }
      if (phase === 'open') {
        // while the ring is open its keys are its own: no Alt+key shortcut of the page or the browser
        e.preventDefault()
        e.stopPropagation()
        const n = ringRef.current.length
        const d = arrowDelta(e.key)
        if (d) setActive(stepIndex(activeRef.current, d, n))
        else if (e.key === 'Backspace' || e.key === 'Delete') setActive(-1)
        else if (e.key === 'Escape') dispatch({ type: 'escape' })
        else if (e.key === 'Enter' && activeRef.current >= 0) choose(activeRef.current)
        return
      }
      if (phase === 'pressed') dispatch(e.key === 'Escape' ? { type: 'escape' } : { type: 'otherKey' })
    }
    const onUp = (e: KeyboardEvent) => {
      if (e.key !== 'Alt') return
      // a tap keeps its normal meaning; the release that ends the picker is ours (no menu bar, no system menu)
      if (hold.current.phase === 'open') { e.preventDefault(); e.stopPropagation() }
      dispatch({ type: 'altUp' })
    }
    const onPointerDown = () => { if (hold.current.phase === 'pressed') dispatch({ type: 'pointerDown' }) }
    const onBlur = () => dispatch({ type: 'blur' })
    const onVisibility = () => { if (document.hidden) dispatch({ type: 'blur' }) }
    window.addEventListener('keydown', onDown, true)
    window.addEventListener('keyup', onUp, true)
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('blur', onBlur)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('keydown', onDown, true)
      window.removeEventListener('keyup', onUp, true)
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('visibilitychange', onVisibility)
      window.clearTimeout(timer.current)
    }
  }, [enabled, dispatch, choose, close, setActive])

  // the pointer: its direction from where it was when the ring opened (pulled along past the leash) picks the item
  useEffect(() => {
    if (!open) return
    const onMove = (e: PointerEvent) => {
      const p = { x: e.clientX, y: e.clientY }
      anchor.current = anchor.current ? followAnchor(anchor.current, p) : p
      const i = indexFromVector(p.x - anchor.current.x, p.y - anchor.current.y, ringRef.current.length)
      if (i !== lastPointerIdx.current) {
        lastPointerIdx.current = i
        setActive(i)
      }
    }
    window.addEventListener('pointermove', onMove)
    return () => window.removeEventListener('pointermove', onMove)
  }, [open, setActive])

  // the ring takes the focus so the highlighted item is announced; it is given back when it closes
  useLayoutEffect(() => { if (open) menuRef.current?.focus({ preventScroll: true }) }, [open])

  const fabStyle: CSSProperties | undefined = open
    ? { transform: glide ? `translate(${glide.x}px, ${glide.y}px) scale(1.15)` : undefined, transition: reduced ? 'none' : 'transform 420ms cubic-bezier(0.22, 1, 0.36, 1)' }
    : undefined

  return { open, ids: ring, active, setActive, choose, cancel: close, fabStyle, reduced, menuRef }
}

const SPRING = 'cubic-bezier(.34,1.56,.64,1)'
/** where the arrow starts, from the middle of the button (the button is 56 px wide) */
const ARROW_FROM = 34
/** the arrow's stretch once it has landed: longer and a little thinner, like the shadow under it */
const ARROW_STRETCH = 'scale(1.22, 0.88)'

/**
 * A hand-drawn arrow, as if with a soft pencil: a gently bowed line with round ends and a rounded head, its edge
 * roughened a little by an SVG filter. Drawn from the button toward the lit item (the parent turns it): the line
 * draws itself, then the head, and the whole arrow springs out and stays stretched. Without motion it is simply there.
 */
function PencilArrow({ length, reduced }: { length: number; reduced: boolean }) {
  const svg = useRef<SVGSVGElement>(null)
  const L = Math.round(length)
  // a soft bow, as a quick stroke of the hand makes
  const bow = Math.min(8, L * 0.14)
  const shaft = `M2 14 Q ${L * 0.48} ${14 - bow * 2} ${L - 3} 12`
  const head = `M${L - 13} 4.5 Q ${L - 6} 8.6, ${L - 2.5} 12 Q ${L - 6} 15.4, ${L - 13} 19.5`
  useLayoutEffect(() => {
    const el = svg.current
    if (!el || reduced || typeof el.animate !== 'function') return
    const runs = [
      el.animate([{ transform: 'scale(0.45, 1.2)' }, { transform: ARROW_STRETCH }], { duration: 380, easing: SPRING, fill: 'both' }),
      ...[...el.querySelectorAll<SVGPathElement>('[data-draw]')].map((p) =>
        p.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: p.dataset.draw === 'head' ? 150 : 240, delay: p.dataset.draw === 'head' ? 190 : 0, easing: 'ease-out', fill: 'both' })),
    ]
    return () => runs.forEach((r) => r.cancel())
  }, [reduced])
  const line = { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round', vectorEffect: 'non-scaling-stroke' } as const
  return (
    <svg
      ref={svg}
      viewBox={`0 0 ${L} 24`}
      width={L}
      height={24}
      className="absolute overflow-visible text-primary"
      style={{ left: ARROW_FROM, top: -12, transformOrigin: '0 50%', transform: ARROW_STRETCH }}
    >
      <defs>
        <filter id="quick-pencil" x="-10%" y="-60%" width="120%" height="220%">
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" result="grain" />
          <feDisplacementMap in="SourceGraphic" in2="grain" scale="1.8" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </defs>
      <g filter="url(#quick-pencil)">
        {/* a faint second pass, a hair off the first, as a pencil line has */}
        <path d={shaft} {...line} strokeWidth={1.5} opacity={0.35} transform="translate(0.8 1)" pathLength={1} strokeDasharray={1} data-draw="shaft" />
        <path d={shaft} {...line} strokeWidth={3} opacity={0.9} pathLength={1} strokeDasharray={1} data-draw="shaft" />
        <path d={head} {...line} strokeWidth={3} opacity={0.9} pathLength={1} strokeDasharray={1} data-draw="head" />
      </g>
    </svg>
  )
}

function PickerRing({ picker }: { picker: Picker }) {
  const { ids, active, reduced } = picker
  const n = ids.length
  const radius = Math.max(96, Math.min(150, Math.min(window.innerWidth, window.innerHeight) / 2 - 70))
  const a = active >= 0 ? itemAngle(active, n) : 0
  // the angle taken the short way round from the last one, so going from the last item to the first does not spin
  const turn = useRef<number | null>(null)
  let ua = a
  if (active >= 0) {
    if (turn.current !== null) ua = a + Math.round((turn.current - a) / (2 * Math.PI)) * 2 * Math.PI
    turn.current = ua
  }
  const current = active >= 0 ? actionById(ids[active]) : undefined
  // the one playful moment: the button's shadow is pulled toward the highlighted item, too far, and a pencil arrow is
  // drawn over it and stretched the same way
  const shadow: CSSProperties = reduced || active < 0
    ? { transform: 'translate(0px, 8px)' }
    // moved out by about its own half length, so it reaches toward the item instead of trailing behind the button
    // and it fades toward the button, so its blur does not spread back behind it
    : {
        transform: `translate(${Math.cos(a) * 52}px, ${Math.sin(a) * 52 + 6}px) rotate(${ua}rad) scale(2.6, 0.7)`,
        transition: `transform 240ms ${SPRING}`,
        background: 'linear-gradient(90deg, transparent 8%, color-mix(in oklab, var(--primary) 75%, transparent) 62%, color-mix(in oklab, var(--primary) 55%, transparent))',
      }
  // the arrow ends short of the item's pill (a pill is wider than it is high)
  const arrowLen = Math.max(28, radius - 44 - 30 * Math.abs(Math.cos(a)) - ARROW_FROM)
  return (
    <div
      className="fixed inset-0 z-[300] bg-background/80"
      data-testid="quick-picker"
      onPointerDown={(e) => { if (e.target === e.currentTarget) picker.cancel() }}
    >
      <div aria-hidden className={cn('pointer-events-none absolute left-1/2 top-1/2 -ml-7 -mt-7 size-14 rounded-full', active >= 0 && !reduced ? 'blur-[15px]' : 'bg-primary/40 blur-[18px]')} style={{ transition: reduced ? undefined : 'transform 160ms ease-out', ...shadow }} />
      {active >= 0 && (
        <div aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 size-0" style={{ transform: `rotate(${ua}rad)`, transition: reduced ? undefined : `transform 240ms ${SPRING}` }} data-testid="quick-picker-arrow">
          <PencilArrow key={active} length={arrowLen} reduced={reduced} />
        </div>
      )}
      <div
        ref={picker.menuRef}
        role="menu"
        aria-label="Quick actions"
        aria-orientation="horizontal"
        tabIndex={-1}
        aria-activedescendant={active >= 0 ? `quick-picker-item-${ids[active]}` : undefined}
        className="absolute inset-0 outline-none"
        onPointerDown={(e) => { if (e.target === e.currentTarget) picker.cancel() }}
      >
        {ids.map((id, i) => {
          const act = actionById(id)
          if (!act) return null
          const ia = itemAngle(i, n)
          const on = i === active
          return (
            <button
              key={id}
              id={`quick-picker-item-${id}`}
              type="button"
              role="menuitem"
              tabIndex={-1}
              aria-current={on ? 'true' : undefined}
              data-testid={`quick-picker-item-${id}`}
              data-active={on ? 'true' : undefined}
              onPointerEnter={() => picker.setActive(i)}
              onClick={() => picker.choose(i)}
              style={{ left: `calc(50% + ${Math.cos(ia) * radius}px)`, top: `calc(50% + ${Math.sin(ia) * radius}px)` }}
              className={cn(
                'absolute flex h-9 -translate-x-1/2 -translate-y-1/2 items-center gap-2 whitespace-nowrap rounded-full border px-3.5 text-sm font-medium outline-none',
                !reduced && 'transition-[background-color,color,border-color,transform] duration-150',
                on ? 'scale-105 border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground',
              )}
            >
              <act.icon className="size-4 shrink-0" aria-hidden />
              {act.label}
            </button>
          )
        })}
      </div>
      <p className="pointer-events-none absolute inset-x-0 bottom-10 px-4 text-center text-sm text-muted-foreground" aria-live="polite" data-testid="quick-picker-status">
        {current ? <>Let go of Alt to run: <span className="font-medium text-foreground">{current.label}</span>. Backspace clears it.</> : 'Point in a direction or use the arrow keys, then let go of Alt. With nothing lit, nothing runs.'}
      </p>
    </div>
  )
}

/** for the Settings preview: how the ring looks with these items (not interactive) */
export function RingPreview({ ids }: { ids: string[] }) {
  const n = ids.length
  const radius = 92
  return (
    <div className="relative mx-auto h-[260px] w-full max-w-[420px]" aria-hidden data-testid="quick-picker-preview">
      <PaStudioIcon className="absolute left-1/2 top-1/2 size-10 -translate-x-1/2 -translate-y-1/2 rounded-[22%] shadow-lg" />
      {ids.map((id, i) => {
        const act = actionById(id)
        if (!act) return null
        const ia = itemAngle(i, n)
        return (
          <span key={id} style={{ left: `calc(50% + ${Math.cos(ia) * radius * 1.35}px)`, top: `calc(50% + ${Math.sin(ia) * radius}px)` }}
            className="absolute flex h-7 -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-card px-2.5 text-xs text-foreground">
            <act.icon className="size-3.5 shrink-0" />{act.label}
          </span>
        )
      })}
    </div>
  )
}

