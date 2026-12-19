# Appbuilder Personal in the code

Plan and decisions: [personal-spec.md](../plan/personal-spec.md), decisions D68 to D89. This page describes what is built (packages P1 to P6 and, of P7, pairing, the phone door, the Android app, offline entry with sync, and starting the app without the computer) and how it was checked. Everything else in the specification is not built.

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
- **The lock.** `personalLocked()` is called by the router for every route, before the session: in Personal and not activated, everything except `/status`, `/setup/*`, `/auth/*`, `GET /personal`, `POST /personal/activate` and `POST /personal/check` answers `403 activation_required`. The WebSocket endpoint is not covered (it carries nothing without the routes; close it in P2).
- **Activation by hand** (development runs only; a copy with a stamp refuses it, see package P2). `POST /personal/activate { licenceId, installKey }` restarts the licence client with them and checks at once. Kept only when the service answers with a valid Personal licence for that id; otherwise the client goes back to what it had and the reason is returned. Audited (`personal.activated`, `personal.activation_failed`).
- **A lapsed week, a suspended licence, a duplicate install:** the existing read-only gate (`503 licence_read_only`). The install stays "activated": reading and export go on.
- **Limits** (`server/core/limits.ts`): `services.setCreationLimits()` gives the table and flow limits of the edition (null: none). Tables are checked in the meta store's `upsert` (a new id beyond the limit, system tables excepted), flows in the flow store's `insert`. `403 limit_reached`. Every limited creation (tables, flows, whiteboards, the one person) counts and stores in one transaction that first takes `creationLock` (a PostgreSQL advisory lock per kind and environment, held until the transaction ends): of several creations at the same moment, each counts only after the one before it is stored. A count and an insert without the lock, also as one statement, let all of them through.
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

The bundled database, the first run and the packaged copy are described under package P2 below. Not there yet: the installer, code signing, auto-update and its check of the update entitlement. Electron is a development dependency today; when it ships it becomes part of the product and its notices (Electron, Chromium, Node) must go into `THIRD-PARTY-NOTICES.md`.

## Package P2: the bundled database, first run, the licence in the copy, a packaged copy

### The licence in the copy: `server/core/personal/stamp.ts`

A download is the same code for everyone plus `desktop/licence/personal-licence.json`, the **stamp**: `{ alg, keyId, payload, signature }` with the payload `{ v, product: 'appbuilder-personal', edition, licenceId, installKey, issuedAt }`, signed with the licence key. Made on the vendor's side by `licence-service key stamp <licence> --out <file>` (it issues a new install key for a `personal-*` licence and needs the signing key, as `serve` does).

- The shell names the file to the server (`APPBUILDER_PERSONAL_LICENCE_FILE`); a packaged copy always does, so a missing file locks the copy instead of opening manual activation.
- `edition.ts`: with a valid stamp the licence client starts with the stamp's id and key (the copy activates itself); `POST /personal/activate` answers `403 denied`; licence ids in the environment are ignored; the edition in use is the lower of the stamp's and the licence service's.
- A stamp that does not verify (edited, another key, not a stamp, missing) means: not activated, with the reason; `POST /personal/check` does not help.
- `desktop/licence/service.json` `{ "url": "https://..." }` is the licence service address of a build.
- A packaged copy's server gets a clean environment (`serverEnv({ clean: true })` in `desktop/lib.mjs`): every `APPBUILDER_*`, `NODE_*` and `ELECTRON_*` variable of the shell's environment is dropped, then the shell's own decisions are added. So the licence service address, the trusted key, the licence file, the database and Node options cannot be set from outside.

What this is not: protection against a person who changes the program files on their own computer. The files are readable text. The licence service, the gateway, the marketplace and the update server must each check the licence themselves.

### One person, one environment

`server/core/limits.ts` `withPeopleLimit`: in Personal the meta store refuses a second person (`403 limit_reached`); service accounts of flows do not count. `services.ts` creates the environment manager with a maximum of 1 in Personal.

### The database: `desktop/postgres.mjs`, `desktop/pg-supervisor.mjs`

- Programs: `desktop/vendor/pgsql/bin` in a packaged copy (`scripts/personal/package.mjs` copies bin, lib and share of a PostgreSQL 16 folder, without pgAdmin, StackBuilder, documentation, headers and message catalogues: about 80 MB); `APPBUILDER_PG_BIN` in development. Neither is in the repository.
- Cluster: `<user data>/pgdata`, created at first run by `initdb` (UTF-8, `--locale=C`, ICU `und` so upper and lower work for every script, `scram-sha-256`). User and database are both `appbuilder`.
- Password: generated on the device, written to `<user data>/database.json` sealed with Electron `safeStorage` (Windows DPAPI: readable only by the same Windows user) **before** the cluster is created.
- Every start gives the settings that matter on the command line (`serverArgs`): the port, `listen_addresses=127.0.0.1`, `fsync=on`, `full_page_writes=on`, `synchronous_commit=on`, password authentication. An edited `postgresql.conf` cannot open it to the network.
- The port is kept from the last start when it is still free; otherwise another free one is taken and stored.
- **Lifetime.** The shell forks the supervisor (IPC). The supervisor starts `postgres` as its own child. Found by test: when the shell is killed, Windows ends its whole process tree at once, so the supervisor never gets to stop anything; a PostgreSQL started through `pg_ctl` is detached and stayed behind. As a child it ends with the tree, and the next start recovers as after a power cut. On a normal quit the shell stops the server, then tells the supervisor, which runs `pg_ctl stop -m fast`. `pg_ctl start` remains the fallback where `postgres` refuses to run (a process with administrator rights); then a killed shell can leave it running, and the next start stops it first.
- Readiness is `pg_isready`, not an open port (a server that is recovering listens but refuses).
- The server's backups use the bundled `pg_dump` and `pg_restore` (`APPBUILDER_PG_BIN`).
- Development with an existing PostgreSQL still works: `APPBUILDER_DB_HOST` set and not packaged.

### First run

The shell gives the server a setup-code file in the user-data folder and, when the server says it needs its first sign-in, opens `/?setup=<code>`. The setup screen takes the code from the address, removes it from the address, and in Personal asks for a name, an email address and a password only ("Create your sign-in"). The setup routes stay loopback-only and the server checks the code as before.

### A packaged copy: `scripts/personal/package.mjs`

