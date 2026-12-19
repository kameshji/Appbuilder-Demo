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
- The PC applies a phone copy within about 2 seconds. The phone applies the newest PC copy when it comes to the
  front and every 2 seconds while it stays there.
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

## What the OS does not allow

- **Android 10 and later:** only the app in front (or the keyboard) may read the clipboard. A background service
  cannot. So a phone copy reaches the PC when the person next opens PA Studio, or at once through the share sheet or
  the text-selection menu. Android 12 and later show "PA Studio pasted from your clipboard" when the app reads it. The
  app reads only when the clip is newer than the last one it saw: it checks the time from the clip's description
  first, which shows no notice.
- Writing the phone's clipboard while PA Studio is in the background is not done. The PC's copy is put there when the
  app is in front.

## Play Store rules

- Play policy treats clipboard reading as sensitive data. It must be user-facing, disclosed, and in the foreground.
  PA Studio reads it only in the foreground, says so on the Clipboard page and with the switch, and must list it in
  the Data safety form ("App activity / other user-generated content", collected and processed on the device and the
  person's own PC, not shared with third parties).
- No accessibility service, no overlay, and no keyboard tricks to read the clipboard in the background. Play removes
  apps for those.
- The share target and the text-selection entry need no permission.
- Saving a received file uses MediaStore Downloads (Android 10+). No storage permission is needed.
