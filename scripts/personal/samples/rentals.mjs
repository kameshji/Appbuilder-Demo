/**
 * Sample app "Rentals" (docs/plan/sample-rentals.md): its tables, made-up rows, the designed canvas app, the
 * automations and a dashboard. Every name, phone number and address here is made up. DEVELOPER TOOL.
 */
import { C, TONE, W, H, RAIL, TOP, q, geo, node, rect, label, icon, button, chip, chrome, stat, money, screen } from './kit.mjs'
import { rng } from './lib.mjs'

const choice = (displayName, name, choices) => ({ displayName, name, type: 'choice', choices })
const col = (displayName, name, type, extra = {}) => ({ displayName, name, type, ...extra })
const look = (displayName, name, lookupTable) => ({ displayName, name, type: 'lookup', lookupTable })

export const TABLES = [
  { name: 'Properties', displayName: 'Properties', description: 'Buildings and houses you let.', columns: [
    col('Name', 'Name', 'text'), col('Address', 'Address', 'text'), col('City', 'City', 'text'),
    choice('Kind', 'Kind', ['Apartment block', 'House', 'Shops']), col('Year built', 'YearBuilt', 'number')] },
  { name: 'Units', displayName: 'Units', description: 'Flats, houses and shops that are let one by one.', columns: [
    col('Unit', 'Unit', 'text'), look('Property', 'Property', 'Properties'), col('Floor', 'Floor', 'number'),
    col('Bedrooms', 'Bedrooms', 'number'), col('Area (sq ft)', 'AreaSqFt', 'number'), col('Monthly rent', 'MonthlyRent', 'currency'),
    choice('Status', 'Status', ['Let', 'Vacant', 'Under repair'])] },
  { name: 'Tenants', displayName: 'Tenants', description: 'People who rent a unit.', columns: [
    col('Full name', 'FullName', 'text'), col('Phone', 'Phone', 'phone'), col('E-mail', 'Email', 'email'),
    col('Occupation', 'Occupation', 'text'), col('ID checked', 'IdChecked', 'boolean'), col('Moved in', 'MovedIn', 'date')] },
  { name: 'Leases', displayName: 'Leases', description: 'Who rents which unit, from when to when, for how much.', columns: [
    col('Lease no', 'LeaseNo', 'autonumber', { prefix: 'L-' }), look('Unit', 'Unit', 'Units'), look('Tenant', 'Tenant', 'Tenants'),
    col('Starts', 'Starts', 'date'), col('Ends', 'Ends', 'date'), col('Monthly rent', 'MonthlyRent', 'currency'),
    col('Deposit', 'Deposit', 'currency'), col('Due day', 'DueDay', 'number'), choice('Status', 'Status', ['Active', 'Notice given', 'Ended'])] },
  { name: 'Rent', displayName: 'Rent', description: 'One row per lease per month: what is due and what was paid.', columns: [
    look('Lease', 'Lease', 'Leases'), look('Tenant', 'Tenant', 'Tenants'), look('Unit', 'Unit', 'Units'),
    col('Month', 'Month', 'date'), col('Due on', 'DueOn', 'date'), col('Amount due', 'AmountDue', 'currency'),
    col('Amount paid', 'AmountPaid', 'currency'), col('Paid on', 'PaidOn', 'date'),
    choice('Method', 'Method', ['UPI', 'Cash', 'Bank transfer', 'Cheque']), choice('Status', 'Status', ['Due', 'Paid', 'Part paid', 'Late'])] },
  { name: 'Repairs', displayName: 'Repairs', description: 'Maintenance requests from tenants, until they are done.', columns: [
    col('Issue', 'Issue', 'text'), look('Unit', 'Unit', 'Units'), col('Reported on', 'ReportedOn', 'date'),
    choice('Category', 'Category', ['Plumbing', 'Electrical', 'Paint', 'Appliance', 'Other']),
    choice('Priority', 'Priority', ['Low', 'Normal', 'Urgent']), col('Vendor', 'Vendor', 'text'), col('Cost', 'Cost', 'currency'),
    choice('Status', 'Status', ['Open', 'In progress', 'Done'])] },
]

const iso = (d) => d.toISOString().slice(0, 10)
const day = (y, m, d) => new Date(Date.UTC(y, m - 1, d))

