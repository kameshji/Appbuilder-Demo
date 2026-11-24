# PA Studio: 50 Reddit posts

Written in the maker's voice. Before posting in any community, read its rules: many allow promotion only in a weekly thread, on a set day, or not at all. Posts marked **no link** are written to be useful without one; add the link only in a reply when someone asks. Space them out (no more than one or two a day, never the same text twice), stay in the thread for the first hours, and answer every comment. Say plainly that you made PA Studio.

Link: https://pastudio.pothipath.com

---

## Launch and show-and-tell

### 1. r/SideProject
**Title:** I built a local-first app builder: make your own business apps on your own PC, pay once

I'm the maker of PA Studio. It's a Windows program for building small business apps (stock, clients, service jobs, orders) without code. The difference from the usual tools: everything runs on your own computer. Your tables, files and automations never leave it, and it keeps working offline.

There's an Android app that pairs with your PC, an assistant that works with your own AI key or Ollama, whiteboards, and checked backups.

Pricing is the part I'm proudest of: the first 600 founding members pay once (Free, $29.99 or $69.99) and keep it. From March 2027 it goes monthly for new people.

Would love brutal feedback on the site and the idea: https://pastudio.pothipath.com

### 2. r/IndieHackers
**Title:** Launching with 600 "founding places" instead of a discount code. Here's the reasoning

Making PA Studio (a local-first app builder for small businesses) taught me that my buyers hate subscriptions but love honesty. So instead of a fake countdown, I'm opening 600 founding places: 300 Free, 200 Hero ($29.99 once), 100 Super Hero ($69.99 once). The counter on the site is live and comes from the same database that holds the places. After that, new members pay monthly from March 2027.

Founding members keep what they bought. That's the whole pitch.

Has anyone here run a capped founding offer? Did it fill, and what would you do differently?

### 3. r/buildinpublic
**Title:** Day 1 of the founding push: 0 of 600 places taken. Here's the plan

I'm launching PA Studio, a Windows app builder where your data stays on your computer. The goal: fill 600 founding places by the end of February 2027.

What's live: the site, Free sign-up, reservations for paid editions, an Android app, signed auto-updates.
What isn't yet: checkout (choosing a merchant of record now) and code signing for the Windows installer.

I'll post the real numbers here every week, good or bad. First question for you: would you fix code signing before marketing, or market while it's in progress?

### 4. r/microsaas
**Title:** Not SaaS on purpose: a one-time-price desktop tool in 2026

Everyone told me to make PA Studio a SaaS. I made it a desktop program instead: you build business apps on your own Windows PC, your data stays there, and founding members pay once.

Trade-offs I accepted: no usage analytics, no easy web demo, harder support. What I get: almost no server costs, a simple privacy story, and buyers who are tired of per-seat bills.

Anyone else selling one-time licences next to (or instead of) subscriptions? How do you handle updates long term?

### 5. r/developersIndia (on the day self-promotion is allowed)
**Title:** Built a local-first app builder from India: Electron, PostgreSQL bundled, Android app, PHP licence server on shared hosting

Sharing what I built, since the stack might interest people here.

- Windows program: Electron with a bundled PostgreSQL that only listens on the computer itself.
- Phone: a small native Android app that pins the PC's certificate, so pairing works on a home network without a certificate authority.
- Licence and sync server: plain PHP and MariaDB on shared hosting, every request signed with Ed25519.
- Updates: signed releases, checked file by file before installing.

The product is PA Studio, for small businesses to build their own apps. Happy to answer anything about the architecture.

### 6. r/Entrepreneur (no link)
**Title:** I stopped asking "SaaS or not?" and asked "where does my customer's data want to live?"

My customers are shop owners and service businesses. When I asked them where their stock and client data should live, almost all said "on my computer", not "in the cloud". So I built my product (an app builder) to run locally and sync to the phone only when they switch it on.

It changed everything downstream: pricing became one-time, the privacy page became short, and server costs nearly disappeared.

What question changed your product the most?

