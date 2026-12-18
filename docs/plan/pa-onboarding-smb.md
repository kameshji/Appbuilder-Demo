# PA Studio: onboarding a new small business (plan, 17 Dec 2026)

PA Studio aims to be the one place a small business runs from: sales, bills, GST, customers, suppliers, staff and pay, mail, calendar, tasks, notes and the assistant. Onboarding has one job: **in ten minutes the owner has made a real bill and can see who owes them money.** Everything else can wait for later.

## Where we are today

The first run is one dialog (`src/portal/personal/WelcomeSetup.tsx`). It asks:

- the type of business (7 kinds);
- what the business sells (starter items);
- what the owner wants help with first;
- the assistant's language;
- whether to show the builder.

What is missing for a business:

- **Business details:** there is no name, address, phone, logo or UPI ID to print on a bill. For now only a GST registration carries a legal name.
- **GST:** this is set later, on the Business page.
- **Money already owed:** there are no opening balances (cash, bank, who owes you, whom you owe). Without them the Summary is wrong from day one.
- **Staff:** staff cannot be added during setup.
- **AI model:** choosing a model happens on the Assistant page, and no one is sent there.
- **What comes after:** once setup ends there is no next step and no checklist.
- **Sharing a bill:** a bill cannot be shared as a PDF or on WhatsApp. That is the first thing an owner will want.
- **Moving in:** there is no way to bring in an existing Excel sheet or contacts.

## The flow

### 1. First launch: the setup, about 3 minutes

Setup is a short series of screens: one question per screen, a progress line at the top, and "Skip" on every screen. Everything can be changed later in Settings, under Your business. Language is asked first, and every later screen appears in that language.

| # | Screen | Asks | Fills |
|---|---|---|---|
| 1 | Language | English, Hinglish, हिन्दी | `profile.language` |
| 2 | Your business | Name, type, city and state, phone. UPI ID and logo are optional. | the new business details (`ab_biz_profile`) |
| 3 | What you sell | Starter items for the type, all ticked, with a price box next to each. Add your own. "Import from Excel". | `ab_gst_items` |
| 4 | GST | "Are you registered for GST?" If yes: GSTIN (the state fills itself), regular or composition. If no: bills say "Bill". | `biz.start` (as the Business page does today) |
| 5 | Money today (optional) | Cash in hand, bank balance, "who owes you" (name and amount, a few rows), "whom you owe" | opening journal entries and parties |
| 6 | Staff (optional) | "Anyone working with you?" Name, monthly or daily pay, amount (a few rows) | `ab_biz_employees` |
| 7 | Assistant | Choose: on this computer / PA Studio AI / your own key. The owner types the key himself. | model settings |

The last screen is a **"Make your first bill"** button. It opens the bill dialog with one customer and one item already chosen. Once the bill is saved, the owner can share it as a PDF or on WhatsApp. That is the first win.

Two ways in, on the first screen:

- **Fill it in** (the screens above).
- **Tell the assistant:** "Meri kirana dukaan hai Indore mein, 2 ladke kaam karte hain…". The assistant fills the same fields using the business tools, then shows one card with all the details to check and save. This way needs a model to be set, so it appears only when one is.

There is also **Try with sample data**, which opens a ready-made demo business. A banner says "This is sample data", with a "Start my own business" button. That button removes the demo and opens the setup. The demo lives in its own book, so it never mixes with real entries.

### 2. The first week: a "Getting started" card on Today

The card shows a progress ring and 6 to 8 steps. Each step opens its page. The card disappears when every step is done or when it is dismissed.

1. Make your first bill, and share it.
2. Record a payment you received.
3. Add your customers. You can bring them in from your phone (Phone link) or from Excel.
4. Add your suppliers and one purchase.
5. Pay staff once (only if staff were added).
6. Link your phone.
7. Choose where backups go.
8. Connect your mail (optional).

Short notes, shown on Today and in the owner's language:

- **Day 2:** "Ravi owes ₹1,585 for 9 days. Send a reminder?" The reminder is a draft the owner sends.
- **Day 7:** "Your first week" summary.
- **1st of the month:** "Pay due: Sunil ₹12,000".
- **Month end:** "GST summary for your accountant", as an export.

### 3. Words that fit the business

Each type uses its own words and turns on its own parts. The tables stay the same; only the labels and starter items change.

| Type | "Customer" is called | Turned on first |
|---|---|---|
| Shop or trader | Customer | Bills, credit (udhaar), suppliers, stock (later) |
| Clinic | Patient | Appointments, bills, follow-ups |
| Salon or studio | Client | Appointments, staff pay |
| Services | Client | Quotes, then bills; jobs as tasks |
| Rentals | Tenant | Monthly rent bills, deposits |
| Delivery round | Customer | A monthly bill per customer from daily quantities |
| **Workshop or maker** (new) | Customer | Orders with an advance, buying material, staff on daily pay |
| **Food or restaurant** (new) | Customer | Daily sales, buying raw material |

