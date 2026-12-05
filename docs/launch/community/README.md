# Community and newsletter: how it runs

Three channels, each with one job:

| Channel | Who | How often | Job |
|---|---|---|---|
| WhatsApp community "Pothipath: PA Studio" | everyone (free and paid, webinar guests) | daily, one post | reminders, one tip a day, announcements |
| Discord server "Pothipath Studio" | paid users of PA Studio, AI Library, LifeOS | daily, one post plus answers | help, show-and-tell, early news |
| Newsletter (hello@pothipath.com list) | subscribers who confirmed | every two weeks, Sunday 10:00 IST | one idea, one thing to try, what is new |

The webinar booking page (https://cloud.pothipath.com/webinar) and its confirmation e-mail already carry the WhatsApp
link once it is set (see below), and offer the newsletter.

## WhatsApp community (you, on your phone)

1. WhatsApp → Communities → New community.
   - Name: `Pothipath: PA Studio`
   - Description: `Build your own business apps with PA Studio. One useful tip a day, live sessions, and help from Pothipath. Be kind, stay on topic, no selling.`
2. Settings: only admins can send in **Announcements**. Add one group, `Ask and share`, where members can post.
3. Done 5 Dec 2026: https://chat.whatsapp.com/Hiz9ORa0RkFHurHuV6jX5M is set as
   `GWB_WHATSAPP` in `gateway/site/app/webinar.php` (or `whatsapp_community_url` in config.php), then a gateway deploy.
   From then on every booking page and confirmation e-mail shows "Join our WhatsApp community".

Automatic WhatsApp messages need the WhatsApp Business API (Meta approval, paid per message). Until then the daily post
is by hand: copy it from the plan below, about a minute a day.

## Discord server for paid users (set up in your Chrome)

Done on 5 Dec 2026, reshaped the same day: the server is "Pothipath Studio" (the company; PA Studio is one of its
offerings), with the Pothipath logo as its icon. Roles: Super Hero and Hero (PA Studio), AI Library, LifeOS.
- Start here (welcome, rules, announcements): read-only for everyone. Welcome and rules are posted.
- PA Studio (daily-tip, help, show-your-app, ideas-and-requests, live-sessions, voice Office hours): Super Hero and Hero.
- AI Library (ai-news, ai-prompts-and-tips, ai-help): AI Library role.
- LifeOS (lifeos-news, lifeos-help, lifeos-ideas): LifeOS role.

Permanent invite (no role attached; give the role by hand after a purchase): https://discord.gg/DuUWGS9TRm

Plan it follows:


- Categories and channels:
  - START HERE: `#welcome` (read-only), `#rules` (read-only), `#announcements` (read-only)
  - MAKERS: `#daily-tip`, `#help`, `#show-your-app`, `#ideas-and-requests`
  - LIVE: `#live-sessions`, voice `Office hours`
- Roles: `Pothipath` (admin), `Super Hero`, `Hero`. Paid roles see MAKERS and LIVE; everyone else sees START HERE only.
- Paid access: when someone buys, send them the server invite in the licence e-mail; give the role by hand
  (Server settings → Members). A bot that does it from the licence is a later step.
- Daily posts: Server settings → Integrations → Webhooks → New webhook on `#daily-tip`. You keep the webhook URL; do
  not paste it into chat or a commit.

Welcome text (`#welcome`):

> Welcome to PA Studio Makers, the space for Hero and Super Hero members. Ask in #help (show a screenshot and what
> you expected), share what you built in #show-your-app, and tell us what to build next in #ideas-and-requests.
> Live office hours are announced in #live-sessions.

Rules (`#rules`): be kind; stay on PA Studio and small-business apps; no selling or spam; never post passwords,
keys or customers' personal data; Pothipath staff have the final word.

## Daily posting plan (same idea for WhatsApp and Discord)

| Day | Theme | Example |
|---|---|---|
| Mon | Tip of the week | "Add a picture column to your table so staff can snap a photo of the item." |
| Tue | 60-second video | one of the 14 sample-app clips from the PA Studio library playlist |
| Wed | Question of the week | "Which sheet in your business would you turn into an app first?" |
| Thu | How-to | a short step list from the docs, with a link |
| Fri | Show and tell | a member's app (with permission) or a sample app screenshot |
| Sat | AI idea | one practical way AI helps a small shop, office or clinic |
| Sun | Week ahead | live session dates, newsletter reminder on newsletter Sundays |

Rules for every post: one idea, under 80 words, one link at most, nothing made up (no invented users, numbers or
quotes; see `docs/launch/BRIEF.md`).

## Newsletter

- Sign-up: https://cloud.pothipath.com/newsletter (confirmation link first) or the box on the webinar page.
- Every issue has the reader's own unsubscribe link at the end, added by the sender.
- Writing an issue: a text file in `gateway/site/issues/`, named `YYYY-MM-DD-issue-NN.txt`:

  ```
  Subject: ...
  Send-after: 2027-01-03T10:00:00+05:30

  Hello {name}, ...
  ```

  A file whose name starts with `_` is a draft and is never sent. To approve, drop the `_` and deploy the gateway
  (`node scripts/gateway/deploy.mjs`). The host's cron (`php cron.php`, once a minute) sends it from the Send-after
  time, 20 mails a minute (`newsletter_per_run`), each address once. People who subscribe more than a day after an
  issue's date do not get that old issue.
- Shape of an issue: (1) one idea about AI for a small business, (2) one thing to try in PA Studio, (3) what is new,
  then a line inviting a reply to hello@pothipath.com.
- Schedule: Sunday 20 Dec 2026, then every second Sunday (3 Jan, 17 Jan, 31 Jan 2027, ...).
- Issue #1 is drafted: `gateway/site/issues/_2026-12-20-issue-01.txt`.
- Later, past a few hundred subscribers, move to a mail service (better delivery and reports); the list is the
  `news_subscribers` table.
