# Sample apps

Two sample apps, each built in PA Studio from an empty workspace, with short clips of every part. All the data in them is made up.

- **Rentals**: a rental properties manager. Properties, units, tenants, leases, monthly rent and repairs. Plan: [sample-rentals.md](../../plan/sample-rentals.md).
- **Daily Rounds**: a subscription delivery business, such as milk or newspapers. Customers on routes, subscriptions, pauses, daily deliveries and monthly bills. Plan: [sample-subscriptions.md](../../plan/sample-subscriptions.md).

Each clip is short (14 to 40 seconds) and has a voice-over and captions. Every video is also on YouTube, in the [PA Studio library](https://www.youtube.com/playlist?list=PLfCum1BsILuc) playlist.

## Full tutorials

Each tutorial (about 3½ minutes) builds one app from start to finish.

### Rentals tutorial

<iframe src="https://www.youtube-nocookie.com/embed/WUk4Ko2rwxw" title="Build a rental properties manager in PA Studio" width="100%" style="aspect-ratio:16/9;border:0" allow="encrypted-media; picture-in-picture; fullscreen" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>

[Watch on YouTube](https://youtu.be/WUk4Ko2rwxw) · [rentals-tutorial.mp4](../../videos/sample-apps/rentals-tutorial.mp4)

### Daily Rounds tutorial

<iframe src="https://www.youtube-nocookie.com/embed/Q3k_Tbikgv8" title="Build a milk and newspaper delivery app in PA Studio" width="100%" style="aspect-ratio:16/9;border:0" allow="encrypted-media; picture-in-picture; fullscreen" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>

[Watch on YouTube](https://youtu.be/Q3k_Tbikgv8) · [rounds-tutorial.mp4](../../videos/sample-apps/rounds-tutorial.mp4)

To open both apps in your own PA Studio, import the packages in [docs/samples](../../samples/README.md) (Home > **Import package**). To build either app in a test copy, see [Build them yourself](#build-them-yourself).

## Rentals

### 1. Plan the tables

Six tables. A property has units. A lease joins a tenant to a unit for a period of time. Rent hangs off the lease, one row each month. Repairs belong to a unit.

<video src="../../videos/sample-apps/rentals-plan.mp4" controls width="100%"></video>

[rentals-plan.mp4](../../videos/sample-apps/rentals-plan.mp4) · [Watch on YouTube](https://youtu.be/5k15S5CMBR4)

### 2. Make a table

The Repairs table is made by hand: a first column for the issue, a lookup to Units and a choice column for priority. See [Data](data.md).

<video src="../../videos/sample-apps/rentals-make-table.mp4" controls width="100%"></video>

[rentals-make-table.mp4](../../videos/sample-apps/rentals-make-table.mp4) · [Watch on YouTube](https://youtu.be/4To-Pc9xw6M)

### 3. Sample data and the data model

Twenty-three units across five buildings, and six months of rent. The data model shows each lookup as a line. See [Data model designer](data-model.md).

<video src="../../videos/sample-apps/rentals-data-model.mp4" controls width="100%"></video>

[rentals-data-model.mp4](../../videos/sample-apps/rentals-data-model.mp4) · [Watch on YouTube](https://youtu.be/Huf_mwckG-E)

### 4. Design the canvas app

Every screen is drawn from UI components: a side rail, stat cards, a chart and galleries. Selecting a gallery shows its formula in the formula bar. Change the sort there and the canvas updates at once. See [The Studio](studio.md) and [Formulas](formulas.md).

<video src="../../videos/sample-apps/rentals-studio.mp4" controls width="100%"></video>

[rentals-studio.mp4](../../videos/sample-apps/rentals-studio.mp4) · [Watch on YouTube](https://youtu.be/P_YpW4z6-Tk)

### 5. Overview, properties and tenants

The running app. The overview shows this month's numbers and who still owes rent. Properties shows how full each building is. **Ends soon** picks out the leases that finish within two months.

<video src="../../videos/sample-apps/rentals-run-overview.mp4" controls width="100%"></video>

[rentals-run-overview.mp4](../../videos/sample-apps/rentals-run-overview.mp4) · [Watch on YouTube](https://youtu.be/0LoB55UifG0)

### 6. Record rent and track repairs

Record a late payment from a side sheet, and the sheet writes it straight back to the table. Repairs is a kanban board: drag a card to move it along. A new repair uses a building picker and a unit picker that lists only that building's units.

<video src="../../videos/sample-apps/rentals-run-rent-repairs.mp4" controls width="100%"></video>

[rentals-run-rent-repairs.mp4](../../videos/sample-apps/rentals-run-rent-repairs.mp4) · [Watch on YouTube](https://youtu.be/kilhi89WeTM)

### 7. Automations and the dashboard

On the first of each month, an automation adds a rent row for every active lease. A test run shows each step and only simulates the changes. A dashboard shows the month at a glance. See [Flows](flows.md) and [Dashboards](dashboards.md).

<video src="../../videos/sample-apps/rentals-automations.mp4" controls width="100%"></video>

[rentals-automations.mp4](../../videos/sample-apps/rentals-automations.mp4) · [Watch on YouTube](https://youtu.be/XrHj7n8S6TI)

## Daily Rounds

### 1. Plan the tables

Customers are on delivery routes and subscribe to products. A pause stops a subscription for a while. Every morning makes one delivery row per drop. The month's bill is the sum of what was actually delivered.

<video src="../../videos/sample-apps/rounds-plan.mp4" controls width="100%"></video>

[rounds-plan.mp4](../../videos/sample-apps/rounds-plan.mp4) · [Watch on YouTube](https://youtu.be/KFk9EaPX_8U)

### 2. Make a table

The Pauses table is made by hand: a reason, a lookup to Subscriptions and a date column for the day the pause starts. See [Data](data.md).

<video src="../../videos/sample-apps/rounds-make-table.mp4" controls width="100%"></video>

[rounds-make-table.mp4](../../videos/sample-apps/rounds-make-table.mp4) · [Watch on YouTube](https://youtu.be/pDRJwSBycrY)

### 3. Sample data and the data model

Thirty households on three routes, and every delivery since 1 November (about two thousand rows). The data model shows how deliveries tie customers, products and routes together.

<video src="../../videos/sample-apps/rounds-data-model.mp4" controls width="100%"></video>

[rounds-data-model.mp4](../../videos/sample-apps/rounds-data-model.mp4) · [Watch on YouTube](https://youtu.be/bPEt6w8pYDE)

### 4. Design the canvas app

A rail, stat cards and a route sheet. Add one condition to the route sheet's formula, `Delivered = false`, and the sheet shows only the drops still to go.

<video src="../../videos/sample-apps/rounds-studio.mp4" controls width="100%"></video>

[rounds-studio.mp4](../../videos/sample-apps/rounds-studio.mp4) · [Watch on YouTube](https://youtu.be/6_Brq_Mmc4s)

### 5. The route sheet and customers

Today shows the morning's numbers and the route sheet in stop order. Pick a route and tick off each drop. Search customers by name, see what each one takes, and pause a subscription with a start and an end date.

<video src="../../videos/sample-apps/rounds-run-today.mp4" controls width="100%"></video>

[rounds-run-today.mp4](../../videos/sample-apps/rounds-run-today.mp4) · [Watch on YouTube](https://youtu.be/hWUAeaxmrd0)

### 6. Products, billing and routes

Products shows each price and how many households take it. Billing has last month's bills. Record a payment, and the balance updates at once. Routes shows each rider's round, stop by stop.

<video src="../../videos/sample-apps/rounds-run-billing.mp4" controls width="100%"></video>

[rounds-run-billing.mp4](../../videos/sample-apps/rounds-run-billing.mp4) · [Watch on YouTube](https://youtu.be/w0i74TraGU8)

### 7. Automations and the dashboard

At half past four every morning, an automation makes the day's deliveries and skips anyone on a pause. A test run shows each step without changing any data. A dashboard sums up the month.

<video src="../../videos/sample-apps/rounds-automations.mp4" controls width="100%"></video>

[rounds-automations.mp4](../../videos/sample-apps/rounds-automations.mp4) · [Watch on YouTube](https://youtu.be/uxJMHgbKzrc)

## Build them yourself

The build scripts are developer tools. They work against a test copy, never your real install.

1. Run `npm run build`, then start a test copy with its own data folder and database: `OUT=.sandbox/samples TRY_DB_NAME=appbuilder_samples node scripts/personal/samples/boot.mjs`. This needs `TRY_DB_PASSWORD` set to the sandbox database password. The test window stays off the screen.
2. Build an app: `OUT=.sandbox/samples node scripts/personal/samples/build.mjs rentals` (or `subscriptions`). This makes the tables, the sample data, the canvas app, the automations and the dashboard. Add `--reset` to replace the sample rows. Set `SAMPLE_UNTIL=2027-02-28` to add planned rows up to that date: deliveries not yet made, and rent still due.
3. Export the packages: `OUT=.sandbox/samples node scripts/personal/samples/export.mjs rentals <folder>`. This writes an app package (for Home > **Import package**) and a solution package (with the automations and the dashboard, for the Solutions page). `try-import.mjs` imports a package into a fresh test copy through the real dialog and takes screenshots of each screen.

The clips were recorded from these test copies with `scripts/personal/samples/record.mjs`.
