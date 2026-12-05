/**
 * Sample app "Daily Rounds" (docs/plan/sample-subscriptions.md): a milk and newspaper delivery business on
 * subscriptions. Its tables, made-up rows, the designed canvas app, the automations and a dashboard. Every name,
 * phone number and address here is made up. DEVELOPER TOOL.
 */
import { C, TONE, W, H, RAIL, TOP, q, geo, node, rect, label, icon, button, chip, chrome, stat, money, screen } from './kit.mjs'
import { rng } from './lib.mjs'

const choice = (displayName, name, choices) => ({ displayName, name, type: 'choice', choices })
const col = (displayName, name, type, extra = {}) => ({ displayName, name, type, ...extra })
const look = (displayName, name, lookupTable) => ({ displayName, name, type: 'lookup', lookupTable })

export const TABLES = [
  { name: 'Routes', displayName: 'Routes', description: 'Delivery rounds, each ridden by one person every morning.', columns: [
    col('Route', 'Route', 'text'), col('Rider', 'Rider', 'text'), col('Starts at', 'StartsAt', 'text'), col('Area', 'Area', 'text')] },
  { name: 'Customers', displayName: 'Customers', description: 'Households that take a delivery.', columns: [
    col('Name', 'Name', 'text'), col('Phone', 'Phone', 'phone'), col('House / flat', 'Flat', 'text'), col('Area', 'Area', 'text'),
    look('Route', 'Route', 'Routes'), col('Stop no', 'StopNo', 'number'), col('Joined', 'Joined', 'date'),
    choice('Status', 'Status', ['Active', 'On hold', 'Left'])] },
  { name: 'Products', displayName: 'Products', description: 'What is delivered, and its price per unit.', columns: [
    col('Product', 'Product', 'text'), choice('Category', 'Category', ['Milk', 'Newspaper', 'Magazine', 'Other']),
    col('Unit', 'Unit', 'text'), col('Price per unit', 'Price', 'currency'), col('Active', 'Active', 'boolean')] },
  { name: 'Subscriptions', displayName: 'Subscriptions', description: 'Who takes what, how many, on which days.', columns: [
    look('Customer', 'Customer', 'Customers'), look('Product', 'Product', 'Products'), col('Quantity', 'Quantity', 'number'),
    choice('Schedule', 'Schedule', ['Daily', 'Weekdays', 'Alternate days', 'Sundays']), col('Starts', 'Starts', 'date'),
    choice('Status', 'Status', ['Active', 'Paused', 'Stopped'])] },
  { name: 'Pauses', displayName: 'Pauses', description: 'Holidays: no delivery from one date to another.', columns: [
    col('Reason', 'Reason', 'text'), look('Subscription', 'Subscription', 'Subscriptions'), look('Customer', 'Customer', 'Customers'),
    col('From date', 'FromDate', 'date'), col('To date', 'ToDate', 'date')] },
  { name: 'Deliveries', displayName: 'Deliveries', description: 'One row per subscription per delivery day.', columns: [
    col('Date', 'Date', 'date'), look('Customer', 'Customer', 'Customers'), look('Product', 'Product', 'Products'),
    look('Subscription', 'Subscription', 'Subscriptions'), look('Route', 'Route', 'Routes'), col('Stop no', 'StopNo', 'number'),
    col('Quantity', 'Quantity', 'number'), col('Amount', 'Amount', 'currency'), col('Delivered', 'Delivered', 'boolean'), col('Note', 'Note', 'text')] },
  { name: 'Bills', displayName: 'Bills', description: 'One bill per customer per month, from what was delivered.', columns: [
    col('Bill no', 'BillNo', 'autonumber', { prefix: 'B-' }), look('Customer', 'Customer', 'Customers'), col('Month', 'Month', 'date'),
    col('Amount', 'Amount', 'currency'), col('Paid', 'Paid', 'currency'),
    col('Balance', 'Balance', 'currency', { computed: { kind: 'formula', formula: 'Amount - Paid' } }),
    choice('Status', 'Status', ['Open', 'Paid', 'Part paid'])] },
  { name: 'Payments', displayName: 'Payments', description: 'Money received against a bill.', columns: [
    look('Bill', 'Bill', 'Bills'), look('Customer', 'Customer', 'Customers'), col('Paid on', 'PaidOn', 'date'),
    col('Amount', 'Amount', 'currency'), choice('Method', 'Method', ['UPI', 'Cash'])] },
]

const iso = (d) => d.toISOString().slice(0, 10)
const day = (y, m, d) => new Date(Date.UTC(y, m - 1, d))
const onDay = (schedule, d) => {
  const wd = d.getUTCDay()
  if (schedule === 'Weekdays') return wd >= 1 && wd <= 6
  if (schedule === 'Sundays') return wd === 0
  if (schedule === 'Alternate days') return Math.floor(d.getTime() / 864e5) % 2 === 0
  return true
}

