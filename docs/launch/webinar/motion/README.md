# Webinar motion: opener, countdown, outro

Three silent videos for the PA Studio live webinar (Sun 6 Dec 2026, Google Meet; English 2 pm, Hinglish 4 pm IST).
1920x1080, 30 fps, H.264 MP4. No sound: the presenter speaks live.

| File | Length | When to play it |
| --- | --- | --- |
| `countdown.mp4` | 5:00 | In the waiting room, ending at the start time: start it 5 minutes before 2 pm (and 4 pm). It counts 5:00 down to 0:00 and holds 0:00 for the last second. |
| `opener.mp4` | 0:47 | Right after the welcome. Tell the story over it: the sheet that became a system, where it breaks (two edits on the same day, a change lost; the laptop in the office while you are in the storeroom; stock runs low and nothing tells you), then PA Studio. Ends on "From a stock sheet to an app on your phone, in one sitting." |
| `outro.mp4` | 0:21 | At the close, after the Q&A and the gift. Thank you, then the three links (pastudio.pothipath.com, cloud.pothipath.com/signup, the WhatsApp community), then the Pothipath Studio end card. Pause on the links card if people are still writing them down. |

In Meet, play the file in a Chrome tab and share that tab (not the whole screen) so the picture stays sharp.

## Sources

- `opener.html`, `countdown.html`, `outro.html`: one HyperFrames composition each (HTML + GSAP, rendered frame by frame).
- `shared.css`: palette and fonts. `assets/fonts`: Fraunces (Latin subset, ASCII plus the middle dot and dashes, so keep serif copy to those) and Inter.
- `assets/logo-512.png`: the Pothipath icon. `assets/screens`: real PA Studio screens taken from `../screens` (look-tables cropped, look-home-phone).

## Re-render

From this folder (needs Node with npx and ffmpeg on the PATH; HyperFrames is fetched by npx):

```
npx hyperframes render . -c opener.html    -o opener.mp4    --fps 30
npx hyperframes render . -c countdown.html -o countdown.mp4 --fps 30
npx hyperframes render . -c outro.html     -o outro.mp4     --fps 30
```

The countdown takes several minutes (9000 frames). Check a frame with `ffmpeg -ss 150 -i countdown.mp4 -frames:v 1 check.png` (it should read 2:30).
