# PA Studio Clipboard v2 (19 Dec 2026)

Boss asked for a clipboard that keeps what the person copies, offers to file it, and links the PC and the phone.
This replaces decision D82 ("the shell reads the clipboard only on Capture"): copying is now watched, with a switch on
each device to stop it. Code: `server/core/clipboard`, `src/portal/personal/ClipboardPage.tsx` and `clipboardSync.ts`,
`desktop/clipboard.mjs`, `desktop/main.mjs`, `phone/android` (`MainActivity`, `ShareActivity`, `PhoneClip`).

## History

- The PC shell checks the system clipboard once a second while PA Studio runs. The phone app checks when it comes
  to the front (Android allows nothing else, see below). Each new copy becomes a clip.
- The history keeps the **last 50** clips that are neither pinned nor favourite. When a 51st arrives, the oldest
  one of those goes. Pinned and favourite clips are outside the 50 (at most 500 of them). The old 30-day rule is gone.
- The same content copied again is the same clip. It moves to the top.
- Pinned clips stay at the top of the list. Favourites keep their place and have their own filter.

## Decide what to keep

- A copied, shared or "Send to" clip arrives **unsorted**. Text typed or dropped on the page is sorted already.
- When the person comes back to PA Studio (the window or the app comes to the front after 2 minutes away) and
  unsorted clips are waiting, a small card offers "Sort them". The Clipboard page shows them at the top, each with
  the choices that fit its kind:
  - text: **Save as note**, **Add as task**, **Keep for the assistant** (the assistant's knowledge reads it);
  - a web address: **Save link** (the assistant's saved links), as well as the above;
  - image or file: **Favourite**, **Pin**;
  - every kind: **Keep as it is**, **Remove**.
- Nothing is filed on its own. "Keep all as they are" clears the list in one go.
- The assistant's knowledge reads only clips kept for it (and pinned or favourite ones when "Use my clipboard" is
  on). Copied text no longer flows into its answers on its own.

## PC and phone

Both devices show the same clipboard: the phone's pages come from the PC, so they read the same history.
"Sync" is about the two **system clipboards**:

| | Text | Images | Files |
|---|---|---|---|
| Copied on the PC | lands on the phone's clipboard | lands on the phone's clipboard | kept on the PC only |
| Copied on the phone | lands on the PC's clipboard | lands on the PC's clipboard | (Android has no copied files) |
| "Send to phone" / "Send to computer" | yes | yes | yes, as a download on the other side |

- A clip syncs when it is the newest copy, it came from the other device, and it is not private.
- The PC applies a phone copy within about 2 seconds while PA Studio runs there (also minimised; closing the window
  quits it). The phone applies the newest PC copy when it comes to the front and every 2 seconds while it stays
  there, and, with the background link on, at once even when PA Studio is closed (below).
- Files (zips, videos, PDFs) never sync on their own. "Send to phone" on a file clip, the Windows "Send to" menu, or
  the phone's share sheet sends one; the other side shows "From your PC/phone" with **Save**.

## Size limits

| What | Limit |
|---|---|
| One text | 1 MB |
| An image or file kept on the clipboard | 25 MB |
| An image that syncs to the other clipboard | 10 MB |
| A file sent to the other device | 100 MB |
| Everything together | 1 GB |
| History (not pinned, not favourite) | 50 clips |
| Pinned and favourite | 500 clips |

## Privacy

- Everything stays in the database of the PC. The phone talks only to the PC, over the pinned home connection.
  Nothing goes to the cloud or the relay.
- Each device has a switch, **Keep what I copy on this computer / phone**. It is on by default and is shown at the top
  of the Clipboard page.
- Never kept: a copy marked as secret by the app that made it. On Windows that means the clipboard formats
  `ExcludeClipboardContentFromMonitorProcessing`, `Clipboard Viewer Ignore`, or `CanIncludeInClipboardHistory = 0`
  (password managers set these). On Android it means `ClipDescription.EXTRA_IS_SENSITIVE` (Android 13+).
- Text that looks like a password or key (one word of 12 to 128 characters that mixes letters, digits and signs)
  is kept as **private**. It is hidden in the list and never synced.
- Private clips never sync and the assistant never reads them.

## System menus

- **Windows:** at install (and at each start of the installed program, as with the Start menu shortcut) PA Studio
  puts two entries in the Explorer **Send to** menu (Windows 11: right-click, then "Show more options", then
  "Send to"): **PA Studio (keep)** and **PA Studio (send to phone)**. They are shortcuts in the user's `SendTo`
  folder, so no administrator rights and no registry. Up to 10 files at a time. A file goes in at up to 25 MB for
  keep, or 100 MB for send. Folders are refused. Uninstall removes them.
- **Android:** PA Studio is a share target for text, links, images and files (`ACTION_SEND`, `ACTION_SEND_MULTIPLE`)
  and appears in the text-selection menu (`ACTION_PROCESS_TEXT`, "PA Studio"). A small sheet asks **Keep in PA
  Studio** or **Send to computer**. It needs the phone to be paired and the PC to be reachable.
- The Windows 11 top-level context menu (`IExplorerCommand`) needs a signed sparse package. It is left for later.

## In the background (the phone's clipboard link, 19 Dec 2026)

Boss's reference is Windows' Phone Link: a copy on one device is on the other at once. This is as close as Android
allows without a keyboard, an accessibility service or a phone maker's built-in support.

- **PC to phone, at once, PA Studio closed.** The switch "Keep in step when PA Studio is closed" on the phone's
  Clipboard page starts `ClipLinkService`, a foreground service of the type *connected device* with a quiet lasting
  notification ("Clipboard linked with your computer"). It keeps one request open at the paired PC
  (`GET /clipboard/latest?wait=90`, over the pinned connection, with the phone's own session). The PC answers the
  moment something is copied there, and the service puts the text or image on the phone's clipboard. Android lets an
  app *write* the clipboard from the background. While nothing is copied the traffic is one waiting request every
  90 seconds. After a failure it waits 5 s, doubling up to 5 minutes, and tries at once when a network comes back.
  It starts with the switch, when the app opens and after a restart or an update. The first answer only marks where
  the PC is: older copies are not pushed.
- **Phone to PC, one tap.** Android 10+ lets only the app in front (or the keyboard) *read* the clipboard, so a
  background service never can. The allowed quick ways, all of which bring a see-through screen to the front for a
  moment (`ClipSendActivity`: it reads, sends as a copy of the phone, shows a short note and goes):
  - the **Quick Settings tile** "Send clipboard to PC";
  - **Send clipboard** on the link's notification;
  - **Share, then PA Studio** (and on Android 13+ the preview that pops up after copying has Share), and the
    text-selection menu, as before.
  A clip the app itself put there (it came from the PC) is not sent back. A clip marked sensitive is not sent.
- **Why Phone Link can do more:** on Samsung (and a few other makers) the clipboard sync is built into the phone's
  own software, and elsewhere it works through the SwiftKey keyboard, which as the keyboard may read what is typed and
  copied. PA Studio is neither a system app nor a keyboard, and does not use an accessibility service or an overlay
  to get around that (Play removes apps that do).
- **Battery:** some makers pause background services anyway. The page offers Android's own list ("Let PA Studio run
  in the background", `ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS`); PA Studio does not ask with the restricted
  `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` permission.
- **What the person sees:** Android 13+ shows its own short "copied" preview whenever an app writes the clipboard,
  so a PC copy arriving shows that preview on the phone.

## Formats kept (19 Dec 2026)

- **Rich text** keeps its HTML next to the plain text: `html` on `ab_clips` (text clips only, up to the text size
  limit; left out of the list when private or over 50,000 characters, `rich: true` says it has some). The PC watcher
  reads it with `readHTML` and writes HTML and text together; the phone reads `getHtmlText` and writes
  `ClipData.newHtmlText`. A clip sent again with formatting keeps the formatting it has.
- **Showing it:** the page shows rich text only through a strict allow-list (`src/portal/personal/richText.ts`; the
  repo had no sanitizer): formatting, lists, headings, quotes, code, tables and links. Scripts, styles sheets, frames,
  forms, `on...` events, classes and other attributes are dropped. Pictures from elsewhere are dropped too, so nothing
  is fetched; pictures carried inside the copy (`data:` PNG, JPEG, GIF, WebP) stay. What is written back to a clipboard
  goes through the same allow-list. The phone shows it with `Html.fromHtml` (no scripts, no pictures fetched) and
  opens only http, https and mailto links.
- **Links:** web addresses in plain text are links (opened in a new tab or the browser).
- **Pictures and screenshots** show a preview; a tap opens them large.
- **Phone Link mode** is unchanged: with `sync:false`, nothing is written a second time.

## The Striker knob (phone, 19 Dec 2026)

- A small round knob in PA Studio's look, drawn over other apps (`KnobService`, "Display over other apps"). The person
  turns it on with the switch on the Clipboard page, which opens Android's permission screen when needed. It can be
  dragged anywhere and settles on the nearer side. It hides while PA Studio is in front (the app has its own Striker).
  A quiet notification shows while it is on and has "Turn off".
- A tap opens a panel: "Open" (PA Studio itself, as it was left), then the quick actions of the app's Striker on a
  phone (New task, New note, Ask, Clipboard, Message), each a round icon in its own colour with a short title (task
  green, note amber, ask violet, clipboard blue, message rose; the same on the arc), the copy just read, and the
  phone's own history. The gear in its head opens the knob's settings.
- **Holding the knob** acts as holding the app's Striker: after 380 ms an arc of the same actions fans out towards the
  middle of the screen over a quiet scrim; sliding lights the nearest (a tick), letting go runs it. Let go near the
  knob and the arc stays open for a tap; a tap elsewhere closes it. A drag before the hold still moves the knob.
- **Settings and look** (`KnobSettingsActivity`; from the gear, the notification, or the long press on the app's icon):
  on or off with the permission help, and Appearance with a preview: size (small, medium, large), colour (PA Studio's
  own icon, or indigo, teal, rose, amber, slate, black with the white mark) and border (none, thin, thick; white, dark
  or accent). Kept in the knob's preferences; the knob takes a change at once.
- **Reading the copy:** Android cannot tell an app about a copy in the background, so the knob never pops up on its own.
  The panel takes the focus when it opens and reads then; if Android still says no, a see-through screen reads it and
  hands it back. A copy newer than the last one seen is kept in the phone's history; if a computer is paired and
  answers, the panel asks "Send to PC?". With no computer it asks nothing. The panel closes on a tap outside, on Back
  or after an action, and never keeps the focus.

## The phone's own history (19 Dec 2026)

- The newest 50 copies this app read on the phone (app opening, a tap on the knob, the tile, the share sheet), in the
  app's private storage (`PhoneHistory`, `files/clip-history`), with no computer needed. The same copy again moves to
  the top. Text keeps its formatting; pictures keep their bytes. Copies marked sensitive are not kept.
- A tap on one copies it again. Copies sent to the PC are marked "on PC"; the PC still keeps each copy once (the server
  joins the same content).

## What the OS does not allow

- **Android 10 and later:** only the app in front (or the keyboard) may read the clipboard. A background service
  cannot. So a phone copy reaches the PC when the person next opens PA Studio, or with one tap: the Quick Settings
  tile, the link's notification, the share sheet or the text-selection menu. Android 12 and later show "PA Studio pasted from your clipboard" when the app reads it. The
  app reads only when the clip is newer than the last one it saw: it checks the time from the clip's description
  first, which shows no notice.
- Writing the phone's clipboard from the background is allowed and is done by the link (above).

## Play Store rules

- Play policy treats clipboard reading as sensitive data. It must be user-facing, disclosed, and in the foreground.
  PA Studio reads it only in the foreground, says so on the Clipboard page and with the switch, and must list it in
  the Data safety form ("App activity / other user-generated content", collected and processed on the device and the
  person's own PC, not shared with third parties).
- No accessibility service, no keyboard, and no always-focused overlay to read the clipboard in the background. Play
  removes apps for those. The Striker knob reads only when the person taps it (its panel takes the focus for that
  moment), and never on its own.
- **The knob's permissions:** `SYSTEM_ALERT_WINDOW` ("Display over other apps") is asked for only when the person turns
  the knob on, through Android's own screen; the Play listing and the in-app text say what it is for. Its notification
  is a `specialUse` foreground service (`FOREGROUND_SERVICE_SPECIAL_USE`, subtype "a floating quick-action knob the
  person turns on"); Play's foreground-service declaration must describe it, with a short video of turning it on and
  using it.
- **Restricted settings (Android 13+, seen on the Nord 4 with Android 16):** for an app installed outside a store (our
  website's APK and the in-app updater), Android answers the overlay switch with "App was denied access" until the person
  opens App info, taps the menu and "Allow restricted settings". The Clipboard page and the knob's note say so and open
  App info. Installed from Play, this block does not apply.
- The share target, the text-selection entry and the Quick Settings tile need no permission.
- The link adds `FOREGROUND_SERVICE_CONNECTED_DEVICE` (and `CHANGE_NETWORK_STATE`, which Android 14 asks a service of
  that type to hold). Play's foreground-service declaration must describe it: "keeps the phone's clipboard in step
  with the person's paired computer over the home network; started by the person; a lasting notification shows it".
  A short video of the switch and the notification goes with the declaration.
- Saving a received file uses MediaStore Downloads (Android 10+). No storage permission is needed.