/** Made-up rows. `insert(table, values) -> id` writes one row and answers its id. */
export async function seed(insert, today = day(2026, 12, 5)) {
  const r = rng(20261205)
  const props = [
    { Name: 'Kadamb Residency', Address: '12 Kadamb Marg, Navnagar', City: 'Navnagar', Kind: 'Apartment block', YearBuilt: 2014, floors: 3, perFloor: 3 },
    { Name: 'Lakeview Towers', Address: '4 Jheel Road, Navnagar', City: 'Navnagar', Kind: 'Apartment block', YearBuilt: 2019, floors: 3, perFloor: 2 },
    { Name: 'Gulmohar House', Address: '27 Gulmohar Lane, Sitapur Vihar', City: 'Sitapur Vihar', Kind: 'House', YearBuilt: 2008, floors: 1, perFloor: 1 },
    { Name: 'Neem Court', Address: '9 Neem Chowk, Sitapur Vihar', City: 'Sitapur Vihar', Kind: 'Apartment block', YearBuilt: 2011, floors: 2, perFloor: 2 },
    { Name: 'Market Square Shops', Address: '1 Bazaar Street, Navnagar', City: 'Navnagar', Kind: 'Shops', YearBuilt: 2016, floors: 1, perFloor: 3 },
  ]
  const units = []
  for (const p of props) {
    const { floors, perFloor, ...values } = p
    p.id = await insert('Properties', values)
    for (let f = 1; f <= floors; f++) for (let k = 1; k <= perFloor; k++) {
      const shop = p.Kind === 'Shops', house = p.Kind === 'House'
      const code = house ? 'Whole house' : shop ? `Shop ${k}` : `${String.fromCharCode(64 + f)}-${f}0${k}`
      const beds = shop ? 0 : house ? 3 : r.pick([1, 2, 2, 3])
      const area = shop ? r.int(18, 32) * 10 : house ? 1650 : 450 + beds * 250 + r.int(0, 8) * 10
      const rent = Math.round((shop ? area * 75 : area * 14 + (p.Name === 'Lakeview Towers' ? 3000 : 0)) / 500) * 500
      units.push({ prop: p, Unit: code, Floor: shop || house ? 0 : f, Bedrooms: beds, AreaSqFt: area, MonthlyRent: rent })
    }
  }
  // 21 units: 17 let, 3 vacant, 1 under repair
  const vacant = new Set([4, 11, 19]), repair = new Set([8])
  for (const [i, u] of units.entries()) {
    u.Status = vacant.has(i) ? 'Vacant' : repair.has(i) ? 'Under repair' : 'Let'
    u.id = await insert('Units', { Unit: u.Unit, Property: u.prop.id, Floor: u.Floor, Bedrooms: u.Bedrooms, AreaSqFt: u.AreaSqFt, MonthlyRent: u.MonthlyRent, Status: u.Status })
  }
  const first = ['Aarav', 'Diya', 'Kabir', 'Ira', 'Vivaan', 'Anaya', 'Reyansh', 'Myra', 'Arjun', 'Sara', 'Ishaan', 'Kiara', 'Dhruv', 'Aadhya', 'Rohan', 'Tara', 'Neel', 'Zoya']
  const last = ['Sharma', 'Iyer', 'Khanna', 'Bose', 'Rao', 'Malik', 'Desai', 'Pillai', 'Chawla', 'Menon', 'Saxena', 'Kulkarni', 'Batra', 'Nair', 'Ghosh', 'Shetty', 'Arora', 'Bhat']
  const jobs = ['Teacher', 'Software engineer', 'Nurse', 'Accountant', 'Shop owner', 'Designer', 'Bank clerk', 'Doctor', 'Student', 'Chef', 'Pharmacist', 'Architect']
  const let_ = units.filter((u) => u.Status === 'Let')
  const leases = []
  for (const [i, u] of let_.entries()) {
    const shop = u.prop.Kind === 'Shops'
    const name = shop ? ['Corner Tea Stall', 'Neat Stitch Tailors', 'Green Leaf Chemist'][i % 3] : `${first[i]} ${last[i]}`
    const sm = 1 + ((i * 5) % 12), start = shop ? day(2024, sm, 1) : day(sm > 6 ? 2025 : 2026, sm, 1)
    const t = { FullName: name, Phone: `90000 ${String(10000 + i * 731).slice(0, 5)}`, Email: `${name.split(' ')[0].toLowerCase()}.${i}@example.test`, Occupation: shop ? 'Business' : jobs[i % jobs.length], IdChecked: i % 7 !== 3, MovedIn: iso(start) }
    t.id = await insert('Tenants', t)
    const ends = new Date(start); ends.setUTCMonth(ends.getUTCMonth() + (shop ? 60 : 23)); ends.setUTCDate(0)
    // some leases end soon, so the "ends within 60 days" badge has something to show
    if (i === 2 || i === 9) { ends.setTime(day(2027, i === 2 ? 1 : 2, i === 2 ? 15 : 3).getTime()) }
    const l = { Unit: u.id, Tenant: t.id, Starts: iso(start), Ends: iso(ends), MonthlyRent: u.MonthlyRent, Deposit: u.MonthlyRent * (shop ? 6 : 2), DueDay: r.pick([1, 5, 5, 7, 10]), Status: i === 9 ? 'Notice given' : 'Active' }
    l.id = await insert('Leases', l)
    leases.push({ ...l, unit: u, tenant: t })
  }
  // six months of rent: Jul..Dec 2026
  const methods = ['UPI', 'UPI', 'UPI', 'Bank transfer', 'Cash', 'Cheque']
  for (let m = 7; m <= 12; m++) {
    for (const [i, l] of leases.entries()) {
      const month = day(2026, m, 1), due = day(2026, m, l.DueDay)
      if (month < day(2026, 1, 1) || new Date(l.Starts) > month) continue
      const row = { Lease: l.id, Tenant: l.tenant.id, Unit: l.unit.id, Month: iso(month), DueOn: iso(due), AmountDue: l.MonthlyRent, AmountPaid: 0, Status: 'Due' }
      const late = (m === 11 && (i === 4 || i === 12)) || (m === 12 && i === 4)
      const part = m === 10 && i === 7
      if (m < 12 || due < today) {
        if (late && due < today) { row.Status = 'Late' }
        else if (part) { row.AmountPaid = Math.round(l.MonthlyRent / 2); row.Status = 'Part paid'; row.PaidOn = iso(day(2026, m, l.DueDay + 2)); row.Method = 'Cash' }
        else if (!(m === 12 && i % 4 === 1)) { row.AmountPaid = l.MonthlyRent; row.Status = 'Paid'; row.PaidOn = iso(day(2026, m, Math.max(1, l.DueDay - r.int(0, 3)))); row.Method = r.pick(methods) }
        else if (due < today) row.Status = 'Late'
      }
      await insert('Rent', row)
    }
  }
  // SAMPLE_UNTIL=YYYY-MM-DD (the webinar copy): the months after December as rent still due, so "this month" has rows
  // after the year turns even without the monthly automation
  const until = process.env.SAMPLE_UNTIL ? new Date(`${process.env.SAMPLE_UNTIL}T00:00:00Z`) : null
  for (let k = 1; until && day(2026, 12 + k, 1) <= until; k++) {
    const month = day(2026, 12 + k, 1)
    for (const l of leases) {
      if (new Date(l.Ends) < month) continue
      const due = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), l.DueDay))
      await insert('Rent', { Lease: l.id, Tenant: l.tenant.id, Unit: l.unit.id, Month: iso(month), DueOn: iso(due), AmountDue: l.MonthlyRent, AmountPaid: 0, Status: 'Due' })
    }
  }
  const issues = [
    ['Kitchen tap leaking', 'Plumbing', 'Normal', 'Done', 'Sahu Plumbing', 850],
    ['No power in bedroom sockets', 'Electrical', 'Urgent', 'In progress', 'Bright Electricals', 0],
    ['Damp patch on living room wall', 'Paint', 'Low', 'Open', '', 0],
    ['Geyser not heating', 'Appliance', 'Urgent', 'Open', '', 0],
    ['Bathroom drain blocked', 'Plumbing', 'Normal', 'In progress', 'Sahu Plumbing', 0],
    ['Main door lock stiff', 'Other', 'Low', 'Done', 'Key Point', 300],
    ['Ceiling fan wobbles', 'Electrical', 'Normal', 'Done', 'Bright Electricals', 450],
    ['Repaint after move-out', 'Paint', 'Normal', 'In progress', 'Colour Craft', 0],
    ['Water tank overflow', 'Plumbing', 'Urgent', 'Done', 'Sahu Plumbing', 1200],
    ['AC remote missing', 'Appliance', 'Low', 'Open', '', 0],
    ['Shutter jammed', 'Other', 'Normal', 'Open', '', 0],
    ['Balcony light flickers', 'Electrical', 'Low', 'Done', 'Bright Electricals', 200],
    ['Washing machine inlet leak', 'Plumbing', 'Normal', 'Open', '', 0],
    ['Window glass cracked', 'Other', 'Normal', 'Done', 'Glass House', 1600],
  ]
  for (const [i, [Issue, Category, Priority, Status, Vendor, Cost]] of issues.entries()) {
    const u = i === 7 ? units[8] : let_[(i * 5) % let_.length]
    await insert('Repairs', { Issue, Unit: u.id, ReportedOn: iso(day(2026, 11 + (i > 8 ? 1 : 0), i > 8 ? i - 7 : 6 + i * 2)), Category, Priority, Vendor, Cost, Status })
  }
}

