# The look of PA Studio (3 Dec 2026)

What the pages look like, why, and where it lives in the code. The owner asked for a short look at current UI and
UX practice and a new design of the interface. This is the first pass: the frame, the colours, the type and the
Home page. Pages keep their structure and every `data-testid`.

## What the short research said

Read on 3 Dec 2026. Most of it is trade writing, not measured research, so it is used as direction only.

- **Calm, dense, restrained.** Writing on product interfaces for 2026 agrees on clarity over decoration, a menu at the
  side that is always there on a wide screen, and dark mode designed as its own palette.
  ([saasui.design](https://www.saasui.design/blog/7-saas-ui-design-trends-2026),
  [dev.to](https://dev.to/thekitbase/saas-dashboard-design-trends-in-2026-with-examples-121m),
  [uxpin.com](https://www.uxpin.com/studio/blog/icon-design-trends/))
- **Ownership is hard to see.** The local-first essay asks for software that is fast, works offline and leaves the
  data with the person, and later writing notes that of these only speed shows in an interface by itself. The rest
  has to be said. ([inkandswitch.com](https://inkandswitch.com/local-first/),
  [hilton.org.uk](https://hilton.org.uk/blog/anytype-local-first))
- **People who are not programmers leave at the first unclear word.** Notes on no-code builders name three things:
  words from the system instead of the person's own, setup that needs a second tool, and no plain first step.
  ([indiehackers.com](https://www.indiehackers.com/post/why-are-no-code-app-builders-so-hard-to-use-dd4e35cef6),
  [userguiding.com](https://userguiding.com/blog/onboarding-for-less-tech-savvy-people))

What follows from it for PA Studio: say "this is on your computer" in the design itself and not only in a sentence;
keep the menu in plain words without shouting labels; keep one clear first step on the Home page.

## The idea

**The frame is your computer. The work is a sheet set into it.**

```
+----------------------------------------------------------+
| [icon] PA Studio  Hero      ( search )         o  o  (AR)|   the frame: ink violet, from the icon
| My work     .----------------------------------------------
|  > Home     |  Good evening, Asha                         |
|    Tasks    |                                             |   the sheet: light, the work
| Build       |  [Blank app] [Start with data] [Import]     |
|    Apps     |                                             |
| * Your data is stored on this device.                     |   marigold: "yours"
+----------------------------------------------------------+
```

- The header and the menu are one dark surface in the ink violet of the PA Studio icon. The page is a light sheet
  with one round corner, lying in it.
- **Marigold is used for one meaning only: yours, here.** The icon of the page you are on, the mark beside
  "Your data is stored on this device." (now always in sight under the menu), and the badge of a paid edition.
  Marigold is the flower of Indian shop fronts and festivals, and the product is India-first.
- Buttons and links are the violet of the icon.
- The first idea was the usual light menu with a violet accent. It was dropped: it is what any product would get.
  Also dropped: group labels in capitals, three differently coloured icon tiles on the Home page, the gradient behind
  app pictures, arrows after link words, cards that lift on hover.

## Colours

| Name | Light | Dark | Used for |
|---|---|---|---|
| `--frame` | `#1a0b40` | `#0e0624` | header, menu, sign-in ground |
| `--primary` | `#6526ec` | `#a78bfa` | buttons, links, focus |
| `--mark` | `#f2a60c` | `#f5b63a` | "yours, here" (see above) |
| `--canvas` | very light violet grey | near-black violet | the sheet |
| `--card` | white | dark violet grey | panels on the sheet |
| `--foreground` | ink with a little violet | off-white | text |

All in `src/index.css`. Inside the frame the ordinary names (`--foreground`, `--muted`, `--border`, ...) are set to the
frame's colours by the class `frame`, so the search field, the bell and the menu entries need no second set of
classes. The class `sheet` sets them back for a light panel inside the frame (the sign-in card). The chart colours
(`--viz-*`) are unchanged.

## Type

- **IBM Plex Sans** for everything read or typed. The brand notes already name it; its figures line up in tables.
- **Anek Latin** (Ek Type, India) for page titles and the product's name, set a little wide. It has a Devanagari
  sibling for a later Hindi interface.
- Both are shipped as files in `src/fonts` (Latin only, about 310 KB), because the program works with the internet
  off. Both are under the SIL Open Font License 1.1; the licence texts are next to the files, the licence check
  (`npm run licences`) covers the folder and `THIRD-PARTY-NOTICES.md` lists them. **The owner should know two fonts
  were added**; the project already ships Noto Sans under the same licence for printing.

## What changed in the code

`src/index.css` (colours, type, thin scrollbars), `src/fonts/`, `src/portal/Shell.tsx` (frame, sheet, menu, the
device line), `src/portal/UserMode.tsx` (open apps as pills in the frame), `src/portal/Home.tsx` (start cards, a
Home page that fits a phone), `src/portal/kit.tsx` (page title, empty state), `src/portal/Auth.tsx` and
`src/portal/personal/ActivationScreen.tsx` (a light card on the frame's ground), `src/portal/ComingSoon.tsx`.

The same shell is the suite's, so the suite gets the frame too.

## Checked

- `personal-c8.mjs`: 26 of 26 with the new look. With `LOOK=1` it also takes pictures of eleven pages, light and
  dark, and of the Home page and the menu at phone width (`look-*.png`); a person looks at those, nothing passes
  or fails.
- The full test suite: 3543 passed, 160 skipped. A first run, made while other heavy work ran on the same machine,
  failed two tests in code this change does not touch (the desktop install swap, the sign-up page); both pass alone
  and in the second full run.
- The type check of the pages (`tsconfig.app.json`) is clean. The server's was not run again: no server code changed.
- `npm run licences`: OK.

## Not done in this pass

- The Studio (the app designer) and the flow designer keep their own bars; they take the new colours and type but
  were not laid out again.
- No page was restructured. The Community page still uses half the width on a wide screen.
- The Automations page is titled "Flows" and its button says "New flow", while the menu says "Automations". One
  name should win.
- Contrast was judged by eye and by the numbers for the main pairs (violet on white about 6.9 to 1). No full
  accessibility review.
- The phone app's own copy of the pages gets the look at its next build; not built or looked at here.
