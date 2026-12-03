# PA Studio: Community, Circles and chat (plan, revision 2, 2 Dec 2026)

Status (2 Dec 2026): C0 to C3 are built; C4 to C7 are planned. Branch `claude/personal-edition-1f0fd5`. Builds on `personal-spec.md`,
`personal-gateway-spec.md` (the PHP gateway) and `personal-one-person-audit.md` (multi-person UI shown today).

Revision 2 (owner, 2 Dec 2026): everything stays on the PHP hosting; a pending flag per profile; an open conversation
refreshes every second and ends on a click or after inactivity; customer data stays on the device, only platform data
is in the cloud; one mechanism per job, no duplicates.

## 1. The idea

PA Studio stays **one person per install** (the computer and their own phone). Every person also gets a **platform
account** at our gateway, to find other professionals, connect, talk, and work together in **Circles**: a professional
network with an apps marketplace. It is a platform: we run the directory, the relay and the rules; people keep their
own data on their own devices. The later **Enterprise** edition uses the **same accounts**.

## 2. Where data lives (the rule everything else follows)

| On the person's devices only | At the gateway (cloud) |
|---|---|
| Apps, tables and their rows, files, notes, whiteboards, automations, dashboards, connections and their keys, backups | Platform account and profile, connections, Circles and their members, messages, tasks sent to another person, posts, listings of public apps |

- The gateway never receives workspace data by itself. Something leaves the device only when the person **shares** it
  (to a Circle, a connection or as public), and the screen says so at that moment.
- What is private at the gateway (direct messages, private Circle messages, tasks, shared packages) is stored **sealed**:
  only member devices can open it. What is public (profile, posts, public listings) is stored readable.
- Cloud sync / cloud flows / cloud backup of the gateway spec are a separate, paid feature and are not part of this.

## 3. Words

| Word | Meaning |
|---|---|
| Install | One copy of PA Studio on one computer with its paired phones. One local sign-in. |
| Platform account | The person's identity at the gateway: `@handle`, name, headline, photo. One per person, in Personal and Enterprise. |
| Connection | Two accounts that both agreed (request, accept). Needed before a direct message. |
| Conversation | An ordered list of messages with a member list. A direct message is a conversation of two; a channel is a conversation of a Circle. **One class for both.** |
| Circle | A named group of accounts with an owner, admins, members, settings and channels. |
| Post | A public update on a profile and in the feed. |

## 4. What goes, changes and stays in the product

**Goes** (refused by the server in Personal and gone from the screens): local users, roles, teams, departments, org chart,
service accounts, extra environments, licence seats, table security per role, row ownership and record sharing,
"run as" / "who may run it", connection Access tab, dashboard viewer roles, approvals, presence, the Admin console's
people sections, wording about "an administrator".

**Re-pointed, not rebuilt** (the screen parts exist; they get the platform as their source instead of local users):
| Existing part | Becomes |
|---|---|
| Chat dock and chat screens (`ChatDock`, chat UI) | Conversations: direct messages and Circle channels |
| People picker (tasks, notes, flows) | Picks from my connections and Circle members |
| Share dialog (notes, rows, dashboards) | "Share to a Circle / a connection" (sends a sealed package) |
| Task "Assign to", task comments | Assign to a Circle member; comments travel with the task |
| Notification centre | Shows platform events (message, task, request, invite) |
| "Save as template" package format | The one package format for every shared or public asset |

**Stays:** sign out, change password, passkeys, phone pairing, local sync, backups, kiosk dashboard links.

## 5. The gateway side: four building blocks, used by everything

No feature gets its own pipeline. Everything below is built from these four, next to what the gateway already has
(`gw_devices` and the signed-request check `gw_authenticate`, `gw_rate` limits, `gw_log`, the signed licence answer).

### 5.1 Account and devices
- `pf_accounts`: id, handle, name, headline, photo, status, the licence it came from. An account is made from a
  verified e-mail (the sign-up that already issues licences) and is linked to an install once.
- A device proves itself with the key it **already has** for the gateway (`gw_devices`): no password, no second key.
  `gw_devices` gets one column: the account it belongs to. The computer adds its phones as it does today.
- **Writes** (send, connect, change a Circle) use the existing signed request (signature, time, nonce used once).
- **Reads that repeat** (the pulse and the open conversation, below) use a **short ticket**: the device signs once and
  gets a ticket valid 10 minutes, bound to that device (an HMAC made by the gateway; nothing stored). Reason: the signed
  request writes a nonce row on every call, which is right for writes and wasteful once a second. A ticket can only read
  what that device may read; it cannot write.

### 5.2 The event log and the pending flag
- `pf_events`: one row per thing a person must learn about (account, number, kind, reference). Kinds: message, task,
  connection request, Circle invite, asset shared, moderation notice. Numbers rise per account.