/* ------------------------------------------------------------------ the app */

const APP = { name: 'Rentals', icon: 'Building2', foot: 'Sample data · made up' }
const NAV = [
  { screen: 'Overview', label: 'Overview', icon: 'LayoutDashboard' },
  { screen: 'PropertiesScreen', label: 'Properties', icon: 'Building2' },
  { screen: 'TenantsScreen', label: 'Tenants', icon: 'Users' },
  { screen: 'RentScreen', label: 'Rent', icon: 'IndianRupee' },
  { screen: 'RepairsScreen', label: 'Repairs', icon: 'Wrench' },
]
const X0 = RAIL + 28, CW = W - RAIL - 56
const thisMonth = 'Date(Year(Today()), Month(Today()), 1)'
const RENT_TONES = [['Paid', 'green'], ['Due', 'blue'], ['Part paid', 'amber'], ['Late', 'red']]
const UNIT_TONES = [['Let', 'green'], ['Vacant', 'grey'], ['Under repair', 'amber']]
const PRIO_TONES = [['Urgent', 'red'], ['Normal', 'blue'], ['Low', 'grey']]

function overview() {
  const k = chrome('Ov', APP, NAV, 'Overview', 'Overview', `="Today, " & Text(Today(), "dddd d mmmm yyyy")`)
  const y = TOP + 24, sw = (CW - 3 * 16) / 4
  k.push(...stat('OvLet', X0, y, sw, 118, 'Units let', 'KeyRound', `=Text(CountRows(Filter(Units, Status = "Let"))) & " of " & Text(CountRows(Units))`, `="Occupancy " & Text(100 * CountRows(Filter(Units, Status = "Let")) / CountRows(Units), "0") & "%"`))
  k.push(...stat('OvVacant', X0 + (sw + 16), y, sw, 118, 'Vacant', 'DoorOpen', `=Text(CountRows(Filter(Units, Status = "Vacant")))`, `=Text(CountRows(Filter(Units, Status = "Under repair"))) & " under repair"`))
  k.push(...stat('OvCollected', X0 + 2 * (sw + 16), y, sw, 118, 'Collected this month', 'Wallet', `=${money(`Sum(Filter(Rent, Month = ${thisMonth}), AmountPaid)`)}`, `="of " & ${money(`Sum(Filter(Rent, Month = ${thisMonth}), AmountDue)`)} & " due"`))
  k.push(...stat('OvRepairs', X0 + 3 * (sw + 16), y, sw, 118, 'Open repairs', 'Wrench', `=Text(CountRows(Filter(Repairs, Status <> "Done")))`, `=Text(CountRows(Filter(Repairs, Status <> "Done", Priority = "Urgent"))) & " urgent"`))
  const y2 = y + 118 + 20, cw = Math.round(CW * 0.58), lw = CW - cw - 16, ch = H - y2 - 24
  k.push(rect('OvChartCard', X0, y2, cw, ch))
  k.push(label('OvChartTitle', X0 + 20, y2 + 14, cw - 40, 24, '="Rent due and collected, last six months"', { Size: '=15', FontWeight: '=FontWeight.Semibold' }))
  k.push(node('OvChart', 'Chart', { ...geo(X0 + 12, y2 + 46, cw - 24, ch - 58), Type: '=ChartType.Bar', CategoryField: '="Label"', ValueFields: '="Due, Collected"', ShowLegend: '=true', ShowGrid: '=true',
    Items: '=colRentMonths' }))
  const lx = X0 + cw + 16
  k.push(rect('OvDueCard', lx, y2, lw, ch))
  k.push(label('OvDueTitle', lx + 20, y2 + 14, lw - 40, 24, '="Waiting for rent"', { Size: '=15', FontWeight: '=FontWeight.Semibold' }))
  k.push(label('OvDueCount', lx + lw - 120, y2 + 14, 100, 24, `=Text(CountRows(Filter(Rent, Status <> "Paid", Month <= ${thisMonth}))) & " open"`, { Size: '=13', Color: C.muted, Align: '=Align.Right' }))
  k.push(node('OvDueList', 'Gallery', { ...geo(lx + 8, y2 + 48, lw - 16, ch - 56), Items: `=Sort(Filter(Rent, Status <> "Paid", Month <= ${thisMonth}), DueOn, SortOrder.Ascending)`, TemplateHeight: '=56', Gap: '=0', ShowScrollbar: '=false', Selectable: '=false' }, [
    node('OvDueAvatar', 'Avatar', { ...geo(12, 10, 36, 36), Name: '=ThisItem.Tenant.FullName', Size: '=36' }),
    label('OvDueName', 58, 6, lw - 230, 22, '=ThisItem.Tenant.FullName', { Size: '=14', FontWeight: '=FontWeight.Semibold' }),
    label('OvDueWhere', 58, 28, lw - 230, 20, `=ThisItem.Unit.Unit & " · due " & Text(ThisItem.DueOn, "d mmm")`, { Size: '=12', Color: C.muted }),
    label('OvDueAmount', lw - 168, 6, 140, 22, `=${money('ThisItem.AmountDue - ThisItem.AmountPaid')}`, { Size: '=14', FontWeight: '=FontWeight.Semibold', Align: '=Align.Right' }),
    chip('OvDueChip', lw - 108, 30, 80, 'ThisItem.Status', RENT_TONES, { Size: '=11', Height: '=20' }),
    rect('OvDueLine', 12, 55, lw - 40, 1, { Fill: C.line, BorderWidth: '=0', Radius: '=0' }),
  ]))
  return screen('Overview', k, { OnVisible: `=ClearCollect(colRentMonths, Sort(AddColumns(DropColumns(AddColumns(GroupBy(Filter(Rent, Month >= EDate(${thisMonth}, -5), Month <= ${thisMonth}), "Month", "Rows"), "Due", Sum(Rows, AmountDue), "Collected", Sum(Rows, AmountPaid)), "Rows"), "Label", Text(Month, "mmm")), Month, SortOrder.Ascending))` })
}

