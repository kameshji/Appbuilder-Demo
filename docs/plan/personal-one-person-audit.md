# PA Studio: multi-person options still shown (audit, 2026-12-01)

PA Studio is for one person (plus their own phone). The menu is already one-person, but the pages, dialogs and
editors inside it check the edition in only 5 places, so most of the suite's multi-person UI is still visible.

Verdicts: **Remove** = meaningless for one person; **Reword** = keep the function, drop multi-person wording; **Keep**.

## 1. Header, avatar menu, sign-in
- Remove: role names under your name; "Switch user (demo)" / "Manage users"; invitation-link screen; chat dock (still opens from "Share to chat").
- Reword: search placeholder "...roles"; "changes other people make"; "account an administrator created for you"; forgot password "ask an administrator" (needs a real one-person recovery path).
- Keep: Change password, Sign out.

## 2. Settings
- Remove: "Mode at start" (Dev/User); notification kinds Approvals, Mentions, Chat, "assigned to you"; Presence; Administration links (Environments, Users, Sign-in and security, Service accounts, Audit "who did what", Security roles).
- Reword: display name "shown to other people"; e-mail "an administrator changes it"; drop company single sign-on (keep passkeys); About text.

## 3. Backups (opens the whole Admin console)
- Remove from the console: Environments, Users, Sign-in and security, WhatsApp, Chat, Service accounts, Departments, Teams, Org chart, Licences (seats).
- Keep: Backups, Jobs, Flows, Events, Logs, Usage (Updates: also in Settings).
- Reword: "Install administrators only", backup row "by <name>", "N environments", "every environment's data".

## 4. Tasks
- Remove: "Assign to" pickers, Share block, scope filter (Mine and my teams / Assigned by me / Shared with me), Mentions page.
- Comments on a task: remove, or keep as plain notes.
- Reword: "assigned to you or your teams", "belong to this environment".

## 5. Notes
- Remove: "Shared with me" tab, Share button and dialog, "by <owner>", "X's note", @mention people, "Share and mention" offer.
- Reword: "private or shared", delete "for everyone who can open it".

## 6. Apps and app designer
- Remove: "Modified by" column, "Add to solution", "Share to chat", running-app presence, "Person picker" control.
- Reword: "Another maker is editing" -> "open in another window" (keep the lock); Record timeline control without assign/mention/share.

## 7. Tables, table designer, data model
- Remove: Security tab (roles, column/row security); "Ownership and sharing"; "Assign owner"; row "Share..."; event "Runs as system/caller"; people/organisation/chat/approval/sharing system tables and lookups to them.
- Reword: hide "Created by" / "Owner" columns (keep Created on / Modified on); rollup "everyone who can see".

## 8. Automations
- Remove: "Owner" column; "Who may run it" tab and section; "Run as"; Approvals steps and template badge.
- Reword: Notify step = notify me (bell, e-mail, phone), e-mail step takes addresses not people; "shown to the owner and administrators".

## 9. Connections
- Remove: Access tab (roles/people).
- Reword: Activity "Who" column; "who may use the connection"; "unless packaged in a solution".

## 10. Dashboards
- Remove: "Who can see this" (viewer roles), "Share to chat", "rows their own access allows".
- Reword: e-mail snapshots to me only.
- Keep: TV / kiosk view links (a personal wall screen).

## 11. Templates
- Reword: "run as the administrator who installed", "recorded in the audit log", uninstall listing roles/approval policies.

## Server (hiding in the UI is not enough)
Nothing on the server stops a second person: POST /users, roles, teams, departments, shares, invitations, service
accounts, connection access, flow permissions, dashboard roles, chat, follows, note readers all work by address.
Needed: a one-person gate in the edition (refuse a second active user and the share / team / role / invite / chat writes).

Whiteboards, Clipboard, Browser, Assistant, Phone, Help, Print templates, Marketplace: nothing found.
