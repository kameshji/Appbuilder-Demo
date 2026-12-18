# PA Studio: the assistant's tools, ready-made agents and notices

Status: built on branch `claude/personal-edition-1f0fd5` (4 Dec 2026). Code: `server/core/assistant/` (`tools.ts`, `skills.ts`, `notices.ts`, `run.ts`, `index.ts`). Tests: `run.test.ts`, `assistant.integration.test.ts`, `assistant-tools.integration.test.ts`. The assistant itself is described in `personal-spec.md` section 7; this page is about what it can do across the apps.

The promise holds for everything here: before it changes anything it shows what it will do, and what it did is written down (the assistant's audit, `GET /assistant/audit`).

## 1. Tools

Each tool is one entry of `TOOL_LIST` in `tools.ts`: name, title, read or write, description, argument schema, an optional `preview` (what the person reads before Approve), optional `alwaysAsk` and `confirmWord`, and `run`. The chat (`run.ts`), the skills (by name) and a later automation step use the same entry. Every tool works as the signed-in person through the server's own services, so the person's rights and the pages' checks apply.

Classes (personal-spec.md 7.4): **read** runs at once and is written down. **Write** shows what will change and waits for Approve or Reject; "always allow" can be set per tool (it never applies once untrusted data is in the conversation). **Destructive or outward** (delete, send) waits every time, cannot be "always allowed", and is approved only with a typed word, checked by the server.

A write tool's `preview` may read but never change. When it finds the call cannot be done (a note title that fits two notes, a task that is already done, somebody who is not a connection), the call is refused **before** the person is asked, nothing changes, and the model is told why. The refusal is written down (`outcome: refused`).

| Tool | Read / write | Asks first? | Where it is checked |
|---|---|---|---|
| use_skill | read | no | `skills.ts` (only skills that are switched on) |
| search_knowledge | read | no | `rag.ts` (private clips never) |
| list_tables | read | no | meta store; system tables left out |
| read_rows (new: `column` + `value` to find rows) | read | no | data service `query` as the person (rights, row and column security) |
| list_tasks | read | no | data service, Activities of Type Task |
| **list_notes** (new) | read | no | data service, Activities of Type Note |
| **read_note** (new; by id or title) | read | no | data service; note body as plain text (`noteToPlain`) |
| list_clips | read | no | clipboard table; private clips never |
| **find_saved_link** (new) | read | no | `links.ts`: the links saved with /save-link or save_link, by their words; open one with open_web_page |
| **list_connections** (new) | read | no | the community's gateway call as this computer; refused when not joined or suspended |
| create_task | write | yes (preview names it) | data service `insert` (validation, recurrence rules) |
| **update_task** (new) | write | yes (names the task and each change) | data service `update`; only Type Task |
| **complete_task** (new) | write | yes (names the task) | data service `update` Status Done; the Tasks page's own hook fills CompletedOn and makes the next one of a repeating task |
| write_note | write | yes (shows title and text) | data service `insert`; the note sanitiser; text is never markup |
| **append_to_note** (new; by id or title) | write | yes (names the note, shows the text) | data service `update` with `ifModifiedOn` (a note changed in between is refused, never overwritten); several matches are said with their ids |
| add_clip | write | yes | clipboard's own `addTextClip` |
| **save_link** (new) | write | yes (names the address and its words) | `links.ts`: only addresses open_web_page may open; the same address keeps one link; Undo gives the earlier words back or removes it. The chat command `/save-link <address> <what it is>` saves without the model (index.ts) |
| **remove_saved_link** (new) | write | yes (names the link) | `links.ts`; also Settings, Assistant, Knowledge, Saved links |
| create_row | write | yes (table and values) | data service `insert` |
| update_row | write | yes (names the row by its primary column) | data service `update` |
| **delete_row** (new) | destructive | every time, an ordinary Approve (no typed word since 15 Dec 2026) | data service `deleteRows`: the row goes to the Trash (the table's recycle bin, 30 days for a new table; the hourly purge deletes it for good after that), a notification of kind `trash` shows its main fields with Restore, the receipt's Undo restores it, Settings > Trash lists everything; a table that keeps no deleted rows says "cannot be undone" in the preview; one row per call |
| **send_message** (new) | outward | every time, typed word "send"; shows the recipient and the whole text | only to a connection (checked at the preview and again when sent); the community's own sealed send (`sendSealed`); refused in plain words when not joined or suspended; written down whole in the audit (not cut at 2000 characters) |

Edition limits: no tool creates tables, automations or whiteboards, so the edition's creation limits are not touched by the assistant; rows, tasks and notes have no edition limit.

The page (`AssistantPage.tsx`) shows the preview, says "This is asked every time" for destructive and outward tools, and asks for the typed word next to Approve. In the settings, those tools show "Always asks first" instead of the "Without asking" switch.

### How to add a tool

1. Add one entry to `TOOL_LIST` in `tools.ts`. Do the work through the server's own service for that thing (data service, clipboard, community), as the person (`c.user`); never raw SQL on a person's table.
2. A write tool gets a `preview` that names what it changes in one plain sentence and throws when the call cannot be done.
3. Destructive or outward: set `alwaysAsk: true` and a `confirmWord`.
4. Tests in `assistant-tools.integration.test.ts`: it works; it asks first; it is written down; it refuses what it must.
5. The settings pick it up by name (on by default); nothing else to change.

## 2. Ready-made agents

The product already had a mechanism for a named job with its own instructions and tools: **skills** (`skills.ts`). The agents are built on it, not beside it. A built-in skill can be switched off; the person can add their own.

| Agent (skill) | When | Tools |
|---|---|---|
| Plan my day | what to do today, priorities | list_tasks, list_notes, read_note, create_task (offers tasks; creates one only after the person says yes, and then Approve) |
| Find in my workspace | what did I write or save | search_knowledge |
| Note taker (was "Capture as a note"; same id) | write something down, add to a note | list_notes, read_note, write_note, append_to_note |
| Task keeper (new) | a task is done, moved, renamed | list_tasks, update_task, complete_task |
| Follow up (new) | write to, remind or thank a connection | list_connections, search_knowledge, list_tasks, send_message |
| Log to a table | data that belongs in a table | list_tables, read_rows, create_row |

New with this change: when the person **picks** a skill for a request, the model is offered only that skill's tools (an agent with its own tools; a skill without tools keeps all). When the model loads a skill itself with use_skill, the tools it names are advice only; every tool still asks as above.

## 3. Proactive notices

`notices.ts`: a timed job `personal.notices`, every 5 minutes (built-in schedule `sched_personal_notices`, PA Studio only). It uses **no model**, so it costs no tokens and works with the internet off. It writes through the ordinary notification service, so the notice lands in the bell with a link to the page.

| Kind (switch in Settings > Notifications) | When | Says | Link |
|---|---|---|---|
| notice-backup "Backups" | no good backup for 7 days (or none since PA Studio first looked, 7 days ago) | "Your last backup is 9 days old" / "You have no backup yet" | Backups |
| notice-limit "Edition limits" | tables, automations or whiteboards in the last fifth of the edition's limit (at least the last place) | "You have 2 of 3 whiteboards" / "You have reached the limit of 3 whiteboards" | Tables, Automations, Whiteboards |
| notice-community "Community" | new messages, connection requests and acceptances, Circle invitations, shared templates and tasks, mentions, already brought to this computer by the community's own timer | "You have 2 new messages and 1 connection request." | Community |

Already in the product and not repeated: task reminders and the daily "overdue and due today" notice (`tasks/service.ts`, switch "Tasks"), and the notice of a failed automation (`flows/engine.ts`, switch "From automations").

Rules, each tested: a kind that is switched off is not even looked at; the same thing never gives a second notice (a marker per thing in `ab_counters` plus the notification's idempotency key): a backup situation at most once a week, a limit once per count, each community event once and at most one community notice an hour (what comes in between is told together); nothing to say, nothing written; community events older than 2 days when first seen are passed over.

The three switches are new entries of `NOTIFICATION_KINDS` (`src/platform/live-protocol.ts`) marked `onePerson`; they show only in PA Studio.

## Shortcuts in the message box ("/" and "@")

The list is `src/platform/assistant-commands.ts` (shared by the page and the server).

- **"/" commands** are done at once, without the model. In the chat each one shows a chip, and an Undo where there is one. The exchange is kept for the model.
  - Done by the server (`index.ts` chatCommand, using the same tools as a run):
    - `/note <text>` (a first line of its own is the title);
    - `/task <what> <when>` (`src/platform/when.ts` reads "kal 5 baje", "tomorrow 5pm", "friday", "25 dec"; a time gives a reminder);
    - `/clip <text>`;
    - `/save-link <address> <what it is>`;
    - `/find <words>` (the knowledge index);
    - `/help`.
  - Done by the page (`AssistantPage.tsx`):
    - `/new` starts a new chat;
    - `/bill` opens a new sale;
    - `/web <question>` asks with a web search;
    - `/skill <name> <question>` runs a skill.
  - Typing "/" offers the commands. Arrows move through them, Tab or Enter picks one, Escape closes the list.
- **"@"** offers apps, lists, dashboards, automations, whiteboards, notes, saved links (`GET /assistant/mentions`, `mentions.ts`) and the pages of the menu.
  - A name sent alone opens it.
  - A name sent with a question is passed as `mentions`. Each mention adds one line of context, so the question is answered about that thing.

## 4. Not built, not verified

- **Not built:** a model-written daily digest ("your day in three lines" from tasks, notes and messages). It would be a natural next step on top of the notices, using the person's own model and budget, and opt-in. Also not built: tools for whiteboards and automations (create a draft automation, start one: personal-spec 7.3), deleting tasks or notes, reading or answering messages, posting to the feed, a "suspended" check before the gateway answers (the kept account status is used; the gateway refuses too).
- **Not verified:** the pages in a browser (the preview card with the typed word, the new switches in Settings > Notifications); the notices job run by the real worker on its schedule (tests call the job's function; the test harness does not run the scheduler); a suspended community account (the refusal text is in place, not exercised); complete_task on a repeating task (it goes through the same write hook as the Tasks page, but no test covers it); muted conversations still produce a community notice if the gateway records an event for them.
- Automations calling these tools: the shared definition allows it, but an automation step has no person to ask; it needs its own consent rule before any write tool may run there.
