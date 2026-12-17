# PA Studio: connecting the person's own accounts (research, 17 Dec 2026)

Owner, 17 Dec 2026: "check if we can connect user's accounts here for more cohesive experience, like gmail, calendar,
excel, Google sheets, etc something like composio". This note says what exists, the two ways to do it, and a
recommendation. Nothing here is built yet. Prices are from third-party pages and forums; check them before relying on them.

## What PA Studio has today

| Service | How | Notes |
|---|---|---|
| Mail (Gmail, Zoho, StackCP, Yahoo, iCloud) | IMAP/SMTP with a password or app password (`server/core/mail`) | Outlook.com and Microsoft 365 need OAuth: no password sign-in since 2024. The IMAP client already speaks XOAUTH2 (personal-mail-spec.md, "The hook"). |
| Google Sheets as a table | Service account and JWT (`server/connectors/gsheets`) | Needs a Google Cloud service account and sharing the sheet with it. A person's own sign-in is not supported. |
| Excel | `excel` is named as a connector kind in `src/platform/contracts.ts` | No server code exists for it. |
| REST APIs | API key, basic, bearer, or OAuth client credentials (`server/core/actions/http.ts`) | The person's own sign-in (authorization code) is not supported. |
| Calendar | Our own, kept on this computer (`server/core/calendar`) | No Google or Outlook sync. |

**Missing:** a place where a person signs in to their Google or Microsoft account once, and every page then uses it.

## Option A: Composio (or a similar hosted service)

Composio is a hosted layer with ready sign-ins and actions for hundreds of apps.

**For:**
- It is quick to wire to the assistant.
- Many apps work at once.

**Against, for PA Studio:**
- The person's tokens are kept in Composio's cloud. Every call goes through Composio, except on the Enterprise self-hosted plan. That breaks the product's promise that "your data stays on your computer".
- It is metered per tool call and is cloud-only. Third-party pages report Free, Pro at $29 a month, and Business at $599 a month from 15 Aug 2026, plus a charge for calls over the plan. The figures differ between sources.
- Composio's own sign-in apps are "not built for production scale". To sell this, we would still need our own Google and Microsoft apps, and so the same verification as Option B.
- Gmail data passing through a third-party server needs Google's yearly CASA security assessment anyway.

The self-hostable alternative is Nango, under the Elastic licence. Its free self-hosted edition covers sign-in and a proxy. It would still be a server we run.

## Option B (recommended): our own small "Accounts" layer, kept on the computer

**How it works:**
- Each person signs in from PA Studio. We use the standard flow for desktop apps: a browser opens, the answer comes back to `127.0.0.1`, protected with PKCE.
- The tokens are kept encrypted in the local secret store (`server/core/secrets.ts`).
- Calls go straight from the person's computer to Google or Microsoft. No server of ours sits in between, and there is no fee per call.

**One Accounts page:**
- It shows each connected account and what it is used for (Mail, Calendar, Sheets).
- Each account has Disconnect.
- The assistant gets tools for each connected service, asked first as today.

**Order:**

1. **Google Calendar, both ways.** Its events show in our calendar, and events made here go to Google.
   - The Calendar scope is "sensitive": verification is free and takes up to about 10 days.
   - It needs a home page, a privacy policy on the same domain, and a demo video.
2. **Microsoft account (Outlook.com and Microsoft 365) through Microsoft Graph.** It covers mail (this also fixes Outlook mail, which has no password sign-in), the calendar, and Excel files in OneDrive.
   - It needs one app registration in Microsoft Entra, which is free.
3. **Google Sheets and Drive with `drive.file` and the Google file picker.** The person picks a sheet, and PA Studio sees only that file.
   - This lets the existing Sheets connector work with the person's own sign-in instead of a service account.
4. **Gmail through the Gmail API: only if IMAP with an app password is not enough.** Gmail scopes are "restricted".
   - Restricted-scope verification is needed in any case.
   - Once mail content goes to a cloud AI (MiniMax today), the app also needs a yearly CASA security assessment by an approved lab. Forum figures put it at about $540 to $675 or more a year.
   - With a local model (Ollama, already detected on the device), mail does not leave the computer.
   - Until then, keep Gmail on IMAP with an app password, which works today.

**Excel files on the computer** need no account. Reading an `.xlsx` that the person picks can be a separate small job.

## What only the owner can do

- **Google:**
  - Make a Google Cloud project with an OAuth consent screen.
  - Make a "Desktop app" OAuth client.
  - Verify pothipath.com in Search Console.
  - Put up a home page and a privacy policy.
  - Record a demo video and submit for verification.
  - While the app is in "Testing", sign-ins expire after 7 days, so it must be verified before selling.
- **Microsoft:**
  - Make an app registration in the Entra admin center for "personal and work accounts".
  - Publisher verification is optional and free.
- **Privacy policy text:** this goes to a lawyer. Nothing here is legal advice.

## Sources

- [Composio pricing](https://composio.dev/pricing)
- [Third-party summary of Composio's 2026 plans](https://www.activepieces.com/blog/composio-pricing-explained-for-small-agent-teams)
- [Nango self-hosting comparison](https://nango.dev/blog/best-self-hosted-api-integration-platforms-for-ai-agents)
- [Google restricted-scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification)
- [Google sensitive-scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)
- [Google OAuth: refresh token expiry in Testing](https://developers.google.com/identity/protocols/oauth2#expiration)
- [Forum: personal Gmail app with a third-party AI, and CASA](https://discuss.google.dev/t/does-a-personal-use-gmail-api-application-require-casa-when-using-a-third-party-ai-service/416817)
- [CASA security assessment](https://support.google.com/cloud/answer/13465431)
