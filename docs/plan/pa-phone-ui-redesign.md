# PA Studio phone UI: bottom bar with the Striker, Today, Apps, Community (18 Dec 2026)

Scope: the phone layout (below 640 px) of the shared portal (`src/portal/`), which is what the Android app shows (its
WebView opens the computer's pages in a phone session, `useOnPhone`). From 640 px up nothing changes. The look stays
quiet and classy, Gemini-like, in our own colours (indigo primary, teal only in the glow); no new accent, no display
type.

## Which screens a phone shows

A paired phone lists Today, Tasks, Notes, Clipboard, Chat (assistant), Community and Link to computer
(`PHONE_NAV` in `personal/nav.ts`), plus My apps (`#u`, `UserMode.tsx`), which runs the person's apps. A desktop window
narrower than 640 px gets the same phone layout with the full menu in the drawer.

## References (research on 18 Dec 2026)

| # | Reference | What we take |
|---|-----------|--------------|
| 1 | [Tab Bar Animation, iOS micro-interaction (Dribbble)](https://dribbble.com/shots/27918755-Tab-Bar-Animation-iOS-Micro-interaction) | One soft pill behind the chosen tab that slides to the next tab; the icon lifts a little and the label stays. No colour flood, only the pill. |
| 2 | [Smooth and delightful bottom bar (Dribbble)](https://dribbble.com/shots/23005047-Smooth-and-Delightful-bottom-bar-animation) | The raised round button sitting in a curved cradle cut into the bar. Our Striker already rests in a cradle on the desktop island, so the phone bar gets the same cradle. |
| 3 | [Margin: tab bar that grows into a create menu (Dribbble)](https://dribbble.com/shots/27884165-Margin-tab-bar-that-grows-into-a-create-menu) | Creating things starts from the bar itself; the menu grows out of the button, calm neutral colours. We use it for the long-press menu. |
| 4 | [Radial menu interaction (Dribbble)](https://dribbble.com/shots/25108459-Radial-Menu-Interaction) and [Quick actions FAB (Dribbble)](https://dribbble.com/shots/27925459-Quick-Actions-Menu-Glassmorphism-FAB-Micro-interaction) | Actions on an arc above the thumb, the one in the finger's direction grows and gets its name; release runs it. Small labels, frosted card. |
| 5 | [Mobbin glossary: Tab bar](https://mobbin.com/glossary/tab-bar) and [Material 3 navigation bar](https://m3.material.io/components/navigation-bar/guidelines) | 3 to 5 destinations, labels always shown, fixed positions, badges for unread, the rest behind the menu (drawer). Floating bars feel roomy, but a full-width bar is easier for everyday people: we keep it full width with a hairline. |
| 6 | [Chat, community mobile app (Dribbble)](https://dribbble.com/shots/27292531-Chat-Community-Mobile-App-UI) | Structure only (not its loud colours): a real app header (title, avatar, menu), pill tabs under it, avatar rows with the time and an unread count on the right, a round composer at the bottom. |
| 7 | [Bento grid mobile app (Dribbble)](https://dribbble.com/shots/24496740-Bento-Grid-Mobile-App) | Today on a phone: a short greeting, then small square tiles in two columns (what is due, what is next) before the longer cards. |

## Decisions

**Bottom bar** (`personal/PhoneNav.tsx`, logic in `personal/phoneBar.ts` with tests). Below 640 px in PA Studio, not
inside a running app or on the full-window designers. Five places: Today, Apps, the Striker, Community, Tasks. The
drawer (menu button, top left) keeps everything else.
- Chosen tab: an indigo-tinted pill slides under it (transform only, 420 ms, a spring-like curve); the icon lifts 1 px.
- Community shows the unread messages as a small count.
- The Striker (our carrom-striker mark, `PaStudioIcon round`) sits raised in a cradle in the middle of the bar.
  - Tap: the Chat (assistant) page.
  - Long-press (380 ms): an arc of quick actions opens above it: New task, New note, Ask, New bill (computer) or
    Clipboard (phone), Message (Community). Short vibration when it opens.
  - Hold and drag: the action in the finger's direction is lit (angle, with a 28 px dead zone); a tick of vibration
    when the lit action changes. Release runs it; releasing in the dead zone or pressing Escape closes it.
  - Keyboard: Enter/Space taps; Shift+F10 or the context-menu key opens the arc; arrows move; Enter runs.
- The movable floating Striker of the desktop is not shown on a phone width any more (the bar holds it).
- Reduced motion: the pill and the arc appear without moving.
- The bar steps away while the keyboard is up (a text field has the focus), so composers sit on the keyboard, and
  inside an open Community conversation (full screen with its back arrow, like a messenger).
- The Striker takes the finger's drag itself (`touch-action: none`, stronger than the global rule for buttons), and
  its arc is drawn on the page's body (the bar's blur would otherwise hold it inside the bar).

**Drawer bug.** The drawer had no scrim: a tap outside did nothing. Now a dim scrim covers the page while it is open;
a tap on it, Escape, or the Android Back gesture (`useBackClose`) closes it.

**Today (phone).** Smaller greeting (date above it), the ask box stays at the bottom. Two small tiles first: due today
and next on the calendar come from the existing cards; then the same cards as the desktop. Your apps become a sideways
row of small tiles with a play button.

**Apps (My apps, phone).** Two columns of small tiles: a coloured round icon (an SVG icon chosen from the app's form
factor), the name, when it was used, and a round play button that runs it.

**Community (phone).** A real app header: title, a search button, the menu (Notices, Tasks, Profile, Public templates,
Check now) and the person's avatar. Under it pill tabs with icons and counts: Chats, Circles, Topics, People. Chat rows
get avatars (initials), the name in bold when unread, the time and a round unread count. The composer is a round field
with a round send button.

## Not done here
- iOS (no app yet). Real phone not touched (needs the owner's word); the emulator or the 390 px test copy only.
- Scan is not on the arc yet (the scanner sheet belongs to an app's form); New bill is offered on the computer only
  (a paired phone does not open Business).
