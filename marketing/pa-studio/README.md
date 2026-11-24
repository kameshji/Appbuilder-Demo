# PA Studio marketing kit

| What | Where |
|---|---|
| 30 posts for Instagram and Facebook (1080x1350) | `images/post-01.jpg` to `post-30.jpg` |
| 13 Pinterest pins (1000x1500) | `images/pin-NN.jpg` |
| Captions, hashtags, alt text, Pinterest titles and links, in posting order | [posts.md](posts.md) |
| 50 Reddit posts, by community, with posting rules | [reddit-posts.md](reddit-posts.md) |
| Profile picture (all platforms) | `images/profile-1080.png` |
| Facebook cover | `images/facebook-cover-1640x624.jpg` |
| X (Twitter) header | `images/x-header-1500x500.jpg` |
| LinkedIn banner | `images/linkedin-banner-1584x396.jpg` |
| YouTube banner (text inside the safe area) | `images/youtube-banner-2560x1440.jpg` |
| Link preview card (also the website's share image) | `images/link-card-1200x630.jpg` |
| Instagram and Facebook stories (1080x1920) | `images/story-1-launch.jpg`, `story-2-founding.jpg`, `story-3-local.jpg` |
| Six articles | on the website at `/articles/`, source in `pastudio-site/articles/*.md` |
| The logo in every form | `brand/` at the top of the repository |
| Positioning and the founding-places plan | `docs/launch/marketing/pastudio-founding-push.md` |

To change a post: edit [posts.mjs](posts.mjs), then run

```
node marketing/pa-studio/build-creatives.mjs
```

It renders every picture again with the local Chrome and rewrites `posts.md`. The screens in the pictures are real screens of the program (`assets/shots/`).
