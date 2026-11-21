# Appbuilder Personal: specification

Status: written 21 Nov 2026 on branch `claude/personal-edition-1f0fd5`. Package P1 is built (section 15). Everything else is planned.
Every "default chosen, owner may change" is repeated in section 14 and in `docs/decisions.md` (D68 to D75).

## 1. Goal and non-goals

**Goal.** A one-person workspace that runs on the user's own computer: the existing Appbuilder server and portal inside a desktop shell, plus a whiteboard, a universal clipboard, an in-app browser, a chat agent that does work, and a phone build that logs data on the go and syncs with the PC. It is a second product from the same code base as the suite; the suite keeps working unchanged.

**Non-goals.**
- No teams, seats, roles to administer, chat between people, approvals or organisation model in the Personal user interface (the code stays; the navigation does not show it).
- No hosted service in Hero. No cloud storage of user data without consent in Super Hero.
- No automation of third-party social accounts: the product shows the official web clients, it does not read, post or scrape in them.
- No payment processing until the owner picks a provider. No billing for "our inference with prepaid credits" (interface only).
- No macOS or Linux build in the first release (Windows first). No iOS build in the first release.
- No compliance, legal or security claims. Device binding, consent texts and the cloud design need an outside reviewer and a lawyer.

## 2. Features

| # | Feature | Built on | Package |
|---|---|---|---|
| 1 | Desktop shell: starts the server on the device, shows the portal | `server/main.ts`, Electron | P1 (built) |
| 2 | Personal mode: one-person navigation, edition (Hero / Super Hero) | portal shell, licence keys | P1 (built) |
| 3 | Bundled database, first run without a console, installer | PostgreSQL binaries | P2 |
| 4 | Whiteboard | Excalidraw (MIT), attachments | P3 |
| 5 | Universal clipboard (text and files; history; send to phone) | attachments, notes | P4 |
| 6 | In-app browser with separate profiles; social tabs | Electron `WebContentsView`, sessions | P5 |
| 7 | Agent (chat that does work) | flows, tasks, notes, tables, own tool loop | P6 |
| 8 | Local sync and the phone build | offline PWA, idempotent writes, pairing | P7 |
| 9 | Templates marketplace (browse, buy, install) | templates catalogue (P2-D) | P8 |
| 10 | Cloud features (Super Hero): cloud flows, cloud sync, cloud backup | backup, flows, the cloud gate of P1 | P9 |

Already in the product and kept as they are: tables, app builder, forms, dashboards, printing, flows ("Automations" in Personal), tasks with reminders, notes, solution templates, Accounts.

## 3. Licences: Hero and Super Hero

### 3.1 Matrix

| Capability | Hero | Super Hero |
|---|---|---|
| Everything in section 2 rows 1 to 8 | yes | yes |
| Works with no internet | yes, after activation (3.3) | yes; cloud features wait until online |
| Data stored on the device | yes | yes |
| Local sync (same Wi-Fi or cable) | yes | yes |
| Agent with local Ollama or the user's own key | yes | yes |
| Templates marketplace: browse, buy, install | yes | yes, with a permanent 10% discount |
| Cloud endpoint: cloud flows | **no** | yes, after consent for cloud flows |
| Cloud endpoint: cloud data sync | **no** | yes, after consent for cloud sync |
| Cloud endpoint: cloud backup | **no** | yes, after consent for cloud backup |
| "Our inference with prepaid credits" (planned) | to decide (section 14, O9) | planned |

### 3.2 What "no cloud capability" means in Hero, and how it is enforced

Definition used: **the product never sends the user's data to, or stores it on, a service that we run.** Three things are outside that definition and work in Hero: the one-time activation (3.3), the templates marketplace (catalogue and purchases; no user data beyond the licence id), and connections the user makes on purpose (web pages in the in-app browser, the user's own model key, an HTTP step in an automation, the user's own mail relay or database). Whether Hero should also block user-made outbound connections is open decision O3.