export async function seed(insert, today = day(2026, 12, 5)) {
  const r = rng(424242)
  const routes = [
    { Route: 'R1 Lake side', Rider: 'Sunil', StartsAt: '05:15', Area: 'Jheel Nagar' },
    { Route: 'R2 Old town', Rider: 'Pooja', StartsAt: '05:30', Area: 'Purana Bazaar' },
    { Route: 'R3 Hill road', Rider: 'Imtiaz', StartsAt: '05:45', Area: 'Pahadi Colony' },
  ]
  for (const x of routes) x.id = await insert('Routes', x)
  const products = [
    { Product: 'Toned milk 500 ml', Category: 'Milk', Unit: 'packet', Price: 28, Active: true },
    { Product: 'Full cream milk 500 ml', Category: 'Milk', Unit: 'packet', Price: 34, Active: true },
    { Product: 'Curd 400 g', Category: 'Milk', Unit: 'cup', Price: 40, Active: true },
    { Product: 'Navnagar Morning Post', Category: 'Newspaper', Unit: 'copy', Price: 7, Active: true },
    { Product: 'City Business Daily', Category: 'Newspaper', Unit: 'copy', Price: 9, Active: true },
    { Product: 'Weekend Wheels', Category: 'Magazine', Unit: 'copy', Price: 50, Active: true },
  ]
  for (const x of products) x.id = await insert('Products', x)
  const first = ['Anil', 'Bhavna', 'Chetan', 'Deepa', 'Farhan', 'Gauri', 'Harish', 'Indu', 'Jatin', 'Kavya', 'Lalit', 'Meenal', 'Naveen', 'Ojas', 'Pallavi', 'Qasim', 'Rekha', 'Sameer', 'Tanvi', 'Uday', 'Vandana', 'Waseem', 'Yamini', 'Zubin', 'Aditi', 'Bharat', 'Charu', 'Dev', 'Esha', 'Gopal']
  const last = ['Kapoor', 'Joshi', 'Verma', 'Bajaj', 'Qureshi', 'Patil', 'Tiwari', 'Sethi', 'Grover', 'Rawat', 'Mathur', 'Dutta', 'Sinha', 'Bhalla', 'Jain', 'Ansari', 'Mishra', 'Khurana', 'Chopra', 'Agarwal']
  const customers = []
  for (let i = 0; i < 30; i++) {
    const rt = routes[i % 3]
    const c = { Name: `${first[i]} ${last[(i * 7) % last.length]}`, Phone: `90000 ${String(20000 + i * 377).slice(0, 5)}`, Flat: `${['Flat', 'House', 'Flat'][i % 3]} ${10 + ((i * 13) % 90)}, ${['Sagar Apts', 'Lane 4', 'Tulsi Enclave', 'Lane 9', 'Shanti Kunj'][i % 5]}`, Area: rt.Area, Route: rt.id, StopNo: Math.floor(i / 3) + 1, Joined: iso(day(2025 + (i % 2), 1 + (i % 12), 1 + (i % 27))), Status: i === 17 ? 'On hold' : 'Active' }
    c.id = await insert('Customers', c)
    customers.push({ ...c, route: rt })
  }
  const subs = []
  for (const [i, c] of customers.entries()) {
    const take = [[0, 1, 'Daily']]
    if (i % 4 === 1) take[0] = [1, 1, 'Daily']
    if (i % 5 === 0) take[0][1] = 2
    if (i % 2 === 0) take.push([3, 1, 'Daily'])
    if (i % 3 === 1) take.push([4, 1, 'Weekdays'])
    if (i % 6 === 2) take.push([2, 1, 'Alternate days'])
    if (i % 7 === 3) take.push([5, 1, 'Sundays'])
    for (const [p, qty, sch] of take) {
      const s = { Customer: c.id, Product: products[p].id, Quantity: qty, Schedule: sch, Starts: c.Joined, Status: c.Status === 'On hold' ? 'Paused' : 'Active' }
      s.id = await insert('Subscriptions', s)
      subs.push({ ...s, c, p: products[p] })
    }
  }
  // pauses: one past, two now (one household on holiday), one coming
  const pauses = [
    { s: subs[3], from: day(2026, 11, 10), to: day(2026, 11, 14), why: 'Out of town' },
    { s: subs.find((x) => x.c === customers[17]), from: day(2026, 12, 1), to: day(2026, 12, 10), why: 'Family wedding' },
    { s: subs[20], from: day(2026, 12, 4), to: day(2026, 12, 6), why: 'Weekend trip' },
    { s: subs[30], from: day(2026, 12, 20), to: day(2026, 12, 27), why: 'Holiday' },
  ]
  for (const p of pauses) await insert('Pauses', { Subscription: p.s.id, Customer: p.s.c.id, FromDate: iso(p.from), ToDate: iso(p.to), Reason: p.why })
  const paused = (s, d) => pauses.some((p) => (p.s === s || (p.s.c === s.c && p.s.c === customers[17])) && d >= p.from && d <= p.to)
  // deliveries: 1 November to today; today's round is half done
  const billed = new Map()
  for (let d = day(2026, 11, 1); d <= today; d = new Date(d.getTime() + 864e5)) {
    const isToday = d.getTime() === today.getTime()
    for (const s of subs) {
      if (!onDay(s.Schedule, d) || paused(s, d) || s.c.Status !== 'Active' && !(d < day(2026, 12, 1))) continue
      const done = isToday ? s.c.StopNo <= 5 : r.next() > 0.01
      const amount = s.Quantity * s.p.Price
      await insert('Deliveries', { Date: iso(d), Customer: s.c.id, Product: s.p.id, Subscription: s.id, Route: s.c.route.id, StopNo: s.c.StopNo, Quantity: s.Quantity, Amount: amount, Delivered: done, Note: !done && !isToday ? 'Gate locked' : undefined })
      if (done && d.getUTCMonth() === 10) billed.set(s.c, (billed.get(s.c) ?? 0) + amount)
    }
  }
  // SAMPLE_UNTIL=YYYY-MM-DD (the webinar copy): the rounds still to come, planned and not yet delivered, so Today has
  // a route sheet on any day up to then even without the morning automation
  const until = process.env.SAMPLE_UNTIL ? new Date(`${process.env.SAMPLE_UNTIL}T00:00:00Z`) : null
  for (let d = new Date(today.getTime() + 864e5); until && d <= until; d = new Date(d.getTime() + 864e5)) {
    for (const s of subs) {
      if (!onDay(s.Schedule, d) || paused(s, d) || s.c.Status !== 'Active') continue
      await insert('Deliveries', { Date: iso(d), Customer: s.c.id, Product: s.p.id, Subscription: s.id, Route: s.c.route.id, StopNo: s.c.StopNo, Quantity: s.Quantity, Amount: s.Quantity * s.p.Price, Delivered: false })
    }
  }
  // November bills, some paid
  for (const [i, c] of customers.entries()) {
    const amount = billed.get(c) ?? 0
    if (!amount) continue
    const paidFull = i % 5 !== 1 && i % 7 !== 4, part = i % 7 === 4
    const paid = paidFull ? amount : part ? Math.round(amount / 2 / 100) * 100 : 0
    const b = await insert('Bills', { Customer: c.id, Month: iso(day(2026, 11, 1)), Amount: amount, Paid: paid, Status: paid >= amount ? 'Paid' : paid > 0 ? 'Part paid' : 'Open' })
    if (paid) await insert('Payments', { Bill: b, Customer: c.id, PaidOn: iso(day(2026, 12, 1 + (i % 4))), Amount: paid, Method: i % 3 === 0 ? 'Cash' : 'UPI' })
  }
}

