# Can PA Studio offer what the "Claude for Small Business" plugin does? (18 Dec 2026)

**Source:** academy.claude.com, tutorial "How to install the Claude for Small Business plugin" (read 18 Dec 2026).

## Summary

The plugin is a bundle of about 40 skills on top of Claude plus the owner's cloud tools: QuickBooks, Stripe, Shopify, HubSpot, Gmail, Canva and others. It needs a paid Claude plan and works through connectors.

PA Studio already holds the same data on the person's own computer: books, bills, customers, stock, staff, mail, calendar and tasks. Its assistant has tools and an approval step for every change. So most of these skills can become **PA Studio skills over our own data**, with no connector needed.

**Our edge.**
- The data stays local.
- The skills fit Indian GST and UPI.
- There is no separate subscription to each tool.

**Our gap.**
- Outside data: ads, SEO, lead lists, reviews, Canva.
- Real sending: mail exists. WhatsApp is held.

## Fit, skill by skill

Legend:
- ✅ = can do now, or with a skill prompt only.
- 🟡 = needs a small build (a new tool or report).
- 🔴 = needs outside data or a connector (larger).

### Running the business

| Plugin skill | PA Studio today | Fit | What to build |
|---|---|---|---|
| monday-brief / business-pulse | Plan my day, business_summary, tasks, calendar, notices | ✅ | A "Weekly brief" skill: cash, sales, dues, stock, calendar. Can run on a schedule through an automation. |
| cash-flow-snapshot | Books, bills, payments, repeating bills | 🟡 | A 30/60/90-day forecast report from dues and repeating bills. |
| invoice-chase / plan-payroll reminders | "What you owe" reminders as WhatsApp text, mail drafts | ✅ | A skill that ranks overdue bills and drafts one reminder each. Sending stays manual, or by mail after approval. |
| pay-the-bills / ap-processor | Purchase bills, payments | 🟡 | Read a bill from a mail attachment or upload (PDF or photo), then a draft purchase entry for approval. |
| restock / inventory-planner | Products with stock and reorder level | 🟡 | Sell-through rate, reorder suggestions, a purchase-order draft and a supplier mail draft. |
| close-month / month-end-prep | Periods with soft lock and lock, trial balance, P&L | 🟡 | A month-close checklist skill: unposted items, a gap list, a CA packet (CSV/PDF). |
| tax-prep / tax-season-organizer | GST return summaries (GSTR-3B helper, HSN) | 🟡 | An India version: a GST month-end pack for the CA. Not US 1099. Our GST rules are unreviewed, so the output must say "for your CA". |
| payroll-prep | Staff and pay | 🟡 | Check attendance and pay entries, flag gaps, ready the pay run. There is no PF/ESI filing. |
| report-builder / report-pack | Dashboards, tables, assistant "add up a table" | ✅ | A "save this as a report" skill, plus scheduled runs through automations. |
| inbox-manager | Mail with categories, AI drafts | ✅ | A triage skill: sort, flag what needs you, draft replies in your voice. |
| ticket-deflector | Mail plus customer and sales lookup | ✅ | A skill that reads a customer mail, looks up their bills, and drafts a reply. |
| contract-review | Assistant plus attachments (read) | 🟡 | Summary, red flags and a marked-up copy. Must say "not legal advice". |
| hiring-screener / job-post-builder | Tasks, calendar, notes | 🟡 | A job post and interview kit are easy. Ranking applicants from mail is medium. |

### Growing the business

| Plugin skill | PA Studio today | Fit | What to build |
|---|---|---|---|
| reactivate | Customers plus sales history | ✅ | Find customers who stopped buying and draft personal win-back messages. |
| call-list / lead-triage | Mail categories (Lead), customers, tasks | 🟡 | A small "Leads" list with a score, and a daily call list with talking points. |
| crm-autopilot | Mail, calendar, customers | 🟡 | Log mail and meetings against a customer and flag stalled deals. Needs a deals table. |
| outreach-composer / speed-to-lead | Mail drafts, Follow up skill | ✅ / 🟡 | Drafts work now. Auto-answering new enquiries at night needs a rule plus approval, or a held send. |
| proposal-builder | Print templates, products, GST bill PDF | 🟡 | A quote or estimate document, then "convert to bill". |
| social-content-engine / content-strategy | Socials pages, assistant | 🟡 | A content calendar and captions in your voice. Posting stays manual (we never type into social pages). |
| review-reputation | — | 🔴 | Needs Google Business Profile reviews: a connector or the person pastes them. |
| lead-finder / grow-pipeline | Web search, read page | 🔴 | Real lead lists need a data provider. |
| ad-manager / seo-ai-visibility / growth-pulse | — | 🔴 | Needs the Google, Meta Ads and Search Console APIs. |
| canva-creator | Whiteboards, print designer | 🔴 | Needs Canva's API. A simple poster or post maker of our own is possible later. |
| grant-rfp-writer | Web search | 🟡 | Indian schemes (MSME, Udyam) are a research skill, with a "check with an advisor" note. |

### Setup and extension

| Plugin skill | PA Studio today | Fit |
|---|---|---|
| smb-onboard | Welcome setup, Your business, Today "kits" | ✅ Already there. |
| build-agent (turn a repeated task into a skill or schedule) | Own skills, automations from a sentence (notices only) | 🟡 Let a skill run on a schedule, with changes still needing approval. |
| build-connector | Connections (databases, files, Google Sheets) | 🟡 Add REST and webhook connections. |

## Built: skill pack 1 (18 Dec 2026)

Built-in skills in `server/core/assistant/skills.ts`:
- Weekly brief
- Payment reminders
- Win back customers
- Sort my inbox
- Reply to a customer
- Save as a report

New tools:
- `find_in_business`, with `overdue` (oldest dues first, days waiting, how the customer usually pays) and `lapsed` (customers quiet for N days);
- `list_mail` and `read_mail` (read only; the model reads mail only when the person asks);
- `save_skill` (a report saved as the person's own skill; shown first, can be undone).

WhatsApp works as Boss confirmed on 18 Dec 2026:
1. The assistant writes the draft (`draft_whatsapp`).
2. "Open in WhatsApp" opens WhatsApp Web under Socials with the text ready.
3. The person presses Send there.

E-mail goes out only through `send_email`, which needs the word "send" every time.

Not yet tested with a real AI model.

## Suggested order

1. **Skill pack 1, prompts over existing tools, low cost:**
   - Weekly brief, Invoice chase, Win-back, Inbox triage, Customer reply, Save as report.
2. **Small builds:**
   - cash-flow forecast;
   - reorder and purchase-order draft;
   - month-close checklist and CA packet;
   - quote/estimate to bill;
   - reading bills from attachments;
   - scheduled skills.
3. **Later, with connectors:**
   - Google Business reviews, Search Console and Ads (on the Hero editions, after consent);
   - Canva;
   - lead data.

## Cautions

- Nothing goes out without approval: that is already our rule. Mail send asks every time. WhatsApp is held.
- Tax, payroll and contract outputs are drafts for a CA or lawyer. We never claim compliance.
- Sending through the official WhatsApp API waits for Boss's release.
