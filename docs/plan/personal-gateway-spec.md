# Appbuilder Personal: the cloud gateway (PHP) for cloud flows and cloud sync

Status: plan, written 21 Nov 2026 on branch `claude/personal-edition-1f0fd5`. **Parts G1 and the gateway's half of G2 (section 11: the mailbox, sealing, the client, and the computer's use of them: registering, enrolling a phone, collecting and applying mail; and the phone app's side, G3: entries through the cloud and the answers back; not yet rows from the computer to the phone, G4) are built and tested on the development PC** (docs/dev/personal.md); it runs on the owner's host (`https://cloud.pothipath.com`, PHP 8.3, MariaDB) and passed the host check there. Hosting is decided (D89): the owner's shared PHP hosting, a subdomain, MariaDB, deployed by FTP. It is package P9 of [personal-spec.md](personal-spec.md) (section 6), worked out far enough to start building. Every "default chosen, owner may change" is repeated in section 12. Legal, tax and security statements are for a lawyer, an accountant and an outside reviewer; nothing here claims compliance with anything.

## 1. What it is for

The product runs on the person's own computer and keeps its data there. The gateway is the one service we operate for the paid editions (Hero, Super Hero). It does three things, each switched on separately and only after consent (the consent gate exists since P1, `server/core/personal/edition.ts`):

1. **Cloud sync:** the phone works away from home. Entries made on the phone reach the computer, and the rows the phone needs reach the phone, through the gateway, which cannot read them.
2. **Cloud flows:** automations that must run while the computer is off: at a time (schedule) or when another system calls (webhook).
3. **Cloud backup:** an encrypted copy of the workspace's backup. Small; planned here only as far as it shares the gateway (section 8).

Not for: running the product in the cloud, opening the workspace in a browser from anywhere, sharing with other people, or a second computer on the same licence.

## 2. What PHP hosting allows, and what follows from it

Assumed target: ordinary PHP hosting (PHP 8.2 or newer with the sodium, PDO MySQL and curl extensions; MySQL 8 or MariaDB 10.6 or newer; HTTPS; a cron entry once a minute). **Which host, and whether these hold there, is the owner's to say (O-H1).** PHP 8.4 with these extensions is on the development PC; no host was looked at.

| Limit | Consequence for the design |
|---|---|
| A request lives for seconds (often 30 at most) and nothing stays running | No tunnels, no open connections, no live updates through the gateway. Everything is **store and forward**: a device puts something down, another picks it up. |
| Cron at most once a minute, and it may be late | Scheduled flows run to the minute, not to the second. Long flows are cut into steps and continued by the next cron run. |
| MySQL, not PostgreSQL | The gateway has its own small schema. It does **not** hold the product's tables and does not reimplement the data API (that was decision D12, on hold; this plan does not revive it). |
| Uploads limited (often 2 to 64 MB a request) | Large things go up in parts of 4 MB. |
| Outbound HTTP may be restricted | Cloud flows that call other systems need it. To check on the chosen host. |
| Shared hosting: other customers on the machine | Nothing readable should lie there that does not have to. See section 9. |

## 3. Shape

```
 phone app ──(internet, HTTPS)──┐
                                ├──►  gateway (PHP + MySQL + a files folder)  ◄── cron, once a minute
 computer (server/core) ────────┘         │
                                          └──► other systems (cloud flows: HTTP calls, incoming webhooks)
```