- **The pending flag.** `pf_accounts.last_event` holds the newest number; each device row holds the number it has seen.
  **Pending = last_event is greater than what this device has seen.** It is kept per device because a person has a
  computer and a phone: one shared yes/no would be cleared by the phone before the computer saw it.
- **Pulse:** `GET /v1/pf/pulse` with the ticket answers in one indexed read: `{ pending, last_event }`. It is the only
  thing an idle device asks: every 15 s while the window is in front, every 60 s in the background, every 30 s on the
  phone while the app is open. Only when pending is set does the device fetch the events. No pending, no other request.

### 5.3 Conversation (one class: direct messages and channels)
- `pf_conversations` (id, kind dm | channel, circle or null, sealed yes/no), `pf_conversation_members` (account, the
  number read up to, muted), `pf_messages` (conversation, number, sender, body, at, edited, deleted).
- A message is stored **once**, whatever the number of members. Sending it raises `last_event` for the other members
  in one statement.
- **Active conversation.** While a conversation is open on screen, the device asks
  `GET /v1/pf/conversations/:id?after=<number>` **once a second** with the ticket: one indexed read, an empty answer
  when nothing is new. It **ends** when the person clicks **End conversation**, closes the screen, or after
  **2 minutes without typing, sending or receiving** (then a line says "Paused. Click to continue" and the device is
  back on the pulse). At most one active conversation per device; the server refuses a faster rate (`gw_rate`).
- No typing indicators, no "online" dots in the first version: they would double the requests for little use.

### 5.4 Sealing (private content the gateway cannot read)
- Direct message: sealed for each device of both people (libsodium boxes; the device keys exist).
- Sealed channel: a Circle key, handed to each member device sealed for it, **replaced when a member leaves or is
  removed**, so they cannot open anything new.
- Shared package and task: sealed the same way as a message of the conversation they are sent in.
- A report of abuse in a sealed conversation carries the reported messages, opened by the reporter's device. We read
  nothing else.

## 6. The Circle class

One class; every Circle is an object with its own settings. Enterprise organisations will be the same class with
company settings.

```
Circle
  id, handle, name, description, icon
  owner            one account (can hand over)
  admins           accounts (the owner is always one)
  members          accounts
  settings
    visibility     private (invite only, not in search) | listed (in search, join by request)
    join           invite | request | link (expires)
    whoCanInvite   admins | members
    whoCanShare    admins | members         (assets)
    whoCanAssign   admins | members         (tasks)
    sealed         yes (default for private) | no (listed Circles may be open)
    memberLimit    by edition
  channels         conversations: { name, kind: text | announcements | tasks, whoCanPost: everyone | admins }

  methods  (each is one signed call, one permission check, one audit row)
    addMember / removeMember / leave / promoteAdmin / demoteAdmin / transferOwner
    invite / acceptInvite / requestJoin / approveJoin / rejectJoin
    createChannel / renameChannel / archiveChannel
    shareAsset / unshareAsset / assignTask
    mute / ban / report
    archive / delete
```

Rules for every Circle: only admins change settings and members; the owner cannot be removed; a removed member loses
the channels and the shared assets at once. Posting, editing, reacting and pinning are methods of **Conversation**, not
of Circle: a channel inherits them, so nothing is written twice.

## 7. Tasks and assets across people

Both travel as **messages of a special kind** in a conversation, so they need no tables or calls of their own beyond a
status:
- **Task:** assigned in a Circle's tasks channel or to a connection. It lands in the assignee's own Tasks (computer and
  phone) as "from @handle". Status and comments go back the same way. `pf_tasks` holds only: message, assignee, status.
- **Asset:** an app, table structure (rows only if the person ticks it), automation, dashboard, print template,
  whiteboard, note or template, as one sealed package. Terms set by the sharer: `copy` or `use while member`.
  A live table that several people edit is not in this version (Enterprise).
- **Marketplace purchases** can be shared only as far as the seller's terms allow (`none` or `circle, n seats`); the
  gateway counts the seats.

## 8. Visibility of apps and assets

| Status | Who sees it | Where it is stored |
|---|---|---|
| Private (default) | Only me | Only on my devices |
| Circle | Members of the Circles it is shared to | Sealed package at the gateway |
| Public | On my profile and in search; anyone may install it, or buy it if it is on the marketplace | Readable package at the gateway |

Public is not the same as selling: the marketplace keeps its own terms and review. A public listing passes automatic
checks and has a report button.

## 9. Profiles, search, connections, posts

- **Profile:** handle, name, headline, photo, about, skills, links, public apps, posts. Each field public or connections only.
- **Search:** handle, name, headline, skills; listed Circles. Blocked and private never appear. Rate limited so the
  directory cannot be copied.
