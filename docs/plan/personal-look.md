# The look of PA Studio (4 Dec 2026, second version)

What the pages look like now, why, and where it lives in the code. Pages keep their structure and every
`data-testid`.

## The first design was rejected

The first new look (3 Dec 2026, commit 10c7d35) put the header and the menu in a dark ink-violet "frame" with the
page as a light "sheet" set into it, used marigold as a second colour for "yours, here", made the buttons a saturated
violet and set the titles in a wide face (Anek Latin). The owner rejected it on 4 Dec 2026: the new look and its use
of colour were "very bad"; he asked to keep it classy, to go back to the colours chosen before, and to take Claude
Code's desktop app as the reference.

What was taken from that reference is its composure, not its colours, marks or fonts: quiet surfaces close to each
other in tone, the menu a shade off the page and never a dark block, hairline borders instead of shadows, even
spacing, very little colour, and type sizes and weights doing the work.

## What the pages look like now

```
+----------------------------------------------------------+
| [icon] PA Studio  Hero      ( search )         o  o  (AR)|   header: same surface as the menu
|----------------------------------------------------------|   hairline
| My work      |  Good morning, Asha                        |
|  [Home]      |  1 app · 2 tables. ...                     |   page: one step quieter (canvas)
|   Tasks      |                                            |
| Build        |  [Blank app] [Start with data] [Import]    |   cards: white, hairline border
|   Apps       |                                            |
| Your data is stored on this device.                       |
| (A) Admin                                       [gear]    |
+----------------------------------------------------------+
```

- **One quiet surface for the header and the menu** (`--background`: white, or the dark grey in the dark theme).
  The page under them is `--canvas`, one step quieter. Hairlines part them: under the header, right of the menu.
- **Colour only where it means something.** The primary (indigo) is for the main button of a screen and for the
  place you are: the entry of the page you are on has a light indigo ground (`--accent`) and an indigo icon. Icons
  elsewhere (start rows, page titles, empty states, coming-soon pages) are grey.
- **No shadows on things that lie on the page.** Cards, panels (`Panel` in `kit.tsx`), the sign-in card and the
  licence card have a hairline border and no shadow. What floats keeps a shadow: menus, dialogs, the passing
  message, the phone menu drawer.
- **Nothing decorative.** No gradients, no coloured tiles behind icons, no arrows after link words, no lift on hover
  (a hover only changes a ground or a border to a neutral tone), no capitals for labels.
- **Spacing.** The menu has 12 px padding and 20 px between groups; the page has 32 px sides on a wide screen and 16 px
  on a phone (was 8 px).

## Community (4 Dec 2026)

The owner found the Community page poor: nine tabs in one grey bar, the content in a narrow column with half the page
empty, a boxed composer with two full inputs, outlined Like buttons.

- **Sections on the left** in a window 1100 px or wider: the same quiet rows as the main menu, in groups (Feed and
  Notices; People: Messages, Connections, Find people, Circles; Shared: Tasks, Public templates; You: Profile). The
  chosen one has the light indigo ground. Counts (requests, unread, new in Circles) are small indigo pills on the right.
  The content beside it keeps to a reading width (`max-w-2xl`). `CommunityPage.tsx`.
- **A phone or a narrow window**: one row of underlined tabs that moves sideways, without a scrollbar; a phone keeps
  its own order (`phoneRules.ts`).