/* ------------------------------------------------------------------ the app */

const APP = { name: 'Daily Rounds', icon: 'Milk', foot: 'Sample data · made up' }
const NAV = [
  { screen: 'Today', label: 'Today', icon: 'Sunrise' },
  { screen: 'CustomersScreen', label: 'Customers', icon: 'Users' },
  { screen: 'ProductsScreen', label: 'Products', icon: 'Package' },
  { screen: 'BillingScreen', label: 'Billing', icon: 'ReceiptIndianRupee' },
  { screen: 'RoutesScreen', label: 'Routes', icon: 'Route' },
]
const X0 = RAIL + 28, CW = W - RAIL - 56
const BILL_TONES = [['Paid', 'green'], ['Open', 'blue'], ['Part paid', 'amber']]
const SUB_TONES = [['Active', 'green'], ['Paused', 'amber'], ['Stopped', 'grey']]
const CAT_ICON = 'Switch(ThisItem.Category, "Milk", "Milk", "Newspaper", "Newspaper", "Magazine", "BookOpen", "Package")'

function today() {
  const k = chrome('Td', APP, NAV, 'Today', 'Today', `=Text(Today(), "dddd d mmmm") & " · " & Text(CountRows(Filter(Deliveries, Date = Today(), Delivered = false))) & " drops still to go"`)
  const y = TOP + 24, sw = (CW - 3 * 16) / 4
  k.push(...stat('TdDrops', X0, y, sw, 118, 'Drops today', 'MapPin', '=Text(CountRows(Filter(Deliveries, Date = Today())))', `=Text(CountRows(Filter(Deliveries, Date = Today(), Delivered = true))) & " done"`))
  k.push(...stat('TdMilk', X0 + (sw + 16), y, sw, 118, 'Milk packets', 'Milk', `=Text(Sum(Filter(Deliveries, Date = Today(), Amount >= 28, Amount <= 68), Quantity))`, '="toned and full cream"'))
  k.push(...stat('TdValue', X0 + 2 * (sw + 16), y, sw, 118, 'Value today', 'IndianRupee', `=${money('Sum(Filter(Deliveries, Date = Today()), Amount)')}`, '="billed at the month\'s end"'))
  k.push(...stat('TdPaused', X0 + 3 * (sw + 16), y, sw, 118, 'On a pause', 'PauseCircle', '=Text(CountRows(Filter(Pauses, FromDate <= Today(), ToDate >= Today())))', '="households skipped today"'))
  const y2 = y + 118 + 20
  k.push(label('TdSheetTitle', X0, y2, 300, 30, '="Route sheet"', { Size: '=17', FontWeight: '=FontWeight.Semibold' }))
  k.push(node('TdRoute', 'SegmentedControl', { ...geo(X0 + CW - 480, y2 - 4, 480, 38), Items: '=["R1 Lake side", "R2 Old town", "R3 Hill road"]', Default: '="R1 Lake side"', OnChange: '=Set(varRoute, LookUp(Routes, Route = TdRoute.SelectedText))' }))
  const gy = y2 + 44, gh = H - gy - 20, rw = CW
  k.push(node('TdStops', 'Gallery', { ...geo(X0, gy, rw, gh), Items: '=Sort(Filter(Deliveries, Date = Today(), Route = Coalesce(varRoute.id, "-")), StopNo, SortOrder.Ascending)', TemplateHeight: '=64', Gap: '=8', ShowScrollbar: '=true', Selectable: '=false', EmptyText: '="No drops on this route today"' }, [
    rect('TdRow', 0, 0, rw - 16, 64, { Fill: `=If(ThisItem.Delivered, RGBA(250, 250, 250, 1), RGBA(255, 255, 255, 1))` }),
    rect('TdStopDot', 16, 16, 32, 32, { Fill: `=If(ThisItem.Delivered, ${TONE.green[1]}, ${C.brandSoft.slice(1)})`, BorderWidth: '=0', Radius: '=16' }),
    label('TdStopNo', 16, 20, 32, 24, '=Text(ThisItem.StopNo)', { Size: '=13', FontWeight: '=FontWeight.Semibold', Align: '=Align.Center', Color: `=If(ThisItem.Delivered, ${TONE.green[0]}, ${C.brand.slice(1)})` }),
    label('TdName', 64, 10, 300, 24, '=ThisItem.Customer.Name', { Size: '=15', FontWeight: '=FontWeight.Semibold' }),
    label('TdFlat', 64, 34, 300, 20, `=LookUp(Customers, id = ThisItem.Customer).Flat`, { Size: '=12', Color: C.muted }),
    icon('TdProdIcon', 390, 22, 18, 'Package', { Icon: '=If(ThisItem.Amount < 10, "Newspaper", ThisItem.Amount = 50, "BookOpen", "Milk")' }),
    label('TdProduct', 416, 18, 330, 26, `=Text(ThisItem.Quantity) & " × " & ThisItem.Product.Product`, { Size: '=14' }),
    label('TdAmount', 760, 18, 120, 26, `=${money('ThisItem.Amount')}`, { Size: '=14', Color: C.muted }),
    button('TdTick', rw - 16 - 176, 14, 160, 36, 'Mark delivered', 'Patch(Deliveries, ThisItem, {Delivered: true})', { Visible: '=!ThisItem.Delivered', Size: '=13' }),
    chip('TdDone', rw - 16 - 136, 20, 120, 'If(ThisItem.Delivered, "Delivered", "")', [['Delivered', 'green']], { Visible: '=ThisItem.Delivered' }),
  ]))
  return screen('Today', k, { OnVisible: '=If(IsBlank(varRoute), Set(varRoute, LookUp(Routes, Route = "R1 Lake side")))' })
}