- **Connections:** request with a note, accept or ignore, remove, block. Direct messages only between connections.
- **Posts:** text, link, image, an app card; like, comment, share; a feed of connections and followed Circles.
- **Professional by rule:** real name, one account per person, report and block on every profile, post, comment and
  message, limits on new accounts, our moderation queue in the owner's admin centre.

## 10. Phone app (first version)

Inbox (direct messages and channels: read, reply), tasks assigned to me (open, done, comment), profile, search, my
Circles. The same pulse, the same active-conversation rule, the phone's own device key. No push in the first version
(the app learns of new things while it is open). Making Circles, sharing assets and admin work stay on the computer.

## 11. Security, as rules the code must keep

1. No password travels to the gateway. Devices sign; tickets are short, read-only and bound to a device.
2. Every write: signature, time window, nonce once, a size limit, a rate limit, and a permission check **at the gateway**
   (never trusted from the device). Every Circle method leaves an audit row.
3. All SQL through prepared statements (as today). All text shown in the product is escaped; links and images in posts
   go through an allow-list; no HTML from other people is ever rendered.
4. Private content is sealed on the device; keys never leave devices; the Circle key is replaced on every leave.
5. The gateway answers only what the asker may see: a private profile, a blocked person, a Circle one is not in, look
   exactly like "not found".
6. Uploads (photos, post images, packages): type checked by content, size limited, stored outside the web folder,
   served with a fixed content type.
7. Deleting the account deletes its platform data at the gateway; messages already delivered to other people's devices
   stay there (stated in the consent text).
8. Each rule above has a test in the gateway's PHP test suite before the feature that needs it ships.
9. An outside security review before real users (already required by the main spec).

## 12. Editions (default, owner may change)

| | Free | Hero | Super Hero |
|---|---|---|---|
| Account, profile, search, connections, direct messages, posts | yes | yes | yes |
| Join Circles | 3 | 20 | unlimited |
| Own Circles | 0 | 3 | 20 |
| Members per owned Circle | n/a | 25 | 100 |
| Share own assets into a Circle | no | yes | yes |
| Public apps on the profile | 1 | 10 | unlimited |

Free then uses our server for the community (not for workspace data). The consent text must say so.

## 13. Build order

| # | Package | What proves it |
|---|---|---|
| C0 | One-person gate on the server; multi-person options removed or re-pointed off (section 4) | Route tests: Personal refuses a second user, roles, teams, shares; screen tests show none |
| C1 | Gateway core: accounts, device link, ticket, event log, pulse | PHP tests: link with a signature; a ticket cannot write, expires, is bound to its device; pending is per device |
| C2 | Profile, search, connections, block | A blocked or private profile never appears |
| C3 | Conversation class + sealing + direct messages; the chat screens re-pointed; active mode (1 s, end, 2 min pause) | Stored bytes cannot be opened without a device key; the rate is refused above 1 a second; pause after inactivity |
| C4 | Circle class with channels and the replaced key on leave | Every method's permission has a test; a removed member opens nothing new |
| C5 | Tasks and assets as message kinds; visibility private / Circle / public | Task round trip computer to phone; unshareable purchase refused; a private app is never listed |
| C6 | Posts, feed, reports, moderation queue | A report reaches the admin centre; limits on new accounts |
| C7 | Phone: inbox, tasks, profile, search | Exit check on the Android build |

C0 can start now. C1 to C3 is the first release that is visibly "community".

## 14. Decisions

Decided (owner, 2 Dec 2026): PHP hosting only; pending flag; 1 second refresh while a conversation is open, ended by a
click or inactivity; workspace data stays on the device.

| | Still open | Default |
|---|---|---|
| C1 | Editions table (section 12) | As proposed |
| C3 | Private messages sealed so that we cannot read them (reports carry the messages) | Yes |
| C4 | Messages from people one is not connected with | No |
| C5 | Marketplace assets shareable in Circles only by the seller's terms, with seats | Yes |
| C6 | Public apps: automatic checks and reports, no manual review | Yes |
| C7 | Push notifications on the phone (needs Firebase and a Google account of ours) | Not in the first version |
| C8 | Real name, unique handle, minimum age 18 | Yes |
| C9 | Where the data lies, retention, deletion, grievance contact, terms of use: **a lawyer**. A social platform has legal duties of its own (intermediary rules in India and elsewhere) | Nothing public goes live before this |
| C10 | Who reviews reports and how fast | The owner, from the admin centre |
| C11 | Inactivity before an open conversation pauses | 2 minutes |

## 15. What this plan does not know