function properties() {
  const k = chrome('Pr', APP, NAV, 'PropertiesScreen', 'Properties', `=Text(CountRows(Properties)) & " properties · " & Text(CountRows(Units)) & " units"`)
  const y = TOP + 24, lw = 400, h = H - y - 24
  k.push(node('PrList', 'Gallery', { ...geo(X0, y, lw, h), Items: '=Properties', TemplateHeight: '=112', Gap: '=12', ShowScrollbar: '=false',
    OnSelect: '=Set(varProperty, PrList.Selected)' }, [
    rect('PrCard', 0, 0, lw, 112, { BorderColor: `=If(ThisItem.id = varProperty.id, ${C.brand.slice(1)}, ${C.line.slice(1)})`, BorderWidth: '=If(ThisItem.id = varProperty.id, 2, 1)' }),
    rect('PrThumb', 16, 16, 44, 44, { Fill: C.brandSoft, BorderWidth: '=0', Radius: '=10' }),
    icon('PrThumbIcon', 28, 28, 20, 'Building2', { Color: C.brand, Icon: '=Switch(ThisItem.Kind, "House", "House", "Shops", "Store", "Building2")' }),
    label('PrName', 72, 14, lw - 90, 24, '=ThisItem.Name', { Size: '=15', FontWeight: '=FontWeight.Semibold' }),
    label('PrAddr', 72, 38, lw - 90, 20, '=ThisItem.Address', { Size: '=12', Color: C.muted }),
    label('PrOcc', 16, 72, 220, 20, `=Text(CountRows(Filter(Units, Property = ThisItem.id, Status = "Let"))) & " of " & Text(CountRows(Filter(Units, Property = ThisItem.id))) & " units let"`, { Size: '=12', Color: C.muted }),
    node('PrBar', 'Progress', { ...geo(16, 94, lw - 32, 6), Value: '=100 * CountRows(Filter(Units, Property = ThisItem.id, Status = "Let")) / CountRows(Filter(Units, Property = ThisItem.id))', Max: '=100', ShowLabel: '=false', Color: C.brand, TrackColor: '=RGBA(238, 238, 240, 1)' }),
    chip('PrKind', lw - 136, 16, 120, 'ThisItem.Kind', [['Apartment block', 'blue'], ['House', 'green'], ['Shops', 'amber']], { Size: '=11' }),
  ]))
  const rx = X0 + lw + 20, rw = CW - lw - 20
  k.push(rect('PrPanel', rx, y, rw, h))
  k.push(label('PrPanelTitle', rx + 20, y + 16, rw - 200, 28, '=Coalesce(varProperty.Name, "Choose a property")', { Size: '=18', FontWeight: '=FontWeight.Semibold' }))
  k.push(label('PrPanelSub', rx + 20, y + 44, rw - 40, 20, `=If(IsBlank(varProperty), "Its units show here.", varProperty.Kind & " · built " & Text(varProperty.YearBuilt) & " · " & varProperty.City)`, { Size: '=13', Color: C.muted }))
  const tw = Math.floor((rw - 40 - 2 * 12) / 3)
  k.push(node('PrUnits', 'Gallery', { ...geo(rx + 20, y + 80, rw - 40, h - 96), Items: '=Filter(Units, Property = Coalesce(varProperty.id, "-"))', Layout: '="Grid"', Columns: '=3', TemplateHeight: '=128', TemplateWidth: `=${tw}`, Gap: '=12', ShowScrollbar: '=false', Selectable: '=false', EmptyText: '="No units"' }, [
    rect('PrUnitCard', 0, 0, tw, 128, { Fill: `=Switch(ThisItem.Status, "Let", RGBA(255,255,255,1), "Vacant", RGBA(250,250,250,1), RGBA(255,251,235,1))` }),
    label('PrUnitCode', 16, 12, tw - 32, 26, '=ThisItem.Unit', { Size: '=17', FontWeight: '=FontWeight.Semibold' }),
    label('PrUnitSize', 16, 40, tw - 32, 20, `=If(ThisItem.Bedrooms > 0, Text(ThisItem.Bedrooms) & " bed · ", "") & Text(ThisItem.AreaSqFt) & " sq ft"`, { Size: '=12', Color: C.muted }),
    label('PrUnitRent', 16, 62, tw - 32, 24, `=${money('ThisItem.MonthlyRent')} & " / month"`, { Size: '=14' }),
    chip('PrUnitStatus', 16, 94, 104, 'ThisItem.Status', UNIT_TONES, { Size: '=11' }),
  ]))
  return screen('PropertiesScreen', k, { OnVisible: '=If(IsBlank(varProperty), Set(varProperty, First(Properties)))' })
}

