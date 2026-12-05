# Webinar day: links, chat lines, checklist, follow-ups

Sunday 6 Dec 2026. English 2:00–3:00 pm IST, Hinglish 4:00–5:00 pm IST. All links below were checked on 5 Dec.

## Links

| What | Link |
|---|---|
| Booking page | https://cloud.pothipath.com/webinar (`?slot=en` / `?slot=hi`) |
| Meet, English 2 pm | https://meet.google.com/yew-ukzm-pzb |
| Meet, Hinglish 4 pm | https://meet.google.com/shj-kuxu-hgt |
| Free signup | https://cloud.pothipath.com/signup |
| Editions (Hero $29.99, Super Hero $69.99, paid once) | https://pastudio.pothipath.com/#editions |
| Hero checkout (Kelviq) | in `pastudio-site/site.config.json` → `checkout.hero` |
| Super Hero checkout (Kelviq) | in `pastudio-site/site.config.json` → `checkout.superhero` |
| Gift (only at the end) | https://pastudio.pothipath.com/gift/ |
| Docs | https://pastudio.pothipath.com/docs/ |
| Sample-app videos | https://pastudio.pothipath.com/docs/#sample-apps |
| YouTube playlist | https://www.youtube.com/playlist?list=PLfCum1BsILuc |
| WhatsApp community | https://chat.whatsapp.com/Hiz9ORa0RkFHurHuV6jX5M |
| Discord (paid users) | https://discord.gg/DuUWGS9TRm |
| Newsletter | https://cloud.pothipath.com/newsletter |
| Questions by mail | hello@pothipath.com |

Send people to the editions page rather than the raw checkout links: it shows what each edition holds.

## Automatic, no action needed