Whether the shared host accepts one request a second from every open conversation (hosts limit processes and requests
per account). The pulse and the conversation read are each one indexed query to keep them as light as PHP allows, but
the limit must be **measured on the host before C3 ships**; if it is too low, the rate becomes 2 or 3 seconds, which
is a setting, not a redesign. Storage for photos and packages on the host: a limit per account until measured.

## 16. What is built

**C0 (2 Dec 2026).** `server/core/personal/one-person.ts`: one gate in the router refuses every write for several people
(test over the whole route table). Screens: one flag, `useOnePerson()` (`src/portal/personal/onePerson.ts`). The admin
console is gone in PA Studio: Backups, Email, Jobs, Automation runs, Event runs, Logs and Usage are sections of
Settings. No built-in templates. A forgotten password is reset with the licence the copy runs on, only on the computer
itself (`POST /personal/reset-password`).

**C1 (2 Dec 2026).**
- Gateway: `gateway/site/app/platform.php` (calls under `/v1/pf/`), tables `pf_accounts`, `pf_seen`, `pf_events`,
  `pf_audit`. The account belongs to the licence (one licence, one person, one account), so `gw_devices` needed no
  new column: a device of the licence is a device of the account. The Free edition registers its computer and gets an
  account, and still no cloud feature. Settings: `ticket_secret` (required for tickets), `platform_plans`,
  `ticket_ttl_ms` (10 minutes), `rate_ticket` (90 reads a minute per device), `pf_event_keep_ms` (90 days).
- A read with a ticket costs: one HMAC, one small write to the brake (`gw_rate`, a fixed row per device) and one
  indexed read. No nonce row, no log row. The brake is the one write left; it is what stops a device that asks too fast.
- Computer: `server/core/community/index.ts`, routes under `/personal/community`. The gate is `communityEndpoint()`
  (`personal/edition.ts`): every edition, after the person joined. One device key for cloud sync and the community
  (`gatewayDevice()` in `cloud/index.ts`). Timer: the pulse every 30 seconds while joined.
- Screen: Community (`src/portal/personal/CommunityPage.tsx`): join, the account, notices, leave.
- Tests: `server/core/cloud/platform.php.test.ts` (10), `server/core/community/community.integration.test.ts` (9).

**Not done in C1:** the host is not updated (the owner deploys; `ticket_secret` must be set in the host's
`config.php`); the phone has no community screens (C7); the consent text is a draft for the lawyer (C9); the 30 second
pulse of the computer becomes 15 seconds in the foreground when conversations arrive (C3).

**C2 (2 Dec 2026).**
- Gateway: `gateway/site/app/people.php`, tables `pf_profiles`, `pf_search`, `pf_connections`, `pf_blocks`.
- The profile: about (2000 characters), skills (20), links (5, https only); each part shown to everybody or to
  connections; `listed` on or off. Name, handle and headline are shown to whoever may see the account at all.
- Who sees whom is ONE function, `pp_visible`: the person, their connections and people they asked always; everybody
  else only while the account is listed and in use; never across a block. Not seen answers exactly like not there.
- Search reads `pf_search` only: a row exists only for a listed account in use and holds only its public text (handle,
  name, headline, public skills), so a hidden profile cannot show up by a mistake in a query. Matching is "contains",
  without an index: fine for thousands of accounts, to be replaced by a word index when there are many more.
- Connections: ask (with a note), accept, ignore, remove. An ignored request stays "sent" for its sender and never
  reaches the other person again, also not after taking it back and asking again.
- Blocking ends the connection, hides both from each other, and tells nobody.
- Brakes per account: 30 searches and 120 profile views a minute, 20 new requests a day, 50 requests waiting.
- Computer: the same calls under `/personal/community/people`, `/connections`, `/blocks`. Nothing of other people is
  kept on the computer; the person's own profile parts are kept with the account.
- Tests: `server/core/cloud/people.php.test.ts` (9), `server/core/community/community-people.integration.test.ts` (7).

**Not in C2:** the profile photo (it needs the upload store that posts and shared packages need too: built once, in
C5 or C6); public apps and posts on the profile (C5, C6); listed Circles in the search (C4); our own moderation
screen to suspend an account (C6; the gateway already honours `status = suspended`, but a suspended account's search
row is only removed when that screen is built: until then the search query itself leaves suspended accounts out).

**C3 (2 Dec 2026).**
- Gateway: `gateway/site/app/conversation.php`, tables `pf_device_keys`, `pf_conversations`, `pf_conv_members`,
  `pf_conv_keys`, `pf_messages`. One Conversation class; only the kind `dm` exists so far (channels come with C4).
- **Changed from section 5.4:** a device has a second key, for encryption only (ECDH P-256), signed with its identity
  key. The identity key (Ed25519) cannot be used for encryption without a library on Android and in a web page; ECDH
  P-256, HKDF and AES-256-GCM exist everywhere. Signing in is unchanged: still the one device key, no password.