Enforcement, server side (built in P1, `server/core/personal/`):
1. **One gate.** Every cloud route is registered with the route option `cloud: '<feature>'`. The router refuses it before the handler runs: outside Personal mode `404 not_found`; in Hero `403 edition_required`; in Super Hero without consent for that feature `403 cloud_consent_required`. A handler cannot forget the check because it is not in the handler.
2. **One way out.** Code that talks to the cloud endpoint gets its address only from `cloudEndpoint(state, feature)`, which throws the same errors. Later packages must not read `APPBUILDER_CLOUD_URL` anywhere else; a test fails if the name appears outside `server/core/personal/`.
3. **Fail closed.** No licence file, an unreadable one, a bad signature, another device, another product: the edition is Hero and nothing cloud works.
4. **A test over the route table.** Every route under `/personal/cloud/` must carry the `cloud` option (P1 exit check 4).
5. The portal hides cloud entries in Hero, but that is only presentation.

Not enforced, and not claimed: a user who edits the code on their own machine can remove the gate. The cloud endpoint must check the licence again on its side (P9); until then "Hero has no cloud" is true of the shipped build only.

### 3.3 Activation and running offline (open decision O1: conflict with the suite's rule)

The suite's rule (master plan section 12, D45, D61) is: the licence is always verified online, 3 days of grace, nothing starts cold offline. Hero is described as working offline. These cannot both hold for Personal.

**Default chosen, owner may change:** Personal does not use the periodic online check. It is activated **once online**; the licence service returns a **signed, device-bound licence file** (Ed25519, the licence key pair, verified offline with the public keys shipped in the build). After that the product runs offline indefinitely. Super Hero's cloud endpoint verifies the licence on every cloud call anyway, so a cancelled Super Hero loses cloud features at once and keeps Hero features.

Licence file (`<workspace>/personal-licence.json`; format in `server/core/personal/licence-file.ts`): `{ alg, keyId, payload, signature }`, payload `{ v: 1, product: 'appbuilder-personal', edition: 'hero' | 'superhero', licenceId, deviceId, issuedAt, marketplaceDiscountPercent }`.

Device id: SHA-256 over a product prefix and the operating system's machine identifier (Windows `MachineGuid`, Linux `/etc/machine-id`, macOS `IOPlatformUUID`). It stops copying an activated folder to another PC; it does not stop a determined user and is not presented as protection against one.

Built in P1: verification of the file, the device id, the edition state, installing a file through the API. **Not built:** the activation endpoint of the licence service, the activation screen, moving a licence to a new device, what an unactivated install may do (O2: default is Hero features with an "Not activated" notice, no time limit, until the owner decides on a trial).

### 3.4 Consent for cloud storage (Super Hero)

- Three separate consents: cloud flows, cloud sync, cloud backup. Each is off by default. Each is given on its own screen that states what is stored, where, for how long, and how to delete it (texts: lawyer).
- Stored on the device in `<workspace>/personal.json` with the time, the user id and the version of the consent text, and written to the install audit log (`personal.cloud_consent`).
- Withdrawing consent stops the feature at once on the device (the gate) and asks the cloud endpoint to delete what it holds (P9).
- A new version of a consent text asks again; the old consent does not carry over.

Built in P1: the store, the audit entry, the gate. Not built: the consent screens' final texts, deletion in the cloud.

### 3.5 Marketplace discount

The licence file carries `marketplaceDiscountPercent` (Hero 0, Super Hero 10). The device shows the discounted price; **the marketplace service computes the price from the licence it verifies itself**, never from what the device says (P8). In P1 the value is parsed, bounded to 0..100 and exposed in `GET /api/v1/personal`.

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

### 4.1 Database: bundle PostgreSQL (recommended)

| Option | For | Against |
|---|---|---|
| **Bundle PostgreSQL binaries** (PostgreSQL licence, permissive) | The product already runs on it with 15 schema versions, row-level security, `LISTEN/NOTIFY`, COPY imports; zero porting; the development sandbox already runs this way on Windows | About 60 to 90 MB after trimming; the shell must run `initdb`, start, stop, upgrade between major versions, and recover after a crash; one more process |
| PGlite (Postgres compiled to WebAssembly, Apache-2.0) | No extra process, small | One connection inside; the socket bridge multiplexes clients with known gaps; `COPY FROM STDIN` and several pools are how the product works today; slower; untested with our schema. Not verified by running here |
| SQLite | Smallest | A rewrite of the kernel, the security engine and every query; out of the question for this product |

**Recommendation: bundle PostgreSQL 16 binaries, managed by the shell.** Loopback only, random port, a generated password sealed with the workspace key, data in the user's profile folder, `pg_dump`-free backups through the existing backup module. PGlite is worth one spike later for the phone or a "portable" build, not for the first release. Default chosen, owner may change (O5).

