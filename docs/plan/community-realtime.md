# PA Studio community: messages that arrive at once (Supabase Realtime "doorbell")

Status: design note, waiting for the owner's approval. Nothing is built. Nothing is deployed.
Branch: `claude/pa-community-realtime` (from `claude/personal-edition-1f0fd5`). Date: 18 Dec 2026.

## 1. Today

- The gateway (cloud.pothipath.com, PHP on shared hosting, MariaDB) keeps the community: accounts, events,
  conversations with sealed messages (`gateway/site/app/conversation.php`). It cannot hold websockets.
- The desktop server asks the gateway's pulse every 30 s (`DEFAULT_PULSE_MS`, `server/core/community/index.ts`).
  A new message therefore shows in the list and as a notice after up to 30 s.
- An open conversation asks the gateway for new messages once a second, through the desktop server
  (`communityChat.ts`: `ASK_EVERY_MS`, paused after 2 minutes without activity). The screen reads its own server
  every 250 ms (`CommunityConversation.tsx`). So an open conversation already gets about 1 s, but every open
  window costs the shared host one request a second, and after the pause it costs up to 30 s again.
- The gateway writes an event (`pf_event`) only once per stretch of unread messages, and none for a muted
  conversation, for an edit, a deletion or a "Read" mark. Events alone are not enough to ring on.

## 2. The doorbell (recommended first step)

Messages stay on the gateway exactly as now. Supabase only carries a "ring": "something changed for you, ask the
gateway". The ring carries numbers and ids, never message text (the text is sealed anyway).

```
 writer's PA Studio ──POST message──> gateway (PHP, MariaDB)  ──stores, commits──┐
                                                                                  │ HTTPS POST (server key)
                                                                                  v
 reader's PA Studio <──websocket── Supabase Realtime (Mumbai) <── broadcast "ring" on topic pf:<account id>
        │
        └── at once: asks the gateway (events, and the open conversation's messages) as today
```

### 2.1 Gateway (PHP)

- New settings in the host's `config.php` (entered by the owner, see section 9): the project address, the
  publishable key, the secret key, and the signing key for tokens. With any of them missing the doorbell is off
  and everything works as today.
- `pf_ring($accountIds)`: one batched call to Supabase's broadcast endpoint
  (`POST https://<project>.supabase.co/realtime/v1/api/broadcast`, the secret key, never leaves the gateway),
  one message per account: topic `pf:<account id>`, event `ring`, payload `{ "s": <that account's last event number> }`,
  private channel.
- Who is rung:
  - every `pf_event` (invites, connections, Circles, notices) rings its account;
  - a new message, an edit and a deletion ring every other member of the conversation, muted or not
    (a ring makes no notice; it only makes an open window read). A "Read" mark rings the other member only in a
    direct conversation and only when it moves forward (Circles show no read marks).
    Built: the writer's own other devices are not rung (one device per account today); they learn at their next
    check. To revisit when an account has several devices.
- Rings are sent after the database transaction commits, never inside it (a rolled-back change must not ring).
  They are collected during the request and sent after the answer has gone to the writer
  (`fastcgi_finish_request` where the host has it; otherwise just before the answer, with a short time-out).
  A ring that fails is dropped and counted; the reader then learns at the next check (section 6).
- Time-out for the call to Supabase: 1.5 s. The writer never waits for, or sees, a Supabase failure.

### 2.2 Desktop server

- New file `server/core/community/bell.ts` (added to the `KNOWN` list in `server/core/hosting/hosting.test.ts`).
- After the community starts and the account exists, it asks the gateway for a token (section 3). The answer says
  whether the doorbell is on, the project address, the publishable key, the topic and the token. The app needs no
  build setting and holds no Supabase key of its own.
- It opens one websocket to Supabase Realtime (protocol 2.0.0), joins the private topic `pf:<account id>`,
  sends the heartbeat every 25 s, replaces the token on the live socket before it ends (`access_token`), and joins
  again with growing waits (1, 2, 5, 10 s, then at most 60 s) after an error.
- Small own client on the `ws` package already in `package.json`, not the Supabase SDK: the part needed is small
  (join, heartbeat, broadcast in, token refresh), and it keeps the dependency list as it is. If the owner prefers the
  official `@supabase/realtime-js`, that is a one-file change.
- On a ring:
  1. every open conversation is marked "rung", so its next read goes to the gateway at once;
  2. when `s` is above the last event this computer took, the usual check runs at once (events, notices, list).
