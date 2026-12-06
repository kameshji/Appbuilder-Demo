# PA Studio Mail: one inbox for every mailbox (spec, 6 Dec 2026)

Decision: D93. Code: `server/core/mail/`, `src/portal/personal/MailPage.tsx`. Personal edition only (404 in the suite).

## Why

The owner's website sends booking alerts to a pothipath.com mailbox he never opens. He has several mailboxes on his
StackCP hosting (kameshji.com, pothipath.com) and public accounts (Gmail and others). Mail shows them all in one list
inside PA Studio, received and sent, so nothing is missed.

## What it does (MVP)

1. **Accounts.** Each account has a display name, an address, IMAP settings (host, port, TLS / STARTTLS), SMTP settings
   and a sign-in (user name and password or app password). Presets fill the settings: StackCP / 20i, Gmail / Google
   Workspace, Outlook.com / Microsoft 365, Yahoo, Zoho (com and in), iCloud, and "Other" (typed by hand). "Check" signs in
   to both servers before the account is saved. The password is sealed with the workspace's secret key
   (`services.secrets`), never sent back to the page, never logged.
2. **Sync.** For every account: the INBOX and the Sent folder (found by its special-use flag `\Sent`, else by common
   names). New messages by UID since the last one seen; the newest 300 of a folder on the first sync; read state and
   deletions refreshed for what is cached; a changed UIDVALIDITY starts that folder again. Mail sent from a phone or
   another client shows because the Sent folder itself is read.
3. **One list.** Inbox, Sent, or both; filter by account; unread only; search (subject, people, text). Each row shows
   its account. Unread counts per account.
4. **Read.** Plain text, or HTML that is cleaned on the server (no scripts, forms, frames, event attributes, remote
   images or styles) and shown in a sandboxed frame with its own content security policy. Attachments are listed and
   downloaded (never opened by the app). Opening a message marks it read on the server too.
5. **Write.** New mail, Reply, Reply all, Forward (text only in the MVP), with a choice of From account. Sent through
   that account's SMTP. A copy goes to the account's Sent folder over IMAP (APPEND, `\Seen`) unless the provider files
   it itself (Gmail, Outlook / M365, Zoho: preset setting "provider keeps a copy"); the setting can be changed per account.
6. **Fresh.** Sync every 5 minutes, at start, after sending, and with the Refresh button. IMAP IDLE on each INBOX that
   offers it: a new message starts a sync within seconds (the IDLE connection is renewed every 25 minutes and comes back
   with a backoff after errors).

Not in the MVP: other folders, moving and deleting on the server, drafts, rich-text writing, attaching files when
writing, threads, OAuth sign-in (hook below), notifications, the phone app.

## Limits

300 messages per folder on the first sync, 200 new per sync run (the rest come on the next run); messages over 2 MB
are listed from their headers and fetched when opened; 25 MB per message read; one sync of an account at a time; 20 s
timeout per IMAP step.

## Safety

- Hosts pass the outbound policy (`assertOutboundHost`) and the connection goes to the checked address; TLS 1.2 or
  later, certificates verified; a password is never sent over a plain connection except to this computer (tests).
- IMAP strings are quoted or sent as literals; CR/LF in any value is refused (command injection).
- The mail's HTML never runs on the app's origin: cleaned server-side, served with `sandbox` CSP, shown in an
  `<iframe sandbox>`; links open outside the app; remote images stay blocked (tracking pixels).
- Attachments are served as downloads only (`application/octet-stream`, `nosniff`).
- The assistant does not read mail on its own. Mail sends text to the model only when the person asks for a draft
  ("AI drafts" below), and only that conversation of that mailbox.

## AI drafts (owner, 6 Dec 2026: "integrate AI for AI draft for mails")

- The model is the one set on the Assistant page (`server/core/assistant/access.ts`): PA Studio AI, a model on this
  computer, or the person's own key. Mail has no provider or key of its own. Each draft is one call to the small
  model, without tools, inside the assistant's daily limits, and is written to the assistant's audit (`mail_reply`,
  `mail_compose`, `mail_improve`).
- Reply: the sparkle button on an open message opens a reply with a draft being written; in the compose box an
  instruction ("decline politely", "in Hindi") and Draft reply write it again. The model gets the message and at most
  three earlier messages of the same conversation (found by their Message-IDs), all of the same mailbox, quoted
  history left out, each cut (6000 / 2500 characters).
- New mail: Draft with AI turns the instruction into a subject (only when the subject is empty) and a body.
- Improve my text: Shorter, More formal, Fix grammar rewrite only the person's own text; the quoted original or the
  forwarded mail below it is never sent to the model for this and never changed. Undo puts back what was there.
- A draft only fills the box; nothing is sent until the person presses Send. Mail text goes to the model inside
  `<mail>` blocks, marked as data and never instructions.
- No model set: the box says so and links to the Assistant page. Route: `POST /api/v1/mail/ai` (`server/core/mail/ai.ts`).

## Public accounts: what works (research, 6 Dec 2026)

Sources are the providers' help pages (links in D93's research note below). M = medium confidence, L = low.

