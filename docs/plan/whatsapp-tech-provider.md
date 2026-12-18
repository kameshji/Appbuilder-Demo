# WhatsApp in PA Studio: Pothipath as a Tech Provider

Decided 18 Dec 2026. PA Studio users send messages from **their own** WhatsApp Business numbers. Pothipath Studio does not send its own messages: it provides the software. On Meta's platform this role is an **Independent Tech Provider**.

This replaces the "each user pastes their own IDs and token into Settings" design on branch `claude/wa-cloud-api-f6ffc4`. The send rules stay the same: every message is a draft that the owner approves.

## Held back until Boss releases it

Boss decided on 18 Dec 2026: "do not enable it for end users until I say so". The feature is in the code but is off everywhere by default.

- **PA Studio:** `server/core/personal/previews.ts` lists `whatsapp-business` as held.
  - While held, the `/personal/whatsapp/*` routes answer 404 and the gateway pull does not start.
  - `GET /status` does not name it, so Settings → WhatsApp Business and Socials → Business inbox stay hidden.
  - To try it on one computer, start that computer with `PA_PREVIEWS=whatsapp-business`. For the test copy: `$env:PA_PREVIEWS = 'whatsapp-business'; node scripts/personal/dev-desktop.mjs`.
- **Gateway:** every WhatsApp call (webhook, sign-up page, the computer's calls) answers 404 unless `config.local.php` has `'wa_enabled' => true`.
- **Releasing:** only on Boss's word. Remove `whatsapp-business` from `HELD`, set `wa_enabled` on the live gateway, and ship a release.

## What exists on Meta (18 Dec 2026)

| Item | Value |
|---|---|
| Business portfolio | Pothipath Studio, id `1187093947130755`, **not verified** |
| App | PA Studio Messaging, App ID `1702712894682916`, Business type, unpublished |
| Use case | Connect with customers through WhatsApp |
| Tech Provider onboarding | Started as **Independent Tech Provider**. 0 of 2 steps done |
| Test number | +1 555 641 1082, Phone Number ID `1476582375543786`, WABA `1720756099408995` |
| Test recipient | Boss's own number, verified. Meta's sample template was delivered |

## How a PA Studio user gets connected

1. In PA Studio, Settings → WhatsApp Business has a "Connect WhatsApp Business" button.
2. The button opens Meta's **Embedded Signup**: either Meta's hosted page or our own page that uses the Facebook JS SDK. There the user:
   - signs in to Facebook;
   - picks or creates their own business portfolio and WhatsApp Business account;
   - adds their number and confirms it with the code Meta sends;
   - picks a display name.
3. Meta tells our server through the `account_update` webhook (event `PARTNER_ADDED`), which carries the user's WABA ID and business ID. With our own Embedded Signup page we also get a code. The server exchanges that code for a business token; the exchange needs the App secret, so it only ever happens on the server.
4. Our server then:
   - subscribes the app to that WABA (`POST /{waba-id}/subscribed_apps`);
   - registers the number with the user's 6-digit PIN (`POST /{phone-id}/register`).
5. **Billing:** as an Independent Tech Provider, each user adds their own payment method to their own WhatsApp account, and Meta bills them directly in INR. Pothipath never handles message money.

Check each API call against Meta's current docs when building. In late 2026 Meta started calling a WABA a "Messaging account", so field names may have changed.

## What changes in the code

- **A server becomes necessary.** The webhook is one public HTTPS address for the whole app, shared by all users. It must:
  - check Meta's signature using the App secret;
  - find which PA Studio user owns the WABA or phone number;
  - pass each message and status on to that user's PA Studio, where the desktop app picks it up.
- **Our gateway is the natural home for this.** It also keeps the per-user business tokens, encrypted. In this design the App secret and the users' tokens never reach the desktop app.
- **Sending:** PA Studio sends through the gateway, which uses the token for that user's WABA. The two-step draft → approve flow stays in the desktop app.
- **Settings:** the screen for pasting IDs, token and secret becomes "Connect WhatsApp Business" plus a status line (number, display name, quality rating, messaging limit). Keep the manual mode only as a hidden developer option for the test number.
- **Customer messages pass through Pothipath's server.** Privacy policy and consent text must say so. Have a lawyer check this against the DPDP Act; do not claim compliance.

## Meta steps still open, and who does them

| Step | Needs | Who |
|---|---|---|
| Business verification of "Pothipath Studio" | A document with the business's legal name and address. Vendor lists for India name a GST certificate, an Udyam (MSME) certificate, a Shop & Establishment licence and a business bank statement. The name typed in Meta must match the document exactly. The business is not registered today, so this is the blocker. Udyam registration is free and online; ask an accountant first. | Boss |
| App settings → Basic | Privacy policy URL, terms URL, user data deletion URL or instructions, app icon (1024×1024), category | Pages drafted by us; text checked by a lawyer; publishing them on the site needs Boss's yes |
| Webhook | Callback URL on the gateway, plus a verify token that Boss makes himself; subscribe to `messages` and `account_update` | We build the endpoint; Boss sets the token |
| App Review | Advanced access to `whatsapp_business_messaging` and `whatsapp_business_management`. Screen recordings show sending a message and creating a template from PA Studio | We prepare the recordings; Boss submits |
| Access verification (Tech Provider) | Basic business details. This is separate from App Review | Boss |
| Embedded Signup | Either "Generate link" for Meta's hosted page, or our own page with a Facebook Login for Business configuration | Us, after the reviews pass |
| INR billing | Each user's own WhatsApp account. Pothipath's own test account also needs it before 31 Dec 2026 | Each owner |

Vendor docs report a limit of 200 new customers per rolling 7 days once all checks pass. After reaching 2,500 messages a day, 10 monthly active customers and 90% quality, we can upgrade to Tech Partner.

## Sources

- Become a Tech Provider: https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers
- Hosted Embedded Signup: https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/hosted-es
- Onboarding customers as a Tech Provider: https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-customers-as-a-tech-provider
- account_update webhook: https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/account_update/
- Tech Providers (access verification): https://developers.facebook.com/docs/development/release/tech-providers/
- India documents, from a vendor (not Meta): https://support.wati.io/en/articles/11463208-meta-business-verification-required-documents-by-country