- A conversation has ONE key (per epoch), handed to each member device sealed for that device, instead of sealing
  every message once per device. It is made once (the first opener), handed on only by a device that holds it and
  never replaced by a hand-over. A new epoch (for a Circle when a member leaves) is the same call with `create`.
- A message: sealed on the device with the conversation key; the seal covers the conversation, the sender, the epoch
  and the message's own id. The gateway numbers the messages; a message sent twice is stored once.
- One event per stretch of unread messages (`pf_conv_members.notified`), not one per message.
- The open conversation: `GET /v1/pf/conversations/{id}/messages?after=N` with the ticket: one HMAC, one small write
  to the brake, one indexed read that is also the membership check. The brake (`rate_ticket`, 90 a minute per device)
  lets one read a second through and not two. The computer adds its own rule (700 ms between reads of a conversation)
  so a screen that asks too fast never reaches the gateway.
- A direct message needs a connection: no longer connected, it stays readable and takes nothing new; blocked, it is
  gone from both lists. A deleted account's sealed text is removed.
- Computer: `server/core/community/seal.ts` (the sealing), `conversations.ts` (keys and routes under
  `/personal/community/conversations`). Keys are kept in `<workspace>/community-keys.json`, each sealed with the
  workspace's secret key. The screens get plain text from the computer's own server only.
- The 2 minute pause and "End conversation" are the screen's rule (`src/portal/personal/communityChat.ts`), tested as
  a pure state machine.
- Tests: `server/core/cloud/conversation.php.test.ts` (10), `server/core/community/seal.test.ts` (3),
  `server/core/community/community-messages.integration.test.ts` (8).

**What the sealing does not give (to be said to users as it is):** the list of a person's devices comes from the
gateway. Whoever controls the gateway could add a device and be handed a key. Sealing protects everything that is
stored (a copy of the database, the hosting company, a break-in that reads files); it is not a protection against the
operator acting on purpose. Closing that needs people to compare device codes with each other; not built.

**Not in C3:** the suite's chat screens were NOT re-pointed (section 4): they are built around channels, threads and
mentions of many people in one install; a small Messages tab in Community was less code and less risk. Editing a
message, attachments, "read" marks shown to the other person, typing signs. Messages are not kept on the computer:
they are read from the gateway when a conversation is opened. The phone (C7).

### C4, built on 2 Dec 2026: Circles

- **One class at the gateway** (`gateway/site/app/circle.php`): `pf_circles`, `pf_circle_members` (role owner, admin
  or member; state member, invited, requested or banned), `pf_channels`. Every method is one signed call with one
  permission check and one row in `pf_audit`.
- **Who may do what.** Everybody with an account: make a Circle when the plan allows, find listed Circles, ask to
  join. A member: read, write where the channel allows, leave, invite when the Circle lets members invite. An admin:
  settings, invite, approve, reject, remove a member, ban, lift a ban, channels. The owner only: make or unmake an
  admin, remove an admin, hand the Circle over, delete it. The owner cannot leave or be removed. Changes are made on
  the computer; accepting, declining, asking and leaving work from any device.
