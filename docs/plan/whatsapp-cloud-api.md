# WhatsApp Business through Meta's official API (PA Studio)

Status (18 Dec 2026, branch `claude/wa-cloud-api-f6ffc4`): **reworked for the Tech Provider design** (section 14,
which wins over sections 3 to 5 and 11 where they differ). Pothipath is an Independent WhatsApp Tech Provider: each
PA Studio user connects their own number with Meta's Embedded Signup and pays Meta directly. The gateway holds the
App secret and the users' tokens, receives Meta's webhook and queues it per licence; the desktop collects and sends
through the gateway. Built and tested against a played Meta and a played gateway; nothing has been tried with a real
Meta account. The owner's plan: `docs/plan/whatsapp-tech-provider.md` (commit 3599a13, branch
`claude/personal-edition-1f0fd5`). The paste-your-own-token flow of sections 3 and 11 is now only a hidden developer
option, for Meta's test number.

This note is not legal or tax advice. WhatsApp's rules, Meta's prices and Indian law (consumer protection, DPDP Act
2023, GST on Meta's invoices) are for the owner to check with a lawyer or an accountant. PA Studio records consent
and refuses to send without it. That does not make a business compliant with anything.

## 1. Why, and what it is not

Today WhatsApp works in Socials through WhatsApp Web:

- links open the chat with the text ready;
- an opt-in switch lets the shell press Send after the owner approves in a native dialog;
- unread counts come only from the page title.

Reading WhatsApp Web's chats, or using its session or protocol, was **rejected**. It is against WhatsApp's terms and
risks a ban on the number.

The official route is Meta's **WhatsApp Business Platform (Cloud API)**. It gives:

- **(a) customer replies as data PA Studio may read**: who wrote, the text, and the customer in the books;
- **(b) sending**: free text inside the 24-hour customer-service window, and approved templates outside it (for
  example a payment reminder). The owner approves every send.

The WhatsApp Web path in Socials stays as it is. The two live side by side.

## 2. Sources (Meta's pages, read 18 Dec 2026)

Meta moved its docs to `developers.facebook.com/documentation/business-messaging/whatsapp/...`. The old `/docs/whatsapp/`
addresses still redirect.

| Topic | Page |
| --- | --- |
| Getting started | `.../whatsapp/get-started` |
| Phone numbers, registration | `.../business-phone-numbers/phone-numbers`, `.../business-phone-numbers/registration` |
| Display names | `.../whatsapp/display-names` |
| Messaging limits, throughput | `developers.facebook.com/docs/whatsapp/messaging-limits`, `.../whatsapp/throughput` |
| Access tokens, system users | `.../whatsapp/access-tokens` |
| Sending | `developers.facebook.com/docs/whatsapp/cloud-api/guides/send-messages` |
| Error codes | `developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes` |
| Webhooks | `.../webhooks/create-webhook-endpoint`, `.../webhooks/overview`, `.../webhooks/reference/messages` (+ `/status`) |
| Templates | `.../templates/overview`, `.../templates/template-management`, `.../templates/template-categorization` |
| Pricing | `.../whatsapp/pricing`, rate cards at `business.whatsapp.com/products/platform-pricing` |
| Opt-in | `.../whatsapp/getting-opt-in`; Business Messaging Policy `business.whatsapp.com/policy` |

The newest pages use Graph API **v27.0**. PA Studio asks for v27.0 by default, and the owner can change it in
Settings. The suite's connector still defaults to v21.0.

## 3. What the owner does in Meta (he does it himself; PA Studio never makes accounts, apps or tokens)

Plain steps. Meta renames buttons from time to time, so follow Meta's own "Get started" page where it differs.

1. **Business portfolio.** At business.facebook.com, sign in with his own Facebook account and create a business
   portfolio (Business Manager) in the shop's legal name.
2. **Developer app.** At developers.facebook.com, choose My Apps, then Create app.
   - Pick the use case "Connect with customers through WhatsApp".
   - Pick the business portfolio from step 1.
3. **WhatsApp account.** In the app, under WhatsApp, Quickstart, choose "Start using the API". This creates or connects
   a WhatsApp Business Account (WABA).
   - Meta gives a **test number** for trying things out. The test number can message only the few numbers he adds as
     test recipients.
4. **His own number.**
   - Under WhatsApp, API Setup, add the shop's number. It must be a number he owns that can get an SMS or a call.
   - Confirm it with the code.
   - Choose a display name (Meta reviews it).
   - **Important:** a number on the Cloud API cannot normally stay signed in to the WhatsApp Business app on his
     phone at the same time. Meta has a "coexistence" option for some numbers. A spare SIM avoids the problem.
5. **Register the number.** Set a 6-digit two-step PIN for the number. Meta's register call (`POST /{phone-number-id}/register`
   with that PIN) needs to run once. Meta's own setup screen does this for numbers added there. If not, ask us to add
   a "Register" button.
