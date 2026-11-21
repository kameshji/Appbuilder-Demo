# Appbuilder Personal in the code

Plan and decisions: [personal-spec.md](../plan/personal-spec.md), decisions D68 to D78. This page describes what is built (package P1) and how it was checked. Everything else in the specification is not built.

Appbuilder Personal is the same server and portal as the suite, started in another mode. The suite is unchanged when the mode is off.

## Switching it on

| Setting | Meaning |
|---|---|
| `APPBUILDER_PRODUCT=personal` | The server runs as Appbuilder Personal. The desktop shell sets it. |
| `APPBUILDER_LICENCE_URL` | The licence service, as in the suite. There is no built-in address yet: without it activation answers 503. |
| `APPBUILDER_LICENCE_PUBLIC_KEY` | As in the suite: replaces the built-in licence keys (tests). The built-in list is empty until the vendor makes the key. |
| `<workspace>/personal-activation.json` | The licence id and the install key (sealed with the workspace key) entered at activation. `APPBUILDER_LICENCE_ID` / `_KEY` in the environment win over it (development). |
| `<workspace>/personal.json` | Consent for cloud storage, per feature. |
| `APPBUILDER_CLOUD_URL` | The cloud endpoint, the PHP gateway (https only). Read in one place: `cloudEndpoint()`. No gateway exists yet. |

## Licence: the suite's online check, weekly

Personal has no licence code of its own. It uses `server/core/licence/` (client, signed answers, the read-only gate) with two differences:

- `answer.ts`: an answer for a plan that starts with `personal-` is valid for 7 days (`PERSONAL_GRACE_MS`, `graceFor(plan)`); the licence service issues it so and the client accepts it so. Suite plans keep 72 hours.
- `app.ts` starts the licence client with `personalLicenceEnv()`: the id and key from the activation file.

The plan names the edition: `personal-free`, `personal-hero`, `personal-superhero` (`editionOfPlan`). On the licence service: `licence-service org create --name <person> --kind lifetime --plan personal-hero --maintenance-until <2 years>`, `key issue <licence id>`, and `plan set <licence id> personal-superhero` for an upgrade. `maintenanceUntil` is Hero's "updates until"; Super Hero is "for life".

## Server: `server/core/personal/edition.ts`

- **State.** `personalFor(services)` reads the licence client's current view on every call: activated (a valid answer for a Personal plan exists), the edition, its `ENTITLEMENTS`, the update dates, the consents. Nothing is cached, so a check, a lapse or an upgrade shows at once.
- **The lock.** `personalLocked()` is called by the router for every route, before the session: in Personal and not activated, everything except `/status`, `/setup/*`, `/auth/*`, `GET /personal` and `POST /personal/activate` answers `403 activation_required`. The WebSocket endpoint is not covered (it carries nothing without the routes; close it in P2).
- **Activation.** `POST /personal/activate { licenceId, installKey }` restarts the licence client with them and checks at once. Kept only when the service answers with a valid Personal licence for that id; otherwise the client goes back to what it had and the reason is returned. Audited (`personal.activated`, `personal.activation_failed`).
- **A lapsed week, a suspended licence, a duplicate install:** the existing read-only gate (`503 licence_read_only`). The install stays "activated": reading and export go on.
- **Limits** (`server/core/limits.ts`): `services.setCreationLimits()` gives the table and flow limits of the edition (null: none). Tables are checked in the meta store's `upsert` (a new id beyond the limit, system tables excepted), flows in the flow store's `insert`. `403 limit_reached`.
- **The cloud gate.** A cloud route is registered with the route option `cloud: 'flows' | 'sync' | 'backup'`; the router refuses it before the handler: outside Personal `404` (before the session), then `403 activation_required`, Free `403 edition_required`, no consent `403 cloud_consent_required`. `cloudEndpoint(services, feature)` applies the same rule and is the only reader of `APPBUILDER_CLOUD_URL` (a test fails otherwise). Every route under `/personal/cloud/` must carry the option, and no other route may.