function customers() {
  const k = chrome('Cu', APP, NAV, 'CustomersScreen', 'Customers', `=Text(CountRows(Filter(Customers, Status = "Active"))) & " active households · " & Text(CountRows(Filter(Subscriptions, Status = "Active"))) & " subscriptions"`)
  const y = TOP + 24, lw = 440, h = H - y - 24
  k.push(node('CuSearch', 'TextInput', { ...geo(X0, y, lw, 40), Placeholder: '="Search by name"', Default: '=""' }))
  k.push(node('CuList', 'Gallery', { ...geo(X0, y + 52, lw, h - 52), Items: '=Sort(Filter(Customers, StartsWith(Name, CuSearch.Value)), Name, SortOrder.Ascending)', TemplateHeight: '=72', Gap: '=8', ShowScrollbar: '=false', OnSelect: '=Set(varCust, CuList.Selected)' }, [
    rect('CuCard', 0, 0, lw, 72, { BorderColor: `=If(ThisItem.id = varCust.id, ${C.brand.slice(1)}, ${C.line.slice(1)})`, BorderWidth: '=If(ThisItem.id = varCust.id, 2, 1)' }),
    node('CuAvatar', 'Avatar', { ...geo(16, 16, 40, 40), Name: '=ThisItem.Name', Size: '=40' }),
    label('CuName', 68, 12, lw - 200, 24, '=ThisItem.Name', { Size: '=15', FontWeight: '=FontWeight.Semibold' }),
    label('CuFlat', 68, 36, lw - 200, 20, '=ThisItem.Flat', { Size: '=12', Color: C.muted }),
    label('CuRoute', lw - 136, 12, 120, 22, '=ThisItem.Route.Route', { Size: '=12', Color: C.muted, Align: '=Align.Right' }),
    chip('CuStatus', lw - 106, 38, 90, 'ThisItem.Status', [['Active', 'green'], ['On hold', 'amber'], ['Left', 'grey']], { Size: '=11', Height: '=22' }),
  ]))
  const rx = X0 + lw + 20, rw = CW - lw - 20
  k.push(rect('CuPanel', rx, y, rw, h))
  k.push(node('CuBigAvatar', 'Avatar', { ...geo(rx + 24, y + 24, 64, 64), Name: '=Coalesce(varCust.Name, "?")', Size: '=64' }))
  k.push(label('CuPName', rx + 104, y + 26, rw - 130, 30, '=Coalesce(varCust.Name, "Choose a customer")', { Size: '=20', FontWeight: '=FontWeight.Semibold' }))
  k.push(label('CuPWhere', rx + 104, y + 58, rw - 130, 22, `=If(IsBlank(varCust), "", varCust.Flat & " · " & varCust.Area & " · stop " & Text(varCust.StopNo) & " · " & varCust.Phone)`, { Size: '=13', Color: C.muted }))
  k.push(label('CuSubsTitle', rx + 24, y + 112, rw - 48, 24, '="Subscriptions"', { Size: '=15', FontWeight: '=FontWeight.Semibold' }))
  k.push(node('CuSubs', 'Gallery', { ...geo(rx + 16, y + 144, rw - 32, 300), Items: '=Filter(Subscriptions, Customer = Coalesce(varCust.id, "-"))', TemplateHeight: '=60', Gap: '=8', ShowScrollbar: '=false', Selectable: '=false' }, [
    rect('CuSubCard', 0, 0, rw - 32, 60, { Fill: C.page, BorderWidth: '=0' }),
    label('CuSubProduct', 16, 8, 320, 24, '=ThisItem.Product.Product', { Size: '=14', FontWeight: '=FontWeight.Semibold' }),
    label('CuSubPlan', 16, 32, 320, 20, `=Text(ThisItem.Quantity) & " · " & ThisItem.Schedule & " · since " & Text(ThisItem.Starts, "mmm yyyy")`, { Size: '=12', Color: C.muted }),
    chip('CuSubStatus', rw - 32 - 228, 18, 84, 'ThisItem.Status', SUB_TONES, { Size: '=11' }),
    button('CuPause', rw - 32 - 128, 12, 112, 36, 'Pause…', 'Set(varSub, ThisItem); Set(varPauseOpen, true)', { Style: '=ButtonStyle.Outline', Size: '=13', Visible: '=ThisItem.Status = "Active"' }),
    button('CuResume', rw - 32 - 128, 12, 112, 36, 'Resume', 'Patch(Subscriptions, ThisItem, {Status: "Active"})', { Style: '=ButtonStyle.Outline', Size: '=13', Visible: '=ThisItem.Status = "Paused"' }),
  ]))
  k.push(label('CuPauseTitle', rx + 24, y + 456, rw - 48, 24, '="Pauses"', { Size: '=15', FontWeight: '=FontWeight.Semibold' }))
  k.push(node('CuPauses', 'Gallery', { ...geo(rx + 16, y + 486, rw - 32, h - 500), Items: '=Sort(Filter(Pauses, Customer = Coalesce(varCust.id, "-")), FromDate, SortOrder.Descending)', TemplateHeight: '=36', Gap: '=0', ShowScrollbar: '=false', Selectable: '=false', EmptyText: '="No pauses"' }, [
    icon('CuPauseIcon', 8, 9, 18, 'CalendarOff'),
    label('CuPauseText', 36, 6, rw - 80, 24, `=Text(ThisItem.FromDate, "d mmm") & " to " & Text(ThisItem.ToDate, "d mmm yyyy") & " · " & ThisItem.Reason`, { Size: '=13' }),
  ]))
  const sw = 420, sx = W - sw, v = '=varPauseOpen'
  k.push(
    rect('CuScrim', 0, 0, W, H, { Fill: '=RGBA(24, 24, 27, 0.28)', BorderWidth: '=0', Radius: '=0', Visible: v }),
    rect('CuSheet', sx, 0, sw, H, { Radius: '=0', Visible: v }),
    label('CuSheetTitle', sx + 28, 24, sw - 56, 30, '="Pause deliveries"', { Size: '=20', FontWeight: '=FontWeight.Semibold', Visible: v }),
    label('CuSheetWho', sx + 28, 58, sw - 56, 22, '=varCust.Name & " · " & LookUp(Products, id = varSub.Product).Product', { Size: '=13', Color: C.muted, Visible: v }),
    label('CuFromLabel', sx + 28, 104, sw - 56, 20, '="From"', { Size: '=13', FontWeight: '=FontWeight.Semibold', Visible: v }),
    node('CuFrom', 'DatePicker', { ...geo(sx + 28, 128, sw - 56, 40), Default: '=DateAdd(Today(), 1, "Days")', Visible: v }),
    label('CuToLabel', sx + 28, 184, sw - 56, 20, '="To"', { Size: '=13', FontWeight: '=FontWeight.Semibold', Visible: v }),
    node('CuTo', 'DatePicker', { ...geo(sx + 28, 208, sw - 56, 40), Default: '=DateAdd(Today(), 7, "Days")', Visible: v }),
    label('CuWhyLabel', sx + 28, 264, sw - 56, 20, '="Reason"', { Size: '=13', FontWeight: '=FontWeight.Semibold', Visible: v }),
    node('CuWhy', 'TextInput', { ...geo(sx + 28, 288, sw - 56, 40), Placeholder: '="e.g. Holiday"', Default: '=""', Visible: v }),
    label('CuNote', sx + 28, 344, sw - 56, 44, '="Deliveries stop on these days and start again by themselves."', { Size: '=12', Color: C.muted, Visible: v }),
    button('CuSave', sx + 28, H - 76, 150, 44, 'Save pause', 'Patch(Pauses, Defaults(Pauses), {Subscription: varSub.id, Customer: varCust.id, FromDate: CuFrom.SelectedDate, ToDate: CuTo.SelectedDate, Reason: CuWhy.Value}); Set(varPauseOpen, false); Notify("Pause saved", NotificationType.Success)', { Visible: v }),
    button('CuCancel', sx + 190, H - 76, 120, 44, 'Cancel', 'Set(varPauseOpen, false)', { Style: '=ButtonStyle.Ghost', Visible: v }),
  )
  return screen('CustomersScreen', k, { OnVisible: '=Set(varPauseOpen, false); If(IsBlank(varCust), Set(varCust, First(Sort(Customers, Name, SortOrder.Ascending))))' })
}

