# PA Studio: full feature list (18 Dec 2026)

Taken from the code on branch `claude/personal-edition-1f0fd5` and the specs in `docs/plan/`.

How to read the tags:
- No tag: the feature exists in code.
- **(planned):** in a spec only, not in code.
- **(held):** built, but switched off for end users until Boss releases it (`server/core/personal/previews.ts`).

"Exists in code" does not mean tested on a real device. For example, no real AI model has answered in any assistant test.

## Editions

| | Free | Hero | Super Hero |
|---|---|---|---|
| Tables | 25 | no limit | no limit |
| Automations | 10 | no limit | no limit |
| Whiteboards | 3 | no limit | no limit |
| Cloud features | none | each after its own consent | each after its own consent |
| Cloud automations | 0 | 8 | 40 |
| Updates | from the manifest's "free from" date | 2 years from purchase | for life |
| Marketplace | | | 10% off **(planned)** |
| Community: Circles you can join | 3 | 20 | no limit |
| Community: Circles you can own | 0 | 3 (25 members each) | 20 (100 members each) |
| Community: public listings | 1 | 10 | no limit |
| Assistant default model | Ollama on this computer | PA Studio AI relay | PA Studio AI relay |

Rules for every edition:
- Nothing opens before activation.
- The licence is checked online at least every 7 days. Without a check the install turns read-only; reading and export still work.
- The licence travels as a signed file in the download. An upgrade is a new download.
- One person and one environment only. A second sign-in is refused.
- A forgotten password is reset on the computer by proving the licence: the file, or the id and key. Five tries per 15 minutes.
- Free limits stop only new items. Known gap: restoring a backup can bring back more tables than the limit allows.

## My work

**Today**
- An ask box that hands the question to the assistant.
- Jobs suited to this kind of business. A "kit" makes a list plus an app, but only after "Make it".
- Two ready-made sample apps.
- A "Getting started" checklist, ticked from what is really done.

**Chat (assistant)**
- Models: the PA Studio AI relay; a local model (it detects Ollama, LM Studio, llama.cpp, Jan, vLLM, KoboldCpp, text-generation-webui, GPT4All); or the person's own OpenAI-compatible key, stored sealed.
- Budgets: 30k tokens per request, 300k per day, 12 tool steps.
- Read tools:
  - tables and rows, adding up a table;
  - notes, tasks, calendar, clips;
  - connections, apps, automations, dashboards;
  - business summary, knowledge search;
  - web search, reading a public page, opening a page in the browser.
- Every change asks "Approve" first, and each change can be undone from the chat.
- Deleting, sending a community message and sending an e-mail ask every time. Sending also needs the typed word "send".
- Built-in skills: Plan my day, Find in my workspace, Note taker, Task keeper, Follow up, Log to a table. The person can add their own skills.
- Like and dislike feedback on answers, and a full audit of what was done.
- "Make a bill" and "Draft a WhatsApp" only show the result. Nothing is sent.
- Build with AI: the chat on the left, the app, list, dashboard or automation on the right.
- Notices every 5 minutes, without using a model: no backup for 7 days, near an edition limit, community activity.
- **(planned):** reading the current browser tab, a written daily digest.

**Mail**
- Any IMAP/SMTP mailbox, with presets for StackCP, Gmail, Outlook/M365, Yahoo, Zoho and iCloud.
- Syncs every 5 minutes, plus IMAP IDLE.
- One combined inbox with a colour per mailbox.
- Archive, Delete, Spam, Star and read/unread, each with Undo for 15 minutes.
- Categories (Lead and Partnership start as important) and private notes per conversation.
- Write, Reply, Reply all, Forward.
- AI drafts and "improve my text". Nothing is sent until Send is pressed.
- **(planned):** OAuth sign-in (needed for Outlook/M365), attachments when writing, drafts, rich text, threads, other folders.

**Tasks**
- List and board views by status.
- Quick add with a due date.
- Reminders and repeating tasks.
- A daily "overdue and due today" notice.

