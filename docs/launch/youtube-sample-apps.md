# YouTube upload list: sample apps

The two PA Studio sample-app tutorials and their short clips, ready to upload to the pothipath channel. **All 16 are uploaded and public** (5 Dec 2026), in the playlist [PA Studio library](https://www.youtube.com/playlist?list=PLfCum1BsILuc) on the pothipath channel. Each description links to the docs at https://pastudio.pothipath.com/docs/#sample-apps, where the two tutorials are embedded.

- The files are in the worktree's `.sandbox/tutorials/` folder. This folder is git-ignored, so the files live on this machine only. The 720p copies of the clips are in the repo under `docs/videos/sample-apps/`, but upload the full-quality files listed below.
- Every video is 1920×1080 at 30 fps, with H.264 video and AAC audio. Each one has a voice-over (the male voice from the AB400 Power Platform videos), captions burned into the picture and quiet music. The music is a free catalog track, looped.
- All names, numbers and data in the videos are made up. The descriptions say so. Do not add testimonials, user counts or awards (see [BRIEF.md](BRIEF.md)).
- Add a download or website link to the descriptions where it says `[PA Studio link]`. There is no approved link yet.
- Thumbnails: use a frame from the intro card at 0:02. It shows the title and a real screenshot.
- The apps themselves are a separate gift: the importable packages in `docs/samples/` (see its README). Do not link them publicly until the owner decides.
- Suggested playlist: **PA Studio sample apps**. Order: the two tutorials, then the clips in the order listed below.
- Category: Science & Technology. Language: English. Captions are burned in, so no caption file needs uploading.

## Tutorials

### 1. Rentals

- **File:** `.sandbox/tutorials/rentals/out/rentals-tutorial.mp4` (3:42, about 40 MB)
- **Title:** Build a rental properties manager in PA Studio | sample app tutorial
- **Tags:** PA Studio, low-code, no-code, app builder, canvas app, rental management, property management, landlord app, tutorial, small business
- **Description:**

  ```
  Build Rentals, a rental properties manager, in PA Studio, starting from an empty workspace.

  You will see how to:
  - plan the tables: properties, units, tenants, leases, monthly rent and repairs
  - make a table with a lookup and a choice column
  - look at sample data and the data model
  - design a canvas app from UI components: a side rail, stat cards, a chart and galleries
  - record rent, move repairs on a kanban board, and log a new repair
  - run a monthly automation and look at a dashboard

  All names and data in this video are made up.

  [PA Studio link]

  Chapters
  0:00 Intro
  0:09 The plan
  0:22 Make a table
  1:07 Sample data
  1:25 The data model
  1:36 Design the app
  2:13 Run the app
  3:05 Automations
  3:26 Dashboard
  ```

### 2. Daily Rounds

- **File:** `.sandbox/tutorials/rounds/out/rounds-tutorial.mp4` (3:32, about 40 MB)
- **Title:** Build a milk and newspaper delivery app in PA Studio | sample app tutorial
- **Tags:** PA Studio, low-code, no-code, app builder, canvas app, subscription business, milk delivery, newspaper delivery, delivery routes, tutorial, small business
- **Description:**

  ```
  Build Daily Rounds, an app for a subscription delivery business such as milk or newspapers, in PA Studio.

  You will see how to:
  - plan the tables: customers, routes, products, subscriptions, pauses, deliveries, bills and payments
  - make a table with a lookup and a date column
  - look at the sample data and the data model
  - design a canvas app with a route sheet, and change its formula in the Studio
  - tick off deliveries, pause a subscription, and record a payment
  - run the morning automation that makes each day's deliveries, and look at a dashboard

  All names and data in this video are made up.

  [PA Studio link]

  Chapters
  0:00 Intro
  0:09 The plan
  0:23 Make a table
  1:01 Sample data
  1:18 The data model
  1:30 Design the app
  2:00 Run the app
  2:57 Automations
  3:16 Dashboard
  ```

## Short clips

Each clip is cut from its tutorial and explains one part. The clips are 16:9, so YouTube treats them as ordinary videos, not Shorts. Every clip description ends with:

```
All names and data in this video are made up.
Full tutorial: [link to the tutorial once it is up]
[PA Studio link]
```

Tags: use the tutorial's tags, plus the tags in the table below.

| File (in `.sandbox/tutorials/`) | Length | Title | Description (first line) | Extra tags |
|---|---|---|---|---|
| `rentals/clips/rentals-plan.mp4` | 0:13 | Rentals: plan the tables \| PA Studio | Six tables, and how they link: properties, units, tenants, leases, rent and repairs. | data model, planning |
| `rentals/clips/rentals-make-table.mp4` | 0:38 | Rentals: make a table with a lookup and a choice column \| PA Studio | Make the Repairs table by hand: an issue column, a lookup to Units, and a priority choice. | tables, lookup column |
| `rentals/clips/rentals-data-model.mp4` | 0:29 | Rentals: sample data and the data model \| PA Studio | Twenty-three units across five buildings, six months of rent, and the data model diagram. | data model, sample data |
| `rentals/clips/rentals-studio.mp4` | 0:37 | Rentals: design the canvas app in the Studio \| PA Studio | A canvas app drawn from UI components, a formula changed in the formula bar, the insert menu and Preview. | app designer, formulas |
| `rentals/clips/rentals-run-overview.mp4` | 0:22 | Rentals: overview, properties and tenants \| PA Studio | The running app: this month's numbers, each building's occupancy, and leases that end soon. | dashboard app |
| `rentals/clips/rentals-run-rent-repairs.mp4` | 0:30 | Rentals: record rent and track repairs \| PA Studio | Record a late rent payment, drag a repair across a kanban board, and log a new repair. | kanban, payments |
| `rentals/clips/rentals-automations.mp4` | 0:28 | Rentals: automations and the dashboard \| PA Studio | An automation that adds each month's rent rows, a test run, and a dashboard. | automation, workflow, dashboard |
| `rounds/clips/rounds-plan.mp4` | 0:14 | Daily Rounds: plan the tables \| PA Studio | Customers on routes, subscriptions, pauses, daily deliveries and monthly bills. | data model, planning |
| `rounds/clips/rounds-make-table.mp4` | 0:38 | Daily Rounds: make a table with a lookup and a date column \| PA Studio | Make the Pauses table by hand: a reason, a lookup to Subscriptions, and a start date. | tables, lookup column |
| `rounds/clips/rounds-data-model.mp4` | 0:29 | Daily Rounds: sample data and the data model \| PA Studio | Thirty households on three routes, about two thousand deliveries, and the data model diagram. | data model, sample data |
| `rounds/clips/rounds-studio.mp4` | 0:31 | Daily Rounds: design the canvas app in the Studio \| PA Studio | A route sheet in the Studio. One more condition in its formula shows only the drops still to go. | app designer, formulas |
| `rounds/clips/rounds-run-today.mp4` | 0:30 | Daily Rounds: the route sheet and customers \| PA Studio | Tick off deliveries on a route, search customers, and pause a subscription. | delivery app |
| `rounds/clips/rounds-run-billing.mp4` | 0:26 | Daily Rounds: products, billing and routes \| PA Studio | Product prices, last month's bills, recording a payment, and each rider's round. | billing, payments |
| `rounds/clips/rounds-automations.mp4` | 0:27 | Daily Rounds: automations and the dashboard \| PA Studio | The morning automation that makes the day's deliveries and skips pauses, a test run, and a dashboard. | automation, workflow, dashboard |

Each clip's start time in its tutorial is in `<app>/clips/clips.json`.

## Uploaded

| Video | YouTube |
|---|---|
| rentals-tutorial | https://youtu.be/WUk4Ko2rwxw |
| rounds-tutorial | https://youtu.be/Q3k_Tbikgv8 |
| rentals-plan | https://youtu.be/5k15S5CMBR4 |
| rentals-make-table | https://youtu.be/4To-Pc9xw6M |
| rentals-data-model | https://youtu.be/Huf_mwckG-E |
| rentals-studio | https://youtu.be/P_YpW4z6-Tk |
| rentals-run-overview | https://youtu.be/0LoB55UifG0 |
| rentals-run-rent-repairs | https://youtu.be/kilhi89WeTM |
| rentals-automations | https://youtu.be/XrHj7n8S6TI |
| rounds-plan | https://youtu.be/KFk9EaPX_8U |
| rounds-make-table | https://youtu.be/pDRJwSBycrY |
| rounds-data-model | https://youtu.be/bPEt6w8pYDE |
| rounds-studio | https://youtu.be/6_Brq_Mmc4s |
| rounds-run-today | https://youtu.be/hWUAeaxmrd0 |
| rounds-run-billing | https://youtu.be/w0i74TraGU8 |
| rounds-automations | https://youtu.be/uxJMHgbKzrc |