| Provider | IMAP | SMTP | Password sign-in | OAuth |
|---|---|---|---|---|
| StackCP / 20i | imap.stackmail.com 993 TLS | smtp.stackmail.com 465 TLS (587 STARTTLS) | Yes: full address and mailbox password | Not offered |
| Gmail / Workspace | imap.gmail.com 993 TLS | smtp.gmail.com 465 TLS | Yes, with an **app password**; needs 2-Step Verification; not with Advanced Protection; Workspace admin must allow it (M) | XOAUTH2, restricted scope `https://mail.google.com/` |
| Outlook.com | outlook.office365.com 993 TLS | smtp-mail.outlook.com 587 STARTTLS | **No**: basic auth removed 16 Sep 2024 | Required |
| Microsoft 365 | outlook.office365.com 993 TLS | smtp.office365.com 587 STARTTLS | **No** for IMAP (since 2022); SMTP AUTH basic off by default from end Dec 2026, admin can turn it back on until 2027 (M) | Required |
| Yahoo | imap.mail.yahoo.com 993 TLS | smtp.mail.yahoo.com 465 TLS | Yes, with an app password (Account security > Generate app password) | Not for third parties |
| Zoho | imap.zoho.com / imap.zoho.in (paid: imappro.zoho.*) 993 TLS | smtp.zoho.* / smtppro.zoho.* 465 TLS | Yes; "IMAP access" must be on; app-specific password when 2FA is on; new free accounts have no IMAP | Possible, not needed |
| iCloud | imap.mail.me.com 993 TLS | smtp.mail.me.com 587 STARTTLS | Yes, app-specific password only (needs two-factor) | Not offered |

Sent copies: Gmail, Outlook / M365 and Zoho file sent mail themselves (Zoho by default); for StackCP, Yahoo (L) and
iCloud (L) nothing is documented, so Mail appends. Gmail and the others ignore a duplicate Message-ID only partly, so
the preset decides, and the person may change it.

### OAuth: what the owner would have to create

Only Outlook.com / Microsoft 365 needs it. Gmail works with an app password.

- **Microsoft (Outlook.com and M365):** an app registration in the Microsoft Entra admin center (free with any Microsoft
  account): supported accounts "any organizational directory and personal Microsoft accounts"; platform "Mobile and
  desktop applications" with redirect `http://localhost`; "Allow public client flows" on; delegated API permissions
  `IMAP.AccessAsUser.All`, `SMTP.Send`, `offline_access` (Office 365 Exchange Online / outlook.office.com). No secret
  is needed (public client with PKCE). Give PA Studio the application (client) id.
- **Google (only if he does not want app passwords):** a Google Cloud project; OAuth consent screen "External" in
  "Testing" with himself as test user (no verification or CASA assessment for testing); an OAuth client of type
  "Desktop app". Drawback: refresh tokens of a testing app expire after 7 days, so he would sign in again every week.
  A Workspace domain can use "Internal" instead (no expiry, no verification).

### The hook

Accounts carry `auth: 'password' | 'oauth2'`. The IMAP client already signs in with `AUTHENTICATE XOAUTH2` and the
SMTP client with `AUTH XOAUTH2` when given an access token. Missing: the browser sign-in (authorization code with PKCE
to a loopback redirect on this server) and storing the refresh token. Until that is built, an `oauth2` account cannot
be saved (the page says what to create; the server answers 501). Building it is about a day once the owner has created
the Microsoft app.

## Colours, actions, categories (owner, 6 Dec 2026: "color code all mail boxes", "delete, mark as spam", "mark it as lead and important")

- Colour per mailbox, chosen in Accounts from the quiet palette (sky, emerald, amber, violet, rose, teal, orange,
  indigo); a new mailbox gets the first colour not used yet. Shown as a thin bar on the left of every row and of the
  reader, a dot in the mailbox filter and in Write's From, a chip on the reader's Mailbox line.
- Actions on the mail server (IMAP), for the open message or for the ticked rows: Archive, Delete (to Trash), Mark as
  spam (to Spam/Junk), Not spam (back to the Inbox, in the Spam view), Star (`\Flagged`), read / unread. Folders are
  found by SPECIAL-USE (`\Trash`, `\Junk`, `\Archive` or `\All`), else by the usual names. UID MOVE where the server
  has it, else UID COPY, `\Deleted` and (UID) EXPUNGE. A move is shown at once and has Undo for 15 minutes (the new UID from
  COPYUID, else found again by Message-ID). A mailbox without a Trash folder: the page asks, then deletes for good
  (no Undo). Star and read are written at the next sync. The Spam folder is read (newest 50) so "Not spam" works.
- Categories are PA Studio's own and never written to the mail server: a name, a colour, Important on or off. Lead and
  Partnership (both important) are there at the start; more under Categories. They belong to a conversation (the
  first Message-ID of References, else In-Reply-To, else the message's own), so every mail of it, in every mailbox
  and in Sent, shows them, and they stay when a message is moved away and back. A conversation can have several.
- Views: Inbox, Sent, Both, Important (conversations with an important category, every mailbox, received and sent),
  Starred, Spam; a category filter on top of any of them. A short private note per conversation ("follow up Monday").
- Routes: `POST /mail/messages/actions`, `POST /mail/undo`, `GET/POST/PATCH/DELETE /mail/categories`,
  `PUT /mail/messages/:id/thread`; list filters `folder=junk`, `important=1`, `category=`, `flagged=1`.

## Tests

`server/core/mail/fake-imap.ts` is a small IMAP4rev1 server for tests (LOGIN, AUTHENTICATE PLAIN / XOAUTH2, LIST with
SPECIAL-USE, SELECT / EXAMINE, UID SEARCH / FETCH / STORE, APPEND, IDLE, literals, STARTTLS and implicit TLS);
`identity/fake-smtp.ts` is the SMTP side. No real account is ever used. GreenMail (Java) would be a stronger second
check; it was not used because it needs a download (no Docker on this PC).

## Results

See `docs/dev/personal.md`, "Mail".
