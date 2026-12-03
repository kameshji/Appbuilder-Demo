# The live build (14 minutes)

One story: **Asha runs a small hardware shop. Her stock lives in a spreadsheet. By the end she counts stock on
her phone.** The names and numbers are sample data and must look like it.

Button names below are the ones in the program today. Run the whole thing once before every webinar: a name
that changed in an update is found in rehearsal, not live.

## Reset (before every run)

1. A fresh copy of PA Studio (or delete the table `Stock` and the app `Stock count` from the last run).
2. On the desktop: `stock.csv`, about 12 rows, with the columns `Item, Category, In stock, Reorder at, Price`.
   Two rows where "In stock" is under "Reorder at", so the automation has something to find.
3. The phone: the PA Studio Android app installed, **not** paired yet (pairing is part of the demo).
4. Light theme. Zoom in twice (Ctrl and +).

## Part 1: the sheet becomes a table (3 minutes)

| Do | Say |
|---|---|
| Show `stock.csv` open in a spreadsheet for five seconds. | "This is Asha's stock. It works, until two people change it on the same day, or she is in the storeroom without her laptop." |
| PA Studio > **Tables** > **New table** > **Import CSV as new table**. Pick `stock.csv`. Name it `Stock`. **Create table**. | "I'm not uploading this anywhere. The table is made in a database on this computer." |
| Open the table. Point at the column types. | "It read the numbers as numbers and the text as text. I can change a type here if it guessed wrong." |
| Point at the line at the bottom of the menu: "Your data is stored on this device." | "That line is always there. It's the whole idea." |

## Part 2: the table becomes an app (4 minutes)

| Do | Say |
|---|---|
| **Home** > **Start with data**. Choose `Stock`. **Create app**. | "One press: a list of the items and a form to change one." |
| The app opens in the Studio. Press play. Open one item, change "In stock", save. | "That's a working app. Nothing I typed was code." |
| Back in the Studio: select the list, change what a row shows (item and stock). Add a label with a formula: the count of items under their reorder level. | "The formulas are the ones you know from a spreadsheet. If you can write a SUM, you can do this." |
| Switch the size to phone. | "Same app, phone size. That's the one we'll take to the storeroom." |

If the formula step runs long, skip it. Say: "There's a formula language like a spreadsheet's. I'll show it in the questions if you want."

## Part 3: the computer watches the stock (3 minutes)

| Do | Say |
|---|---|
| **Automations** > **New flow** (the page calls an automation a flow). Trigger: a row of `Stock` changes. Add a **Condition**: "In stock" is under "Reorder at". On its yes side add **Notify**: "Reorder {Item}". | "This runs on my computer. No per-run fee, nobody counting my automations." |
| Run a test. Show the path lit on the canvas. | "I can see which way it went, and why." |
| The bell at the top: the notice is there. | "And there's the notice." |

## Part 4: the phone (4 minutes)

| Do | Say |
|---|---|
| **Phone** > **Add a phone**. A QR code shows. | "The code works once and for two minutes." |
| On the phone: open the app > **Scan the QR code**. Confirm on the computer. | "The phone talks to my computer, on my own Wi-Fi. There's no account." |
| On the phone: open `Stock count`, change one item's stock to under its reorder level. | "I'm in the storeroom now." |
| On the computer: the row changed; the bell shows a new notice. | "The count arrived, the automation ran, the notice is there. From a spreadsheet to this took us about a quarter of an hour." |

## If something fails

- **The CSV import complains:** use the table made in rehearsal (keep one called `Stock (ready)`) and say so.
- **The phone doesn't pair:** check that phone and computer are on the same Wi-Fi; try once; then show slide 6
  (it has the phone screen) and move on.
- **The automation doesn't fire:** open its run history. If it shows an error, read it out: an honest error
  shown calmly is a better demo than a hidden one. Then move on.
- **Out of time:** stop after Part 2. Parts 3 and 4 are on slide 6 as pictures.

## What not to show

- The licence page with a real licence id, the owner's own data, or any real customer's sheet.
- The assistant with the owner's real key on screen. Use a local model, or blur the settings page.
- A marketplace price or a payment page that isn't live.
