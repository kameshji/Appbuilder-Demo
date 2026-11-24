---
title: From spreadsheet to app in 15 minutes: building a stock app
description: A step-by-step walkthrough of turning a stock spreadsheet into a working app on your PC and your phone, with PA Studio.
date: 2026-11-24
image: shot-app-stock.jpg
---

Every shop has a stock sheet. Item, code, how many are left, when to reorder, who supplies it, what it costs. It works, until two people edit it at once, until you need it on the shop floor, or until nobody remembers which tab is the real one.

Here is how to turn that sheet into a small app in about fifteen minutes with PA Studio.

## Minute 1: prepare the sheet

Before you import anything, give the sheet a simple shape. It pays off in every tool, not only ours:

- **One header row**, with short, clear names: Item, SKU, On hand, Reorder at, Supplier, Unit cost.
- **One item per row.** No merged cells, no subtotals in the middle, no blank rows.
- **Numbers as numbers**: no currency symbols, no "approx.".
- **Dates as dates**, ideally in the form 2026-11-24.

Save it as a CSV file.

## Minute 4: bring it in

Open PA Studio and choose **Start with data** on the home page, or go to **Tables** and use **Import CSV**. PA Studio reads the header row, suggests a type for each column (text, number, date) and creates the table. Check the types: "On hand" and "Reorder at" should be numbers, so that you can compare them.

## Minute 6: make it an app

With the table selected, choose **Create app**. You get a working app at once: a list of all items with search and sorting, and a form to add or edit an item. Open it and try it: change a quantity, add an item, search for a supplier.

## Minute 8: make it yours

Now open the app in the builder. A few changes make it much more useful:

- **Put the important columns first.** Item, On hand and Reorder at, then the rest.
- **Sort by *On hand***, lowest first, so the items that are running out are always at the top. This one change is often the reason to build the app at all.
- **Filter by supplier** when you place an order, so you see everything you buy from one place.

Drag the UI components where you want them. Nothing here needs code.

## Minute 12: let it remind you

Add an **automation** on a schedule: every Monday morning, a task "Check low stock and reorder" appears in your task list. Small, but it is the habit that stops you running out.

## Minute 15: put it on your phone

On the computer, open **Phone**, switch on *Let paired phones connect* and choose *Add a phone*. In the PA Studio Android app, scan the QR code or type the address and code, then confirm on the computer. Your stock app is now on your phone: count shelves, change quantities, and the computer has the numbers at once.

## What you have now

- One source of truth for stock, on your own computer, working offline.
- Stock sorted so the lowest is first, and a weekly reminder.
- The same app on your phone.
- Backups that PA Studio checks right after writing them.

And you can change any of it the day your work changes: add a column for location, a photo, a barcode, a second table for suppliers with their phone numbers.

## Try it with your own sheet

The Free edition has room for 25 tables and 10 automations, enough for a stock app and several more. Get it at [pastudio.pothipath.com](../../).