- After every (re)join the check runs once, so nothing rung while the socket was down is missed.
- While the doorbell is live the 30 s pulse slows to a safety check every 5 minutes.

### 2.3 Conversation screen

- The screen keeps reading its own server every 250 ms. While the doorbell is live the server answers
  "nothing new" from memory, without asking the gateway, unless the conversation was rung, this computer changed
  it (send, edit, delete, read), or 15 s passed since its last gateway read (safety). The rule "at most about once a
  second to the gateway" stays.
- The 2-minute pause stays only when the doorbell is not live. With it, an idle open window costs the gateway one
  read every 15 s instead of one a second, and the window pauses after 30 minutes without activity (built).
- Expected time from "Send" to the other screen: Supabase delivery (well under 0.5 s in the same region, to be
  measured) + up to 250 ms screen tick + one gateway read. Target: about 1 s.
- The page shows nothing new. No "live" badge; the UI stays as it is.

### 2.4 Phone (built 18 Dec 2026, steps 1 and 2; see "What was built on the phone" at the end of this section)

Where the phone stands today:
- At home the phone's pages use the computer's routes, so the computer's doorbell already serves them: an open
  conversation and the Community page get new things as fast as on the computer.
- Away from home the app itself asks the gateway (`phone/android/.../Community.java`). An open conversation asks
  once a second (about 1 s already, but one gateway read a second while open); notices come when the page looks
  (every 15 s). With the app closed nothing arrives: the app shows no notifications today.

Step 1, the app open, away from home (no new service, no new key):
- `Community.java` asks `POST /v1/pf/realtime` as the phone's own device (the same call and topic as the computer;
  the token is for the account, so one ring reaches both) and keeps one websocket to Supabase while the app is in
  front; closed when it goes to the background.
- A small own client in Java (join, heartbeat, token refresh, backoff), as `bell.ts`, on the plain TLS of Android
  (Supabase's certificate is a public one; the pin stays for the computer's door). No new library.
- The same rules as the computer: a ring makes the open conversation read and the check run at once; while live the
  open conversation is answered from memory with a safety read every 15 s, and the page looks every 2 s; without
  Supabase, the old behaviour.
- New for the privacy page: the phone also connects to Supabase (its address and the account id in the topic).

Step 2, the app closed (a decision for the owner): a notification "New message from Asha" needs a push service,
since Android does not keep a websocket alive in the background.
- Firebase Cloud Messaging: the gateway sends a ring to Google, Google wakes the app, the app reads the gateway and
  shows the notification itself (the text never goes to Google). Needs a Firebase project and its service-account
  key, made and entered by the owner; Google learns that this phone got a ring and when. A lawyer item for the
  privacy page.
- Or no notifications with the app closed (as today).

Owner's choice (18 Dec 2026): the app keeps running in the background, as other messaging apps do, for this only;
no Firebase. The plan (built the same day, below):
- An Android foreground service of the type "remote messaging" (Android 14+) holds the Supabase websocket of
  step 1 while the app is closed. Android requires a lasting notification for it: on a quiet channel of its own
  ("PA Studio: messages on"), which the person can hide in Android's settings.
- A switch on the phone, "New messages when the app is closed", asks for the notification permission when turned on.
  The service starts with the switch, when the app opens, and after the phone restarts; a job every 15 minutes starts
  it again if Android or the phone's maker stopped it, and checks once.
- A ring with a number above what this phone took: the service takes the events as this phone's own device (the
  gateway keeps "taken" per device, so the computer is not disturbed), and shows one notification per conversation:
  "Asha Rao: new message" (the text is opened on the phone only if the owner wants it shown; it never leaves the
  phone). Tapping opens that conversation. Muted conversations make no event, so no notification. Rings for edits
  and reads show nothing.
- Home or away does not matter to the service: it always asks the gateway as the phone's device.
- Limits to say plainly: battery use (one idle websocket, a heartbeat every 25 s); some makers (Xiaomi, Oppo, Vivo,
  Realme) stop background apps unless the person allows "autostart", so the app shows a one-time hint; Doze may delay
  a ring on a phone lying still; Google Play asks for a declaration of the foreground service type. To be tried on a
  real phone of such a maker before release.
- The privacy page: the phone stays connected to Supabase in the background while the switch is on.

What was built on the phone (18 Dec 2026, branch claude/pa-community-realtime):
- `phone/android/.../Bell.java`: the websocket and Phoenix 2.0.0 client in plain Java (no library): join of the
  private topic, heartbeat 25 s, the token replaced on the live socket a minute before it ends, waits 1-60 s after
  trouble; TLS with the platform's authorities and the host name checked; plain ws only to the phone itself (tests).
  `BellTest` (11) runs it against a small websocket server of the test.