**Calendar**
- Day, week, month and schedule views.
- Drag to add, move or resize an event.
- Repeating events, with skipping one occurrence.
- Tasks show on their due day.
- Guests are invited by mail, and their replies are read back.

**Business**
- Summary, Bills (sales and purchases), Customers and Suppliers, Products (stock and reorder), Staff and pay.
- Payments and opening balances.
- Import from .xlsx or .csv, and a sample business.
- Bills that repeat every month.
- "What you owe" reminders as WhatsApp text.
- UPI QR and logo on bills.
- Everything posts into the books.

**Notes**
- Markdown notes in folders, with [[links]] and a graph.
- Autosave.
- Notes about a record.

**Whiteboards**
- Excalidraw boards, export as PNG or SVG.
- At most 30 MB and 50,000 elements per board.
- Working together on a board is off.

**Clipboard**
- Something becomes a clip only when the person adds it: capture, paste or drop, choose files, or type.
- Pin, search, and private clips that the assistant never sees.
- Limits: 25 MB per file, 1 MB of text, 500 clips, 1 GB in total.
- Clips that are not pinned are removed after 30 days.

**Browser**
- Tabs with separate profiles, each with its own cookies.
- Downloads ask first, and permissions are asked per site.
- Pop-ups open as tabs.
- A page can never reach PA Studio's own server.

**Socials**
- The official web pages of WhatsApp, WhatsApp Business, Instagram, Facebook, LinkedIn, X and YouTube Studio, each in its own profile.
- "Keep open" keeps a site in the background and shows unread counts.
- PA Studio never reads these pages and never types in them.
- wa.me links open WhatsApp Web with the message ready.
- Business inbox through Meta's official API **(held)**.

## Build
- **Apps:** the Studio builder, "Make an app", import, and sample apps.
- **Tables** and **Data model**: the designers.
- **Automations:**
  - the flow designer;
  - run history in Settings, and a notice when a run fails;
  - an automation made from a sentence only sends notices; it changes nothing.
- **Connections:** databases, data files, Google Sheets.
- **Dashboards:** filters, cross-filtering, drill-through, live and automatic refresh.
- **Templates:** app templates and print templates (with a print designer), which can be shared to the community.
- **Marketplace:**
  - only the person's own published templates for now;
  - **(planned):** an online catalogue, buying and paying, the 10% discount.

## People: Community
Every activated copy is a member; there is no joining step. Turning it off on a computer deletes the account.
- **How you appear:** a display name and a handle (the handle once), with what leaves the computer said beside it.
  Reading and voting work before; posting and commenting need the name.
- **Home, in topics:** Announcements (Pothipath only), Help, Billing & GST, Automations, Show your app, Ideas, Phone &
  devices, Introductions, Chai corner.
  - posts with a title and text, a link, up to 4 pictures, or a card of one's own public template; flairs;
  - upvote and downvote with a score; Hot, New and Top (today to all time); pinned and locked posts;
  - comments in threads, 8 deep, with votes; Best, New and Old; folding a thread;
  - karma and a member's page with their posts and comments; search.
- **Moderation:** reports of posts and comments; Pothipath's admins and moderators remove, restore, lock, pin and set
  flairs; every action is in the audit; appeals as before.
- **People:** connections and finding people in one tab; profiles, connection requests, blocking.
- **Messages:** with connections, sealed on the device.
- **Circles:**
  - chat and task channels, invite codes, archive;
  - tasks given to and by people, and shared templates;
  - reports, a moderation queue, and notices.
- **(planned):** the topics in the Android app away from home.

## This device
**Phone (from the computer)**
- Pairing with an 8-digit code, valid for 2 minutes. Five wrong tries end it.
- Removing a paired phone.
- Optional pairing over the person's own Tailscale network.

**Using the phone's camera, microphone, speaker and location**
- A 6-digit code or QR, valid for 2 minutes. A link ends after 8 hours, or after 90 seconds of silence.
- Runs on the local network only, with no outside servers.
- The phone shows a red bar with Stop.
- App components that can use it: scanner, camera, recorder, location, audio.