- **Feed** (`CommunityFeed.tsx`): one composer card with a borderless text area, a link line with a link icon, and a row
  of choices under a hairline; "People I know / Everybody" as two underlined words; the actions under a post are grey
  until used (a liked post's heart is indigo); a repost that is gone is a light grey box, not a dashed one. The notice of
  a hidden post or template is a light grey band (`CommunityReport.tsx`). Notices open with a quiet "Open".
- Every `data-testid` stayed. Checked with the screen check (`personal-c8.mjs`, 27 of 27), which now also takes a
  picture of each Community section (`look-community-<section>.png`, some dark, and one at phone width).

## Kept from the first design

- The line "Your data is stored on this device." always in sight under the menu (`personal-data-note`), now in grey
  with a small drive icon.
- The menu entries scroll on their own above a fixed bottom part (the line above, then the account and Settings).
- Group labels in sentence case ("My work", "Build", "Coming soon").
- The flat start rows on the Home page (icon, title, one line), one column on a phone, three from 640 px.
- The Home page and the recent apps fitting a phone width.
- Thin scrollbars.
- Open apps as quiet tabs (User mode tab strip): a light ground on the open one, no folder-tab borders.
- IBM Plex Sans (see Type).

## Gone

The frame and the sheet (the classes `.frame` and `.sheet` and the tokens `--frame`, `--frame-raised`,
`--frame-foreground`, `--frame-muted`), marigold (`--mark`, `--mark-foreground`), the saturated violet primary,
Anek Latin, the round top corner of the page, the coloured edition badge. Every ordinary token name and `@theme`
entry of before (`bg-card`, `border-border`, `text-primary`, `bg-canvas`, ...) is there.

## Colours

The values are the ones of before the first design (commit adf3201), unchanged. Neutrals are cool greys at hue 265,
the primary an indigo at hue 277.

| Name | Light | Dark | Used for |
|---|---|---|---|
| `--background` | `oklch(1 0 0)` white | `oklch(0.19 0.012 265)` | header, menu |
| `--canvas` | `oklch(0.955 0.004 265)` | `oklch(0.155 0.01 265)` | the page, the sign-in ground |
| `--card` | `oklch(1 0 0)` | `oklch(0.225 0.014 265)` | cards and panels on the page |
| `--foreground` | `oklch(0.21 0.02 265)` | `oklch(0.96 0.005 265)` | text |
| `--muted-foreground` | `oklch(0.52 0.02 265)` | `oklch(0.7 0.02 265)` | second text, icons |
| `--border` | `oklch(0.915 0.006 265)` | `oklch(0.31 0.015 265)` | hairlines |
| `--muted` | `oklch(0.965 0.005 265)` | `oklch(0.27 0.015 265)` | hover ground, search field |
| `--accent` | `oklch(0.955 0.02 277)` | `oklch(0.3 0.05 277)` | the menu entry you are on |
| `--primary` | `oklch(0.51 0.19 277)` | `oklch(0.68 0.16 277)` | main button, place you are, focus |
| `--destructive` | `oklch(0.58 0.22 27)` | `oklch(0.65 0.2 25)` | delete, errors |

The dark theme is its own palette (the earlier one), not an inversion: there the menu is lighter than the page too,
so the order of the surfaces is the same in both themes. The chart colours (`--viz-*`, kept equal to
`src/charts/palette.ts` by a test) are unchanged.

## Type

- **IBM Plex Sans for everything**, titles included, at a heavier weight (semibold) and a touch tighter
  (`letter-spacing: -0.01em` on `h1`, `h2` and dialog titles). Kept because the program works offline, so a face must
  ship as a file or be a system face; Plex is already shipped in `src/fonts` (Latin and Latin extended, normal and
  italic, about 125 KB), looks the same on Windows and Android, and its figures line up in tables. The system stack
  would mean Segoe UI on Windows and Roboto on the phone.
- **Anek Latin was removed**: a wide display face for titles is the kind of decoration the owner asked to drop. Its
  files and licence text are deleted from `src/fonts`, `src/fonts/fonts.css` no longer names it, and
  `THIRD-PARTY-NOTICES.md` was generated again (`npm run notices`; `npm run licences` OK).
- Sizes: Home title 24 px, page titles 20 px, section titles 14 px semibold, body 13 px (14 px in lists and forms),
  group labels 12 px medium grey.

## Files

`src/index.css` (palette, type, thin scrollbars), `src/fonts/` (Anek Latin removed), `src/portal/Shell.tsx` (header,
menu, page ground and padding, the device line, edition badge), `src/portal/UserMode.tsx` (tab strip; the User mode
launcher cards lost their gradient, lift and shadow), `src/portal/Home.tsx` (start rows, app cards),
`src/portal/kit.tsx` (page title, `Panel` without shadow), `src/portal/Auth.tsx` and
`src/portal/personal/ActivationScreen.tsx` (a bordered card on the canvas; the activation card shows the PA Studio
icon instead of an indigo tile), `src/portal/ComingSoon.tsx` (grey icon, no tile, no shadow),
`THIRD-PARTY-NOTICES.md` (generated).

The same shell is the suite's, so the suite gets the same look.

## Checked

- Looked at in a browser, light and dark, at 1360 px and at 390 px: Home, Tables, Settings and the menu drawer of the
  suite shell (demo mode, a second Vite server without the API, port 5181), the PA Studio shell (Home, Tasks, the
  menu with the device line, the drawer at 390 px) by giving the demo state a Personal product in the page, and the
  first-run screen (the same frame as sign-in) light and dark on the dev server. Fixed after looking: the page had
  8 px sides on a phone (now 16 px).
- `npx tsc -p tsconfig.app.json --noEmit`: clean.
- `npx vitest run src/portal src/charts`: 14 files, 224 tests passed.
- `npm run notices` and `npm run licences`: OK.
- Afterwards, on the built program with a database: the screen check `scripts/exit-check/personal-c8.mjs` with
  `LOOK=1`, 27 of 27, which also takes the pictures (`look-*.png`, light and dark) of Home, Tasks, Notes, Tables,
  Apps, Automations, Templates, Assistant, Community, Phone and Settings.
- The webinar slides and the one-page handout (`docs/launch/webinar`) use the same colours and fresh pictures.

## Not checked or not done

- The Assistant and Community pages and the sign-in form itself were not seen: they need the server with a database,
  and the dev server here has none set up. Their own files use the ordinary tokens, so they take the palette, and
  the screen check afterwards took pictures of them (see above); the sign-in form was not looked at.
- Settings still shows its section labels in capitals ("ACCOUNT", "SECURITY"); that is in `Settings.tsx`, outside
  this pass.
- Contrast was judged by eye; the palette is the one used before the first design. No full accessibility review.
- The Studio and the flow designer keep their own bars; they take the palette but were not laid out again.