## What has to be built

**Phase A: the setup and the first win (built 18 Dec 2026)**

What was built differs from the plan above in three places:
- The setup screens are in English. Only the assistant and the WhatsApp message use the chosen language.
- The AI model is not a setup screen. It is a step on the Getting started card, which opens the Assistant page.
- Connecting mail is not on the card.

Where it is in the code:
- Setup: `src/portal/personal/WelcomeSetup.tsx`.
- The card: `src/portal/personal/GettingStarted.tsx`.
- The bill view: `src/portal/business/BillView.tsx`.
- Server: `POST /business/extra`, `POST /business/opening` and `GET /business/bills/:kind/:id/print` in `server/core/business/`.
- Opening balances: `ab_biz_bills.opening`, posted against Capital. They are counted in what is owed, never as a sale.

- Business details: a table, a Settings section, and the details on the bill (name, address, phone, UPI ID, logo).
- The stepped setup that replaces today's single dialog. It keeps the existing test ids where it can.
- Opening balances: journal entries in the books, with parties made from the names.
- The bill as PDF (print view) and a WhatsApp share link (`wa.me` with text and the amount). A UPI QR on the bill when a UPI ID is set.
- The "Getting started" card on Today.
- Tests: every setup screen, skip on each screen, opening entries in the books, bill PDF.

**Phase B: easier moving in (built 18 Dec 2026)**

What was built differs from the plan below in three places:
- The sample is not in a book of its own. It goes into the person's own business, only while that business is empty, and is marked as a sample. "Start my own business" removes everything in the business and its books.
- Each type has its own words for the people it sells to (Patients, Clients, Tenants) and its own starter items. The "Turned on first" column above is not built.
- Import reads the first sheet only, up to 2,000 rows and 5 MB. A name that is already there is skipped, with what it owes.

Where it is in the code:
- Server: `server/core/business/onboarding.ts`; routes `POST /business/import/read`, `POST /business/import`, `POST /business/sample` and `POST /business/sample/remove`.
- The assistant's `set_up_business` tool, in `server/core/assistant/business-tools.ts`. It is shown first, like every write.
- The import dialog: `src/portal/business/ImportDialog.tsx`, under "From Excel" on the customers and products tabs.
- The two other ways in are on the first setup screen.
- The words: `wordsFor` in `src/platform/business-starter.ts`.


- Import customers, suppliers and products from Excel or CSV. The app offers a template file, and the owner checks the matched columns.
- The setup done by talking to the assistant (the "Tell the assistant" way in).
- Sample data in its own book, with a "Start my own business" button that removes it.
- The words for each type, and the two new types.

**Phase C: staying with the owner (built 18 Dec 2026)**

What was built:
- Notes on Today, one at a time, each put away for good with its close button: day 2 (money to come in), the first week, the month end, monthly bills to make, and stock running low. They show once the Getting started card is finished.
- Reminders: a "Remind" link next to each person under "Who owes you" on the summary. It opens WhatsApp with a polite message in the chosen language (the amount, since when, and the UPI ID) and records the day of the reminder. It is a WhatsApp message only; mail is not built.
- Monthly bills: set once per customer (lines, day of the month). They are made for a month in one step, with this month's quantities editable (for a delivery round), and never twice for the same month.
- Stock: on hand = the last count, plus purchases and minus sales since. "Count stock" corrects it, and "Order at" flags a product as low.
- Tally: customers, suppliers and stock items from a Tally masters XML export (UTF-16 or UTF-8), through the same import. Vyapar's Excel export goes through the Excel import.
- Printer (not in the plan; the owner asked for it): choose a printer, A4 or a 58/80 mm receipt roll, copies, and print each sale as soon as it is saved. In the app the bill goes straight to the printer (`desktop/printer.mjs`). In a browser the print window opens. Not yet tried on a real thermal printer.

Where it is in the code: `server/core/business/upkeep.ts`, `src/portal/business/Upkeep.tsx`, `src/portal/business/paper.ts`, `src/portal/business/PrinterDialog.tsx`, `src/portal/personal/BusinessNote.tsx`.


- The Day 2 / Day 7 / month notes.
- Reminders for money owed, as drafts for WhatsApp or mail.
- Monthly bills for rentals and delivery rounds.
- Stock counts for shops.
- Import from Tally and Vyapar exports.

## Rules that stay

- GST bills go only through the GST engine and carry the notice "check with your accountant". We never claim compliance.
- The owner enters keys and passwords himself. Setup never asks for them in any other place.
- No usage data leaves the computer without the owner's consent. Any counters, such as "time to first bill", stay local.

## Decisions for Boss

1. **Default way in:** fill it in, or tell the assistant? My suggestion: fill it in by default, with "Tell the assistant" next to it.
2. **Sample data:** show "Try with sample data" on the first screen?
3. **New types:** add "Workshop or maker" and "Food or restaurant" now?
4. **Opening balances:** ask in setup (screen 5), or only on the Getting started card?
