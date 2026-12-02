# PA Studio: Community, Circles and chat (plan, 2 Dec 2026)

Status: plan only, nothing built. Branch `claude/personal-edition-1f0fd5`. Builds on `personal-spec.md`,
`personal-gateway-spec.md` (the PHP gateway) and `personal-one-person-audit.md` (what multi-person UI is shown today).

## 1. The idea in one paragraph

PA Studio stays **one person per install** (the computer and their own phone). What changes: every person also gets a
**platform account** at our gateway, so they can find other professionals, connect with them, talk, and work together
in **Circles**. In short: a professional network (like LinkedIn) with an apps marketplace, where the "work" people share
is what they build in PA Studio. It is a platform: we run the directory, the relay and the rules; people run their own
data on their own devices. The future **Enterprise** edition uses the **same accounts**, so a person keeps one identity
whether they work alone, in Circles, or inside a company.

## 2. Words

| Word | Meaning |
|---|---|
| Install | One copy of PA Studio on one computer, with its paired phones. One local sign-in. |
| Platform account | The person's identity at our gateway: `@handle`, name, headline, photo. One per person, across Personal and Enterprise. |
| Connection | Two accounts that both agreed to connect (request, then accept). Needed before a direct message. |
| Circle | A named group of accounts that talk and share regularly. Has members, admins and an owner. |
| Channel | A conversation inside a Circle (`#general`, `#tasks`, ...), like Discord. |
| Post | A public update on a person's profile or in the feed, like LinkedIn. |
| Organisation | (Enterprise, later) a company that has accounts as its people. Same accounts, same Circle class underneath. |

## 3. What stays, goes and changes in this version

### 3.1 Goes (the install's own multi-person machinery; there is only one local person)
From the audit, removed from the screens AND refused by the server in Personal:
- Local users (add, invite, reset codes, sessions of others), security roles, teams, departments, org chart, service accounts, environments beyond one, licence seats.
- Table security per role, row ownership and record sharing, "run as" / "who may run it" on flows, connection Access tab, dashboard viewer roles, approvals.
- The suite's local chat, presence, mentions, follows, "Share to chat".
- Settings: Mode at start, Presence, Administration links; wording about "an administrator" and "other people".

### 3.2 Changes (the same need, now met by the Community instead of local users)
| Today (local, multi-user) | In PA Studio |
|---|---|
| Assign a task to a local user | Assign a task to a **Circle member** (they see it on their computer and phone) |
| Share a note / row with a local user | Share an **asset** to a **Circle** (or a connection) |
| Local chat | **Circle channels** and **direct messages** through the gateway |
| Notify a person in a flow | Notify me, or post to a Circle channel |
| "Created by / Owner" columns | Hidden; a row shared in from a Circle shows "from @handle" |

### 3.3 Stays
Sign out, change password, passkeys, phone pairing, local sync, backups, TV/kiosk dashboard links, everything one person builds.

### 3.4 New
Platform account and profile, search people, connections, direct messages, posts/feed, Circles with channels,
asset sharing in a Circle, app visibility (public / private), phone inbox (messages + tasks assigned to me).

## 4. The Circle class

One class on the gateway; every Circle is an object with its own settings. Enterprise organisations later reuse it.

```
Circle
  id, handle (@circle-name), name, description, icon
  owner            account (exactly one; can transfer)
  admins           accounts (owner is always one)
  members          accounts
  settings
    visibility     private (invite only, hidden from search) | listed (found in search, join by request)
    join           invite | request (an admin accepts) | link (an invite link, expires)
    whoCanInvite   admins | members
    whoCanPost     everyone | admins            (per channel too)
    whoCanShare    admins | members             (assets into the Circle)
    taskAssign     admins | members             (who may assign tasks to whom)
    memberLimit    by edition (see 10)
  channels         [{ id, name, kind: text | announcements | tasks, whoCanPost }]

  methods
    addMember / removeMember / leave
    promoteAdmin / demoteAdmin / transferOwner
    invite / acceptInvite / requestJoin / approveJoin / rejectJoin
    createChannel / renameChannel / archiveChannel
    post(channel, message) / edit / delete / react / pin
    shareAsset(asset, terms) / unshareAsset / listAssets
    assignTask(member, task) / updateTask
    mute(member) / ban(member) / report(message)
    archive / delete
```

