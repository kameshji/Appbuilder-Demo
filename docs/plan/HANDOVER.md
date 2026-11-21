# Handover (state at version 0.9.0, 21 Nov 2026)

Read first: `docs/plan/master-plan.md` (sections 9 to 16 are the owner's decisions), `docs/plan/p3-spec.md` and `docs/plan/hosting-spec.md` (each ends with its results and what is carried forward), `docs/decisions.md` (D1 to D67), `CHANGELOG.md`, `docs/dev/testing.md`, `docs/internal/security-review-p3.md`.

## Where it stands

- `main` is at version 0.9.0 (schema 15). Phases 0, 1 and 2 are closed. Phase 3 is built. Accounts (ledgers and India GST, package L) is a prototype built on the unsigned `docs/plan/gst-spec-draft.md` by the owner's decision; the owner sends the accountant's corrections later (`docs/plan/ledgers-gst-spec.md`, `docs/dev/ledgers-gst.md`). The owner's goal now: a complete working prototype to show clients and investors, tested on a local server.
- Hosting is one install per organisation on one Linux server (owner's goal: a paid pilot of at most 20 organisations of 20 to 50 people). Built: server options, the read-only gate, the isolation suite, the licence service and seat passes, the fleet tool `abfleet`, a load-test harness. Not done: anything that needs a rented server (H-M, H-N, exit checks 1, 7 and 8 for real).
- Nothing has run on a real phone, against Meta's real API, with a real mail provider or on a rented server. No outside security review.

## How to verify

`npm run typecheck`, `npm run lint`, full `npx vitest run` with `APPBUILDER_TEST_DB` and `APPBUILDER_TEST_MYSQL` (twice), `npm run licences`, `npm run build`, then `node scripts/exit-check/p3.mjs` (runs every Phase 3 and local hosting check and the Phase 2 regression with P0 and P1). CI has three jobs: `test`, `isolation` and `fleet`. All three pass; the `fleet` job (real Ubuntu: systemd units, one OS user per install, Caddy with HTTPS, canary update with rollback, off-machine backups, restore, operator access, delete) passes since 21 Nov 2026 (41 checks passed, 5 skipped as needing a rented server: disk quotas, public DNS and real certificates, reboot, load, mail).

## What remains, in order

1. Owner: rent the Linux server when ready; then run the fleet installer, `abfleet init`, the isolation suite, the pilot load profile and exit checks 1, 7 and 8 there; write H-M (tester on-boarding, incident procedure) and close the hosting phase.
2. Still open from the load test: import speed (about 26 ms a row, per-row rules in the kernel); a Manufacturing dashboard tile the Quality role cannot read. Done in 0.9.0: print workers, sliced imports, table list cache, event-loop delay.
3. Server commands still missing: `rekey` (needs a registry of sealed columns first) and locked SMTP settings by environment.
4. Seen in the click-through (`scripts/exit-check/p3-clickthrough.mjs`), not fixed: the flow designer trigger card can close right after load; kiosk header flashes "All time"; read-only home page still shows Start and Edit buttons; no form-submitted starting point in the new-flow gallery. Accounts, not built: ERP-lite sales invoice as a GST tax invoice, delivery challan fields, year-end closing, several originals per note; backup/restore of the Accounts tables untested; environment copy does not copy the books.
5. Known bugs and unbuilt items: the "Carried forward" list at the end of `docs/plan/p3-spec.md`.
6. The accountant's corrections to Accounts when the owner sends them. Then the master plan's later phases (single sign-on and passkeys, AI agents, documents, sites).

## Needs the owner

Real-device phone test (`docs/dev/phone-test-script.md`); a Meta account; a mail provider; the release signing key and the licence signing key; a lawyer for `docs/launch/tester-terms-draft.md` and the employment contract; an accountant for the GST draft; an outside security review; a decision on D12 (PHP gateway); product name, pricing and entity.

## Appbuilder Personal (branch `claude/personal-edition-1f0fd5` only, not on `main`)

A second product from the same code: a one-person workspace on the user's own computer. Read `docs/plan/personal-spec.md` (features, the Free / Hero / Super Hero licences, architecture, packages P1 to P9 with exit checks, decisions in section 14), `docs/dev/personal.md` (what is built and how it was checked) and decisions D68 to D83.

- Owner's rules (21 Nov 2026): the licence is part of the copy (a signed file in each download; an upgrade is a new download); Free 25 tables, 10 flows, 3 whiteboards; cloud flows 8 and 40; data and processing stay on the device; the licence is checked online at least once a week; not activated means nobody gets in; Free has limits and no cloud; Hero and Super Hero have cloud features through a PHP gateway and differ in cloud amounts, a 10% marketplace discount and updates (life against 2 years); one-time price; PostgreSQL 16 on the device; the agent is bring-your-own-key or Ollama.
- Built and checked: package P5 (the in-app browser: `desktop/browser.mjs`, the Browser page; check with `node scripts/exit-check/personal-p5.mjs`; only a test site on the same computer was loaded, never a real site, and nobody saw the window), package P4 (the clipboard: `server/core/clipboard/`, the shell's clipboard bridge, the Clipboard page; check with `node scripts/exit-check/personal-p4.mjs`; the real system clipboard was never read or written by a test and must be tried by hand), package P3 (whiteboards with Excalidraw as a page and bundle of its own, `dist/whiteboard/`; check with `node scripts/exit-check/personal-p3.mjs`), package P2 (bundled PostgreSQL 16 started and stopped by the shell, first run without a console, the licence stamped into each copy, one person and one environment, a packaged Windows folder from `node scripts/personal/package.mjs --pg <PostgreSQL 16 folder>`; check with `node scripts/exit-check/personal-p2.mjs`, also with `APP_EXE=<packaged exe>`), and package P1 (Electron shell that starts the server on the device, Personal mode with the one-person navigation, activation on the suite's licence client with a 7-day validity, the three editions, Free limits on tables and flows, cloud features refused on the server in Free and until consent in the paid editions). Verify with the usual five commands plus `node scripts/exit-check/personal-p1.mjs` (real Electron and its own licence service; needs `npm run build`, `PUPPETEER_CORE` and a sandbox PostgreSQL in `EXIT_DB_PORT`).
- Not built: the installer, code signing, the updater (P2b), and everything from P6 on (agent, local sync and phone, marketplace, the PHP gateway and every cloud feature). No way to get or buy a licence; no licence service address or signing key in the build, so no install can be activated outside tests.
- Open with the owner: section 14.2 of the spec (the numbers of the Free limits and cloud flows, what happens after a week without a check, updates for Free, how a Free licence is handed out).
- The shared sandbox PostgreSQL in the main checkout (`.sandbox\pgdata`, port 5435) did not start on 21 Nov 2026 ("could not locate a valid checkpoint record" after an unclean stop). It was left untouched. This branch was tested on its own cluster inside the worktree (`.sandbox\pgdata`, port 5436, same role).
- Run the full vitest suite from PowerShell, not Git Bash: one backup test calls `tar`, and Git Bash's `tar` cannot read a `C:\` path.

## Working rules that held up

Agents get exclusive file ownership and never commit; the orchestrator verifies and commits. Tests that create databases need 30 s limits; browser scripts wait for layout to settle and for exact text; no test assumes a fixed number of built-in templates, schedules or routes; always check against the minified production build; never touch ports 5174 or 5433 on the owner's PC.