function products() {
  const k = chrome('Pd', APP, NAV, 'ProductsScreen', 'Products', `=Text(CountRows(Filter(Products, Active = true))) & " products on sale"`)
  const y = TOP + 24, lw = Math.round(CW * 0.56), h = H - y - 24
  const tw = Math.floor((lw - 16) / 2)
  k.push(node('PdGrid', 'Gallery', { ...geo(X0, y, lw, h), Items: '=Products', Layout: '="Grid"', Columns: '=2', TemplateWidth: `=${tw}`, TemplateHeight: '=150', Gap: '=16', ShowScrollbar: '=false', Selectable: '=false' }, [
    rect('PdCard', 0, 0, tw, 150),
    rect('PdIconBg', 18, 18, 44, 44, { Fill: C.brandSoft, BorderWidth: '=0', Radius: '=10' }),
    icon('PdIcon', 30, 30, 20, 'Package', { Color: C.brand, Icon: `=${CAT_ICON}` }),
    label('PdName', 76, 16, tw - 92, 24, '=ThisItem.Product', { Size: '=15', FontWeight: '=FontWeight.Semibold' }),
    label('PdCat', 76, 40, tw - 92, 20, '=ThisItem.Category & " · per " & ThisItem.Unit', { Size: '=12', Color: C.muted }),
    label('PdPrice', 18, 80, tw - 36, 34, `=${money('ThisItem.Price')}`, { Size: '=24', FontWeight: '=FontWeight.Semibold' }),
    label('PdSubs', 18, 116, tw - 36, 22, `=Text(CountRows(Filter(Subscriptions, Product = ThisItem.id, Status = "Active"))) & " active subscriptions"`, { Size: '=12', Color: C.muted }),
  ]))
  const rx = X0 + lw + 20, rw = CW - lw - 20
  k.push(rect('PdChartCard', rx, y, rw, h))
  k.push(label('PdChartTitle', rx + 20, y + 14, rw - 40, 24, '="Subscriptions by product"', { Size: '=15', FontWeight: '=FontWeight.Semibold' }))
  k.push(node('PdChart', 'Chart', { ...geo(rx + 12, y + 46, rw - 24, h - 58), Type: '=ChartType.Donut', CategoryField: '="Name"', ValueFields: '="Active"', ShowLegend: '=true', Items: '=colByProduct' }))
  return screen('ProductsScreen', k, { OnVisible: '=ClearCollect(colProducts, Products); ClearCollect(colCounts, DropColumns(AddColumns(GroupBy(Filter(Subscriptions, Status = "Active"), "Product", "Rows"), "Active", CountRows(Rows)), "Rows")); ClearCollect(colByProduct, ForAll(colCounts, With({pid: ThisRecord.Product, n: ThisRecord.Active}, {Name: LookUp(colProducts, id = pid).Product, Active: n})))' })
}

