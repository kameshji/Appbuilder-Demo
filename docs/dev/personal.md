# Appbuilder Personal in the code

Plan and decisions: [personal-spec.md](../plan/personal-spec.md), decisions D68 to D75. This page describes what is built (package P1) and how it was checked. Everything else in the specification is not built.

Appbuilder Personal is the same server and portal as the suite, started in another mode. The suite is unchanged when the mode is off.

## Switching it on

| Setting | Meaning |
|---|---|
| `APPBUILDER_PRODUCT=personal` | The server runs as Appbuilder Personal. The desktop shell sets it. |
| `<workspace>/personal-licence.json` | The signed, device-bound licence file. `APPBUILDER_PERSONAL_LICENCE_FILE` names another path. |
| `<workspace>/personal.json` | Consent for cloud storage, per feature. |
| `APPBUILDER_CLOUD_URL` | The cloud endpoint (https only). Read in one place: `cloudEndpoint()`. No endpoint exists yet. |
| `APPBUILDER_LICENCE_PUBLIC_KEY` | As in the suite: replaces the built-in licence keys (tests). The built-in list is empty until the vendor makes the key, so today no licence file verifies outside tests. |

## Server: `server/core/personal/`

- `licence-file.ts`: the licence file format, `signPersonalLicence` (for the licence service and tests) and `verifyPersonalLicence` (signature by a trusted licence key, product, shape, device). It never throws and never upgrades on doubt.
- `device.ts`: the device id, a hash of the operating system's machine identifier (Windows `MachineGuid` read with `reg.exe`, Linux `/etc/machine-id`, macOS `IOPlatformUUID`). The raw identifier never leaves the module.
- `edition.ts`: the mode, the edition state of one server, consent storage, **the gate**, and the routes.

### The gate for cloud features

1. A cloud route is registered with the route option `cloud: 'flows' | 'sync' | 'backup'` (`server/core/contracts.ts`). `router.ts` refuses it before the handler: outside Personal `404 not-found` (before the session), in Hero `403 edition_required`, in Super Hero without consent for that feature `403 cloud_consent_required` (both after the session).
2. Code that sends anything to the cloud gets the address from `cloudEndpoint(services, feature)`, which applies the same rule and is the only reader of `APPBUILDER_CLOUD_URL` (a test fails if the name appears in another server file).
3. Every route under `/personal/cloud/` must carry the option, and no route elsewhere may (integration test over `router.routes()`).

To add a cloud feature later: register its routes under `/personal/cloud/<feature>/...` with `cloud: '<feature>'`, and call `cloudEndpoint` wherever a request leaves the device. Do not add a second check in the handler; do not read the address anywhere else.

### Routes