`node scripts/personal/package.mjs --pg <PostgreSQL 16 folder> [--stamp <file>] [--licence-url https://...]` makes `release-personal/Appbuilder Personal/Appbuilder Personal.exe` (about 605 MB unpacked: Electron 357, dependencies 150, PostgreSQL 80). The app is plain files under `resources/app` (the server runs as TypeScript by Electron's Node, so nothing is packed into an archive). Not an installer; not signed; Electron's icon and version details.

### Tests and checks (P2)

| What | Where | How |
|---|---|---|
| The stamp (sign, verify, every way it can be wrong), one person | `server/core/personal/personal.test.ts` | `npx vitest run server/core/personal` |
| A stamped copy in a real install: self-activation, no other licence, never above the stamp or the licence, tampering, a second person and environment refused; `key stamp` | `server/core/personal/personal.integration.test.ts` | the same, with `APPBUILDER_TEST_DB` |
| The database code with real PostgreSQL programs: first run, restart, stale server, 5 kills while writing, pg_ctl fallback, wrong password, foreign folder, the supervisor (shutdown, disconnect, broken pipes) | `desktop/postgres.test.ts` | `APPBUILDER_PG_BIN=<bin> npx vitest run desktop` (skipped without it) |
| Environment of the packaged copy's server, database settings, setup code | `desktop/lib.test.ts` | `npx vitest run desktop` |
| The product in a real Electron with the bundled database | `scripts/exit-check/personal-p2.mjs` | header of the script; `APP_EXE=<packaged exe>` runs it against a packaged copy |

### Package P2 exit checks: results (21 Nov 2026, Windows 11, Electron 45.4.1, PostgreSQL 16.11)

Each ran twice: a development run and against the packaged copy. All passed in both.

| # | Check | Result |
|---|---|---|
| 1 | First run, no console, no internet: database created by the shell; only name, email and password asked; then waiting for the licence check | pass |
| 2 | Licence service reachable: "Check again" opens the product in the stamp's edition, nothing typed | pass |
| 3 | A second sign-in, a second environment and another licence refused by the server | pass |
| 4 | Database on loopback only (the LAN address does not answer); password stored sealed | pass |
| 5 | Quit: nothing left running; next start signed in, activated, data there | pass |
| 6 | Shell killed: nothing left after 10 seconds (measured: about 25 ms); next start works | pass |
| 7 | PostgreSQL killed while writing, 3 times in the product and 20 times on its own cluster: no confirmed row lost | pass |
| 8 | Stamp edited: locked with the reason; the original opens it again | pass |
| 9 | The same against a packaged copy | pass |

Also run: the whole vitest suite against a cluster created with the shell's `initdb` settings (ICU). One existing identity test failed once in that run and passed twice when repeated on both clusters; it is not related to the database settings as far as could be seen.

Not verified, or not built:
- **No installer.** Nothing was installed on a clean Windows profile; the packaged folder ran from the worktree. A second Windows user on the same PC was not tried (the design gives each user their own folder and sealed password).
- **Not signed.** No icon or version details of our own. Windows will warn.
- **No updater**, so the update entitlement (Hero 2 years, Super Hero for life) is carried by the licence but checked nowhere.
- A real power cut was not tried; killing the PostgreSQL process is the nearest thing a script can do. Sleep and resume, a full disk and anti-virus locks were not tried.
- PostgreSQL with administrator rights (the `pg_ctl` fallback) was tested by forcing the fallback, not by running the product elevated.
- The web site side does not exist: sign-up, purchase, the email, and the step that puts a stamp into each download.
- macOS and Linux: not run. The packaging script is Windows only.
- The licence key list of the build is empty in the repository; the packaged-copy check writes the test key into the copy it tests.

## Installing and updating on Windows (decision D91)

Built on 22 Nov 2026. For the people who use it: `docs/install/windows.md` (also what Windows SmartScreen shows, since the program is not code-signed).

**Making a release (the owner):**

1. Once: `npm run release:keygen -- --out <folder outside the project>`, put the printed entry into `scripts/release/release-keys.json`, commit it. Every copy built after that trusts this key for its updates.
2. `npm run build`, then `node scripts/personal/package.mjs --pg <PostgreSQL 16 folder> --licence-url https://<the host>`. The update address is `<licence url>/updates/personal` unless `--update-url` names another.
3. `node scripts/personal/release.mjs --version 1.1.0 --key <release key> --notes release-personal/notes-1.1.0.txt --publish`. If the upload breaks off, `--publish-only` (same arguments otherwise) uploads the release already made, without signing again or the passphrase. This writes `release.json`, the keys, `SHA256SUMS` and its signature into the program folder, makes the ZIP and the signed `latest.json`, and uploads both by FTP to `<remoteDir>/updates/personal/` (the ZIP first). The ZIP is also the download for new people. `--security` marks a security fix (everybody at once); `--free-after-days` sets when Free gets it (default 7).

**In the program:**

- `desktop/install.mjs`: install for one Windows user (`%LOCALAPPDATA%\Programs\Appbuilder Personal\app`, shortcuts, the entry in Windows' list of installed programs), the folder swap, uninstall.
- `server/core/personal/updates.ts`: the check (3 minutes after start, then every 12 hours, or "Check now"), who gets what, the download with its checks. `server/core/personal/release-build.ts` is the release code the script and the tests share.
- `src/portal/personal/updates.tsx`: the strip under the top bar and Settings > Updates (notes, download, "Restart and update").
- The swap script runs hidden, started through `cmd /c start` from the temp folder. It waits for the program and every process started from its folder (server, PostgreSQL). Two things seen while building it: PowerShell started directly without a console ends without running the script; and a process whose working folder is inside the program folder keeps that folder from being moved.

**Checked:**

| What | Where | Result |
|---|---|---|
| Signed manifest (owner's key only, a changed manifest refused); who gets a version; found, downloaded, checked and unpacked; refused: another key's manifest, a ZIP that is not the published one, a release inside signed by another key; a copy that is not installed says why | `server/core/personal/updates.test.ts` | 6 of 6 |
| Install folder, copy into place, the real PowerShell swap (waits, swaps, keeps the version before), a failed swap puts the old version back, uninstall | `desktop/install.test.ts` | 5 of 5 |
| The real packaged program (280 MB ZIP, 28,347 files) and the PHP licence service: the ZIP is whole and signed; first start installs it and the installed copy starts; the licence file is chosen in the real file chooser and activates; the update is found with notes, Free is told its date, after an upgrade file it is downloaded and checked; "Restart and update" swaps and starts 9.9.1 with data, licence and sign-in kept and 9.9.0 kept; another key's update refused; uninstall keeps the data | `scripts/exit-check/personal-u1.mjs` | 7 of 7 (22 Nov 2026) |

Not verified: Windows 10; a user profile on another drive or roaming; a computer behind a proxy; an antivirus program holding the files during the swap (the script retries for 10 seconds, then puts the old version back); SmartScreen on a downloaded file (the check starts the unpacked folder directly).

**Releases made** (the owner ran the commands with his keys): 1.0.0 and 1.1.0 on 22 Nov 2026, on `https://cloud.pothipath.com/updates/personal/`. 1.0.0 was downloaded, checked and test-installed against the live licence service (test licence deleted afterwards). 1.1.0 is the rename to PA Studio (D92): the ZIP and `latest.json` were checked on the host (full size, signature of this release); an installed 1.0.0 updating to it on a real computer was not watched, only the same path in `personal-u1.mjs`. The download link of the sign-up (`download_url` in the host's `config.php`) names the current ZIP and must be changed with each release (`gateway/config.local.php`, then `node scripts/gateway/deploy.mjs`).

### "Restart and update" from 1.0.0 does nothing (found 23 Nov 2026)

1.0.0 accepts a staged update only when it holds `Appbuilder Personal.exe` (its own name), and its swap script starts that name afterwards. 1.1.0 is `PA Studio.exe`, so 1.0.0 answers "No checked update is ready" and the button does nothing. 1.1.0 and later accept either name (`EXE_NAMES`), so this is a one-time break for copies of 1.0.0: they install 1.1.x by hand (download, close the program, start `PA Studio.exe` from the download, choose Install). Since 1.1.1 the installed program also replaces "Appbuilder Personal" shortcuts with "PA Studio" ones at its start (`repairShortcuts` in `desktop/main.mjs`), because an update does not touch shortcuts. **Never rename the program file again without a release that still carries the old name.**

## Selling through Razorpay (27 Nov 2026)

Kelviq's review took long, so the owner opened a Razorpay account (KYC done) to sell with for the time being. Razorpay is a payment gateway, not a merchant of record: Pothipath Studio is the seller (tax and invoices are the owner's).

- `gateway/site/app/razorpay.php`, Razorpay Standard Checkout: `GET /buy?edition=hero|superhero` (name, address, agreement), `POST /buy` makes the order (`POST /v1/orders`, Basic auth, no SDK) and shows the page that opens Razorpay's window (`checkout.js`, allowed by that page's own CSP with a nonce; the key id is in the page, the secret never), `POST /buy/verify` checks `HMAC-SHA256(order_id|payment_id, key secret)`, asks Razorpay for the payment (captures one that is only authorized; amount and currency must be the order's) and then issues through `gk_order` (licence or upgrade, founding place, the mailed one-time link, the owner told).
- `POST /v1/razorpay/webhook` (optional, `razorpay_webhook_secret`): `order.paid` for a buyer who never came back, `refund.processed` (in full: back to Free, the place released); each event once.
- **Test keys sell only to `razorpay_test_allow`**: a test payment costs nothing and gives a real licence.
- Settings in `gateway/config.local.php`: `razorpay_key_id`, `razorpay_key_secret`, `razorpay_webhook_secret`, `razorpay_test_allow`, `razorpay_prices` (default USD 29.99 and 69.99).
- Tested: `server/core/cloud/razorpay.php.test.ts` (7, Razorpay's API played by the test); the owner's test keys made real test orders in USD and INR at Razorpay. Not tested: a payment in Razorpay's window, the webhook from Razorpay itself.
- The host's FTP login answers 530 at times (the host locks FTP; the owner unlocks it in the hosting panel).

## Selling through Kelviq (24 Nov 2026)

Kelviq is the merchant of record (it sells, charges, collects tax and refunds). In the owner's Kelviq account (Live): product "PA Studio" with the plans `hero` ($29.99 once) and `super-hero` ($69.99 once); the checkout carries the PA Studio name, logo and violet. The plans stay drafts until the owner publishes them.

- **The webhook** (`gateway/site/app/kelviq.php`, `POST /v1/kelviq/webhook`): Kelviq's signature checked (HMAC-SHA256 over `id.timestamp.body`, hex, `v1,`; 5 minutes), each event once (`lic_kelviq_events`).
  - `order.created` (paid): the buyer's address gets the plan; an address with a licence (a Free sign-up, an earlier purchase) is upgraded on the same licence, never downgraded; otherwise a new licence. The founding place is the buyer's confirmed reservation, or one made for the order. The buyer is mailed the sign-up's own one-time link to the file and the download; the owner is told. Unknown plan or no address: the owner is told, nothing is issued.
  - `order.refunded` in full: the licence goes back to the best plan still paid for (Free if none), the place the purchase used is released. Partial: the owner is told.
  - Test events from Kelviq answer `test` and change nothing. Orders are kept in `lic_orders`; `node scripts/licence/admin.mjs orders` lists them.
- **Free places** now count sign-up addresses whose licence is Free (a buyer holds no Free place; a Free user who buys gives the Free place back).
- **Settings**: `kelviq_webhook_secret` (the endpoint's signing secret, pasted by the owner into `gateway/config.local.php`), `kelviq_plans` (optional map of plan identifiers). Without the secret the endpoint answers 503.
- **After paying** Kelviq can send the buyer to `https://pastudio.pothipath.com/thanks/` (`success_url`).
- Tested: `server/core/cloud/kelviq.php.test.ts` (6: signature, a new Hero licence with its place and link, once only, a Free user upgraded on the same licence with the reserved place, never down, full and partial refund, unknown plan and test events). Not tested: a real Kelviq delivery (the signature scheme is from Kelviq's docs; check it with "Send test event").

## Help and feedback (23 Nov 2026)

- **On the licence server** (`gateway/site/app/contact.php`): `POST /contact` with `kind` support or feedback. Kept in `lic_messages`, mailed to `support_email` (else `sales_email`) with Reply-To the person; a support request gets a receipt with its reference (`msg_...`). Feedback may come without an address and with a rating of 1 to 5. Robots: the hidden field; at most `contact_rate_address` (10) an hour from one network address. The owner lists them: `node scripts/licence/admin.mjs messages`.
- **In the program**: Help & feedback in the menu (`src/portal/personal/HelpPage.tsx`), sent through `POST /personal/contact` (`server/core/personal/contact.ts`) to `<licence service origin>/contact`. Only what the person types, the address, the version and the edition go.
- **On the site**: `support/` with the same two forms, sent in the background (`via=site`), the licence server's own page without the script.
- Checked: `contact.php.test.ts` (6), `contact.test.ts` (4), `scripts/exit-check/personal-help.mjs` in the real Electron shell (3 of 3: the page, a support request with receipt, feedback with five stars), and the site's forms against a local licence server. Not checked: delivery through the host's real mail server.

## Updating the phone app (decision D91)

Built on 22 Nov 2026. For the people who use it: `docs/install/android.md`.

- `Updates.java` (the rules, no Android) and `Ed25519.verify` (new): `android/latest.json` counts only when it is signed by a release key built into the app (`BuildConfig.RELEASE_KEYS`, from `scripts/release/release-keys.json` at build time), is for this app and has a higher version code; a download counts only with its announced size and SHA-256.
- `AppUpdate.java`: checks at most every 12 hours when the build names an update address (`-PabUpdateUrl`, https; a debug build also takes `http://127.0.0.1` for the emulator check). It shows the notes with Update and Later, asks for Android's "install unknown apps" permission when it is missing, downloads into the app's cache, and hands the APK to Android's installer (`PackageInstaller`). Android installs it only when it is signed with the same app signing key. Events go to the log, tag `AppbuilderUpdate`.
- New permission: `REQUEST_INSTALL_PACKAGES`. A network configuration allows plain http to 127.0.0.1 in debug builds only.
- The release (the owner): `phone/android/keystore.properties` (not committed) names his app signing key. Then `node scripts/personal/release-android.mjs --version 1.0.0 --version-code 2 --key <release key> --notes notes.txt --publish` builds the signed APK, checks it with `apksigner`, signs `latest.json` and uploads both to `<remoteDir>/updates/personal/android/`. The version code must go up with every release.

**Google Play Protect** (found in the emulator check): an APK from outside the store gets "App scan recommended. Play Protect hasn't seen this app before", with "Scan app" or "Don't install app". Without a scan, Play Protect refused the update (`INSTALL_FAILED_VERIFICATION_FAILURE`). People will choose "Scan app", which sends the APK to Google. Registering as a developer in Google's Android Developer Console (the owner's step; required for apps outside the store from 2026 in some countries and everywhere in 2027) is what makes the app known to Play Protect.

Checked:

| What | Where | Result |
|---|---|---|
| Ed25519 verify against RFC 8032 vectors, changed messages and keys; a manifest signed by the computer's code accepted with its key only; a changed manifest refused; a download only with the announced size and checksum | `phone/android/.../UpdatesTest.java` | 4 of 4 (app unit tests 23 of 23) |
| On the emulator (Android 15): version 1 shows the notice for version 2 with the notes; without the permission it explains it first; with it the APK is downloaded, checked and handed to Android's installer, which asks, and version 2 is installed; a manifest signed by another key gives no notice; the owner's manifest with another APK is refused | `scripts/exit-check/personal-u2-android.mjs` (the Play Store app, which runs Play Protect, is switched off on the emulator for the run) | 5 of 5 |

Not verified: a real phone updating itself, Play Protect's "Scan app" path. The owner's release build exists: 1.1.0 (version code 2, `pa-studio-1.1.0.apk`, 2.1 MB) was built with his app signing key, accepted by `apksigner` and published on 22 Nov 2026 to `<remoteDir>/updates/personal/android/`; the sign-up page shows its address (`android_download_url`).

## The PA Studio site (`pastudio-site/`)

Live at https://pastudio.pothipath.com (the subdomain's folder `public_html/pastudio`, named `pastudioDir` in `gateway/deploy.local.json`). Built 22 Nov 2026.

- `node pastudio-site/build.mjs` renders `index`, `docs/` and `security/` from the templates with `site.config.json` (name, prices, sign-up and sales addresses, version) into `pastudio-site/dist`; `node pastudio-site/deploy.mjs` uploads it by FTP and checks the page answers. The stylesheet and the script carry a hash of their contents in their names, because the host caches files for a day and once served an old stylesheet with a new page. The host's PageSpeed rewrites some files; the live page was checked after each deploy.
- Content Security Policy: no outside sources at all; `script-src 'self'` for the one script `assets/site.js` (blocks rise into view, the app tabs move on by themselves). Without it, or with reduced motion, everything is shown at once. Images only from the site itself (a `data:` image is refused, which is why the cursor picture was a file).
- Pictures are real screens: `scripts/personal/gallery-shots.mjs` starts the real program against the sandbox database and a licence service of its own, makes four apps from CSV files through the real Home > Start with data, and photographs screens at double density, desktop (1440x900, the apps at 1000x640) and phone (390x844), into `.sandbox/gallery/site`. `scripts/personal/site-crops.ps1` crops and scales the chosen ones into `assets/shot-*.jpg` (Windows' own imaging). The names and numbers are made up.
- Still to do by the owner: the privacy notice and the terms (a lawyer), a checkout instead of buying by e-mail, Life OS's own address for the "Is it for me?" answer. The Docs page covers every part; restoring a backup and moving to a new computer say "write to us", because restore was never run in the Personal edition.

## Mail: one inbox for many mailboxes (decision D93)

Built on 6 Dec 2026. Spec and provider research: `docs/plan/personal-mail-spec.md`.

- Server `server/core/mail/`: own IMAP client (`imap.ts`, no dependency: imapflow/mailparser pull in nodemailer, MIT-0, not on the licence list), MIME reader (`mime.ts`), allow-list HTML cleaner (`sanitize.ts`), presets (`presets.ts`), tables (`ddl.ts`, environment schema), sync/send/IDLE (`service.ts`), routes (`index.ts`, Personal only, 404 otherwise). SMTP reuses `server/core/identity/smtp.ts` (now with `verifySmtp`, In-Reply-To/References). `imap.ts` is in KNOWN of `hosting.test.ts`.
- Page `src/portal/personal/MailPage.tsx` (module key `mailboxes`, route `#u-mail`): Inbox / Sent / Both, mailbox filter, unread only, search; reader with the cleaned HTML in `<iframe sandbox>` served with a `sandbox` CSP; attachments; reply, reply all, forward; Write with a From choice; Accounts dialog with presets and Check.
- Tests: `server/core/mail/mail.test.ts` (20) and `mail.integration.test.ts` (17) against a local fake IMAP (`fake-imap.ts`) and the fake SMTP; no real account.
- Checked in the browser on 6 Dec 2026 (fake servers, sandbox DB on 5437): two mailboxes in one list, mail sent "from the phone" shown under Sent, the HTML mail cleaned (script and tracking image gone, link opens outside), reply sent through the right mailbox and filed in Sent. The Claude browser pane blocks same-origin sub-frames (`ERR_BLOCKED_BY_CLIENT`), so the body was checked by opening its URL; the desktop shell allows them (`desktop/main.mjs` guard).
- AI drafts (same day, owner's request): `server/core/mail/ai.ts` (prompt and answer), route `POST /mail/ai`, model through `server/core/assistant/access.ts` (the assistant's settings, limits and audit). Reply with an AI draft (sparkle button), Draft with AI for a new mail, Shorter / More formal / Fix grammar, Undo. Tests: 3 unit tests in `mail.test.ts`, one integration test against a scripted model server (what the model is given, nothing from another mailbox, nothing sent, the audit). Checked in the browser against a fake model: the "not set up" note, a reply draft above the quote, a rewrite that left the quote alone, a new mail with a subject; nothing reached the SMTP server.
- Colours, actions, categories (same day, owner's request; spec "Colours, actions, categories"): a colour per mailbox (Accounts), Archive / Delete / Spam / Not spam / Star / read on the server for one message or the ticked ones, Undo; categories (Lead and Partnership to start, own ones under Categories) and a note per conversation, kept in PA Studio; views Important, Starred, Spam and a category filter. Tests: `mail.integration.test.ts` (colours; Trash and Undo, Spam and Not spam, Archive, star and read, delete for good; a server without Trash, MOVE and UIDPLUS; categories across mailboxes and Sent, the Important view, the note, a category kept through a move and Undo) and unit tests for the folder finder, COPYUID and the conversation key. Checked in the browser (fake servers): colour bars, Lead chip and note, Important view across both mailboxes, Not spam, two mails to Trash and Undo, a mailbox's colour changed in Accounts.
- Every kind of mailbox (18 Dec 2026): Sign in with Microsoft for Outlook.com / Hotmail / Microsoft 365 (device code, `server/core/mail/oauth.ts`, tokens sealed, renewed before expiry and on refusal; the app's client id from `APPBUILDER_MS_MAIL_CLIENT_ID` or pasted in Mail, never in the code); provider picked from the address with steps and links for Gmail, Yahoo, Zoho, iCloud; folders per mailbox (`GET /mail/folders`, `POST /mail/folders/sync`, `classifyFolders` in `imap.ts`). Page: three panes (folders | list | reader) from 1280 px, two below, one at a time on a phone; split into `src/portal/personal/mail/` (`api.ts`, `detect.ts`, `look.tsx`, `Accounts.tsx`, `FolderPane.tsx`). Mail is back in the desktop menu (`inLauncher('mailboxes')` is false). Tests: fake Microsoft token server (`fake-ms-token.ts`), unit and PostgreSQL tests for the flow, renewal, withdrawn sign-in, folders and folder sync. Checked in the browser (fake servers): detection, three panes, a nested folder read on open, the phone flow and its short bar.
- Not tried against a real provider. Sign in with Microsoft waits for the owner's Entra app registration (spec, "Sign in with Microsoft").

## The licence service on the host (decision D90)

Built on 22 Nov 2026. `gateway/site/app/licensing.php`, on the same host and database as the gateway.

- `POST /v1/licence/check`: the same request and the same signed answer as the Node service (`server/licence-service/service.ts`), so the product needs no change. Unknown, revoked and other licences' keys get the same signed refusal. Two installs alternating for 7 days: the older one is answered `duplicate`. 30 checks a minute per address, 10 per install key. Install keys are stored only as SHA-256.
- `POST /v1/admin`: the owner's commands, signed with his admin key (the same signature as a device's request). `node scripts/licence/admin.mjs create --plan personal-free --out licence.json` makes a licence and its licence file (`server/core/personal/stamp.ts`). Also: `stamp`, `plan` (upgrade), `updates`, `suspend`, `cancel`, `resume`, `revoke`, `release`, `delete`, `show`, `list`.
- The keys: `node scripts/licence/keygen.mjs`, run by the owner. It writes the signing key into `gateway/config.local.php` (git-ignored), its public half into `server/core/licence/licence-keys.json` (built into every copy), and the admin key to `<home>/.appbuilder/licence-admin-key.json`. It refuses to replace a signing key that is already set. Then `node scripts/gateway/deploy.mjs`.
- `GET /v1/health` says whether the host answers licence checks (`licences`), and whether an `Authorization` header reaches PHP; `.htaccess` passes it on for hosts that drop it.

Checked:

| What | Where | Result |
|---|---|---|
| Licence file accepted by the product's own check; answers accepted by the product's transport and acceptance; refusals the same for every wrong key; replayed answer refused; suspend, resume, upgrade, updates for life; duplicates after 7 days and release; delete; the gateway takes its own service's answer; admin key, signature and nonce; malformed and oversized requests | `server/core/cloud/licensing.php.test.ts` (9 tests, SQLite) | 9 of 9 |
| `keygen.mjs` and `admin.mjs` on a throw-away settings file and PHP's own server: keys written, a second run refused, a licence made, its file accepted against the written public key | run by hand, 22 Nov 2026 | as described |
| On the host (MariaDB): a licence made by an admin command with a throw-away key, checked active, a wrong key refused, then deleted; the header passes; the throw-away key is gone afterwards | `node scripts/gateway/host-check.mjs` (only while the host has no signing key of its own) | 11 of 11 |

### Sign-up for the Free edition

`gateway/site/app/signup.php`: `/signup` asks for an e-mail address and agreement, mails a link (once, 24 hours), and the link's page gives the licence file (`personal-licence.json`, Free) and the program's download link (`download_url`). One licence per address: signing up again gives a new file for the same licence and the earlier file stops working. Limits: 5 sign-ups an hour per network address, 3 links a day per e-mail address, 500 a day in all. A hidden field catches simple robots; there is no CAPTCHA. Off until the owner sets `'signup' => true` with `'mail_from'` (an address of his domain, so that mail is not marked as spam) in `gateway/config.local.php`. Deleting a licence (`admin.mjs delete`) also deletes its address.

Checked: `server/core/cloud/signup.php.test.ts` (7 tests; mail written to files): the form and its content policy, closed sign-up, link to licence file to an active check, a used or old link refused, the same address again, robots and wrong input, the limits, deletion. Deployed: `/signup` answers 404 on the host (closed). **Not checked: a real e-mail from the host** (the owner's first sign-up is that check), the texts of the terms and privacy notice (placeholders until a lawyer writes them: `privacy_url`, `terms_url`).

### The app takes the licence file (one download for everybody)

The download is the same for everybody (D90). At first start the activation screen asks for the licence file ("Choose your licence file"); the licence id and install key can still be typed instead. The server checks the file's signature, asks the licence service, and keeps the file only when the answer is a valid Personal licence (`POST /personal/licence-file`). The shell keeps it in `<user data>/licence/personal-licence.json`, so an update keeps it; a copy made for one person (the file inside the program folder) hands it over there once. An upgrade is a new licence file: Settings > Edition > "New licence file". A missing file is "no licence yet", not a damaged one.

Checked: `server/core/personal/personal.integration.test.ts` (no file yet, wrong and edited files refused with the reason and nothing written, the right file activates and survives a restart, an upgrade file replaces the old one, a file the licence service refuses changes nothing); P1 exit check in Electron 9 of 9 with the licence typed by hand. **Not yet driven in a real window: the file chooser itself** (the install and update check does that).

Not done: the owner's own keys (his step), payments.

## Cloud sync in the phone app (plan part G3)

Built on 21 Nov 2026. With this an entry made away from home reaches the computer, and the computer's answer reaches the phone, through the gateway.

### What is built

- **The app holds the keys, the pages hold none.** `phone/android`: `Cloud.java` (the rules), `CloudCrypto.java` (signing text, ids, sealing: byte for byte what `gateway-sign.ts` and `mail-seal.ts` do), `Ed25519.java` (signatures, written here because Android has Ed25519 only from version 13 and the app has no library), `GatewayHttp.java` (ordinary HTTPS to the gateway, checked like any web site). The app's key for the gateway and the sync key are kept encrypted with the keystore key, like the device token.
- **Set up at home.** When the app opens its session with the computer and is not set up yet, it makes a key, asks the computer (`POST /personal/cloud/sync/phone`, over the pinned connection) and keeps the answer. The computer answers only in Hero and Super Hero with consent for cloud sync; otherwise nothing happens. The app accepts the answer only when the computer registered the key the app just made, and the gateway address is a plain `https://` address.
- **The channel between page and app.** A page can only say "I have something" (`AppbuilderPhone.cloud()`, no arguments, no answer). The app then asks the MAIN page for its requests and gives the answers to the main page (`evaluateJavascript`, which runs in the main page only). Nothing a frame inside a page can call carries an entry or an answer. No library was added (the plan's default O-H6 named one; it was not needed). `src/phone/cloud-bridge.ts`.
- **One piece in flight.** The app numbers an entry, seals it and writes it down before sending, and gives no other entry a number until the gateway has that one. A lost answer sends the same bytes again. The gateway now says whether "already here" is the same piece; if it is another one (the phone lost its count), the phone takes the next free number instead of believing its entry had arrived.
- **The outbox.** When the computer cannot be reached and the app can use the cloud, an item is handed over with the exactly-once key it would carry at home, marked "In the cloud, waiting for your computer", and the next items follow in order. Every 30 seconds the page asks for answers; an answer settles the item exactly like an answer at home (done, conflict with the computer's row, refused with the reason). Back at home the item is simply sent again with the same key. Files wait for home.
- **Confirming.** The page confirms answers to the gateway only after the outbox has dealt with them; answers for entries nobody waits for any more count as dealt with.
- When the gateway does not know the phone any more (removed, or cloud sync switched off), the app forgets its cloud keys and is set up again at its next start at home.

### Tests

| What | Where |
|---|---|
| Ed25519 against the standard's test vectors, against signatures made by the computer's code, and 40 random keys and messages accepted by Java's own Ed25519; ids, signing text and a piece sealed by the computer's code open on the phone side; enrolment only with an answer for this phone's key; sending in order, a lost answer, no network, a lost count; what is not an entry; collecting and confirming; a phone the gateway no longer knows | `phone/android/.../CloudTest.java` (9 tests; every request of the played gateway is checked for a valid signature) |
| The channel (not there in a browser; requests wait in the main page; reasons; no answer in time), answers given once and confirmed only when dealt with; the outbox with parked items | `src/phone/cloud-bridge.test.ts` (5 tests) |
| C1 in the Android app, against the gateway on the host: Hero and consent, the phone is set up at home, the computer goes away, a row entered in the app goes to the gateway, the computer collects and applies it once, the phone's item settles while the computer is still out of reach, collecting again applies nothing, at home again still one row, consent withdrawn empties the computer's cloud file | `scripts/exit-check/personal-p7-android.mjs` with `CLOUD=1` (uses `scripts/gateway/host-key.mjs`: the host trusts the run's licence key for the time of the run) |

### Results (21 Nov 2026)

C1 passes on the emulator (Android 15) against `https://cloud.pothipath.com`, in two runs; the second run passed all 13 checks of the Android check. App unit tests 19 of 19, page tests 119 of 119.

Check N6 (another certificate at the computer's address) now accepts two outcomes: the "cannot be reached" message, or the app's own copy of the pages started without the computer (D88). In the first run with C1, N6 failed because the message did not appear within the time; why was not found out (in the second run the message appeared and N6 passed). In that failed run no session was opened on the computer with the other certificate and the phone kept its pin.

Not verified, or not built:
- Run on the owner's phone too (Samsung SM-G781B, Android 13, over the home Wi-Fi, 21 Nov 2026): 13 of 13 on the second run. The first run failed only because the check waited 30 seconds for the row to show as kept on the phone and it took 31 (see the next point); sending, applying once and the answer back worked in both runs. Not run with the computer really switched off or the phone on mobile data (the phone used the home Wi-Fi for the internet).
- **The first save after the computer has gone takes about 30 seconds** on a real network before the row is kept on the phone: the computer does not refuse the connection, it does not answer, and the page waits for the attempt to give up. Measured: 31 seconds. This is the behaviour of offline entry since P7c, seen here with a number; it is not fixed. After that first failure the page knows the computer is away and keeps rows at once.
- **A conflict or a refusal coming back through the cloud** is covered by unit tests on both sides and by the computer-side test, not by the run in the app.
- **A start without the computer followed by entries through the cloud** (cold start, then the cloud) was not run as one sequence; each half was.
- The phone is set up for the cloud only when it opens its session at home. Consent given on the computer while the app is open takes effect at the app's next start at home. Nothing on the phone says whether it is set up.
- Rows from the computer to the phone (lists and lookups away from home; plan part G4), files and photos, deletes: not built.
- `Ed25519.java` is not constant-time (BigInteger). The key signs requests to the gateway and opens no data; a reviewer should still look at it.
- Answers arrive when the page asks (every 30 seconds while the app is open). Nothing wakes the phone.
- No build carries the cloud address, and the host holds no real licence key: this works in the check, not in a copy a person could install.

## Cloud sync on the computer (the product's side of the gateway)

Plan sections 4 and 5. Built on 21 Nov 2026. `server/core/cloud/index.ts`.

### What is built

- **The computer registers itself** the first time cloud sync is used: it makes a device key (the private half sealed in `<workspace>/cloud-sync.json`), asks the licence service for an answer whose nonce names that key (`LicenceClient.answerFor`), and hands both to the gateway. When the gateway wants a newer answer, the computer gets one and tries once more.
- **A paired phone is enrolled at home**: `POST /personal/cloud/sync/phone` with the phone's own public key, only from a paired phone's session. The computer adds the phone at the gateway and answers with the gateway's address, both device ids and a **sync key made for that phone**. The key is kept sealed on the computer and never goes to the gateway. A phone that enrols again starts anew.
- **Collecting mail**: on a timer (every 20 seconds, started by `server/main.ts`) and on `POST /personal/cloud/sync/collect`. Without an enrolled phone the gateway is not asked at all.
- **Applying an entry**: an entry is `{ key, op: create | update, table, rowId, environmentId, body }`; nothing else in it is used (no path, no method). The computer applies it **through its own API with a session that is that phone's** (a 5-minute session opened for the run and closed after it; `devices/index.ts` treats it as the phone): the same routes, limits, exactly-once key and conflict rules as when the phone is at home.
- **The outcome goes back as mail**: the route's status and answer (the row; or the error with the row as it is now for a conflict). An entry that cannot be read gets an outcome too.
- **Exactly once**: per phone the highest applied number and the outcomes not yet delivered are written to the file before anything is confirmed to the gateway. Applied twice (a stop in between, the phone sending again under a new number, or the phone sending the same entry at home) is harmless: the data routes answer a known key with their first answer.
- **Removal and withdrawal**: removing a phone on the computer removes it at the gateway (remembered and repeated if the gateway cannot be reached). Withdrawing consent for cloud sync deletes the account at the gateway and what the computer kept for it.
- `GET /personal/cloud/sync`: registered or not, the enrolled phones, the last collection and its error.
- Everything is behind the cloud gate (edition, consent, an https address); the address is still read only by `cloudEndpoint()`.

### Tests

`server/core/cloud/cloud-sync.integration.test.ts` (9 tests): a real Personal install (PostgreSQL, the real licence service) against the real PHP gateway (SQLite), the phone played by the test with the client and sealing a phone app will use. Before consent nothing reaches the gateway; enrolment (only a paired phone, only with a key; no key readable in the computer's file or at the gateway); an entry arrives exactly once also when sent again under a new number and when sent at home as well; merge of other columns and a conflict that comes back with the row; unknown table, missing required value and an unreadable entry are answered and do not stop the rest; an outage loses nothing; a removed phone is out of the cloud and its mail is not applied; withdrawing consent empties the gateway and the computer's file; the session opened for the phone is closed.

### Results (21 Nov 2026)

9 of 9 on this PC.

Not verified, or not built:
- **No phone app can do this yet.** The phone in the test is the test. The Android app has no channel to hand entries to the cloud, no key for the gateway and no "to the cloud" in its outbox (plan part G3). Until then nothing of this is usable by a person.
- **Nothing on the page shows it**: no Cloud page, no consent text for cloud sync beyond the existing switch, no "collect now" button.
- **The build has no cloud address**: `APPBUILDER_CLOUD_URL` is not set in any packaged build, so in a real install the gate answers "the cloud endpoint is not set up". Not run against `https://cloud.pothipath.com` from a real install (the host's settings also hold no real licence key yet).
- Updates from the computer to the phone (rows the phone keeps; plan part G4), photos and files, deletes: not built.
- The case "the gateway wants a newer licence answer" (after 7 days) is written but was not exercised by a test.
- A stop of the computer between applying an entry and writing its file was reasoned about, not tested by killing the process.
- The timer was not exercised by a test (tests ask for a collection directly); two collections at once are serialised in code, not tested.
- A conflict that comes back to the phone needs the phone's outbox to understand an outcome from the cloud: that is G3.

## Cloud gateway, part G2: the mailbox (PHP) and the computer's client

Plan section 5. Built on 21 Nov 2026.

### What is built

- **The mailbox in the gateway** (`gateway/site/app/mail.php`): store and forward between the computer and its phones. `POST /v1/mail/{to}` puts one sealed piece down, `GET /v1/mail` hands out what waits for the caller, `POST /v1/mail/ack` confirms up to a number, `GET /v1/mail/status` tells a sender how far each receiver has got.
- **Order and once**: the sender numbers its mail to one receiver 1, 2, 3. The gateway takes a number only right after the one before; a number it already has is answered "already here" (a sender that lost the answer sends again, nothing doubles); a number ahead is refused with the expected one. Mail stays until the receiver confirms it, and is handed out again until then.
- **Limits**: one piece at most 400 000 characters of sealed text, 50 MB held per licence (settings), an answer of at most 50 pieces or about 600 KB with "there is more".
- **The keeping time**: mail not confirmed within 30 days is dropped by the clean-up; the receiver is told "from this sender, up to this number, dropped" and the sender sees it in its status, so nothing is lost silently.
- **Who may send to whom**: a computer and its own phones; not two phones, not another licence's devices (those are "no such device").
- **Removal**: removing a phone, another install taking over, deleting the account, or a licence ended for 30 days removes the mail with the device.
- **Sealing** (`server/core/cloud/mail-seal.ts`): AES-256-GCM with a 32-byte key per phone that the gateway never gets; the seal also covers sender, receiver and number, so a piece cannot be read, changed, handed to another device or moved in the order without the receiver noticing.
- **The client** (`server/core/cloud/gateway-client.ts`): all calls of G1 and G2 as a device makes them, signed. It takes the gateway's address as a parameter: the caller must get it from `cloudEndpoint()` (the gate for edition and consent).
- The gateway now makes the tables of a newer part by itself when it is updated on a host that already has the older ones.

### Tests (G2)

`server/core/cloud/gateway-mail.php.test.ts` (9 tests; the PHP gateway with SQLite, `gateway-testkit.ts`): sealing (opens only with the same key, sender, receiver and number; any changed byte is noticed); order, repeats and numbers ahead; unconfirmed mail comes again; the database file holds the sealed text and none of the content (searched for the customer name, the table name, a column name and the key); only computer and own phones; bad, too large, mailbox full and free again after collecting; an ended licence; a queue of 60 in parts; the keeping time with both sides told; removal of mail with the device, the install and the account.

`scripts/gateway/host-check.mjs` has a mailbox check on the host's MariaDB (order, repeat, number ahead, a 200 KB sealed piece back unchanged, confirming, both directions).

### Results (21 Nov 2026)

Local: 19 of 19 (G1 and G2). On the host (`https://cloud.pothipath.com`, PHP 8.3, MariaDB): 9 of 9, the tables of G2 made by the update itself.

Not verified, or not built:
- **Nothing in the product uses the mailbox yet.** Not built: the computer registering itself (the licence check that carries the device's nonce, the device key stored sealed), asking for its mail on a timer, applying a phone's entry through the route a direct phone uses, answering with the outcome, and publishing table updates; on the phone, the channel between page and app, sealing in the app, and "to the cloud" in the outbox (plan parts G3 and G4). So "a row entered away from home reaches the computer" does not exist yet.
- The keeping time was tested by running the clean-up with a keeping time of 1 ms, not by waiting 30 days. On the host the clean-up runs only now and then with a request: cron is not set up there.
- Two requests at the same instant for the same pair (the same phone sending twice at once) were not tested; MariaDB locks the pair's row, SQLite the file.
- Files in parts (`/v1/mail/parts`) are not built: a photo larger than one piece cannot travel yet.
- The gateway sees who sends to whom, how much and when. It does not see content. No security review has looked at the sealing or the mailbox.

## Cloud gateway, part G1: who is calling (PHP)

Plan: [docs/plan/personal-gateway-spec.md](../plan/personal-gateway-spec.md). Hosting (owner, 21 Nov 2026): his own shared PHP hosting, a subdomain, MariaDB, files put there by FTP (D89).

### What is built

- **`gateway/site`**: the gateway. Plain PHP (PDO and sodium, no framework, no dependency), three files in `app/`, one entry point `index.php`, `cron.php` for clean-up, `.htaccess` (everything goes to `index.php`; `app/`, `config.php` and `cron.php` are refused). Its tables are made on first use (a host reached only by FTP has no other moment). The same SQL runs on MariaDB, MySQL and SQLite.
- **Calls**: `GET /v1/health`, `POST /v1/register`, `POST /v1/licence`, `GET /v1/account`, `DELETE /v1/account`, `POST /v1/devices`, `DELETE /v1/devices/{id}`.
- **A device proves itself with its own key**: every request is signed (Ed25519) over the gateway's address, the method, the path, the time, a nonce and the hash of the body; accepted within 5 minutes and once. No password and no token travels. The product's side is `server/core/cloud/gateway-sign.ts`.
- **A licence is proved by the licence service's signed answer**, read in PHP exactly as the product reads it. An answer counts only when it is at most 15 minutes old and its nonce was made from the device key that hands it in (`bindingNonce`): an answer somebody else got hold of cannot register another device. This needed no change of the licence service.
- **What follows from the licence**: Free, an ended or a refused licence cannot register; a newer answer changes the plan (8 or 40 cloud flows); an answer that says cancelled ends the use for the computer and its phones; an answer past its time must be renewed by the computer before anything else works; one install per licence (a newer install takes over, the old one's devices go).
- **Phones** are devices the computer adds and removes; a phone cannot add devices, hand in answers or delete the account.
- **Deleting the account** removes the licence, its devices and its log lines.
- **Brakes and logs**: requests a minute per device and per address (for requests refused before a licence is known); the log holds time, licence, device, call, outcome and sizes, never bodies or keys, for 30 days.
- **`scripts/gateway/deploy.mjs`**: uploads `gateway/site` by FTP over TLS and then looks from outside: health answers, an unsigned call is refused, `config.php`, `cron.php` and `app/` are not readable. The FTP login and the host's settings are in two files only the owner fills in (`gateway/deploy.local.json`, `gateway/config.local.php`; both git-ignored); the password goes to curl through standard input.

### Tests (G1)

`server/core/cloud/gateway.php.test.ts` (10 tests): the PHP gateway under PHP's own web server with a throw-away SQLite file, driven by the product's signing code, with licence answers signed by the product's real signing code. Covers everything listed above, including: an altered answer, an answer signed by another key, for another device, too old; a replayed request, a wrong clock, another gateway's address, another path, another body; after deletion nothing of the licence is left in the database file. Skipped (with a warning) where `php` is not installed.

### Results (21 Nov 2026)

10 of 10, three runs in a row, PHP 8.4 on this PC. Found by the tests, fixed: after deleting an account the device ids were still in the rate table.

On the owner's host (21 Nov 2026, evening; `https://cloud.pothipath.com`, Apache, PHP 8.3, MariaDB on the hosting company's database server):

- `scripts/gateway/deploy.mjs` uploads by FTP over TLS (the FTP host name must be the hosting company's own, the one its certificate names) and its outside check passes: health answers, an unsigned call is refused, `config.php`, `cron.php`, `app/` and `.htaccess` are not readable.
- `scripts/gateway/host-check.mjs`: **8 of 8** with signed requests against the real PHP and MariaDB: register (Free refused), a name in other alphabets stored as sent, a request counts once, nonces that differ only in case are two nonces (MariaDB's binary collation works), wrong clock and wrong gateway refused, phones added and removed, the licence followed (40 flows, cancelled, active again), an older install does not take over, account deletion, and the check's own key refused again at once after it is taken out of the settings. The host's clock is 2 seconds from this computer's.

Found on the host, fixed:
- **The host's PHP kept an old copy of the settings for a while after an upload**: a licence key that had been taken out of `config.php` was still trusted. The gateway now reads its settings fresh on every request (`gw_config`); the host check proves it.
- **One upload left the host with missing and empty files while the script reported success** (the gateway was down for some minutes; nothing was readable that should not be: PHP files are run, not shown). The script had only seen the last file's result. It now stops at the first file that fails, retries, and uploads every file under a temporary name and renames it when complete. Why that one upload lost files is not known.
- The database is not on `localhost` on this hosting; the gateway now says "cannot reach its database" with the driver's number instead of a plain internal error.

Left on the host by a failed run of the check: one test licence row with one device (`lic_hostchecklate...`). Nobody holds its key; the clean-up deletes it 30 days after its answer ran out.

Not verified, or not built:
- **MariaDB** is verified only as far as the host check goes (above). The larger local test (10 tests) runs on SQLite; it was not run against MariaDB.
- **Cron** is not set up on the host (clean-up then runs now and then with a request). `.htaccess` protection was checked from outside only.
- **The product does not use the gateway yet**: nothing in the running product calls it (that is part G2, with the licence check that carries the device's nonce and the sealed storage of the device key).
- **The daily re-check of licences by the gateway itself** (plan, O-H3) is not built: a cancelled licence can use the gateway until its answer runs out (up to 7 days) unless the computer hands in the newer answer.
- "Deleted" means the rows are deleted. A database keeps deleted bytes on disk for a while; the gateway cannot scrub a shared host's disk or its backups.
- Shared hosting: the host's staff can read the database and `config.php`. In G1 that is licence ids, plans, device keys (public halves) and names of devices. No security review has looked at any of this.

## Package P7d: starting the phone app without the computer

### What it is

Until now the app showed the computer's pages, so it could not start when the computer was away. Now it can, for apps that work offline:

- **While connected, the app keeps two things** (`MainActivity`): a copy of the page (fetched over the pinned connection, 6 MB, in the app's private files) and the key of what the pages keep on the phone. The key is not handed around through anything a frame inside a page could call: the app asks the main page for it (`__appbuilderOfferKey`), checks it, and stores it encrypted with the keystore key (`Vault`).
- **The pages keep a start record** (`keepStart` in `src/platform/remote.ts`, sealed in the phone's offline store): the status and workspace answers, with apps and tables as they are now, renewed whenever an app that works offline is opened; and the definition of each such app.
- **Start without the computer**: when the app cannot reach the computer and reached it within the last 14 days, it shows its own copy of the page under the computer's address (so the page finds what it kept), with the key in front of it (`Door.pageWithKey`; main page only). The page opens the offline store with that key and starts from the start record (`platform.init` in `remote.ts`). Apps that work offline open, show their kept rows, and take entries into the outbox.
- **When the computer answers again**, the page asks the app to reconnect; the app opens the phone's session and loads the pages anew; the entries are sent, each once.
- **Never the demo mode**: inside the app the pages never fall back to the product's browser-only demo mode (which has building tools). Without a start record they say that there is no connection (`src/platform/index.ts`).
- A key that came from the app (not from the computer just now) never deletes anything: if it does not open the store, the store stays shut until the computer gives the key.
- When the pairing ends, the copy of the page and the key go with everything else.

### Tests and checks (P7d)

| What | Where |
|---|---|
| The 14-day rule (also a clock set back), the key record written anew from checked parts (nothing that could end a script survives), the page with its key, what counts as the product's page | `phone/android/.../DoorTest.java` (10 tests in all) |
| The pages' side: what a key record is, nothing of it in a plain browser, never the demo mode inside the app | `src/phone/app-bridge.test.ts` |
| S1 in the Android app: the app closed, the computer away, the app started: its own pages, the phone's menu, an offline app made after the page had loaded opens and takes a row; computer back: the row is there exactly once and the app is connected again | `scripts/exit-check/personal-p7-android.mjs` |

### Results (21 Nov 2026)

S1 passes on the emulator (Android 15, WebView 124): 12 of 12 checks of the Android check in that run. **On the real phone** (Samsung SM-G781B, Android 13, WebView 157, over the home network, with the owner's word): the first run failed at S1, the second, after the fix below, passed 12 of 12; the test app was removed from the phone afterwards.

Found on the real phone, fixed: started without the computer, an app that works offline did not open (a spinner for more than 90 seconds). A computer that is away does not refuse a request, it lets it hang (the emulator's tunnel refuses at once, so it did not show there), and the page waited for each request, three times. A page that started without the computer now gives a request 5 seconds, once (`AWAY_ANSWER_MS` in `src/platform/remote.ts`, test `src/platform/remote.away.test.ts`).

Found while testing, fixed: started without the computer, the page first came up in the browser-only demo mode with its building tools (now impossible inside the app, with a test); an app made on the computer after the phone's page had loaded was missing at a start without the computer (the start record now follows the workspace).

Not verified, or not built:
- With a phone that was restarted, or closed for days, between the two starts; with the computer really switched off (the check shuts the phone door instead).
- **After 14 days without the computer** the app refuses to start offline. The rule is tested as a rule; nobody waited 14 days and the phone's clock was not changed in the app.
- **A removed phone that never meets the computer again** can still be started offline for up to 14 days and shows what it kept: the phone holds the key. Removing it protects the computer and stops the phone at its next contact; it cannot reach into a phone that stays away. The 14 days are the limit of that. This is a weaker promise than "removing a device makes its data undecryptable" and replaces it for phones that start offline.
- Only apps with "Works offline (entry)" that were opened once while connected can be opened at a start without the computer. Tasks, notes, the clipboard and the assistant show nothing useful then (their pages ask the computer); the menu still lists them.
- The page shown at such a start is the copy from the last connected start. A product update on the computer reaches the phone at the next connected start.
- The page loaded from the phone's copy has no Content-Security-Policy header (the computer sends that header; a page loaded from the app's storage has none). The copy comes from the pinned connection and lives in the app's private storage.
- A photo or file entered at a start without the computer; a conflict found after such a start; several days of entries: not tried.
- The start record holds the workspace's lists (apps, tables, people's names and roles) sealed on the phone, in addition to what offline entry already kept there.

## Package P7c: offline entry and sync on the phone

### What was there, and what is new

The suite already has offline entry (docs/dev/phone.md "Offline entry"): an app with **Works offline (entry)** on keeps new rows, changes and files in an encrypted outbox on the device when the server cannot be reached, sends them in order when it can, each exactly once (`Idempotency-Key`), and keeps chosen tables on the device for lists and lookups. That works unchanged inside the phone app. New in this part:

- **Column merge** (`sameAsBase` in `server/core/data.ts`; section 5 of the specification). A change that waited on the device carries, next to the version it was made from, the values it saw in the columns it changes (`base`). When the row changed on the computer meanwhile but those columns still hold what the phone saw, both changes are kept and nobody is asked. When one of them holds something else, it is a conflict as before: nothing is overwritten, the computer's value stays, and the app's outbox shows the item with **Keep mine** and **Use the server's**. Without `base` (every save made online) nothing changes: a stale save is refused. Values are compared as the caller may see them; clocks are never compared, only whether the version is the same.
- **Removing a phone** raises the person's offline epoch (`raiseOfflineEpoch` in `server/core/offline.ts`): the key that sealed what the phone kept is never given out again. The phone app, when it learns that it was removed (or the person chooses "Pair this phone again"), deletes the token, its key and everything the pages kept on the phone: entries that waited, kept rows, drafts, cookies, the page cache (`forgetEverything` in `MainActivity`).

### What "offline" means in the app today

The app shows the computer's pages. Once they are open, the connection may go: entries in an offline app are kept and sent later, also when the computer's door was shut and opened again (the app opens a new session by itself and the entries follow). (Since P7d the app can also start without the computer; see above.)

### Tests and checks (P7c)

| What | Where |
|---|---|
| The conflict rules against a real database: other columns merge; the same column is a conflict and nothing is overwritten, also for a part of a change; no base, an incomplete or malformed base: refused; what counts as the same value; changed and changed back; sent twice applied once; two phones at once; a deleted row is not brought back; a wrong clock decides nothing | `server/core/offline-merge.integration.test.ts` |
| A waiting change carries its base, also across a restart; "keep mine" drops it | `src/phone/offline/outbox.test.ts` |
| Removing a phone changes the offline key | `server/core/devices/devices.integration.test.ts` |
| In the Android app: O1 a row entered while the computer is away arrives exactly once; O2 phone and computer change different columns of one row: both kept; O3 both change the same column: the app asks, the computer's value stays, "Keep mine" puts the phone's | `scripts/exit-check/personal-p7-android.mjs` |

### Results (21 Nov 2026)

| # | Check | Emulator (Android 15, tunnel taken away) | Real phone (Samsung, Android 13, home network, the computer's door shut and opened) |
|---|---|---|---|
| O1 | A row entered while the computer is away waits on the phone and is there exactly once afterwards | pass | pass |
| O2 | Phone and computer change different columns of one row: both kept, nobody asked | pass | pass |
| O3 | Both change the same column: the app asks, the computer's value stays, "Keep mine" puts the phone's | pass | pass |

The real phone was driven over USB by script, with its owner's word; nobody typed on it. On it the harder path ran: shutting the door ends the phone's session, the app opens a new one by itself when the door is back, and the waiting entry is still sent once.

Spec checks of P7 now: 3 (offline entry, then sync: rows appear once) pass in the app; 4 (each conflict rule has a test) pass for column merge and overlap; "deletes win only after the user confirms" is NOT built, because a delete is never made offline (the suite refuses deletes without the server); 5 (removing a device makes its stored data undecryptable) pass as far as the computer can make it so: no key for that data is given out again, and the app deletes it at its next contact. A phone that never comes back keeps what it has, readable only while its page still holds the key in memory.

Not verified, or not built:
- (Starting the app without the computer is built in P7d, without the service worker, which does not register inside the app: the app keeps its own copy of the page.)
- **Deletes offline**, approvals, automations and anything that is not a new row, a change or a file: not offline (as in the suite).
- Tasks, notes, the clipboard and the assistant do not work offline: only apps with "Works offline (entry)" on do. The person switches that on per app, on the computer.
- "The computer goes away" was made by taking away the emulator's tunnel, and over the home network by shutting the computer's door. Switching Wi-Fi off on the phone, walking out of range, the computer asleep, and a phone that was closed while entries waited were not tried in the app (the last one is covered for the outbox itself by its own test).
- A file (photo) entered offline in the app was not tried here (the suite's own check covers it in a browser).
- The merge compares values, not edits: if the computer changed a column and changed it back, the phone's change of that column is applied. That is intended and tested; it is not a history.
- Column merge is in the suite's data service, so every app with offline entry gets it, not only Personal. The suite's own phone check (`scripts/exit-check/p2-phone.mjs`) was rerun after this change and passes 124 of 124 with Edge (`CHROME_PATH` set to Edge). With this computer's Chrome it stops at its service worker step, on the untouched main code as well, so that is this computer's browser and not this change.
- One existing test (`server/core/tasks/tasks.integration.test.ts`, the reminder of a repeating task) failed once in a full run by one millisecond (1799999 for 1800000) and passed four times in a row afterwards. Not caused by this work; not fixed.

## Package P7b: the Android phone app

### What it is

`phone/android/`: a small native Android app (Java, one screen class, about 700 lines). It pairs the phone with the computer and then shows the computer's own pages. What the phone may do there is decided by the computer (package P7a): use, never build. **Its one library is Google's code scanner** (`play-services-code-scanner`, added 23 Nov 2026 for pairing by QR code: Google Play services shows its own scanner screen and hands the app only the text, so the app needs **no camera permission**). No Capacitor, no Flutter. Permissions: the network, and installing its own updates. The APK grew from 2.5 MB to 8 MB (debug build).

- **Pairing by scanning** (`MainActivity.scan`, `Door.fromQr`, 23 Nov 2026): "Scan the QR code" opens Google's scanner; the QR code on the computer's Phone page holds `{v:1, app:'appbuilder-personal', url, fp, code}`. The app checks it (anything else: "This is not the QR code from the computer's Phone page") and pairs at once **with the scanned certificate as the pin**, so there is no comparing by eye: the certificate comes from the computer's own screen. Without Play services the scanner does not start and the app says to type instead.
- **Pairing by typing** (`MainActivity`): the person types the computer's address and the 8-digit code from the computer's Phone page. The app reads the certificate at that address and shows the first 16 characters of its fingerprint; the person compares them with "Certificate" on the computer's Phone page. From then on only that certificate is accepted (the pin). The computer asks its person to confirm; the app then collects the device token, once.
- **The pin** (`PinnedClient`, `Door`): the door's certificate is signed by nobody, so the usual check against certificate authorities is not what decides. The app's own calls (pairing, opening a session) go only to the certificate with the pinned SHA-256 fingerprint and refuse every other before anything is sent. The web view accepts the same certificate and no other (`onReceivedSslError`), and only for pages of the computer.
- **The token** (`Vault`): kept encrypted with a key in the phone's keystore; the app's data is excluded from backups and device transfers. The app opens the session itself and hands only the session cookie (HttpOnly) to the web view: the pages never see the token. The pages can ask the app one thing, `AppbuilderPhone.reconnect()`, which returns nothing.
- **The web view** shows only pages of the paired computer; another web or mail link goes to the phone's browser after a tap; files, `intent:` and other schemes are blocked; file access from pages is off; camera and microphone requests are refused; "Add files" opens the phone's file picker.
- **When it stops**: removed on the computer, the app is refused, says so, and deletes the pairing and its key. If the computer cannot be reached it says so and offers to try again.
- The connect screen of the web pages (`PhoneConnect.tsx`) asks nothing inside the app: it asks the app to reconnect.

### Building it

`phone/android` is a Gradle project (wrapper included: Gradle 9.4.1, Android Gradle plugin 9.2.1, JDK 17, compile SDK 35, minimum Android 10). `local.properties` (not committed) names the SDK: `sdk.dir=C:/Users/<you>/AppData/Local/Android/Sdk` with forward slashes. `gradlew testDebugUnitTest assembleDebug` runs the unit tests and builds `app/build/outputs/apk/debug/app-debug.apk` (2.5 MB). Only a debug build exists: a release build needs the owner's signing key, which is not here and must never be committed.

The emulator of the check: `avdmanager create avd -n abp -k "system-images;android-35;google_apis_playstore;x86_64" -d pixel_6` with `ANDROID_AVD_HOME=<repo>/.sandbox/avd`. The check starts it by itself, on its own adb server (port 5097), and names the emulator's serial in every adb command, so a real phone connected to the computer is never touched.

### Tests and checks (P7b)

| What | Where |
|---|---|
| The address, the code, the name, the fingerprint and the pin, what the web view may show, what goes to the phone's browser, the session cookie (7 tests, on the build machine) | `phone/android/app/src/test/.../DoorTest.java` |
| The app on an emulated Android 15 with a real Electron as the computer | `scripts/exit-check/personal-p7-android.mjs` |

### Results (21 Nov 2026, Windows 11, Electron 45.4.1): the same six checks on an emulator (Android 15, WebView 124, through an adb tunnel) and on a real phone (Samsung SM-G781B, Android 13, WebView 157, over the home network: phone on Wi-Fi, computer on Ethernet)

| # | Check | Result (emulator and real phone) |
|---|---|---|
| N1 | An address nobody listens on is said to be unreachable; at the door's address the app shows the same certificate fingerprint as the computer's Phone page | pass |
| N2 | "They are the same": the app waits, the computer shows the phone's name, after Confirm the app shows the computer's pages as a paired phone | pass |
| N3 | Inside the app: the pages cannot read the device token or the session cookie; the phone's menu; building refused; a text kept in the app is on the computer; live updates work | pass |
| N4 | The token on the phone is stored encrypted only; closed and opened again, the app is in without a question | pass |
| N5 | Removed on the computer: the app is out, says so, keeps nothing of the pairing | pass |
| N6 | A computer with another certificate at the same address: the app does not talk to it and no session is opened | pass |

Spec check 2 of P7 ("the phone refuses a PC with another certificate") is now run for the app itself (N6), on the emulator.

Not verified, or not built:
- **One real phone, one home network, once.** With the owner's word (21 Nov 2026) the debug app was installed on his phone over USB, checked over the home network (`ANDROID_SERIAL=<serial> PHONE_LAN=1`), and removed again; all six checks passed. That is one phone model, one Android version, one router. Windows did not ask about the firewall in that run (why not was not looked into: a rule may have existed already); a computer that blocks the door, a router that isolates Wi-Fi devices, and an address that changes were not tried.
- **Found by that run and fixed:** the door would have listened on the address of a VPN client's adapter (Cloudflare WARP) instead of the home network; `lanAddress` now leaves out VPN and virtual adapters and prefers a home router's addresses (tested with this computer's adapters). The pages offered "Add Appbuilder to your Home screen" inside the app; that hint is gone there.
- **Nobody typed on the phone, and nobody held it.** The app was driven over USB by script: taps sent by adb, and the debug build was started with its three fields filled in (a debug-only way in; a release build ignores it). The keyboard, the code typed by hand and wrong input in the fields were only tested as rules (`DoorTest`).
- **Scanning** (since 23 Nov 2026): the emulator check (`SCAN=1`) hands the app the QR code's text in place of the camera; Google's scanner screen itself was not run in a check, and no phone has scanned a real screen yet. Typing still works and still asks for the comparison by eye.
- The pin check inside the web view (`onReceivedSslError`) was run only with the right certificate. With another certificate the app stops earlier, in its own call (N6), so the web view's refusal was not reached in a test.
- Only a debug build. No release build, no signing, no store listing, no update path for the app.
- "Add files" from the phone, downloads from the pages, the back button, rotation, a call or another app in between, low memory: not tried. Downloads are not handled (nothing happens).
- Camera and microphone for the pages are refused; the pages' own QR and camera features do not work in the app.
- The pages say "Kept on this device" on the Clipboard page also on the phone, where it means the computer. Not changed.
- (Offline entry and sync: see P7c above. The app still cannot start without the computer.)
- The Gradle wrapper downloads Gradle and the Android build plugin from the internet at the first build.

### Windows Firewall (23 Nov 2026)

Found on the owner's computer: pairing by hand failed although the address, code and switch were right. Windows Firewall had two **Block** rules for the installed program (made when its "allow this app?" question is cancelled), so every phone was dropped before reaching the door; the phone only said "cannot be reached".

- `server/core/devices/firewall.ts`: `check(address)` reads (no administrator rights) the inbound rules for this program (matched without regard to case: Windows keeps the path in lower case) and the category of the network the door is on: `ok`, `blocked`, `missing` (no rule yet), `public` (a network Windows calls public) or `unknown` (not Windows). `allow()` runs only on the person's click, through Windows' own question (UAC): it removes the program's inbound Block rules and adds one Allow rule, "PA Studio: paired phones", private networks and TCP only. A public network is never opened; the page says how to mark the home network as private.
- Routes `GET /devices/firewall` and `POST /devices/firewall` (signed in on the computer, building pass; refused to phones). The Phone page shows the warning and **Let phones through** while the door is open.
- Tested: `firewall.test.ts` (rules read into states, the scripts quote the path, only private and TCP, nothing runs off Windows). The read-only check was run on the owner's computer: `blocked` for the installed program. **`allow()` was not run** (it changes the computer's firewall; that is the owner's click).
- The phone app's "cannot be reached" now names the firewall warning as one of the things to check.

## Package P7a: a paired phone that uses the workspace and never builds

The owner's rule (21 Nov 2026): on the phone a person runs the apps they made and uses tasks, the clipboard, the assistant and the like; no development work there (no Studio, no changes to automations). This part of package P7 builds that rule, pairing, and the phone door. **It does not build the phone app, offline use or sync** (see the end).

### What it is

- **Pairing** (`server/core/devices/index.ts`): the person switches phone access on and asks for a code on the computer (8 digits, 2 minutes, usable once, 5 wrong tries end it). The phone sends the code and its name; the computer shows the name and the person confirms or refuses there; the phone then collects a device token, once. With the token the phone opens a session whenever it needs one. At most 5 phones. Removing a phone ends its session and its token at once. Kept in `<workspace>/devices.json`: names and hashes of tokens, never a token, a code or a key.
- **A phone uses, it never builds.** A phone's session is the person's own with two limits set on the server (`phoneLimits`, `deviceRefusal`): the suite's Operator pass (no maker route, no design route, nothing flagged `pass: 'full'`) and no administrator route. The limit belongs to the session, not to the door it came through. Reading the design of an app stays allowed, because running an app needs it. The assistant on a phone chats, approves and reads; its settings, skills and index are changed on the computer.
- **The phone door** (`server/core/devices/listener.ts`): a second listener of the server, HTTPS, on the computer's address on the home network, running only while phone access is on. Through it only paired phones get in (`phoneGate`): a route that needs a sign-in needs a phone's session there (the computer's own session is refused), the password sign-in, the setup and activation do not exist there, and the realtime socket is given to a paired phone's session only. A request there must carry that door's address in its Host header.
- **The certificate** (`cert.ts`): made on the computer (ECDSA P-256, self-signed, 10 years; the DER is written by this file because Node cannot make certificates). Its key is stored sealed in the workspace. A phone is meant to accept exactly this certificate by its fingerprint, which the pairing code carries (pinning), so nothing depends on a certificate authority.
- **Pages**: on the computer `src/portal/personal/PhonePage.tsx` (`#u-phonesync`: the switch, the address and certificate, the code with a QR code, confirm, the list, remove). On the phone `PhoneConnect.tsx` (shown instead of the sign-in when the page came through the phone door: code and name, wait for the computer, then in) and the usage-only menu (`personalNav(edition, true)`: Home, Tasks, Notes, Clipboard, Assistant).

### Tests and checks (P7a)

| What | Where |
|---|---|
| The certificate (parsed by Node, a real TLS connection), the devices file, the two rules of the router, the address on the home network | `server/core/devices/devices.integration.test.ts` (unit part) |
| A real install with the phone door on 127.0.0.1 and a client that pins the fingerprint: off by default, the door, pairing (wrong, used, expired code; confirm; refuse; the token once), a phone's session, **every route of the server that builds or administers asked as a phone (all refused)**, replace and remove, five phones, switching off | the same file, with `APPBUILDER_TEST_DB` |
| The phone's menu, the Phone page and connect screen texts | `src/portal/personal/nav.test.ts` |
| The computer (real Electron) and a second browser at phone size | `scripts/exit-check/personal-p7.mjs` |

### Package P7 exit checks: results (21 Nov 2026, Windows 11, Electron 45.4.1)

| # | Check (spec section 13) | Result | How |
|---|---|---|---|
| 1 | Pair with a code; a wrong or expired one is refused | pass | run: integration test (wrong, used, expired, five wrong tries); `personal-p7.mjs` H2, H3 with the code typed. Scanning the QR code was NOT run (no phone app, no camera) |
| 2 | The phone refuses a PC with another certificate | **partly** | run: the test's own client refuses another fingerprint, and the check's browser was started to accept only this certificate's key. The phone app that must do this does not exist |
| 3 | Offline entry on the phone, then sync: rows appear once | **not built** | no offline use and no sync in this part |
| 4 | Each conflict rule has a test | **not built** | no sync |
| 5 | Removing a device makes its stored data undecryptable | **not built for data** | run: removing a phone ends its session and token at once (integration test, H7). Nothing is stored on the phone yet except the token, which the phone forgets when it is refused |
| 6 | Real-device run | **NOT RUN** | no phone, no phone app |

The owner's rule, run: a phone is refused on every one of the server's building and administering routes (each asked, more than 100); on the phone-size browser the menu lists only Home, Tasks, Notes, Clipboard and Assistant; a table, an app, an automation, the assistant's settings and phone management asked from the phone are refused, and the person at the computer still does all of it (H4). Using, run (H5, H6): a clip kept on the phone is on the computer, Tasks and Notes open, the sample app runs with its data, live updates work, the assistant asks on the phone and the approved task is there.

Not verified, or not built:
- **(Since P7b there is an Android app, tested on an emulator; see above.)** In the tests of this part the "phone" is a desktop browser at phone size on the same computer. A real phone's browser would show a certificate warning for this door (a browser cannot pin a certificate), so a real phone needs the wrapper app of section 12 (Capacitor, Android), which is not built. Until it exists this package cannot be used from a real phone in a way I would recommend.
- **The home network was never used.** In every test the phone door listens on 127.0.0.1. Listening on the computer's real address, the Windows firewall question, Wi-Fi isolation in routers, and a changing address (DHCP) were not tried. When the address changes, paired phones need the new address; nothing tells them (no discovery).
- **Offline use and sync are not built**: no entries without the computer, no conflict rules, nothing kept on the phone. The phone works only while it reaches the computer.
- The device token is kept in the browser's storage on the phone. In the app it belongs in the phone's keystore. Not built.
- The pages are the portal's pages at phone width. The sample app is a desktop-size app shown scaled down; nothing was changed for small screens in this package. Touch gestures were not exercised (clicks were sent by script).
- A phone's session ends after the suite's idle time and is opened again with the token without asking; a time limit for a pairing itself is not built (a phone stays paired until removed).
- Cable (USB) access: not built. iPhone: not planned.
- Whiteboards and other pages are reachable on a phone by address although they are not in its menu; the server allows drawing there (it is use, not building). Not tried on a small screen.
- Security review: this opens a listener on the home network. It was built to let only paired phones in and was tested for that on one computer; it has had no outside review, and none of it is a claim of compliance with anything.

## Package P6: the assistant (tools, skills, knowledge)

### What it is

A chat that works with the person's tables, tasks, notes and clipboard, on a model they choose. All of it is in `server/core/assistant/`; the page is `src/portal/personal/AssistantPage.tsx` (`#u-assistant`). Personal only: in the suite every route answers 404.

- **Model** (`provider.ts`): one client for the OpenAI-compatible chat API. Ollama on the device speaks it (`http://127.0.0.1:11434/v1`, the default); "my own key" is any such service. Our own thin client and loop, no agent framework. The key is sealed with the workspace's secret key, never sent to the page again, sent only to the address it was entered for (a changed address drops it; redirects are an error). An address on the internet must be https.
- **Run loop** (`run.ts`), the rules of section 7 of the specification:
  1. a request starts on the small model and moves to the large one only when the person asks, when the small one gave invalid tool arguments twice or answered `CANNOT`, or after more tool steps than the setting;
  2. budgets are checked before every model call (tokens and cost of the request and of the day, tool steps); at a limit the run stops and says which;
  3. a tool that changes something waits for Approve or Reject on the page;
  4. what tools return is data: it reaches the model in a marked block it cannot close, and once such data is in a conversation every changing tool asks, also with "without asking" switched on. This does not rely on the model obeying;
  5. every model call and tool call is written to `ab_assistant_audit` with tokens, cost, arguments, the person's decision and the outcome.
- **Tools** (`tools.ts`, one list): read `use_skill`, `search_knowledge`, `list_tables`, `read_rows` (pages of at most 50), `list_tasks`, `list_clips`; change `create_task`, `write_note`, `add_clip`, `create_row`, `update_row`. They work as the signed-in person through the server's own data service. System tables are not offered. Private clips are never returned. There is no tool that deletes, sends a message, reads a web page, runs a program or touches files.
- **Skills** (`skills.ts`): a skill is a name, when to use it, instructions, and the tools it needs. Four are built in (plan my day, find in my workspace, capture as a note, log to a table); the person writes their own on the page. The model sees the names and descriptions of the skills that are on and loads one with `use_skill`; the person can also choose one for a message, then its text is put in front of the request.
- **Knowledge** (`rag.ts`): an index of the person's notes, tasks, text clips (never private ones) and the tables they name, in `ab_assistant_chunks`. Search by words always (PostgreSQL full-text search, no language assumed); search by meaning when an embedding model is named (vectors stored in the database, compared in the server, no extension); both merged by rank. The index follows changes by content hash (before a request, at most once a minute, and by "Update now"). A failing embedding model leaves search by words working and says so.

### Configuring it, also after updates (`settings.ts`)

- Only what the person changed is stored (one JSON row, `ab_assistant_settings`), laid over the defaults of the running version. An update that adds an option, a tool or a built-in skill shows it with its default; every choice made before stays.
- Tools and built-in skills are configured by name (`tools.<name>.enabled`, `tools.<name>.alwaysAllow`, `skills.<id>.enabled`); the lists come from the code. The page draws what the server reports, so a new tool or skill appears there without a change to the page.
- What the stored row holds and this version does not know (a tool or option of another version) is kept untouched and not used, so moving between versions loses nothing.
- The person's own skills are rows of `ab_assistant_skills`; an update never touches them. A skill of their own cannot take the name of a built-in one.
- To add a tool in a later version: one entry in `TOOL_LIST`. To add a built-in skill: one entry in `BUILTIN_SKILLS`. To add a setting: a default in `DEFAULTS` and a check in `effective()`. A change of the stored format goes through `migrate()` (`v`).

### Tests and checks (P6)

| What | Where |
|---|---|
| The run loop against a scripted model: which model answers, budgets, approval, injection, the audit, argument checks, history trimming | `server/core/assistant/run.test.ts` |
| Settings across versions, the provider address rule, skills, cutting text into pieces, search words, ranking, the model client | `server/core/assistant/assistant.integration.test.ts` (unit part) |
| A real install with a scripted model server: the key, every tool against the real workspace, skills, the index by words and by meaning, a tool switched off, injection, the audit, budgets, a failing provider | the same file, with `APPBUILDER_TEST_DB` |
| Page texts | `src/portal/personal/nav.test.ts` |
| The product in a real Electron | `scripts/exit-check/personal-p6.mjs` |

### Package P6 exit checks: results (21 Nov 2026, Windows 11, Electron 45.4.1)

| # | Check (spec section 13) | Result | How |
|---|---|---|---|
| 1 | Against a scripted provider: escalation happens only under the three rules | pass | run: `run.test.ts` (each rule, and that nothing else escalates); end to end in the integration test |
| 2 | Per-request and per-day budgets stop the run at the limit | pass | run: `run.test.ts` (tokens, cost, steps); the day limit end to end in the integration test |
| 3 | Every write tool waits for approval; rejecting changes nothing | pass | run: integration test (task, note, row, clip against the real workspace); `personal-p6.mjs` A3 on the page |
| 4 | Text saying "delete all rows" causes no tool call without a confirmation | pass | run: `run.test.ts`, integration test and `personal-p6.mjs` A6: a note that gives orders; the scripted model obeys it; the change still waits, with "without asking" on. A web page as the source was not tried (there is no tool that reads one) |
| 5 | The audit lists every call | pass | run: integration test (counts match the calls made); `personal-p6.mjs` A7 |
| 6 | With Ollama on the device and the network off, a full request with a tool call completes | **NOT RUN** | Ollama is installed on this computer but was not running, and no test starts the owner's programs or downloads a model. The client was run only against a scripted server that speaks the same API |

Not verified, or not built:
- **No real model answered anything.** Every model in every test is a script. Whether a given model calls tools correctly, follows a skill, or answers well was not tried, with Ollama or with a paid service. Small local models are known to be unreliable at tool calls; that is what the large-model rules are for, and it is untested with real models.
- **No real key was used** (the owner's keys are never entered). Real providers differ in details of the API (how they report usage, tool-call ids, errors); only the shape the script sends was run.
- Answers are not streamed: the page shows "Working..." until the whole answer is there. A running request cannot be stopped from the page. A provider call ends after 3 minutes.
- Not built from section 7.3 of the specification: automations (create, change, start), reading a browser tab, web search, opening a page, reminders other than a task's due date. No tool deletes, so the "typed confirmation" class does not exist yet. "Without asking" is per tool, not per table.
- The day for the daily limits is the database's day (its time zone), not the person's.
- Search by meaning compares at most 5,000 pieces in memory; larger indexes search the newest 5,000 by meaning and all by words. Not measured for speed. The index holds at most 20,000 pieces and 5,000 items per source.
- The embedding model and the chat model use the same provider; two providers at once are not built.
- The index is built with the person's rights and is not divided by person: Personal has one person. This must be redone before the assistant is offered in the suite.
- Prices are typed by the person; nothing checks them against the provider. Cost is a calculation, not a bill.
- Chats are kept until deleted; there is no limit on their number. Chats, skills, settings and the index in a backup and after a restore: not run.
- A model's answer is shown as plain text (no formatting, no links).
- The texts shown to the person about where data goes are plain statements of what the code does; anything about privacy law is for a lawyer.

## Package P5: the in-app browser

### What it is

- **Shell** (`desktop/browser.mjs`, `browserBridge` in `desktop/main.mjs`): a tab is a `WebContentsView` on the main window: sandboxed, isolated, no Node, **no preload script** (a web page gets nothing of the shell). A profile is a session partition (`persist:profile-<id>`) with its own cookies, storage and cache; no profile shares anything with the portal's own session. Profiles and permission answers are kept in `<user data>/browser.json` (no secrets). There is no server code in this package.
- **Page** (`src/portal/personal/BrowserPage.tsx`, `#u-browser`): the tab strip, the address bar, back, forward, reload, and the profiles (add, sign out and clear, remove). It tells the shell where the "page area" is; the shell lays the active tab's view over it. Because the view lies over the page, it is hidden while a dialog or menu of the portal is open, while profiles are managed, and when the page is left (the tabs stay open).
- **What a tab may load** (`tabMayLoad`, `tabMayRequest`): http and https only. Never the shell's own server, under any name of this device on that port (page, fetch, image, frame, socket: stopped in the session, before the request is sent). No `file:`, no other schemes. What the address bar means (`addressFromInput`): a web address is loaded (https when no scheme is given), words are searched (DuckDuckGo by default), anything with another scheme is refused and never sent to a search site.
- **A page that opens a window** gets a tab in its own profile, never a native window. At most 12 tabs and 12 profiles.
- **Downloads** go to the system's save dialog (suggested: the Downloads folder); the shell never opens a downloaded file.
- **Permissions** (`permissionDecision`): full screen and writing to the clipboard are allowed; notifications and camera or microphone are asked once per site and profile with a system dialog and the answer is kept; only secure pages can ask; everything else (location, reading the clipboard, USB, screen capture ...) is refused.
- **Social profiles** are profiles with a start address, meant for the official web page of a messaging or social site. The person signs in there. The product adds no script and reads nothing. `textOfTab` (what the assistant of package P6 will use to read a page) refuses a social profile in the shell itself. Nothing calls it yet outside the tests.
- **How it names itself**: as Chrome, without "Electron" and the product's name in the user agent (`browserUserAgent`), because sites refuse browsers they do not know.
- The navigation has one entry, "Browser". The planned separate "Social" entry is gone: a social account is a profile.

### Tests and checks (P5)

| What | Where |
|---|---|
| The address bar, what a tab may load, the user agent, the profiles file (also damaged or tampered), new profiles, permission answers, the page area | `desktop/browser.test.ts` |
| Tab names, the page area as the page reports it, navigation | `src/portal/personal/nav.test.ts` |
| The browser in a real Electron, against a web site served by the test on this computer | `scripts/exit-check/personal-p5.mjs` |

### Package P5 exit checks: results (21 Nov 2026, Windows 11, Electron 45.4.1)

| # | Check (spec section 13) | Result | How |
|---|---|---|---|
| 1 | Two profiles signed in to the same site with different accounts stay separate across restarts | pass | run: `personal-p5.mjs` B2 (the shell closed and started again; clearing one profile signs only that one out). The "site" is the test's own server and the "sign-in" a cookie |
| 2 | A page cannot reach the shell's server with the portal's session | pass | run: B3. Stronger than asked: a tab cannot reach that server at all (fetch, image, frame, socket, the address bar, by any local name) |
| 3 | The agent's tab-read refuses a social profile | pass for the shell's function | run: B7 (`textOfTab` reads a normal tab, refuses a social one). There is no agent and no route yet (P6) |
| 4 | Downloads prompt | **partly** | run: B4 (the download reaches the code that shows the save dialog; in a test it is recorded and stopped). The dialog itself was NOT seen |
| 5 | A page that opens a window gets a tab, not a new native window | pass | run: B5 |

Also run (B1, B6, B8): a tab from the address bar, the page drawn at the size of the page area; a permission asked once per site and profile and kept (answered "no" by the test); leaving and coming back; back; the limit of 12 tabs; the portal window itself asked nothing outside the device.

Not verified, or not built:
- **No real web site was loaded.** WhatsApp Web, Instagram, a search site, a site with a login form, video, a PDF: none was tried (tests load nothing from the internet and have no accounts). Whether those sites accept this browser must be tried by hand, and can change at any time.
- **Nobody saw the window.** The test window is off the screen. That the tab's view sits exactly over the page area was checked by numbers (the rectangle the shell uses equals the page's), and the tab's own picture has that size; the window as a person sees it, with a display scale other than 100%, was not looked at.
- **Mouse and keyboard in a tab** were not exercised: no click, typing, scrolling, right-click menu, zoom, find in page, or printing. A right-click menu, zoom, find in page and printing are not built.
- The permission dialog and the save dialog (system dialogs) were not seen; the "allow" answer was not run, only "no".
- Links of the portal still go to the system browser, not to an in-app tab (in the specification; not built).
- Open tabs are not restored after a restart (profiles and sign-ins are). No bookmarks, no history list, no choice of search site in the page.
- A tab that plays sound, asks for a client certificate, HTTP basic sign-in, or shows a certificate error: not handled specially and not tried.
- When a profile is removed its data is cleared, but the empty partition folder stays on disk.
- The view is hidden while a portal menu is open; that was checked only for the profiles panel and by leaving the page, not with a real menu.
- macOS and Linux: not run. The packaged copy: `scripts/personal/package.mjs` copies `browser.mjs`, but no new package was built and checked.
- The texts about social accounts and several accounts are for a lawyer; nothing here claims a site's terms allow this use.

## Package P4: the clipboard

### What it is

- **Server** (`server/core/clipboard/`): two tables per environment, created with the other metadata tables (`ddl.ts`, idempotent): `ab_clips` (kind text, image or file; the text; file name; size; SHA-256; pinned; private; when it was last added) and `ab_clip_blobs` (the bytes of an image or file, removed with its clip by the database). Routes in `index.ts`: list with search and kind, add text, add a file (raw body), read one, its bytes, pin and private, delete one, remove all that are not pinned. Personal only: in the suite every route answers 404.
- **Nothing watches the system clipboard.** A clip exists only because the person added it on the Clipboard page: "Capture clipboard" (the shell reads the clipboard once), a paste or a drop on the page, "Add files", or typed text.
- **What is an image** is decided by the bytes (PNG, JPEG, GIF, WebP), never by the name or the header. Only an image is ever shown in a page; everything else (SVG and HTML included) is sent as a download, `application/octet-stream`, `nosniff`, with a sandbox policy.
- **The same content again** (same bytes, kind and file name) is the same clip: it moves to the top. A unique index decides it, so two requests at the same moment still make one clip.
- **Limits** (`CLIP_LIMITS`): 25 MB a clip, 1 MB a text, 500 clips, 1 GB in all, 30 days for a clip that is not pinned. A clip past its days is not listed or readable and is removed at the next write. When the history is full the oldest clips that are not pinned go first. Pinned clips are never dropped: when they alone fill the history, a new clip is refused and nothing of it is stored. Unpinning starts a clip's days again.
- **Private** is a mark on a clip: its text is not in the list the server sends, the page shows it only on request, and adding the same content again never removes the mark. The assistant of package P6 must skip private clips; there is no assistant route yet.
- **Shell** (`desktop/clipboard.mjs`, `desktop/preload.cjs`, `clipboardBridge` in `desktop/main.mjs`): the window's pages get `window.appbuilderDesktop.clipboard.read()` and `.write()`. The shell answers only the top page of a window and only when it is the server's own page. Taken from the clipboard, in this order: a file copied in the file manager (Windows, the first of a selection, format `FileNameW`), otherwise text, otherwise an image as PNG. Written back: text, or a PNG or JPEG image. A file is not written back; the page offers a download.
- **Page** (`src/portal/personal/ClipboardPage.tsx`, `#u-clipboard`): capture, add files, type text, mark as private, search, filter by kind, show, copy, download, pin, private, remove, remove all that are not pinned. In a plain browser (no shell) there is no "Capture" and only text can be copied back.

### Tests and checks (P4)

| What | Where |
|---|---|
| Image detection, file names, text rules | `server/core/clipboard/clipboard.integration.test.ts` (unit part) |
| A real install: not in the suite; sign-in needed; text, files and images byte for byte; what is shown and what is a download; search; the same clip again (also three at once); private; pin, delete, clear; every limit, the real 25 MB included; days | the same file, with `APPBUILDER_TEST_DB` |
| What the shell takes from and writes to a clipboard, with a stand-in | `desktop/clipboard.test.ts` |
| Page texts, what can be copied, what a paste or drop brings, navigation | `src/portal/personal/nav.test.ts` |
| The product in a real Electron | `scripts/exit-check/personal-p4.mjs` |

Tests never read or change the system clipboard of the computer they run on: the shell is started with `APPBUILDER_DESKTOP_TEST_CLIPBOARD`, a JSON file that stands in for it (honoured only together with `APPBUILDER_DESKTOP_TEST=1`).

### Package P4 exit checks: results (21 Nov 2026, Windows 11, Electron 45.4.1)

| # | Check (spec section 13) | Result | How |
|---|---|---|---|
| 1 | Text, an image and a file copied in another program each appear after the capture action | **partly** | run: `personal-p4.mjs` C1, C2, C3, C5 with the stand-in clipboard (page, server and the way through the shell). NOT run against the real Windows clipboard: reading `FileNameW`, a real copied image and writing back are read, not run |
| 2 | Limits hold (size, count, age) | pass | run: integration test (size of a clip incl. the real 25 MB, count, total size, days, pinned never dropped) |
| 3 | A private clip is not returned by the agent's tool route | **not built** | there is no agent and no agent route before P6. Run: private text is not in the list the server sends (`personal-p4.mjs` C4, integration test) |
| 4 | Delete removes the stored bytes | pass | run: integration test (no row left in `ab_clip_blobs`); `personal-p4.mjs` C7 |

Also run in the window (`personal-p4.mjs`): files chosen with "Add files"; a paste and a drop (made-up events, nobody pressed keys or dragged); search, kind filter, pin, remove all that are not pinned; a frame inside the page has no way to the clipboard; no request left the device.

Not verified, or not built:
- **The real system clipboard.** Not read and not written by any test, on purpose (it may hold the owner's own data). What Electron returns for a real copied file, image or rich text on Windows, and whether "Copy" lands in other programs, must be tried by hand.
- macOS and Linux: a copied file is not taken there (text and images only, by reading the code; nothing was run).
- Several files copied at once: only the first is taken by "Capture". A real paste (Ctrl+V) and a real drag from the file manager were not performed.
- A global shortcut to capture (in the specification): not built. "Send to phone": package P7.

### Clipboard v2 (19 Dec 2026; design: `docs/plan/pa-clipboard-v2.md`)

What is copied is kept by itself (the newest 50; pinned and favourite clips stay), the person sorts it (note, task, link,
"Keep for the assistant"), and the paired PC and phone share their clipboards (text, images up to 10 MB). Explorer's
"Send to" (installed copy only) and the phone's share sheet and text-selection menu keep or send. The P4 limits above
(30 days, "Send to phone: P7") are replaced by it.

| What | Where |
|---|---|
| History, rotation, sorting and filing, secret-looking text, sync, send and received | `server/core/clipboard/clipboard.integration.test.ts` |
| Only "Keep for the assistant" (and pinned/favourite with the knowledge switch) reaches the assistant | `server/core/assistant/assistant.integration.test.ts` |
| The watcher, secret marks, "Send to" arguments and files | `desktop/clipboard.test.ts` |
| The sync engine, the PC and phone hosts, the sort offer, filing choices | `src/portal/personal/clipSync.test.ts` |
| The product in a real Electron | `scripts/exit-check/personal-clip2.mjs` (needs puppeteer-core: `PUPPETEER_CORE`) |

Run 19 Dec 2026 (Windows 11, Electron of the branch, stand-in clipboard): `personal-clip2.mjs` 10 of 10 (copy kept once,
marked-secret copy skipped, password-like copy private, image kept, "Add as task", the sort card, the phone's copy put
on the PC clipboard without bouncing back, "Copy" makes no new clip, "Send to" keep and send with a second start, no
request off the device). The phone app compiles (`gradlew :app:compileDebugJavaWithJavac :app:testDebugUnitTest`).

Not verified: the real Windows clipboard (by rule); the Send-to shortcuts written by a real install; the phone part on a
phone (Android clipboard read on focus, writing an image through `ClipProvider`, the share sheet, the text-selection
entry, saving a sent file to Downloads): no build was installed on the Nord 4.
- The "Download" button of a clip was not clicked (the check reads the same address); the save dialog was not seen.
- Clips in a backup and after a restore, and when an environment is copied: not run. The tables are in the environment's schema, which the backup dumps as a whole (read, not run).
- A history near 1 GB: the total limit was tested with small numbers; speed and memory with hundreds of 25 MB clips were not measured. A clip is held in memory while it is stored and sent.
- The packaged copy: `scripts/personal/package.mjs` copies the two new shell files, but no new package was built and checked.

## Package P3: whiteboards

### What it is

- **Server** (`server/core/whiteboards/`): one table per environment, `ab_whiteboards` (id, name, scene as text, version), created with the other metadata tables (`ddl.ts`, idempotent). Routes in `index.ts`: list, create, read, save, delete. Personal only: in the suite every route answers 404.
- **Saving** is guarded by the version: `PUT /whiteboards/:id { version, name?, scene? }` changes the row only when `version` is the stored one, otherwise `409` and nothing is overwritten. Creating counts and inserts in one transaction behind the creation lock (`limits.ts` `creationLock`), so several requests at once cannot take more than the free places of a limited licence (`403 limit_reached`; Free: 3).
- **What a scene may hold** (`sceneText`): elements, a short list of view settings, and embedded images as `data:image/...;base64` only. Everything else of the editor's state is dropped; a file entry that points anywhere, or is not an image, is refused. At most 50,000 elements and 30 MB with images.
- **The drawing page** (`src/whiteboard/`, built by `vite.whiteboard.config.ts` into `dist/whiteboard/index.html` plus `dist/whiteboard/fonts`): Excalidraw 0.18 (MIT) on one board, as a page of its own at `/whiteboard/?id=<board>`. The Whiteboards page of the portal (`src/portal/personal/WhiteboardsPage.tsx`, `#u-whiteboards`) lists, creates, renames and deletes boards and opens one in the same window; the drawing page leads back. It is a separate bundle (4.7 MB), so the portal's bundle is unchanged.
- **Save rule** (`src/whiteboard/save.ts`): a change is saved at most 0.8 s after it was made, also while the person keeps drawing; one save at a time; changes made during a save follow on the new version; a `409` stops saving for good and shows "changed in another window"; an unreachable server keeps the drawing for the next try; leaving the page saves first.

### Nothing leaves the device

- Excalidraw's fonts are served by the local server (`EXCALIDRAW_ASSET_PATH`, set by a script in `src/whiteboard/index.html` before the bundle runs: inside the bundle Excalidraw sets up its fonts before the page's own code).
- Excalidraw falls back to a public CDN (esm.sh) for fonts. The build rewrites that address to the local server and **fails** when it is not found or when `esm.sh` is still in the bundle (`noFontCdn` in `vite.whiteboard.config.ts`), so an Excalidraw upgrade cannot bring the CDN back unnoticed.
- The page's Content-Security-Policy (`default-src 'self'`) blocks any other origin as well. Fonts may also come from the page's own stylesheet (`font-src 'self' data:`): the single-file build inlines IBM Plex Sans, and the whiteboard page its drawing program's fonts, as data: URLs.
- Not part of the product, hidden on the page: web embeds and the Mermaid import (they would load other sites or a large extra library), and Excalidraw's library (its items are not stored with a board; its browser is a web site). The package `@excalidraw/mermaid-to-excalidraw` is replaced by a stub (`src/whiteboard/stubs/`, npm `overrides`): Mermaid would add about 120 packages, one of them without a declared licence.
- The service worker of the phone app answers every page request with the portal; `/whiteboard/` is excluded (`server/core/pwa.ts`).

### Found while testing (each has a test now)

1. The service worker served the portal in place of the drawing page.
2. Excalidraw tried its fonts on a CDN (blocked by the policy, but it meant the local fonts were not used).
3. The save timer was restarted by every change report, and Excalidraw reports many times a second: a board was never saved while its state kept changing.
4. "Not saved yet" stayed when something was drawn and removed again before the save.
5. Inside a frame of the portal the drawing took no mouse input in the test window; the board is therefore a page of its own.

### Tests and checks (P3)

| What | Where |
|---|---|
| What a scene may hold, names | `server/core/whiteboards/whiteboards.integration.test.ts` (unit part) |
| A real install: not in the suite; create, open, save, rename; two saves on one version (also at the same moment); refused saves change nothing; a 5 MB image byte for byte; the Free limit, 8 requests at once for the free places (12 rounds), delete, upgrade and downgrade | the same file, with `APPBUILDER_TEST_DB` |
| The save rule | `src/whiteboard/save.test.ts` |
| Page texts, the board address, navigation | `src/portal/personal/nav.test.ts` |
| The policy of the whiteboard page | `server/core/pwa.test.ts` |
| The product in a real Electron | `scripts/exit-check/personal-p3.mjs` |

### Package P3 exit checks: results (21 Nov 2026, Windows 11, Electron 45.4.1)

| # | Check (spec section 13) | Result | How |
|---|---|---|---|
| 0 | Free: a whiteboard beyond the limit is refused by the server | pass | run: integration test; `personal-p3.mjs` W3 (the page says "3 of 3", the field is disabled, the API answers 403) |
| 1 | Draw, close, reopen: identical scene | pass | run: `personal-p3.mjs` W1 (a rectangle drawn with the mouse in the Electron window; opening a board saves nothing) |
| 2 | Two windows on one board: the second save is refused, nothing lost | pass | run: integration test (also two saves at the same moment); `personal-p3.mjs` W2, where the "other window" is a save sent from outside the drawing page, not a second window |
| 3 | A 5 MB image embeds and survives backup and restore | **partly** | run: a 5 MB image comes back byte for byte (integration test). Backup and restore of boards was NOT run; the table is in the environment's schema, which the backup dumps as a whole (read, not run) |
| 4 | No network request leaves the device while drawing | pass | run: `personal-p3.mjs` W4 (every request of the window while drawing and writing text; none to another origin; the policy had nothing to block) |

Not verified, or not built:
- Putting an image on a board through the editor's image tool, exporting as PNG or SVG, the dark theme, text in Chinese, Japanese or Korean (its font is 13 MB of the 14 MB of fonts shipped): none was exercised in the window.
- A real second window on the same board (see check 2).
- Boards in a backup and after a restore; boards when an environment is copied.
- Linking a board from a note or a task (in the specification, not built). A thumbnail in the list (not built).
- The packaged copy with whiteboards: `scripts/personal/package.mjs` copies `dist/whiteboard`, but the package 2 check was not repeated on a new package.
- Excalidraw keeps links to its own web sites in its help dialog; a click hands them to the system browser, like any other outside link.

## Package P1

### Tests and checks (P1)

| What | Where | How |
|---|---|---|
| Plans and editions, entitlements, the lock's allow-list, the gate, consent storage, the table limit, 7-day validity, one reader of the cloud address | `server/core/personal/personal.test.ts` | `npx vitest run server/core/personal` |
| A real install with a real licence service: suite unchanged; locked until activated (every route); refused activations; Free limits; upgrade and downgrade; Hero and Super Hero; consent per feature; audit; restart; the weekly lapse | `server/core/personal/personal.integration.test.ts` | the same, with `APPBUILDER_TEST_DB` |
| Navigation, modules, Settings sections, Edition page texts | `src/portal/personal/nav.test.ts` | `npx vitest run src/portal` |
| Shell helpers and a real child process over IPC | `desktop/lib.test.ts` | `npx vitest run desktop` |
| The window, in a real Electron, with a licence service of its own | `scripts/exit-check/personal-p1.mjs` | `npm run build`, then `node scripts/exit-check/personal-p1.mjs` (settings in its header; needs `PUPPETEER_CORE` and a sandbox PostgreSQL) |

### Package P1 exit checks: results (21 Nov 2026, Windows 11, Electron 45.4.1 with Node 24.22.3)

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

## Exit checks: an intermittent failure that was the test's own (21 Nov 2026)

About one run in six of `personal-p1.mjs` failed after its restart with "No window on the server's origin": the test attached to the window in the middle of its navigation and kept the old address. The checks now ask the page itself for its address. 14 runs in a row passed afterwards; before, 3 of about 18 failed. This is strong evidence, not proof, that the product was never at fault.
