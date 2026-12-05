# PA Studio: the phone as camera, microphone, speaker and location (4 Dec 2026)

The owner's words: "ask for camera, microphone, and location permission and cascade it to controls when needed so
apps built can use them as well. and even before that, create wifi connectivity channel to use camera, speaker, and
microphone, and location of phone device when connected through same network for better usability."

## Part 1: the link to a phone on the same network

Built on the pairing and the phone door that already exist (`server/core/devices/index.ts`, `listener.ts`): only a
phone that is paired can be linked, and it reaches the computer only through the phone door (HTTPS with the
certificate it pinned at pairing) with its own device session.

1. On the computer, Phone page, "Use a phone's camera, microphone and location": pick the phone and what it shares
   (camera, microphone, speaker, location), then Link. The computer shows a 6-digit code and a QR code
   (`POST /devices/links`). Valid 2 minutes; 5 wrong codes end it; a new link replaces the phone's earlier one.
2. On the phone, "Link to computer" (the Phone entry of a paired phone's menu): the phone sees who asks and for
   what, never the code. The person types the code, or scans the QR code with the phone's camera (it opens the same
   page with the code filled in), and taps Allow (`POST /devices/link/accept`). Only then does the phone ask its own
   permissions for the camera and microphone.
3. The two sides exchange WebRTC offer, answer and network candidates through a mailbox on the computer's server
   (`POST|GET /devices/links/:id/signal`, a long poll of up to 20 s). The computer always offers; the phone says
   `hello` when it is ready (also after a reload), and the computer answers each `hello` with a fresh offer.
4. Media goes straight between the phone and the computer over WebRTC (DTLS-SRTP, encrypted). No STUN or TURN
   server is configured, and the server drops every candidate that is not a host candidate on a private,
   link-local, loopback, mDNS (`.local`) or Tailscale (100.64.0.0/10, fd7a::/16) address (`lanCandidate`), so
   nothing goes through the internet. Location and the phone's state go as messages on a data channel.
5. Either side ends the link at any time (`DELETE /devices/links/:id`): the phone's "Stop sharing" or the bar's
   Stop, the computer's End link or the bar's End. It also ends when the phone is removed, when neither side has
   asked for messages for 90 s (a page was closed), or after 8 hours. Nothing is kept on disk; the audit log has
   asked / allowed / ended.

While a link runs, the phone shows a red bar above every page ("Camera and 3 more shared with your computer") with
Stop, and the computer shows a quiet bar naming the linked phone with End.

Files: `server/core/devices/link.ts` (rules, in memory), routes at the end of `server/core/devices/index.ts`,
`src/devices/link-protocol.ts` (media lines, messages, the signalling pump), `src/devices/phone-link.ts` (computer),
`src/devices/phone-share.ts` (phone), `src/portal/personal/PhoneLink.tsx` (pages and bars).

## Part 2: permissions, passed down to the UI components

- Nothing is asked on start. A UI component asks the first time the person uses a feature that needs a device
  (`src/devices/permissions.ts`, `sources.ts`). Refused, missing, busy and "needs HTTPS" are said in words with
  "Try again" (`DeviceNotice`); a refusal also says to allow it in the browser or system settings.
- Every UI component that needs a device goes through `sources.ts`: `openCamera`, `openMicrophone`,
  `currentPosition`. On the computer, a linked phone appears next to the device's own camera and microphone
  (`SourcePicker`: "This device" / the phone's name); the choice is kept in this browser. A chosen phone that is not
  linked is said ("The phone is not linked now..."), never silently replaced.
- UI components: BarcodeScanner and ScanInput (scanner sheet), FileUpload (new `ShowCamera`), Form and image
  columns (camera sheet), Audio (new `PlayOnPhone`: the sound plays on the linked phone's speaker), and two new
  ones: **LocationPicker** (Latitude, Longitude, Accuracy, Status, Message; OnLocate / OnError; `AutoLocate`) and
  **Recorder** (audio or video with sound; Recording, File, FileToken, Duration). `Location()` in formulas follows
  the same source choice and has the new status "PhoneNotLinked".
- Desktop app (`desktop/lib.mjs`): only the app's own pages get permissions; the list is notifications, clipboard,
  full screen, `media` (camera and microphone only: a request for the screen is refused) and `geolocation`. Every
  other origin is refused without a prompt. The in-app browser keeps its own rule (it asks the person per site).
- Android app (`MainActivity.java`): the computer's own pages may get the camera, microphone and location, after
  Android's own question; anything else, and any other origin, is refused.

## Checked

- `server/core/devices/link.test.ts` (rules), `link.integration.test.ts` (routes through the phone door, test DB),
  `src/devices/devices.test.ts` (permissions, sources, protocol, the new UI components' logic), `desktop/lib.test.ts`.
- `scripts/exit-check/personal-phone-link.mjs`: a real Electron as the computer and a headless Chrome as the phone
  (Chrome's fake camera and microphone, a set position), WebRTC between them on this computer.
- The Android app compiles (`gradlew compileDebugJavaWithJavac`).
- On a real phone (Samsung SM-G781B, Android 13) over the home network, with the owner's word
  (`scripts/exit-check/personal-phone-link-real.mjs`, 11/11): pairing over Wi-Fi, the code typed and allowed,
  Android's own questions, the camera picture, microphone and position on the computer, the computer's sound on the
  phone's speaker, the phone's in-use bar and Stop, End from the computer, and the Clipboard page's copy and paste
  both ways (each system clipboard was overwritten with a made-up test text).
- Found there: the WebView's "back camera" on that phone was a second back camera that never starts, after which
  Android drops every camera for seconds. Cameras are now opened by the phone's own order, main camera of the side
  first, once they have names (`src/devices/camera.ts`), for the link and for the app's own camera and scanner.

## Not checked

- The QR code scanned by a real phone's camera (the code was typed).
- Location in the desktop app on Windows: Chromium may answer "unavailable" without a location provider; the
  message says so and the linked phone is the way around it.
- iPhone Safari as the phone.
