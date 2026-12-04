# PA Studio on a phone: full-screen pages and a movable assistant button (4 Dec 2026)

The owner's words: "keep phone UI apps full screen including chat, tasks, AI agent, and notes. everything needs to be
full screen. The FAB needs to be moveable ... it needs to behave like a carrom striker in carrom board, can be placed
anywhere for ease of usage."

Design only. Pictures: `personal-phone-fullscreen-mock.html` (open it in a browser; the last frame can be flicked).
The look stays the one of `personal-look.md`: same palette, hairlines, no new colour, no decoration.

## 1. Full screen below 640 px

"Phone width" is below Tailwind's `sm` (640 px). It is a width rule, so a paired phone and a narrow window get the same.

### Where the boxing comes from today

| Where | Class today | Effect at 390 px |
|---|---|---|
| `src/portal/Shell.tsx` line 324, the wrapper around every page | `mx-auto w-full max-w-[1500px] px-4 py-4 md:px-8 md:py-7` | 16 px margin on all sides of every page. Only Notes and the data model escape it (`h-full w-full`). |
| `src/portal/TasksPage.tsx` line 332 | `mx-auto max-w-5xl overflow-y-auto p-3 sm:p-6` | 12 px more inside the 16 px (28 px sides) and a second scroll area. The add row is a card (`rounded-lg border bg-card p-2`). |
| `src/portal/personal/AssistantPage.tsx` line 228 | chat is `rounded-xl border bg-card` with `min-h-[420px]`; the chat list sits above it | A card in a margin; the list pushes the chat down; the composer is not pinned. |
| `src/portal/personal/CommunityConversation.tsx` lines 391 and 446 | `Panel p-4`, then messages in `h-[min(28rem,55vh)] rounded-md border px-3` | A box in a box in a margin: 44 px lost each side, and the list is 55 % of the height. |
| `src/portal/kit.tsx` `PageHeader`, `Panel` | `mb-6` in the flow; `rounded-xl border` | The title scrolls away. Every panel is an inset card. |
| Clipboard, Phone, PhoneLink, Help | raw `rounded-xl border border-border bg-card p-4` sections | Inset cards. |
| Shell header + page title | 48 px header, then the page's own title block | Two headers stacked. |

### What to change

1. **Shell wrapper** (`Shell.tsx` 324): `mx-auto w-full max-w-[1500px] max-sm:h-full sm:px-4 sm:py-4 md:px-8 md:py-7`, with
   `data-page-wrap`. No padding and no max width below `sm`.
2. **One 48 px bar, not two.** Below `sm` the Shell header shows: left the menu button (or the page's back arrow),
   then the page title, then the page's actions. The logo text, edition badge and avatar are not shown there (account and
   Settings are already at the foot of the menu drawer). The header gets an empty slot `<div id="page-bar">`;
   `PageHeader` (kit.tsx) portals its title, `back` and `actions` into it below `sm` and renders nothing in the flow
   (the subtitle becomes `sr-only`). The bar never scrolls: it is outside the scroll area, so it is "sticky" for free.
3. **Back sits top-left**, in the bar, 44 x 44 px, and replaces the menu button while a sub-view is open (a
   conversation, a task, the graph). Android Back does the same through `src/phone/back.ts`.
4. **`Panel`** (kit.tsx): add `max-sm:rounded-none max-sm:border-x-0`. Panels run edge to edge and keep top and bottom
   hairlines. The raw `rounded-xl border border-border bg-card` sections in Clipboard, PhonePage, PhoneLink, Help and
   AssistantPage `Card` become `Panel`.
5. **A page scaffold `Screen`** in kit.tsx (`data-screen`): a column of full height: optional sticky strip (tabs or
   filters), one scroll body (`flex-1 overflow-y-auto overscroll-contain`), optional bottom bar. Text inside has 16 px
   side padding; lists have 16 px inside each row and hairlines between rows.
6. **Fallback for pages not moved to `Screen`** (Build pages, Settings; a paired phone does not list them): in
   `phone.css`, below 640 px, `[data-page-wrap]:not(:has([data-screen])) { padding: 12px 16px }`. Those pages keep 16 px sides for now, but lose
   the max width and the second header. Moving one to `Screen` later removes the padding by itself.

