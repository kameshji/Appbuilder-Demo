# PA Studio: the WhatsApp CRM template

A ready-made CRM for a one-person business that talks to its customers on WhatsApp. It is in PA Studio's Marketplace as
`builtin.pa-whatsapp-crm` (format 2, kind solution, no dependencies). Install it with or without the sample rows.

## What it holds

| Slot | Table | Columns |
|---|---|---|
| Contacts | `CrmContacts` (primary Name) | Phone (+91 by default), Email, Company, Source (choice), Tags, Stage (New lead, Contacted, Interested, Quote sent, Won, Lost), DealValue (₹), LastContacted, NextFollowUp, Notes ("About") |
| Notes | `CrmNotes` (primary Note) | Contact (lookup, cascade), Kind (Note, WhatsApp, Call, Visit, Follow-up), At (default Now()) |
| Messages | `CrmMessageTemplates` (primary Title) | Body with `{name}` and `{amount}`, Language, Position |

- **Reference rows (kept by "Remove sample data"):** 8 messages in English and Hinglish: Greeting, Namaste, Price quote,
  Payment reminder, Order ready, Festival offer, Thank you, Checking in.
- **Sample rows:** 12 made-up contacts (`SAMPLE …`, numbers +91 90000 1000N) across every stage, and 13 notes.
  Together they are 25 rows.

## The two apps

- **WhatsApp CRM** (1600x900, scale "fit"):
  - Pipeline: a kanban board with a deal value total over each column. Drag a card to change its stage.
  - Contacts: a list, a detail panel with the stage, the next follow-up (Set / Tomorrow / In 3 days / Next week) and the
    notes newest first, plus an edit sheet.
  - Follow-ups: overdue and due today, each with WhatsApp, +3 days and Done.
  - Message templates: create, edit and delete messages.
- **WhatsApp CRM on the phone** (360x800):
  - A due / open / all list.
  - A contact screen where tapping a message opens WhatsApp.

## Message on WhatsApp

The app fills the chosen template (the `SAMPLE ` label is left out of `{name}`; `{amount}` is the deal value). It then
calls `Launch("https://wa.me/<digits>?text=<EncodeUrl(text)>")`:

- Ten digits get 91 in front, and a leading 0 is replaced by 91.
- WhatsApp opens with the message ready, and the person presses Send there. Nothing is sent by the app.
- The contact's LastContacted is set to now, a New lead becomes Contacted, and a `WhatsApp opened: <title>` note is
  logged.

## Edition rule

`PERSONAL_BUILTIN_TEMPLATES` in `server/core/templates/routes.ts` is the PA Studio allow-list:

- Only the ids on it are listed, described, planned, installed and upgraded there.
- Every other built-in answers 404, like an unknown id.
- Outside PA Studio nothing changes.

## Files

- **Generator:** `scripts/personal/samples/whatsapp-crm.mjs` writes `server/core/templates/builtin/pa-whatsapp-crm.json`
  and seals the manifest. Edit the generator, never the JSON.
- **End to end:** `scripts/personal/samples/whatsapp-crm-try.mjs` installs through the Marketplace dialog with the sample
  rows, checks the column totals, the filled message and the `wa.me` href (with `window.open` trapped), the
  LastContacted update and the logged note, and runs the phone app. It takes screenshots as it goes.
- **Tests:**
  - `server/core/templates/personal-builtin.integration.test.ts` covers the allow-list and the install, sample and
    uninstall.
  - `builtin-packs.integration.test.ts` covers it like every built-in.

## Known limits

- The sample dates are fixed (December 2026), so "due today" in the sample matches only around then.
- A running server reads the built-in packages once at start. Restart it after regenerating.
- Runtime: `Sort(AddColumns(Table, …), …)` returned 4 empty records on the first open of an app (server mode), while
  `AddColumns(Sort(Table, …), …)` is right. The board uses the second form. The bug itself is not fixed (src/runtime).