- **Invitations go only to a connection of the inviter.** A private Circle answers "not found" to everybody outside.
- **Limits by plan** (`circle_limits` in the gateway's settings; section 12): Circles a person may be in, may own,
  and people per owned Circle (members and open invitations count).
- **A channel is a conversation** (`kind` channel) whose members are the Circle's members: text or announcements
  (admins write), archived (read only). Nothing in conversation.php was written twice.
- **Joining later:** a member is given nothing that was written before they joined (the gateway filters by the time
  of joining). Their computer starts a key of its own for each channel at once, so nobody has to be online to hand
  one over.
- **Leaving** (or removed, or banned): out of every channel in the same transaction, the sealed keys of their
  devices deleted, and each channel marked `rekey`: it takes no message until a member device has made the next key
  for the devices that remain. The computer does that by itself with the next message.
- **Earlier keys** stay on the computer beside the newest one (sealed), and the gateway still gives a device the
  copy it was given for an earlier epoch (`GET .../keys?epoch=N`), so what was written before a key change stays
  readable to those who were there.
- Computer: `server/core/community/circles.ts` (routes under `/personal/community/circles`), keys per epoch in
  `conversations.ts`. Screens: the Circles tab in Community.
- Tests: `server/core/cloud/circle.php.test.ts` (7), `server/core/community/community-circles.integration.test.ts` (7).

**Changed from the plan:** every channel is sealed (no open channels for listed Circles yet: one path, less code).
A Circle has no handle and no icon; it is found by name and description. `whoCanShare` and `whoCanAssign` come with
C5, where sharing and tasks are built. A blocked person in the same Circle still sees your channel messages (as in
any group); blocking stops direct messages and invitations.

**Not in C4:** joining by link, muting, reports (C6), archiving a whole Circle, a tasks channel (C5), notices to
all members when somebody joins or leaves. A computer that was set up again cannot read channel messages from
before, unless it is still the newest key. The phone (C7).

### C5, built on 2 Dec 2026: tasks, shared assets, private / shared / public

- **Message kinds.** A task and an asset are messages of a kind in a conversation (a connection or a Circle's
  channel), so who may send, read and delete them is the conversation's rule. The gateway adds only what it must know
  without reading: `pf_tasks` (who it is for, how it stands) and `pf_packages` (sealed bytes of a conversation).
  Gateway: `gateway/site/app/share.php`. Computer: `server/core/community/share.ts`.
- **Task.** Title, details and due date are in the sealed message. The assignee sets open, done or declined; the
  sender cancels or opens it again. A task for me becomes one of my own Tasks on the computer, once ("From
  @handle"); finishing it there tells the sender; a cancelled one is cancelled here. This is looked after whenever
  the list of tasks is asked for (the Tasks page and the Community page ask), not by a timer.
- **Asset = one of the person's own templates** (an app, a table, an automation, a dashboard, a print template, a
  whiteboard or a note: definitions only, never rows, never secrets; never a connection). It is packed, sealed with
  a key of its own and sent as a package; the key travels inside the sealed message. Taking it makes a template that
  says who it came from. No new package format was needed.
- **Not shared on.** A template that came from somebody else cannot be shared or made public from here: that is its
  maker's to do. This is the rule that stands in for "the seller's terms" until the marketplace sells anything.
- **By plan:** sharing into a Circle needs Hero or Super Hero (`share_plans`); between two connected people every
  edition may. All sealed packages of one account: 20 MB (`package_total_bytes`). One package: about 500 KB packed.
- **Private / shared / public.** Everything is private until the person acts. "Shared" = sent sealed into a
  conversation. "Public" = a listing (`pf_listings`) whose definition the gateway can read, checked when it is sent
  (a packed PA Studio package of the right shape, at most 5 MB unpacked), limited by plan (1 / 10 / unlimited),
  found by search and per person, counted when fetched. `<workspace>/community-shared.json` remembers what was
  shared where, so each template shows its state.
- **Reports.** Anybody may report a listing (one report per person). Enough different reporters (5,
  `listing_reports_hide`) hide it; its maker still sees it, marked. The rows are in `pf_reports` for the moderation
  queue of C6.
- Tests: `server/core/cloud/share.php.test.ts` (6), `server/core/community/community-share.integration.test.ts` (6).

**Changed from the plan:** only the term `copy` exists; `use while member` (taking an asset back when somebody
leaves a Circle) is not built: what was taken stays. Seats for marketplace purchases are not built: nothing is sold
yet, and what came from somebody else is simply not shared on. Comments on a task are ordinary messages in the same
conversation. The "status" belongs to a template, not to an app directly: an app is saved as a template first, then
shared or made public.

**Not in C5:** tasks reaching the phone (C7; the gateway part, `GET /v1/pf/tasks`, is ready for it). A tasks channel
of its own kind. Lifting a "hidden" mark (the moderation queue, C6). Installing a public template checks its shape;
its content is checked by the same code that checks any template when it is used. The texts shown before making
something public are a draft for the lawyer (decision C9).

### C6, built on 2 Dec 2026: posts, pictures, reports, the owner's queue

- **Posts are not sealed.** They are written to be read by many, and the gateway must be able to check and take down
  what is reported. Gateway: `gateway/site/app/posts.php`. Computer: `server/core/community/posts.ts`.
- **A post:** text (2000 characters), one https link (kept and shown as text, never fetched, no preview), one
  picture, a card of one of the writer's own public templates. For everybody or for connections. Likes; comments
  (500 characters), deleted by their writer or the post's writer. No HTML is taken or given anywhere.
- **The feed:** my own posts and my connections'; or the newest public posts. One person's posts on their profile.
- **Pictures** (a profile photo, one per post): the type is decided by the content (JPEG, PNG or WebP only), at most
  400 KB and 4096 pixels a side, kept in the database (not in the web folder), given out only as data with the type
  the gateway found. The screens make them small before sending and show them as data pictures.
- **New accounts** (the first 7 days, `new_account_ms`): 3 posts, 20 comments and 5 connection requests a day,
  instead of 20, 200 and 20.
- **Reports** (`gateway/site/app/moderation.php`): of an account, a post, a comment, a public template, a Circle or
  a message. One per person and thing; only of what the reporter can see; never of one's own. A message is sealed,
  so the reporter's computer sends the text it opened; the screen only names the message. 5 different reporters
  (`reports_hide`) hide a post, a comment or a public template until the owner has looked.
- **The owner's queue:** commands `mod-queue`, `mod-resolve` (dismiss, hide, restore, suspend, unsuspend) and
  `mod-account` on the existing owner API, each written to the audit log; the person concerned gets a notice. A
  suspended account can do nothing and is not found. The **Admin Centre** has a Reports page with these buttons;
  `scripts/licence/admin.mjs` has the same commands.
- Tests: `server/core/cloud/posts.php.test.ts` (6), `server/core/community/community-posts.integration.test.ts` (4),
  the Admin Centre package test (13, one new).

**Changed from the plan:** no "share" of a post (a repost); no feed of followed Circles (Circles have no posts).
There is no review before something shows: limits, reports and this queue (decision C6).

**Not in C6:** editing a post; link previews; several pictures; mentions; a notice for a like; an appeal by the
person concerned (they write to support); the phone (C7). What the owner must settle with a lawyer before this is
public (decision C9): the terms for what may be posted, how fast reports are looked at, and how long reports are kept.

### C7 part 1, built on 2 Dec 2026: the community on a paired phone, through the computer

The phone app (phone/android) is a small native shell that shows the computer's own pages and holds the keys. So C7
comes in two parts, and this is the first.

- **What it gives:** while the phone reaches the computer (at home, on the same network), the phone's menu has
  Community, in a phone layout: Messages (direct and Circle channels, the same once-a-second rule), Circles, Tasks,
  Feed, Find people, Connections, Notices, Profile (read only). The computer does the sealing; the phone never
  holds a community key in this part.
- **The rule is on the server** (`server/core/community/phone.ts`): a phone reads and answers. Joining or leaving,
  the profile and photo, making or changing a Circle, its people and channels, sharing or taking templates, public
  templates, unblocking and ending a connection are refused for a phone (403), whatever a screen shows. A test names
  every community route as allowed or refused, so a new route cannot reach a phone unnoticed.
- Tests: `server/core/community/phone.test.ts` (4), one more block in `server/core/devices/devices.integration.test.ts`,
  check H8 in `scripts/exit-check/personal-p7.mjs` (a second browser at phone size).

### C7 part 2, built on 2 Dec 2026: the community on the phone away from home

- **A device of its own, in every edition.** At home, the phone app asks the computer to register the phone's own
  key at the gateway (`POST /personal/community/phone`, `server/core/community/phone.ts`). The computer answers with
  the gateway's address and the ids: no key, no secret. Removing the phone on the computer removes it at the gateway.
  The gateway needed no change: a phone its computer added is a device of the same licence, so of the same account,
  with its own "seen" mark, its own encryption key and its own copy of each conversation key.
- **The Android app** (`phone/android`): `CommunitySeal.java` is the sealing of `seal.ts` again (ECDH P-256, HKDF,
  AES-256-GCM, with what Android has, no library); `Community.java` does the calls with the phone's own device key
  and keeps the box key and the conversation keys in the keystore-sealed store. A channel it has no key for gets a
  key of its own; a direct message it has no key for stays locked until the computer or the other person opens it.
- **The pages never see a key.** They ask through the channel that existed for cloud sync (the main page only):
  a request of type `community` with the same paths and answers as the computer's routes
  (`src/phone/cloud-bridge.ts`, `src/portal/personal/communityTransport.ts`). One transport: the computer at home,
  the bridge when the phone cannot reach it.
- **Away from home works:** the account and notices, messages (direct and channels), tasks (list, give, done or
  decline), Circles (list, accept, decline, leave), people (find, profile, connect, accept, block), reports. **Waits
  until home:** the feed, pictures, and everything that stays on the computer anyway.
- **Both sealings read each other:** `server/core/community/phone-vectors.test.ts` makes values with seal.ts that the
  Android tests open, and opens what the Android tests sealed.
- Tests: Android unit tests (`CommunitySealTest` 4, `CommunityTest` 9, with a gateway played in memory),
  `server/core/cloud/phone-community.php.test.ts` (2, the real PHP gateway), `phone-vectors.test.ts` (2).

**Not proven yet, and why:** the phone app against a REAL gateway on a device or emulator. The app reaches the
gateway over https with a certificate from an authority only, and the live gateway is not deployed; a test gateway
on this computer has no such certificate. So the path is proven in pieces (the Java against a played gateway, the
gateway against phone devices, the two sealings against each other), not end to end. First thing to do once the
gateway is deployed: pair an emulator, leave "home", send and read a message.
**Not in this version:** push notifications (the app learns of new things while it is open), the feed and pictures
away from home, tasks landing in the phone's own task list while away (they show in Community; they land in Tasks
on the computer).