6. **Permanent token.**
   1. In Business settings, open Users, then System users, and add a system user (Admin).
   2. Use "Assign assets" to give it the app (full control) and the WhatsApp account.
   3. Press "Generate token", choose the app, and choose "never expires" if Meta offers it.
   4. Tick `whatsapp_business_messaging` and `whatsapp_business_management`.
   5. Copy the token **once**, straight into PA Studio (step 8). Never send it in chat or e-mail.
7. **App secret.** In the app, open App settings, then Basic, then App secret, and press Show. PA Studio uses it to check
   that messages really come from Meta.
8. **In PA Studio**, open Settings, then WhatsApp Business, and paste these, then press Save:
   - the phone number ID and the WhatsApp Business Account ID (both on API Setup);
   - the token;
   - the app secret;
   - a verify token (any word; "Make one" makes it).

   Then press "Check with Meta" and switch it on.
9. **Webhook (needs section 5 first).**
   1. In the app, open WhatsApp, then Configuration, then Webhook, and enter the callback address and the same verify
      token.
   2. Subscribe to the field **messages**.
10. **Templates.** In WhatsApp Manager, under Message templates, create, for example:
    - `payment_reminder` (category **Utility**, language English or Hindi), with a body such as
      "Namaste {{1}}, Rs {{2}} is due since {{3}}. Pay to {{4}}. Thank you."
    - Wait for approval. Meta says it takes up to 24 hours.