function tenants() {
  const k = chrome('Te', APP, NAV, 'TenantsScreen', 'Tenants', `=Text(CountRows(Filter(Leases, Status <> "Ended"))) & " people on a lease"`)
  const y = TOP + 24, lw = 470, h = H - y - 24
  k.push(node('TeFilter', 'SegmentedControl', { ...geo(X0, y, lw, 38), Items: '=["On a lease", "Ends soon", "Notice given"]', Default: '="On a lease"' }))
  const so = 'Ends, SortOrder.Ascending'
  k.push(node('TeList', 'Gallery', { ...geo(X0, y + 52, lw, h - 52), Items: `=Switch(TeFilter.SelectedText, "Ends soon", Sort(Filter(Leases, Status = "Active", Ends <= DateAdd(Today(), 60, "Days")), ${so}), "Notice given", Sort(Filter(Leases, Status = "Notice given"), ${so}), Sort(Filter(Leases, Status <> "Ended"), ${so}))`, TemplateHeight: '=76', Gap: '=8', ShowScrollbar: '=false', OnSelect: '=Set(varLease, TeList.Selected)' }, [
    rect('TeCard', 0, 0, lw, 76, { BorderColor: `=If(ThisItem.id = varLease.id, ${C.brand.slice(1)}, ${C.line.slice(1)})`, BorderWidth: '=If(ThisItem.id = varLease.id, 2, 1)' }),
    node('TeAvatar', 'Avatar', { ...geo(16, 18, 40, 40), Name: '=ThisItem.Tenant.FullName', Size: '=40' }),
    label('TeName', 68, 14, lw - 200, 24, '=ThisItem.Tenant.FullName', { Size: '=15', FontWeight: '=FontWeight.Semibold' }),
    label('TeUnit', 68, 40, lw - 200, 20, `=ThisItem.Unit.Unit & " · until " & Text(ThisItem.Ends, "d mmm yyyy")`, { Size: '=12', Color: C.muted }),
    label('TeRent', lw - 136, 14, 120, 24, `=${money('ThisItem.MonthlyRent')}`, { Size: '=14', Align: '=Align.Right' }),
    chip('TeEnds', lw - 136, 42, 120, 'If(ThisItem.Status = "Notice given", "Notice given", DateDiff(Today(), ThisItem.Ends) <= 60, "Ends soon", "Active")', [['Ends soon', 'amber'], ['Notice given', 'red'], ['Active', 'green']], { Size: '=11', Height: '=22' }),
  ]))
  const rx = X0 + lw + 20, rw = CW - lw - 20
  k.push(rect('TePanel', rx, y, rw, h))
  k.push(node('TeBigAvatar', 'Avatar', { ...geo(rx + 24, y + 24, 64, 64), Name: '=Coalesce(LookUp(Tenants, id = varLease.Tenant).FullName, "?")', Size: '=64' }))
  k.push(label('TePName', rx + 104, y + 26, rw - 130, 30, '=Coalesce(LookUp(Tenants, id = varLease.Tenant).FullName, "Choose a tenant")', { Size: '=20', FontWeight: '=FontWeight.Semibold' }))
  k.push(label('TePUnit', rx + 104, y + 58, rw - 130, 22, `=If(IsBlank(varLease), "", LookUp(Units, id = varLease.Unit).Unit & " · lease " & varLease.LeaseNo & " · " & LookUp(Tenants, id = varLease.Tenant).Phone)`, { Size: '=13', Color: C.muted }))
  const facts = [['Starts', 'Text(varLease.Starts, "d mmm yyyy")'], ['Ends', 'Text(varLease.Ends, "d mmm yyyy")'], ['Rent', money('varLease.MonthlyRent')], ['Deposit', money('varLease.Deposit')]]
  const fw = (rw - 48) / 4
  facts.forEach(([t, fx], i) => {
    k.push(label(`TeFactL${i}`, rx + 24 + i * fw, y + 108, fw - 8, 20, `=${q(t)}`, { Size: '=12', Color: C.muted }))
    k.push(label(`TeFactV${i}`, rx + 24 + i * fw, y + 128, fw - 8, 26, `=If(IsBlank(varLease), "-", ${fx})`, { Size: '=16', FontWeight: '=FontWeight.Semibold' }))
  })
  k.push(rect('TePLine', rx + 24, y + 172, rw - 48, 1, { Fill: C.line, BorderWidth: '=0', Radius: '=0' }))
  k.push(label('TeHistTitle', rx + 24, y + 186, rw - 48, 24, '="Rent history"', { Size: '=15', FontWeight: '=FontWeight.Semibold' }))
  k.push(node('TeHistory', 'Gallery', { ...geo(rx + 16, y + 216, rw - 32, h - 232), Items: `=Sort(Filter(Rent, Lease = Coalesce(varLease.id, "-"), Month <= ${thisMonth}), Month, SortOrder.Descending)`, TemplateHeight: '=44', Gap: '=0', ShowScrollbar: '=false', Selectable: '=false' }, [
    label('TeHMonth', 8, 10, 160, 24, '=Text(ThisItem.Month, "mmmm yyyy")', { Size: '=14' }),
    label('TeHPaid', 180, 10, 220, 24, `=If(ThisItem.AmountPaid > 0, ${money('ThisItem.AmountPaid')} & " on " & Text(ThisItem.PaidOn, "d mmm"), "Not paid yet")`, { Size: '=13', Color: C.muted }),
    chip('TeHStatus', rw - 140, 10, 96, 'ThisItem.Status', RENT_TONES, { Size: '=11' }),
    rect('TeHLine', 8, 43, rw - 48, 1, { Fill: C.line, BorderWidth: '=0', Radius: '=0' }),
  ]))
  return screen('TenantsScreen', k, { OnVisible: '=If(IsBlank(varLease), Set(varLease, First(Sort(Filter(Leases, Status <> "Ended"), Ends, SortOrder.Ascending))))' })
}

