# PA Studio: AI first, chat first (analysis and proposal, 2026-12-07)

## Why

At the webinar (6 Dec 2026), attendees said PA Studio is hard to understand and use. It looks like a tool for developers, but it was meant for small business owners.

Bookings: English session 4 (two of them look like tests), Hinglish session 0. Actual attendance is in Google Meet, not in our records. This is a small sample, but the feedback matches what the product shows first.

## Where the app stands today

- **Home** says "What would you like to build today?" and offers Blank app, Start with data and Import package. Below that it shows recent apps. (`src/portal/Home.tsx`)
- **The menu** is one long list. My work has 8 items. Build has 9: Apps, Tables, Data model, Automations, Connections, Dashboards, Print templates, Templates and Marketplace. (`src/portal/personal/nav.ts`)
- **The first run** asks only for the licence. It asks nothing about the business, and no business-type starters are bundled. Rentals and Daily Rounds exist only as YAML files in `docs/samples/`.
- **The assistant** has a full page plus a floating button on every page.
  - It can read and write tasks, notes, clips and table rows, search the web, and message Community connections.
  - Every write waits for approval, and the approval card can be edited.
  - It cannot create a table or an app, cannot send e-mail, and cannot show a table or chart in the chat (text, links and approval cards only).
- **The phone** opens Home, with Tasks, Notes, Clipboard, Assistant and Community.

The parts an AI-first product needs are already here: an assistant on every page, approvals, tools across the apps, Mail, tables, rule-based app generation from tables (`src/autoapp/`), and the phone. What is wrong is the order. The builder comes first, and the assistant is one menu item among 20.

## What others do (desk research, links in the notes below)

- **Shopify Sidekick** shows a few cards on Home, built from the store's own data. A card opens a chat with a to-do list. Nothing changes until the owner approves.
- **Microsoft 365 Copilot (2026)** is built around chat: pinned agents, a Tasks tab for long jobs, and a builder one step away.
- **Softr, Glide and Airtable Omni** build the tables, pages and logic from one prompt. You can switch to the visual editor at any point.
- **Zapier Copilot** offers two ways to build: "build it for me" or "ask me at each step". Every result opens in the normal editor.
- **Lovable** has Chat, Plan and Build modes. Every change is saved as a version and can be undone.
- **Notion Agent** lets you undo any change it made.
- **Generative UI:** the agent returns a structured description of a table, card or form, and the app draws it with its own components.
- **Indian small businesses**
  - About 97% of retail MSMEs use WhatsApp, and about 60% sell through WhatsApp Business.
  - The main barriers are reluctance to adopt new technology and cost.
  - 56% prefer English in apps and 25% prefer Hindi, so offer a choice rather than assuming Hindi.
  - AI use is low today (about 15–25%), although most say they plan to use it.
- **Known failures of chat-only apps**
  - An empty box gives people no idea what to ask. Suggestions tied to the owner's real work fix this; generic ones get ignored.
  - Features are hard to find. Buttons beside the input help.
  - The AI can say "done" when the action failed. Only the system's own result should count as done.

## The proposal: one product, three levels

| Level | Who | What they use | What they never have to see |
|---|---|---|---|
| **Ask** | No technical knowledge | Today cards, chat, voice, results shown as screens, WhatsApp share | Tables, UI components, formulas |
| **Adjust** | Excel-level | Forms and sheet-like lists on any result: add a column, change a field, set a reminder | The canvas |
| **Build** | Good technical knowledge | Today's full studio, data model, automations, marketplace | Nothing hidden |

Every result has a quiet "Show how it's built" link that opens the next level. One product with one set of data; the levels only change what is shown first.

### 1. Home becomes "Today"

- At the top, an ask box with a microphone and a language choice (English, Hindi, Hinglish).
- Below it, three to five cards from the owner's own data. Examples: "4 bills unpaid, ₹18,400", "Rice stock below 10 kg", "3 follow-ups due today", "2 new leads in Mail".
  - Tapping a card opens the chat with a short checklist of what it will do.
  - A card can be dismissed.
- On a new install with no data, the cards are starter jobs for the owner's business type, for example "Track my stock", "Send bills on WhatsApp" or "Keep my customer list".
- Recent apps and pinned dashboards move below the cards.

### 2. Chat that shows screens, not paragraphs

- New answer blocks:
  - a table of rows, with a "Open as a list" button
  - a record card
  - a bill or invoice preview
  - a small chart
  - a form to fill in
- Text is only for explaining. The assistant sends a structured block, and PA Studio draws it with its own UI components.
- Writes keep today's approval cards. New: "Approve for this chat", and an "Undo" on the receipt.
- A step shows done only when the server confirms it. Otherwise it says "not done" with a retry.

