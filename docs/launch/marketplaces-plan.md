# Marketplaces plan: selling PA Studio on public marketplaces

Status: research and plan draft, 15 Dec 2026. Research and writing only: nothing was posted, no account was made, no one was contacted.

Not legal, tax or financial advice. Every legal, tax and payout point below is a question for a lawyer or a chartered accountant (CA), not a conclusion.

Labels (same as `payments.md`): **[V]** read on the official page on 15 Dec 2026; **[S]** secondary source or search-engine extract of an official page that would not load; **[U]** unverified, confirm before relying on it; **[I]** our inference or recommendation.

## 1. Summary

- **First prove the basics, then sell anywhere.** The checkout is built (Kelviq as merchant of record, Razorpay as fallback, both issue licences by themselves) but has had no real sale yet; the Windows build is unsigned (SmartScreen warns) and the APK is sideloaded. [I]
- **Recommended order [I]:** (1) publish the Kelviq plans and prove one real purchase and refund; (2) Microsoft Store listing; (3) Product Hunt launch; (4) Gumroad as an extra listing with a key-redeem page; (5) AppSumo only later, once there are real users and a support routine.
- **Lemon Squeezy is out.** It stopped new sign-ups and shuts down on 31 Mar 2027. Its Stripe replacement does not appear to take India-based sellers. [V]/[S]
- **AppSumo is a weak fit today.** It asks for a team, runway and a track record, accepts about 10% of applicants, requires a 60-day no-questions refund window, lifetime updates and support for lifetime-deal buyers, and a price lower than anywhere else. [V]
- **Microsoft Store is the cheapest fix for SmartScreen** if the app can ship as MSIX (Microsoft signs it). Registration is free. Non-game apps can use their own commerce and keep 100%. [V]

## 2. Where the product stands (gaps that matter for selling)

- **Checkout exists, not yet proven with a real sale:** the site's buy buttons go to Kelviq (merchant of record: it charges, collects tax and refunds); its signed webhook (`gateway/site/app/kelviq.php`) turns a paid order into a licence and mails the buyer, and a full refund takes it back. Razorpay Standard Checkout (`razorpay.php`, `/buy`) is the fallback, where Pothipath Studio is the seller. Not yet tested: a real Kelviq delivery, a payment in Razorpay's window (see `docs/dev/personal.md`). Kelviq plans stay drafts until the owner publishes them.
- **Licences for marketplace codes are still hand-made:** Kelviq and Razorpay licences are automatic, but AppSumo-style codes and Gumroad keys need a redeem path (a code or key in, our licence out).
- **Unsigned Windows build:** SmartScreen hurts trust; Store EXE/MSI submissions must be CA-signed (self-signed rejected). [V]
- **Sideloaded APK:** fine for direct buyers; state it on every listing. [I]
- **No refund policy, EULA, terms, privacy page:** every channel needs them; lawyer to draft from `legal-essentials.md`.
- **Solo founder, no support routine:** AppSumo asks for a team; any deal launch brings a support burst. [V]

## 3. Channels

### 3.1 AppSumo