function rent() {
  const k = chrome('Re', APP, NAV, 'RentScreen', 'Rent', `="This month: " & ${money(`Sum(Filter(Rent, Month = ${thisMonth}), AmountPaid)`)} & " collected of " & ${money(`Sum(Filter(Rent, Month = ${thisMonth}), AmountDue)`)}`)
  const y = TOP + 20
  k.push(node('ReFilter', 'SegmentedControl', { ...geo(X0, y, 420, 38), Items: '=["Waiting", "Late", "Paid", "All"]', Default: '="Waiting"' }))
  const so = 'DueOn, SortOrder.Descending'
  const items = `=Switch(ReFilter.SelectedText, "Late", Sort(Filter(Rent, Status = "Late"), ${so}), "Paid", Sort(Filter(Rent, Status = "Paid"), ${so}), "All", Sort(Filter(Rent, Month <= ${thisMonth}), ${so}), Sort(Filter(Rent, Status <> "Paid", Month <= ${thisMonth}), ${so}))`
  const gy = y + 54, gh = H - gy - 24
  // the column heads
  const cols = [['Tenant', 0], ['Unit', 280], ['Month', 400], ['Due', 540], ['Paid', 680], ['Status', 830]]
  k.push(rect('ReTable', X0, gy, CW, gh))
  cols.forEach(([t, x], i) => k.push(label(`ReHead${i}`, X0 + 20 + x, gy + 12, 130, 20, `=${q(t)}`, { Size: '=12', Color: C.muted, FontWeight: '=FontWeight.Semibold' })))
  k.push(rect('ReHeadLine', X0, gy + 42, CW, 1, { Fill: C.line, BorderWidth: '=0', Radius: '=0' }))
  k.push(node('ReList', 'Gallery', { ...geo(X0, gy + 44, CW, gh - 48), Items: items, TemplateHeight: '=56', Gap: '=0', ShowScrollbar: '=true', Selectable: '=false' }, [
    node('ReAvatar', 'Avatar', { ...geo(20, 12, 32, 32), Name: '=ThisItem.Tenant.FullName', Size: '=32' }),
    label('ReName', 62, 16, 230, 24, '=ThisItem.Tenant.FullName', { Size: '=14', FontWeight: '=FontWeight.Semibold' }),
    label('ReUnit', 300, 16, 130, 24, '=ThisItem.Unit.Unit', { Size: '=14' }),
    label('ReMonth', 420, 16, 130, 24, '=Text(ThisItem.Month, "mmm yyyy")', { Size: '=14' }),
    label('ReDue', 560, 16, 130, 24, `=${money('ThisItem.AmountDue')}`, { Size: '=14' }),
    label('RePaid', 700, 16, 130, 24, `=If(ThisItem.AmountPaid > 0, ${money('ThisItem.AmountPaid')}, "-")`, { Size: '=14', Color: '=If(ThisItem.AmountPaid > 0, RGBA(24,24,27,1), RGBA(161,161,170,1))' }),
    chip('ReStatus', 850, 16, 92, 'ThisItem.Status', RENT_TONES, { Size: '=11' }),
    button('RePay', CW - 150, 12, 124, 32, 'Record payment', 'Set(varPay, ThisItem); Set(varPayOpen, true)', { Style: '=ButtonStyle.Outline', Size: '=13', Visible: '=ThisItem.Status <> "Paid"' }),
    rect('ReLine', 20, 55, CW - 40, 1, { Fill: C.line, BorderWidth: '=0', Radius: '=0' }),
  ]))
  // the "Record payment" sheet
  const sw = 400, sx = W - sw
  const sheet = [
    rect('ReScrim', 0, 0, W, H, { Fill: '=RGBA(24, 24, 27, 0.28)', BorderWidth: '=0', Radius: '=0', Visible: '=varPayOpen' }),
    rect('ReSheet', sx, 0, sw, H, { Radius: '=0', Visible: '=varPayOpen' }),
    label('ReSheetTitle', sx + 28, 24, sw - 56, 30, '="Record payment"', { Size: '=20', FontWeight: '=FontWeight.Semibold', Visible: '=varPayOpen' }),
    label('ReSheetWho', sx + 28, 58, sw - 56, 22, `=varPay.Tenant.FullName & " · " & varPay.Unit.Unit & " · " & Text(varPay.Month, "mmmm")`, { Size: '=13', Color: C.muted, Visible: '=varPayOpen' }),
    label('ReAmtLabel', sx + 28, 104, sw - 56, 20, '="Amount received"', { Size: '=13', FontWeight: '=FontWeight.Semibold', Visible: '=varPayOpen' }),
    node('ReAmount', 'NumberInput', { ...geo(sx + 28, 128, sw - 56, 40), Default: '=varPay.AmountDue - varPay.AmountPaid', Visible: '=varPayOpen' }),
    label('ReMethodLabel', sx + 28, 184, sw - 56, 20, '="Paid by"', { Size: '=13', FontWeight: '=FontWeight.Semibold', Visible: '=varPayOpen' }),
    node('ReMethod', 'SegmentedControl', { ...geo(sx + 28, 208, sw - 56, 38), Items: '=["UPI", "Cash", "Bank transfer", "Cheque"]', Default: '="UPI"', Visible: '=varPayOpen' }),
    button('ReSave', sx + 28, H - 76, 160, 44, 'Save payment', `Patch(Rent, varPay, {AmountPaid: varPay.AmountPaid + ReAmount.Value, PaidOn: Today(), Method: ReMethod.SelectedText, Status: If(varPay.AmountPaid + ReAmount.Value >= varPay.AmountDue, "Paid", "Part paid")}); Set(varPayOpen, false); Notify("Payment saved", NotificationType.Success)`, { Visible: '=varPayOpen' }),
    button('ReCancel', sx + 200, H - 76, 120, 44, 'Cancel', 'Set(varPayOpen, false)', { Style: '=ButtonStyle.Ghost', Visible: '=varPayOpen' }),
  ]
  k.push(...sheet)
  return screen('RentScreen', k, { OnVisible: '=Set(varPayOpen, false)' })
}