11. **Payment method.** In WhatsApp Manager, add a payment method for message charges. Indian accounts must move to
    **INR billing by 31 Dec 2026**, or messages stop being delivered (Meta's pricing page).
12. **Business verification** (optional at first). It raises the messaging limit from 250 to 2,000 new customers a day,
    and lets him register more numbers.

## 4. Where the secrets live

- The token, the app secret and the verify token go from Settings to the PA Studio server on the owner's computer
  **only**.
- They are sealed with the workspace key (`server/core/secrets.ts`, AES-256-GCM) and stored with the ids in the
  environment's `ab_whatsapp_settings` row `pa.config`.
- They are never sent back to the page. The page sees only "saved"; an empty field keeps the stored value.
- They are never written to a log. The suite's Graph client sends the token only in the `Authorization` header and maps
  Meta's errors without echoing request values.
- They are never in the browser's storage.
- The shell's `safeStorage` was considered. The server is the process that calls Meta, and the workspace key already
  protects mail passwords the same way. One store is simpler, and the phone and portal never need the token.
- "Remove from this computer" deletes the record.
- A backup of the workspace contains the sealed token. It is readable only with that workspace's key, as with mail
  passwords.

## 5. How Meta's webhooks reach a desktop that is not always online

Meta delivers customer messages **only by webhook**: an HTTPS POST to a public address with a valid certificate
(self-signed is refused). The Cloud API has **no "list my messages" call**, so the app cannot simply poll Meta.
If the address does not answer 200, Meta retries "with decreasing frequency" for up to **7 days**. After that the
message is lost to us; the customer's phone still has it.

| | A. PA Studio relay on our gateway (recommended) | B. Owner's own tunnel (Cloudflare Tunnel, ngrok) | C. Desktop polls Meta |
| --- | --- | --- | --- |
| Works when the computer is off | Yes. The relay holds messages until the app asks. | No. Meta retries for 7 days. | Not possible: no API to list messages. |
| Setup for a shop owner | None beyond pasting one address into Meta. | Install a tool, keep it running, and get a fixed address. | n/a |
| Who sees the messages | The gateway only. They are sealed for the owner's computer on arrival (below). | Nobody else. | n/a |
| Cost to us | A small PHP endpoint and storage on the existing host. | None. | n/a |

**Recommendation: A, the relay**, in the existing PHP gateway (`cloud.pothipath.com`), as a cloud feature
(Hero / Super Hero, with the cloud consent already used for sync). B stays documented for owners who want nothing on
our server. Free users get B only.

Relay design (to build in the next round; no relay code exists yet):

1. **The address.** The owner pastes `https://cloud.pothipath.com/v1/wa/<random hook id>` into Meta.
   - PA Studio registers the hook id with the gateway, signed with the licence's device key as in `gateway-client.ts`.
   - It also sends **the SHA-256 of the verify token**, so the gateway can answer Meta's GET handshake without knowing
     the token.
   - It sends the computer's sealing public key (the mail box key of G2, `mail-seal.ts`).
2. **What the gateway does with a POST.** It checks size (Meta allows up to 3 MB; we cap at 1 MB) and the rate, then
   does **not** parse the body.
   - It seals the exact raw bytes together with the `X-Hub-Signature-256` header to the computer's public key.
   - It stores the sealed blob for at most 14 days and answers 200 at once.
   - The gateway never holds the app secret, so it cannot verify Meta's signature. It cannot read the messages either.
3. **What the computer does.** It asks the gateway for blobs (every minute while running, and at start), opens each one,
   and calls `ingest()` with the original bytes and signature.
   - `ingest()` verifies Meta's HMAC with the app secret, so a forged blob is refused on the computer. The gateway is
     not trusted.
   - Then the computer tells the gateway to delete the blob.
4. **Abuse.** The gateway answers anyone who knows the hook id; the id is random (128 bits). Only the per-hook rate
   limit and the size cap protect storage. A wrong signature is caught on the computer, and the gateway's daily
   count of refused blobs can switch the hook off.
5. **Edition.** It counts toward the cloud features. Its data is the owner's customers' messages, so the consent text
   must say so before it is switched on.

The local route `GET/POST /api/v1/personal/whatsapp/hook` is what a tunnel (B) points at. The relay puller will call
the same `ingest()`.

## 6. Data model

`ab_pa_wa_messages` (environment schema, `server/core/pa-whatsapp/ddl.ts`). One row per message in or out. Fields:

- id, direction;
- phone: E.164;
- name: the profile name the customer chose in WhatsApp, which is not proof of identity;
- party_id: the customer or supplier of the books (`ab_gst_parties`) whose phone normalises to the same number.
  It is matched on arrival, and again when the list is opened, for numbers added to the books later;
- kind: text, image, button, template, and so on;
- body: the text, a caption, or a short description such as "[photo] ...";
- media_id: Meta's media id. Downloading media is not built;
- template;
- status: received, accepted, sent, delivered, read or failed. It only moves forward, and failed always wins;
- error, provider_id (the unique wamid), reply_to, category (Meta's pricing category from status updates);
- seen: whether the owner has read it;
- sent_by, at.

Reused from the suite connector (`server/core/whatsapp/`): the opt-in store (`ab_whatsapp_optins` and its history), the
24-hour window marks, the STOP and START keywords (English and Hindi), replay marks of signatures, the Graph client
with its fixed host and error words, and E.164 handling.

Unlike the suite, **the text is kept**. It is the owner's own conversation with his own customers, on his own computer.
The suite's log (no text) also gets a row per incoming message, because its webhook handler runs for the keyword
handling.

**Deletion.** "Delete" on a conversation removes the copy here. There is no automatic retention limit yet (open point
O-W3).

## 7. Sending: the owner approves every message

There are two steps, and nothing else in PA Studio can send. The assistant, flows, the phone app and table events have
no route to it.

1. **`POST /personal/whatsapp/prepare`** checks everything and keeps a **draft** for 5 minutes, for this user only. It
   sends nothing. The checks are:
   - switched on;
   - the number normalises;
   - not opted out (STOP or a recorded no);
   - free text only if the customer wrote in the last 24 hours (and at most 4,096 characters);
   - a template only if it is APPROVED in the account, the number of values matches its `{{n}}` places, and, outside
     the window, the number has a recorded opt-in.

   The draft carries the number, the customer from the books, the **exact text** (a template's body with the values
   filled in) and a plain cost note.
2. **The owner's yes.** In the desktop app this is the shell's own native dialog (`desktop/browser.mjs approveSend`,
   the same kind of dialog as the WhatsApp Web send switch), which shows the number, the customer, the exact text and
   the cost note. Elsewhere (the portal in a browser) it is the page's dialog. Only an explicit "Send" goes on.
3. **`POST /personal/whatsapp/send { draftId }`**.
   - It checks the rules again: the window may have closed, or STOP may have arrived.
   - It makes the one call to Meta, then stores the message as accepted. If Meta refused, the message is stored as
     failed, with Meta's reason in plain words.
   - A draft is used once.

Honest limit: the server cannot tell a human click from a script running inside the owner's own signed-in session. The
dialog protects against PA Studio's own automation sending by mistake. It is not a security boundary against malware
on the computer.

**Opt-in.** WhatsApp asks for opt-in before messaging people. The opt-in must name the business and may be collected
on paper, at the counter, on a website, and so on.

- The owner records it per customer ("Record consent", with at least 10 characters of evidence). It is kept in the
  suite's opt-in store with its history.
- A customer's own message is not taken as consent.
- STOP (or BAND, बंद, and so on) opts the number out at once.
- START opts it in, unless a later STOP exists.

## 8. Templates

- The list comes from Meta (`GET /{WABA id}/message_templates`) and is cached for 5 minutes. Approved templates are
  shown first, and only approved ones can be sent.
- PA Studio does not create or edit templates yet. The owner makes them in WhatsApp Manager.
- A later round can add "Create template" with ready-made bodies for Indian shops:
  - payment reminder;
  - bill ready;
  - order ready for pickup;
  - appointment reminder.
- Categories:
  - **Utility**: a reply to something the customer did or asked for. Reminders of money owed fit here.
  - **Marketing**: offers, festival greetings; the default for anything mixed.
  - **Authentication**: one-time codes only.
- Meta re-checks templates and can move a utility template to marketing with one day's notice. A marketing template
  costs more and can be refused per person ("healthy ecosystem" limit, error 131049).
- Only positional `{{1}}` values are handled. Named values, header media and buttons with values are not built.

## 9. Costs (Meta's, not ours)

From Meta's pricing page, read 18 Dec 2026. Verify the current rates on Meta's rate card before relying on them.

- Since 1 Jul 2025 Meta charges **per delivered template message**, by category and by the customer's country.
  Messages customers send are free. Undelivered messages are free.
- **Replies inside the 24-hour window**: free from Nov 2024; **charged since 1 Oct 2026**, after **1,000 free per
  number per month** (the allowance does not roll over).
- **Utility templates inside the window**: free from Jul 2025; **charged at the utility rate since 1 Oct 2026**.
- Volume discounts apply to utility and authentication messages per month, across the portfolio.
- India's per-message rates could **not** be read from Meta's pages (the rate card is a download, and the rates page
  is interactive).
  - Third-party sites quote about ₹0.86 per marketing message and about ₹0.12 per utility or authentication message.
  - These are unconfirmed, and PA Studio shows **no prices**: the cost note says only whether Meta charges for the
    message and in which category.
- Meta bills the owner directly. GST on Meta's invoices, and whether the business can claim it, is a question for his
  accountant.

## 10. Limits

| Limit | Value |
| --- | --- |
| Messaging limit | 250 different customers outside the window per rolling 24 hours at first; then 2,000 (after business verification, or after 2,000 such messages delivered in 30 days), 10,000, 100,000, unlimited |
| Throughput | 80 messages a second per number |
| Phone numbers | 2 per new portfolio; 20 after verification |
| Number registration | 10 register calls per number per 72 hours |
| Webhook body | Up to 3 MB (Meta); PA Studio accepts 512 KB locally |
| Message text | 4,096 characters; template values 1,024 characters, one line each |
| Number restrictions | A number used with the API cannot be used in the WhatsApp Business app at the same time, unless Meta's coexistence applies |

## 11. What is built (this round)

| Part | Where |
| --- | --- |
| Webhook parsing, pure (text, button, interactive, media with caption, location, reaction, statuses with pricing category and errors; other numbers and unknown shapes ignored) | `server/core/pa-whatsapp/parse.ts` |
| Meta API client behind an interface (`WaCloud`: sendText, sendTemplate, templates, number), real one over the suite's Graph client, swappable for tests | `server/core/pa-whatsapp/client.ts` |
| Settings with sealed secrets, ingest with signature check and replay marks, conversations, consent, prepare and send | `server/core/pa-whatsapp/service.ts` |
| Routes `/personal/whatsapp/*` (404 outside Personal; settings for administrators) | `server/core/pa-whatsapp/index.ts`, wired in `server/core/app.ts`, table in `meta-store.ts` |
| Sample payloads (one verbatim from Meta) | `server/core/pa-whatsapp/samples.ts` |
| Shell dialog `approveSend` | `desktop/browser.mjs` |
| Settings, WhatsApp Business (administrators) | `src/portal/personal/WaCloudSettings.tsx` |
| Socials, Business inbox (only when switched on): conversations per customer, reply, templates, consent, delete | `src/portal/personal/WaCloudInbox.tsx`, `waCloud.ts` |

Tests:

- `pa-whatsapp.test.ts`: 13 tests, no database.
- `pa-whatsapp.integration.test.ts`: 10 tests, PostgreSQL and the suite's fake Graph API.
- `desktop/browser.test.ts`: the approval question.
- `src/portal/personal/waCloud.test.ts`: the approval order, the window words.

## 12. Not built, and not verified without a real account

- **Not built:**
  - the gateway relay (section 5);
  - a "Register number" button;
  - downloading media;
  - creating templates from PA Studio;
  - named template values, header media and buttons;
  - automatic retention;
  - an unread note outside Socials;
  - linking an unknown number to a new customer in one click;
  - Hindi words in the new screens.
- **Unverified against Meta** (built to the docs and the suite's stand-in only):
  - v27.0 accepted;
  - the token kinds and expiry choices Meta offers today;
  - the exact raw bytes Meta signs;
  - the real status and error codes and the HTTP statuses that come with them;
  - pricing categories in status updates;
  - newer webhook fields (`user_id`, and senders without `wa_id`, which are ignored for now);
  - the coexistence of the API with the WhatsApp Business app on the same number;
  - template listing fields and paging;
  - the display number and quality fields.

## 13. Open points for the owner

- **O-W1** Relay on our gateway (recommended), or tunnel only?
- **O-W2** Is the relay a Hero / Super Hero feature, or for everyone?
- **O-W3** Keep conversations forever, or delete them after N months by default?
- **O-W4** Which number: a new SIM for the API, or try Meta's coexistence on the current WhatsApp Business number?

## 14. The Tech Provider design (built 18 Dec 2026)

Boss's decision (18 Dec): Pothipath acts as an Independent WhatsApp Tech Provider. Business verification is on hold
by his choice; nothing here depends on it. Meta's facts below were read on 18 Dec 2026 in Meta's documentation
(base `https://developers.facebook.com/documentation/business-messaging/whatsapp`, pages named in brackets).

**Meta's shapes used** (each checked against the docs; the played Meta in the tests answers with them):
- Embedded Signup: `FB.login(cb, { config_id, response_type: 'code', override_default_response_type: true, extras:
  { setup: {} } })` [embedded-signup/implementation]. The code reaches the callback as `authResponse.code`, lives 5
  minutes, and only when the user presses Finish. The window's `postMessage` (origin ends with facebook.com, `type`
  `WA_EMBEDDED_SIGNUP`) gives `event` FINISH (also FINISH_ONLY_WABA, FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING) with
  `phone_number_id`, `waba_id`, `business_id`; version 5 sends `messaging_account_ids` instead of `waba_id`
  [embedded-signup/version-5]. Requests without a version run as v4 since 15 Oct 2026 [embedded-signup/versions].
- Code exchange, on the gateway only: `GET /oauth/access_token?client_id&client_secret&code` answers
  `{ access_token, token_type }`; a business integration system user token that does not expire by default
  [embedded-signup/onboarding-customers-as-a-tech-provider, access-tokens].
- `POST /{waba}/subscribed_apps` (no body) answers `{ success: true }`; `DELETE` unsubscribes.
- `POST /{phone-number-id}/register { messaging_product: 'whatsapp', pin }` answers `{ success: true }`; within 14 days
  of signup [solution-providers/manage-phone-numbers]. A number onboarded from the WhatsApp Business app
  (coexistence) is not registered.
- Phone number fields: `display_phone_number`, `verified_name`, `quality_rating`. `messaging_limit_tier` is
  deprecated; the limit is `whatsapp_business_manager_messaging_limit` (TIER_250 ... TIER_UNLIMITED), per business
  portfolio [messaging-limits].
- `account_update` [webhooks/reference/account_update]: PARTNER_ADDED / PARTNER_REMOVED carry `waba_info.waba_id` and
  `owner_business_id`. In Meta's partner sample `entry.id` is the partner's business, so the customer's account is
  read from `waba_info.waba_id`. account_update always goes to the app's default callback.
- "Messaging account": Meta's new name for a WABA. Until version 4 the id still arrives as `waba_id` and endpoints keep
  `/{WABA-ID}/...`. Meta plans new endpoints with Messaging account and WhatsApp account (WAAC) ids from H1 2027, and
  requires them in H1 2028 [account-model-evolution/onboarding]: a later change here.
- Credit lines are for Solution Partners; a Tech Provider's customers add their own payment method in WhatsApp
  Manager [embedded-signup/overview].

**Gateway** (`gateway/site/app/whatsapp.php`, tables `gwa_*` in `app/db.php`, settings in `config.sample.php`):
- `GET /v1/wa/webhook`: the handshake with `wa_verify_token`. `POST /v1/wa/webhook` (up to 3 MB): `X-Hub-Signature-256`
  checked with `wa_app_secret` on the exact bytes, each signature once; `messages` changes go to the queue of the
  licence whose phone number id (else WABA id) it is; partner events are noted (`gwa_partners`), PARTNER_REMOVED
  marks the account removed. Unknown numbers are answered 200 and dropped (Meta would retry for 7 days).
- `POST /v1/wa/connect` (computer, signed, cloud plans) gives a one-time state (30 minutes) and the address of
  `/wa/signup`, the gateway's Embedded Signup page (Facebook's JS SDK, `wa_app_id`, `wa_config_id`, strict CSP).
- `POST /wa/signup/finish` from that page: state used once, the code exchanged, the number checked against
  `GET /{waba}/phone_numbers` (the browser's message could be altered), refused when another licence has it,
  `subscribed_apps`, the token sealed with `wa_token_key` (libsodium secretbox), status `needs_pin`.
- `POST /v1/wa/register { pin }`, `GET /v1/wa/account[?refresh=1]`, `DELETE /v1/wa/account` (unsubscribes, forgets the
  token and the queue), `POST /v1/wa/send { to, text | template }` (60 a minute per licence), `GET /v1/wa/templates`,
  `GET /v1/wa/inbox` and `POST /v1/wa/inbox/ack { upTo }`. Meta's refusals reach the computer as `meta_<code>` with
  Meta's title, not Meta's message (it can quote the number).
- Cron drops queued items after `wa_keep_ms` (14 days), states after a day, replay marks after 8 days.
- `wa_dev_links` (WABA id => licence id): Meta's test number's deliveries for a developer's licence.

**Desktop** (`server/core/pa-whatsapp/provider.ts`, `service.ts`): mode "provider" (normal) or "developer" (the
paste form). Provider: `connectStart`, `refreshAccount`, `registerPin`, `disconnect`, `pullInbox` (every 30 s from
`server/main.ts`, and on the inbox's refresh; each queued change goes through the same `apply` as the local hook:
the suite's STOP/START and window marks, the message kept and matched to the customer, statuses moved on; account
events make it ask the gateway again). Sending keeps the two steps (prepare, the owner's approval, confirm) and calls
the gateway. The gate is `whatsappEndpoint()` in `personal/edition.ts`: Personal, activated, Hero or Super Hero.

**Settings**: "Connect WhatsApp Business" opens the signup page in the browser; the page then waits (on focus and
every 5 s) until the cloud knows the number; a PIN box finishes it; the status line shows number, display name,
quality and messaging limit; "Update from Meta" and "Disconnect". The paste form shows only while the developer
connection is in use or after `localStorage.setItem('pa.whatsapp.dev', '1')`.

**For Boss to do (never by an agent)**: in the Meta app "PA Studio Messaging": Facebook Login for Business >
Configurations > an Embedded Signup configuration (its id goes in `wa_config_id`); WhatsApp > Configuration: callback
`https://cloud.pothipath.com/v1/wa/webhook`, a verify token he makes, fields `messages` and `account_update`; then in
`gateway/config.local.php`: `wa_app_id`, `wa_app_secret`, `wa_verify_token`, `wa_config_id`, `wa_token_key`
(base64 of 32 random bytes). For the test number: `wa_dev_links` with WABA 1720756099408995 and his licence id.

**Not verified**: no real Meta account was used. Not checked: Embedded Signup in a real browser (Facebook's popup,
the postMessage, the SDK under the page's CSP); that the code exchange needs no `redirect_uri`; registration and
quality/limit fields on a real number; coexistence numbers; Meta's real webhook bytes through the host's PHP; the
gateway on MariaDB (the tests use SQLite). Advanced Access for `whatsapp_business_management` /
`whatsapp_business_messaging` and Tech Provider status may need App Review and business verification before other
businesses can connect: to check with Meta when Boss resumes verification. The privacy policy must say that
customers' messages pass through Pothipath's server (Boss's plan, with a lawyer; no compliance is claimed here).

