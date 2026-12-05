# Webinar cartoons: two problems, one answer

Three short silent cartoons for the PA Studio live webinar (Sun 6 Dec 2026). 1920x1080, 30 fps, H.264 MP4, no sound: Kamesh speaks over them.
Same family as the opener and outro in `..`: paper and parchment ground, ink line, saffron and ochre, Fraunces for the lines, Inter for screens.

The cast (original characters, flat SVG): the shop owner (glasses, moustache, saffron kurta, ochre vest; called Ravi on screen in the app), the helper (braid, bindi, slate kurta, soft dupatta; Meena), and a customer (grey bun, ochre sari, cloth bag).

| File | Length | What it shows | When to play it |
| --- | --- | --- | --- |
| `problem-1-lost-change.mp4` | 0:26 | "Two people, one sheet." Both open a copy of `Stock FINAL v3` (Rice 40). A delivery lands by the helper: she makes it 65 (+25). The owner sells ten: he makes it 30 (-10). She saves first, then he saves: his 30 lands on the file and knocks her 65 out, which puffs away. Her screen now says 30; two question marks, two shrugs, and the owner scratches his head. Ends on "One change is lost. Nobody knows which." | Slide 2, "The sheet that became a system": when you talk about two edits on the same day. |
| `problem-2-far-from-the-sheet.mp4` | 0:28 | "The sheet is in the office." The laptop sleeps on the office desk (z z z), the sheet open: Rice 2. A long walk down the corridor: "You are in the storeroom." A customer asks "Rice, 5 kg please." The rice place on the shelf is empty; a moth flies out. The owner phones the office: "What does the sheet say?" The helper wakes the laptop: "It says 2." The customer shakes her head and leaves. Ends on "Stock ran out. Nothing told you." | Slide 2, right after problem 1: the laptop in the office, you in the storeroom, nothing warning you. |
| `solution-pa-studio.mp4` | 0:30 | "The sheet becomes an app." The sheet lifts off the owner's laptop and the real PA Studio screen takes its place (push-in on the Tables screen), then it hops onto the helper's phone (the real phone home screen). One record, Rice: she taps +25 on her phone, he takes 10 off on the laptop; both changes show, each with who and when (Meena +25 10:42, Ravi -10 10:44), and both screens agree on 55: "One record. Both changes kept." Then the storeroom, phone in hand: he hands over a sack, the phone counts Rice down to 8 and buzzes, "Rice: 8 left, reorder", while rice is still on the shelf: "Told before the shelf is empty." End card: the Pothipath logo and "PA Studio · the app builder you own". | Right before slide 3, "The app builder you own". |

In Meet, play the file in a Chrome tab and share that tab, as with the other motion videos.

## Sources

- `problem-1-lost-change.html`, `problem-2-far-from-the-sheet.html`, `solution-pa-studio.html`: one HyperFrames composition each (HTML + GSAP, rendered frame by frame).
- `cast.js`: the three characters and the sacks as SVG, and the rig the films use to move them (faces, blinks, takes, arms, walking, shrugs).
- `cartoon.css`: the props (laptop, sheet, phone, desk, speech bubble, file, notification) on top of `shared.css` (a copy of `../shared.css`).
- `assets/`: copies of the fonts and the logo from `../assets`, and two real PA Studio screens (`look-tables.jpg`, `look-home-phone.png`). Fraunces is a Latin subset: keep serif lines to ASCII, the middle dot and dashes.
- Every word on screen is 40 px or more (the real screens are pictures of the product, shown small on purpose).

## Re-render

From this folder (needs Node with npx and ffmpeg on the PATH; HyperFrames is fetched by npx):

```
npx hyperframes render . -c problem-1-lost-change.html        -o problem-1-lost-change.mp4        --fps 30
npx hyperframes render . -c problem-2-far-from-the-sheet.html -o problem-2-far-from-the-sheet.mp4 --fps 30
npx hyperframes render . -c solution-pa-studio.html           -o solution-pa-studio.mp4           --fps 30
```

Each takes a minute or two. If a file comes out over about 10 MB, re-encode it: `ffmpeg -i in.mp4 -c:v libx264 -crf 24 -preset slow -pix_fmt yuv420p -an -movflags +faststart out.mp4`.
To check a frame: `ffmpeg -ss 22 -i solution-pa-studio.mp4 -frames:v 1 check.png` (the "Rice: 8 left, reorder" alert).
`npx hyperframes check` and `snapshot` read `index.html`: to use them, copy one film to `index.html` for the run and delete it afterwards.