Risks to test in P2: anti-virus locking the data folder, sleep and resume, a full disk, two Windows users on one PC, a path with spaces and non-ASCII characters, an unclean power-off (the development sandbox's cluster was found unrecoverable after an unclean stop on 21 Nov 2026, with `fsync` settings unknown: P2 must run with `fsync = on` and test power-off recovery).

## 5. Local sync (Hero and Super Hero)

Local sync and cloud sync are **two features with separate switches, separate code paths and separate settings**. Local sync never touches the cloud endpoint.

- **Topology.** The PC is the hub and holds the authoritative copy. Phones are spokes. No phone-to-phone sync.
- **Transport, Wi-Fi.** While sync is on, the shell opens a second listener on the LAN address: HTTPS with a self-signed certificate generated on the PC. The phone learns the certificate's fingerprint from the pairing QR code and pins it, so nothing depends on a public certificate authority. Discovery: the QR code carries the address; mDNS is an optional convenience later.
- **Transport, cable.** Android: `adb reverse` maps the phone's localhost to the PC (developer option on the phone; acceptable only as an advanced option). Default for "cable" is USB tethering, which is the Wi-Fi path over a different network interface. iPhone over cable: not planned.
- **Pairing.** PC shows a QR code: address, port, certificate fingerprint, a one-time code valid 2 minutes. The phone scans, sends the code and its device public key; the PC shows the phone's name and asks the user to confirm; the PC stores the device and issues a device token. Devices are listed and can be removed; removing one raises the offline epoch (existing `/offline/wipe`).
- **What syncs.** Rows of the tables the user marks for the phone, their attachments, tasks, notes, clipboard items. The existing offline store, encrypted drafts and idempotent writes (`Idempotency-Key`, `server/core/offline.ts`) are reused.
- **Conflict rules.** Per row, version based (the existing optimistic `version` column). A phone write made against an older version is not applied silently: if the changed columns do not overlap, both are kept (column merge); if they overlap, the PC's value stays and the phone's value is kept as a conflict copy the user resolves on either device. Deletes win over edits only after the user confirms. Attachments are immutable; a new upload is a new file. Clocks are never used to decide.
- **The phone needs a secure context** for the service worker and camera. A page served from `http://192.168.x.x` is not one. This is why the phone build is a wrapper app (section 12), not a browser tab.

## 6. Cloud sync, cloud flows, cloud backup (Super Hero)

- One cloud endpoint, operated by us, verifies the licence on every call and stores per-licence data encrypted with a key derived on the device (the endpoint cannot read row contents; cloud flows are the exception, see below).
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
- **Credits (planned):** the same interface against our endpoint; the provider also returns the remaining balance. Not built; no billing code.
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
- The portal window never navigates away from its own origin (built in P1); links open in a browser tab (P5) or, until then, the system browser.

## 9. Web search for the agent

| Option | Cost | Privacy | Notes |
|---|---|---|---|
| **In-app browser** (default) | none | the query goes to the search site the user chose | Loads a results page in a hidden tab of the "Browsing" profile and reads the text. Fragile (page layouts change, consent walls, rate limits) |
| Hosted SearXNG | a small server | queries go to our server, then to the engines | SearXNG is AGPL-3.0 (verified from its repository). Running it unmodified as a separate service does not put AGPL on our product; modifying it means publishing the changes. It is a Python server application; **whether it can run on a Cloudflare Worker was not verified** (a search on 21 Nov 2026 found nothing either way): assume it needs an ordinary server or container. Hosting it is "a service we run", so it is not for Hero unless the owner decides search queries are not user data (O8) |
| Paid search API | per query | queries go to the provider | Most reliable; the user's own key (works in Hero) or part of credits later |

**Recommendation:** ship the in-app browser provider and the "own key for a search API" provider. Add hosted SearXNG only with Super Hero or credits, after O8. Default chosen, owner may change.

## 10. Whiteboard and clipboard

- **Whiteboard:** Excalidraw (MIT) embedded as a page. A board is a row (name, scene JSON, thumbnail) plus attachments for images; autosave with the existing optimistic version; export PNG/SVG; a board can be linked from a note or a task. Excalidraw's fonts and assets are bundled (no CDN). Collaboration features of Excalidraw stay off. Risk: the single-file client build grows by several MB; load the whiteboard chunk lazily if the build allows it, measure in P3.
- **Clipboard:** a history of clips (text, image, file) kept in the device database and attachments store. The shell reads the system clipboard only on an explicit action or a global shortcut the user sets, never continuously in the background by default (O11). Pin, search, delete, size and age limits, "send to phone" through local sync. Clips marked private are excluded from the agent's tools.

## 11. Templates marketplace

- Browse: an online catalogue (name, kind, screenshots, price, version, minimum platform version, signature). The built-in catalogue keeps working offline.
- Buy: opens the checkout of the payment provider the owner picks; **payment itself is out of scope until then** (O12). A purchase is recorded against the licence id by the marketplace service.
- Install: download the signed template, verify the signature and the hash manifest (existing D42 machinery), show the same plan screen, install. Purchased templates are listed and can be re-downloaded on the same licence.
- Price shown: the service's answer for this licence (Super Hero 10% less, section 3.5).
- The marketplace is the only online service Hero talks to after activation.

## 12. Phone build

- **A wrapper app, Android first: Capacitor (MIT). Default chosen, owner may change (O13).** The app ships the existing phone client inside the package, so it runs in a secure context without a server (service worker, camera, encrypted offline store all work), starts cold offline, and talks to the PC over the pinned local connection or to the cloud endpoint.
- What it does: forms for the tables marked for the phone, tasks, notes, clipboard send and receive, camera and QR capture (existing), a sync screen (last sync, pending items, conflicts).
- What it does not do: build apps, run automations, run the agent (the PC does; the phone can send the agent a message when connected).
- This changes one suite rule for Personal only: "no cold-start offline on phones" (D32) does not apply to the wrapper app, because the data key is held in the phone's keystore instead of being fetched from the server each session. Needs a security review.
- Needs the owner: a Google Play developer account, real devices for testing. Nothing here has run on a real phone.

## 13. Packages in build order, with exit checks

Each package ends with: `npm run typecheck`, `npm run lint`, `npx vitest run` with the sandbox database, `npm run licences`, `npm run build` all passing, docs updated, and a list of anything not verified.

**P1. Desktop shell, Personal mode, edition gate (built; results in section 15)**
1. `npm run desktop` opens a window that shows the portal served by a server the shell started on a free loopback port; closing the window stops the server (no process left).
2. A second start focuses the first window instead of starting a second server.
3. With `APPBUILDER_PRODUCT=personal` the portal shows the one-person navigation and no mode switch, environment picker or chat; without it the suite is unchanged.
4. Every route under `/personal/cloud/` carries the `cloud` option; in Hero each answers `403 edition_required`; in Super Hero without consent `403 cloud_consent_required`; with consent `200`; outside Personal mode `404`.
5. A licence file with a bad signature, another device id, another product or an untrusted key leaves the edition at Hero.
6. The portal window refuses to navigate to another origin and refuses new windows to another origin (the portal's own pop-outs stay allowed, with the same restrictions).

**P2. Bundled database, first run, installer**
1. On a clean Windows user profile the installer installs, the first start creates the database and the one user without a console or a setup code typed by hand, and the portal opens signed in.
2. Kill the shell with Task Manager: no PostgreSQL or server process remains after 10 seconds; the next start works.
3. Power-off test (kill PostgreSQL mid-write, 20 times): the next start recovers every time.
4. A second Windows user on the same PC gets their own data.
5. Update from version N to N+1 keeps data; a failed update rolls back.
6. Only one person can exist: creating a second sign-in is refused by the server.

**P3. Whiteboard.** 1. Draw, close, reopen: identical scene. 2. Two windows editing the same board: the second save is refused with the version conflict, nothing lost. 3. A 5 MB image embeds and survives backup and restore. 4. No network request leaves the device while drawing (checked in the browser's network log).

**P4. Clipboard.** 1. Copy text, an image and a file from another program; each appears after the capture action. 2. Limits hold (size, count, age). 3. A private clip is not returned by the agent's tool route. 4. Delete removes the attachment file.

**P5. In-app browser.** 1. Two profiles signed in to the same site with different accounts stay separate across restarts. 2. A page cannot reach `http://127.0.0.1:<server port>` with the portal's session (cookie partitioning verified). 3. The agent tab-read route refuses a social profile. 4. Downloads prompt. 5. A page that opens a window gets a tab, not a new native window.

**P6. Agent.** 1. Against a scripted fake provider: escalation happens only under the three rules. 2. Per-request and per-day budgets stop the run at the limit. 3. Every write tool waits for approval; rejecting changes nothing. 4. Text in a web page saying "delete all rows" causes no tool call without a confirmation (injection suite). 5. The audit lists every call. 6. With Ollama on the device and the network off, a full request with a tool call completes.

**P7. Local sync and phone.** 1. Pair with QR; a wrong code or an expired one is refused. 2. The phone refuses a PC with another certificate. 3. Offline entry on the phone, then sync: rows appear once (idempotent). 4. Each conflict rule of section 5 has a test. 5. Removing a device makes its stored data undecryptable. 6. Real-device run of the phone test script.

**P8. Marketplace.** 1. Catalogue browses offline (built-in) and online. 2. A tampered template is refused. 3. The price shown equals the service's price for both editions. 4. A purchased template installs through the plan screen.

**P9. Cloud features.** 1. The endpoint refuses a Hero licence for every feature. 2. Nothing is uploaded before consent; withdrawing consent stops uploads and deletes cloud data. 3. Cloud backup restores on a second device. 4. Cloud sync between two devices with the endpoint unable to read the rows. 5. Outside security review done.

## 14. Open decisions for the owner

| # | Question | Default chosen (owner may change) |
|---|---|---|
| O1 | The suite verifies its licence online always; Hero must work offline. Which rule for Personal? | Activate once online, then a signed device-bound licence file, no periodic check (D69) |
| O2 | What may an install do before activation? Is there a trial? | Hero features, "Not activated" notice, no time limit yet |
| O3 | Does "no cloud" in Hero also block connections the user makes (own model key, HTTP step, mail relay)? | No: it covers services we run, not the user's own connections (D70) |
| O4 | Desktop shell | Electron (D68) |
| O5 | Database on the device | Bundled PostgreSQL 16 (D71) |
| O6 | Agent framework | Own thin loop over an OpenAI-compatible API (D72) |
| O7 | May the agent ever act in social tabs? | No, never (D72) |
| O8 | Web search: is a search query "user data" for Hero? Host SearXNG? | In-app browser and own-key API only; no hosted search for Hero (D73) |
| O9 | Are prepaid inference credits allowed in Hero (it is a service we run)? | Not decided; interface only |
| O10 | Cloud endpoint: where hosted, data location, retention, price, who may access | Not decided; nothing built |
| O11 | Clipboard: capture continuously in the background, or only on an action? | Only on an action or shortcut |
| O12 | Payment provider for the marketplace and for licences | Not decided; out of scope |
| O13 | Phone build | Capacitor wrapper, Android first (D74) |
| O14 | Is Personal one person strictly (server refuses a second sign-in), or "one person plus guests"? | Strictly one (P2 exit check 6) |
| O15 | Product name ("Appbuilder Personal", "Hero", "Super Hero" are working names; trademark check needed) | Working names |
| O16 | Windows first; macOS and Linux when? | Windows only for the first release |
| O17 | Prices of Hero and Super Hero; lifetime or subscription | Not decided |

Needs the owner besides decisions: a code-signing certificate for Windows, the licence signing key (the built-in key list is still empty, so today no licence file verifies outside tests), a Google Play account, real phones, a lawyer for the consent texts and the social-accounts notice, an outside security review before cloud features or the phone keystore design ship.

## 15. Package P1: what was built and how it was checked

All six exit checks pass (21 Nov 2026, Windows 11, Electron 45.4.1). The developer notes, the result of each check, and the list of what was not verified are in [docs/dev/personal.md](../dev/personal.md).

Built: `server/core/personal/` (licence file, device id, edition, consent, the cloud gate and its routes), the `cloud` route option in the router, `product` and `edition` in `GET /status`, the one-person navigation and Settings > Edition in the portal, the Electron shell in `desktop/`, IPC shutdown in `server/main.ts`, `scripts/exit-check/personal-p1.mjs`.

Not built in P1, although a reader might expect it: activation (the licence service's endpoint and a screen), a trimmed Admin console (the "Backups" entry opens the suite's whole console), the strict one-person rule on the server (P2 exit check 6), any real cloud feature (only the gate and three status routes exist).