### 7. r/NoCode
**Title:** A no-code builder that runs on your own PC (no cloud account), feedback welcome

Most no-code tools are cloud platforms. I've built PA Studio as the opposite: a Windows program where you build tables, forms, apps and automations, and it all stays on your computer. Your phone pairs over your Wi-Fi.

You start from a CSV or a template, click once to get a list and form app, then arrange the screen. The assistant can help, with your own AI key or a local model.

There's a Free edition (25 tables, 10 automations). I'm the maker; I'd love to hear what you'd expect from a local no-code tool that I haven't thought of.

### 8. r/lowcode
**Title:** Local-first low-code: what would make you trust it for real work?

I'm building PA Studio, a low-code app builder that runs entirely on your own Windows PC with a bundled database. Backups are checked right after writing (checksums plus row counts), updates are signed, and the phone app pins your computer's certificate.

For those who've used low-code tools in real businesses: what's the thing that made you trust (or abandon) a platform? Export formats? Backups? Versioning? I want to get the boring essentials right first.

### 9. r/AppIdeas (no link)
**Title:** Idea I ended up building: "Power Apps for one person, on your own PC"

The idea: people outgrow spreadsheets long before they can justify per-user cloud platforms. Give one person a proper app builder on their own computer, paid once, with their phone along.

