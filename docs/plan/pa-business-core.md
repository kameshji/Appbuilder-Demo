# PA Studio: business core

What nearly every one-person business has, built once as system tables, shown on the Business page and usable by the
assistant: customers and suppliers, products and services, bills (with GST when registered), money in and out,
staff and pay, and a summary of how the business is doing.

## Reuse first

- Customers and suppliers are the ledger's parties (`ab_gst_parties`, role customer / supplier / both); phone, e-mail
  and notes were added to it.
- Products and services are the ledger's items (`ab_gst_items`, kind goods / service, HSN or SAC, price).
- A sale of a GST-registered business goes through the GST engine (`server/core/gst`): a tax invoice for a regular
  registration, a bill of supply for composition. The GST rate of an item is a rate reference row entered by the
  owner, with the source "Entered by the business owner in PA Studio (check with your accountant)".
- Everything posts journals to the ledger, so Accounts (`#u-accounts`) has the books: profit and loss, receivables,
  payables.

## New tables (`server/core/business/ddl.ts`)

| Table | What |
|---|---|
| `ab_biz_employees` | staff: name, work, phone, pay by month or by day, joined / left, an optional link to Users (`user_id`, team installs only) |
| `ab_biz_pay` | one pay per person per month: days, base, bonus, cut, net, cash or bank, its journal |
| `ab_biz_bills`, `ab_biz_bill_lines` | plain bills (sales of an unregistered business, and all purchases): BILL/26-27/00001, PB/… |
| `ab_biz_payments` | money in or out, against a bill or on account, its journal |

## Journals

| Event | Debit | Credit |
|---|---|---|
| plain sale | receivables (party) | sales (non-GST) |
| purchase | purchases | payables (party) |
| money in | cash or bank | receivables |
| money out | payables | cash or bank |
| pay | salaries | cash or bank |

Cancel and undo reverse the journal (`force`, because a source posted it); a cancelled bill keeps its number.

## Summary

Money in, money out, still to come, still to pay; sales, purchases, pay, profit in the books; who owes you and since
when; pay due this month; best customers (total, bills, share paid); who sells the same item cheaper; best-selling
items.

## Assistant

Eight tools in `server/core/assistant/business-tools.ts`: `business_summary`, `find_in_business` (read),
`add_customer_or_supplier`, `add_product`, `record_sale` (sale or purchase), `record_payment` (oldest bills first,
the rest on account), `add_staff`, `pay_staff`. Each write can be undone from the chat.

## First run

After the kind of business is picked, the welcome screen lists its starter products and services
(`src/platform/business-starter.ts`), all ticked; the person takes off what they do not sell and may add their own.
Names only: no HSN, rate or price is guessed.

## Phase 1 limits

- Plain purchases carry no GST input credit; a GST purchase is entered in Accounts.
- GST rates are entered by the owner; the GST rules are a draft no accountant has checked (`DRAFT_NOTICE`).
- The Users link of staff applies only where an install has more than one user (not in Personal).
