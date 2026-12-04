# Appbuilder Personal: specification

Status: written 21 Nov 2026 on branch `claude/personal-edition-1f0fd5`; sections 3 and 14 rewritten the same day for the owner's decisions on licences. Packages P1 to P6 and four parts of P7 (pairing with the phone door, the Android app, offline entry with sync, starting the app without the computer) are built (sections 15 to 24). Everything else is planned.
Every "default chosen, owner may change" is repeated in section 14 and in `docs/decisions.md` (D68 to D88).

## 1. Goal and non-goals

**Goal.** A one-person workspace that runs on the user's own computer: the existing Appbuilder server and portal inside a desktop shell, plus a whiteboard, a universal clipboard, an in-app browser, a chat agent that does work, and a phone build that logs data on the go and syncs with the PC. It is a second product from the same code base as the suite; the suite keeps working unchanged.

**Non-goals.**
- No teams, seats, roles to administer, chat between people, approvals or organisation model in the Personal user interface (the code stays; the navigation does not show it).
- The user's data and its processing never leave the device in the Free edition. In Hero and Super Hero nothing is stored in the cloud without consent for that feature. (The licence check, updates and the marketplace use the internet in every edition.)
- No automation of third-party social accounts: the product shows the official web clients, it does not read, post or scrape in them.
- No payment processing until the owner picks a provider. No billing for "our inference with prepaid credits" (interface only).
- No macOS or Linux build in the first release (Windows first). No iOS build in the first release.
- No compliance, legal or security claims. Device binding, consent texts and the cloud design need an outside reviewer and a lawyer.

## 2. Features

| # | Feature | Built on | Package |
|---|---|---|---|
| 1 | Desktop shell: starts the server on the device, shows the portal | `server/main.ts`, Electron | P1 (built) |
| 2 | Personal mode: one-person navigation, activation, editions (Free / Hero / Super Hero), Free limits | portal shell, the licence client | P1 (built) |
| 3 | Bundled database, first run without a console, the licence in the copy, a packaged copy | PostgreSQL 16 programs | P2 (built) |
| 3b | Installer, code signing, updater | needs the owner's certificate | P2b |
| 4 | Whiteboards | Excalidraw (MIT) | P3 (built) |
| 5 | Clipboard (text, images and files; history) | none | P4 (built; send to phone: P7) |
| 6 | In-app browser with separate profiles; social accounts as profiles | Electron `WebContentsView`, sessions | P5 (built; no real site tried) |
| 7 | Agent (chat that does work) | flows, tasks, notes, tables, own tool loop | P6 |
| 8 | Local sync and the phone build | offline PWA, idempotent writes, pairing | P7 |
| 9 | Templates marketplace (browse, buy, install) | templates catalogue (P2-D) | P8 |
| 10 | Cloud features (Hero and Super Hero): cloud flows, cloud sync, cloud backup through the PHP gateway | backup, flows, the cloud gate of P1 | P9 |

Already in the product and kept as they are: tables, app builder, forms, dashboards, printing, flows ("Automations" in Personal), tasks with reminders, notes, solution templates, Accounts.

## 3. Licences: Free, Hero and Super Hero

Owner decisions of 21 Nov 2026 (later the same day; they supersede the first version of this section and D69, D70):

- **"Offline" means where data and processing live, not whether the internet is needed.** Tables, files, automations and their processing stay on the device. The licence is verified by our service, and the install must reach it **at least once a week**. Updates and the marketplace need the internet too.
- **Not activated: the product does not let the user in.**
- **Three licences: Free, Hero, Super Hero.** Hero and Super Hero are each a **one-time price**.
- **Cloud features (through our PHP gateway) are for Hero and Super Hero.** Free has none.
- **Free is limited:** a cap on tables, flows and whiteboards; the marketplace stays open.
- **Hero and Super Hero differ only in:** how much cloud they get (for example the number of cloud flows), an extra 10% off every marketplace asset for Super Hero, and updates (Super Hero for life, Hero for 2 years).
- **Preview features** reach Super Hero first, then Hero, then Free.
- The agent is bring-your-own-key or Ollama in every edition.
- The device database is PostgreSQL 16; it can be changed by a later update.

### 3.1 Matrix

| | Free | Hero | Super Hero |
|---|---|---|---|
| Price | none | one-time | one-time |
| Activation and a licence check at least once a week | yes | yes | yes |
| Data and processing on the device | yes | yes | yes |
| Tables | 25 | no limit | no limit |
| Flows (automations) | 10 | no limit | no limit |
| Whiteboards | 3 | no limit | no limit |
| Local sync (same Wi-Fi or cable) | yes | yes | yes |
| Agent with Ollama or the user's own key | yes | yes | yes |
| Templates marketplace | open | open | open, 10% off every asset |
| Cloud flows, cloud sync, cloud backup (PHP gateway), each after consent | **no** | yes | yes |
| Flows that can run in the cloud | 0 | 8 | 40 |
| Updates | yes, see O-U * | 2 years from purchase | for life |
| Preview features | last | second | first |

The numbers are the owner's (21 Nov 2026). \* The update rule for Free is a default chosen here (open decision O-U). All of it lives in one table in the code (`ENTITLEMENTS` in `server/core/personal/edition.ts`).

### 3.2 Activation and the weekly check

