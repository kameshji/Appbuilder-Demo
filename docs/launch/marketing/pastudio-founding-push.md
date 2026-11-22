# PA Studio: positioning and the founding-places push

Status: draft for the owner, 22 Nov 2026. Goal set by the owner: **all 600 founding places taken by 28 Feb 2027**
(300 Free, 200 Hero at $29.99, 100 Super Hero at $69.99, paid once). From March 2027 new people pay monthly.

Paid places in full: 200 × 29.99 + 100 × 69.99 ≈ **$13,000** before fees and tax. Free places earn nothing directly;
they are the trial and the word of mouth.

**Assumption** marks a number that is a judgement, not a measurement. Competitor prices are from memory: check each
one on the competitor's own page before it goes into an ad or a post.

---

## 1. What must be true before spending effort on reach

The counters on the site are real, so every visitor who arrives before these are done is partly wasted.

| Blocker | Why it matters for the 600 | Owner action |
|---|---|---|
| **Checkout** (Lemon Squeezy or Paddle) | A reservation today ends in "we write with how to pay". Every day between reserving and paying loses people. Target: payment link in the confirmation mail by **15 Dec**. | Pick the provider; I wire it in. |
| **Code signing** of the Windows build | Without it Windows SmartScreen warns "unknown publisher" on the first run. For a $30 purchase from a stranger this is the biggest single drop-off. | Buy a certificate (OV is enough to start). |
| **Privacy notice and terms** | Needed for checkout, for ads, and for the e-mail list. | A lawyer. |
| **Refund promise** | You can't try Hero before buying (Free is capped). A plain "14 days, money back, no questions" removes most of the risk felt. | Decide; the lawyer words it. |
| **FTP login** | The host refused the deploy login on 22 Nov (530). The site can't be updated until it's fixed. | Check the FTP password or a lock at the host. |
| **Employment clearance** | The earlier strategy (strategy.md §0) said no public commercial marketing before the notice period ends (about end of January 2027) without written clearance. | Confirm this is cleared, or the push below starts in February only. |

If the last row is not cleared, the plan below has to be squeezed into February alone. That makes 600 by
28 Feb very unlikely. Say which.

---

## 2. Positioning

**One line:** *PA Studio is the app builder you own: make the apps and automations your work needs, on your own
computer, with your phone along, for one payment.*

**For** small-business owners, solo professionals and organised individuals who run their work on spreadsheets,
notebooks and WhatsApp. **Who** have outgrown the spreadsheet but won't pay per user per month or put their data
in someone else's cloud. **Unlike** Power Apps, Airtable, AppSheet or Notion, PA Studio:
- runs on your own computer;
- keeps the data there;
- needs no sign-in to use it (the licence is a file);
- is paid once.

Unlike self-hosted tools (NocoDB, Baserow, Budibase), it needs no server, no Docker and no admin: install and start.

**Three proofs to repeat everywhere** (each one shown on the site, so nobody has to take it on trust):
1. **Yours.** The data stays in a database on your computer; backups are files you hold. It keeps working with the
   internet off.
2. **Paid once.** $29.99 once against, roughly, $20 per user per month for the big platforms. Over two years for
   one person, that's about $30 against about $480 (**check the current prices**).
3. **Real apps, not a list.** Tables, forms, automations, a phone app, an assistant that builds with you. The
   gallery shows real screens of the real program.

**What we don't claim:** enterprise, teams, compliance, "replaces Power Apps for your company". PA Studio is for
one person and their own work, so say so. It keeps refunds down and builds trust.

**The founding offer**, in one sentence used the same way everywhere: *"The first 600 people pay once, forever. From
March 2027 it's a monthly subscription."* This is true and checkable on the site, so it's real urgency, not
manufactured.

---

## 3. Who to reach first (in order)

| # | Group | Where they are | What they hear |
|---|---|---|---|
| 1 | **Spreadsheet-run small businesses** (stock, clients, service jobs, production), India first, then English-speaking | Local business WhatsApp and Facebook groups, LinkedIn, YouTube "Excel for business" viewers | "Turn your stock sheet into an app on your phone, in an afternoon, paid once." Use the four gallery apps as the four stories. |
| 2 | **Lifetime-deal buyers** | r/lifetimedeals, LTD Facebook groups, newsletters about lifetime deals | A one-time price is exactly what they look for. This is the fastest group for Hero and Super Hero. |
| 3 | **Privacy and local-first people** | r/selfhosted, r/privacy, r/LocalLLaMA (the assistant works with Ollama), Hacker News | "No account, no cloud, your data in your own database, the assistant with your own key or a local model." |
| 4 | **Subscription-tired no-code users** | r/nocode, r/Airtable, r/PowerApps, r/Notion, indie-hacker communities | "Same idea, no per-seat bill." Lead with the price table from §2. |
| 5 | **Personal organisers** (Life OS, tasks, notes, habits) | r/productivity, r/ObsidianMD-type audiences, YouTube productivity creators | Free edition; they fill the 300 Free places and talk. |