### 3. New assistant abilities, in order of value for owners

1. **Set up my business from a sentence.** "I run a kirana shop, I want stock and udhaar." The assistant proposes the tables (Customers, Stock, Udhaar) and a simple app as an editable plan. It builds them only after a yes, using `src/autoapp/` for the screens.
2. **Add and change records by talking:** "Ramesh ne 500 diye", "50 kg chawal aaya". (`create_row` and `update_row` exist; they need table matching and Hinglish phrasing.)
3. **Answer questions as tables or charts:** "Kis kis ka paisa baaki hai?", "Is mahine kitna becha?"
4. **Send through Mail and WhatsApp.** Sending e-mail through the new Mail module needs approval every time. WhatsApp share is a share link or the phone's share sheet; the WhatsApp Business API comes later.
5. **Reminders and follow-ups.** Automations are created from chat and shown as a plain sentence ("Every Monday 9 am, send me unpaid bills"). Show how it's built opens the automation.

### 4. First run asks three questions

1. What is your business? (Shop / trader, Clinic, Salon, Services, Rentals, Other)
2. What do you want help with first? (Stock, Bills and payments, Customers and follow-ups, Staff, Appointments)
3. Which language? (English, Hindi, Hinglish)

The answers pick the Today cards, the starter app (Rentals and Daily Rounds become bundled starters) and the assistant's tone.

### 5. A shorter menu, in plain words

Ask level:
- Today
- Chat
- My business: the owner's own lists under their real names, such as Customers, Stock and Bills
- Mail
- Tasks
- Notes
- More

Build level: everything that exists today, under one "Build" entry. Words like "Tables", "UI components", "Data model" and "Connections" appear only inside Build. The level switch lives in Settings and is also offered by "Show how it's built".

### 6. Phone

The phone opens to Today and Chat, with voice first. Holding the assistant button records a voice note. Results can be shared to WhatsApp in one tap.

## How each kind of owner would use it

- **No technical knowledge (a kirana owner)**
  1. First run: Shop, Stock, Hinglish.
  2. Today offers "Track my stock". One yes, and a Stock list and phone screen appear.
  3. Every day: "10 packet Maggi bika" by voice. A low-stock card comes up every morning.
  4. They never see a table designer.
- **Some technical knowledge (a clinic manager who uses Excel)**
  1. Says "patients aur appointments rakhna hai".
  2. Opens the result as a list and adds a column "Next visit".
  3. Asks for a reminder 1 day before, and approves the plain-sentence automation.
- **Good technical knowledge (a trader with a part-time IT person)**
  1. Starts the same way.
  2. Uses Show how it's built to open the app in the studio, adds a print template for bills, and connects the bank sheet.
  3. Shares the app as a template.

## Phases

| Phase | What | Size |
|---|---|---|
| 1. Quick wins | Today Home with an ask box and suggestion chips, the shorter menu with the Build group, plain words at the Ask level, first-run questions, bundled starters (Rentals, Daily Rounds) | about 1 week |
| 2. Chat shows screens | Table, card, chart and form blocks in chat; Undo on receipts; "Approve for this chat"; done means confirmed | about 1–2 weeks |
| 3. Build from a sentence | Plan, then build tables and an app; records by talking (Hinglish); answers as tables and charts | about 2 weeks |
| 4. Reach | Send through Mail with approval, WhatsApp share, voice on the phone, reminders from chat, Today cards from real data | about 2 weeks |
| 5. Do more | Automations from a sentence and a morning brief, bills from chat, phone chat first (native mic, share menu) | about 2 weeks |

Sizes are rough guesses, to be firmed up per phase.

### Phase 1 as built (2026-12-07)

- **First run** (`src/portal/personal/WelcomeSetup.tsx`) asks three questions: the business, what to help with first, and the language. It also has a line "I also want to build apps myself". The answers are stored with the assistant's settings (`business` in `server/core/assistant/settings.ts`), so a paired phone sees them too. They tell the model the business and the language (`businessPrompt`). They can be changed later in Settings > Your business.
- **Today** (`src/portal/personal/TodayHome.tsx`):
  - An ask box with examples in the chosen language. It opens Chat in a new conversation (`askAssistant` / `takeHandoff`).
  - Cards for the business (`jobsFor` in `business.ts`), of three kinds:
    - a **ready list and app** (kit): the plan is shown first, then a list and an app are made through the existing table and auto-app code, with no AI;
    - a **ready-made app**: Rentals or Daily Rounds, which now ship in `server/core/personal/samples/` and are served by `GET /api/v1/personal/samples`;
    - an **ask** card: something the assistant can already do.
  - Below the cards: the person's apps with an Open button. The builder's start cards appear only at the Build level.