| Route | Who | What |
|---|---|---|
| `GET /api/v1/status` | anyone | In Personal adds `product: 'personal'` and `edition`. |
| `GET /api/v1/personal` | signed in | Product, edition, activation, the cloud features with their consent; the device id and licence id for administrators. In the suite: `{ personal: false, ... }`. |
| `POST /api/v1/personal/licence` | administrator | Installs a licence file (the file's JSON as the body). A file that does not verify is refused with the reason and changes nothing. Audited `personal.licence_installed`. |
| `PUT /api/v1/personal/cloud-consent` | administrator | `{ feature, granted }`. Granting is refused in Hero; withdrawing always works. Audited `personal.cloud_consent`. |
| `GET /api/v1/personal/cloud/<feature>/status` | signed in, behind the gate | The first cloud routes: whether an endpoint is configured. |

## Portal

- `src/platform`: `WorkspaceState.product` is set from `GET /status`.
- `src/portal/personal/nav.ts`: the one-person navigation (My work, Build, This device). Hero lists no Cloud entry.
- `src/portal/Shell.tsx`: in Personal, that navigation replaces the Dev mode and User mode menus; no mode switch, environment picker, chat button or storage badge; the brand reads "Appbuilder Personal" with the edition next to it.
- `src/portal/modules.ts`: the planned Personal modules (`product: 'personal'`), which the suite's menus skip.
- `src/portal/personal/EditionSection.tsx`: Settings > Edition (edition, licence file, consent switches).

The portal only presents. Pages the navigation does not list (Security roles, Solutions, Connections, Approvals, Accounts, the whole Admin console behind "Backups") still open by address: the server decides access as before.

## Desktop shell: `desktop/`

`npm run desktop` (after `npm run build`) starts Electron with `desktop/main.mjs`.

- One instance per user-data folder (`requestSingleInstanceLock`); a second start focuses the first window and ends.
- A free loopback port from the operating system; never 5174, 5432 or 5433.
- The server is `server/main.ts` run by Electron's own Node (`child_process.fork`), with `PORT`, `APPBUILDER_HOST=127.0.0.1`, `APPBUILDER_WORKSPACE` and `APPBUILDER_PRODUCT=personal`. Settings that would open the server to other computers are removed from its environment (`STRIPPED_ENV` in `desktop/lib.mjs`).
- Stop: the shell sends the IPC message `shutdown` and waits 10 seconds before killing; `server/main.ts` also shuts down when the IPC channel closes, so a shell that dies leaves no server.
- The window: `sandbox`, `contextIsolation`, no Node integration, no preload, no `<webview>`. It stays on the server's origin; other web and mail links go to the system browser; other schemes are dropped. Permissions are granted only to the server's own pages and only from a short list.
- `<user data>/desktop-state.json` holds the shell's pid, the server's pid and the origin (no secrets) for diagnostics and the exit check.

Not there yet (package P2): the bundled database, a first run without a console (the setup code is printed where the shell was started), the installer, code signing, auto-update. Electron is a development dependency today; when it ships it becomes part of the product and its notices (Electron, Chromium, Node) must go into `THIRD-PARTY-NOTICES.md`.

## Tests and checks

| What | Where | How |
|---|---|---|
| Licence file, device id, gate, consent storage, one reader of the cloud address | `server/core/personal/personal.test.ts` | `npx vitest run server/core/personal` |
| A real install: suite unchanged; Hero; bad licence files; Super Hero; consent per feature; audit; restart; copied workspace | `server/core/personal/personal.integration.test.ts` | the same, with `APPBUILDER_TEST_DB` |
| Navigation, modules, Settings sections | `src/portal/personal/nav.test.ts` | `npx vitest run src/portal` |
| Shell helpers and a real child process over IPC | `desktop/lib.test.ts` | `npx vitest run desktop` |
| The window, in a real Electron | `scripts/exit-check/personal-p1.mjs` | `npm run build`, then `node scripts/exit-check/personal-p1.mjs` (settings in its header; needs `PUPPETEER_CORE` and a sandbox PostgreSQL) |

## Package P1 exit checks: results (21 Nov 2026, Windows 11, Electron 45.4.1 with Node 24.22.3)

| # | Check | Result | How |
|---|---|---|---|
| 1 | The shell opens a window showing the portal served by a server it started on a free loopback port; closing stops the server | pass | run: `personal-p1.mjs` checks 1, 1b, 1c (also: the LAN address does not answer; a hostile `APPBUILDER_ALLOWED_HOSTS` does not reach the server; a killed shell takes the server with it) |
| 2 | A second start starts no second server | pass | run: `personal-p1.mjs` check 2 |
| 3 | One-person navigation, no mode switch, environment picker or chat; the suite unchanged | pass | run: `personal-p1.mjs` check 3 (every entry opened, no error boundary, no page error); suite: `nav.test.ts`, `modules.test.ts`, the integration test's suite block |
| 4 | Cloud routes behind the gate; Hero 403; Super Hero needs consent; outside Personal 404 | pass | run: integration test; Hero and Super Hero also from inside the Electron window (checks 4 and 4b: a licence file for this device installed, the Cloud sync switch clicked on and off) |
| 5 | Bad signature, other device, other product, untrusted key leave Hero | pass | run: unit and integration tests |
| 6 | The window refuses another origin and new windows to another origin | pass | run: `personal-p1.mjs` check 6 |

Not verified, or only read:
- The exit check ran 5 times with every check passing; one earlier run failed at 1c (no window found after the restart) and the cause was not found. The script now reports the shell's own error when that happens.
- The full vitest run has one failure when started from Git Bash on Windows (`backup.integration.test.ts` calls `tar`, and Git Bash's `tar` cannot read a `C:\` path). It fails the same way without this branch's changes and passes from PowerShell.
- The suite's own browser exit checks (`scripts/exit-check/p3.mjs`) were not re-run on this branch.
- "Install a licence file" in Settings: the route is tested; the file picker was not driven.
- macOS and Linux: `device.ts` has code for both; only Windows ran (this branch has not run in CI).
- A packaged build: nothing is packaged. `process.execPath` as the server's Node works in development; a packaged app may need the `runAsNode` fuse left on or a separate Node (decide in P2).
- Downloads from the portal inside the shell (exports, PDFs) and printing were not exercised.
- No outside security review of the shell, the gate or the licence file.