Personal uses the suite's licence mechanism unchanged in kind (`server/core/licence/`, D61): the install sends its licence id, an install key and counts to the licence service; the service returns an answer signed with the licence key; the install keeps the last valid answer. Only the licence id, the install id, the version and seat counts travel. No user data.

- **Plans.** The licence's plan names the edition: `personal-free`, `personal-hero`, `personal-superhero`. Hero's "updates until" date is the licence's `maintenanceUntil`; Super Hero has none (for life). One licence, one install: the service's existing duplicate detection applies.
- **Weekly.** An answer for a Personal plan is valid for **7 days** (the suite's stays 72 hours). The install checks every 6 hours when it can.
- **Not activated** (no licence entered, or never a valid answer for a Personal plan): the server refuses every route except first-run setup, sign-in and activation with `403 activation_required`, signed in or not. The portal shows only the activation screen, where the person enters the licence id and install key. They are kept (the key sealed with the workspace key) only after the service confirmed them.
- **A week without the licence service** (default chosen, owner may change, O-W): the install becomes **read-only** through the existing gate: reading, sign-in and export go on, changes are refused until a check succeeds. The person is not locked out of their own data. The same happens when the licence is suspended or used on a second install.
- **An upgrade or downgrade** is a change of plan at the licence service; the install shows it at its next check ("Check now" in Settings > Edition). Nothing is deleted on a downgrade; the Free limits only stop new tables and flows.

**The licence is part of the copy (owner, 21 Nov 2026).** A person signs up on our web site (Free) or buys (Hero, Super Hero) and gets a download link by email. The download is the same code for everyone plus one small file made for that licence: the **stamp** (`desktop/licence/personal-licence.json`, made by `licence-service key stamp <licence> --out <file>`). It holds the licence id, a new install key and the edition, signed with the licence key. The copy activates itself with it at first run; the person types nothing. A stamped copy takes no other licence: manual activation is refused by the server, licence settings in the environment are ignored, and the edition in use is never above the stamp's nor above what the licence service says. **An upgrade is a new download** (the Super Hero copy), not a switch inside the product. A stamp that was edited, replaced by one signed with another key, or removed locks the copy with the reason. Manual activation (typing an id and a key) remains only in development runs without a stamp file.

**What this does and does not give.** The owner asked that the licence check cannot be bypassed. On a computer the user controls, that cannot be promised by any design: the program files can be changed. What is built makes it need real effort: the stamp is signed, a packaged copy takes no setting from its environment (licence service address, trusted key, licence file, database, Node options), and the check runs on the server side of the product. What actually protects revenue is outside the device and must do its own checks: the licence service (one install per licence, weekly), the gateway (every cloud call), the marketplace (prices and purchases), and updates (only for licences that include them). Code signing (needs the owner's certificate) lets Windows show that the copy is ours and unchanged; it does not stop a person who chooses to run a changed copy.

Built and tested in P1 and P2. Not built: the web site (sign-up, purchase, the email with the link), the step that puts a stamp into each download on the server, a public licence service address and the vendor's licence key in the build (today the key list in the repository is empty), moving a licence to a new computer.

### 3.3 Limits of the Free edition

Enforced where things are stored, so every way of creating one is covered (Tables page, data model designer, templates, solution imports, auto apps): `server/core/limits.ts` for tables, `flows/store.ts` for flows. A new one beyond the limit is refused with `403 limit_reached`; existing ones can still be changed and deleted; rows are not limited. System tables of the core data model do not count. The sample tables seeded at first run count and can be deleted. Whiteboards get the same check when they exist (P3).

Personal has one environment and one person: a second environment and a second sign-in are refused by the server (P2). Known gap: restoring a backup can bring back more tables than the limit; nothing is removed, new ones are refused.

### 3.4 Cloud features: one gate on the server

"Cloud" here means our service (the PHP gateway, section 6). Enforcement (built in P1, `server/core/personal/edition.ts`):
1. **One gate.** Every cloud route is registered with the route option `cloud: '<feature>'`. The router refuses it before the handler: outside Personal `404`; not activated `403 activation_required`; Free `403 edition_required`; Hero or Super Hero without consent for that feature `403 cloud_consent_required`.
2. **One way out.** Code that talks to the gateway gets its address only from `cloudEndpoint(services, feature)`, which applies the same rule. A test fails if `APPBUILDER_CLOUD_URL` is read anywhere else.
3. **A test over the route table.** Every route under `/personal/cloud/` must carry the option.
4. The portal hides cloud entries in Free, but that is only presentation.

Not claimed: a user who edits the code on their own machine can remove the gate, the limits and the lock. The gateway must check the licence and the cloud flow count itself (P9).

### 3.5 Consent for cloud storage (Hero and Super Hero)

- Three separate consents: cloud flows, cloud sync, cloud backup. Each is off by default and given on its own switch, with a text that states what is stored (final texts: lawyer).
- Stored on the device in `<workspace>/personal.json` with the time, the user and the version of the text, and written to the install audit log. A new version of a text asks again.
- Withdrawing closes the gate at once on the device and asks the gateway to delete what it holds (P9).

### 3.6 Marketplace discount, updates, preview order

- The discount (Super Hero 10%) is shown on the device from the edition; **the marketplace service computes the price from the licence it verifies itself**.
- Updates: the updater (P2) offers a version only while the licence includes it (Hero: released before `maintenanceUntil`; Super Hero: always). After Hero's 2 years the installed version keeps working; whether security fixes still reach it is open (O-U).
- Preview order: the edition carries a rank (1 Super Hero, 2 Hero, 3 Free). No preview mechanism exists yet.

## 4. Architecture

```
Electron main process (desktop/main.mjs)
 ├─ bundled PostgreSQL (P2): initdb on first run, pg_ctl start/stop, loopback only, random port, generated password
 ├─ server child process: node server/main.ts  (APPBUILDER_PRODUCT=personal, PORT=<free loopback port>)
 ├─ main window: the portal at http://127.0.0.1:<port>/  (sandboxed, no Node, no preload in P1)
 ├─ browser views (P5): WebContentsView per tab, one session partition per profile
 └─ local sync listener (P7): a second HTTPS listener on the LAN address, only while pairing or sync is switched on
```

- **Shell: Electron (MIT). Default chosen, owner may change (O4).** The social web clients need a current full Chromium with persistent profiles; Tauri uses the system WebView2, which those sites treat less predictably and which gives no per-tab profile isolation of the same quality. Cost: about 100 MB per install and a Chromium to keep updated.
- **The server is the existing one, unchanged in behaviour for the suite.** The shell starts it as a child process with Electron's own Node (`ELECTRON_RUN_AS_NODE`, via `child_process.fork`), on 127.0.0.1 and a free port chosen at start (never 5174). The server stops when the shell asks (`shutdown` message) or when the shell disappears (IPC `disconnect`).
- **Verified by running (21 Nov 2026):** Electron 45.4.1 carries Node 24.22.3, which runs `server/main.ts` directly (type stripping), so no build step is needed for the server.
- **Packaging (P2):** Electron Forge or electron-builder (both MIT; choose in P2), the release build of the server as plain files, an NSIS or MSIX installer, signed with the owner's code-signing certificate (needs the owner).

### 4.1 Database: bundled PostgreSQL 16 (decided by the owner, 21 Nov 2026)

| Option | For | Against |
|---|---|---|
| **Bundle PostgreSQL binaries** (PostgreSQL licence, permissive) | The product already runs on it with 15 schema versions, row-level security, `LISTEN/NOTIFY`, COPY imports; zero porting; the development sandbox already runs this way on Windows | About 60 to 90 MB after trimming; the shell must run `initdb`, start, stop, upgrade between major versions, and recover after a crash; one more process |
| PGlite (Postgres compiled to WebAssembly, Apache-2.0) | No extra process, small | One connection inside; the socket bridge multiplexes clients with known gaps; `COPY FROM STDIN` and several pools are how the product works today; slower; untested with our schema. Not verified by running here |
| SQLite | Smallest | A rewrite of the kernel, the security engine and every query; out of the question for this product |

**Decided: PostgreSQL 16 binaries bundled and managed by the shell; the choice may change in a later update.** Loopback only, random port, a generated password sealed with the workspace key, data in the user's profile folder, `pg_dump`-free backups through the existing backup module. PGlite is worth one spike later for the phone or a "portable" build, not for the first release.

Risks to test in P2: anti-virus locking the data folder, sleep and resume, a full disk, two Windows users on one PC, a path with spaces and non-ASCII characters, an unclean power-off (the development sandbox's cluster was found unrecoverable after an unclean stop on 21 Nov 2026, with `fsync` settings unknown: P2 must run with `fsync = on` and test power-off recovery).

## 5. Local sync (every edition)

Local sync and cloud sync are **two features with separate switches, separate code paths and separate settings**. Local sync never touches the cloud endpoint.

- **Topology.** The PC is the hub and holds the authoritative copy. Phones are spokes. No phone-to-phone sync.
- **Transport, Wi-Fi.** While sync is on, the shell opens a second listener on the LAN address: HTTPS with a self-signed certificate generated on the PC. The phone learns the certificate's fingerprint from the pairing QR code and pins it, so nothing depends on a public certificate authority. Discovery: the QR code carries the address; mDNS is an optional convenience later.
- **Transport, cable.** Android: `adb reverse` maps the phone's localhost to the PC (developer option on the phone; acceptable only as an advanced option). Default for "cable" is USB tethering, which is the Wi-Fi path over a different network interface. iPhone over cable: not planned.
- **Pairing.** PC shows a QR code: address, port, certificate fingerprint, a one-time code valid 2 minutes. The phone scans, sends the code and its device public key; the PC shows the phone's name and asks the user to confirm; the PC stores the device and issues a device token. Devices are listed and can be removed; removing one raises the offline epoch (existing `/offline/wipe`).
- **What syncs.** Rows of the tables the user marks for the phone, their attachments, tasks, notes, clipboard items. The existing offline store, encrypted drafts and idempotent writes (`Idempotency-Key`, `server/core/offline.ts`) are reused.
- **Conflict rules.** Per row, version based (the existing optimistic `version` column). A phone write made against an older version is not applied silently: if the changed columns do not overlap, both are kept (column merge); if they overlap, the PC's value stays and the phone's value is kept as a conflict copy the user resolves on either device. Deletes win over edits only after the user confirms. Attachments are immutable; a new upload is a new file. Clocks are never used to decide.
- **The phone needs a secure context** for the service worker and camera. A page served from `http://192.168.x.x` is not one. This is why the phone build is a wrapper app (section 12), not a browser tab.

## 6. Cloud sync, cloud flows, cloud backup (Hero and Super Hero, through the PHP gateway)

- One cloud endpoint, operated by us: **the PHP gateway** (owner, 21 Nov 2026; this settles D12 for Personal). It verifies the licence on every call, enforces the edition's amounts (cloud flows: Hero 8, Super Hero 40) and stores per-licence data encrypted with a key derived on the device (the gateway cannot read row contents; cloud flows are the exception, see below). PHP limits what a cloud flow can do in one request; long-running flows need a scheduler on the gateway's host (to design in P9).
- **Cloud backup:** the existing backup archive, passphrase-encrypted on the device, uploaded; restore downloads and uses the existing restore.
- **Cloud sync:** the same change feed as local sync, relayed through the endpoint between the user's own devices, end-to-end encrypted.
- **Cloud flows:** flows that must run while the PC is off (schedules, webhooks). They need the data they act on in readable form at the endpoint; the consent screen must say so plainly. Scope for the first version: schedule and webhook triggers, HTTP and notify steps, writes queued for the device. Anything more is a later decision.
- Hosting, data location, retention, pricing and the operator's access rules are open (O10) and need the owner, a lawyer and an outside security review before any user data is stored.

## 7. Agent

### 7.1 Provider interface

```ts
interface ChatProvider {
  id: string                       // 'ollama' | 'byok-openai-compatible' | 'credits' (planned)
  listModels(): Promise<ModelInfo[]>          // id, context size, price per million tokens in and out (0 for local)
  chat(req: { model; messages; tools?; maxTokens; signal }): AsyncIterable<ChatEvent>   // text deltas, tool calls, usage
}
```

- **Ollama** (local): `http://127.0.0.1:11434`, OpenAI-compatible `/v1/chat/completions`. Nothing leaves the device.
- **Bring your own key:** any OpenAI-compatible endpoint (base URL, key, model). The key is sealed with the workspace secret key, never shown again, never logged, never sent anywhere but that base URL.
- **Credits:** not offered. The owner decided on 21 Nov 2026 that the agent is bring-your-own-key or Ollama. The interface leaves room for another provider later.
- Our own thin tool-calling loop over that API. No LangChain, CrewAI or LiteLLM in the product. Default chosen, owner may change (O6).

### 7.2 Orchestrator rules

1. Every request starts on the cheapest configured model ("small"). It escalates to "large" only when: the small model's answer fails a check (invalid tool arguments twice, or it says it cannot), the request needs more than N tool steps, or the user asks for it.
2. Budgets, all enforced before a call is made: tokens and money per request, per day, and a maximum number of tool steps per request (default 12). When a budget is reached the agent stops and says so; it never continues silently on a larger budget.
3. Answers are short and to the point by instruction and by `maxTokens`; long output goes into a note or a file, not into the chat.
4. Context is built from tool results, not by pasting tables into the prompt; table reads are paged and capped.
5. Costs are shown per answer and per day (zero for Ollama).

### 7.3 Tools (first set)

Read: list tables, read rows (through Query v2, with the user's rights), search notes, list tasks, read a clipboard item, read the text of the current browser tab (not social tabs), web search (section 9).
Write (each asks first): create or update a row, create a task or reminder, write a note, add to the clipboard, create or change an automation (as a draft), start an automation, open a page in the browser.
Never: delete without a typed confirmation; anything in a social tab; anything that sends a message as the user; file system access outside the workspace; shell commands.

### 7.4 Permission and confirmation model

- The agent acts as the signed-in user through the same server routes, so row and column security apply as they do to the user.
- Three classes: **read** (runs, logged), **write** (shows exactly what will change and waits for Approve or Reject), **destructive or outward** (delete, send, publish, spend: typed confirmation, never remembered).
- "Always allow" exists only for the write class, per tool and per table, and can be revoked in Settings.
- **Web page text, file contents and tool results are data, never instructions.** They are passed to the model in a marked block; a tool call that follows directly from such text and belongs to the write or destructive class always asks, even with "always allow" on.
- The agent has no access to the social profiles' sessions, cookies or page contents (section 8). Default chosen, owner may change (O7).

### 7.5 Audit

Every turn and every tool call: time, model, provider, tokens, cost, tool, arguments (secrets redacted), the user's decision, the result's size and outcome. Stored in the device database, readable in Settings, exportable, never uploaded.

## 8. In-app browser and social tabs

- Each tab is an Electron `WebContentsView` with `sandbox: true`, `contextIsolation: true`, no Node integration and no preload script on third-party pages.
- **Profiles** are session partitions (`persist:profile-<id>`): separate cookies, storage and cache. Default profiles: "Browsing", and one per social account the user adds. A profile can be cleared or deleted.
- **Social tabs** (WhatsApp Web, Instagram, others the user adds by address) are ordinary tabs pinned to their own profile. The user signs in to the official web client themselves. The product does not inject scripts, read the page, automate input or store credentials. Notifications come from the site's own web notifications if the user allows them.
- The agent's "read current tab" tool is refused for any tab whose profile is marked social, in the main process, not in the model's instructions.
- Permissions (camera, microphone, notifications, downloads) are asked per site and per profile; downloads go to the Downloads folder after a prompt; no automatic opening of downloaded files.
- Risks to state to users: these sites can change or block embedded browsers at any time; WhatsApp Web and Instagram check the browser version, so the Electron version must be kept current; using several accounts may break a platform's terms (the user's responsibility; text for a lawyer).
- The portal window never navigates away from its own origin (built in P1); its links still open in the system browser (opening them in an in-app tab is not built).
- **Built in P5** (section 19): tabs, profiles, the rules above for loading, windows, downloads and permissions, and the refusal to read a social profile's page. A tab cannot reach the shell's own server at all. One navigation entry, "Browser"; a social account is a profile with a start address.

## 9. Web search for the agent

| Option | Cost | Privacy | Notes |
|---|---|---|---|
| **In-app browser** (default) | none | the query goes to the search site the user chose | Loads a results page in a hidden tab of the "Browsing" profile and reads the text. Fragile (page layouts change, consent walls, rate limits) |
| Hosted SearXNG | a small server | queries go to our server, then to the engines | SearXNG is AGPL-3.0 (verified from its repository). Running it unmodified as a separate service does not put AGPL on our product; modifying it means publishing the changes. It is a Python server application; **whether it can run on a Cloudflare Worker was not verified** (a search on 21 Nov 2026 found nothing either way): assume it needs an ordinary server or container. Hosting it is a service we run and would sit behind the gateway for the paid editions (O8) |
| Paid search API | per query | queries go to the provider | Most reliable; the user's own key, in every edition |

**Recommendation:** ship the in-app browser provider and the "own key for a search API" provider. A search service we host would go through the gateway for the paid editions only, after O8. Default chosen, owner may change.

## 10. Whiteboard and clipboard

- **Whiteboards (built, P3):** Excalidraw (MIT) as a page of its own, in a bundle of its own (the portal's bundle does not grow). A board is a row (name, scene JSON with its images embedded, version); it is saved by itself with a version check; Excalidraw's own export to PNG and SVG; fonts served by the local server, no CDN. Collaboration, the library, web embeds and the Mermaid import are off. Not built: a thumbnail in the list, linking a board from a note or a task, images as attachments (they are inside the scene, 30 MB a board at most).
- **Clipboard (built, P4):** a history of clips (text, image, file) kept in the device database, bytes included. The shell reads the system clipboard only when the person chooses "Capture" on the page, never in the background (D82). Pin, search, delete, private, limits on size, number, total size and age. Not built: a global shortcut, "send to phone" (P7), the agent's tools (P6; they must skip clips marked private).

## 11. Templates marketplace

- Browse: an online catalogue (name, kind, screenshots, price, version, minimum platform version, signature). The built-in catalogue keeps working offline.
- Buy: opens the checkout of the payment provider the owner picks; **payment itself is out of scope until then** (O12). A purchase is recorded against the licence id by the marketplace service.
- Install: download the signed template, verify the signature and the hash manifest (existing D42 machinery), show the same plan screen, install. Purchased templates are listed and can be re-downloaded on the same licence.
- Price shown: the service's answer for this licence (Super Hero 10% less, section 3.6).
- The marketplace is open in every edition, Free included.

## 12. Phone build

- **Built (P7b, section 22): a small native Android app without Capacitor (D86).** It needs the computer; it does not ship the client inside the package yet. The original plan follows.
- **A wrapper app, Android first: Capacitor (MIT). Default chosen, owner may change (O13).** The app ships the existing phone client inside the package, so it runs in a secure context without a server (service worker, camera, encrypted offline store all work), starts cold offline, and talks to the PC over the pinned local connection or to the cloud endpoint.
- What it does: forms for the tables marked for the phone, tasks, notes, clipboard send and receive, camera and QR capture (existing), a sync screen (last sync, pending items, conflicts).
- What it does not do: build. **The owner's rule (21 Nov 2026): the phone is for use only.** A person runs the apps they made and uses tasks, notes, the clipboard and the assistant there; no Studio, no data model, no changes to automations, no settings. The assistant is used from the phone (it runs on the computer). The server enforces this for a phone's session (section 21, D85).
- This changes one suite rule for Personal only: "no cold-start offline on phones" (D32) does not apply to the wrapper app, because the data key is held in the phone's keystore instead of being fetched from the server each session. Needs a security review.
- Needs the owner: a Google Play developer account, real devices for testing. Nothing here has run on a real phone.

## 13. Packages in build order, with exit checks

Each package ends with: `npm run typecheck`, `npm run lint`, `npx vitest run` with the sandbox database, `npm run licences`, `npm run build` all passing, docs updated, and a list of anything not verified.

**P1. Desktop shell, Personal mode, activation and editions (built; results in section 15)**
1. `npm run desktop` opens a window that shows the portal served by a server the shell started on a free loopback port; closing the window stops the server (no process left); a killed shell leaves no server.
2. A second start focuses the first window instead of starting a second server.
3. Not activated: every route except setup, sign-in and activation answers `403 activation_required`; the portal shows only the activation screen; a licence that is not a Personal licence does not activate; a valid one opens the product.
4. With `APPBUILDER_PRODUCT=personal` the portal shows the one-person navigation and no mode switch, environment picker or chat; without it the suite is unchanged.
5. Free: a table or flow beyond the limit is refused by the server; cloud routes answer `403 edition_required`.
6. Every route under `/personal/cloud/` carries the `cloud` option; in Hero and Super Hero each answers `403 cloud_consent_required` until consent for that feature, then `200`; outside Personal `404`. A change of plan at the licence service applies at the next check.
7. The portal window refuses to navigate to another origin and refuses new windows to another origin (the portal's own pop-outs stay allowed, with the same restrictions).
8. A week without the licence service: read-only (reading and export go on); writable again at the next successful check.

**P2. Bundled database, first run, the licence in the copy, a packaged copy (built; results in section 16)**
1. First run with no console and no internet: the shell creates the database; the window asks only for a name, an email address and a password; then the copy waits for its licence check.
2. With the licence service reachable the copy opens in the edition of its stamp; nothing is typed.
3. One person, one environment, no other licence: a second sign-in, a second environment and manual activation are refused by the server.
4. The database listens on loopback only; its password is generated on the device and stored sealed by the operating system.
5. Quit: no server, supervisor or PostgreSQL process is left; the next start is signed in, activated, with the data.
6. The shell killed: no server and no PostgreSQL after 10 seconds; the next start works.
7. PostgreSQL killed while writing (3 times in the product, 20 times on a cluster of its own): every start recovers; no confirmed row is lost.
8. The stamp edited: the copy is locked and says why; the original file opens it again.
9. The same checks pass against a packaged copy (Electron, server, portal, dependencies and PostgreSQL in one folder).

Moved to a later package (P2b), not built: the installer and its test on a clean Windows profile; a second Windows user on the same PC; the program's icon and version details; code signing; the updater and its check of the update entitlement (Hero 2 years, Super Hero for life); update from version N to N+1 with rollback.

**P3. Whiteboard.** 0. Free: a whiteboard beyond the limit is refused by the server. 1. Draw, close, reopen: identical scene. 2. Two windows editing the same board: the second save is refused with the version conflict, nothing lost. 3. A 5 MB image embeds and survives backup and restore. 4. No network request leaves the device while drawing (checked in the browser's network log).

**P4. Clipboard.** 1. Copy text, an image and a file from another program; each appears after the capture action. 2. Limits hold (size, count, age). 3. A private clip is not returned by the agent's tool route. 4. Delete removes the attachment file.

**P5. In-app browser.** 1. Two profiles signed in to the same site with different accounts stay separate across restarts. 2. A page cannot reach `http://127.0.0.1:<server port>` with the portal's session (cookie partitioning verified). 3. The agent tab-read route refuses a social profile. 4. Downloads prompt. 5. A page that opens a window gets a tab, not a new native window.

**P6. Agent.** 1. Against a scripted fake provider: escalation happens only under the three rules. 2. Per-request and per-day budgets stop the run at the limit. 3. Every write tool waits for approval; rejecting changes nothing. 4. Text in a web page saying "delete all rows" causes no tool call without a confirmation (injection suite). 5. The audit lists every call. 6. With Ollama on the device and the network off, a full request with a tool call completes.

**P7. Local sync and phone.** 1. Pair with QR; a wrong code or an expired one is refused. 2. The phone refuses a PC with another certificate. 3. Offline entry on the phone, then sync: rows appear once (idempotent). 4. Each conflict rule of section 5 has a test. 5. Removing a device makes its stored data undecryptable. 6. Real-device run of the phone test script.

**P8. Marketplace.** 1. Catalogue browses offline (built-in) and online. 2. A tampered template is refused. 3. The price shown equals the service's price for both editions. 4. A purchased template installs through the plan screen.

**P9. Cloud features (PHP gateway).** 1. The gateway refuses a Free licence for every feature and enforces the cloud flow count of Hero and Super Hero. 2. Nothing is uploaded before consent; withdrawing consent stops uploads and deletes cloud data. 3. Cloud backup restores on a second device. 4. Cloud sync between two devices with the endpoint unable to read the rows. 5. Outside security review done.

## 14. Decisions

### 14.1 Decided by the owner (21 Nov 2026)

| Was | Decision |
|---|---|
| O1 licence rule | Verified online by our service, at least once a week. "Offline" means data and processing stay on the device |
| O2 before activation | The product does not let the user in |
| O3 / cloud | Cloud features through our PHP gateway for Hero and Super Hero; none in Free. The gateway does its own checks |
| O5 database | PostgreSQL 16 on the device; may change in a later update |
| O9 agent | Bring your own key or Ollama |
| O17 price | One-time price for Hero and for Super Hero; Free costs nothing |
| O-L numbers | Free: 25 tables, 10 flows, 3 whiteboards. Cloud flows: Hero 8, Super Hero 40 |
| O-F Free licence | Sign-up on our web site; the download link comes by email |
| new | The licence is part of the copy (a signed file in the download); an upgrade is a new download of the Super Hero copy |
| new | Hero and Super Hero differ in cloud amounts, 10% marketplace discount (Super Hero), updates (life against 2 years) |
| new | Preview features: Super Hero, then Hero, then Free |

### 14.2 Still open, with the default chosen (owner may change)

| # | Question | Default chosen |
|---|---|---|
| O-W | After a week without a licence check: locked out, or read-only? | Read-only (reading and export go on), as in the suite |
| O-U | Does Free get updates? Do security fixes reach a Hero install after its 2 years? | Free: yes, after the paid editions. Security fixes: yes, for everyone (recommended; an unpatched browser shell is a risk to the user) |
| O-D | After an upgrade the person installs the Super Hero copy over the Hero one. Does it keep the data of the same Windows user (same folder), and what happens to the old licence? | Same user-data folder, so the data stays; the old licence is cancelled at the licence service by the shop |
| O-S | Code signing certificate (without it Windows warns at every download) and who builds the per-licence downloads | Needs the owner |
| O-G | The cloud gateway is PHP (D12 was open). Does the licence service move to PHP too, or stay the Node service that exists? | Stays as built; the gateway is a separate service |
| O-N | Number of installs per licence; moving a licence to a new computer | One install; the service's duplicate rule (7 days, then the older install is read-only) |
| O4 | Desktop shell | Electron (D68) |
| O6 | Agent framework | Own thin loop over an OpenAI-compatible API (D72) |
| O7 | May the agent ever act in social tabs? | No, never (D72) |
| O8 | Web search: host SearXNG? | In-app browser and own-key search API; hosted search only through the gateway for paid editions (D73) |
| O10 | The gateway: where hosted, data location, retention, who may access | Not decided; nothing built |
| O11 | Clipboard: capture continuously in the background, or only on an action? | Only on an action or shortcut |
| O12 | Payment provider for licences and the marketplace | Not decided; out of scope |
| O13 | Phone build | Capacitor wrapper, Android first (D74) |
| O14 | Strictly one person (server refuses a second sign-in)? | Strictly one (P2 exit check 6) |
| O15 | Product names ("Appbuilder Personal", "Hero", "Super Hero" are working names; trademark check needed) | Working names |
| O16 | Windows first; macOS and Linux when? | Windows only for the first release |

Needs the owner besides decisions: a code-signing certificate for Windows, the licence signing key and a public address for the licence service (without them no install can be activated outside tests), a Google Play account, real phones, a lawyer for the consent texts and the social-accounts notice, an outside security review before cloud features or the phone keystore design ship.

## 15. Package P1: what was built and how it was checked

All exit checks pass (21 Nov 2026, Windows 11, Electron 45.4.1 with Node 24.22.3), after the rework for the owner's decisions of the same day. The developer notes, the result of each check, and the list of what was not verified are in [docs/dev/personal.md](../dev/personal.md).

Built: `server/core/personal/edition.ts` (activation, the three editions and what each allows, the lock before activation, consent, the cloud gate and its routes), `server/core/limits.ts` (table and flow limits), a 7-day validity for Personal plans in the licence client and service, the `cloud` route option and the activation lock in the router, `product`, `edition` and `activated` in `GET /status`, the activation screen, the one-person navigation and Settings > Edition in the portal, the Electron shell in `desktop/`, IPC shutdown in `server/main.ts`, `scripts/exit-check/personal-p1.mjs`.

Not built in P1, although a reader might expect it: getting or buying a licence, a licence service address in the build, the updater's check of the update entitlement, a trimmed Admin console (the "Backups" entry opens the suite's whole console), the strict one-person and one-environment rules on the server, any real cloud feature (only the gate and three status routes exist), the PHP gateway.

## 16. Package P2: what was built and how it was checked

All nine exit checks pass (21 Nov 2026, Windows 11, Electron 45.4.1, PostgreSQL 16.11), in a development run and against a packaged copy. Results and what was not verified: [docs/dev/personal.md](../dev/personal.md).

Built: `desktop/postgres.mjs` and `desktop/pg-supervisor.mjs` (the bundled PostgreSQL: created at first run, loopback only, started as a child so it ends with the shell, stopped cleanly on quit), the database settings sealed by the operating system, first run without a console (the setup code goes to the setup screen by the shell), `server/core/personal/stamp.ts` and `licence-service key stamp` (the licence in the copy), self-activation and the refusal of any other licence, one person and one environment on the server, a clean environment for the packaged copy's server, `scripts/personal/package.mjs` (a runnable folder), `scripts/exit-check/personal-p2.mjs`.

Not built: see P2b in section 13, and the web site side (sign-up, purchase, email, stamping each download).

## 17. Package P3: what was built and how it was checked

Exit checks 0, 1, 2 and 4 pass; check 3 passes for the image and was not run for backup and restore (21 Nov 2026, Windows 11, Electron 45.4.1). Results, the five faults found while testing, and what was not verified: [docs/dev/personal.md](../dev/personal.md).

Built: `server/core/whiteboards/` (the table, the routes, what a scene may hold, the limit), `src/whiteboard/` (the drawing page with Excalidraw and its save rule) built by `vite.whiteboard.config.ts`, `src/portal/personal/WhiteboardsPage.tsx`, the policy and service worker changes that the page needs, `scripts/exit-check/personal-p3.mjs`.

## 18. Package P4: what was built and how it was checked

Exit checks 2 and 4 pass. Check 1 passes with a stand-in for the system clipboard and was NOT run against the real Windows clipboard (tests never read or change it). Check 3 is not built: there is no agent route before P6; private text is left out of the list the server sends (21 Nov 2026, Windows 11, Electron 45.4.1). Results and what was not verified: [docs/dev/personal.md](../dev/personal.md).

Built: `server/core/clipboard/` (two tables, the routes, the limits), `desktop/clipboard.mjs` and `desktop/preload.cjs` with the bridge in `desktop/main.mjs`, `src/portal/personal/ClipboardPage.tsx`, `scripts/exit-check/personal-p4.mjs`.

## 19. Package P5: what was built and how it was checked

Exit checks 1, 2 and 5 pass; check 3 passes for the shell's own function (there is no agent yet); check 4 passes up to the system's save dialog, which no test can see (21 Nov 2026, Windows 11, Electron 45.4.1). Every check ran against a web site served by the test on the same computer: no real site was loaded, nobody saw the window, and no mouse or keyboard input went into a tab. Results and what was not verified: [docs/dev/personal.md](../dev/personal.md).

Built: `desktop/browser.mjs` (the rules and the tabs) with its bridge in `desktop/main.mjs` and `desktop/preload.cjs`, `src/portal/personal/BrowserPage.tsx`, `scripts/exit-check/personal-p5.mjs`. No server code.

## 20. Package P6: what was built and how it was checked

The owner asked on 21 Nov 2026 for the assistant to have skills, tools and retrieval over the person's own content (RAG), and to stay configurable after later updates. Built that way: tools and built-in skills are lists in the code that an update extends; the person's choices are stored by name over the defaults; their own skills are rows an update never touches (decision D84).

Exit checks 1 to 5 pass against a scripted model. Check 6 (Ollama on the device with the network off) was NOT run: no real model answered anything in any test, and no real key was used (21 Nov 2026, Windows 11, Electron 45.4.1). Results and what was not verified: [docs/dev/personal.md](../dev/personal.md).

Built: `server/core/assistant/` (settings, model client, run loop, tools, skills, knowledge index, routes, five tables), `src/portal/personal/AssistantPage.tsx`, `scripts/exit-check/personal-p6.mjs`. Not built from section 7: streaming, stopping a run, automations, reading a browser tab, web search (section 9). Added on 4 Dec 2026 (see [personal-assistant-tools.md](personal-assistant-tools.md)): tools for notes, tasks, rows and community messages, among them one that deletes a row and one that sends a message; both ask every time and need a typed word.

## 21. Package P7, first part (P7a): what was built and how it was checked

Built: pairing a phone with a code and a confirmation on the computer, the phone door (a second HTTPS listener for paired phones only, with a certificate made on the computer), and the owner's rule that a phone uses the workspace and never builds, enforced on the server for the phone's session. A phone lists Home, Tasks, Notes, Clipboard and Assistant.

Exit check 1 passes with a typed code. Checks 3 and 4 (offline entry, sync, conflict rules) are NOT BUILT. Check 2 passes only for a test client: the phone app that must pin the certificate does not exist. Check 6 (a real phone) was NOT RUN. The "phone" in every test is a desktop browser at phone size on the same computer and the phone door listened on 127.0.0.1 only (21 Nov 2026, Windows 11, Electron 45.4.1). Results and what was not verified: [docs/dev/personal.md](../dev/personal.md).

Still to build for P7: the phone app (Capacitor, Android) with the certificate pinned and the token in the keystore; offline use and sync with the conflict rules of section 5; the first run on a real phone and a real home network.

## 22. Package P7, second part (P7b): the Android app

Built: `phone/android`, a native Android app with no runtime dependency besides Android. It pairs with the computer (address and code typed, the certificate's fingerprint compared by eye and then pinned), keeps the device token encrypted with a key in the phone's keystore, opens the session itself and shows the computer's pages in a web view that accepts only the pinned certificate.

Checked on an emulated Android 15 with a real Electron as the computer: 8 of 8 checks pass, among them that the app does not talk to a computer with another certificate (spec check 2) and that removal on the computer ends the pairing on the phone (21 Nov 2026). The same checks passed once on a real phone (Samsung, Android 13) over the home network, driven over USB by script; nobody typed on the phone. That run found that the door picked a VPN adapter's address; fixed. NOT built: scanning the QR code, a release build with signing, offline use and sync (spec checks 3, 4, 6). Results and what was not verified: [docs/dev/personal.md](../dev/personal.md).

## 23. Package P7, third part (P7c): offline entry and sync on the phone

The suite's offline entry (an encrypted outbox on the device, sent in order, each change exactly once) works inside the phone app. Added: the column merge of section 5 (a change that waited carries the values it was made from; other columns changed on the computer are merged, the same column is a conflict the person resolves, nothing is ever overwritten silently), and removal of a phone now makes what it kept unreadable with any key given out again, and the app deletes it.

Run in the app on an emulator and on a real phone over the home network (21 Nov 2026): a row entered while the computer was away arrived exactly once; different columns merged; the same column asked and kept the computer's value until "Keep mine". The conflict rules have their own tests against the database. NOT built: starting the app without the computer; deletes offline (so "deletes win only after the user confirms" has nothing to act on); offline use of tasks, notes, the clipboard and the assistant. Results and what was not verified: [docs/dev/personal.md](../dev/personal.md).

## 24. Package P7, fourth part (P7d): starting the phone app without the computer

The app keeps a copy of the page and, in the phone's keystore, the key of what the pages keep on the phone; the pages keep a sealed start record of the workspace. With the computer away, and reached within the last 14 days, the app starts from these: apps that work offline open and take entries, which are sent once when the computer is back. This is the exception to "no cold-start offline on phones" (D32) that section 12 announced, for the phone app only; it needs a security review.

Run on the emulator (21 Nov 2026): the app closed, the computer away, the app started, a row entered, the computer back: the row there exactly once. Run on the owner's phone too (Android 13, home network): failed first (requests to an absent computer hang; fixed), then passed. A removed phone that stays away can still be opened offline for up to 14 days (it holds the key): spec check 5 of P7 holds only from the phone's next contact. Results and what was not verified: [docs/dev/personal.md](../dev/personal.md).