Sources [V]: [sell.appsumo.com](https://sell.appsumo.com), [Payment policy](https://appsumo.com/partner-terms/payment-policy), [Listing policy](https://appsumo.com/partner-terms/listing-policy), [Help: revenue share](https://help.appsumo.com/article/112-seller-revenue-share), [Licensing docs](https://docs.licensing.appsumo.com).

**How a seller applies.** A self-serve application form, about 5 minutes, no upfront cost. They review "product quality, fit and whether you'll be around in a year". About 10% of applicants are accepted. Stated eligibility: a working product (not beta), "a stable business with runway, a team, and a track record", an audience of small business owners, marketers, creators or agencies, and readiness to answer reviews and support buyers. Accepted categories named: SaaS, AI tools, vibe-coded apps, templates or courses. A downloadable desktop app is not named. [V]

**Select vs Marketplace.** The sell page describes "Select" as a premium badge earned by top performers (dedicated campaigns, priority placement). It no longer describes a separate "Marketplace" tier. Older blog posts do; treat those as out of date. [V]/[U]

**Revenue split.** The sell page says: you keep 95% of sales from buyers you bring; for buyers AppSumo brings you get 70%; rates are negotiated by category and expected performance. The help article and payment policy give no fixed rate and say it is negotiated. Revenue share is calculated on net revenue (gross minus the 10% AppSumo Plus discount and refunds). Secondary sources quote very different splits; trust only what is in a signed agreement. [V]/[S]

**Payout.** Net 60 end-of-month (April sales paid early July), via Ramp: ACH, wire, or other international options. Non-USD payouts may carry FX fees. They require "the appropriate IRS tax forms" before any payment and do not withhold or advise on tax. For an Indian seller, which form and any treaty position is a CA question. [V]

**What they require of the deal.** [V]
- 60-day "no-matter-the-reason" refund window by default (refunds reduce your share, even after payout).
- Lifetime-deal buyers get lifetime updates and support; annual buyers get one year.
- Listing stays live at least 120 days; pausing only after 120 days, up to 6 weeks; removing it early can void payments.
- Price must be "lower than anywhere" else.
- Upgrades must reach earlier buyers at no extra cost.
- Support code stacking, if the deal allows stacking.
- Lifetime deals are not required (annual pricing is accepted), except on AppSumo Radar, which is LTD only.

**Licence delivery.** Redemption codes (unique codes plus a landing page) or the Licensing API (webhooks for purchase, activate, upgrade, downgrade, deactivate, plus OAuth so your app fetches the buyer's key). The API is written around web accounts; fit for an offline desktop app is not stated. [V]/[U] For us, **codes** are simpler: pre-mint one-time codes with `admin.mjs` and a small redeem page on our site swaps a code for a licence. [I]

**Fit [I].** Good: audience matches; AI runs on the buyer's key or Ollama and data is local, so a lifetime buyer costs little in servers. Weak: solo founder, no track record, no checkout yet.

**Risks of a lifetime deal for a one-time-price product [I].**
- Super Hero is already lifetime. A deal "lower than anywhere" puts a public price below $69.99 on the same thing, which can stall direct sales.
- No recurring revenue pays for the post-launch support wave; refunds can arrive after the work is done.
- Net 60 plus refund clawback: cash is late and can shrink.
- 120 days minimum and lifetime support are long commitments for one person.

### 3.2 Gumroad

Sources: [Pricing](https://gumroad.com/pricing) [V]. Gumroad help pages did not load for the fetcher (script-rendered), so their text below is from search-engine extracts of gumroad.com/help [S].

**Fees.** 10% + $0.50 per sale through your own profile or direct links; 30% when the buyer came through Gumroad Discover. No monthly fee. Gumroad says it is the merchant of record and handles sales tax collection and remittance since 1 Jan 2025. [V]

**India payouts.** Help pages list India with INR as payout currency, but also say bank payouts cannot be set up on India-based accounts created now; PayPal is the fallback for new accounts. Minimum payout $100 (instant payouts from $1); India paid on Tuesdays. These lines conflict; confirm in the payout settings before relying on Gumroad. [S]

**Licence keys and API.** Gumroad generates a key per sale for products with licence keys on. There is no way to import or upload our own keys. Verify with `POST https://api.gumroad.com/v2/licenses/verify` using `product_id` and `license_key`; `increment_uses_count` defaults to true. There are also enable, disable, rotate and decrement-uses endpoints. The uses count is global per key, not per device. [S] Whether verify needs an access token: [U].

**Verify Gumroad keys, or have Gumroad deliver ours? [I]** Gumroad cannot deliver our keys (no import). Two choices:
- **A. App accepts Gumroad keys directly** via the verify API. Simple, but the app then needs Gumroad online, which clashes with local-first and offline use, and we support two licence formats.
- **B. Exchange once (recommended).** Buyer enters the Gumroad key once; our licence server verifies it with Gumroad (counting uses to catch re-use), then issues our own licence in the `admin.mjs` format. The app never talks to Gumroad again; one licence format for every channel.
- Either way `admin.mjs` needs a non-interactive server mode so keys are minted without the owner at the keyboard.

**File delivery.** Paid products up to 16 GB per file; free 250 MB. [S] Better to sell the licence and link to the installer on our site, so updates need no re-upload. [I]

**Fit [I].** Fastest real checkout (hours, not weeks). Fee double Paddle's; India payout unclear for new accounts. A stopgap or second button, not the long-term checkout.

### 3.3 Merchant of record for our own site: Paddle (and why not Lemon Squeezy)

**Paddle** [V]: [pricing](https://www.paddle.com/pricing). 5% + $0.50 per checkout transaction; no monthly fee; orders under $10 need bespoke pricing. Paddle acts as merchant of record: collects and files sales tax and VAT, handles fraud, chargebacks and buyer billing support. Licence keys are not mentioned on the pricing page, so assume we mint our own on a payment webhook. [V]/[I]
- Seller eligibility: Paddle help says it serves software businesses anywhere except a sanctions list; India is not on it. Payout currency for India and minimum threshold: a blog says no INR payouts and a monthly minimum. [S] Paddle reviews each seller and website before going live; expect to need pricing, terms, privacy and refund pages visible on the site. [U]
- Buyers in India can pay by UPI in INR through Paddle. [S]

**Lemon Squeezy: do not start.** Its pricing page shows no new sign-ups and shutdown on 31 Mar 2027, pointing to Stripe Managed Payments. [V] That covers payments and tax only (no licence keys) and, per a Paddle page, does not take India-based sellers. [S]

**Fit [I].** Paddle is the best main "Buy" button: half Gumroad's fee, merchant of record, one webhook to auto-mint licences. Needs the most preparation (approval, legal pages, webhook).

### 3.4 Microsoft Store

Sources [V]: [Get started](https://learn.microsoft.com/en-us/windows/apps/publish/faq/get-started-with-the-microsoft-store), [Open a developer account](https://learn.microsoft.com/en-us/windows/apps/publish/partner-center/open-a-developer-account).

- **Registration is free** for both Individual and Company accounts via storedeveloper.microsoft.com. Individual accounts are for distribution "not in relation to their business, trade, or profession". A paid commercial product points to a **Company** account: DUNS number or official business documents, plus a work e-mail on our own domain (hello@pothipath.com qualifies). Manual review 2 to 5 business days. Whether a sole proprietorship's documents are accepted: [U].
- **Commerce:** non-game apps may use their own commerce and keep 100%, or Microsoft's commerce at 15% for apps.
- **Signing:** MSIX packages are re-signed by Microsoft after certification, so Store installs carry no SmartScreen warning. EXE/MSI installers are not re-signed and must be Authenticode-signed by us with a CA certificate. Microsoft-hosted signing for individuals is limited to the US and Canada; an OV certificate elsewhere is typically $150 to $300 a year. [V]/[S]
- Certification takes up to three business days.

**Fit [I].** Strong. Fixes trust for Store installs without a certificate, adds Windows search discovery, and the Free tier can be the listing with upgrades through our own checkout. Main risk: packaging an app that runs a local PostgreSQL server as MSIX (service, ports, data folder, updates) may need real work. Test before promising a date.

### 3.5 Product Hunt

Source [V]: [Build your product page](https://help.producthunt.com/en/articles/17834537-4-build-your-product-page), [How to post](https://help.producthunt.com/en/articles/479557-how-to-post-a-product).

- Post from a personal account (company accounts cannot post); new accounts need posting access first. Schedule up to 30 days ahead; the day runs from midnight Pacific Time. Listing: name up to 40 characters, tagline up to 60, description up to 500, logo, at least one gallery image (three recommended), up to three tags, maker comment up to 5,000 characters.
- Rule: "Ask for feedback, never for upvotes."
- Cost and how products get featured: not stated on the pages read. [U]

**Fit [I].** A one-day attention spike, not a sales channel. Worth it only once a visitor can download, buy and get a licence in minutes, with a signed installer or Store link. Midnight PT is 1:30 pm IST, so launch day runs through the Indian night; plan support cover.

### 3.6 Others considered

- **Razorpay Payment Pages (India, INR).** 0.2% plus gateway fees (2% domestic, up to 3% international, plus GST on fees). [V] [pricing](https://razorpay.com/pricing/). Not a merchant of record, so GST is ours (CA question). See `payments.md` Part B. Good as an "India price" button. [I]
- **PitchGround, Dealify, StackSocial.** No official seller terms found; reviews report payout and support complaints for PitchGround. [S] Skip for now. [I]
- **Instamojo, Setapp.** Not researched in depth; Setapp is macOS-focused, no fit. [U]/[I]

## 4. Recommended order and what must be ready first

| Step | Channel | Must be ready in the product and site first |
|---|---|---|
| 0 | Basics (all channels) | Refund policy, EULA, terms, privacy page (lawyer); support page with FAQ, known limits (Windows only, APK sideloaded) and a response-time promise; a pricing page that matches the app's Free limits. |
| 1 | Own site checkout: Kelviq (built), Razorpay as fallback (built) | Publish the Kelviq plans; one real test purchase and refund end to end ("Send test event" first). Paddle only if Kelviq does not work out. Gumroad later, as a listing for discovery, with a key-redeem page. |
| 2 | Code signing | OV certificate or Store MSIX route chosen; signed installer and signed updater. Can run in parallel with step 1. |
| 3 | Microsoft Store | Company account (DUNS or business documents); MSIX test build with PostgreSQL working, or signed EXE/MSI; Store listing images; age rating questionnaire. |
| 4 | Product Hunt | Steps 1 to 2 done; signed installer or Store link; demo video and gallery; maker comment; support cover for the launch day (IST night). |
| 5 | AppSumo (optional, later) | Some months of sales and support history; code redeem page; capacity for 60-day refunds and lifetime support; a deliberate decision on the price below $69.99. |
| Any time | Razorpay INR page (built) | GST registration question answered by a CA before selling in INR. |

## 5. Pricing notes (options, not decisions)

Net figures are simple arithmetic on the published fee only. They ignore currency conversion, payout fees, taxes and refunds. [I]

| Channel | How $29.99 / $69.99 could map | Net per sale on published fee |
|---|---|---|
| Paddle | Same two prices; Free stays a download. | Hero about $27.99; Super Hero about $65.99 (5% + $0.50). |
| Gumroad (direct link) | Same two prices as two versions of one product; or pay-what-you-want with a minimum of $29.99 for Hero. | Hero about $26.49; Super Hero about $62.49 (10% + $0.50). Through Discover, 30% instead. |
| Microsoft Store | (a) Free listing, upgrade through our own checkout (keep 100%). (b) Paid Store add-ons at the same prices through Microsoft commerce. | (b) Hero about $25.49; Super Hero about $59.49 (15%). |
| AppSumo | (a) One code = Hero, two stacked codes = Super Hero. (b) One LTD tier equal to Super Hero only. (c) Annual pricing instead of LTD. Price must be lower than anywhere. | Depends on the negotiated share; sell page says 70% for AppSumo-sourced buyers. No figure assumed here. |
| Product Hunt | Launch-day discount code on the Paddle or Gumroad checkout, time-limited. | As the checkout used. |
| Razorpay (INR) | A separate INR price for India (set on purpose, not a straight conversion). | Gateway fee plus 0.2%, plus GST on fees. |

Pricing risks to weigh [I]: a public AppSumo price below $69.99 sits next to our own Super Hero price; a PWYW minimum invites buyers to pay only the minimum; different prices on different channels need one place that lists them all, so support can answer.

## 6. Checklist

Product and site
- [x] Checkout on pastudio.pothipath.com (Kelviq; Razorpay fallback) — built
- [x] Automatic licence and e-mail on payment; back to Free on a full refund — built
- [ ] Kelviq plans published; one real purchase and refund checked end to end
- [ ] Resend-licence page for support
- [ ] Gumroad key exchange endpoint (if Gumroad is used)
- [ ] Code redeem page (if AppSumo is used)
- [ ] Signed Windows installer and updater, or MSIX via the Store
- [ ] Support page, FAQ, response-time promise, status of Android APK
- [ ] Refund policy, EULA, terms, privacy page (lawyer)
- [ ] GST, export of services, foreign payouts, US tax forms for AppSumo (CA)

Open questions for the owner
- **Q1.** Is Kelviq approved and live? If not, Razorpay meanwhile, or Paddle as the merchant of record instead?
- **Q2.** Accept Gumroad keys in the app, or exchange them once for our own licence (recommended)?
- **Q3.** Code signing: buy an OV certificate, go Store-only with MSIX, or both?
- **Q4.** Microsoft Store account as Company: do we have DUNS or business registration documents?
- **Q5.** Store model: free listing with own checkout, or Microsoft commerce at 15%?
- **Q6.** AppSumo at all? If yes, which tier mapping and what price below $69.99 is acceptable?
- **Q7.** Is a lifetime-support promise to AppSumo buyers acceptable for one person?
- **Q8.** A separate INR price for India? At what level?
- **Q9.** Refund window on our own checkout (AppSumo forces 60 days; ours can differ, lawyer to confirm wording).
- **Q10.** Product Hunt date, and who covers support during the IST night.

Items still to confirm [U]: Gumroad India payout path for a new account; whether Gumroad verify needs a token; Paddle payout currency and minimum for India; whether AppSumo accepts a downloadable Windows app; whether a sole proprietor can open a Microsoft Store Company account; MSIX packaging of the local PostgreSQL server.