To add a cloud feature later: register its routes under `/personal/cloud/<feature>/...` with `cloud: '<feature>'`, and call `cloudEndpoint` wherever a request leaves the device. Do not add a second check in the handler.

To change the offer (limits, cloud flow counts, discount, preview order): `ENTITLEMENTS` in `edition.ts`, one table.

### Routes

| Route | Who | What |
|---|---|---|
| `GET /api/v1/status` | anyone | In Personal adds `product: 'personal'`, `edition`, `activated`. |
| `GET /api/v1/personal` | signed in | Activation, edition, entitlements, update dates, the cloud features with their consent; licence id, validity and last check for administrators. In the suite: `{ personal: false, ... }`. |
| `POST /api/v1/personal/activate` | administrator | See above. Works while not activated. |
| `PUT /api/v1/personal/cloud-consent` | administrator | `{ feature, granted }`. Granting is refused in Free; withdrawing always works. Audited `personal.cloud_consent`. |
| `GET /api/v1/personal/cloud/<feature>/status` | signed in, behind the gate | The first cloud routes: whether an endpoint is configured; for flows also how many may run in the cloud. |
| `POST /api/v1/install/licence/check` | install administrator | The suite's "check now": used by Settings > Edition to pick up an upgrade. |

## Portal

- `src/platform`: `WorkspaceState.product` (`edition`, `activated`) is set from `GET /status`. A workspace load refused with `activation_required` leaves the person signed in with nothing loaded.
- `src/portal/Auth.tsx`: in Personal and not activated, the gate shows `personal/ActivationScreen.tsx` and nothing else.
- `src/portal/personal/nav.ts`: the one-person navigation (My work, Build, This device). Free lists no Cloud entry.
- `src/portal/Shell.tsx`: in Personal, that navigation replaces the Dev mode and User mode menus; no mode switch, environment picker, chat button or storage badge; the brand reads "Appbuilder Personal" with the edition next to it.
- `src/portal/personal/EditionSection.tsx`: Settings > Edition (what the edition allows, the licence and "Check now", consent switches).

The portal only presents. Pages the navigation does not list (Security roles, Solutions, Connections, Approvals, Accounts, the whole Admin console behind "Backups") still open by address: the server decides access as before.

## Desktop shell: `desktop/`

`npm run desktop` (after `npm run build`) starts Electron with `desktop/main.mjs`.

- One instance per user-data folder (`requestSingleInstanceLock`); a second start focuses the first window and ends.
- A free loopback port from the operating system; never 5174, 5432 or 5433.
- The server is `server/main.ts` run by Electron's own Node (`child_process.fork`), with `PORT`, `APPBUILDER_HOST=127.0.0.1`, `APPBUILDER_WORKSPACE` and `APPBUILDER_PRODUCT=personal`. Settings that would open the server to other computers are removed from its environment (`STRIPPED_ENV` in `desktop/lib.mjs`).
- Stop: the shell sends the IPC message `shutdown` and waits 10 seconds before killing; `server/main.ts` also shuts down when the IPC channel closes, so a shell that dies leaves no server.
- The window: `sandbox`, `contextIsolation`, no Node integration, no preload, no `<webview>`. It stays on the server's origin; other web and mail links go to the system browser; other schemes are dropped. Permissions are granted only to the server's own pages and only from a short list.
- `<user data>/desktop-state.json` holds the shell's pid, the server's pid and the origin (no secrets) for diagnostics and the exit check.

Not there yet (package P2): the bundled database, a first run without a console (the setup code is printed where the shell was started), the installer, code signing, auto-update and its check of the update entitlement. Electron is a development dependency today; when it ships it becomes part of the product and its notices (Electron, Chromium, Node) must go into `THIRD-PARTY-NOTICES.md`.

## Tests and checks