- Every booker gets an e-mail with the Meet link, about an hour before their session (from the gateway's cron). If the host's cron is not running, nothing goes: check at 1:05 pm that one arrived in your own test booking.
- You get an e-mail for every new booking with the count so far.

## Day-of checklist

**Morning**
- [ ] Make one test booking for the English session with your own second address. Check both e-mails arrive.
- [ ] Charge laptop and phone. Wired internet or sit close to the router. Phone hotspot as backup.
- [ ] Close Slack, WhatsApp Desktop, mail; turn on Do Not Disturb (Windows Focus).
- [ ] Open PA Studio with a fresh workspace for the live build; import nothing yet. Keep Rentals imported in a second workspace as a fallback.
- [ ] Open the slides, `run-of-show.md`, and this file side by side.
- [ ] Recording: OBS, or Win+Alt+R (Xbox Game Bar). Free Gmail Meet does not record.

**At 1:30 pm (and 3:30 pm)**
- [ ] Open the Meet link yourself. Settings → Host controls: turn on "Host management" if shown; set access to **Open** so guests are not stuck waiting, or watch for "Admit" pop-ups.
- [ ] Test mic and camera; share screen once (whole screen, not a tab, so PA Studio shows).
- [ ] Play the countdown video (`motion/countdown.mp4`) shared on screen from 1:55.
- [ ] Start recording at 2:00.

**Limits on free Gmail Meet:** up to 100 people; a call with 3+ people stops at 60 minutes. Keep the session to 55 minutes and give the gift link by minute 50.

## Chat lines to paste

### English session

**At the start (2:00)**
> Welcome! 🙏 Say hi in the chat and tell us your city and what you do. Questions any time: type them here, I answer them at the end.

**After the first demo (~2:20)**
> Everything I'm using is free to start: https://cloud.pothipath.com/signup

**At the offer (~2:40)**
> The editions, paid once, no subscription: https://pastudio.pothipath.com/#editions

**At the community slide (~2:45)**
> WhatsApp community, a tip a day and the next live sessions: https://chat.whatsapp.com/Hiz9ORa0RkFHurHuV6jX5M
> Newsletter, every two weeks: https://cloud.pothipath.com/newsletter

**The gift (~2:50)**
> 🎁 Thank you for staying! Your gift, two ready-made apps with full videos: https://pastudio.pothipath.com/gift/

**Closing**
> Thank you all! Questions later: hello@pothipath.com. The recording and the next session will be in the WhatsApp community.

### Hinglish session

**Shuru mein (4:00)**
> Welcome sabko! 🙏 Chat mein hi bolo, aur batao aap kis city se ho aur kya kaam karte ho. Questions kabhi bhi yahan type karo, end mein sabka jawab dunga.

**Pehle demo ke baad (~4:20)**
> Jo main use kar raha hoon, woh free mein shuru hota hai: https://cloud.pothipath.com/signup

**Offer par (~4:40)**
> Editions, ek baar ka payment, koi subscription nahi: https://pastudio.pothipath.com/#editions

**Community slide par (~4:45)**
> WhatsApp community, roz ek tip aur agle live sessions: https://chat.whatsapp.com/Hiz9ORa0RkFHurHuV6jX5M
> Newsletter, har do hafte: https://cloud.pothipath.com/newsletter

**Gift (~4:50)**
> 🎁 Ant tak rukne ke liye thank you! Aapka gift, do ready-made apps aur unke poore videos: https://pastudio.pothipath.com/gift/

**Closing**
> Sabka bahut shukriya! Baad mein koi sawaal ho to: hello@pothipath.com. Recording aur agla session WhatsApp community mein milega.

## Hinglish crib (for the 4 pm session)

Same slides, same demo. Speak simply; English words for things on screen (table, form, button, preview), Hindi for the why.

- **Open:** "Namaste sabko. Main Kamesh, Pothipath se. Agle ek ghante mein hum ek asli app banayenge, bina code ke, aur end mein ek gift bhi hai."
- **Problem:** "Hum sab ka kaam Excel aur WhatsApp mein phansa hai. Data bikhra hai, galti hoti hai, aur report banana ek alag kaam ban jata hai."
- **Promise:** "PA Studio mein aap apni sheet ko ek app bana sakte ho: form, list, dashboard, aur automation. Aapke apne computer par, aapka data aapke paas."
- **Demo cue:** "Ab dekhte hain. Main ek khaali workspace se shuru kar raha hoon." Narrate each click in one short line: "Yeh table hai… yeh form… ab Preview."
- **Turn to them:** "Socho aapke kaam mein kaunsi sheet hai jo app ban sakti hai? Chat mein likho."
- **Offer:** "Free edition se shuru karo. Zyada chahiye to Hero ya Super Hero, ek baar ka payment."
- **Gift:** "Ant tak rukne ke liye thank you. Yeh rahe do ready-made apps, Rentals aur Daily Rounds, unke poore videos ke saath."
- **Close:** "WhatsApp community join karo, wahan roz ek tip aur agle session ki khabar milegi. Milte hain!"

If a demo step fails: "Live demo hai, kabhi kabhi aisa hota hai", switch to the imported Rentals workspace, and carry on.

## After the webinar

### WhatsApp community post (same evening)

**English**
> Thank you to everyone who came to today's PA Studio live sessions! 🙏
> 🎁 The gift, two ready-made apps with full videos: https://pastudio.pothipath.com/gift/
> ▶️ All tutorials: https://www.youtube.com/playlist?list=PLfCum1BsILuc
> Start free: https://cloud.pothipath.com/signup
> Tell us here: which app will you build first?

**Hinglish**
> Aaj ke PA Studio live sessions mein aane ke liye sabka shukriya! 🙏
> 🎁 Gift, do ready-made apps aur poore videos: https://pastudio.pothipath.com/gift/
> ▶️ Saare tutorials: https://www.youtube.com/playlist?list=PLfCum1BsILuc
> Free mein shuru karo: https://cloud.pothipath.com/signup
> Yahan batao: aap sabse pehle kaunsa app banaoge?

### Thank-you message (to those who came, by WhatsApp or mail)

> Hi {name}, thank you for joining the PA Studio live session today! Here is your gift, two ready-made apps with the videos of how they were built: https://pastudio.pothipath.com/gift/
> If you get stuck, reply here or write to hello@pothipath.com. — Kamesh, Pothipath

### "You missed it" message (booked but did not come)

> Hi {name}, we missed you at today's PA Studio live session. No problem: the tutorials are here, https://www.youtube.com/playlist?list=PLfCum1BsILuc, and the next live session will be announced in our WhatsApp community: https://chat.whatsapp.com/Hiz9ORa0RkFHurHuV6jX5M

To see who booked: every booking reached your inbox as "Webinar booking (…)". Mark who attended from the Meet participant list (take a screenshot of it before you end the call: free Meet keeps no attendance report).
