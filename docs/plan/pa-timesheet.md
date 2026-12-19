# PA Studio: the Timesheet template

A one-page timesheet for a one-person business: freelancers, consultants, tutors, anyone who bills by the hour. It is in
PA Studio's Marketplace as `builtin.pa-timesheet` (format 2, kind solution, no dependencies). Install it with or
without the sample week. It was made for the phone first; the computer shows the same page at phone size.

## What "on the Marketplace" means here

PA Studio's Marketplace page lists the built-in templates of the allow-list `PERSONAL_BUILTIN_TEMPLATES`
(`server/core/templates/routes.ts`), next to the person's own published templates. A built-in template is a sealed file
in `server/core/templates/builtin/` (listed in `index.ts` and `manifest.json`) that ships with the install. So the
Timesheet is on the Marketplace once it is:

1. written by `scripts/personal/samples/timesheet.mjs` to `builtin/pa-timesheet.json` and sealed (`manifest.ts --write`);
2. listed in `builtin/index.ts`;
3. on the allow-list.

Community listings (`/personal/community/listings`) are something else: a person makes one of their OWN templates
public through the gateway. A built-in template is not posted there. Nothing here deploys the site or the gateway or
posts anything publicly; the Timesheet reaches people with the next release of PA Studio.

## What it holds

| Slot | Table | Columns |
|---|---|---|
| Entries | `TimeEntries` (primary Project) | Project ("Project or client", required), Note, WorkDate ("Date", required), Started ("From"), Ended ("To"), Hours (decimal; blank while the timer runs), Billable (default true) |

- A running timer is an entry with From and no To. Only one runs at a time.
- Time added by hand is either from–to (Hours is worked out; a "to" before the "from" goes past midnight) or just hours
  (From and To stay blank).
- **Sample rows:** a made-up week, Monday 14 to Saturday 19 December 2026: 11 entries (`SAMPLE …` projects), 28.5 hours,
  26 of them billable. "Remove sample data" takes them out.

## The page (390x844, responsive)

- **Top:** the name, "This week" or "Week of …", and **Share CSV**.
- **Week:** ‹ and › move a week; a card with the week's total and its billable part.
- **Timer card:** a project or client, an optional note and **▶ Start**. While it runs: the project, "since 9:14 AM",
  a clock that ticks every second (a hidden Timer UI component sets `varNow`) and **■ Stop**, which writes To and the hours.
- **Day strip:** Mon–Sun with each day's hours. A tap shows that day only; a second tap shows the whole week again.
- **Entries / By project:**
  - Entries: the week grouped by day, newest day first ("Today", "Yesterday", "Wednesday 16 Dec"), each day with its
    total, and its entries: project, from–to or "By hours", the note, the hours, a Billable chip and ▶ to start the
    timer again on the same project. A tap on an entry opens it to change or delete.
  - By project: each project's total, its billable part, the number of entries and a bar of its share of the week.
- **+ Add time:** a sheet with the date, "From – to" or "Hours", the project or client, a note and Billable.

### CSV

Share CSV makes `Timesheet <monday>.csv`: Date, Day, From, To, Hours, Project or client, Note, Billable, one row per
entry in order, then a totals row (week total, billable). It starts with a byte-order mark so Excel reads ₹ and Hindi
names. The page builds the text and calls `Download("data:text/csv;charset=utf-8," & EncodeUrl(csv), name)`:

- `Download(url [, fileName])` now takes a file name. A `data:` address becomes a file (`src/runtime/download.ts`):
  - on the computer, a download (the desktop app asks where to save it);
  - in a phone browser that can share files, the Share / Download bar of Print;
  - in the phone app, the phone's share menu with the CSV text (the WebView neither downloads nor shares files a page
    made; sharing a real file from the phone app would need an APK change).
- Any other address opens in a new tab as before.

### Delegation

Every formula over the table translates for the server (checked by `timesheet.test.ts`). The week's list and the
per-project totals read the week once (`FirstN(…, 2000)`) and group it in the browser.

## Design reference (patterns only, nothing copied)

Looked at timesheet and time-tracker screens on Dribbble (public search pages; Mobbin asks for a sign-in, so it was not
used). What was taken:

- The running timer as the main card at the top, with large figures and one clear Stop.
- A Mon–Sun strip with each day's hours, which also filters the list to that day.
- Entries under day headings with the day's total on the right, newest day first.
- A "grouped by project" view with a bar for each project's share of the week.
- ▶ on a past entry to start the timer again on the same project, so the phone needs little typing.
- Left out: bright gradients, big donut charts and calendar grids. The page keeps PA Studio's quiet look: white cards on
  a light grey page, hairlines, indigo only for the main action and the place you are, muted chips.

## Files

- `scripts/personal/samples/timesheet.mjs`: the generator (run it after a change).
- `server/core/templates/builtin/pa-timesheet.json`, `index.ts`, `manifest.json`.
- `server/core/templates/routes.ts`: the allow-list.
- `src/runtime/download.ts`, `src/fx/functions/behaviour.ts`, `src/contracts.ts`, `src/runtime/host.ts`: Download with a
  file name.
- Tests: `server/core/templates/timesheet.test.ts`, `personal-builtin.integration.test.ts`, `catalogue.test.ts`,
  `packs.integration.test.ts`, `src/runtime/download.test.ts`, `src/fx/behaviour2.test.ts`.

## Open

- Going live: the template ships with the next PA Studio build and release (the owner's decision).
- The sample week is fixed in December 2026; after that week it is reached with ‹.
- A real CSV file from the phone app (not only its text) needs a change in `phone/android` (a FileProvider share).