**On the phone itself** (Android app, not from the app store)
- Today, Tasks, Notes, Clipboard, Chat, Community, "Link to computer", and published apps.
- Apps can be used there, not built.
- The computer's certificate is pinned.
- Entries made offline are sent exactly once. Edits to the same field ask which to keep.
- The app starts without the computer if it reached the computer in the last 14 days.
- The app updates itself.
- **(planned):** scanning a QR to pair, a signed release build, iPhone, offline tasks, notes, clipboard and assistant.

## The cloud gateway (Pothipath's server)
- Licence service, sign-up, and payment through Razorpay or Kelviq.
- Help & feedback: only the typed text, the version and the edition.
- Community: every activated copy is a member; it can be turned off on the computer.
- Cloud sync, for Hero and Super Hero after consent: phone entries pass through sealed.
- WhatsApp Business through Meta **(held)**.
- Cloud automations and cloud backup **(planned)**: only the consent switch exists.

## WhatsApp Business via Meta's API (held)
- Held since 18 Dec 2026.
- Hero and Super Hero only.
- Connecting: Embedded Signup and a PIN.
- Messaging: templates, conversations with the 24-hour window, and opt-in/opt-out with evidence.
- Each message goes out only after the exact text is approved in the desktop app's own dialog.

## Printing
- Bills on A4, or on 80 mm / 58 mm rolls, straight to the chosen printer.
- Copies and automatic printing.
- Save as PDF.
- GST PDFs: tax invoice, bill of supply, credit note.
- Print templates.
- The chat's bill has Print, PDF and WhatsApp share.

## GST and ledgers
"Accounts", reached from Business as "books".
- **Accounts and periods:**
  - chart of accounts;
  - financial years with monthly periods: open, soft-locked or locked;
  - unlocking a period needs a reason.
- **Books:**
  - journals with reversals;
  - trial balance, P&L and balance sheet.
- **GST documents:**
  - tax invoice, bill of supply, credit and debit notes;
  - purchase invoice, receipt, refund and payment vouchers;
  - intra-State and IGST.
- **Returns:** 13 return summaries, such as the GSTR-3B helper and the HSN summary, as data and CSV.
- **Not reviewed:** the rates start empty and the owner fills them in. The rules are a draft that nobody has reviewed, and the screens say so.
- **Not included:** filing returns, IRN or e-way bill generation, TDS/TCS, more than one GSTIN, foreign currency.

## Backups
- Back up now, schedules, keeping old backups, a passphrase.
- An off-site copy folder.
- A backup made automatically before risky changes.
- Restore everything or chosen tables.
- Browse a backup, and test a restore.
- A notice after 7 days without a backup.
- Cloud backup **(planned)**.

## Updates and install
- Checks for updates a few minutes after start, then twice a day.
- What is offered depends on the edition. Security fixes are offered to everyone.
- Each download is checked by size, SHA-256 and signature. The previous version is kept.
- Installs for this Windows user without admin rights. Uninstalling keeps the data.
- Bundled PostgreSQL 16, on this computer only.
- Code signing **(planned)**: needs a certificate.

## Settings
- **Sections:**
  - Profile: password, two-step sign-in, sessions;
  - Your business; WhatsApp Business **(held)**; Edition; Updates;
  - Appearance; Assistant button (a ring of actions while Alt is held);
  - Language and region, Notifications, Studio, Data and privacy, Trash (30 days), About.
- **This computer:** Backups, Email, Jobs, Automation runs, Event runs, Logs, Usage.
- **(planned):** density, other interface languages, a switch for sharing data with AI.

## Privacy rules users see
- Each cloud feature is off until switched on, with its own text.
- Choosing how one appears in the community says what leaves the computer.
- The clipboard is never watched.
- Socials pages are never read or typed in.
- Mail is shown sandboxed, with remote images blocked. The model sees a mail only when asked for a draft.
- The assistant asks before every change. Delete, send and e-mail ask every time.
- Phone sharing shows a red bar with Stop.
- The licence check sends no user data.
