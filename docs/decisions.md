# Decision log

Why things are the way they are. Newest last. Each entry: decision, why, consequences, status.
Add an entry whenever a choice would surprise a new developer or would be expensive to reverse.

## D1. Own the experience, not Microsoft's artifacts (Nov 2026)
**Decision.** Rebuild the maker experience of Power Apps (formula per property, reactive canvas, metadata-driven tables,
role security, trigger/action flows) as our own product. No Microsoft code, docs text, icons, colours or names.
**Why.** The value for small businesses is the experience; the Microsoft stack is licensed per user and cloud-bound.
**Consequences.** Apps are not compatible with Power Apps (no import/export). Function names are familiar but our own.
**Status.** Active.

## D2. React + TypeScript everywhere, not Flutter (Nov 2026)
**Decision.** Studio, runtime and server are TypeScript; UI is React with shadcn-style components.
**Why.** The formula engine must run in the Studio, the running app, the server and (later) flows; one language means one
engine. The formula editor needs DOM text-editing tooling. Flutter would only win for native-widget mobile apps.
**Consequences.** Desktop and Android packaging will be shells (Tauri / Capacitor) around the same web runtime.
**Status.** Active. Packaging not built yet.

## D3. Own formula engine ("Fx"), Power Fx only as behavioural reference (Nov 2026)
**Decision.** A TypeScript engine with Excel-style syntax and familiar function names, written from documented behaviour.
**Why.** Microsoft's Power Fx is MIT-licensed but C#-only and heavy to embed in a browser and Android WebView.
**Consequences.** Simplifications: no full static type inference, one locale for syntax, `;` chaining only in action
properties, two-argument and multi-pair IfError, enum names shadow variables (Size, Icon, Layout...). 151 built-in functions (see docs/reference/formulas.md),
user-defined functions and named formulas. Behaviour differences must be documented in the formula reference.
**Status.** Active.

## D4. Desktop-first, landscape only (Nov 2026)
**Decision.** Apps are designed at 1920×1080 or 2560×1440 and adapt to any landscape window with anchors and auto-layout
containers. No portrait or phone layouts.
**Why.** Target users run business apps on desktops and laptops.
**Status.** Superseded in part (Nov 2026): phone and tablet design sizes, including portrait, were added for the P2
"supervisor logs production from a phone" exit check (master plan section 5). An app still has one design size; desktop
apps stay landscape and responsive as described here.

## D5. Use existing component libraries behind adapters (Nov 2026)
**Decision.** Controls wrap shadcn/Radix components and other permissive libraries (Recharts, react-day-picker, cmdk,
react-useanimations). Only the control registry imports them.
**Why.** Speed and quality; replaceable later. Only MIT/Apache/BSD dependencies ship in the product.
**Status.** Active. Third-party notices must ship with every release.

## D6. Data and security live on the server (phase 3, Nov 2026)
**Decision.** A local Node server owns data access. It authenticates users (scrypt passwords, HttpOnly session cookie)
and enforces role privileges (RBAC), row filters and own-row scope (RLS) and column access (CLS) on every request.
**Why.** Browser-side rules are a simulation; anything sold to a business must enforce access on the server.
**Consequences.** The browser-only demo mode remains for the hosted demo page and simulates the same rules (not secure).
**Status.** Active. The store the server owns is PostgreSQL since D14 (it was MySQL/MariaDB); the rules themselves are unchanged.

## D7. MySQL is the default store; other sources are connectors (phase 3)
**Decision.** MySQL/MariaDB holds the system tables (`ab_*`) and new user tables. Data files (CSV/XLSX/JSON) and Google
Sheets are connectors behind one interface. SQL is kept portable to MySQL 5.7+/8.x and MariaDB 10.4+.
**Why.** Small-business shared hosting offers MySQL + PHP; the same schema can then be served by a PHP gateway.
**Status.** Superseded by D14 (18 Nov 2026): the system store and the default connection are PostgreSQL; MySQL/MariaDB stays as a
connector for customers' existing databases. The "other sources are connectors" half still holds.