Groups 1, 2 and 3 buy the paid places. Group 5 mostly fills Free.

---

## 4. The numbers (all assumptions, to be replaced by real ones every week)

- Paid places need about **1 to 2 reservations per 100 well-aimed visitors**, and about **60–70% of reservations to
  pay** once checkout exists. So 300 paid needs about **25,000 well-aimed visits** over 14 weeks, roughly
  **1,800 a week**.
- Free fills easily; the risk is filling it with people who never use it. That's fine as long as they're real
  people: it's capped.
- Expect about **10–15% of the 300 Free users to upgrade to Hero** (about 30–45 places) if they get a mail at
  day 3 and day 10 that helps them build their first app.

**Milestones**

| Date | Free | Hero | Super Hero |
|---|---|---|---|
| 31 Dec 2026 | 150 | 50 | 20 |
| 31 Jan 2027 | 300 | 120 | 55 |
| 28 Feb 2027 | 300 | 200 | 100 |

If a month ends more than 25% under its line, switch to the paid tier in §6 at once rather than hoping.

---

## 5. The 14-week plan

**Weeks 1–3 (to 13 Dec): get ready, start quietly**
- Checkout, refund line, signing certificate ordered (see §1).
- **A 90-second film** of one real build: from a CSV of stock to a phone app. It goes on the site above the gallery
  and is the post in every channel. Recordly or OBS, real program, no actors.
- **Four short clips** (30 s each), one per gallery app. These are the WhatsApp, LinkedIn and Reels pieces.
- **Founding-member perks** written down and shown on the site, for example:
  - name in the credits;
  - a vote on what comes next;
  - a private group with the maker.
  Cheap to give, and buyers like them.
- **Referral**: each founding member gets their own link, and every 2 people who reserve through it move them up
  to the next perk (Hero to Super Hero updates). Manual tracking is fine at this size; I can add the code to the
  licence server.
- **Mails to the Free users**:
  - day 0, the download;
  - day 3, "build your first app in 10 minutes";
  - day 10, "what Hero adds, and how many places are left".

**Weeks 4–8 (to 17 Jan): launch in public**
- **Show HN**, written plainly by the maker: what it is, why local-first, what's paid. One post; answer every
  comment the same day.
- **Product Hunt** launch on a Tuesday or Wednesday, with the film. Line up 30–50 people beforehand who'll look at it
  that day (asking for upvotes is against their rules; asking people to look is fine).
- **Reddit**: one honest post per community from §3, following each one's self-promotion rules (most want
  disclosure, and a post that helps first). Space them out; never cross-post the same text.
- **Lifetime-deal communities**: one post with the price table and the founding counter.
- **India**: 10 to 20 business WhatsApp groups and LinkedIn, in English and Hindi, led by the stock-app clip.
  Offer to build the first app with 5 local businesses on a call: their stories become the case studies.
- **Two YouTube creators** (no-code or productivity, 10k–100k subscribers): a free Super Hero licence and an
  affiliate share (for example 30%). Small creators answer; large ones don't.

**Weeks 9–14 (to 28 Feb): close**
- **Weekly counter post**, every Monday: "Hero: 61 left". True scarcity, shown publicly. The counters do the
  work.
- **Case studies**: three short stories from real founding members (with their written permission).
- **Last call** on 14 Feb and on 25 Feb, by mail and in every channel: "the price goes monthly on 1 March".
- **On 1 March** the site switches to the subscription page. Keep the promise exactly: no extension "because
  places are left". That protects the price for later.

---

## 6. Paid reach (optional, by tier)

Only after checkout and signing are live; otherwise the money buys warnings and drop-offs.

| Tier | Spend over the push | Use |
|---|---|---|
| 0 | $0 | Everything in §5. |
| 1 | about $500 | Reddit ads on the §3 communities, and boosting the best organic post. Measure cost per reservation; stop under $15 per paid place. |
| 2 | about $1,500 | Add YouTube pre-roll of the 90-second film to "Excel inventory" and "Power Apps tutorial" searches; and one paid newsletter slot in a lifetime-deal or no-code newsletter. |

A Hero place earns about $27 after fees (**assumption**), so a paid place costing more than about $15 isn't worth
it, unless it's Super Hero.

---

## 7. What to measure, every Monday

- visits to the site, and from where (add privacy-friendly counting such as Plausible; it needs a CSP change);
- reservations, confirmed places and paid places per edition (`node scripts/licence/admin.mjs reservations`);
- Free → Hero upgrades;
- refunds and why;
- the one channel that brought the most paid places that week → do more of it next week.

---

## 8. What I can build to help (each one on your word)

1. Checkout link in the confirmation mail, and "paid" marked on the reservation.
2. Referral links and counts on the licence server.
3. The three mails to Free users (day 0, 3, 10).
4. A page with the 90-second film and the founding perks; the counter post as an image made from the live counts.
5. Privacy-friendly visit counting on the site.
6. The switch to the subscription page on 1 March 2027.
