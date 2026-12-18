# PA Studio internal pages: a calm workspace (18 Dec 2026)

Scope: PA Studio's own pages (Today, Chat, Business, Mail, Tasks, Calendar, Notes, Apps, Marketplace, Settings), on
the desktop and at phone width. The owner asked for a quiet, classy, premium look, Gemini-like, in our own colours.
This is not a loud redesign: no new colours, no display typeface, no dark frame (the 3 Dec redesign was rejected for
that).

## References (Dribbble research, 18 Dec 2026)

| Reference | What we take |
|-----------|--------------|
| [Attio: Kanban view](https://dribbble.com/tags/crm-kanban) and [Stratis UI: CRM pipeline](https://dribbble.com/tags/pipeline) | White cards on a faintly cool canvas, hairline borders, one accent, small muted labels; colour only where it means something. |
| [Untitled UI: orders and invoices dashboard](https://dribbble.com/shots/17988646-Orders-and-invoices-dashboard-Untitled-UI) and [Quibill: invoice dashboard](https://dribbble.com/shots/25541285-Quibill-Invoice-Generator-Dashboard) | KPI tiles with a small label above a big number; a soft 1 to 2 px shadow instead of heavy borders; a faint band behind table headers. |
| [Maily: a clean mail inbox](https://dribbble.com/shots/9321381-Maily-A-clean-mail-inbox) and the [Email inbox tag](https://dribbble.com/tags/email-inbox) | Grey-scale chrome, so the content (mail, money, tasks) is what has colour. |
| Gemini's Windows app (the owner's own reference, 15 Dec) | The soft glow belongs to the moments where you talk to the assistant, not to every screen. |

## Decisions

- **The glow is for talking, the canvas is for working.** The drifting colour orbs (`.pa-sky`) now show only on
  Today and Chat (`Shell.tsx` sets `data-pa-sky` on those two pages). Every work page sits on a plain, faintly cool
  canvas (`oklch(0.982 0.003 265)`, dark `oklch(0.17 0.008 265)`).
- **One accent in the menu.** The menu icons are no longer one colour per page. They are all quiet grey; the page you
  are on gets an indigo-tinted pill and an indigo icon. Business and Socials now light up their entry too: they did
  not before.
- **Cards lift a little.** A soft two-layer shadow (`--pa-card-shadow`) and a slightly rounder radius in PA Studio
  (`--radius: 0.625rem`). Dialogs keep the suite's radius.
- **Page titles.** 22 px semibold, a little tighter, with the page icon in a small quiet tile (`.pa-title-icon`).
- **Empty states.** No dashed box: a quiet card with the icon in a soft indigo circle.
- **Phone width (below 640 px).**
  - Settings: the sections become a row of pills that scrolls sideways, and each setting stacks (label above the
    control). Before, the page was 900 px wide and scrolled sideways.
  - Apps: tiles in two columns. The bar keeps only Import and New.
  - Business: the KPI tiles and the cards fit the screen. Before, they ran off its right edge.
  - The bottom bar with the Striker (branch `claude/infallible-chatterjee-c7b55a`) is not merged here. Nothing in this
    change touches the phone's navigation, so the two fit together.
- **Accessibility.** Focus rings unchanged (ring on every control). The glow still stops for reduced motion. Grey
  icons use `--muted-foreground` on card and canvas (contrast above 4.5:1 for the labels beside them).

## Screens

Before and after (desktop 1440x900, phone 390x844, light and dark) come from a sandbox test copy
(`scripts/personal/samples/boot.mjs`, port 5436). They are kept outside the repository.