function repairs() {
  const k = chrome('Rp', APP, NAV, 'RepairsScreen', 'Repairs', `=Text(CountRows(Filter(Repairs, Status <> "Done"))) & " open · " & ${money('Sum(Filter(Repairs, Status = "Done"), Cost)')} & " spent"`)
  k.push(button('RpNew', W - 28 - 140, 14, 140, 36, '+ New repair', 'Set(varNewOpen, true)'))
  const y = TOP + 20
  k.push(node('RpBoard', 'Kanban', { ...geo(X0, y, CW, H - y - 20), Items: '=Sort(Repairs, ReportedOn, SortOrder.Descending)',
    GroupField: '="Status"', Columns: '="Open, In progress, Done"', TitleField: '="Issue"', DescriptionField: '="Category"', TagField: '="Priority"', FooterField: '="Vendor"', ColumnWidth: '=330', AllowMove: '=true',
    OnMove: '=Patch(Repairs, LookUp(Repairs, id = RpBoard.MovedItem.id), {Status: RpBoard.MovedTo})' }))
  const sw = 420, sx = W - sw, v = '=varNewOpen'
  k.push(
    rect('RpScrim', 0, 0, W, H, { Fill: '=RGBA(24, 24, 27, 0.28)', BorderWidth: '=0', Radius: '=0', Visible: v }),
    rect('RpSheet', sx, 0, sw, H, { Radius: '=0', Visible: v }),
    label('RpSheetTitle', sx + 28, 24, sw - 56, 30, '="New repair"', { Size: '=20', FontWeight: '=FontWeight.Semibold', Visible: v }),
    label('RpPropLabel', sx + 28, 80, sw - 56, 20, '="Property"', { Size: '=13', FontWeight: '=FontWeight.Semibold', Visible: v }),
    node('RpProp', 'Dropdown', { ...geo(sx + 28, 104, sw - 56, 40), Items: '=AddColumns(Sort(Properties, Name, SortOrder.Ascending), "Value", Name)', Placeholder: '="Choose a building"', Visible: v }),
    label('RpUnitLabel', sx + 28, 160, sw - 56, 20, '="Unit"', { Size: '=13', FontWeight: '=FontWeight.Semibold', Visible: v }),
    node('RpUnit', 'Dropdown', { ...geo(sx + 28, 184, sw - 56, 40), Items: '=AddColumns(Sort(Filter(Units, Property = RpProp.Selected.id), Unit, SortOrder.Ascending), "Value", Unit)', Placeholder: '="Choose a unit"', Visible: v }),
    label('RpIssueLabel', sx + 28, 240, sw - 56, 20, '="What is wrong"', { Size: '=13', FontWeight: '=FontWeight.Semibold', Visible: v }),
    node('RpIssue', 'TextInput', { ...geo(sx + 28, 264, sw - 56, 40), Placeholder: '="e.g. Kitchen tap leaking"', Default: '=""', Visible: v }),
    label('RpCatLabel', sx + 28, 320, sw - 56, 20, '="Category"', { Size: '=13', FontWeight: '=FontWeight.Semibold', Visible: v }),
    node('RpCat', 'Dropdown', { ...geo(sx + 28, 344, sw - 56, 40), Items: '=["Plumbing", "Electrical", "Paint", "Appliance", "Other"]', Placeholder: '="Choose a category"', Visible: v }),
    label('RpPrioLabel', sx + 28, 400, sw - 56, 20, '="Priority"', { Size: '=13', FontWeight: '=FontWeight.Semibold', Visible: v }),
    node('RpPrio', 'SegmentedControl', { ...geo(sx + 28, 424, sw - 56, 38), Items: '=["Low", "Normal", "Urgent"]', Default: '="Normal"', Visible: v }),
    button('RpSave', sx + 28, H - 76, 150, 44, 'Add repair', `Patch(Repairs, Defaults(Repairs), {Issue: RpIssue.Value, Unit: RpUnit.Selected.id, ReportedOn: Today(), Category: RpCat.SelectedText, Priority: RpPrio.SelectedText, Status: "Open"}); Set(varNewOpen, false); Reset(RpIssue); Notify("Repair added", NotificationType.Success)`, { Visible: v }),
    button('RpCancel', sx + 190, H - 76, 120, 44, 'Cancel', 'Set(varNewOpen, false)', { Style: '=ButtonStyle.Ghost', Visible: v }),
  )
  return screen('RepairsScreen', k, { OnVisible: '=Set(varNewOpen, false)' })
}