- `Community.java`: the token as the phone's own device (`realtimeToken`), the check after a ring that says which
  conversations got a new unread message (`checkForNotices`: id, name, count; no text), and the live rules of the
  computer (the view says `live`; an open conversation is answered from memory until a ring, safety read every 15 s).
  `CommunityTest` +2.
- `Background.java`: one Cloud, one Community and one Bell for the whole app; the bell is held while the screen is in
  front and its page asks the community through the app (away from home; at home the computer's doorbell serves the
  pages and the phone does not ask the gateway), or while the service runs. A ring above what the phone took: the check, and with the app not in front one
  notification per conversation ("Ravi Kumar" / "New message", "3 new messages"), on the channel "New messages"; the
  service's lasting notification on the quiet channel "Messages on". Notifications go when the app comes to the front.
- `BellService` (foreground service, type remoteMessaging), `BellJob` (every 15 minutes with a network: the service
  again if Android allows it, and one check), `BootReceiver` (after a restart or an update of the app).
- The switch "New messages when the app is closed" at the top of the Messages tab, in the phone app only
  (`BackgroundSwitch`, `app-bridge.ts`); turning it on asks Android for notifications (13+); a one-time hint about
  Autostart on Xiaomi, Redmi, Poco, Oppo, Vivo, Realme and OnePlus. A tap on a notification opens the conversation
  (`#u-community?open=<id>`, `CommunityPage`).
- Checked on the emulator (`scripts/exit-check/personal-c7-android.mjs`, steps R1 to R4, with the stand-in for
  Supabase); results in section 11.