### The gaps filled on 3 Dec 2026

Everything below was listed above as "not in" or "not proven". The lists above are left as they were written; this
section says what is closed now and what is still open.

**Messages** (`conversation.php`, `conversations.ts`)
- **Edit a message:** its writer, a plain message, within 15 minutes (`message_edit_ms`). Same id and number, sealed
  again with the current key, shown as "edited". Each conversation has a change counter (`rev`); the once-a-second
  read brings what changed since (edits and, new, deletions) without any extra write.
- **"Read":** in a direct message the read answers how far the other person has read; shown under my last message.
- **Mute** a conversation or a channel, per account: no notice for new messages there; unread counts stay.
- **Device codes:** each device has a code from its identity key (SHA-256, four groups of five digits). The computer
  remembers which devices of another person it sealed a key for (`community-devices.json`). A new device shows a
  line in the conversation with "Seen", and a panel lists my codes and theirs to compare. It informs; it does not
  hold a key back.

**Circles and sharing** (`circle.php`, `share.php`, `circles.ts`, `share.ts`)
- **Join with a code:** an admin makes a code (20 characters, kept hashed, 7 days and 25 uses by default, at most 10
  open). Typed into "Join with a code". A new Circle setting says whether a code joins at once or asks for approval.
- **Archive a Circle** (owner): read only, no invitations, not found; members can read and leave. Brought back.
- **Notices when somebody joins or leaves:** to the owner and admins; to everybody up to 50 members.
- **"Use while a member":** a template shared into a channel can be for as long as the taker is a member. The taker's
  own computer removes it after they are out and says so. What was already made from it stays.