Rules that hold for every Circle: only admins change settings and members; the owner cannot be removed; a removed
member loses access to the Circle's channels and shared assets at once (already copied assets: see 6).

## 5. Messages and the real-time question

**Constraint (gateway spec, section 2):** our PHP hosting cannot keep connections open. There is no tunnel and no
WebSocket: everything is store and forward. So chat works by **polling**:
- An open chat asks for new messages every 2 to 3 seconds; in the background every 20 to 60 seconds; the phone app on
  its own timer. A message appears within about 3 seconds in an open chat. That is acceptable for work talk, not for
  Discord-like voice or typing indicators.
- If the owner wants true real-time later, a small always-on relay (a VPS running Node, WebSocket) can be added in front
  of the same data. Decision C2.

**Encryption.**
- **Direct messages and private Circles: end-to-end encrypted.** Each device has a key pair (it already has one for
  cloud sync). A message is sealed for each recipient device (sodium sealed boxes; for Circles a group key, rotated when
  a member leaves). The gateway stores only sealed bytes and who-to-whom metadata.
- **Posts, profiles, listed Circle names and public apps: not encrypted** (they are meant to be public, and search and
  moderation need to read them).
- Consequence to accept: we cannot read private messages, so a report of abuse in a private chat must include the
  reported messages (the reporter's device sends them, unsealed, with the report). Decision C3.

## 6. Sharing assets in a Circle

An asset is anything built or obtained in PA Studio: an app, a table (structure, optionally rows), an automation, a
dashboard, a print template, a whiteboard, a note, or a template from the marketplace.

- **Own assets:** shared as a sealed package (the same package format as "save as template"). Members install a copy.
  The terms are set by the sharer: `copy` (member keeps a copy) or `use while member` (removed when they leave).
- **Live data** (rows of a table that several members edit): first version shares a snapshot, not a live table. A live
  shared table is a sync problem of its own; later (Enterprise).
- **Marketplace purchases:** a person may only share what the seller's licence allows. Each marketplace asset gets a
  `shareable: none | circle(n seats)` term; the gateway counts seats. Without this we would let one purchase serve a
  whole Circle. Decision C5.
- Tasks assigned to a member arrive in their Tasks with "from @handle in Circle X"; status changes go back.

## 7. Apps: public and private

Every app (and every asset) gets a visibility:
| Status | Who sees it |
|---|---|
| Private (default) | Only me |
| Circle | Members of the Circles it is shared to |
| Public | Listed on my profile; anyone can view the listing and request or install it (free) or buy it (marketplace) |

"Public" is not the same as "on the marketplace": selling needs the seller terms and review that exist for the marketplace.
Public listings are reviewed (automatic checks + report button) before they show in search. Decision C6.

## 8. Profiles, search, connections, posts

- **Profile:** handle, name, headline, photo, about, skills, links, public apps, posts. Each field public or connections-only.
- **Search:** by handle, name, headline, skills; Circles that are listed. Results show only what each profile allows.
- **Connections:** request with an optional note, accept or ignore, remove, block. Direct messages only between connections
  (a message request without connection: decision C4, default no).
- **Posts:** text, link, image, an app card. Like, comment, share. A feed of connections and followed Circles.
  Keep it professional: no anonymous accounts, real name required, report and block on every post, comment and message,
  rate limits on new accounts.

## 9. Phone app essentials (first version)

- **Inbox:** direct messages and Circle channels (read, reply), tasks assigned to me (open, mark done, comment).
- Notifications: polled while the app runs; no push in the first version (push needs Firebase; decision C7).
- Profile view and search; Circles list. Creating Circles, sharing assets and admin work stay on the computer.
- The phone uses the same platform account through its own device key; no new password.

## 10. Editions

Default proposal (decision C1):
| | Free | Hero | Super Hero |
|---|---|---|---|
| Platform account, profile, search, connections, direct messages, posts | yes | yes | yes |
| Join Circles | 3 | 20 | unlimited |
| Own Circles (as owner) | 0 | 3 | 20 |
| Members per owned Circle | n/a | 25 | 100 |
| Share own assets into a Circle | no | yes | yes |
| Public apps on profile | 1 | 10 | unlimited |

Free having the community changes the rule "Free uses no cloud": the community is account data, not workspace data,
but it is still our server. The consent text has to say so.

## 11. Where the data lives (gateway, MySQL)

New tables at the gateway, next to the licensing ones:
`pf_accounts` (handle, name, headline, photo ref, licence link, status), `pf_account_devices` (public keys),
`pf_profiles` (fields + visibility), `pf_connections` (a, b, state, at), `pf_blocks`,
`pf_circles` (settings JSON), `pf_circle_members` (role, joined, muted), `pf_channels`,
`pf_messages` (conversation, sender, sealed body or plain body, at, edited, deleted),
`pf_posts`, `pf_comments`, `pf_reactions`, `pf_assets` (owner, kind, visibility, sealed package ref, terms),
`pf_asset_shares` (asset, circle or account, seats), `pf_tasks` (assigner, assignee, circle, sealed body, status),
`pf_reports`, `pf_audit`.

Accounts: the gateway is the home of accounts for both editions. An install links its local sign-in to one platform
account once (sign in at the gateway, the device key is registered). Enterprise later adds `pf_orgs` and `pf_org_members`
on the same accounts, built on the Circle class with company settings.

## 12. Build order (each with a test that proves it)

| # | Package | Proves it |
|---|---|---|
| C0 | Remove the local multi-person UI and add the server's one-person gate (section 3.1) | Personal refuses a second user, roles, teams, shares, local chat (route test); UI tests show none of them |
| C1 | Platform account: create, link an install and its phone, profile, handle rules | PHP tests: sign-up, link with device signature, a stolen key is refused |
| C2 | Search and connections, block | PHP tests incl. a blocked or private profile never appears |
| C3 | Direct messages, end-to-end sealed, polling inbox on computer and phone | The gateway's stored bytes cannot be opened without a device key (test) |
| C4 | Circle class: members, admins, settings, invites, channels | Every method's permission rule has a test (member cannot promote, etc.) |
| C5 | Circle chat (channels) with group keys rotated on leave | A removed member cannot open new messages (test) |
| C6 | Tasks assigned across a Circle (computer + phone) | Assign, see on phone, done flows back |
| C7 | Asset sharing in a Circle (own assets; marketplace terms) | Unshareable purchase refused; "use while member" removed on leave |
| C8 | App visibility public/private/circle; public listing on profile | Private app never listed (test) |
| C9 | Posts, feed, comments, reactions, reports, moderation queue for us | Report reaches the owner's admin centre; rate limits |
| C10 | Phone: inbox, tasks, profile, search | Exit check on the Android build |

C0 is independent and can start now. C1 to C3 is the first release that is visibly "community".

## 13. Decisions for the owner

| | Question | Default if not answered |
|---|---|---|
| C1 | Editions table (section 10) | As proposed |
| C2 | Chat latency: polling on the PHP host (~3 s) or add an always-on relay (VPS) for real-time | Polling first |
| C3 | Private messages end-to-end encrypted (we cannot read them; reports carry the messages) | Yes |
| C4 | Message requests from people you are not connected with | No |
| C5 | Marketplace assets shareable in Circles only by seller's terms with seats | Yes |
| C6 | Public apps reviewed before they show in search | Automatic checks + reports, no manual review |
| C7 | Push notifications on the phone (needs Firebase, a Google account of ours) | Not in the first version |
| C8 | Handle rules: real name required, handle unique, minimum age 18 | Yes |
| C9 | Where the gateway's data lies, retention, deletion on request, grievance contact: **a lawyer** (a social platform has its own legal duties, e.g. intermediary rules in India and elsewhere) | Nothing public goes live before this |
| C10 | Our own moderation: who reviews reports, how fast | The owner, from the admin centre |

## 14. What this plan does not know
Whether the shared host can take the polling load (each open chat is one request every 2 to 3 seconds per person):
measure on the host before C3 ships; the relay of C2 is the way out. Image storage size on the host (profile photos,
post images): a limit per account until measured.