- One PHP application, no framework (plain PHP, PDO, sodium, curl; a front controller and about a dozen small classes). Reason: little to keep updated on shared hosting, and all of it readable in a security review. Default chosen, owner may change (O-H2).
- The computer talks to it through `cloudEndpoint()` only (the one place that reads the gateway's address; a test enforces that already).
- The phone app talks to it directly when it cannot reach the computer. That needs a way for the app's pages to hand sealed entries to the app (section 5.4).
- The licence service stays the Node service that exists (decision O-G). The gateway does not issue or change licences; it reads them.

## 4. Who is calling: licences and devices

The gateway must know, on every call, that the caller is a paid, active install, and which one, without a password travelling.

- **The licence** is proved by the signed answer the install already gets from the licence service every week (`server/core/licence/answer.ts`: Ed25519 over the payload; PHP verifies it with `sodium_crypto_sign_verify_detached` and the public key built into the gateway). The answer says the plan (`personal-hero`, `personal-superhero`), the status and until when it is valid. A Free plan, a status other than active, or an answer past its time is refused for every feature.
- **The device** is proved by its own key. At first use the computer makes an Ed25519 key pair and registers the public half with a valid licence answer (`POST /v1/register`). From then on every request carries a signature of (method, path, time, a random number used once, the hash of the body) made with the private half. The gateway checks the signature, that the time is within 5 minutes, and that the number was not seen before. Nothing that travels can be replayed or used to make another request.
- **Phones** are registered by the computer (`POST /v1/devices`), each with its own public key made on the phone; removing a phone on the computer removes it at the gateway too.
- **Revocation:** an answer is valid for 7 days, so a cancelled licence could use the gateway for up to 7 more days. To shorten that the gateway asks the licence service once a day for each licence it has seen that day (a new, small read-only call of the licence service, with a secret shared between the two services). Default: built that way (O-H3).
- One install per licence (the licence service's own rule). A second install registering with the same licence replaces the first after the licence service says so; until then it is refused.

Amounts are enforced here, not on the device: cloud flows 8 (Hero) and 40 (Super Hero) (owner's numbers); the other amounts are open (section 12).

## 5. Cloud sync

### 5.1 What exists to build on

The phone app already keeps entries when it cannot reach the computer (the outbox), sends each exactly once (a key per entry that the computer remembers), carries what a change was made from so that changes of different columns merge and the same column asks (D87), keeps chosen tables for lists and lookups, and can start without the computer (D88). What it lacks is a way to reach the computer when the two are not on the same network. The gateway is that way, as a **mailbox**.

### 5.2 How it works

- **Phone to computer.** When the phone cannot reach the computer but can reach the internet, the app puts each waiting entry, sealed, into the computer's mailbox at the gateway. The computer, when it is on, asks the gateway for its mail (every 20 seconds while cloud sync is on; O-H4), opens each entry and applies it through the same route a direct phone uses, with the same exactly-once key and the same conflict rules. It puts the outcome (applied, conflict with the row as it is now, refused with the reason) into the phone's mailbox. The phone's outbox treats that outcome exactly like a direct answer.
- **Computer to phone.** For the tables of apps that work offline the computer puts sealed updates into the phone's mailbox: first the rows the phone may keep, then changes. The phone applies them to what it keeps. So lists and lookups on the phone follow the computer, with a delay.
- **Order and loss.** Every piece of mail has a number per sender and receiver; the receiver confirms up to a number; confirmed mail is deleted. Unconfirmed mail is kept for 30 days (O-H5), then dropped; the sender is told at its next call, so the phone can say "these entries did not reach your computer in 30 days" instead of losing them silently.
- **The computer must come on.** The gateway only carries; nothing is applied until the computer picks it up. The phone shows entries as "sent to the cloud, waiting for your computer".

### 5.3 The gateway cannot read it

- At pairing (which happens at home, over the pinned connection) the computer gives the phone a 32-byte sync key made for that phone. It stays in the phone's keystore and in the computer's sealed secrets; it never goes to the gateway.
- Every piece of mail is sealed with that key (authenticated encryption; AES-256-GCM, which the phone's pages, Android and Node all have without a library). The gateway sees: which licence, which device, how many bytes, when. It does not see table names, row contents, or file contents.
- Removing a phone throws its key away on the computer; mail sealed with it can no longer be opened.
- Files (photos entered on the phone) are sealed and sent in parts.

### 5.4 One thing to add to the phone app

Today the app's pages can ask the app for exactly one thing (reconnect). For cloud sync the pages must hand sealed mail to the app and receive mail from it, because the pages cannot call the gateway themselves (they belong to the computer's address and are not allowed to call anywhere else, and should stay that way). Plan: a message channel between the app and the **main page only** (Android's WebMessageListener, which checks the page's address and that it is the top page; it comes with the small AndroidX "webkit" library, Apache-2.0: the app's first dependency). The sealing happens in the app, with the key from the keystore, so the key never enters a page. Default chosen, owner may change (O-H6).

### 5.5 Not in the first version

Two computers on one licence; the phone seeing changes within seconds; tasks, notes, the clipboard and the assistant away from home (they are not offline on the phone either); sync for a phone that was never paired at home.

## 6. Cloud flows

### 6.1 The hard part, and the proposal

A flow in the product is steps plus formulas (`Trigger.Record.Amount > 50000`), run by the engine in `server/core/flows` with the product's own formula language. A second engine in PHP would have to behave the same, forever. The query language already taught that lesson (D51).

Proposal: **the computer compiles, the gateway only executes.**

- A flow marked "runs in the cloud" is checked on the computer by a new validator ("cloud-safe"): only the triggers and steps below, and only formulas made of the parts below. Anything else is refused at publish time with the step and the reason, never at run time.
- The computer parses every formula with the real parser and uploads a tree of a few node kinds (a value, a path into the trigger or an earlier step's output, text joining, comparison, and/or/not, if, about fifteen text, number and date functions). The gateway evaluates trees; it has no parser.
- One file of test cases (tree, inputs, expected result) is run against both the product's engine and the PHP evaluator in their test suites. A function is added to the cloud set only together with its cases.

### 6.2 First version

| | In | Not in the first version |
|---|---|---|
| Triggers | schedule (to the minute, in the person's time zone), webhook (a secret address at the gateway, with an optional signature check) | table changes (the tables are not at the gateway), manual, form submitted, approval decided |
| Steps | condition, switch, set variable, compose, HTTP request, notify, delay (up to 7 days), **write to my computer** (create or change a row: queued as mail for the computer, section 5), respond (webhook answer), terminate | reading tables (get, list), delete, for each over table rows, approvals, documents, email through the person's own mail server, calling another flow, connector actions |
| Data | what the trigger brought (the webhook's body, the time) and what HTTP steps returned | rows of the workspace |

So a cloud flow can, for example: take an order from a web shop's webhook and queue it as a row for the computer; call a system every morning and queue the result; send a notification when an outside system reports something. It cannot look anything up in the workspace. That is deliberate: **no workspace data lies readable at the gateway** in the first version. Mirroring chosen tables so cloud flows can read them is a later decision with a plain consent text (O-H7).

- **Notify** means: a message in the person's mailbox, shown by the computer and the phone when they next sync. Sending email or a push from the gateway itself needs a sending domain, abuse handling and the phone maker's push service; not in the first version (O-H8).
- **Secrets** for HTTP steps (an API key for the shop, the webhook's signing secret) must be usable by the gateway while the computer is off, so they are stored at the gateway, encrypted with a key that lies on the gateway's host. **The operator of the gateway can technically read them.** The consent text must say so; a flow's secret should be one made for this purpose and revocable. This is the main point for the security review.

### 6.3 Running within PHP's limits

- A run is a row: the flow's compiled form, the step it is at, its variables and outputs so far. A request or cron run takes a run, executes steps for at most 20 seconds, saves after each step, and stops. The next cron run continues. A step is executed at most once: the run row is claimed with a lock and a step's result is saved before the next begins; an HTTP step that was sent but whose answer was lost is retried only if the step is marked safe to repeat (default: not repeated, the run fails with that reason).
- Limits per licence, checked before a step runs: flows (8 or 40), runs a day, steps a run (50), HTTP calls a run (20), 15 seconds and 1 MB per HTTP call, 256 KB per trigger body, run history 30 days. Numbers other than 8 and 40 are open (section 12).
- HTTP steps may only call public addresses (no addresses of the host's own network), follow no redirects to such addresses, and send no more than the limits. Otherwise the gateway would be a relay for attacks; the same rules as `server/core/net-policy.ts`, written again in PHP with the same test cases.
- A webhook address answers quickly (run queued) unless the flow has a respond step within its first seconds.
- The run history (step, time, outcome, sizes; no bodies by default) is readable from the computer.

## 7. What the computer and the phone gain (product side)

- Computer: `server/core/cloud/` behind the existing cloud gate: registration and request signing; the mailbox client (pull, apply, answer, publish table updates); the cloud-safe validator and compiler for flows; publish, unpublish and run history; consent texts per feature; a "Cloud" page (the navigation entry exists for Hero and Super Hero, shown as planned).
- Phone app: the message channel (5.4), sealing and the gateway client in the app; the outbox learns a second way out ("to the cloud") and a third state ("waiting for your computer").
- Nothing changes for Free, for an install without consent, or for the suite.

## 8. Cloud backup (short)

The existing backup archive, encrypted on the computer with a passphrase the person chooses, uploaded in parts, listed, downloaded, deleted. The gateway stores bytes it cannot read. Restore on a new computer downloads and uses the existing restore. Open: how many GB per edition (section 12). Shares sections 4, 9 and 10 with the rest.

## 9. What the gateway holds, and who can read it

| Kept | Readable by the operator? |
|---|---|
| Licence id, plan, status, the public keys of the devices, when they last called | yes |
| Mailbox: sealed entries and table updates between phone and computer | no (sizes and times only) |
| Backups | no (sizes and times only) |
| Cloud flows: their compiled steps, their addresses, their variables and outputs during a run, the bodies of incoming webhooks | **yes** |
| Secrets of cloud flows | **yes, technically** (encrypted with a key on the same host) |
| Logs | request line, licence, outcome, sizes; never bodies, never keys |

- Withdrawing consent for a feature on the computer deletes that feature's data at the gateway (one call; checked by a test). An ended licence: data kept for 30 days, then deleted (O-H5).
- Rate limits per licence and per address; a failed signature costs the caller a growing wait.
- Shared hosting means the host's staff and, if the host is badly separated, its other customers are part of the risk. Whether shared hosting is acceptable for this at all is a question for the outside review, not for this plan.

## 10. Calls (first list)

All under `/v1`, HTTPS, JSON unless bytes. Every call except the webhook addresses carries the device signature of section 4.

| Call | For |
|---|---|
| `POST /register` | the computer's first call: licence answer and device key |
| `POST /devices`, `DELETE /devices/{id}` | the computer adds and removes its phones |
| `GET /account` | plan, amounts used, what is stored |
| `DELETE /account/{feature}` | consent withdrawn: delete that feature's data |
| `POST /mail/{to}`, `GET /mail?after=`, `POST /mail/ack` | the mailbox |
| `POST /mail/parts`, `GET /mail/parts/{id}` | large sealed files in parts |
| `PUT /flows/{id}`, `DELETE /flows/{id}`, `GET /flows` | publish, unpublish, list |
| `GET /flows/{id}/runs` | run history |
| `PUT /flows/{id}/secrets` | a flow's secrets (write only; never read back) |
| `POST /hook/{id}/{token}` | incoming webhook (no device signature; its own secret) |
| `POST /backups/parts`, `GET /backups`, `GET /backups/{id}`, `DELETE /backups/{id}` | backup |
| cron: `php cron.php` | due schedules, continuing runs, clean-up, the daily licence check |

## 11. Build order, with what proves each part

Each part ends with tests that run on the development PC (PHP's own server, a throw-away MySQL in the project folder) and a check that drives the real computer and the phone app (emulator) against that gateway. None of it touches a real host until the owner names one.

| Part | Built | Proved by |
|---|---|---|
| G1 | The gateway's skeleton: schema, licence answers verified in PHP, device registration, signed requests, limits, logs | The same signed answers accepted by Node and PHP (shared cases); a Free, expired, altered or replayed request refused; a second install handled as the licence service says |
| G2 | The mailbox, and the computer's side of it | Mail arrives once and in order; lost confirmations do not duplicate; 30 days; the gateway's database dump contains none of the row contents (searched for known values) |
| G3 | The phone app's side: channel, sealing, "to the cloud" | Emulator, home network away: a row entered on the phone reaches the computer exactly once through the gateway; a conflict comes back and is asked on the phone; a removed phone's mail cannot be opened |
| G4 | Table updates from the computer to the phone | A row changed on the computer shows on the phone away from home |
| G5 | Cloud flows: validator and compiler on the computer, evaluator and runner in PHP, schedule and webhook, write to my computer | The shared formula cases pass in both; a flow outside the cloud set is refused at publish with the reason; a run survives being cut after every step; the 9th flow on Hero is refused; HTTP to a private address is refused |
| G6 | Consent, withdrawal and deletion; the Cloud page; backup | Nothing is uploaded before consent; withdrawal empties the gateway for that feature; a backup restores on a second install |
| G7 | First run on the owner's host; outside security review | Needs the owner |

Spec exit checks of P9 map to: 1 (G1, G5), 2 (G6), 3 (G6), 4 (G2 to G4), 5 (G7).

## 12. Decisions

### Open, needing the owner (nothing readable is stored for anyone before these)

| | Question |
|---|---|
| O10 (from the main spec) | Where the gateway is hosted, in which country the data lies, how long it is kept, who at our side may access it. Text for a lawyer |
| O-H1 | Decided (D89): the owner's shared PHP hosting, MariaDB, FTP. Still to check there: PHP 8.1 or newer with sodium, cron once a minute, outbound HTTPS, uploads of 4 MB, FTP over TLS |
| O-H9 | Amounts per edition besides 8 and 40 cloud flows: runs a day, mailbox size, backup size |
| O-H10 | An outside security review before real users (required by the main spec) and who does it |
| O-H11 | The address (domain) of the gateway, which is built into every copy of the product |

### Defaults chosen, owner may change

| | Default |
|---|---|
| O-H2 | Plain PHP without a framework |
| O-H3 | The gateway re-checks each active licence with the licence service once a day (a new read-only call there) |
| O-H4 | The computer asks for its mail every 20 seconds while cloud sync is on |
| O-H5 | Unconfirmed mail kept 30 days; data of an ended licence deleted after 30 days; run history 30 days |
| O-H6 | Built without a library: the app asks the main page for requests and gives answers to the main page (`evaluateJavascript`); a page can only signal that it has something |
| O-H7 | No workspace data readable at the gateway in the first version: cloud flows cannot read tables |
| O-H8 | "Notify" in a cloud flow is a message for the person's devices, not an email or a push |
| O-H12 | Cloud flows: schedule and webhook triggers, the steps of 6.2, limits of 6.3 |

## 13. What this plan does not know

- No PHP host was examined; the limits in section 2 are the usual ones, not measured ones.
- How late cron runs on the chosen host, and how many requests a minute it allows, decide whether 20 seconds between mail checks and minute-exact schedules are realistic.
- The size of table updates for real workspaces was not measured; large tables may need a different way than sending rows.
- Costs: storage and traffic per licence against a one-time price are not calculated here. A one-time price with a service that costs every month is a business risk the owner should look at before selling cloud features.
- iPhone is not planned; the phone side here is Android only.