- Not checked: a real phone (battery, Doze, the makers' own limits), the real Supabase from the phone, and the Play
  declaration for the foreground service type.

## 3. How a copy gets a Supabase token

1. The desktop server makes its usual signed call to the gateway (device key signature, licence check, account
   active), `POST /v1/pf/realtime`.
2. The gateway answers `{ on: false }` when the doorbell is off, else a short-lived JWT plus the project address,
   the publishable key and the topic.
3. The JWT is signed by the gateway with an ES256 key the owner made and imported into the Supabase project as a
   signing key (Supabase docs, "JWT signing keys": import of own ES256/RS256 keys is supported; the old shared HS256
   secret still works but Supabase marks it "no longer recommended"). Header `kid` = the imported key's id.
   Claims: `role: "authenticated"`, `exp` (10 minutes), `iat`, `aud: "authenticated"`, and `pf_account: <account id>`.
   No name, no handle, no licence, no device id.
4. Realtime Authorization (private channels; "Allow public access" turned off in the project) with one policy on
   `realtime.messages`:

   ```sql
   create policy "pa studio: own doorbell only" on realtime.messages
     for select to authenticated
     using (
       realtime.messages.extension = 'broadcast'
       and (select realtime.topic()) = 'pf:' || (current_setting('request.jwt.claims', true)::json ->> 'pf_account')
     );
   ```

   No insert policy: a copy can listen to its own topic and cannot send anything. Only the gateway, with the secret
   key, sends.
5. Supabase checks the policy when the channel is joined and caches it. A token ends after 10 minutes, so an account
   that was deleted or suspended at the gateway stops being let in within 10 minutes (the gateway refuses the next
   token).

To check during the build, against the owner's project: that the batched broadcast accepts the `private` flag per
message with the new secret key, and that Realtime accepts a token without `sub`. If not, the fixes are small
(per-topic endpoint with `?private=true`; a `sub` made from the account id).

## 4. Typing and online (Presence), optional, not in the first build

- Per conversation topic `pc:<conversation id>`; the token would list the conversations the account is in
  (claim `pf_convs`), and the policy would allow `presence` on those topics, `select` and `insert`.
- Payload `{ typing: true }` only, the key a random id per session.
- Privacy cost: Supabase would see which accounts are online in which conversation at the same time, that is who
  talks with whom. The doorbell alone shows only "account X was rung at time T".
- Suggest: leave it out now; if wanted later, behind a setting "Show when I'm typing", off by default.
- Limits to know: Presence keys per object 10, Presence messages 20/s (Free) and 1,000/s (Pro).

## 5. Region

Supabase lists "South Asia (Mumbai), `ap-south-1`" as a project region, and the region cannot be changed after the
project is made. The owner picks Mumbai when he makes the project. Supabase's pages do not say where Realtime itself
is served from beyond "each project is deployed to one primary region"; the delay is measured in the test.

## 6. When Supabase cannot be reached

- No settings at the gateway, the token call refused, or the websocket down: the desktop server works exactly as
  today (30 s pulse, open conversation reads once a second with the 2-minute pause).
- It keeps trying to join in the background (waits up to 60 s). On joining it runs one check.
- A ring the gateway could not send is caught by the 5-minute safety check, the 15 s safety read of an open
  conversation, or the check after the next join.
- A free Supabase project is paused after 1 week of inactivity (pricing page). Paused = unreachable = today's
  behaviour, nothing breaks.

## 7. Plans and limits (read from supabase.com on 18 Dec 2026; check again before deciding)

| | Free | Pro |
|---|---|---|
| Price | $0 | from $25 / month (includes $10 compute credits) |
| Realtime peak connections (billing) | 200 included | 500 included, then $10 per 1,000 |
| Concurrent connections (hard limit, limits page) | 200 | 10,000 |
| Realtime messages / month | 2 million | 5 million, then $2.50 per million |
| Messages per second | 100 | 2,500 |
| Channel joins per second | 100 | 2,500 |
| Channels per connection | 100 | 100 |
| Broadcast payload | 256 KB | 3,000 KB |
| Paused after inactivity | after 1 week | never |
| Projects | 2 active | (not read) |

How it is counted: "each broadcast message counts as one message sent plus one message per subscribed client that
receives it". One ring to an account with a computer and a phone online = 3 messages.

What this means for PA Studio:
- One running copy = one connection. Free allows 200 copies online at the same time; above that new copies are
  refused and fall back to today's checks (section 6). Pro: 500 included, more at $10 per 1,000, up to 10,000.
- About 3 messages per chat message delivered: Free 2 million ≈ 650,000 chat messages a month.
- Suggest: start on Free for the tests and the first users; move to Pro before sales grow past about 150 copies
  online at once, or as soon as a pause after a quiet week is not acceptable.

## 8. What goes to Supabase (for the privacy page)

Sent to Supabase (Supabase Inc., project in Mumbai):
- per account, a random account id (`acc_` + 24 hex) as the topic name; Supabase cannot tell who it is without the
  gateway's database;
- per ring, a number (that account's event count) and the time;
- per connected copy, its IP address and connection times (as any server sees), and the short-lived token above.

Not sent: names, handles, e-mail, licence, device ids, conversation ids, message text (sealed or plain), pictures,
workspace data.

What Supabase could still learn: when an account gets activity, and by matching times, perhaps that two accounts
are active together. Section 4 (Presence) would make that much clearer, which is why it is left out.

Needs the owner or a lawyer (no compliance is claimed here):
- adding Supabase as a processor on the privacy page and in the community terms (the community texts already wait
  for a lawyer, C9);
- accepting Supabase's Data Processing Agreement in the dashboard, and reading its list of sub-processors;
- whether India's DPDP Act 2023 and its Rules need anything more for this use (data stored in Mumbai, but Supabase
  is a US company);
- whether users in other countries (EU) need anything more for the transfer.

## 9. What the owner does himself (Claude never sees or types these)

1. Makes a Supabase project, region South Asia (Mumbai).
2. In Realtime settings: turn off "Allow public access" (private channels only).
3. Runs the policy in section 3 in the SQL editor.
4. Makes an ES256 signing key (`supabase gen signing-key --algorithm ES256`, or a small script in this repo that
   writes the key files only on his computer) and imports it as a standby key, then rotates to it.
   Note: rotating changes the keys of the project's own Auth; that is fine because PA Studio does not use Supabase
   Auth. Do this on a project used only for PA Studio.
5. Puts the project address, publishable key, secret key, key id and private key into the host's `config.php`
   (the same way as `ticket_secret`), and gives his yes to deploy the gateway.

## 10. Later option: message storage in Supabase Postgres with row-level security

What it would be: conversations, members and sealed messages in Supabase Postgres; copies read and write there
directly with the gateway's token; RLS policies on membership; Realtime "Broadcast from the database" or Postgres
Changes delivers the new row itself (one step less than the doorbell).

What it would change:
- Faster (no second request to the shared host) and the shared host carries much less.
- Two systems of record: accounts, connections, blocks, licences stay at the gateway; membership and messages move.
  Every rule in `conversation.php` (who may write, blocks, Circles, key epochs, edit window, rate limits) must be
  written again as RLS policies or database functions, and kept in step with the gateway.
- Sealing stays end to end, so Supabase would store sealed text, but it would hold who is in which conversation and
  every message's size and time. The privacy page and section 8 change a lot; the lawyer questions grow.
- Deletion: leaving the community, deleting an account, the gateway's clean-ups must also delete there.
- Cost: database size (Free 500 MB, Pro 8 GB then $0.125/GB), egress (Free 5 GB, Pro 250 GB), and Realtime
  messages per row delivered.
- A move of the existing messages, and the phone app would talk to Supabase too.
- Suggest: only if the doorbell is not fast enough or the shared host becomes the bottleneck.

## 11. Build plan after approval

Built 18 Dec 2026 on `claude/pa-community-realtime` (steps 1 to 3 and 5). Measured with two desktop copies, a local
gateway and the stand-in Realtime server (`scripts/exit-check/personal-realtime-two-copies.mjs`): Send to shown on
the other screen 0.1 to 0.8 s (average about 0.4 s); a notice while the other copy is on another page 0.14 s with
the doorbell, 22.6 s without it; with Supabase stopped the copies went back to the old checks and came back live
on their own. Rings carried only the number.

Step 4, 18 Dec 2026: gateway deployed to cloud.pothipath.com (health and file checks OK). Against the owner's project
PAStudio (Mumbai), with a local gateway taking only the realtime_* settings from his config
(`scripts/exit-check/realtime-supabase-check.mjs`): the gateway's ES256 token is accepted for the account's own private
topic; the same token is refused on another account's topic (RLS); the secret key's broadcast (202) reaches the
topic in 0.3 to 0.43 s; rings carry only the number. On the host itself, with the owner's word
(`scripts/gateway/host-check.mjs`, 11 of 11): the host's PHP 8.3 signs the token, Supabase takes it for the own topic
and refuses another, a connection request rings through the host in 0.54 s with only the number; the check's test
key was out of the settings again afterwards.

1. Gateway: settings, token call, `pf_ring` with the queue flushed after commit, rings at `pf_event`, message,
   edit, delete, read. Tests in the existing SQLite gateway test (a fake Supabase endpoint records the rings;
   a rolled-back change rings nothing; the token's claims and expiry; doorbell off without settings).
2. Desktop: `bell.ts` (join, heartbeat, token refresh, backoff, ring handling), pulse 5 min while live, the
   conversation read rule. Unit tests against a small fake Realtime websocket server (join refused, token ended,
   socket dropped, ring while a check runs).
3. Two test copies (`scripts/personal/dev-desktop.mjs`) sending messages to each other through a local gateway and
   the fake Realtime server, measuring Send-to-shown time (target about 1 s).
4. With the owner's project and his yes to deploy the gateway: the same test against real Supabase in Mumbai.
   Until then the real-Supabase part is not verified, and this note says so.
5. Commit on this branch. No push and no PR without the owner's word.
6. Phone (18 Dec 2026): `scripts/exit-check/personal-c7-android.mjs` on the emulator (Android 15), real PHP gateway,
   the stand-in for Supabase: 12 of 12. R1 app in front away from home: the phone joins its own topic, the open
   conversation reads the gateway 0 times in 6 s while nothing rings (about 6 without), a message shows in about 1 s.
   R2 app closed (Home) with the switch on: "Ravi Kumar / New message" in about 0.9-1 s, no text of the message in
   it. R3 a tap opens the conversation. R4 the stand-in away: back to one read a second. At home the phone does not
   ask the gateway (A1 unchanged). Not yet: a real phone, the real Supabase from the phone.
7. Real phone (18 Dec 2026): OnePlus Nord 4, Android 16, release build signed with the owner's key, paired with a
   live dev copy (dev-hero), the deployed gateway and the owner's Supabase project. On home Wi-Fi the phone's bell is
   live in 0.75 s; a ring reaches it at once. App closed: "Dev Free (test) / 5 new messages" 0.4-1 s after the ring;
   a tap opens the conversation and clears the notification. Found and fixed (5f73cb8): the gateway makes one event
   per stretch of unread messages, so later messages rang with the same number and the phone told nothing; now every
   ring is checked while the app is closed, and a conversation is told again when its last message is later.
   Open: on Airtel mobile data the phone cannot open the connection to `<project>.supabase.co` (10 s, every try;
   Chrome on the same phone reaches it): probably the operator blocks the name; the phone then checks as before.
   A custom domain for the Supabase project would avoid the name (owner's decision, paid add-on). Not yet: Doze over
   hours, a phone left alone overnight.