I built it (it's called PA Studio). The hardest parts weren't the builder; they were phone pairing on a home network, safe updates and backups you can trust.

If you've had a similar idea: what stopped you, cost, tech or distribution?

### 10. r/startups (in the weekly share thread)
**Title:** PA Studio: build your own business apps on your own PC, 600 founding places

Stage: launched, pre-revenue. What it is: a local-first app builder for small businesses (tables, apps, automations, phone app). Ask: feedback on positioning. Is "the app builder you own" clear, or does it sound like a code editor? https://pastudio.pothipath.com

---

## Spreadsheets and small business (mostly no link)

### 11. r/smallbusiness (no link)
**Title:** When did you realise your spreadsheet had become your business?

For me it was the day two people edited "stock_final_v3.xlsx" at once and we lost a week of orders.

I'm curious how others moved on: did you go to a paid platform, hire someone to build something, or just get stricter with the sheet? I ended up building my own tool (I make software), but I know that's not an answer for most people.

### 12. r/smallbusiness (no link)
**Title:** Cheapest reliable way to track stock for a small shop without a monthly subscription?

Asking for the many shop owners I talk to. Most inventory apps are 15 to 40 dollars a month per user. For a 2-person shop that's a lot for a list with reorder levels.

Options I've seen work: a well-built spreadsheet with conditional formatting, a one-time-purchase desktop app, or a self-made app in a no-code tool. What has actually worked for you over a year or more?

### 13. r/excel (no link, tip post)
**Title:** Five signs your workbook wants to be a small app

1. More than one person types into it.
2. You have a "do not edit this column" note.
3. You copy rows between tabs to change their status.
4. You filter the same way every morning.
5. You've emailed it to yourself to use on your phone.

None of these mean Excel is wrong. They mean a form, a list and a status field would save you time. What's your number six?

### 14. r/excel (no link)
**Title:** How I structure a CSV so it imports cleanly into any database or app builder

One header row, one thing per row, no merged cells. Dates as YYYY-MM-DD. Numbers without currency symbols. A unique ID column even if it feels redundant. Status as a fixed list of words, not colours.

I make an app builder and 90% of import problems I see come from these. Anything you'd add?

### 15. r/Entrepreneur (no link)
**Title:** The hidden cost of per-seat software for a 3-person business

Three people, five tools, each 10 to 25 dollars per user per month. That's often 3,000+ dollars a year before anyone has done any work. And when you stop paying, you lose access to your own data.

I've become a fan of tools you pay for once and that keep working. Which of your subscriptions would you happily swap for a one-time purchase?

### 16. r/sweatystartup (no link)
**Title:** Field service businesses: how do you log jobs, notebook, WhatsApp, or an app?

I've been talking to AC repair, plumbing and appliance service owners. Most run on a notebook plus WhatsApp photos, and lose track of who visited where.

I built a simple field service log (customer, address, job, technician, status, charge) that runs on the owner's PC and lets the owner update jobs from their phone on the road. Curious what others use and what's missing from the big tools.

### 17. r/IndiaBusiness (no link)
**Title:** For small businesses in India: which software do you actually pay for every month?

Tally, WhatsApp Business, maybe a billing app. Beyond that, most owners I meet run on Excel and notebooks because per-user dollar pricing doesn't make sense.

I'm building a one-time-price app builder (made in India) and want to understand: what would you pay once for, that you'd never pay monthly for?

### 18. r/StartUpIndia
**Title:** Made in India, priced for India: a one-time app builder for small businesses

Hi all, I'm the maker of PA Studio. It lets a shop, workshop or service business build its own apps (stock, orders, jobs, clients) on its own PC, with an Android app for the phone.

Founding members pay once, and Free is free. UPI checkout for Indian buyers is planned. I'm looking for 5 businesses to set up their first app with me on a call, free, in exchange for honest feedback. Comment or DM if that's you.

### 19. r/manufacturing (no link)
**Title:** Small workshops: how do you track orders through cutting, stitching, QC and packing?

I see lots of whiteboards and Excel. The big MES tools are far too much for a 10-person workshop.

A simple production board (order, product, quantity, stage, due date, line) covers 80% of what owners tell me they need. What would the other 20% be for you?

### 20. r/freelance (no link)
**Title:** How do you track follow-ups without paying for a CRM?

I tried three CRMs and they were all built for sales teams. What I needed was: client, next step, date, deal value, status. I ended up with a tiny app on my own computer that does just that.

What's your minimal follow-up system?

---

## Local-first, privacy and self-hosting

### 21. r/selfhosted (where allowed, e.g. a project-sharing day)
**Title:** Not a server, but local-first: an app builder that keeps everything on your desktop

I know this sub is about servers, so a caveat: PA Studio is a Windows desktop program with its own bundled PostgreSQL, listening only on localhost. No cloud account, nothing in the cloud by default. Your phone pairs over your LAN, pinning the PC's certificate.

There's an optional relay for phone entries away from home, end-to-end sealed (AES-256-GCM, keys only on your devices).

Would this crowd prefer a headless server mode? Honest question, it's on my list.

### 22. r/privacy (no link)
**Title:** What a privacy-respecting desktop app should send home, and what it shouldn't

Building a desktop app, I wrote down exactly what leaves the user's computer: a weekly licence check (licence number, install ID, version), an update check, and nothing else unless they switch on phone sync, which is end-to-end sealed.

No analytics, no crash reports with data, no "improve the product" telemetry. Is that a reasonable baseline? What would you add or remove?

### 23. r/LocalLLaMA
**Title:** Added Ollama support to my app builder's assistant, and it asks before it acts

PA Studio's assistant can do real things in your workspace (add tasks, fill rows, set up automations). It runs with your own API key or a local model through Ollama.

Design rule: every change is shown first and waits for a yes, and the program enforces it, not the prompt. Local models struggled with tool-calling at first; the smaller model handles simple steps and escalates.

Which local models are you finding reliable for structured tool calls right now?

### 24. r/degoogle (no link)
**Title:** Replacing Google Sheets for small business records with local-first tools

Sheets is convenient, but your business records live on someone else's servers. For people moving away: what has worked for structured data (stock, clients, jobs)? LibreOffice, a local database, an offline app builder? I'm building one of the latter, but curious what actually stuck for people.

### 25. r/privacy
**Title:** I wrote a plain-language privacy notice for my app. Roast it

I'm the maker of PA Studio. Our privacy notice says, in short: your workspace never reaches us, we keep your e-mail for the licence, licence checks for 12 months, server logs for 30 days, and we use no cookies.

I'd value critique from people who read these for fun: https://pastudio.pothipath.com/privacy/

### 26. r/opensource (no link)
**Title:** How do you credit open-source components in a commercial desktop app?

My app bundles PostgreSQL, Electron, rough.js, two OFL fonts and more. I ship a licence list with the program. Beyond the legal minimum, what do you think is good practice: an About page, a website page, contributing back? Looking for real examples.

### 27. r/sysadmin (no link)
**Title:** Shadow IT is mostly spreadsheets. Is a local app builder better or worse?

Small teams build "systems" in Excel because they can't get IT time. A local app builder (data on one PC, backups checked, phone over LAN) gives them structure but also another thing to support.

For those supporting small offices: would you rather they used a local tool like that, or a cloud platform you can manage centrally?

### 28. r/cybersecurity (no link)
**Title:** Pairing a phone with a PC on a home network without a CA: pinning the certificate

Problem: a phone app needs to talk HTTPS to a PC on the LAN. No domain, no CA. My approach: the PC makes a self-signed certificate; the pairing QR code carries its SHA-256 fingerprint; the phone accepts only that certificate, for its own calls and in the WebView.

Typed pairing falls back to comparing the first 16 characters of the fingerprint by eye. Where would you poke holes?

### 29. r/homelab (no link)
**Title:** A desktop app that bundles its own PostgreSQL: good idea or footgun?

I ship PostgreSQL inside a Windows app, started and supervised by the app, listening on localhost only, with checked backups. Upgrades between major versions are the scary part. Anyone done this at scale? What bit you?

### 30. r/ollama
**Title:** Using Ollama as the default brain for a business app assistant

In PA Studio, people can point the assistant at Ollama and keep everything on their PC. Lessons so far: start with a smaller model for routing, keep tools few and well described, and never let the model change data without the user confirming. What's your go-to model for tool use on a mid-range laptop?

---

## Comparisons and honest positioning

### 31. r/PowerApps (no link)
**Title:** What do you use when Power Apps is overkill: one person, one PC, no Microsoft 365 tenant?

Power Apps is great inside an organisation. But I keep meeting solo owners who want a Power Apps-style tool without the licensing or the tenant. What do you recommend to them? Access? A spreadsheet? Something else? (I build one such tool, so I'm biased, but I want the honest list.)

### 32. r/MSAccess
**Title:** Is there a modern "Access for one person" in 2026?

Access users: what keeps you on it? I hear "it's local, it's mine, it works". I've been building something in that spirit (local database, forms, apps, plus a phone app), and I'd love to know which Access features you'd refuse to live without.

### 33. r/Airtable (no link)
**Title:** For those who left Airtable: what did you move to and why?

Pricing, record limits, data location? I'm interested in the reasons more than the tools. I make a local-first app builder and I want to understand where cloud tools stop working for small teams.

### 34. r/Notion (no link)
**Title:** Notion is great for notes; what do you use when you need real forms and apps?

When databases become operations (stock, orders, jobs), people hit limits. What's your next step after Notion for structured work?

### 35. r/nocode
**Title:** Honest comparison: when a cloud no-code tool beats my local one (and when it doesn't)

I make PA Studio (local-first). Cloud tools win when you have a team editing at once from many places, need public web forms, or want zero install. Local wins when one person or a small office owns the data, the internet is unreliable, or monthly per-user pricing doesn't fit.

Did I miss a case on either side?

### 36. r/Entrepreneur (no link)
**Title:** "Lifetime deal" vs "founding member": does the wording matter?

Lifetime deals have a bad reputation (products that die in a year). I'm calling mine "founding places": pay once, keep what you bought, updates for 2 years or for life depending on edition. Does that wording earn more trust, or less?

### 37. r/SaaS
**Title:** Moving from one-time founding prices to subscriptions later: how to do it without angering early users

My plan: founding members keep one-time licences forever; from March 2027 new users pay monthly. The promise is written in the terms. Has anyone done this transition? What did you wish you'd said up front?

### 38. r/productivity (no link)
**Title:** A whiteboard, a task list and a clipboard history in the same app as your data. Too much?

I've put whiteboards, tasks, notes and a clipboard history inside my app builder, next to the tables and apps. Users like having one place; I worry it's bloat. Would you rather have one app that does your work, or five small ones?

### 39. r/windows
**Title:** Unsigned installers and SmartScreen for small developers: what are you doing in 2026?

My Windows app isn't code-signed yet, so SmartScreen warns on first run. OV certificates no longer skip the warning immediately. For small developers: did signing actually improve installs for you, or did reputation take months anyway?

### 40. r/androiddev
**Title:** Pinning a self-signed certificate in a WebView for a LAN app: what I learned

My Android app shows pages served by a PC on the home network. The WebView accepts only the pinned certificate in onReceivedSslError, and the app's own calls use a pinned client. Gotchas: cookies across the pinned origin, and offline starts. Happy to share details; what would you have done differently?

---

## Use cases and how-tos (no link unless asked)

### 41. r/smallbusiness
**Title:** A 15-minute way to turn your stock spreadsheet into an app (any tool)

1. Clean the sheet: one header row, one item per row.
2. Add columns: on hand, reorder at, supplier.
3. Import into a tool that makes a list and a form from a table (most no-code tools do).
4. Add a filter: on hand below reorder at.
5. Put it on your phone.

That filter alone has saved shop owners I know hours a week. I make one such tool but the steps work anywhere.

### 42. r/HVAC (no link)
**Title:** Owners: what fields do you track for every service visit?

Customer, address, job, technician, status, charge, date. What else? Photos? Parts used? Signature? I'm building a simple log for small service businesses and want it to match how you actually work.

### 43. r/Accounting (no link)
**Title:** Small clients keep sending me "systems" built in Excel. What do you recommend they move to?

Not for the books (that's what accounting software is for) but for orders, stock and jobs. A local app? A cloud tool? I'd like to point them to something that exports cleanly at year end.

### 44. r/Bakery or r/foodtrucks (no link)
**Title:** How do you track custom orders: notebook, WhatsApp or app?

Custom cake and catering orders have dates, deposits, flavours and pickup times. What do you use? I've seen a simple order app with a "due this week" list change a bakery's Friday nights.

### 45. r/teachers (no link)
**Title:** Tracking student records without putting them in a cloud tool?

Some schools don't allow student data in third-party clouds. What do you use for structured records (attendance notes, assignments, contacts) that stays on your computer?

### 46. r/realestateinvesting (no link)
**Title:** Simple property and tenant tracker: spreadsheet or app?

Properties, tenants, rent due, repairs. Most small landlords I meet use a sheet. If you moved to an app, what made it worth it?

### 47. r/clinics or r/medicine (no link, careful with rules)
**Title:** Small clinics: appointment and follow-up tracking that stays on your own computer?

Patient data rules make cloud tools tricky for small practices. Has anyone found a local tool that handles simple follow-up lists well? I'm interested in what features mattered.

### 48. r/IndianStartups
**Title:** UPI, one-time pricing and local data: building software for Indian small businesses

What I've learned building PA Studio: Indian owners prefer paying once, want UPI, and trust software that keeps data on their own computer. Per-user dollar subscriptions are the biggest barrier. What else should Indian SaaS and software makers get right?

### 49. r/SideProject
**Title:** What I learned shipping a desktop app, an Android app and a licence server alone

1. Updates are a product, not a feature: sign them, check them, keep the old version.
2. Phone pairing on a LAN is a security problem first, a UX problem second.
3. Backups must be verified, or they're hopes.
4. Write the privacy notice early; it shapes the design.
5. A real counter beats a fake countdown.

Product: PA Studio. AMA about any of it.

### 50. r/Entrepreneur
**Title:** Help me test this: is "The app builder you own" clear?

I'm the maker of PA Studio. One line I'm testing: "PA Studio is the app builder you own: make the apps and automations your work needs, on your own computer, with your phone along, for one payment."

If you read that cold, what do you think it does? What's confusing? Brutal answers welcome.