export function appDef() {
  return {
    formatVersion: 2, name: APP.name, width: W, height: H, scaleMode: 'responsive', theme: { mode: 'light' },
    dataSources: TABLES.map((t) => t.name),
    appProps: { OnStart: `=ClearCollect(colRentMonths, Sort(AddColumns(DropColumns(AddColumns(GroupBy(Filter(Rent, Month >= EDate(${thisMonth}, -5), Month <= ${thisMonth}), "Month", "Rows"), "Due", Sum(Rows, AmountDue), "Collected", Sum(Rows, AmountPaid)), "Rows"), "Label", Text(Month, "mmm")), Month, SortOrder.Ascending)); Set(varProperty, First(Properties)); Set(varLease, First(Sort(Filter(Leases, Status <> "Ended"), Ends, SortOrder.Ascending))); Set(varPay, First(Rent)); Set(varPayOpen, false); Set(varNewOpen, false)` },
    screens: [overview(), properties(), tenants(), rent(), repairs()],
  }
}

/* ------------------------------------------------------------------ automations and a dashboard */

export const FLOWS = [
  { name: 'Monthly rent rows', description: 'On the 1st of each month: a Rent row for every active lease.', runAs: 'owner', enabled: true,
    trigger: { type: 'schedule', cron: '0 6 1 * *', timeZone: 'Asia/Kolkata' },
    steps: [
      { id: 'a1', name: 'ActiveLeases', kind: 'data.list', table: 'Leases', filter: 'Status = "Active"', top: 500 },
      { id: 'a2', name: 'EachLease', kind: 'forEach', items: 'Steps.ActiveLeases.Output', as: 'L', steps: [
        { id: 'a3', name: 'AddRent', kind: 'data.create', table: 'Rent', values: { Lease: 'L.id', Tenant: 'L.Tenant', Unit: 'L.Unit', Month: 'Date(Year(Today()), Month(Today()), 1)', DueOn: 'Date(Year(Today()), Month(Today()), L.DueDay)', AmountDue: 'L.MonthlyRent', AmountPaid: '0', Status: '"Due"' } },
      ] },
    ] },
  { name: 'Mark late rent', description: 'Every morning: rent still due after its due date becomes Late.', runAs: 'owner', enabled: true,
    trigger: { type: 'schedule', cron: '0 9 * * *', timeZone: 'Asia/Kolkata' },
    steps: [
      { id: 'b1', name: 'Overdue', kind: 'data.list', table: 'Rent', filter: 'Status = "Due" && DueOn < Today()', top: 500 },
      { id: 'b2', name: 'EachRow', kind: 'forEach', items: 'Steps.Overdue.Output', as: 'R', steps: [
        { id: 'b3', name: 'SetLate', kind: 'data.update', table: 'Rent', rowId: 'R.id', values: { Status: '"Late"' } },
      ] },
    ] },
  { name: 'Urgent repair notice', description: 'When an urgent repair is added: a notice to the owner.', runAs: 'owner', enabled: true,
    trigger: { type: 'table', table: 'Repairs', on: ['create'], condition: 'Trigger.Record.Priority = "Urgent"' },
    steps: [
      { id: 'c1', name: 'Tell', kind: 'notify', to: 'Trigger.Record.owner', title: '"Urgent repair"', body: 'Trigger.Record.Issue', channels: ['inApp'] },
    ] },
]

export const DASHBOARD = { name: 'Rentals at a glance', def: { version: 1, title: 'Rentals at a glance', range: 'all', tiles: [
  { id: 't1', title: 'Rent collected', kind: 'kpi', layout: { x: 0, y: 0, w: 3, h: 2 }, query: { table: 'Rent', measures: [{ id: 'paid', fn: 'sum', col: 'AmountPaid' }] }, visual: { kpi: { measure: 'paid' } } },
  { id: 't2', title: 'Rent due', kind: 'kpi', layout: { x: 3, y: 0, w: 3, h: 2 }, query: { table: 'Rent', measures: [{ id: 'due', fn: 'sum', col: 'AmountDue' }] }, visual: { kpi: { measure: 'due' } } },
  { id: 't3', title: 'Units by status', kind: 'donut', layout: { x: 6, y: 0, w: 6, h: 4 }, query: { table: 'Units', groupBy: ['Status'], measures: [{ id: 'n', fn: 'count' }] }, visual: { category: 'Status', series: [{ key: 'n' }] } },
  { id: 't4', title: 'Collected by month', kind: 'bar', layout: { x: 0, y: 2, w: 6, h: 4 }, query: { table: 'Rent', bucket: { col: 'Month', unit: 'month' }, measures: [{ id: 'paid', fn: 'sum', col: 'AmountPaid' }] }, visual: { category: '__bucket', series: [{ key: 'paid' }] } },
  { id: 't5', title: 'Repairs by category', kind: 'bar', layout: { x: 6, y: 4, w: 6, h: 4 }, query: { table: 'Repairs', groupBy: ['Category'], measures: [{ id: 'n', fn: 'count' }] }, visual: { category: 'Category', series: [{ key: 'n' }] } },
] } }

export const META = { key: 'rentals', name: APP.name, tables: TABLES, seed, appDef, flows: FLOWS, dashboard: DASHBOARD, tone: TONE, colours: C }