function billing() {
  const m = 'varBillMonth'
  const k = chrome('Bi', APP, NAV, 'BillingScreen', 'Billing', `="Bills for " & Text(${m}, "mmmm yyyy") & ", made on the 1st from what was delivered"`)
  const y = TOP + 24, sw = (CW - 2 * 16) / 3
  k.push(...stat('BiBilled', X0, y, sw, 112, 'Billed', 'ReceiptIndianRupee', `=${money(`Sum(Filter(Bills, Month = ${m}), Amount)`)}`, `=Text(CountRows(Filter(Bills, Month = ${m}))) & " bills"`))
  k.push(...stat('BiPaid', X0 + sw + 16, y, sw, 112, 'Collected', 'Wallet', `=${money(`Sum(Filter(Bills, Month = ${m}), Paid)`)}`, `=Text(CountRows(Filter(Bills, Month = ${m}, Status = "Paid"))) & " paid in full"`))
  k.push(...stat('BiOwed', X0 + 2 * (sw + 16), y, sw, 112, 'Still to collect', 'Hourglass', `=${money(`Sum(Filter(Bills, Month = ${m}), Amount) - Sum(Filter(Bills, Month = ${m}), Paid)`)}`, `=Text(CountRows(Filter(Bills, Month = ${m}, Status <> "Paid"))) & " households"`))
  const gy = y + 112 + 20, gh = H - gy - 20
  k.push(node('BiFilter', 'SegmentedControl', { ...geo(X0, gy, 300, 38), Items: '=["To collect", "Paid", "All"]', Default: '="To collect"' }))
  const so = 'Customer, SortOrder.Ascending'
  k.push(rect('BiTable', X0, gy + 50, CW, gh - 50))
  const cols = [['Bill', 0], ['Customer', 110], ['Amount', 420], ['Paid', 550], ['Balance', 680], ['Status', 810]]
  cols.forEach(([t, x], i) => k.push(label(`BiHead${i}`, X0 + 20 + x, gy + 62, 120, 20, `=${q(t)}`, { Size: '=12', Color: C.muted, FontWeight: '=FontWeight.Semibold' })))
  k.push(node('BiList', 'Gallery', { ...geo(X0, gy + 92, CW, gh - 96), Items: `=Switch(BiFilter.SelectedText, "Paid", Filter(Bills, Month = ${m}, Status = "Paid"), "All", Filter(Bills, Month = ${m}), Filter(Bills, Month = ${m}, Status <> "Paid"))`, TemplateHeight: '=52', Gap: '=0', ShowScrollbar: '=true', Selectable: '=false' }, [
    rect('BiLine', 20, 0, CW - 40, 1, { Fill: C.line, BorderWidth: '=0', Radius: '=0' }),
    label('BiNo', 20, 14, 100, 24, '=ThisItem.BillNo', { Size: '=13', Color: C.muted }),
    label('BiCust', 130, 14, 340, 24, '=ThisItem.Customer.Name', { Size: '=14', FontWeight: '=FontWeight.Semibold' }),
    label('BiAmt', 440, 14, 130, 24, `=${money('ThisItem.Amount')}`, { Size: '=14' }),
    label('BiPaidV', 570, 14, 130, 24, `=${money('ThisItem.Paid')}`, { Size: '=14', Color: C.muted }),
    label('BiBal', 700, 14, 110, 24, `=${money('ThisItem.Amount - ThisItem.Paid')}`, { Size: '=14', FontWeight: '=FontWeight.Semibold' }),
    chip('BiStatus', 830, 14, 84, 'ThisItem.Status', BILL_TONES, { Size: '=11' }),
    button('BiPay', CW - 140, 8, 116, 34, 'Record payment', 'Set(varBill, ThisItem); Set(varPayOpen, true)', { Style: '=ButtonStyle.Outline', Size: '=12', Visible: '=ThisItem.Status <> "Paid"' }),
  ]))
  const sw2 = 400, sx = W - sw2, v = '=varPayOpen'
  k.push(
    rect('BiScrim', 0, 0, W, H, { Fill: '=RGBA(24, 24, 27, 0.28)', BorderWidth: '=0', Radius: '=0', Visible: v }),
    rect('BiSheet', sx, 0, sw2, H, { Radius: '=0', Visible: v }),
    label('BiSheetTitle', sx + 28, 24, sw2 - 56, 30, '="Record payment"', { Size: '=20', FontWeight: '=FontWeight.Semibold', Visible: v }),
    label('BiSheetWho', sx + 28, 58, sw2 - 56, 22, `=LookUp(Customers, id = varBill.Customer).Name & " · bill " & varBill.BillNo`, { Size: '=13', Color: C.muted, Visible: v }),
    label('BiAmtLabel', sx + 28, 104, sw2 - 56, 20, '="Amount received"', { Size: '=13', FontWeight: '=FontWeight.Semibold', Visible: v }),
    node('BiAmount', 'NumberInput', { ...geo(sx + 28, 128, sw2 - 56, 40), Default: '=varBill.Amount - varBill.Paid', Visible: v }),
    label('BiMethodLabel', sx + 28, 184, sw2 - 56, 20, '="Paid by"', { Size: '=13', FontWeight: '=FontWeight.Semibold', Visible: v }),
    node('BiMethod', 'SegmentedControl', { ...geo(sx + 28, 208, sw2 - 56, 38), Items: '=["UPI", "Cash"]', Default: '="UPI"', Visible: v }),
    button('BiSave', sx + 28, H - 76, 160, 44, 'Save payment', 'Patch(Payments, Defaults(Payments), {Bill: varBill.id, Customer: varBill.Customer, PaidOn: Today(), Amount: BiAmount.Value, Method: BiMethod.SelectedText}); Patch(Bills, varBill, {Paid: varBill.Paid + BiAmount.Value, Status: If(varBill.Paid + BiAmount.Value >= varBill.Amount, "Paid", "Part paid")}); Set(varPayOpen, false); Notify("Payment saved", NotificationType.Success)', { Visible: v }),
    button('BiCancel', sx + 200, H - 76, 120, 44, 'Cancel', 'Set(varPayOpen, false)', { Style: '=ButtonStyle.Ghost', Visible: v }),
  )
  return screen('BillingScreen', k, { OnVisible: `=Set(varPayOpen, false); Set(${m}, EDate(Date(Year(Today()), Month(Today()), 1), -1))` })
}