- **Menu** (`nav.ts`, level `ask`): Today, Chat, Mail, Tasks and Notes first. "More" and "Build" are one line each that opens.
- Not yet: the assistant making lists from a sentence (phase 3). Until then, the setup cards use ready lists instead of the AI.

### Phase 2 as built (2026-12-07)

- **Views in chat** (`ChatViews.tsx`, `viewFor` in `platform/assistant-ui.ts`): tasks and list rows show as a small table (at most 20 rows, 8 columns), a new or changed item as a card, and the new read tool `summarize_table` (group by a column, count or add up; dates by month; 12 largest groups) as a bar chart. Built only from the tool's result, never from the model's text. Each has Open.
- **Undo on receipts** (`server/core/assistant/undo.ts`, `POST /assistant/chats/:id/undo`): new task, note, row: deleted; changed task, note text, row: put back. The plan stays on the server (never sent to the model). Once only; refused when the item was changed again since (version check), and for repeating tasks.
- **Approve all**: when one answer asks for the same change several times, the card lists the others and "Approve all N" runs them, each checked again. Instead of "approve for this chat": after the assistant has read outside text (mail, web, notes), every change must still be seen.
- **Done means confirmed**: a change that failed shows "Not done: reason" in red; when the person approved some changes and some failed or were turned down, a last line says "Changes: X done, Y not done, Z turned down by you."
- Checked in the trial copy with a scripted model (no real model): Approve all, Undo, Undone, the tasks table.

### Phase 3 as built (2026-12-07)

- **Set up lists from a sentence** (`server/core/assistant/setup.ts`, tool `set_up_lists`): the model proposes lists and their columns; the chat shows them as a plan card (PlanCard) where the person renames, changes a type, adds or removes a column or a list. Only after Approve are the lists made, through the same route as New table (its checks, names and audit). Under the new lists, "Make an app for it" builds the app with the same generator as Today's kits and opens it. At most 6 lists of 12 columns; a list that exists already is refused without asking.
- **Entries by talking:** lists and columns are found by a loose name ("khata", "customer" for Customers), never a guess between two. `read_rows` gets `find` (looks in the main column); the new `add_to_row` adds to or takes off a number ("Ramesh ne 500 diye": Paid 200 becomes 700, shown before Approve, with Undo). A short prompt tells the model how to treat such sentences.
- **Questions with filters:** `read_rows` and `summarize_table` take up to 3 filters (is, more than, contains, empty...) and a period (today, this week, this month, last month, this year). `summarize_table` takes `minus` for what is still due (Amount minus Paid per customer, those at zero left out) and gives the total, shown under the chart.
- Tables and cards in chat no longer show system fields (id, created on, owner). Receipts say "List", not "Table".
- Checked in the trial copy with a scripted model: kirana sentence, plan edited, list made, app made and opened, three entries with Approve all, "Ramesh ne 500 diye", "kis kis ka paisa baaki hai" as a chart with the total.

### Phase 4 as built (2026-12-07)

- **E-mail from chat** (tool `send_email`): plain text from the person's own account on the Mail page (the one named, else the first that can send), to at most 10 addresses. It always asks, like a message to a connection: the card shows from, to, subject and text, all editable, and says a sent e-mail cannot be taken back. No account, a wrong account or a bad address is said plainly before anything is asked. Accounts that sign in with Microsoft or Google cannot send yet (as on the Mail page).
- **WhatsApp** (tool `draft_whatsapp`): the assistant writes the message and the chat shows it with "Open in WhatsApp" (a wa.me link with the text, and the number when known; a 10-digit Indian mobile gets 91). Nothing is sent from PA Studio: the person presses send in WhatsApp. Every answer also has a small Share on WhatsApp button next to Copy.
- **Reminders from chat:** `create_task` takes `remind_at` (the person's local time) and `repeat` (daily, weekdays, weekly, monthly; the time and weekday or day come from the reminder). They use the existing reminder job and repeating tasks; the task card shows Reminder and Repeats. A time already passed is refused.
- **Voice:** a mic in the message box types what the person says (the browser's speech recognition, in the device's language); they still press send. Hidden where the browser has none; on Android phones the keyboard's own mic does the same. The Android app's own speech input came in phase 5.
- **Today from real data:** a "Due today" card lists open tasks due today and late ones (late first, at most 5), with All tasks.
- Checked with tests (the e-mail goes through the fake SMTP server in the mail suite) and in the trial copy with a scripted model. Not checked with a real AI model, a real mail account or real WhatsApp.

### Phase 5 as built (2026-12-07)

- **5a. Automations from a sentence** (`server/core/assistant/automate.ts`, tool `set_up_automation`): the model never writes a flow. It picks one of four ready recipes and fills in the list, the columns and when; the server turns that into a normal flow and saves it through the designer's own route (its checks, owner and audit). Recipes:
  - who still owes (Amount, or Amount minus Paid, by name, with the total);
  - tell me about each new entry in a list;
  - a morning brief of tasks due today or late;
  - totals of a list per day, week or month.
  Every automation only tells the person (the bell): nothing is sent out and no data is changed. The card shows the plan in plain words; when it runs can be edited before Approve. Undo deletes the flow. Only people who may build can make one.
- **5b. Bills from chat** (tool `make_bill`, read-only): from items the person names, or from a list's rows for one name (Amount, Paid, Due). The chat shows the bill with "Print or save PDF" (a clean page through the browser's print) and "Share on WhatsApp". It is a plain **Bill**, not a GST tax invoice: no GSTIN, tax lines or invoice numbering. Whether a person needs a tax invoice is a question for their accountant.
- **5c. Phone chat first:** the Android app gives the pages its own speech screen and share menu (`listen`, `share` in `MainActivity.java`, `phoneListen` / `phoneShare` in `src/phone/app-bridge.ts`). In the app the mic uses Android's speech input where the WebView has none; answers, WhatsApp drafts and bills share through the phone's menu (WhatsApp, SMS, mail...); bills show Share instead of Print there.
- Checked with tests (the dues reminder and the morning brief run as real flows and reach the bell; bills from a list and from items) and in the trial copy with a scripted model (automation card, Approve, receipt with Undo; bill, print page, WhatsApp text; the phone path with a stand-in for the app). The Java compiles; not checked on a real phone. Not checked with a real AI model.