| What | Where | How |
|---|---|---|
| Plans and editions, entitlements, the lock's allow-list, the gate, consent storage, the table limit, 7-day validity, one reader of the cloud address | `server/core/personal/personal.test.ts` | `npx vitest run server/core/personal` |
| A real install with a real licence service: suite unchanged; locked until activated (every route); refused activations; Free limits; upgrade and downgrade; Hero and Super Hero; consent per feature; audit; restart; the weekly lapse | `server/core/personal/personal.integration.test.ts` | the same, with `APPBUILDER_TEST_DB` |
| Navigation, modules, Settings sections, Edition page texts | `src/portal/personal/nav.test.ts` | `npx vitest run src/portal` |
| Shell helpers and a real child process over IPC | `desktop/lib.test.ts` | `npx vitest run desktop` |
| The window, in a real Electron, with a licence service of its own | `scripts/exit-check/personal-p1.mjs` | `npm run build`, then `node scripts/exit-check/personal-p1.mjs` (settings in its header; needs `PUPPETEER_CORE` and a sandbox PostgreSQL) |

## Package P1 exit checks: results (21 Nov 2026, Windows 11, Electron 45.4.1 with Node 24.22.3)

| # | Check (spec section 13) | Result | How |
|---|---|---|---|
| 1 | The shell opens a window showing the portal of a server it started on a free loopback port; closing stops the server; a killed shell leaves none | pass | run: `personal-p1.mjs` 1, 1b, 1c (also: the LAN address does not answer; a hostile `APPBUILDER_ALLOWED_HOSTS` does not reach the server) |
| 2 | A second start starts no second server | pass | run: `personal-p1.mjs` 2 |
| 3 | Not activated: everything refused, only the activation screen; a non-Personal licence does not activate; a valid one opens the product | pass | run: integration test (every registered route, signed in and not); `personal-p1.mjs` 3 (the screen, typed in) |
| 4 | One-person navigation; the suite unchanged | pass | run: `personal-p1.mjs` 4 (every entry opened, no error boundary, no page error); suite: unit tests and the integration test's suite block |
| 5 | Free: table and flow limits, no cloud | pass | run: integration test (tables and flows); `personal-p1.mjs` 5 (tables, from inside the window) |
| 6 | Cloud routes behind the gate; consent per feature; a plan change applies at the next check | pass | run: integration test; `personal-p1.mjs` 6 (upgrade, "Check now", the Cloud sync switch clicked on and off) |
| 7 | The window refuses another origin and new windows to another origin | pass | run: `personal-p1.mjs` 7 |
| 8 | A week without the licence service: read-only, reading and export go on; writable at the next check | pass | run: integration test with an injected clock (not in the Electron window) |

Not verified, or only read:
- The licence service ran in the test process on 127.0.0.1 with a key made for the run. No real service address, no real key, no purchase.
- The 7-day lapse was driven by an injected clock on the server; nobody waited a week, and the read-only state was not looked at in the window.
- The limit on flows was tested through the flows route only; the limit on tables through the Tables route only. Templates, solution imports and the data model designer reach the same store functions (read, not run).
- macOS and Linux: only Windows ran (this branch has not run in CI).
- A packaged build: nothing is packaged. `process.execPath` as the server's Node works in development; a packaged app may need the `runAsNode` fuse left on or a separate Node (decide in P2).
- Downloads from the portal inside the shell (exports, PDFs) and printing were not exercised.
- An earlier version of the exit check failed once at 1c (no window found after the restart) and the cause was not found; it has passed on every run since, and the script now reports the shell's own error when that happens.
- The full vitest run has one failure when started from Git Bash on Windows (`backup.integration.test.ts` calls `tar`, and Git Bash's `tar` cannot read a `C:\` path). It fails the same way without this branch and passes from PowerShell.
- The suite's own browser exit checks (`scripts/exit-check/p3.mjs`) were not re-run on this branch.
- No outside security review of the shell, the lock, the limits or the gate. A person who changes the code on their own computer can remove all of them; the licence service and the gateway must not trust the device.