## D8. Data files are copies, device-only, and travel only inside solutions (phase 3)
**Decision.** (Owner's design.) A picked file is copied into `workspace/files`; the original is never modified; one
table per sheet. To take file data online it must be packaged in a solution, and importing offers database tables or
file. "Move to database" converts a file table to a table of the default database (PostgreSQL since D14) keeping its name.
**Status.** Active.

## D9. Optimistic writes from the browser (phase 3)
**Decision.** Patch/Collect/Remove update the screen immediately after client-side pre-validation; the server decides;
refusals roll back and raise an error event.
**Why.** The formula engine is synchronous; making action formulas await the server is a large engine change.
**Consequences.** A step after a refused write (e.g. Navigate after Patch) has already run. Forms wait for the server
before reporting success.
**Status.** Active; awaiting-actions planned.

## D10. Row cap instead of query delegation, for now (phase 3)
**Decision.** Apps load up to 5,000 rows per table and warn when truncated; formulas filter in memory.
**Why.** Pushing formula filters down to the database needs the delegation layer (Query AST from Fx), not built yet.
**Status.** Superseded by D16 (P0 package D, Nov 2026): PostgreSQL tables are queried on the server with paging and exact counts;
only connectors that cannot run queries still work on their first 5,000 rows, and say so.

## D11. Attachment ids start with `att_` (phase 3)
**Decision.** Server and demo mode generate `att_<random>`; cells store the id (or a JSON array of ids).
**Why.** The runtime must recognise attachment cells without schema look-ups in every control.
**Status.** Active.

## D12. Hosted next via a PHP gateway implementing Data API v1 (planned)
**Decision.** For shared hosting, reimplement `/api/v1` in PHP over the same `ab_*` schema instead of running Node.
**Why.** Typical shared hosting has PHP + MySQL and no long-running Node processes.
**Status.** On hold: D14 moved the system store to PostgreSQL, so a gateway would need PostgreSQL hosting or its own schema port.

## D13. One formula engine for browser and server; non-delegable formulas are errors (P0, Nov 2026)
**Decision.** The formula engine (`src/fx`) is shared: the server imports it directly under Node type stripping, so it stays free of
React, the DOM and packages, uses explicit `.ts` imports and erasable TypeScript, and reaches the environment only through `FxHost`.
User-defined functions and named formulas belong to an engine instance (`createEngine`), never to a global active set. Formulas over
data-source tables are translated into Query v2 plans (`src/fx/query`, `docs/dev/query-v2.md`) that must give exactly the engine's
result; a formula over a table that cannot be translated is an **error shown in the Studio**, not a silent result over the rows that
happen to be loaded. Only a collection, or a table known to be fully loaded and small, may be evaluated in the browser (a warning).
**Why.** Million-row tables (P0 exit check 2 and 3) cannot be filtered in the browser, and a partial result looks right while being
wrong. One engine on both sides keeps table events, jobs and pushdown consistent with what makers see in the Studio. Per-instance
user functions remove the cross-app interference that the shared active set had (two app tabs, or two server requests).
**Consequences.** Some formulas that work today over 5,000 cached rows will show an error once package D switches the data layer to
plans (calculations on columns, `Concat` over a whole table, nested lookups); the error names the sub-expression and a rewrite.
Plan semantics (blanks, case, sort ties) are fixed by `query-v2.md` and a parity test; the PostgreSQL side implements them.
Supersedes architecture rule 3 ("the server never imports client code") and, once package D lands, D10.
**Status.** Active (engine sharing and translator); delegation errors visible to makers with package D.

## D14. PostgreSQL is the system database; MySQL/MariaDB is a connector (P0, Nov 2026)
**Decision.** (Owner decision of 18 Nov 2026, `docs/plan/master-plan.md` section 9.) The system store and the default data
connection are PostgreSQL 15+ (we install 17; CI and the sandbox run 16), driver `pg` (MIT). One database per install: schema `ab`
holds install-wide objects (settings, users, sessions, environment registry, licence), and each environment is one schema
`env_<id>` holding its metadata tables and its data tables (today only `env_default`). Requests carry an environment id that the
server resolves to a schema (`server/core/env-context.ts`); every statement uses fully qualified names, never `search_path`, and
pooled connections start with `search_path=pg_catalog,pg_temp`. Caches are keyed by environment. Schema changes and app/solution
imports run as one transaction (units of work, transactional DDL). Types: ids `text` (UUIDv7), timestamps `timestamptz`,
metadata documents `jsonb`, flags `boolean`, currency `numeric(19,4)`. Text conditions lowercase both sides (ICU root collation when
the server has it) and order by code point, matching the in-memory reference exactly. The MySQL connector stays for linking and
creating tables in a customer's MySQL/MariaDB; its tests run against MariaDB (`APPBUILDER_TEST_MYSQL`).
**Why.** Transactional DDL (a failed import or schema change leaves nothing behind), schemas for environments with per-environment
backup (`pg_dump --schema`), `jsonb`, `FOR UPDATE SKIP LOCKED` for the job queue (P0 package G), exact case-insensitive comparison
without collation surprises, and one well-supported database to install on Windows and Linux. The PHP gateway (D12), the only
reason for MySQL as the system store, is on hold.
**Consequences.** No migration path from a MySQL system store (there are no customers); a database with schema versions 1 to 3 is
refused. `scripts/setup-mysql.ps1` is replaced by `scripts/setup-postgres.ps1` and `scripts/setup-postgres.sh`; backups are
`pg_dump`/`pg_restore` (`docs/admin/backup-and-restore.md`). Behaviour differences from the MySQL store: case-insensitive comparison
no longer ignores accents or trailing spaces (`"cafe" <> "café"`, `"a " <> "a"`), text ordering is by code point instead of the
`utf8mb4_unicode_ci` collation, `contains` needs no LIKE escaping. The client's `rowfilter.ts` already follows the reference
(`condition.ts`), so it is in parity with the server again. Supersedes D7 and the MariaDB bundle of the master plan section 3.1.
**Status.** Active (package A of `docs/plan/p0-spec.md`).

## D15. Environments: install administrators, per-environment roles, stable-id solutions (P0, Nov 2026)
**Decision.** (P0 package E, `docs/plan/p0-spec.md`.) An environment is one schema `env_<id>` plus one workspace folder
`workspace/env/<id>/`; at most 5 per install by default (`APPBUILDER_MAX_ENVIRONMENTS`). Every request names its environment in the
`X-Appbuilder-Environment` header (`?env=` on GET links); the server checks it against the session (`ab.environment_access`) and
never trusts it blindly. Without one it uses the user's last environment (`ab.users.last_environment_id`), then Default.
Administration is split in two: the **install administrator** (`ab.users.is_install_admin`: environments, accounts, the
install-level audit `ab.audit`, administrator everywhere) and the **environment administrator** (an Administrator role in that
environment, as before). Holding a role in an environment grants access to it; revoking access removes the roles there; the access
row's `is_env_admin` mirrors the roles (kept in step by the MetaStore). Solution packages carry stable ids (the solution's and its
components'); importing where they exist is an **in-place upgrade** after a plan whose token the administrator confirms, in one
transaction, after a `backup.snapshot()` hook (package J implements it; today it takes no backup and says so). Production
environments can be locked: the router refuses `DESIGN_ROUTES` there, so they change only through solution import or deploy.
Migrations run `ab` in one transaction, then each environment in its own; a failing one is marked failed and does not block the
others.
**Why.** Power Platform's model (users per tenant, security roles per environment, managed solutions moved by ALM) without its
pain points (`docs/research/power-platform/admin-and-environments.md`): no shared free-for-all default, a small fixed number of
environments, one access list, real copies made inside the database, and a plan that shows destructive changes before they happen.
Keeping "environment administrator = Administrator role" kept every existing role, test and UI meaning, and made the 4 to 5
migration lossless (today's administrators become install administrators, so nobody loses a power they had). Upgrades match by id,
not by name, so renaming in a sandbox does not create duplicates in production; app packages stay a copy mechanism for sharing.
**Consequences.** Accounts can only be created and changed by install administrators. `POST /solutions/import` of an existing
solution answers 409 until the plan is confirmed (`asCopy` keeps the old behaviour). Attachment URLs carry `?env=`. Renaming a
table between versions is refused in an upgrade (a problem in the plan). Data files are left alone by upgrades. Copies do not take
users' roles, audit or other systems' secrets. A copied environment shares ids with its source, which is what makes deployment
between them an upgrade.
**Status.** Active.

## D16. Formulas over tables run as Query v2 on the server; the client keeps a query cache (P0 package D, Nov 2026)
**Decision.** In server mode the browser no longer loads tables to filter them. Every table formula goes through `analyze()` (D13);
its plans run as `POST /api/v1/query`, which the PostgreSQL connector executes as one SQL statement per plan with the caller's RBAC
scope, row filters (v1 semantics) and column security inside it, keyset paging (`page.size` <= 500), exact counts, aggregates
(groups <= 5,000), a statement timeout, and calculations on number columns (`+ - * /`, Abs, Round...) translated exactly. The client
caches results by plan (de-duplicated, cancelled when unwanted, overlaid with optimistic writes, refetched after writes with the old
rows kept on screen); controls page (infinite scroll, virtualised rows) and sort / search on the server. A non-delegable formula over
a table with more than 2,000 readable rows is an evaluation error; smaller tables are held whole and evaluated in the browser with a
Studio warning. Connectors without SQL pushdown (MySQL, data files, Google Sheets) answer plans with the reference executor over at
most 5,000 rows and flag `truncated`. Columns can be marked `indexed`; lookup and unique columns and the natural order always are.
**Why.** Exit checks 2 and 3 of P0: a million-row table must be usable, and a wrong partial answer is worse than an error. One
statement per plan keeps security and counts consistent; sort-key comparisons let one index per column serve filter, sort and seek.
**Consequences.** Formulas that read large tables resolve asynchronously (a property shows its previous value while loading; actions
that read large tables run step by step after the earlier writes are saved). Some formulas that worked on the first 5,000 rows are now
errors that name the sub-expression and a rewrite. `WorkspaceState.truncated` only concerns the capped connectors. Demo mode is
unchanged. Parity: 0 mismatches over 870 formulas on PostgreSQL (`docs/dev/query-v2.md` section 15).
**Status.** Active. Supersedes D10.


## D17. Organisation scopes, relationship rules and record sharing compile into the one statement (P0 package F, Nov 2026)
**Decision.** The organisation (departments as a tree, a manager per user, teams with members and an optional environment) is
install-wide in schema `ab`. Table privileges gain the scopes `team`, `manager`, `managerTree`, `department`, `departmentTree`
and a `share` scope; `rowFilter` becomes a small rule AST (compare on a column or a lookup path of at most two hops, `exists` over
a junction table with exactly one `@this` correlation, `any`) with organisation tokens (`@myDepartment`, `@myTeams`,
`@myReportsTree`, `@team:<code>` ...). One pure module, `src/platform/orgsec.ts`, builds the predicate for both the server and demo
mode. Organisation sets and shared row ids are resolved per request (cached 5 s, invalidated on change) into parameter lists;
lookup paths and junctions become `col IN (SELECT key FROM table WHERE ...)` sub-selects of the same connection, inside the one
statement of Query v1, v2, writes and counts. Team-owned rows keep the team id in `owner` (no `ownerType` column): user and team
ids come from disjoint registries, so `own` is unchanged and no data table needs a migration. A share only adds rows for users
whose role already reads (or updates) the table, like Dataverse. Unresolved tokens and invalid rules fail closed.
**Why.** The pilot needs "supervisor sees their line, plant manager the plant" and "teacher sees the students of their sections"
without custom code (master plan section 3.4), and security that search, aggregates and later flows and agents inherit. Lists for
organisation sets keep every connector and the in-memory evaluators working with no new node type; sub-selects keep relationship
rules exact and indexable without materialising per-user tables. A rule AST instead of SQL keeps rules portable (solutions name
tables and codes, not ids) and injection-free.
**Consequences.** Rules cannot cross connections (such a role grants nothing). Very large sets (a share list of 100,000 rows) travel
as one array parameter. Lookup values can only point at rows the user can read. The v2 row filter is no longer wrapped in
`COALESCE` (index use). Measured at 1,000,000 rows: 17-85 ms per scope, 66 ms for a lookup rule, about 0.4 s for a junction rule
(`docs/dev/security-engine.md`). Demo mode stores the organisation and shares in `workspace.yaml`.
**Status.** Active.

## D18. Table events, outbox and job queue in PostgreSQL; one mechanism for business logic (P0 package G, Nov 2026)

**Decision.** Server logic of a table is one mechanism, *table events*, defined per environment: before-events run inside the
write's transaction (SetField, Reject, pushed-down read-only lookups, time budget, ordered), after-events run after commit
through a durable job queue (at least once, idempotency keys, retries, dead letter). Validation rules, formula columns
(computed on write and stored) and rollup columns (recomputed from scratch by jobs, reconciled hourly) are built-in uses of
it. Every data change writes an `ab_outbox` row in the same transaction; a per-table advisory lock makes outbox ids follow
commit order per table. Jobs and schedules live in `ab_jobs` / `ab_schedules` per environment, claimed with
`FOR UPDATE SKIP LOCKED` by a worker inside the server process (LISTEN/NOTIFY plus polling, heartbeat and reaper). Cron is
parsed in-house. Event formulas are Fx evaluated on the server (`createEngine` with event natives); UI functions are refused
at save time.

**Why.** One durable path for "something changed" serves events, rollups, realtime refresh (package H) and flows (Phase 1)
without polling or lost events; PostgreSQL gives transactions, SKIP LOCKED and NOTIFY, so no broker is needed for one PC.
Recomputing rollups under a row lock is correct under concurrency where incremental updates are not.

**Consequences.** Data writes on the default database now always run in a transaction (one more round trip for the outbox
row; a row lock when a table has formula columns or before-events). Attachment files are deleted by a job after commit (fixes
the table-delete issue). Tables on other connections get events and outbox rows, but not atomically with their data.
Indexes of a column marked `indexed` are built in the background with `CREATE INDEX CONCURRENTLY`. Throughput measured at
770-960 jobs/s for trivial jobs. See `docs/dev/events-and-jobs.md`.

## D19. Realtime over one WebSocket per tab, fed by the outbox; ticks, not data; a soft lock instead of co-editing (P0 package H, Nov 2026)

**Decision.** The server keeps a realtime hub in its own process: one WebSocket per browser tab at `/api/v1/live` (library
`ws`, MIT, no other dependency), authenticated by the session cookie, with an Origin requirement as its CSRF guard. Clients
subscribe to topics per environment (`table:<id>`, `user:<me>`, `presence:<scope>`, `env`, `app:<id>`). Table-changed messages
come from package G's committed outbox rows (the outbox id is the sequence) and never carry values: changed column names the
subscriber may see, and row ids only for subscribers who may read every row; everyone else gets a "table changed" tick and
refetches through the secured query path. Forms and saves use optimistic concurrency (`ifModifiedOn`, 409). The Studio gets a
soft edit lock (first editor, take over) instead of co-editing. In-app notifications live in `ab.notifications`, with
per-user settings in `ab.user_settings`. Without a socket, clients refresh every 30 seconds. No SSE or long-poll fallback.

**Why.** One connection serves data refresh, notifications, presence and (P3) chat. Evaluating each subscriber's row filters on
every write would cost a query per subscriber per change; a tick plus a refetch costs one query per affected screen and cannot
leak rows. Feeding the hub from the outbox means pushes never precede the commit and never miss a committed change. Real
co-editing of app definitions needs operational transforms or CRDTs over the whole AppDef; a lock is enough for small teams.

**Consequences.** All realtime state is in one process: no horizontal scaling (as for sessions and caches, see the
architecture limits). A reverse proxy must pass WebSocket upgrades (documented for Caddy and nginx). Measured in the sandbox:
300 sockets, 50 changes a second for 30 s, every message delivered, p95 37 ms, under half a CPU core. A "table changed" tick
tells a reader that something in a table changed and when. See `docs/dev/live.md`.

## D20. Identity basics: our own TOTP and SMTP code, hashed single-use tokens, policy in the database (P0 package I, Nov 2026)
**Decision.** Two-step verification is TOTP (RFC 6238, SHA-1, 6 digits, 30 s, one step of drift) implemented with Node's
`crypto`, plus single-use recovery codes and optional email codes; a used time step is stored so a code works once. Outbound
email uses our own minimal SMTP client (STARTTLS / TLS, AUTH PLAIN / LOGIN), queued as `mail.send` jobs with the message
sealed in the payload and a delivery log without bodies. Every one-time secret (reset links, invitations, email-change
links, pending second steps, email codes, recovery codes, API keys) is stored as SHA-256 only and consumed by one atomic
update. Sign-in policy (MFA requirement, sessions, passwords, lockout) is a JSON setting in `ab.settings`, install-wide with
per-environment MFA rules. Service accounts are `ab.users` rows of kind `service` with roles, so the security engine applies
to API keys unchanged; bearer requests skip the CSRF header and ignore cookies, and reach only the Data API.
**Why.** nodemailer is MIT-0 (not on our licence allow-list); TOTP and SMTP are small, well specified and testable against
RFC vectors and a fake server. Hash-only storage means a database copy contains no usable token. Reusing users and roles
for integrations avoids a second permission system. QR encoding uses `qrcode-generator` (MIT); the SVG is drawn by us.
**Consequences.** Counters for lockouts and rate limits are per process (a restart clears them). Email codes are weaker than
an app and can be turned off. "Forgot password" does its account work after answering, so its answer and timing do not
reveal accounts. Rotation after an MFA change replaces the session token in place (live sockets follow it). Schema
version 7. Single sign-on and passkeys remain P3.5.
**Status.** Accepted, 18 Nov 2026.

## D21. Data model designer: drafts of ops, one-transaction apply through the table routes, explicit relationships, views secured by lineage (P0 package K, Nov 2026)

**Context.** Makers need one diagram of the schema, relationships with defined delete behaviour, schema patterns and
reporting structures (star schema), without a second schema-change path that could drift from the table designer's
rules, and without a way around row and column security.
**Decision.**
- Edits go into a per-user draft; changes are the diff of the draft against the snapshot it started from (ModelOps), so a
  stale draft never reverts someone else's change. Patterns, imports and future data model templates produce the same ops.
- A plan (row counts, destructive items, conversion pre-checks, token) precedes every apply; apply re-plans, takes the
  pre-change backup and runs every op in ONE transaction by calling the existing table and connection route handlers
  in-process, so validation, audit and kernel jobs are those of the table designer.
- Relationships are stored explicitly (`ab_relationships`) with restrict / cascade / set blank, enforced by the
  DataService. Existing lookups were recorded at the upgrade as restrict (required) or set blank (optional), which makes
  the old dangling-id behaviour explicit. Cascade runs with the deleting user's permissions, all or nothing, with events
  and outbox rows; set blank is a system write.
- Reporting views are PostgreSQL views generated only from a registered lineage (one base table, column mapping, fixed
  expressions). Because security is in the application layer, a read of a view applies the base table's row predicate
  (semi-join on id) and hides a view column whose source column is hidden. Summary tables are computed as the system and
  readable only by roles that read every source row.
- The canvas is our own SVG (no diagram library).
**Consequences.** Deleting a parent can now be refused (restrict) where it used to orphan rows; cascades can be refused
for rows the user cannot see. Views over views, and views over other connections, are not supported. Schema version 7
(shared number). Demo mode applies drafts step by step without a transaction; server-only features are explained there.
**Status.** Accepted, 18 Nov 2026.

## D22. Backups: one archive per backup from one database snapshot, verified; pg_dump with a built-in fallback; restore under any schema name (P0 package J, Nov 2026)

**Context.** P0 needs backup, wipe and restore by script (exit check 4), restores of one environment or one table into a
running install, and automatic backups before risky changes. Customers' machines differ: pg_dump may be missing, on no
`PATH`, or older than the server.

**Decision.**
- **One archive file per backup** (`.abbak`, a standard tar): the database part, the environment folders (attachments, data
  files), optionally the key file, and a manifest with versions, row counts and a sha256 per member. Optional passphrase
  encryption of the whole file as a chunked AES-256-GCM container (scrypt), so encrypted archives can still be read in
  parts. Node built-ins only for tar and crypto; one dependency, `pg-copy-streams` (MIT), for COPY.
- **One consistent snapshot**: a REPEATABLE READ transaction whose exported snapshot pg_dump uses (`--snapshot`); counts and
  catalogue come from the same transaction. The built-in exporter (catalogue DDL + `COPY TO STDOUT` per table) runs inside it
  when pg_dump is unusable, and is always available.
- **Restore under any schema name**, from our own SQL execution (pg_restore output with the schema renamed, or DDL from the
  stored catalogue) inside our own transaction, instead of letting pg_restore write to the database: one code path gives
  in place (one transaction), as a new environment, scratch schemas for the restore test and table restores, and the
  install restore CLI; every table's rows are checked against the manifest.
- **Verify every backup** (re-read, checksums, rows counted again) and every archive before it is restored.
- **Catalogue in the database, archives as the source of truth**: `ab.backups` / `ab.backup_ops` (schema version 7,
  shared), rebuilt from manifests found in the folder; never part of a backup. Schedules are built-in job schedules of
  Default synced from the settings; retention is grandfather-father-son as a pure function.
- **Snapshots before risky changes** (solution upgrade in place, environment delete, in-place restore, server schema
  upgrade) through the existing `BackupService.snapshot` hook; a failed one stops the change unless the administrator
  explicitly proceeds (409, field `backup`; `proceedWithoutBackup`).
- **No cloud uploads**: an off-site *folder* with a verified copy, and rclone/restic documented.

**Alternatives considered.** pg_dump directory format per schema (several snapshots, more files; custom format with
`--snapshot` is one file and one instant). Letting pg_restore restore directly (cannot rename schemas, cannot share our
transaction). A zip library (random access is nice, but tar plus an index read from headers is enough and dependency-free).
Encrypting with a stream cipher and one tag at the end (cannot authenticate before plaintext is released, no random
access). WAL archiving / PITR (right for larger installs; out of scope, documented).

**Consequences.** Restoring a pg_dump archive needs `pg_restore` of the same or a newer major version on the restoring
machine (the built-in format needs nothing). The built-in exporter does not copy database functions, triggers or types of
one's own in an environment schema (Appbuilder creates none; warned). A restored environment's pending jobs and events are
cancelled. Sessions and one-time sign-in links are not restored. Measured: 1M rows + 500 MB attachments backed up and
checked in about 8 s with the server's memory growing by about 10 MB.
**Status.** Accepted, 18 Nov 2026.

## D23. Core data model: system tables per environment, views for what the platform already stores, a polymorphic "regarding" rule compiled into SQL, gap-free numbers by row lock (P0 package N, Nov 2026)

**Context.** Every business app needs people, comments, tasks, files, notifications and reference data (currencies,
Indian states and GST codes, units, numbering). Building them per app duplicates data and, worse, security: a comment
table per app either leaks the existence of records or needs a role per table. The platform already stores users,
organisation, roles, shares, notifications and logs in its own tables.

**Decision.**
- **Fixed system tables in every environment** (stable ids `sys_*`, `TableDef.system`), provisioned idempotently at
  every start inside the migration transaction, not as a numbered migration step (schema version 7 is shared).
- **Projections, not copies**: what the platform already stores (users, departments, teams, roles, shares,
  notifications, audit, sign-in log, jobs, event runs) is a PostgreSQL VIEW selecting only safe columns, read-only. No
  synchronisation, nothing to drift.
- **One polymorphic link** (`regardingTable`, `regardingId`) on every collaboration and files table, and **one rule**: a
  row is readable iff its record is. Compiled as `IN (fully readable tables) OR` one correlated `EXISTS` per table with a
  row predicate in the same store; nothing for other stores (fail closed). Built-in policies instead of roles for all
  system tables. Writes about an unreadable record are answered like a missing record.
- **NextNumber by `SELECT ... FOR UPDATE` of the sequence row inside the save's transaction**: gap-free and unique; writers
  of one sequence serialise. Chosen over PostgreSQL sequences (gaps on rollback; GST numbering wants none).
- **Formula table functions are macros** over the system tables (`Comments(r)` is a `Filter`), so they delegate with no
  new query machinery; lookup paths (`createdBy.FullName`) became a Query v2 `via` node with the target's own security.
- The common business model is an **optional solution package**, not provisioned: most apps do not want Accounts.
- Reference data from **CLDR** (Node's ICU, generated once, no runtime dependency) and the GST state code list of a state
  tax department, checked by hand; seeded once per table (markers), then owned by the administrator.

**Alternatives considered.** One comments table per user table (N tables, N role rows, no cross-record inbox). Copying
users into each environment (drift, two sources of truth). A `regarding` check in application code after the query
(breaks counts, aggregates, paging and search). Row-level security policies in PostgreSQL (our security is in the
application layer; would need per-request roles). PostgreSQL sequences for NextNumber (gaps).

**Consequences.** Reads of collaboration tables by users with row-level access on many tables carry a predicate with one
branch per table: measured on 1M collaboration rows over 50 tables, a record's timeline 25 ms, My tasks 89 ms, an
unfiltered count over everything visible 0.6 s; it needed exact comparison of the link columns and **`jit=off`** on
every connection (JIT compile of the large expression took ~22 s). Makers' tables named like a system table keep the
name; the system table becomes `Sys<Name>`. System tables never travel in solutions; their custom columns do.
Collaboration about rows of a linked MySQL table or a data file is not readable by people with row-level access to that table (fail closed).
**Status.** Accepted, 18 Nov 2026.


## D24. Phase close: "UI components", system-computed columns, a schedule policy per job type, an outbound host policy, jit=off kept (P0 package M, Nov 2026)

**Decision.** (1) User-facing text says "UI components" instead of "controls"; code identifiers (`src/controls`,
`ControlType`), routes and the formula language keep the old word; `scripts/naming.test.ts` keeps it that way and
`docs/reference/controls.md` is a redirect stub to `ui-components.md`. (2) Formula columns and rollups are computed by the
system and their values are as visible as the column itself, also when they summarise rows or columns the reader cannot
see; the editors warn the maker, who limits the column with column security when that matters. (3) Every job type
declares who may schedule it: `custom` (environment administrators), `install` (install administrators change, run and
delete its schedules), or built-in only. (4) Outbound connections (database connections, SMTP) never go to link-local,
metadata, unspecified or multicast addresses; loopback and private networks stay allowed (on-premises), and
`APPBUILDER_OUTBOUND_PRIVATE=deny` refuses them too. (5) `jit=off` stays on every pooled connection. (6) Directory
visibility is an environment setting applied in the Users system table's predicate, so every picker built on it follows.
**Why.** (1) master plan 11.1. (2) Computing totals per reader would make rollups as expensive as the queries they save,
and differ per person; a visible, documented rule with a warning is honest and cheap. (3) The schedule API accepted any
job type from any environment administrator (security review finding 1). (4) An administrator account should not become
a way to read cloud credentials; blocking private networks would break the on-premises installs this product is for.
(5) Measured: the collaboration predicate takes 42 s with JIT and 0.5 s without; aggregates are neutral (docs/dev/schema.md).
(6) One predicate is the only way pickers, @mentions and the share dialog cannot drift apart.
**Consequences.** Admins see a rollup warning they must act on; DNS rebinding between the outbound check and a database
driver's connection is a documented residual risk; a test-only or new job type must declare `schedule` to be schedulable.
**Status.** Accepted, 18 Nov 2026.

## D25. Installers and updates: scripts plus a signed release ZIP, WinSW and systemd, Caddy for HTTPS, an updater that rolls back code but not data (P0 package L, Nov 2026)

**Context.** Exit check 5: one script installs Appbuilder on a Windows PC in under an hour, PostgreSQL included, HTTPS
optional; the same for a Linux server. Customers are small factories, often with poor connectivity and no IT staff.

**Decision.**
1. **Release = a ZIP of the server's TypeScript sources** (only what `server/main.ts` imports), the built web app and
   production `node_modules`, run by Node's type stripping: no compiled server, so tests run against exactly the shipped
   code. Reproducible (fixed order, modes and timestamps; own deterministic ZIP writer). `SHA256SUMS` over every file.
2. **Signing: Ed25519 over `SHA256SUMS`**, private key outside the repository (encrypted PKCS#8), public keys committed in
   `scripts/release/release-keys.json` and copied into each release. The updater trusts the keys of the **installed**
   release only. No revocation and no phone-home; rotation by overlapping keys.
3. **Installers are scripts** (PowerShell 5.1-compatible, bash), not MSI/deb packages: readable, idempotent (re-run =
   repair), `-WhatIf`/`--dry-run`, offline bundles from one pinned manifest (https, checksums, licences).
4. **Windows service via WinSW 2.12 (MIT)** under a virtual account (`NT SERVICE\Appbuilder`): `sc.exe` alone cannot run
   node.exe (not a service program); NSSM is unmaintained since 2017; Servy is newer and less proven. PostgreSQL from the EDB
   binaries ZIP with `initdb` + `pg_ctl register` under its own virtual account (no GUI installer, no `postgres` OS user).
   Linux: systemd with sandboxing options; PostgreSQL 17 from PGDG (22.04's own is 14).
5. **The database password is generated by the installer** and handed to the server's own `seed-config` on standard input,
   which seals it into `server.json` like the setup screen; PostgreSQL gets only a SCRAM verifier. The wizard then only
   creates the administrator. Windows keeps the PostgreSQL superuser password DPAPI-protected (machine scope) in an
   Administrators-only folder so a re-run can repair the role.
6. **HTTPS by Caddy (Apache-2.0) in front**, Appbuilder stays on 127.0.0.1: LAN with Caddy's own CA (clients trust it once),
   or a domain with automatic certificates. The firewall is opened only on request. Setup routes refuse proxied requests.
7. **Updater**: stage next to the app, verify, stop, rename `app` -> `app.previous`, start, health check, and **roll the
   code back automatically** on failure; **never restore the database automatically** (it would discard data written after
   the migration, and the failure may not be the database's): the pre-migration backup and command are printed.
8. **Admin console > Updates stages but does not apply**: the service account cannot write its program folder, so a stolen
   administrator session cannot replace server code; an administrator runs `appbuilder update --staged` on the machine.
9. **Health**: one public endpoint with three words; details only for install administrators. File log as JSON lines
   rotated by size inside the workspace; diagnostics bundles redact secrets by pattern and by key name (tested).

**Alternatives considered.** MSI (WiX/Inno Setup) and .deb packages (more tooling, less transparent, signing certificates
cost money; later). Docker (Docker Desktop licensing and WSL2 on office PCs). nginx (manual certificates). Automatic
database rollback (data loss). Updates from the web page by a privileged helper service (a second privileged component to
secure).

**Consequences.** The Windows installer is unverified on real Windows until its first run (checklist in
docs/dev/release-process.md). Installs need Node.js 22.18+ (bundled). EDB and WinSW publish no checksums: the pinned hashes
are of the files we downloaded. Releases are unsigned until the vendor generates a key.

**Status.** Accepted, 18 Nov 2026.

## D26. Connector actions: one framework with schemas, per-connection protection and grants; an own outbound HTTP client with pinned addresses; notifications through one entry point with channels; reports computed per recipient (P1 package D, Nov 2026)

**Context.** Phase 1 needs flows and table events to call other systems (REST APIs, email) and to receive calls
(webhooks), notifications by email, and scheduled reports (exit check 4). Makers configure these, so the platform must not
become an open proxy, a way around row and column security, or a place where secrets leak.

**Decision.**
1. **Actions are data**: an action has an id, JSON Schemas for inputs and outputs, `idempotent`, `sideEffect` and a time
   limit. Built-in actions come from compiled providers (`http`, `email`); custom actions of an HTTP connection are stored
   rows (`ab_custom_actions`) made by a form or an OpenAPI 3 import, and travel in solutions without secrets. A small JSON
   Schema subset validator of our own (no `new Function`, patterns checked for nested repetition) instead of ajv.
2. **`services.actions.run` is the only way out**: schema validation, input and output caps, circuit breaker, rate limit and
   concurrency cap per connection (in memory, one process: D19), an idempotency store (key -> result for 24 h) for
   non-idempotent external actions, redaction of every secret value (and its URL-encoded and base64 forms) from outputs and
   errors, and one activity row per call without inputs, outputs or secrets.
3. **"Use" and "manage" grants per connection** (roles or people), separate from editing the connection (administrators).
   Attaching a connection to an event or a flow needs "use" at save time; running does not re-check the runner, so an end
   user's change can trigger an action they could not call themselves, which is the point of attaching. Deny by default:
   only administrators use a new connection.
4. **Own outbound HTTP client** (node:http/https) instead of fetch: every hop is checked against the connection's host
   allow-list (required, `*` refused) and the address policy; the resolved address is pinned per connection and host for
   60 s and the socket connects to it through a `lookup` hook, so DNS rebinding between check and connect is impossible;
   private networks need a per-connection opt-in; https -> http redirects refused; sensitive headers dropped across hosts;
   response size enforced also after decompression; TLS verification on by default.
5. **OAuth 2.0 client credentials only**; the authorization-code flow (per-user consent, refresh tokens per user) is
   deferred: it needs per-user connections and a redirect endpoint.
6. **Webhooks in**: a 32-byte path token (hash stored) plus a required-by-default HMAC-SHA256 signature over
   `"<t>.<body>"` with a timestamp tolerance and a replay table; the route reads the body only after the token check;
   CSRF-exempt by an explicit route flag, never for cookie routes.
7. **Notifications keep one entry point** (`notify`); a delivery module decides channels per kind (administrator default,
   optional lock, user choice), holds email in quiet hours, folds overflow and digests into one email, and logs a readable
   reason for every decision. Unsubscribe links are HMAC-signed (key derived from the secret key), work without signing in,
   and support RFC 8058 one-click.
8. **Reports run as each recipient** by default (one query per recipient), so security applies per person; a service
   account is an administrator's explicit, audited and warned choice.

**Alternatives considered.** fetch with a custom dispatcher (undici is not a declared dependency; redirects and pinning are
harder to control). Re-checking "use" at run time against the runner (would make attached connections useless for flows
triggered by end users). Rendering reports once and filtering per recipient (re-implements security outside the engine).
Inbound mail to detect bounces (no inbound mail in Phase 1).

**Consequences.** Breaker, rate and pin state reset on restart and are not shared between processes. The idempotency store
cannot make a call that crashed mid-way exactly-once: a key stuck "running" for twice the time limit is taken over (the
remote may then see the call twice; HTTP actions pass the key as `Idempotency-Key`). Bounces are not detected; the
suppression list is manual. No raw SQL actions for MySQL/PostgreSQL connections in this phase.

**Status.** Accepted, 19 Nov 2026.

## D27. Flows: one step per job, state in the database, waits as rows; identity per flow; flows in solutions arrive off (P1 package A, Nov 2026)

**Context.** Flows must survive restarts in the middle of a week-long approval, never lose or duplicate a step that changes
data, keep a restricted user from doing more through a flow than by hand, and travel between environments. Phase 0 gave us
the outbox (no lost change), the job queue (at least once, heartbeat and reaper) and server-side formulas.

**Decision.**
1. **The engine is a state machine over rows**, not an in-memory interpreter: `ab_flow_runs`, one `ab_flow_steps` row per
   step execution (primary key run + step path), `ab_flow_waits` for suspended steps. Each step is its own job
   (`flow.advance` advances one container by one step, deciding again from the rows); its result and the next job commit
   together. Internal and default-database data steps are exactly once (same transaction as their effect); external calls
   are at least once with the idempotency key `<run>:<step path>`, recorded before and after. Waits cost nothing; a sweeper
   on the worker tick resumes them by an injectable clock (time-travel tests).
2. **Containers by path** (`/check.then`, `/each#3`) so parallel loop iterations advance independently and a crash repairs
   itself by re-running the same job; siblings run in order and `runAfter` may only name earlier siblings (no cycles).
3. **Table triggers inside the outbox dispatcher's transaction** (`kernel.addDispatcher`): one run per change and row by a
   unique trigger key; the condition is evaluated there on the after-image. Schedules reuse `ab_schedules` (one row per
   enabled flow). Loop protection by the work context's chain: a flow's own changes do not trigger it by default.
4. **Identity per flow** (owner, triggering user, service account): every data step goes through the DataService as that
   identity. Save time checks only what the saver attaches (connections, run-as); data rights are enforced at run time.
   Service accounts and changes of identity are for administrators, confirmed and audited; a disabled owner suspends the
   flow (never silently disabled for failures).
5. **ALM**: flows are solution components; new ones arrive off; connection references are mapped in the plan; service-account
   flows need an administrator's confirmation; restores cancel in-flight runs instead of re-arming them.

**Alternatives.** An interpreter holding a run in memory and checkpointing (fewer jobs, faster; but a crash replays from the
last checkpoint and needs its own leases); one job per run (simpler; but a week-long wait would hold a job or need the same
wait table anyway). Steps as table events (reuse; but no waits, no history per step).

**Consequences.** About 20 runs/s and 120 steps/s of a 6-step flow on one process (a step is a job with its own
transaction). Per-record ordering is per dispatcher. In-app notifications have no idempotency key, so a notify step is at
least once. `Flow.Run` is offered as `RunFlow(...)` (no dotted function names in the formula language).

**Status.** Accepted, 19 Nov 2026.


## D28. Flow designer: the definition is the model; own HTML/SVG canvas; a server-side draft per flow; formulas checked by the server (P1 package B, Nov 2026)

**Context.** Exit check 2 asks for a flow built by clicking only. Makers need Power Automate's ease without its traps: no
JSON, but nothing lost when the runtime grows new options; typed help for formulas; safe testing; changes that do not hit
running flows until they are ready. The runtime (D27) already validates a definition with step id and field per problem.

**Decision.**
1. **The flow definition itself is the designer's model.** Edits are pure functions on the version document that copy
   only what they change; step lists are addressed by slots (container id + list key). A canvas tree is derived for
   drawing and converts back losslessly (tested for every step kind with unknown fields). Unknown step kinds are drawn
   and edited as JSON. No intermediate graph format to keep in sync.
2. **Own canvas, no library**: HTML cards (focusable, keyboard, screen readers) and SVG connectors in one transformed
   layer, a measured top-down layout with containers as regions and lanes side by side; pan, zoom and minimap as in the
   data model designer. Insertion points are real buttons; moves drop on them.
3. **A draft per flow on the server** (`ab_flows.draft`, additive columns), saved as you edit, not validated; **Publish**
   saves a version (validated) and clears it. Running flows use only published versions. One draft per flow, guarded by the
   Studio's soft edit lock, instead of per-user drafts.
4. **Formulas are checked by the server's validator** (`POST /flows/validate`, debounced), so the messages and the
   delegation rules are exactly the runtime's; the browser adds suggestions, typed dynamic content and a syntax check. Plain
   values (text with dynamic content, numbers, dates, choices, lookups) compile to formulas (interpolated strings for text).
5. **Templates are definitions** with `{{param}}` placeholders, validated by a test against the server validator.
6. **Approvals' form is package C's component**, found at build time (`import.meta.glob`), with a placeholder without it.

**Alternatives.** A graph library (React Flow and the like: free layout, but layout of nested containers and keyboard
access are ours anyway, and a dependency); a separate designer model translated to and from the definition (drift, lost
fields); drafts as unvalidated versions in `ab_flow_versions` (the version list would mix drafts and published versions,
and ALM compares the current version); a browser-side formula checker (a second implementation of the server's rules).

**Consequences.** Validation is a server round trip (about 0.5 s after typing stops). A draft can hold problems; publishing
cannot. Two makers cannot edit one flow at the same time (take over instead). The webhook trigger's management (create,
rotate, revoke, the secret shown once) is now in the designer.

**Status.** Accepted, 19 Nov 2026.

## D29. Approvals: requests as rows with one locked transaction per change; routing by references resolved per stage; email answers through a confirmation page (P1 package C, Nov 2026)

**Context.** Exit checks 1 and 3: approvals from flows and apps, answered in the app, from the bell and by email, with
delegation and escalation, surviving restarts. Approvers are often on phones and away from desks; approval emails are
opened by mail scanners; approvers must see what they approve without seeing records they may not read.

**Decision.**
1. **State in eight environment tables**, changed only by the approvals service, each change in one transaction with the
   request row locked; the flow's resume job and the notification jobs are enqueued in that transaction (exactly-once
   resume, notifications after commit). Decisions are immutable. The core data model shows the tables as read-only views
   (group Approvals) with a built-in policy, so formulas (`Approvals`, `MyApprovals`) delegate like any table.
2. **Approvers are text references** (`role:`, `team:`, `department:`, `manager`, `manager-chain...`, emails), planned into
   stages when the request is made and resolved into people when a stage starts; the rules every stage follows
   (self-approval, separation of duties, fallback, delegation) are one pure function with unit tests, and each decision
   is written to the history with its reason. A request keeps a copy of its definition.
3. **Visibility is one rule** used by the system-table policy and the service; "Approvals: view" is a role list stored
   on the requests table's definition so the security engine needs no new lookup. An approver who cannot read the record
   sees only what the requester declared (details and fields); the record is always read as the viewer.
4. **Email links never decide.** A signed token in the URL fragment opens a confirmation page; the answer is a POST with a
   session and the CSRF header; links are single use, expiring, bound to one person and one assignment.
5. **Time follows the flow clock**; the sweep (reminders, escalation, delegations) runs on worker rounds.

**Alternatives.** Approve on GET with a one-time token (scanners and previews approve by accident); per-request
workflow inside the flow engine (approvals from apps and the API would need flows); resolving everyone up front (people
change jobs during long sequential approvals); storing approvals as ordinary tables written through the data service
(immutability and the rule would need hooks everywhere).

**Consequences.** One due date per request (not per stage); answering by reply is not supported; department heads are
inferred from reporting lines. Restores keep open requests but cut their link to the (cancelled) flow run.

**Status.** Accepted, 19 Nov 2026.

## D30. Phase 1 close: guards for formulas on the server, child flows by run rights, resubmit from top-level steps only, health alerts as notifications (P1 package E, Nov 2026)

**Context.** The phase close re-checked everything Phase 1 added (docs/internal/security-review-p1.md) and closed nine
gaps. Some fixes are rules worth recording.

**Decision.**
1. **Formulas evaluated on the server** (flows, table events, reports share one process) refuse regular expressions that
   repeat a group which itself repeats, and stop one evaluation after 30 s or about 50 MB of text / 3 million rows built.
   The browser keeps no such limits (one user's tab).
2. **Child flows need run rights**: the person saving, the flow's owner, and at run time the run-as identity must be
   allowed to run the child by hand (owner, administrators, granted roles). A flow is otherwise a way to borrow another
   flow's identity.
3. **"Run again from this step"** for a completed step of a finished run is offered for top-level steps only; earlier
   steps' stored results are reused as they were. Rebuilding the state of a half-run condition, loop or scope is not
   reliable enough to offer.
4. **Health alerts are notifications** of the kind "Server health" to install administrators (emailed right away by
   default), so the person's channels, quiet hours, digests and the delivery log apply; the heartbeat is a plain GET
   through the outbound policy to an address the administrator chose.
5. **SMTP OAuth 2.0** is implemented without a dependency (form POST to the token endpoint through the outbound policy,
   AUTH XOAUTH2); refresh tokens rotated by the provider are stored.
6. Approval **per-stage due dates** re-arm the request's due date and escalation when the stage starts (one escalation
   action per policy).

**Alternatives.** Running formulas in worker threads with a hard timeout (a much larger change; the guards cover the
practical cases); a regex engine with linear time (a new dependency); letting any flow call any manual flow (the
pre-close behaviour); per-stage escalation actions (more UI and routing for a rare need).

**Consequences.** A maker pattern such as `(a+)+` works in an app but fails in a flow, with a message saying why. A
maker's flow cannot call an administrator's flow unless that flow is granted to the maker's role.

**Status.** Accepted, 19 Nov 2026.

## D31. Recycle bin: deleted rows stay in place, one live-row predicate, one undo batch per delete, restore opt-in for events (P1, Nov 2026)

**Context.** Deleting a row was final. People delete by mistake; a delete also cascades, clears links and removes
comments, tags, follows and shares. Design: `docs/dev/recycle-bin.md` (with its deviations).

**Decision.**
1. Tables of the default database can keep deleted rows for N days (new tables 30, existing tables off; 1 to 3,650).
   Rows **stay in their table** with `deletedOn`, `deletedBy`, `deleteBatch` (never shown as columns).
2. The **live-row predicate lives in exactly one place** (the PostgreSQL builder's `buildWhere` / `liveRowsSql`), so
   system reads, administrators, counts, updates, rollups, exports and timelines all leave deleted rows out; a test fails
   on raw SQL against such tables that was not reviewed. Indexes become **partial** (live rows) under the same names, with
   expression statistics.
3. **One undo batch per delete**: the rows (own and cascaded), cleared set-blank links and collaboration rows, so Undo,
   the Deleted view, `DeletedRows(Table)` and `Restore(row or batch)` put back exactly that operation. Restore checks the
   permission again (delete and see), unique values and parents.
4. **Restore is opt-in** for table events and flow triggers (`restore` operation); an hourly job purges expired batches;
   administrators may delete for good. Other connections keep the hard delete.

**Alternatives.** A separate archive table per table (copies, schema drift, foreign keys); the predicate in the security
engine (system reads and administrators would bypass it); restoring by row only (cascades and links not undone).

**Consequences.** Unique values are free while a row is deleted and checked on restore; turning the bin on for a large
table rebuilds its indexes (1,000,000 rows: 17 s); deleted rows take space until purged.

**Status.** Accepted, 19 Nov 2026.


## D32. Phone = installable web app with an encrypted, session-keyed offline outbox (P2 package A, Nov 2026)

**Decision.** Phone apps are the same web app, installable through server-generated manifests and a service worker that caches only the application shell and never API data (navigations to `/api/` always go to the server). Offline entry is opt-in per app: creates, updates and uploads go to an ordered IndexedDB outbox encrypted with AES-GCM under a key the server derives per user, device and epoch; the browser holds the key in memory and sessionStorage only; a wipe raises the epoch. Replay is exactly once through `Idempotency-Key`; conflicts use the row version; server rules always win. Barcode scanning uses the browser's reader where present and our own 1D decoder otherwise.

**Consequences.** No cold-start offline; no offline deletes, approvals or flows; QR codes need a browser with a built-in reader. Details: `docs/dev/phone.md`.

## D33. Print templates: own block model and layout engine on pdfkit/fontkit, generation as the caller (P2 package B, Nov 2026)

**Decision.** Templates are a fixed block model, not HTML/CSS; our own engine lays them out and pdfkit writes the PDF; shaping is fontkit's, verified identical to HarfBuzz on Devanagari test strings; fonts are bundled Noto Sans and Noto Sans Devanagari (SIL OFL, accepted for fonts only). Generation reads as the caller (person, flow identity, report recipient); hidden columns print blank with a warning. Word output uses the free docxtemplater core; there is no .docx-to-PDF conversion. No headless browser in the install.

**Consequences.** Layout is limited to the block catalogue; other scripts need more fonts; PDF charts duplicate the dashboard renderer until an SVG-to-PDF step exists. Details: `docs/dev/pdf.md`.

## D34. Dashboards: one chart geometry, tiles as Query v2 aggregate plans run as the viewer (P2 package C, Nov 2026)

**Decision.** One pure-TypeScript chart geometry serves the screen and standalone SVG. Each tile is one or more Query v2 aggregate plans run as the viewer through a per-dashboard batch endpoint; comparisons, targets and computed measures are extra plans plus arithmetic over aggregated rows, never a second security model. Results are cached for 20 seconds per user, keyed by the viewer's row predicate and visible columns, and dropped on table change.

**Consequences.** A sharing change on a single row can take up to 20 seconds to show on a dashboard. Details: `docs/dev/dashboards.md`.

## D35. Tile editor: the state is the stored tile, not a form model (P2 wave 1 gaps, Nov 2026)

**Decision.** The visual tile editor (`src/portal/dashboards/TileEditor.tsx`, logic in `src/dashboards/editor.ts`) edits the draft `TileDef` directly. Each operation copies what it does not change, so fields without a screen survive editing. Conditions and calculations get a form only when converting it back gives the identical JSON; otherwise they are shown in words and kept until the maker replaces them. The preview reuses the viewer's batch path, so the maker sees what viewers get, under the maker's own access.

**Consequences.** Row calculations, nested conditions and multi-operator calculations cannot be edited visually yet. Details: `docs/dev/dashboards.md`.

## D36. PDF charts convert the dashboard renderer's SVG; the converter is closed (P2 wave 1 gaps, Nov 2026)

**Decision.** The print engine has no chart renderer of its own. It calls `renderChartSvg` and `server/core/print/svgops.ts` converts exactly the SVG subset that function emits into the engine's vector operations, throwing on anything else, so a change to the dashboard renderer fails tests instead of vanishing from PDFs. Text is laid out with the bundled Noto fonts and fontkit shaping. This supersedes the "duplication" consequence of D33.

**Consequences.** Offering more chart kinds to makers is a change to the template model (`src/platform/print.ts`), not the engine. Details: `docs/dev/pdf.md`.

## D37. Refused uploads are drained briefly, not dropped; pg_restore output is read with either line ending (Windows baseline, Nov 2026)

**Decision.** After a 413 the router discards the rest of the upload for at most 5 s or 64 MB and sends no `Connection: close` (Node destroys the socket itself when that header is sent, which resets the connection before the client reads the answer). The backup readers drop a CR before the LF. Both were found by the first full test run on Windows.

**Consequences.** A refused upload holds its connection for up to 5 s. Details: `docs/dev/data-api.md`.

## D38. Dashboard view tokens run as a fixed, explicitly chosen account; the server compiles their queries (P2 wave 1 gaps, Nov 2026)

**Decision.** A kiosk token is bound at creation to one dashboard and one "view as" account: the creator, or a service account an administrator chooses (audited). Every request re-checks the token, the account's status and access, and that the account can still open the dashboard. The server compiles the tiles from the stored definition and runs them with that account's row and column security; the request may only choose a validated range, the dashboard's own filter values and an allowed cross-filter. Rejected: tokens with their own permissions (silent widening) and client plans checked against compiled ones (one bug from a general query API). The token travels in the URL fragment and an `Authorization: Bearer` header, is stored as a SHA-256 hash, and never travels in solutions or copies.

**Consequences.** Whoever holds a token sees what the account sees; an in-place restore brings back tokens revoked after the backup. Details: `docs/dev/dashboards.md`.

## D39. Offline tables reuse the read path; drafts live in the sealed store (P2 wave 1 gaps, Nov 2026)

**Decision.** Rows of tables marked "available offline" are downloaded with the normal Query v2 endpoint as the signed-in user (security exactly as online, no server change) and answered offline by the reference executor. They are capped (2,000 by default, 10,000 at most) inside the existing 25 MB encrypted budget, which was not raised: phones evict storage and a larger cache exposes more on a stolen unlocked phone. Form drafts use the same per-user sealed store, never localStorage, and an Edit draft keeps its original version so a changed record goes through the existing conflict panel.

**Consequences.** Cold-start offline and a QR fallback decoder stay out, pending owner decisions. Details: `docs/dev/phone.md`.

## D40. Pinned tiles are a per-user setting; the kiosk page runs before the platform starts (P2 wave 1 gaps, Nov 2026)

**Decision.** Pins are ids only in `ab.user_settings` under `dashboard-pins:<environment>` (no table; schema stays 12) and are computed in the browser as the viewer through the normal batch endpoint. A pin the person can no longer open says nothing about its dashboard; a new pin must be openable. The kiosk page is mounted by `App.tsx` before `platform.init()`, so it never reads or uses the browser's session; it makes only the two token routes' requests with `credentials: 'omit'` and a Bearer header, and keeps the token in the URL fragment. Rejected: the kiosk inside the shell with the platform's fetch wrapper, which sends the session cookie and the CSRF header.

**Consequences.** The token is readable in the kiosk browser's address bar and history; a reverse proxy that logs `Authorization` headers would capture it. The snapshot screen copies the reports' schedule and recipient fields instead of sharing one component (to be extracted). Details: `docs/dev/dashboards.md`.

## D41. Auto apps are generated once into an ordinary app (P2 package D, Nov 2026)

**Decision.** The generator (`src/autoapp`, pure shared code) writes an ordinary `AppDef`: no link back and no regeneration in place, so generating again creates a new app. Every generated formula is tested by translating it with the query translator against generated table shapes. It uses only UI components and runtime behaviour that exist, so their limits (lookup picker, lookup labels in lists, fixed colours) are shown as issues in the dialog, not worked around. Start with data uses the same generator.

**Consequences.** Auto apps on tables with large lookup targets need a searchable lookup in the Form. Details: `docs/dev/auto-apps.md`.

## D42. Templates: slot tokens rewritten by the formula parser; Linked installs are solutions; integrity by a manifest of hashes (P2 package D, Nov 2026)

**Decision.** Templates are JSON packages whose formulas name data only through slot tokens, rewritten through the formula parser at binding. Copy installs create tables through the data model plan path, then the app, roles, rules and SAMPLE rows, in one unit of work; Linked installs are in-memory solutions with stable ids, so upgrades reuse the solution upgrade plan. Built-in integrity is a manifest of canonical-JSON SHA-256 digests shipped in (and signed with) the release; per-template Ed25519 signatures are reserved for an online catalogue. UI component and screen templates are inserted by the Studio as an undo step, so Linked is not offered for them.

**Consequences.** Integrity does not protect against someone who can write to the install folder, and means little while releases are unsigned (no release key yet). Details: `docs/dev/templates.md`.

## D43. WhatsApp: a fixed provider address, one send path that checks opt-in, no data in environment copies (P2 package E, Nov 2026)

**Decision.** Meta's Cloud API through the connector actions framework with a fixed address (no address setting; the HTTP connector refuses Meta's host). The opt-in check lives in the one send path on the server and also covers session replies. Numbers are stored in plain E.164 for exact matching and masked outside the admin pages; message text is not stored. Environment copies take no WhatsApp data and no secrets. The webhook answers repeated signatures with 200; a STOP always applies, a START only when newer than the current record. SMS is deferred.

**Consequences.** The fake Graph API is modelled on Meta's documentation; nothing was recorded from a real account, so the points listed in `docs/dev/whatsapp.md` stay unverified. A maker with "use" can record an opt-in (attributed, not prevented). Details: `docs/dev/whatsapp.md`.

## D44. Camera QR fallback: jsQR (P2, owner decision 20 Nov 2026)

**Decision.** jsQR 1.4.0 (Apache-2.0, pure JavaScript, no dependencies) is the one production dependency added. It runs on the main thread on the same frames as the 1D decoder, with a time budget that skips frames after a slow decode, under the current CSP (no WASM, no worker). Data Matrix stays unsupported on browsers without `BarcodeDetector`.

**Consequences.** About +130 kB in the single-file build. Verified with generated images and Chrome's fake camera only; a real iPhone is not tested. Details: `docs/dev/phone.md`.

## D45. Owner decisions of 20 Nov 2026: several organisations, online licence verification, no scope cut

**Decision.** Recorded in `docs/plan/master-plan.md` section 12: customers are several small organisations (hosted with recurring payment, or on-site with a one-time payment); licences are verified online (supersedes the offline licence file); no cold-start offline on phones; summary-table use and the pivot table are deferred; the full phase order stands. How to host several organisations is proposed, not decided, in `docs/plan/hosting-and-licensing.md`.

**Consequences.** The product is not multi-tenant today; hosting many organisations needs either a fleet of installs or a kernel change.

## D46. Owner decisions of 20 Nov 2026 (later): true multi-tenancy for the cloud, lifetime on-premises licence, 3 days of grace

**Decision.** The cloud product is to be truly multi-tenant (supersedes the fleet-of-installs proposal); on-premises stays one organisation per install under a lifetime licence; licences are verified online with 3 days of grace; hosted testers may start before an outside security review (risk accepted by the owner). Recorded in `docs/plan/master-plan.md` section 13; outline in `docs/plan/hosting-and-licensing.md`.

**Consequences.** Multi-tenancy is a new, unspecified phase that changes the kernel (tenant above environments, tenant resolution before the session, per-tenant caches, limits, secrets and backups, more than one server process, a control plane, an isolation test suite, load tests). Nothing of it exists; everything built so far assumes one organisation and one process.

## D47. Phase 2 close: lookups resolved on the server, request bodies read after the session check, exit checks as one script (P2 package F, Nov 2026)

**Decision.** Form lookups are a server-side type-ahead and lists resolve lookup names in batches as the viewer; a record the viewer cannot read and a deleted one both show "Not available" (the server answers them alike). Sorting a server-paged list by a lookup is shown as unavailable instead of sorting by id. The router reads a request body only after the session and sign-in level are checked. `scripts/exit-check/p2.mjs` runs the seven exit checks, including the P0 and P1 checks, which now run on Windows. Service-account print templates keep letting any signed-in person print any record of their table: confirmed by the owner on 20 Nov 2026 (the documented purpose of a service account).

**Consequences.** Version 0.7.0. What is unverified and carried forward is listed in `docs/plan/p2-spec.md`.

## D48. Hosting is a managed fleet of installs; Phase 3 specified with defaults (20 Nov 2026)

**Decision.** The owner delegated the choice between true multi-tenancy and one install per organisation, with the goal of a completed product for a paid pilot of at most 20 organisations. Chosen: one install per organisation on one server (own process, database and workspace; one proxy with a host name each); true multi-tenancy stays a documented later option (`docs/plan/master-plan.md` sections 15 and 16, `docs/plan/hosting-spec.md`). Phase 3 is specified in `docs/plan/p3-spec.md` with defaults the owner may change: chat is one per install, stored in the system tables of one chat environment and written only through the chat service (generic writes to the communication tables are refused; administrators do not read private conversations except by an audited, announced export); per-record discussions are Comments; Notes are Activities of type Note; solution templates are a catalogue kind with dependencies, sample-row tracking and keep-by-default upgrades; ERP ledgers and GST are blocked until a practising accountant signs off `gst-spec-draft.md` and ERP-lite ships without tax computation; payments, Tally and ERPNext connectors wait for a customer request; licence passes move to the hosting phase; Data API v1's query route goes after the client moves to Query v2; demo mode is frozen.

**Consequences.** With a fleet, Phase 3 needs no tenancy work and is built alongside the hosting phase. A fleet costs memory and operations per organisation and needs a provisioning and fleet tool.

## D49. Chat core: one policy for the communication tables, one writer, per-channel sequence numbers (P3 package A, Nov 2026)

**Decision.** Chat is stored in one chat environment (install setting, default Default), changeable only while chat is empty. The four communication tables take a dedicated policy `chat`: read = member or open channel (not archived), with no exception for administrators in generic reads; write = the chat service only. Administrators see conversation metadata, reported messages and conversations they export with a typed reason (audited, announced to members), never through Query v2, CSV, the data export or the backup browser. Every change of a conversation takes the next value of a contiguous per-channel counter under the channel's row lock; pushes are ordered per channel and gaps are recovered through `/changes`. Mentions of people who cannot read a conversation are refused; cards are references resolved per reader; typing goes over HTTP; the channel creator gets no read right beyond membership; retention removes whole threads; chat email follows the person's digest frequency.

**Consequences.** Install administrators can still read chat inside backup archives; a service account's API key reads open-channel messages through Query v2; notification bodies carry up to 140 characters of message text. Monitoring and retention duties are a question for the customer's lawyer. Details: `docs/dev/chat.md`.

## D50. Solution templates: packs installed through the solutions machinery, keep-by-default upgrades (P3 package M1, Nov 2026)

**Decision.** Packs are template kind `solution`, package format 2, installed through the existing solutions machinery with stable ids hashed from the template id and install number; a Copy is the same install without the solution record. Pack tables never take a taken name: the pack's prefix is proposed and must be chosen, except shared `defaultMode: map` tables, which fall back to the prefixed name. Dependencies install first in the same transaction with their default choices; a pack another installed pack needs cannot be uninstalled. Number sequences are solution component kind `numberSequence` (name and format, never the next value). Upgrades compare a hash of every delivered component, keep local changes by default, never change data rows or a sequence's next value, and never drop columns or tables. Flows arrive off; only an administrator switches them on (audited). Installing a pack needs an administrator.

**Consequences.** Scheduled reports and Word print templates are not supported in packs; environment copies do not copy the install register yet. Authoring guide: `docs/dev/solution-templates.md`.

## D51. Sort through a lookup in Query v2; the Data API v1 read route is removed (P3 package C, Nov 2026)

**Decision.** Query v2 sort keys may go through a lookup (`via`), compiled as one LEFT JOIN per key to the target rows the caller may read. Unreadable, missing and deleted targets take the blank key and tie by the listed row's natural order, so a row's position reveals nothing about hidden rows; a hidden target column is a 403; connectors without a query engine refuse with 422. The browser's small-table cache and offline answers moved to Query v2 and the v1 read route was removed.

**Consequences.** Decision D12 (a PHP gateway implementing Data API v1) no longer describes a thin gateway: it would have to reimplement Query v2 and pass its parity suites. D12 is left for the owner to keep, rewrite or retire. Details: `docs/dev/query-v2.md`, `docs/dev/data-api.md`.

## D52. Chat screens use their own live connection; phone chat is a full-screen page (P3 package B, Nov 2026)

**Decision.** Chat in the browser speaks to the live hub on its own WebSocket (same protocol, cookie and origin checks) because the page's live client does not deliver chat pushes or subscription sequence numbers to topic handlers and drops topics on an environment switch. At phone width chat is a full-screen page, never a dock. Sending needs a connection; nothing is queued across reloads.

**Consequences.** One more of a user's 20 sockets per tab until the page's client routes chat topics. Details: `docs/dev/chat.md`.

## D53. Tasks: once-only reminders, shares by id, jobs skip when read-only (P3 package T, Nov 2026)

**Decision.** Reminders are once-only through a per-`ReminderOn` idempotency key plus a `ReminderSentOn` stamp; a unique partial index on `RecurrenceParent` guards against duplicate next occurrences. Shares store the activity id as text, not a lookup (a required lookup would block deleting a shared activity); the tasks service removes share rows. Details: `docs/dev/tasks.md`.

## D54. Manufacturing pack keeps the Phase 2 production shapes (P3 package M2, Nov 2026)

**Decision.** `Machine` stays a text code, `Scrap` means every unit rejected the first time and `Rework` a part of it, so the existing presets and print templates bind unchanged (checked by a test). Recipients are role members read from RoleAssignments because notify has no role target and packs carry no people. The daily OEE PDF is a scheduled flow until scheduled reports become a pack component.

**Consequences.** Known platform gaps listed in the CHANGELOG (self-approval, flow ownership, uninstall after sample removal). Details: `docs/guide/maker/manufacturing-pack.md`.

## D55. Hosting H-A and H-C: one read-only gate that fails closed; locked public URL; __Host- cookies (Nov 2026)

**Decision.** One gate in the router, before the session and the body, refuses every non-GET route not on an explicit allow-list with 503 `install_read_only` / `licence_read_only`; new routes are refused until classified and a test requests every route. 503, not a 4xx, because the phone outbox keeps 5xx items waiting. The job runner pauses unlisted job types and their schedules and stops outbox dispatch; mail, backups and health keep running. `__Host-` cookies are applied at the HTTP boundary and old plain cookies are not accepted (people sign in once more). The public URL is locked through `APPBUILDER_PUBLIC_URL`, enforced in the one function every link uses. Hosted defaults come from `APPBUILDER_HOSTED=1`.

**Consequences.** Details: `docs/dev/hosting.md`, `docs/admin/hosting.md`.

## D56. A flow acts on behalf of whoever caused the run (P3 platform fixes, Nov 2026)

**Decision.** A run records who caused it (the actor of the triggering change, or who pressed the button); child runs and resubmits keep it; schedules and web requests have none. For approval routing only, that person counts as the requester: manager references and the fallback start from them, and neither they nor the flow's identity is asked, delegated to, reassigned to or escalated to unless `allowSelfApproval` is set. An optional step `requester` can add one person, never remove one. Who sees and withdraws the request stays the flow's identity, so no access widens. `data.create` may set the owner under the existing assign-owner rule (only an administrator's flow may give rows to someone else). Notify can target roles and teams, resolved at send time.

**Consequences.** Existing flows change only where the person who caused the run is not the flow's identity. Details: `docs/dev/flows.md`, `docs/dev/approvals.md`.

## D57. Notes use an own small editor; the server sanitiser is the boundary (P3 package N, Nov 2026)

**Decision.** TipTap (MIT, measured 375 to 480 kB minified) exceeds the 300 kB budget, so Notes use an own editor of about 55 kB over `contenteditable` with a strict allow-list that keeps tables and images. The server sanitiser (`src/notes/sanitize.ts`) is the security boundary whatever the editor. Record cards are references resolved per reader with chat's resolver. Notes are online-only; print uses the browser.

## D58. Chat cards for approvals use the inbox route; chat is on the page's one live connection (P3 package E, Nov 2026)

**Decision.** A record's discussion is its Comments; editing marks a comment "(edited)" and keeps no history. Approval cards go into each approver's conversation with the system sender "Approvals", one reference card per assignment, and the buttons call `/approvals/:id/respond` like the inbox. No cards when in-app Approvals notifications are off. Chat moved onto the page's single socket and install-wide topics survive an environment switch. Online dots are not built (they need a per-pair hub topic).

## D59. Hosting isolation is tested with real processes and is a hard gate (hosting H-B, Nov 2026)

**Decision.** `scripts/exit-check/h-isolation.mjs` starts three installs of this tree with database roles prepared as the fleet tool will, a host-routing proxy and a test-only DNS shim, and tries every cross-organisation route; negative controls prove it detects PostgreSQL's default grants and the on-premises outbound policy. Calls from one install to a sibling's public name are refused through `APPBUILDER_OUTBOUND_DENY`. External database connections check their host at every use, and a host resolving to a refused address is not stored.

**Consequences.** File permissions between installs, systemd limits, real TLS and Caddy need a Linux server and are not covered. A DNS answer changing between the check and the driver's own lookup remains a residual risk (as in the Phase 0 review). Details: `docs/dev/hosting.md`.

## D60. Stock that cannot go negative is a table-level balance, not a rollup (P3 package P, Nov 2026)

**Decision.** A `balance` declaration on a table keeps the running sum of another table's rows, keyed by column values (item + location), updated inside the movement's transaction under a per-key advisory lock and a row lock at READ COMMITTED, and refuses a change below the floor with a plain message. Proven by 20 parallel issues of the last 10 units. It lives in the table definition (no schema step) and is packs-only for now. ERP-lite's receipt and delivery lines are stock movements; its invoices are commercial documents with no tax until the GST gate opens. The CRM pack computes no tax either.

**Consequences.** Both tables must be in the default database; writes made outside the platform are not seen (a reconcile function exists, no job calls it yet). Details: `docs/dev/balances.md`.

## D61. Licence answers are signed and bound to the request; grace runs on the install's clock with a high-water mark (hosting H-G, H-H, Nov 2026)

**Decision.** The licence answer is Ed25519-signed by a key pair separate from the release key and checked against the request's nonce, licence id and install id. Grace is 72 hours on the install's own clock from when the last valid answer arrived; a stored high-water mark makes a clock set back by more than 5 minutes count as expired until a fresh answer. Unpaid, suspended and duplicate answers drive the shared read-only gate with their own reason; a refused key does not renew the grace; an unlicensed install works as before. Passes are stored in user settings (no schema change): an Operator is refused maker and design routes on the server; everyone starts as Full user; over-seat means 14 days of warnings, then no new assignments, never lockouts.

**Consequences.** Not tamper-proof against whoever runs an on-premises server: accepted, backed by the contract. Details: `docs/dev/licensing.md`, `docs/admin/licensing.md`.

## D62. Form-submitted trigger is a claim verified against the committed write; error boundaries per UI component (P3 package D, Nov 2026)

**Decision.** The form's identity travels in the row write body (so the offline outbox replays it unchanged); the server treats it as a claim and starts a flow only for a committed write by someone who may run the app, on that form's table, exactly once per idempotency key, acting on behalf of the submitter. Kiosk cycling uses only the existing range presets and client-side pages, so a token's reach does not widen. Error boundaries wrap pages, app tabs, the Studio, the chat dock, dashboard tiles and each UI component (about 6 microseconds each, measured by a render benchmark).

**Consequences.** A crash between commit and the listener on a write without an idempotency key loses the trigger. Render errors go to the console only.

## D63. Database drivers connect only to checked addresses (Phase 3 security re-check, Nov 2026)

**Decision.** External PostgreSQL and MySQL connectors receive a socket that connects to an address the outbound policy checked; the first connection of a pool uses the address checked when the connection is taken, every later one is resolved and checked again, and the driver never resolves the name itself. The host name is kept for TLS and messages; the checked addresses are part of the pool's fingerprint. The default connection is exempt. This closes the DNS rebinding residual of the Phase 0 review and finding P3-6.

**Consequences.** A database server reached through an allowed address can still forward the connection elsewhere. Details: `docs/internal/security-review-p3.md`.

## D64. The fleet tool lives outside the server and restores data on a failed schema-changing update (hosting H-D to H-K, Nov 2026)

**Decision.** `abfleet` lives in `scripts/fleet` so the install's code is unchanged; every system effect goes through one adapter with a recording fake and a local test mode. It loads the installed release's own updater, backup engine and mail client at run time. During an update an install is read-only from before its snapshot until it is healthy again, so on a failure with a schema change the snapshot is restored without losing a user's write (the single-install updater rolls back code only). Operator access is a time-boxed install administrator account, audited in the install and announced to its administrators.

**Consequences.** Never run on a real server. Secret-key rotation waits for a server `rekey` command; disk quotas need XFS or ext4 project quotas. Details: `docs/admin/fleet-operations.md`.

## D65. The load test runs real installs; sizing stays open until a run on the rented server (hosting H-L, Nov 2026)

**Decision.** The harness starts installs as real processes with their own databases and generates load with the server's own dependencies; it measures event-loop delay from outside because the server exposes none. The first local pilot supports the estimate of 8 vCPU / 32 GB for 20 organisations with about twice the CPU needed at 100 requests a second.

**Consequences.** Prints and imports on the request loop are the first product limit; the table list query is uncached. The numbers come from a shared developer PC and are not capacity figures. Details: `docs/internal/load-test-2026-11.md`.

## D66. Accounts (ledgers and India GST) is built on the unsigned draft (owner, 21 Nov 2026)

**Decision.** The owner told us to build package L on `docs/plan/gst-spec-draft.md` before the accountant's sign-off, as a working prototype, and to apply corrections when they arrive. Rates, States and thresholds are dated data shipped empty; the rules live in `server/core/gst/money.ts`, `engine.ts` and `postings.ts`; every default chosen for a "to be confirmed" item is listed in `docs/dev/ledgers-gst.md`.

**Consequences.** The product makes no compliance claim; Settings, Reference data and the docs say the rules are a draft not reviewed by a practising accountant. Accounts access is a level per role stored in the module's settings (the role model has no custom permissions). Journal balance and immutability are enforced in the service transaction plus CHECK and unique constraints, not triggers. Accounts keeps its own dated States table, separate from the core reference data.

## D67. Prints run in worker threads; the table list is cached per environment (load test follow-up, Nov 2026)

**Decision.** PDF work moves to a bounded pool of `node:worker_threads` (no new dependency, one warm worker per install); CSV imports yield to the event loop in slices inside the same transaction; the table list is cached per store and environment schema, cleared on every definition write, with a 60 s expiry as a backstop for writes from another process.

**Consequences.** Each has an off switch by environment variable. Permissions are applied after the cache. `rekey` is not built: sealed values are spread over many modules with no list, so it first needs a registry of sealed columns with a test that fails on an unlisted `encrypt(` call.

## D68. Appbuilder Personal is a mode of the same server and portal, inside an Electron shell (Personal P1, 21 Nov 2026)

**Decision.** The owner asked for a second product, a one-person workspace on the user's own computer (`docs/plan/personal-spec.md`). It is the suite's server and portal started with `APPBUILDER_PRODUCT=personal`, shown in a desktop shell built on Electron (MIT). The shell starts the server as a child process on 127.0.0.1 and a free port, and the window never leaves that origin. Electron was chosen because the social web clients need a current full Chromium with separate persistent profiles. **Default chosen, owner may change.**

**Consequences.** About 100 MB per install and a Chromium to keep current. The suite's behaviour is unchanged when the mode is off (tests). Electron is a development dependency until packaging (P2); then its notices join the product's.

## D69. Personal is activated once online and then runs offline on a signed, device-bound licence file (Personal P1, 21 Nov 2026; SUPERSEDED by D76 the same day)

**Decision.** This conflicts with the suite's rule (master plan 12, D45, D61: the licence is always verified online, 3 days of grace) and is raised with the owner as open decision O1. For Personal the default is: no periodic check; one online activation returns a licence file signed with the licence key pair and bound to the device id (a hash of the operating system's machine identifier); the install verifies it offline. No file, or one that does not verify, means the Hero edition. **Default chosen, owner may change.**

**Consequences.** A licence cannot be withdrawn from an offline device; Super Hero's cloud endpoint must check the licence on every call. Device binding stops copying a folder, not a determined user. The activation endpoint and screen are not built; the built-in key list is empty, so no licence file verifies outside tests until the vendor makes the key.

## D70. Hero has no cloud capability: one gate on the server, fail closed (Personal P1, 21 Nov 2026; the editions SUPERSEDED by D77, the gate stays)

**Decision.** "No cloud" means the product never sends the user's data to a service we run. Cloud routes carry the route option `cloud` and are refused by the router before the handler (404 outside Personal, 403 `edition_required` in Hero, 403 `cloud_consent_required` in Super Hero without consent for that feature). The cloud endpoint's address is read in one function. Connections the user makes on purpose (web pages, the user's own model key, an HTTP step, a mail relay) are not "cloud" in this sense. **Default chosen, owner may change (O3).**

**Consequences.** Later cloud code has one place to pass through and tests that fail when it does not. A user who changes the code on their own machine can remove the gate, so the cloud endpoint must refuse Hero licences itself.

## D71. The device database is a bundled PostgreSQL (Personal, recommended, not built)

**Decision.** Bundle PostgreSQL 16 binaries managed by the shell (loopback, random port, generated password) rather than port the product to PGlite or SQLite. The product depends on PostgreSQL features throughout; PGlite's single connection and COPY limits were not tested against it. **Default chosen, owner may change (O5).**

**Consequences.** 60 to 90 MB more per install; the shell must initialise, start, stop, upgrade and recover the database. Power-off recovery is an exit check of P2.

## D72. The agent is our own tool loop over an OpenAI-compatible API; it never acts in social tabs (Personal, planned)

**Decision.** Providers: local Ollama and the user's own key at launch; "our inference with prepaid credits" is an interface only. No LangChain, CrewAI or LiteLLM in the product. The agent acts with the user's rights, asks before it writes, sends or deletes, logs every action, treats page and file text as data, and has no access to social profiles. **Default chosen, owner may change (O6, O7).**

**Consequences.** More code of our own, fewer dependencies and a smaller attack surface. Automating the social clients would break the platforms' terms, so it is excluded by design.

## D73. Web search: the in-app browser and the user's own search key; no hosted search for Hero (Personal, planned)

**Decision.** SearXNG is AGPL-3.0 and a Python server application; whether it runs on a Cloudflare Worker was not verified and is assumed not to. A search service we host is a service we run, so it is not offered in Hero unless the owner decides search queries are not user data. **Default chosen, owner may change (O8).**

## D74. The phone build is a wrapper app (Capacitor, Android first); local sync and cloud sync are separate features (Personal, planned)

**Decision.** A page served from the PC over the local network is not a secure context, so a browser tab cannot run the offline client; a wrapper app ships the client and talks to the PC over a pinned local connection. The PC is the hub; conflicts are resolved by row version, never by clocks. Cloud sync shares no code path or switch with local sync. **Default chosen, owner may change (O13).**

**Consequences.** For Personal, "no cold-start offline on phones" (D32) does not apply to the wrapper app; the key is held in the phone's keystore. This needs a security review.

## D75. Consent for cloud storage is per feature, versioned, stored on the device and audited (Personal P1, 21 Nov 2026)

**Decision.** Cloud flows, cloud sync and cloud backup each need their own consent, off by default, recorded with time, user and the version of the consent text in `<workspace>/personal.json` and in the install audit log. Consent for an older text does not count. Withdrawing closes the gate at once. The 10% marketplace discount of Super Hero is carried in the licence file for display; the marketplace service computes the price itself.

**Consequences.** The consent texts are placeholders until a lawyer writes them. Deleting what the cloud holds after withdrawal is part of the cloud package (P9), not built.

## D76. Personal licences are verified online at least once a week; not activated means locked (owner, 21 Nov 2026; supersedes D69)

**Decision.** The owner clarified that "offline" in Personal means the user's data and its processing stay on the device, not that the internet is never needed. The licence is verified by our service and the install must reach it at least once a week; updates and the marketplace need the internet as well. Without activation the product lets nobody in. Personal therefore uses the suite's licence client and service (D61) with an answer validity of 7 days for plans named `personal-*`, and the device-bound licence file of D69 was removed before it shipped. Before activation the router refuses every route except setup, sign-in and activation.

**Consequences.** One licence mechanism for both products. A licence can be suspended or moved from the service. **Default chosen, owner may change:** after a week without a successful check the install becomes read-only (reading and export go on) through the existing gate, instead of locking the person out of their own data. No install can be activated outside tests until the licence signing key and a public service address exist.

## D77. Three editions: Free with limits, Hero and Super Hero with cloud features; one-time price (owner, 21 Nov 2026; supersedes D70)

**Decision.** Free: no cloud features, the marketplace open, limits on tables, flows and whiteboards. Hero and Super Hero: cloud features through our PHP gateway, each after consent (D75); they differ only in cloud amounts (cloud flows), 10% off every marketplace asset for Super Hero, and updates (Super Hero for life, Hero 2 years). Preview features reach Super Hero, then Hero, then Free. Hero and Super Hero are one-time purchases. The agent is bring-your-own-key or Ollama in every edition (prepaid inference credits are dropped). The limits are enforced where tables and flows are stored, so every way of creating one is covered; the cloud gate of D70 stays as built, with Free in the place Hero had.

**Consequences.** The numbers were first defaults (5 tables, 3 flows, 3 whiteboards; 5 and 25 cloud flows) and were set by the owner the same day: see D79. **Defaults chosen, owner may change:** Free receives updates after the paid editions; security fixes reach every install. All numbers are one table (`ENTITLEMENTS`). The gateway and the marketplace must compute amounts and prices from the licence they verify themselves. A one-time price with cloud services that cost money every month is a business risk the owner should weigh.

## D78. The device database is PostgreSQL 16; the cloud endpoint is a PHP gateway (owner, 21 Nov 2026; confirms D71, settles D12 for Personal)

**Decision.** PostgreSQL 16 is bundled with the desktop product and may be replaced by a later update. Cloud flows, cloud sync and cloud backup are served by a PHP gateway that we run.

**Consequences.** Nothing is built for either yet (packages P2 and P9). Whether the licence service also moves to PHP is open (O-G); it stays the Node service that exists. PHP's request model limits long-running cloud flows; the gateway needs a scheduler on its host.

## D79. The Personal licence is part of the copy; an upgrade is a new download (owner, 21 Nov 2026)

**Decision.** The owner asked that the licence be part of the code so that the check cannot be bypassed, that Free users sign up on the web site and get a download link by email, and that an upgrade means downloading the Super Hero copy ("mostly code is same but that license file is different"). Each download therefore carries a stamp: a file with the licence id, an install key and the edition, signed with the licence key (`server/core/personal/stamp.ts`, `licence-service key stamp`). The copy activates itself with it. A stamped copy takes no other licence, ignores licence settings in its environment, and never runs above the edition of its stamp nor above what the licence service says. A packaged copy's server gets no setting from the environment it was started in. Manual activation stays only for development runs. The owner also set the numbers: Free 25 tables, 10 flows, 3 whiteboards; cloud flows 8 for Hero and 40 for Super Hero (this replaces the defaults named in D77).

**Consequences.** Said to the owner plainly: no design can make a bypass impossible on a computer the user controls; the files of the copy can be changed. The stamp, the clean environment and code signing raise the effort. The licence service, the gateway, the marketplace and the update server must each check the licence themselves, and the owner confirmed the gateway will. Per-licence downloads need a build step on the web site side (not built) and the install key inside a download is the licence holder's secret: a shared download is a shared licence, which the licence service answers with its one-install rule.

## D80. The bundled PostgreSQL runs as a child of its supervisor; one person and one environment are enforced on the server (Personal P2, 21 Nov 2026)

**Decision.** The shell forks a supervisor process that creates the cluster at first run (UTF-8, C locale with ICU `und`, scram-sha-256), starts `postgres` as its own child with loopback and durability settings on the command line, and stops it with `pg_ctl stop -m fast` on quit. Starting through `pg_ctl` was tried first and failed the exit check: Windows ends the shell's whole process tree when the shell is killed, the supervisor with it, and a detached PostgreSQL stayed behind. As a child it ends with the tree; recovery at the next start was tested with 20 kills while writing. `pg_ctl start` is kept as the fallback for a process with administrator rights. The database password is generated on the device and sealed with the operating system's key store before the cluster is created. A second person and a second environment are refused where they are stored.

**Consequences.** A killed shell is a crash for the database (safe, but the next start takes a moment longer). A copy run with administrator rights can leave PostgreSQL running after a kill; the next start stops it first. The product is shipped as plain files (the server runs as TypeScript), so there is no archive to hide or seal the code in. Installer, signing and updater are a later package and need the owner's certificate.

## D81. Whiteboards: Excalidraw as a page and bundle of its own; nothing fetched from outside; no Mermaid (Personal P3, 21 Nov 2026)

**Decision.** The whiteboard is Excalidraw 0.18 (MIT). It is built as a second single-file page (`dist/whiteboard/`) that the portal opens in the same window, not as part of the portal's bundle and not in a frame (in a frame it took no mouse input in the product's test window). A board is one row with the scene as text and a version; a save changes the row only on the version it was made on. Excalidraw's fonts are served by the local server, its CDN fallback is rewritten at build time and the build fails if the CDN address is still there. Web embeds, the library and the Mermaid import are hidden; the Mermaid package is replaced by a stub through npm `overrides`, because it brings about 120 packages, one without a declared licence. **Default chosen, owner may change.**

**Consequences.** The portal's bundle stays as it was; the whiteboard page is 4.7 MB plus 14 MB of fonts (13 MB of them for Chinese, Japanese and Korean text). Images live inside the scene (30 MB a board at most), not in the attachments store. Opening a board reloads the window (about a second each way). An Excalidraw upgrade must pass the build's CDN check and the exit check again.

## D82. Clipboard: kept only on the person's own action; bytes in the database; images decided by content (Personal P4, 21 Nov 2026)

**Decision.** The clipboard history holds only what the person adds on the Clipboard page (capture, paste, drop, files, typed text). Nothing watches the system clipboard and there is no global shortcut yet: a clipboard often holds passwords, and a history that fills by itself would store them. Clips and their bytes live in the device database (two tables per environment), not in the attachments store, so a backup carries them and a delete removes them in one statement. Whether a clip is an image is decided by its bytes; only an image is shown in a page, everything else is a download. The same content again is the same clip. Limits: 25 MB a clip, 500 clips, 1 GB in all, 30 days unless pinned; pinned clips are never dropped. The page reaches the system clipboard through one narrow bridge of the shell (read once, write text or an image), answered only for the server's own top page. **Defaults chosen, owner may change** (the numbers; capture in the background as an option; a shortcut).

**Consequences.** A person must open the page to keep something; that is slower than a clipboard manager that records everything. Large clips make the database and its backups larger (up to 1 GB). Tests use a file in place of the system clipboard, so reading and writing the real one is not covered by any test and must be tried by hand. The agent of P6 must skip clips marked private; nothing enforces that until its route exists.

## D83. In-app browser: tabs are views of the shell with no way to the shell or its server; one "Browser" entry; social accounts are profiles (Personal P5, 21 Nov 2026)

**Decision.** A tab is a sandboxed `WebContentsView` without a preload script, in a session partition of its profile. A tab can never load or call the shell's own server (stopped in the session for every kind of request and every local name of that port), never opens files, and a window it opens becomes a tab. The portal's Browser page draws the tab strip and tells the shell where to put the view; profiles and permission answers live in a file of the shell, not in the database. Notifications and camera or microphone are asked once per site and profile; location, reading the clipboard and device access are refused. The browser names itself as Chrome without the shell's names. The planned "Social" entry is dropped: a social account is a profile with a start address, and the shell refuses to read such a profile's pages. Words in the address bar are searched with DuckDuckGo. **Defaults chosen, owner may change** (the search site, the limits of 12 tabs and 12 profiles, which permissions can be asked).

**Consequences.** A local web tool on the same port number as the shell's server cannot be opened in a tab. Portal dialogs and menus cannot be drawn over a page, so the page is hidden while one is open. Naming itself as plain Chrome is what makes sites accept the browser; a site may still refuse it, and the Electron version must be kept current for that and for security fixes. Whether using several accounts fits a site's terms is the user's matter; the wording is for a lawyer.

## D84. Assistant: tools, skills and a knowledge index, configured by name over defaults so updates keep the person's choices (Personal P6, 21 Nov 2026)

**Decision.** The owner asked for skills, tools and retrieval (RAG), configurable after later updates. The assistant is our own loop over the OpenAI-compatible chat API (Ollama on the device, or the person's own key), with three extension points that are plain lists in the code: tools, built-in skills, and settings with defaults. Only what the person changed is stored, by name, over the defaults of the running version; unknown names in storage are kept and ignored; the person's own skills are rows no update touches. Retrieval uses PostgreSQL full-text search always and embeddings when an embedding model is named, with the vectors in the database and no extension, so the bundled PostgreSQL needs nothing added. A tool that changes something waits for the person; once a conversation holds text a tool read, every such tool asks even with "without asking" on, because a model cannot be trusted to ignore instructions in what it reads. **Defaults chosen, owner may change:** the limits (30,000 tokens a request, 300,000 a day, 12 tool steps, 3,000 tokens an answer; raised from 800 on 2026-12-07 at the owner's word, because a thinking model such as MiniMax M3 spent 800 on its thinking alone), the four built-in skills, which tools exist, no streaming, no tool that deletes.

**Consequences.** "Without asking" helps only for a change the person asks for at the start of a conversation; after the assistant has read anything, it asks again. That is safe and can feel repetitive. Search by meaning is exact but compares vectors in memory (5,000 pieces at most), so it suits a personal workspace, not a large one. Everything was tested against a scripted model: how real models behave with these tools and skills is unknown until tried, and small local models may need the large-model rules often.

## D85. Phones: use only, enforced for the phone's session; pairing by code with confirmation on the computer; a separate door for phones (Personal P7a, 21 Nov 2026)

**Decision.** The owner's rule: on the phone a person runs their apps and uses tasks, the clipboard, the assistant and the like, and does no development work. A paired phone gets the person's own session with the suite's Operator pass and without administrator routes, set on the server for that session; the phone's pages only follow. Pairing needs a one-time code from the computer and a confirmation on the computer; the phone then holds a device token. Phones come in through a second HTTPS listener that exists only while phone access is on and lets nobody else in: no password sign-in there, no setup, not the computer's own session. Its certificate is made on the computer and meant to be pinned by the phone through the pairing code. Phone access is off until the person switches it on. **Defaults chosen, owner may change:** 5 phones, the 2-minute code, the phone's menu (Home, Tasks, Notes, Clipboard, Assistant), that the assistant's settings stay on the computer.

**Consequences.** The phone cannot fix or change an app when away from the computer; that is the rule. Until the phone app exists, a real phone can only reach this door through a browser that shows a certificate warning, which is not a way to ship: this part is groundwork that was tested with a stand-in. A listener on the home network is a new way into the product and needs an outside review before release. Offline use and sync are separate, later work.

## D86. The phone app is a small native Android app, not Capacitor and not Flutter, for now (Personal P7b, 21 Nov 2026)

**Decision.** D74 planned a Capacitor wrapper. The app that was built is plain Android (Java, one screen class, no library): today the app does two things, pairing and showing the computer's pages with a pinned certificate, and both need native code under any wrapper (accepting exactly one self-signed certificate in a web view, a key in the phone's keystore). Capacitor would add a runtime and a bridge that every page could reach; Flutter (offered by the owner on 21 Nov 2026) would add a large runtime and plugins while the screens stay the product's web pages. Pairing is by typed address and code with the certificate's fingerprint compared by eye; the QR code is not scanned yet. **Default chosen, owner may change.**

**Consequences.** The app is 2.5 MB, has one permission (network) and nothing of a third party inside. It is Android only. When the client must ship inside the app (offline use, D32 for Personal) or native screens or an iPhone app are wanted, the choice between extending this app, Capacitor and Flutter comes back; nothing here blocks any of them. Pairing safety rests on the person really comparing the fingerprint until QR scanning exists.

## D87. Sync conflicts: merge by column on the values the phone saw; never by clock; the same column asks (Personal P7c, 21 Nov 2026)

**Decision.** A change made offline is sent with the version it was made from and, for each column it changes, the value it saw. The server applies it when the row is unchanged, or when it changed but those columns still hold what the phone saw (the two changes do not overlap). Otherwise it refuses with the row as it is now, and the person chooses on the phone: keep mine, or use the computer's. No clock is compared anywhere. This lives in the suite's data service and applies to every app with offline entry, only for changes that carry those values; saves made online behave as before. Removing a phone raises the person's offline epoch, which also empties the offline stores of their other devices. **Default chosen, owner may change.**

**Consequences.** Two people or devices filling different fields of one record offline no longer get a question. A column changed and changed back counts as unchanged. Changes that belong together across columns (a quantity and its unit) can be merged from two sides without anyone noticing; a table where that matters should not be edited offline from two places. Deletes stay online only.

## D88. The phone app may start without the computer for 14 days; the key is in the phone's keystore; never the demo mode (Personal P7d, 21 Nov 2026)

**Decision.** For the phone app only, D32 ("no cold-start offline on phones") does not apply: the app keeps a copy of the page and the offline data key (keystore-encrypted), and starts from them when the computer cannot be reached, if it was reached within the last 14 days. The key reaches the page only as part of the page the app itself loads, and reaches the app only by the app asking the main page; nothing a frame can call carries it. Inside the app the pages never use the browser-only demo mode. **Defaults chosen, owner may change:** the 14 days; that only apps with offline entry are useful at such a start.

**Consequences.** A phone that was removed on the computer and never contacts it again can still show what it kept, for at most 14 days: removal cannot reach a phone that stays away. Whoever holds the unlocked phone in that time sees that data (rows of offline apps, waiting entries, the lists of the workspace). A shorter time is safer and less convenient; 0 switches the feature off. This needs an outside security review before release, like the phone door.

## D89. The cloud gateway runs on the owner's shared PHP hosting with MariaDB and is deployed by FTP (Personal, gateway G1, 21 Nov 2026)

**Decision (owner).** The gateway of Appbuilder Personal runs on the owner's own shared PHP hosting, on a subdomain he creates, with MariaDB (PostgreSQL is not available there); the files are put there by FTP. **Chosen with it (defaults, owner may change):** plain PHP without a framework; the gateway makes its tables itself on first use; its SQL is limited to what MariaDB, MySQL and SQLite share (SQLite is what the tests run on); the FTP login and the host's settings live in two git-ignored files that only the owner fills in, and FTP without TLS needs an explicit switch in that file; a licence answer is tied to the device that hands it in through the nonce of the licence check, so the licence service is unchanged.

**Consequences.** Everything on a shared host is readable by the host's staff, including the gateway's settings and database; the design keeps readable data small (plan, section 9) but cannot change that. No tunnels, no long-running work, cron to the minute at best. MariaDB behaviour is unverified until the first run on the host. An outside security review is required before real users, as before.

## D90. The licence service of Appbuilder Personal runs in PHP on the owner's host, next to the gateway (Personal, 22 Nov 2026)

**Decision (owner).** The licence service runs on the owner's PHP hosting, not on Firebase and not as the Node service; the owner moves to a VPS once there is traction. No Windows code-signing certificate before there are enough sales; the installation guide says beforehand what Windows shows. **Chosen with it (defaults, owner may change):** the PHP service (gateway/site/app/licensing.php) answers exactly as the Node service does, so the product's licence client is unchanged; it shares the gateway's database and code, and the gateway trusts its key without a separate setting; the owner's commands (create a licence and its licence file, upgrade, updates until, suspend, cancel, resume, revoke, release, delete, show, list) are HTTPS requests signed with an admin key that only the owner holds (scripts/licence/admin.mjs); the signing key and the admin key are made on the owner's computer (scripts/licence/keygen.mjs) and never by the assistant. Personal licences are lifetime licences for one person; Hero gets two years of updates from the day it is made or upgraded, Super Hero updates for life.

**Consequences.** The licence signing key lies on shared hosting: whoever breaks into that host account can make licence files and answers until the key is replaced, and a new key means a new build for everybody. On a VPS the key should move to a separate signing process. The Node licence service stays for the suite. Not built yet: the sign-up page, taking the licence file in the app, payments (an upgrade is an admin command after the owner has seen the payment).

## D91. Appbuilder Personal installs itself per Windows user and updates itself from the owner's host; the phone app updates itself outside a store (Personal, 22 Nov 2026)

**Decision (owner).** No Windows code-signing certificate before there are enough sales; the installation guide says beforehand what Windows shows. Updates must reach the people who use it, with a notice of what is new. **Chosen with it (defaults, owner may change):**
- One download for everybody: the program folder as a ZIP. At its first start it offers to install itself for the current Windows user (`%LOCALAPPDATA%\Programs\Appbuilder Personal\app`, Start menu and desktop shortcut, an entry in Windows' list of installed programs; no administrator rights, no installer program). Uninstalling removes the program and keeps the data.
- A release is signed with the owner's release key (the suite's release signing, package L): every file in SHA256SUMS, its signature, and `latest.json`, a manifest with the version, notes, who gets it when and the ZIP's size and SHA-256. Both lie on the owner's host (`/updates/personal/`). A copy trusts only keys it already has (its own release-keys.json), so a host that was broken into cannot hand out a program of its own.
- Who gets a version (open decision O-U, defaults): Super Hero always; Hero what was released before its updates ended (2 years); Free 7 days after the paid editions; a security fix to everybody at once.
- The server checks a few minutes after start and twice a day; the person downloads on request; the shell swaps the program folders while the program is closed (a hidden PowerShell script) and keeps the version before (`app.previous`). When the swap fails, the version before is put back and started.
- The phone app: the same release key signs `updates/personal/android/latest.json`; the app shows the notes with "Update" and hands the checked APK to Android's own installer. It needs Android's permission "install unknown apps" (asked once) and an APK signed with the same app signing key, which only the owner holds (`phone/android/keystore.properties`, never committed). If the app later goes to Google Play, its own update check and that permission must be taken out (Play does not allow them there).

**Consequences.** The release key and the app signing key are the owner's; losing either means no more updates for copies already out (a phone app signed with another key cannot update the installed one). Updates are whole ZIPs (about 175 MB), not differences. The first start is slower (the copy). Windows SmartScreen warns about the unsigned program at its first start, and some antivirus programs may too. Not verified: an update on a computer whose user folder is on another drive than the program, Windows 10, a roaming user profile, a computer behind a proxy.

## D92. Appbuilder Personal is sold and shown as PA Studio (Pothipath PA Studio) (Personal, 22 Nov 2026)

**Decision (owner).** The product's public name is PA Studio (full name Pothipath PA Studio, publisher Pothipath Studio), everywhere a person sees it: window, menus, messages, the program file `PA Studio.exe`, shortcuts, Windows' list of installed programs, the phone app, the assistant's description of itself, the download file names, the website. PA Studio is an app builder and automation studio; Life OS on pothipath.com is a separate product.

**Kept on purpose (not seen, or seen only as a folder path):** the user-data folder and the install folder keep the name Appbuilder Personal, so no copy has its data or program moved; the phone pairing certificate keeps its name, so no phone pairs again; the product id inside signed update manifests stays `appbuilder-personal`, which installed copies check. The code and the repository keep the Appbuilder name.

**Consequences.** The updater no longer assumes a program file name: it starts whichever program file the new version brings, and the installer removes shortcuts with the old name. Version 1.0.0's own updater would restart into `Appbuilder Personal.exe`; no 1.0.0 copy was activated (no licence existed on 22 Nov 2026), and only activated copies are offered updates, so no copy is stranded. The renamed program first reaches people as version 1.1.0.


## D93. PA Studio Mail: our own IMAP client and MIME reader, passwords and app passwords first, OAuth as a hook (Personal, 6 Dec 2026)

**Decision.** PA Studio gets a Mail module (`docs/plan/personal-mail-spec.md`): many IMAP/SMTP accounts in one list of received and sent mail, stored in the device's database. The IMAP client (`server/core/mail/imap.ts`) and the MIME reader (`mime.ts`) are our own code on Node's `net` / `tls`, and sending reuses the SMTP client of the relay (`identity/smtp.ts`). Sign-in is by password or app password (StackCP / 20i, Gmail, Yahoo, Zoho, iCloud); the password is sealed with the workspace key. OAuth (needed only for Outlook.com and Microsoft 365) is left as a hook: accounts carry `auth: 'oauth2'` and both clients speak XOAUTH2, but the browser sign-in is not built until the owner has created a Microsoft app registration. The Sent folder is read like the INBOX, so mail sent from the phone or another client shows; a copy of what Mail sends is appended to Sent unless the provider files it itself.

**Why.** imapflow and mailparser (MIT) depend on nodemailer, which is MIT-0 and not on the licence allow-list (the same reason D-P1 wrote our own SMTP client); the subset a two-folder client needs is small. App passwords work today for every provider the owner uses except Microsoft; an OAuth flow needs an app only the owner can register, and Google's restricted Gmail scope expires a testing app's sign-in every 7 days.

**Alternatives considered.** imapflow / mailparser (licence chain); a hosted mail aggregator (mail leaves the device); forwarding every mailbox to one Gmail (loses sent mail and the From choice); POP3 (no Sent folder, no read state).

**Consequences.** More code of our own to keep correct (tests against a fake IMAP server, `fake-imap.ts`; no real account was used). HTML mail is cleaned on the server and shown in a sandboxed frame without remote images. A real StackCP mailbox must still be tried by the owner: 20i does not document its Sent folder name or whether its SMTP files a copy.

**Addendum (6 Dec 2026, AI drafts).** The owner asked for AI drafts in Mail. They use the assistant's model and settings through `server/core/assistant/access.ts` (also used by the assistant's own routes now), so no second provider, key or limit exists. A draft is one call without tools that only fills the compose box. The model gets only the conversation of the mailbox being answered, or the person's own text; nothing is ever sent automatically.

**Addendum (6 Dec 2026, colours, actions, categories).** Mail actions (Trash, Spam, Not spam, Archive, star, read) are done on the mail server over IMAP, so the person's phone and webmail agree; folders are found by SPECIAL-USE with name fallbacks, and servers without MOVE or UIDPLUS get COPY + EXPUNGE. A move has Undo for 15 minutes, kept in memory only. Deleting for good happens only when the mailbox has no Trash and the person says yes. Categories (Lead, Partnership, ...) and notes are PA Studio's own, never written as IMAP keywords: keywords are not supported everywhere, other mail apps would show or drop them, and a category must cover a whole conversation across mailboxes. They hang on a conversation key stored with each message (a plain column, not a generated one, filled for old rows once).