function routes() {
  const k = chrome('Ro', APP, NAV, 'RoutesScreen', 'Routes', '="Three rounds every morning, in stop order"')
  const y = TOP + 24, cw = (CW - 2 * 16) / 3
  k.push(node('RoCards', 'Gallery', { ...geo(X0, y, CW, 150), Items: '=Routes', Layout: '="Horizontal"', TemplateWidth: `=${Math.floor(cw)}`, TemplateHeight: '=150', Gap: '=16', ShowScrollbar: '=false', OnSelect: '=Set(varRoute, RoCards.Selected)' }, [
    rect('RoCard', 0, 0, cw, 150, { BorderColor: `=If(ThisItem.id = varRoute.id, ${C.brand.slice(1)}, ${C.line.slice(1)})`, BorderWidth: '=If(ThisItem.id = varRoute.id, 2, 1)' }),
    icon('RoIcon', 18, 18, 20, 'Bike', { Color: C.brand }),
    label('RoName', 48, 14, cw - 64, 26, '=ThisItem.Route', { Size: '=16', FontWeight: '=FontWeight.Semibold' }),
    label('RoRider', 18, 50, cw - 36, 22, `="Rider " & ThisItem.Rider & " · starts " & ThisItem.StartsAt`, { Size: '=13', Color: C.muted }),
    label('RoStops', 18, 84, cw - 36, 30, `=Text(CountRows(Filter(Customers, Route = ThisItem.id, Status = "Active"))) & " stops"`, { Size: '=22', FontWeight: '=FontWeight.Semibold' }),
    label('RoToday', 18, 118, cw - 36, 20, `=Text(CountRows(Filter(Deliveries, Date = Today(), Route = ThisItem.id, Delivered = true))) & " of " & Text(CountRows(Filter(Deliveries, Date = Today(), Route = ThisItem.id))) & " drops done today"`, { Size: '=12', Color: C.muted }),
  ]))
  const gy = y + 170, gh = H - gy - 20
  k.push(rect('RoList', X0, gy, CW, gh))
  k.push(label('RoListTitle', X0 + 20, gy + 14, 600, 24, '="Stops on " & Coalesce(varRoute.Route, "the chosen route")', { Size: '=15', FontWeight: '=FontWeight.Semibold' }))
  const iw = (CW - 40 - 16) / 2
  k.push(node('RoStopsList', 'Gallery', { ...geo(X0 + 20, gy + 50, CW - 40, gh - 60), Items: '=Sort(Filter(Customers, Route = Coalesce(varRoute.id, "-")), StopNo, SortOrder.Ascending)', Layout: '="Grid"', Columns: '=2', TemplateWidth: `=${Math.floor(iw)}`, TemplateHeight: '=52', Gap: '=8', ShowScrollbar: '=false', Selectable: '=false' }, [
    rect('RoStopBg', 0, 0, iw, 52, { Fill: C.page, BorderWidth: '=0', Radius: '=10' }),
    rect('RoStopDot', 12, 12, 28, 28, { Fill: C.white, BorderColor: C.line, BorderWidth: '=1', Radius: '=14' }),
    label('RoStopNo', 12, 14, 28, 24, '=Text(ThisItem.StopNo)', { Size: '=12', FontWeight: '=FontWeight.Semibold', Align: '=Align.Center' }),
    label('RoStopName', 52, 6, iw - 70, 22, '=ThisItem.Name', { Size: '=14', FontWeight: '=FontWeight.Semibold' }),
    label('RoStopFlat', 52, 28, iw - 70, 18, '=ThisItem.Flat', { Size: '=12', Color: C.muted }),
  ]))
  return screen('RoutesScreen', k, { OnVisible: '=If(IsBlank(varRoute), Set(varRoute, First(Routes)))' })
}

export function appDef() {
  return {
    formatVersion: 2, name: APP.name, width: W, height: H, scaleMode: 'responsive', theme: { mode: 'light' },
    dataSources: TABLES.map((t) => t.name),
    appProps: { OnStart: '=ClearCollect(colProducts, Products); ClearCollect(colCounts, DropColumns(AddColumns(GroupBy(Filter(Subscriptions, Status = "Active"), "Product", "Rows"), "Active", CountRows(Rows)), "Rows")); ClearCollect(colByProduct, ForAll(colCounts, With({pid: ThisRecord.Product, n: ThisRecord.Active}, {Name: LookUp(colProducts, id = pid).Product, Active: n}))); Set(varRoute, LookUp(Routes, Route = "R1 Lake side")); Set(varCust, First(Sort(Customers, Name, SortOrder.Ascending))); Set(varSub, First(Subscriptions)); Set(varBill, First(Bills)); Set(varPauseOpen, false); Set(varPayOpen, false); Set(varBillMonth, EDate(Date(Year(Today()), Month(Today()), 1), -1))' },
    screens: [today(), customers(), products(), billing(), routes()],
  }
}

/* ------------------------------------------------------------------ automations and a dashboard */