- **A tasks channel:** a channel that takes tasks only and shows as a task list.

**Posts and moderation** (`posts.php`, `moderation.php`, `posts.ts`)
- **Edit a post** (text, link, who sees it), shown as "edited"; a report keeps the words as they were reported.
- **Up to 4 pictures** on a post. **Mentions** (@handle, at most 5, a notice only to who may see the post).
  **A notice for likes** (one per post until looked at). **Repost** of a public post, with words of one's own.
- **Appeal:** once per decision, in the owner's queue (Admin Centre and `admin.mjs`). It is the one thing a
  suspended account can still do.

**The phone app**
- **The feed and pictures away from home:** `Community.java` reads the feed, a person's posts, a post, writes a post
  with pictures, likes, comments, and brings pictures. The Feed tab stays when away.
- **Proven against a real gateway on the emulator:** `scripts/exit-check/personal-c7-android.mjs` (8 checks). The
  PHP gateway runs behind https with a test authority made for the run; only a debug build made with
  `-PabTestGatewayRes` trusts it, and a test shows a release never does. Cut off from the computer, the phone opens
  Community, writes a sealed message that a second account opens, and reads that account's message.

**Also:** several creations at the same moment can no longer pass an edition limit (whiteboards, tables,
automations, the one person).

**Still open, and why**
- Typing signs, attachments in messages, link previews (a link is never fetched, on purpose), open channels, a
  Circle's handle and icon, seats for purchases (nothing is sold yet).
- On the phone away from home: editing a message, mute, device codes, joining with a code, the task list of a tasks
  channel, editing and reposting a post, appeals. They work on the phone at home; the screens hide them when away.
- Push notifications (they need an account at a push service, the owner's to open). Tasks landing in the phone's own
  task list while away (the phone has no task list of its own without the computer yet).
- The emulator check starts with the app open; a cold start away from home and a real phone were not tried.
- Not checked by eye: the new screens were checked by their rule tests and typechecks, not all in a browser.
- The owner's: deploy the gateway, the lawyer's texts (C9), a real push service.

**Seen in a browser (3 Dec 2026):** `scripts/exit-check/personal-c8.mjs` opens the new screens against the real PHP
gateway with two more test accounts made in the script: messages (edit, "Read", changes arriving while open, mute,
device codes, the new-device line), Circles (a tasks channel, a code, joining with a code, archive), sharing ("use
while a member" and the removal), the feed (pictures, edit, mention, like notice, repost, a deleted original), an
appeal, and the page at 390 px. 25 checks. It found two faults, both fixed: pressing the tab that is already shown did
not close the open Circle or conversation, and a lent template stayed on the Templates page after it was removed.
Not covered by it: the paired-phone layout (that is in `personal-p7.mjs`), and `admin.mjs` itself (the owner commands
are sent directly).

Changed after it, and checked by it (26 checks now): the passing message (toast) of every page sits under the header
bar in the middle, not over the buttons at the bottom, and lets a press through; an error message still catches the
pointer. Something of mine that is hidden says who hid it: "Hidden after reports" while the reports alone hide it,
and "We looked at a report and hid this post" / "Hidden after we looked" (a public template) after a decision. The
gateway says which with `decided` on my own hidden post and listing: no report about it waits any more.