## Decisions for the owner

1. **New installs:** start at the Ask level, with Build one click away (proposed), or ask on first run?
2. **First business types:** which three or four to support first (proposed: shop/trader, clinic, services, rentals)?
3. **WhatsApp:** share links first (free, now), or the WhatsApp Business API later (paid, needs Meta approval)?
4. **Positioning:** should the site and the webinar also change from "build the software your work needs" to something like "run your business by talking to it"?

## Check with real owners before phase 3

Talk to 5–6 owners for 15 minutes each, across the three levels; webinar attendees and the WhatsApp community are a start. Ask:
- which jobs matter most to them
- whether they would let the AI change their data after approving
- whether they would rather type or speak, and in which language

Desk research could not answer these.

## Notes: sources

- Shopify Sidekick: https://help.shopify.com/en/manual/ai-powered-tools/sidekick/pulse ; https://changelog.shopify.com/posts/proactive-business-recommendations-from-sidekick
- Microsoft 365 Copilot redesign: https://microsoft.com/en-us/microsoft-365/blog/2026/05/28/introducing-a-new-design-for-microsoft-365-copilot
- Softr and Glide: https://venturebeat.com/technology/softr-launches-ai-native-platform-to-help-nontechnical-teams-build-business ; https://thenextweb.com/news/8-best-ai-app-builders-for-2026
- Zapier Copilot: https://www.zapier.com/blog/zapier-copilot-guide
- Airtable Omni: https://support.airtable.com/docs/using-omni-ai-in-airtable
- Generative UI: https://docs.langchain.com/oss/javascript/langchain/frontend/generative-ui-overview
- Lovable: https://docs.lovable.dev/features/plan-mode ; https://docs.lovable.dev/features/projects/history
- Notion Agent: https://www.notion.com/en-gb/help/notion-agent
- Google People + AI Guidebook: https://pair.withgoogle.com/chapter/explainability-trust/
- MSMEs and WhatsApp (PayNearby): https://india.entrepreneur.com/news-and-trends/whatsapp-and-whatsapp-business-dominate-msme-landscape-with/476232
- India SME Forum / Ipsos: https://www.business-standard.com/industry/news/excessive-data-digital-tools-regulation-can-slow-msmes-expansion-survey-125031200652_1.html
- AI adoption: https://www.isas.nus.edu.sg/papers/ai-adoption-in-india-moving-the-needle-forward/ ; https://www.business-standard.com/industry/news/india-smbs-ai-adoption-linkedin-research-2025-125111301671_1.html
- Business AI on WhatsApp: https://about.fb.com/news/2026/05/introducing-business-ai-on-whatsapp-for-small-businesses/
- HDFC Vyapar AI: https://www.hdfc.bank.in/blogs/expert-talks/hdfc-bank-launches-vyapar-ai-to-simplify-digital-business
- Prompt suggestions (NN/g): https://www.nngroup.com/articles/prompt-suggestions/ ; https://www.nngroup.com/articles/prompt-controls-genai/
- False "done" claims: https://arxiv.org/pdf/2509.18970 ; https://arxiv.org/abs/2606.09863 (preprint)