const todayIsOn = (s) => `Or(${s}.Schedule = "Daily", And(${s}.Schedule = "Weekdays", Weekday(Today()) <> 1), And(${s}.Schedule = "Sundays", Weekday(Today()) = 1), And(${s}.Schedule = "Alternate days", Mod(Int(Value(Today()) / 86400000), 2) = 0))`

export const FLOWS = [
  { name: 'Morning deliveries', description: 'Every day at 04:30: a delivery row for each active subscription due today and not on a pause.', runAs: 'owner', enabled: true,
    trigger: { type: 'schedule', cron: '30 4 * * *', timeZone: 'Asia/Kolkata' },
    steps: [
      { id: 'm1', name: 'Active', kind: 'data.list', table: 'Subscriptions', filter: 'Status = "Active"', top: 2000 },
      { id: 'm2', name: 'EachSubscription', kind: 'forEach', items: 'Steps.Active.Output', as: 'S', steps: [
        { id: 'm3', name: 'DueToday', kind: 'condition', if: `${todayIsOn('S')} && IsBlank(LookUp(Pauses, Subscription = S.id && FromDate <= Today() && ToDate >= Today()))`, then: [
          { id: 'm4', name: 'AddDelivery', kind: 'data.create', table: 'Deliveries', values: { Date: 'Today()', Customer: 'S.Customer', Product: 'S.Product', Subscription: 'S.id', Route: 'LookUp(Customers, id = S.Customer).Route', StopNo: 'LookUp(Customers, id = S.Customer).StopNo', Quantity: 'S.Quantity', Amount: 'S.Quantity * LookUp(Products, id = S.Product).Price', Delivered: 'false' } },
        ], else: [] },
      ] },
    ] },
  { name: 'Pause ends', description: 'Every day at 04:00: paused subscriptions whose pause ended yesterday become active again.', runAs: 'owner', enabled: true,
    trigger: { type: 'schedule', cron: '0 4 * * *', timeZone: 'Asia/Kolkata' },
    steps: [
      { id: 'p1', name: 'Ended', kind: 'data.list', table: 'Pauses', filter: 'ToDate = DateAdd(Today(), -1, "Days")', top: 500 },
      { id: 'p2', name: 'EachPause', kind: 'forEach', items: 'Steps.Ended.Output', as: 'P', steps: [
        { id: 'p3', name: 'Resume', kind: 'data.update', table: 'Subscriptions', rowId: 'P.Subscription', values: { Status: '"Active"' } },
      ] },
    ] },
  { name: 'Monthly bills', description: 'On the 1st at 07:00: one bill per customer for last month, from what was delivered.', runAs: 'owner', enabled: true,
    trigger: { type: 'schedule', cron: '0 7 1 * *', timeZone: 'Asia/Kolkata' },
    steps: [
      { id: 'b1', name: 'Households', kind: 'data.list', table: 'Customers', filter: 'Status <> "Left"', top: 2000 },
      { id: 'b2', name: 'EachCustomer', kind: 'forEach', items: 'Steps.Households.Output', as: 'C', steps: [
        { id: 'b3', name: 'AddBill', kind: 'data.create', table: 'Bills', values: { Customer: 'C.id', Month: 'EDate(Date(Year(Today()), Month(Today()), 1), -1)', Amount: 'Sum(Filter(Deliveries, Customer = C.id, Delivered = true, Date >= EDate(Date(Year(Today()), Month(Today()), 1), -1), Date < Date(Year(Today()), Month(Today()), 1)), Amount)', Paid: '0', Status: '"Open"' } },
      ] },
    ] },
  { name: 'Unpaid bill reminder', description: 'On the 10th: a notice listing the bills still open.', runAs: 'owner', enabled: true,
    trigger: { type: 'schedule', cron: '0 10 10 * *', timeZone: 'Asia/Kolkata' },
    steps: [
      { id: 'r1', name: 'Open', kind: 'data.list', table: 'Bills', filter: 'Status <> "Paid"', top: 500 },
      { id: 'r2', name: 'Tell', kind: 'notify', to: 'First(Steps.Open.Output).owner', title: '"Bills to collect"', body: 'Text(CountRows(Steps.Open.Output)) & " bills are still open"', channels: ['inApp'] },
    ] },
]

export const DASHBOARD = { name: 'Daily Rounds at a glance', def: { version: 1, title: 'Daily Rounds at a glance', range: 'all', tiles: [
  { id: 't1', title: 'Delivered value', kind: 'kpi', layout: { x: 0, y: 0, w: 3, h: 2 }, query: { table: 'Deliveries', filter: { col: 'Delivered', op: 'eq', value: true }, measures: [{ id: 'v', fn: 'sum', col: 'Amount' }] }, visual: { kpi: { measure: 'v' } } },
  { id: 't2', title: 'Bills open', kind: 'kpi', layout: { x: 3, y: 0, w: 3, h: 2 }, query: { table: 'Bills', measures: [{ id: 'n', fn: 'count' }] }, visual: { kpi: { measure: 'n' } } },
  { id: 't3', title: 'Subscriptions by schedule', kind: 'donut', layout: { x: 6, y: 0, w: 6, h: 4 }, query: { table: 'Subscriptions', groupBy: ['Schedule'], measures: [{ id: 'n', fn: 'count' }] }, visual: { category: 'Schedule', series: [{ key: 'n' }] } },
  { id: 't4', title: 'Value delivered by day', kind: 'area', layout: { x: 0, y: 2, w: 6, h: 4 }, query: { table: 'Deliveries', filter: { col: 'Delivered', op: 'eq', value: true }, bucket: { col: 'Date', unit: 'day' }, measures: [{ id: 'v', fn: 'sum', col: 'Amount' }] }, visual: { category: '__bucket', series: [{ key: 'v' }] } },
] } }

export const META = { key: 'subscriptions', name: APP.name, tables: TABLES, seed, appDef, flows: FLOWS, dashboard: DASHBOARD }