**Safe areas.** `#root` already pads `env(safe-area-inset-*)` on all four sides (`phone.css`) and `body` is
`--background`, so the notch strip and the home-bar strip take the bar's colour. Keep that; pages add nothing.
Fixed things (the button, sheets) add the insets themselves.

**Keyboard.** Android shrinks the layout (`--kb` is 0); iOS does not (`--kb` is the keyboard height). A bottom bar
(composer) gets `margin-bottom: max(0px, calc(var(--kb, 0px) - env(safe-area-inset-bottom, 0px)))`, and is marked
`data-fab-avoid`. The scroll body above it shrinks, and the log scrolls to its end when the keyboard opens.

### Page by page (below 640 px)

| Page | Bar | Body |
|---|---|---|
| **Chat** (Community > Messages, a conversation; also a Circle's channel) | Back, name over `@handle`, "Live" dot, bell | The Community tab row is hidden while a conversation is open. `Panel p-4` and the bordered message box go: messages fill the height (`flex-1`), 12 px sides. The composer is the bottom bar: field and Send, one hairline above. |
| **Assistant side chat** (opened by the button) | Sheet header: close, "Assistant", "Open the page" | Sheet is full width and height (`w-full`, already). Body padding `p-3` becomes 0; same log and composer as the Assistant page. |
| **Tasks** | Menu, "Tasks", List/Board | Drop `mx-auto max-w-5xl p-3` and the inner scroll below `sm`. Sticky strip: add row (field, date, Add; no card, a hairline under it) and filters. Rows edge to edge, 56 px tall. A task opens as a full-height bottom sheet (`h-full`, no top radius, was `max-h-[92dvh]`), Back top-left. |
| **Assistant** | Menu, "Assistant", chats (list icon), New chat | No card: the log fills, composer is the bottom bar (field, then Skill, larger model, Send in one row). The chat list is a left side sheet opened by the list icon. The provider line and usage go to the top of the log as one grey line. In a narrow window on the computer, the six parts are one sideways-scrolling tab row in the sticky strip. |
| **Notes** | Menu, tree icon, note title, graph icon, more | Already full bleed. `NarrowBar` moves into the bar. Reading column `px-4 py-5`. **Tree**: left sheet, full height, 86 vw (max 340 px), so a strip of the page shows to tap out. **Graph**: right sheet, full height and full width (a graph needs the room), Back top-left. Both add the safe-area insets. |
| **Home** | Menu, logo and "PA Studio" | Start rows and recent apps as full-width rows with hairlines. |
| **Community** (other sections) | Menu, "Community" | The underlined tab row is the sticky strip, edge to edge. Feed posts, people, circles: full-width rows, composer card becomes a flat block. |
| **Clipboard, Link to computer, Help, Whiteboards, Browser** | Menu, title, the page's main action | Sections are edge-to-edge panels (rule 4). Clipboard's keep-text form is the sticky strip. |
| **Build pages, Settings** | Menu, title | Fallback (rule 6). |

Dialogs stay dialogs. Bottom sheets (`src/phone/sheet.tsx`) stay as they are.

**Tablet and up (640 px and wider): as today.** The 16/32 px page padding, cards with radius, the title in the page,
the menu drawer below 900 px, Notes' side sheets below 1280 px, the 448 px side chat.

## 2. The assistant button as a carrom striker

One behaviour on every screen size and for finger, pen and mouse.

**Look.** The same logo button: 48 px, `rounded-[22%]`, `shadow-lg`. While held: scale 1.06 and a deeper shadow
(`0 14px 28px rgb(0 0 0 / .28)`), 120 ms. No new colour, no trail, no ring. The hover lift goes (it fights dragging).

**Tap or drag.**

| Thing | Number |
|---|---|
| Drag starts | travel over 8 px (finger, pen) or 4 px (mouse) from the press point |
| Tap | travel never passed that, and released within 600 ms. Opens or closes the chat. |
| Long still press | after 600 ms the button lifts; letting go puts it down and opens nothing |
| Drag or flick | never opens. The `click` that follows is swallowed. Enter and Space still open. |

**Drag.** The button follows the pointer one to one, keeping the grab offset, held inside the usable area.

**Flick.** Velocity is the displacement over the samples of the last 100 ms before release (at least 2 samples and
16 ms apart). If the last sample is older than 60 ms, the finger had stopped: velocity 0.

| Thing | Number |
|---|---|
| Slides only if release speed is at least | 300 px/s (slower: it stays where released) |
| Top speed | clamped to 4000 px/s |
| Friction | `v(t) = v0 * e^(-4.5 t)` (4.5 per second; about x0.928 per frame at 60 fps). Travel = `v0 / 4.5`: 1000 px/s goes 222 px, 3000 px/s goes 667 px |
| Bounce (restitution) | 0.45 of the speed into the edge comes back; speed along the edge is kept |
| No bounce | if the speed into the edge is under 60 px/s it just stops on that axis |
| Stops | under 20 px/s, or after 1.5 s |
| Rest | exactly where it stops. No snap to an edge, a corner or a grid. |

Pressing a sliding button catches it: it stops at once and that press is a drag.

**Usable area.** The button's box, with an 8 px margin, stays inside:
- top: safe-area top + the Shell bar (and the phone link bar when shown), measured from `[data-fab-top]`;
- bottom: the larger of safe-area bottom and `--kb`, plus any `[data-fab-avoid]` bottom bar (a composer);
- left and right: safe-area insets; on 640 px and wider, the open side chat (448 px) is taken off the right.

When the area changes (keyboard, rotation, resize, side chat) the button moves to the clamped place in 200 ms; the
remembered place is not changed, so it goes back when the keyboard closes. If the area is lower than 64 px it hides.

**Memory.** `localStorage` key `pa.fab.pos.v1` = `{ "fx": 0..1, "fy": 0..1 }`: fractions of the free travel of the
usable area with the keyboard closed. Per device, not per account. Written when it comes to rest. No value means the
default: bottom-right, 20 px in (today's place). Bad JSON or numbers out of range: default.

**Reduced motion.** No slide, no bounce, no scale: it stays where released (clamped). Area changes move it at once.

**Keyboard.** Still a focusable button; Enter and Space open. Arrow keys move it 24 px (Shift: 96 px), Home puts it
back to the default. Each key press saves. Name stays "Open the assistant" / "Close the assistant"; add
`aria-describedby` to a hidden line: "Drag to move. Arrow keys move it. Home puts it back." Same words in `title`.

**Assistant page at phone width: stays hidden**, as today. The page is the assistant, and a second door to it over
the log is noise. (640 to 767 px keeps today's rule too.)

**Wide screens.** Same drag and flick with the mouse. Holding Alt still opens the ring: the picker keeps its own
`transform` on the button, so the striker must not use the button's transform (see below). While the ring is open,
drag is off and a slide is cancelled.

**60 fps.** Position is `transform: translate3d(x, y, 0)` on a fixed seat at `left: 0; top: 0`; the scale is on the
inner icon. Written straight to `style` in one `requestAnimationFrame` loop that runs only while sliding; no React
state per frame. `setPointerCapture` on press, `touch-action: none` on the button, primary pointer only,
`pointercancel` = put down in place. `will-change: transform` only while held or sliding. Frame time is clamped to
32 ms and the step is exact for any frame time (exponential), so 60 and 120 Hz screens travel the same distance.

## 3. Implementation map

**Pure module `src/phone/striker.ts`** (no DOM; tested in `src/phone/striker.test.ts`):

- `STRIKER`: the numbers above (`SLOP_TOUCH 8`, `SLOP_MOUSE 4`, `TAP_MS 600`, `WINDOW_MS 100`, `STALE_MS 60`,
  `MIN_FLICK 300`, `MAX_SPEED 4000`, `FRICTION 4.5`, `RESTITUTION 0.45`, `MIN_BOUNCE 60`, `STOP_SPEED 20`, `MAX_SLIDE_MS 1500`,
  `MARGIN 8`, `SIZE 48`, `NUDGE 24`, `NUDGE_BIG 96`).
- `usableBounds(viewport, insets, kb, chrome, size?, margin?) -> { minX, minY, maxX, maxY } | null` (null: too small).
  `chrome = { top, bottom, right }` in px. Coordinates are the button's top-left.
- `clamp(p, bounds)`, `toFraction(p, bounds) -> { fx, fy }`, `fromFraction(f, bounds) -> p` (a zero-size axis gives 0).
- `isTap(travelPx, ms, pointerType)`, `dragStarted(travelPx, pointerType)`.
- `estimateVelocity(samples: { t, x, y }[], now) -> { vx, vy }` (window, stale rule, speed clamp).
- `shouldSlide(v, reducedMotion)`.
- `step(state: { x, y, vx, vy }, dtMs, bounds) -> { x, y, vx, vy, done }` (friction, bounce, stop).
- `nudge(p, key, shift, bounds)`, `defaultPosition(bounds)`, `parseStored(text)`, `serialize(f)`.

**Files that change**

- `src/portal/quick/QuickAssistant.tsx`: wrap the button in a fixed seat (`data-testid="assistant-fab-seat"`) that the
  striker moves; the button keeps `data-testid="assistant-fab"`, the picker's `fabStyle` and its z-index classes move
  to the seat. Remove `bottom-[...] right-5`, `sm:right-[29rem]`, the `right` transition and the hover lift. Add
  `data-state="rest|held|drag|slide"`. New hook `useStriker(ref, { disabled: picker.open })` in
  `src/portal/quick/useStriker.ts` (pointer events, rAF, storage, resize and `visualViewport` listeners, safe-area
  probe element).
- `src/portal/Shell.tsx`: wrapper classes, `#page-bar` slot, bar contents below `sm`, `data-fab-top` on the header.
- `src/portal/kit.tsx`: `PageHeader` portal, `Panel` phone classes, new `Screen`.
- `src/phone/phone.css`: fallback padding rule, composer keyboard margin, seat styles.
- `src/portal/TasksPage.tsx`, `src/portal/personal/AssistantPage.tsx`, `CommunityPage.tsx`, `CommunityConversation.tsx`,
  `CommunityMessages.tsx`, `notes/NotesVaultPage.tsx`, `ClipboardPage.tsx`, `PhonePage.tsx`, `PhoneLink.tsx`,
  `HelpPage.tsx`, `Home.tsx`: the changes of the table in part 1. Every `data-testid` stays.

**Tests the implementer must write** (`striker.test.ts`, vitest)

1. `isTap`: 7 px / 200 ms touch is a tap; 9 px is not; 5 px mouse is not; 3 px / 700 ms is not.
2. `estimateVelocity`: steady 1000 px/s samples give 1000 (within 1 %); only samples inside 100 ms count; last sample
   70 ms old gives 0; one sample gives 0; 9000 px/s is clamped to 4000 with the direction kept.
3. `shouldSlide`: 299 px/s no, 300 yes, any speed with reduced motion no.
4. `step`: with no wall, total travel from 1000 px/s is 222 px (within 2 px); the same within 1 px when stepped at 8, 16
   and 32 ms; speed never rises; `done` under 20 px/s; done by 1.5 s.
5. `step` bounce: hits `maxX` at 1000 px/s, leaves at -450; `vy` unchanged by it; under 60 px/s into the wall gives
   `vx = 0` and no bounce; position is never outside the bounds on any step, also from a corner.
6. `usableBounds`: 390 x 844 with insets 47/0/34/0 and a 48 px bar; `kb` 300 wins over inset 34; a composer adds to the
   bottom; the side chat takes 448 off the right; returns null when lower than 64 px.
7. `toFraction` / `fromFraction`: round trip; a portrait place maps into landscape bounds and is inside them; fractions
   below 0 or above 1 are clamped; zero-size axis.
8. `parseStored`: good value; missing, broken JSON, NaN, out of range all give null (default).
9. `nudge`: 24 and 96 px steps, stops at the bounds, Home gives the default.

Screen check (`scripts/exit-check/personal-c8.mjs`, 390 px): no element of Tasks, Chat, Assistant or Notes has a left
offset above 0 for its outer block; the bar is 48 px and one; the button opens on a click, does not open after a
drag of 120 px, and its place survives a reload; the Alt ring still opens at 1360 px.
