/**
 * The "Admin Centre" solution (admin-centre/admin-centre.solution.yaml): the owner runs his licence server from his own
 * PA Studio. This file holds the parts as data (tables, the "Licence server" connection's custom actions, the flows,
 * the dashboard and the app) and builds them through the server API; admin-centre.integration.test.ts exports the
 * result as the package (ADMIN_CENTRE_WRITE=1) and proves that the shipped package imports and works.
 *
 * The remote API is POST /v1/owner of the licence server (gateway/site/app/licensing.php gl_command) with the owner
 * token in X-Ab-Owner-Token: the token is the connection's API key (a secret: it never travels in the package).
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

export const SOLUTION = { name: 'AdminCentre', displayName: 'Admin Centre', publisher: 'Pothipath', version: '1.0.0', description: 'Run the PA Studio licence server from a dashboard and buttons: numbers, licences, places, orders, messages and the audit log.' }
export const CONNECTION_NAME = 'Licence server'
export const FLOW_REFRESH_NOW = 'Refresh admin data now'
export const FLOW_REFRESH_SCHEDULE = 'Refresh admin data'
export const FLOW_COMMAND = 'Licence server command'
export const DASHBOARD_NAME = 'Licence server'
export const APP_NAME = 'Admin Centre'
export const PLANS = ['personal-free', 'personal-hero', 'personal-superhero']

/** the connection as shipped (the test points it at a local test gateway instead) */
export const SHIPPED_SETTINGS: Record<string, string> = {
  baseUrl: 'https://cloud.pothipath.com', authMode: 'apiKey', apiKeyIn: 'header', apiKeyName: 'X-Ab-Owner-Token', allowedHosts: 'cloud.pothipath.com', perMinute: '120', timeoutMs: '30000',
}

/* ------------------------------------------------------------------ tables */

type Col = { name: string; displayName: string; type: string }
const c = (name: string, displayName: string, type = 'text'): Col => ({ name, displayName, type })
const n = (name: string, displayName: string) => c(name, displayName, 'number')

export const TABLES: { name: string; displayName: string; description: string; columns: Col[] }[] = [
  { name: 'LicSummary', displayName: 'Summary', description: 'The licence server totals now (one row, replaced on every refresh).', columns: [
    c('RefreshedOn', 'Refreshed on', 'datetime'), n('Licences', 'Licences'), n('Signups', 'Sign-ups'), n('Orders', 'Orders'), n('Refunded', 'Refunded'),
    n('Active7d', 'Active installs (7 days)'), n('Active30d', 'Active installs (30 days)'), n('Messages', 'Messages'), c('Revenue', 'Revenue', 'decimal'), c('RevenueText', 'Revenue by currency'),
    n('FreeLeft', 'Free places left'), n('HeroLeft', 'Hero places left'), n('SuperHeroLeft', 'Super Hero places left'),
  ] },
  { name: 'LicDailyStats', displayName: 'Daily stats', description: 'One row per day (India time) for the last 30 days.', columns: [
    c('Day', 'Day', 'date'), n('Signups', 'Sign-ups'), n('Licences', 'Licences'), n('Orders', 'Orders'), c('Revenue', 'Revenue', 'decimal'), n('Refunds', 'Refunds'),
    n('ActiveInstalls', 'Active installs'), n('Checks', 'Licence checks'), n('Messages', 'Messages'),
  ] },
  { name: 'LicPlans', displayName: 'Plans', description: 'Licences by plan and state.', columns: [c('Plan', 'Plan'), c('State', 'State'), n('Count', 'Count')] },
  { name: 'LicPlaces', displayName: 'Places', description: 'Founding places per edition.', columns: [c('Edition', 'Edition'), n('Cap', 'Places'), n('Taken', 'Taken'), n('Left', 'Left')] },
  { name: 'LicLicences', displayName: 'Licences', description: 'The latest licences.', columns: [
    c('LicenceId', 'Licence'), c('Plan', 'Plan'), c('State', 'State'), c('UpdatesUntil', 'Updates until'), c('DuplicateSince', 'Duplicate since'), c('Note', 'Note'), c('CreatedAt', 'Created', 'datetime'),
  ] },
  { name: 'LicReservations', displayName: 'Reservations', description: 'Confirmed founding place reservations.', columns: [
    c('ReservationId', 'Reservation'), c('Edition', 'Edition'), n('Place', 'Place'), c('Name', 'Name'), c('Email', 'Email'), c('Note', 'Note'), c('CreatedAt', 'Made', 'datetime'), c('ConfirmedAt', 'Confirmed', 'datetime'),
  ] },
  { name: 'LicOrders', displayName: 'Orders', description: 'Payments received (the latest 500).', columns: [
    c('OrderId', 'Order'), c('Email', 'Email'), c('Edition', 'Edition'), c('LicenceId', 'Licence'), c('Amount', 'Amount', 'decimal'), c('Currency', 'Currency'), c('CreatedAt', 'Paid', 'datetime'), c('RefundedAt', 'Refunded', 'datetime'),
  ] },
  { name: 'LicMessages', displayName: 'Messages', description: 'Contact form messages and other notes from the website.', columns: [
    c('MessageId', 'Message id'), c('Kind', 'Kind'), c('Email', 'Email'), c('Topic', 'Topic'), c('Message', 'Message', 'multiline'), c('Meta', 'Details', 'multiline'), c('CreatedAt', 'Received', 'datetime'),
  ] },
  { name: 'LicReports', displayName: 'Reports', description: 'The community\'s moderation queue: reports and appeals waiting for a decision (one row each).', columns: [
    c('ReportId', 'Report id'), c('At', 'Reported', 'datetime'), c('Kind', 'About a'), c('Reason', 'Reason', 'multiline'), c('Content', 'What it says', 'multiline'),
    c('TargetHandle', 'Whose'), c('TargetName', 'Name'), c('TargetStatus', 'Account'), c('ReporterHandle', 'Reported by'), n('Reports', 'Reporters'), c('Hidden', 'Hidden now'), c('Appeal', 'Appeal'),
  ] },
  { name: 'LicAuditLog', displayName: 'Audit log', description: 'The licence server\'s audit log: every owner command.', columns: [
    c('At', 'At', 'datetime'), c('Actor', 'By'), c('Command', 'Command'), c('LicenceId', 'Licence'), c('Details', 'Details', 'multiline'),
  ] },
  { name: 'LicLicenceFiles', displayName: 'Licence files', description: 'Licence files made here (each holds an install key: keep them private).', columns: [
    c('LicenceId', 'Licence'), c('KeyId', 'Key'), c('Plan', 'Plan'), c('FileJson', 'Licence file', 'multiline'),
  ] },
  { name: 'LicInstalls', displayName: 'Installs', description: 'The installs of the licence last shown.', columns: [
    c('LicenceId', 'Licence'), c('InstallId', 'Install'), c('FirstSeen', 'First seen', 'datetime'), c('LastSeen', 'Last seen', 'datetime'), c('Version', 'Version'), c('Released', 'Released', 'boolean'),
  ] },
]

/* ------------------------------------------------------------------ custom actions */

const S = (type: string | string[]) => ({ type })
const obj = (props: Record<string, unknown>, required = Object.keys(props)) => ({ type: 'object', required, properties: props })
const licenceSample = { licenceId: 'lic_0123456789abcdef', plan: 'personal-hero', state: 'active', updatesUntil: '2028-11-30T00:00:00.000Z', duplicateSince: null, note: 'note', createdAt: '2026-11-30T00:00:00.000Z' }
const fileSample = { v: 1, licenceId: 'lic_0123456789abcdef', plan: 'personal-hero', key: 'install key' }

/** body: a JSON template; optional: inputs that may be blank (null: the licence server then uses its default) */
interface ActionSpec { id: string; title: string; description: string; inputs: Record<string, unknown>; body: Record<string, unknown>; sample: unknown; read?: boolean; optional?: string[] }
const owner = (a: ActionSpec) => ({
  id: a.id, title: a.title, description: a.description,
  inputs: obj(Object.fromEntries(Object.entries(a.inputs).map(([k, v]) => [k, a.optional?.includes(k) ? { type: [(v as { type: string }).type, 'null'] } : v])), Object.keys(a.inputs).filter((k) => !a.optional?.includes(k))),
  ...(a.read ? { idempotent: true, sideEffect: 'none' } : { idempotent: false, sideEffect: 'external' }),
  http: { method: 'POST', path: '/v1/owner', bodyTemplate: a.body, sample: a.sample },
})
const L = { licenceId: S('string') }

export const ACTIONS = [
  owner({ id: 'stats', title: 'Dashboard numbers', description: 'Totals, places, plans, revenue and one row per day.', read: true, inputs: { days: S('integer'), tzOffsetMinutes: S('integer') }, body: { cmd: 'stats', days: '{{days}}', tzOffsetMinutes: '{{tzOffsetMinutes}}' },
    sample: { at: 1764460800000, places: { free: { cap: 100, taken: 1, left: 99 }, hero: { cap: 100, taken: 1, left: 99 }, superhero: { cap: 50, taken: 0, left: 50 } },
      totals: { licences: 1, signups: 1, orders: 1, refunded: 0, installsActive7d: 1, installsActive30d: 1, messages: 0 }, revenue: [{ currency: 'USD', amount: 29.99 }],
      plans: [{ plan: 'personal-hero', state: 'active', count: 1 }], daily: [{ day: '2026-11-30', signups: 1, licences: 1, orders: 1, revenue: 29.99, refunds: 0, activeInstalls: 1, checks: 3, messages: 0 }] } }),
  owner({ id: 'list', title: 'List licences', description: 'The latest licences.', read: true, inputs: { limit: S('integer') }, body: { cmd: 'list', limit: '{{limit}}' }, sample: { licences: [licenceSample] } }),
  owner({ id: 'show', title: 'Show a licence', description: 'A licence with its keys, installs and last checks.', read: true, inputs: L, body: { cmd: 'show', licenceId: '{{licenceId}}' },
    sample: { licence: licenceSample, keys: [{ key_id: 'k1', created_at: 1764460800000, revoked_at: null }], installs: [{ install_id: 'ins_1', first_seen: 1764460800000, last_seen: 1764460800000, version: '1.1.0', released: 0 }], checks: [{ at: 1764460800000, install_id: 'ins_1', version: '1.1.0', outcome: 'ok' }] } }),
  owner({ id: 'reservations', title: 'List reservations', description: 'Places per edition and the confirmed reservations.', read: true, inputs: {}, body: { cmd: 'reservations' },
    sample: { places: { free: { cap: 100, taken: 1, left: 99 } }, reservations: [{ id: 'res_1', edition: 'hero', place: 1, name: 'Name', email: 'a@example.com', note: null, created_at: 1764460800000, confirmed_at: 1764460800000 }] } }),
  owner({ id: 'orders', title: 'List orders', description: 'The latest 500 orders.', read: true, inputs: {}, body: { cmd: 'orders' },
    sample: { orders: [{ order_id: 'o1', email: 'a@example.com', edition: 'hero', licence_id: 'lic_1', amount: '29.99', currency: 'USD', created_at: 1764460800000, refunded_at: null }] } }),
  owner({ id: 'messages', title: 'List messages', description: 'The latest messages.', read: true, inputs: { limit: S('integer') }, body: { cmd: 'messages', limit: '{{limit}}' },
    sample: { messages: [{ id: 'm1', kind: 'contact', email: 'a@example.com', topic: 'help', message: 'Hello', meta: null, created_at: 1764460800000 }] } }),
  owner({ id: 'mod-queue', title: 'Reports waiting', description: 'The community reports and appeals that wait for a decision, oldest first.', read: true, inputs: { limit: S('integer') }, body: { cmd: 'mod-queue', limit: '{{limit}}' },
    sample: { waiting: 1, reports: [{ id: 'r1', at: '2026-12-02T10:00:00Z', kind: 'post', ref: 'pst_1', reason: 'Spam', state: 'new', resolution: '', appeal: false, reports: 1,
      reporter: { id: 'acc_1', handle: 'asha_rao', name: 'Asha Rao', status: 'active', createdAt: '2026-11-01T10:00:00Z' }, target: { id: 'acc_2', handle: 'ravi_k', name: 'Ravi Kumar', status: 'active', createdAt: '2026-11-01T10:00:00Z' }, content: { text: 'Buy now', hidden: false, now: 'Buy now, edited' } }] } }),
  owner({ id: 'mod-resolve', title: 'Decide a report', description: 'dismiss, hide, restore, suspend or unsuspend: one decision for every open report and appeal about the same thing. Dismissing an appeal keeps the decision.', inputs: { reportId: S('string'), action: { type: 'string', enum: ['dismiss', 'hide', 'restore', 'suspend', 'unsuspend'] }, note: S('string') },
    body: { cmd: 'mod-resolve', id: '{{reportId}}', action: '{{action}}', note: '{{note}}' }, optional: ['note'], sample: { report: 'r1', action: 'hide' } }),
  owner({ id: 'audit', title: 'Audit log', description: 'The latest owner commands.', read: true, inputs: { limit: S('integer') }, body: { cmd: 'audit', limit: '{{limit}}' },
    sample: { audit: [{ at: 1764460800000, admin: 'tok_1', command: 'create', licence_id: 'lic_1', details: '{}' }] } }),
  owner({ id: 'create', title: 'Create a licence', description: 'A new licence and its licence file (it holds an install key).', inputs: { plan: { type: 'string', enum: PLANS }, note: S('string') }, body: { cmd: 'create', plan: '{{plan}}', note: '{{note}}' }, optional: ['note'],
    sample: { licence: licenceSample, keyId: 'k1', licenceFile: fileSample } }),
  owner({ id: 'stamp', title: 'New licence file', description: 'Another licence file for a licence (a new install key; the old ones stay).', inputs: L, body: { cmd: 'stamp', licenceId: '{{licenceId}}' }, sample: { licence: licenceSample, keyId: 'k2', licenceFile: fileSample } }),
  owner({ id: 'plan', title: 'Change plan', description: 'Another edition for a licence.', inputs: { ...L, plan: { type: 'string', enum: PLANS } }, body: { cmd: 'plan', licenceId: '{{licenceId}}', plan: '{{plan}}' }, sample: { licence: licenceSample } }),
  owner({ id: 'updates', title: 'Updates until', description: 'Updates included until a time (milliseconds since 1970).', inputs: { ...L, until: S('integer') }, body: { cmd: 'updates', licenceId: '{{licenceId}}', until: '{{until}}' }, sample: { licence: licenceSample } }),
  owner({ id: 'updates-for-life', title: 'Updates for life', description: 'Updates included for life.', inputs: L, body: { cmd: 'updates', licenceId: '{{licenceId}}', until: null }, sample: { licence: licenceSample } }),
  owner({ id: 'suspend', title: 'Suspend', description: 'Suspend a licence after some days of notice.', inputs: { ...L, noticeDays: S('integer'), message: S('string') }, body: { cmd: 'suspend', licenceId: '{{licenceId}}', noticeDays: '{{noticeDays}}', message: '{{message}}' }, optional: ['noticeDays', 'message'], sample: { licence: licenceSample } }),
  owner({ id: 'cancel', title: 'Cancel', description: 'Cancel a licence after some days of notice.', inputs: { ...L, noticeDays: S('integer'), message: S('string') }, body: { cmd: 'cancel', licenceId: '{{licenceId}}', noticeDays: '{{noticeDays}}', message: '{{message}}' }, optional: ['noticeDays', 'message'], sample: { licence: licenceSample } }),
  owner({ id: 'resume', title: 'Resume', description: 'Make a suspended or cancelled licence active again.', inputs: L, body: { cmd: 'resume', licenceId: '{{licenceId}}' }, sample: { licence: licenceSample } }),
  owner({ id: 'revoke', title: 'Revoke keys', description: 'Revoke every install key of a licence.', inputs: L, body: { cmd: 'revoke', licenceId: '{{licenceId}}' }, sample: { revoked: 1 } }),
  owner({ id: 'release', title: 'Release an install', description: 'An install no longer counts for duplicates.', inputs: { ...L, installId: S('string') }, body: { cmd: 'release', licenceId: '{{licenceId}}', installId: '{{installId}}' }, sample: { released: true } }),
  owner({ id: 'delete', title: 'Delete a licence', description: 'The licence and everything kept for it.', inputs: L, body: { cmd: 'delete', licenceId: '{{licenceId}}' }, sample: { deleted: true } }),
  owner({ id: 'unreserve', title: 'Free a place', description: 'Give a held founding place back.', inputs: { reservationId: S('string') }, body: { cmd: 'unreserve', reservationId: '{{reservationId}}' }, sample: { removed: 'res_1', places: { free: { cap: 100, taken: 1, left: 99 } } } }),
  owner({ id: 'delete-order', title: 'Delete an order', description: 'Remove an order record (a test payment); its licence and place stay.', inputs: { orderId: S('string') }, body: { cmd: 'delete-order', orderId: '{{orderId}}' }, sample: { deleted: 'o1' } }),
]

/* ------------------------------------------------------------------ flows */

const SETTINGS = { concurrency: 'parallel', timeoutMinutes: 60, retentionDays: 14, onError: 'fail' }
/** a time in milliseconds (number or numeric text) as a date and time */
const ms = (x: string) => `If(IsBlank(${x}), Blank(), DateAdd(DateTimeValue("1970-01-01T00:00:00Z"), Value(Text(${x})) / 60000, "Minutes"))`
const num = (x: string) => `Value(Text(${x}))`
const txt = (x: string) => `Coalesce(Text(${x}), "")`
/** the licence server's error message out of an action step's error ("host answered HTTP 404: {"error":{...}}") */
const err = (step: string) => `IfError(Text(ParseJSON(Mid(Steps.${step}.Error, Find("{", Steps.${step}.Error))).error.message), Steps.${step}.Error)`

/** delete every row of a table (no upsert in flows: a refresh replaces the rows) */
function clear(table: string, filter?: string): any[] {
  return [
    { id: `old${table}`, name: `Old${table}`, kind: 'data.list', table, top: 5000, select: ['id'], ...(filter ? { filter } : {}) },
    { id: `clear${table}`, name: `Clear${table}`, kind: 'forEach', items: `Steps.Old${table}.Output`, as: `Old${table}Row`, concurrency: 20,
      steps: [{ id: `del${table}`, name: `Delete${table}Row`, kind: 'data.delete', table, rowId: `Old${table}Row.id` }] },
  ]
}
const fill = (table: string, items: string, as: string, values: Record<string, string>) => ({
  id: `fill${table}`, name: `Fill${table}`, kind: 'forEach', items, as, concurrency: 10,
  steps: [{ id: `add${table}`, name: `Add${table}Row`, kind: 'data.create', table, values }],
})
const act = (id: string, name: string, action: string, inputs: Record<string, string>, extra: Record<string, unknown> = {}) =>
  ({ id, name, kind: 'action', connection: 'lic', action, inputs, retry: { type: 'none' }, ...extra })

export function refreshNowFlow(connectionId: string) {
  const st = 'Steps.Stats.Output'
  const place = (k: string, label: string) => ({ id: `place_${k}`, name: `Place${k}`, kind: 'data.create', table: 'LicPlaces', values: { Edition: `"${label}"`, Cap: num(`${st}.places.${k}.cap`), Taken: num(`${st}.places.${k}.taken`), Left: num(`${st}.places.${k}.left`) } })
  return {
    name: FLOW_REFRESH_NOW, description: 'Reads the licence server (numbers, licences, reservations, orders, messages, audit log) and replaces the rows of the Admin Centre tables. The Refresh buttons and the schedule run it.',
    settings: { ...SETTINGS, concurrency: 'singleton' }, trigger: { type: 'manual', inputs: [], from: 'any' }, connections: { lic: connectionId }, variables: [{ name: 'Revenue', type: 'number' }, { name: 'RevenueText', type: 'text' }],
    steps: [
      // read everything first: when the licence server cannot be reached, no table is touched
      act('stats', 'Stats', 'stats', { days: '30', tzOffsetMinutes: '330' }),
      act('list', 'List', 'list', { limit: '500' }),
      act('res', 'Res', 'reservations', {}),
      act('orders', 'OrderList', 'orders', {}),
      act('mod', 'Mod', 'mod-queue', { limit: '200' }),
      act('msgs', 'Msgs', 'messages', { limit: '200' }),
      act('audit', 'Audit', 'audit', { limit: '200' }),
      { id: 'rev', name: 'AddUpRevenue', kind: 'forEach', items: `${st}.revenue`, as: 'Cur', steps: [
        { id: 'revSum', name: 'RevenueSum', kind: 'setVariable', variable: 'Revenue', value: 'Variables.Revenue + Value(Text(Cur.amount))' },
        { id: 'revText', name: 'RevenueLine', kind: 'setVariable', variable: 'RevenueText', value: 'Variables.RevenueText & If(IsBlank(Variables.RevenueText), "", ", ") & Cur.currency & " " & Text(Value(Text(Cur.amount)), "#,##0.00")' },
      ] },
      ...clear('LicSummary'),
      { id: 'sum', name: 'AddSummary', kind: 'data.create', table: 'LicSummary', values: {
        RefreshedOn: ms(`${st}.at`), Licences: num(`${st}.totals.licences`), Signups: num(`${st}.totals.signups`), Orders: num(`${st}.totals.orders`), Refunded: num(`${st}.totals.refunded`),
        Active7d: num(`${st}.totals.installsActive7d`), Active30d: num(`${st}.totals.installsActive30d`), Messages: num(`${st}.totals.messages`),
        Revenue: "Coalesce(Variables.Revenue, 0)", RevenueText: "Coalesce(Variables.RevenueText, \"\")",
        FreeLeft: num(`${st}.places.free.left`), HeroLeft: num(`${st}.places.hero.left`), SuperHeroLeft: num(`${st}.places.superhero.left`),
      } },
      ...clear('LicDailyStats'),
      fill('LicDailyStats', `${st}.daily`, 'D', { Day: 'DateValue(D.day)', Signups: num('D.signups'), Licences: num('D.licences'), Orders: num('D.orders'), Revenue: num('D.revenue'), Refunds: num('D.refunds'), ActiveInstalls: num('D.activeInstalls'), Checks: num('D.checks'), Messages: num('D.messages') }),
      ...clear('LicPlans'),
      fill('LicPlans', `${st}.plans`, 'P', { Plan: 'P.plan', State: 'P.state', Count: num('P.count') }),
      ...clear('LicPlaces'),
      place('free', 'Free'), place('hero', 'Hero'), place('superhero', 'Super Hero'),
      ...clear('LicLicences'),
      fill('LicLicences', 'Steps.List.Output.licences', 'Lic', { LicenceId: 'Lic.licenceId', Plan: 'Lic.plan', State: 'Lic.state', UpdatesUntil: 'If(IsBlank(Lic.updatesUntil), "For life", Left(Lic.updatesUntil, 10))', DuplicateSince: `If(IsBlank(Lic.duplicateSince), "", Left(Lic.duplicateSince, 10))`, Note: txt('Lic.note'), CreatedAt: 'Lic.createdAt' }),
      ...clear('LicReservations'),
      fill('LicReservations', 'Steps.Res.Output.reservations', 'R', { ReservationId: 'R.id', Edition: 'R.edition', Place: num('R.place'), Name: txt('R.name'), Email: txt('R.email'), Note: txt('R.note'), CreatedAt: ms('R.created_at'), ConfirmedAt: ms('R.confirmed_at') }),
      ...clear('LicOrders'),
      fill('LicOrders', 'Steps.OrderList.Output.orders', 'O', { OrderId: 'O.order_id', Email: txt('O.email'), Edition: txt('O.edition'), LicenceId: txt('O.licence_id'), Amount: num('O.amount'), Currency: txt('O.currency'), CreatedAt: ms('O.created_at'), RefundedAt: ms('O.refunded_at') }),
      ...clear('LicMessages'),
      fill('LicMessages', 'Steps.Msgs.Output.messages', 'M', { MessageId: 'M.id', Kind: txt('M.kind'), Email: txt('M.email'), Topic: txt('M.topic'), Message: txt('M.message'), Meta: txt('M.meta'), CreatedAt: ms('M.created_at') }),
      ...clear('LicReports'),
      fill('LicReports', 'Steps.Mod.Output.reports', 'Rp', { ReportId: 'Rp.id', At: 'DateTimeValue(Rp.at)', Kind: txt('Rp.kind'), Reason: txt('Rp.reason'),
        // a report shows the words as they were reported; when they were changed since, also how they read now
        Content: `${txt('Rp.content.text')} & If(${txt('Rp.content.now')} = "", "", Char(10) & Char(10) & "As it reads now:" & Char(10) & ${txt('Rp.content.now')})`,
        TargetHandle: txt('Rp.target.handle'), TargetName: txt('Rp.target.name'), TargetStatus: txt('Rp.target.status'), ReporterHandle: txt('Rp.reporter.handle'), Reports: num('Rp.reports'), Hidden: 'If(Text(Rp.content.hidden) = "true", "Yes", "No")', Appeal: 'If(Text(Rp.appeal) = "true", "Yes", "No")' }),
      ...clear('LicAuditLog'),
      fill('LicAuditLog', 'Steps.Audit.Output.audit', 'A', { At: ms('A.at'), Actor: txt('A.admin'), Command: txt('A.command'), LicenceId: txt('A.licence_id'), Details: txt('A.details') }),
      { id: 'done', name: 'Done', kind: 'respond', body: `{Ok: true, Message: "Refreshed: " & Text(${num(`${st}.totals.licences`)}) & " licences, " & Text(${num(`${st}.totals.orders`)}) & " orders."}` },
    ],
  }
}

export function refreshScheduleFlow() {
  return {
    name: FLOW_REFRESH_SCHEDULE, description: 'Every 30 minutes: runs "Refresh admin data now".',
    settings: { ...SETTINGS, concurrency: 'singleton' }, trigger: { type: 'schedule', everyMinutes: 30, timeZone: 'Asia/Kolkata' },
    steps: [{ id: 'run', name: 'RunRefresh', kind: 'callFlow', flow: FLOW_REFRESH_NOW, inputs: {} }],
  }
}

/** one case of the command flow: the action, what it saves, the answer (or the licence server's error) */
function commandCase(cmd: string, inputs: Record<string, string>, message: string, after: any[] = []) {
  const k = cmd.replace(/-/g, '_')
  const step = `Do_${k}`
  return {
    value: cmd,
    steps: [
      act(`do_${k}`, step, cmd, inputs),
      ...after,
      { id: `ok_${k}`, name: `Ok_${k}`, kind: 'respond', body: `{Ok: true, Message: ${message}}` },
      { id: `no_${k}`, name: `Failed_${k}`, kind: 'respond', body: `{Ok: false, Message: ${err(step)}}`, runAfter: [{ step: `do_${k}`, when: ['failed', 'timedOut'] }] },
    ],
  }
}

export function commandFlow(connectionId: string) {
  const I = 'Trigger.Inputs'
  const lic = { licenceId: `${I}.LicenceId` }
  const id = `${I}.LicenceId`
  const saveFile = (cmd: string) => ({ id: `file_${cmd}`, name: `SaveFile_${cmd}`, kind: 'data.create', table: 'LicLicenceFiles', values: { LicenceId: `Steps.Do_${cmd}.Output.licence.licenceId`, KeyId: `Steps.Do_${cmd}.Output.keyId`, Plan: `Steps.Do_${cmd}.Output.licence.plan`, FileJson: `JSON(Steps.Do_${cmd}.Output.licenceFile, 2)` } })
  const notice = { ...lic, noticeDays: `${I}.NoticeDays`, message: `${I}.Message` }
  return {
    name: FLOW_COMMAND, description: 'Runs one owner command on the licence server (the Admin Centre app\'s buttons), answers the result or the licence server\'s error, then refreshes the tables.',
    settings: SETTINGS, connections: { lic: connectionId },
    trigger: { type: 'manual', from: 'any', inputs: [
      { name: 'Command', type: 'text', required: true }, { name: 'LicenceId', type: 'text' }, { name: 'Plan', type: 'text' }, { name: 'Note', type: 'text' },
      { name: 'UpdatesUntil', type: 'date' }, { name: 'NoticeDays', type: 'number' }, { name: 'Message', type: 'text' },
      { name: 'InstallId', type: 'text' }, { name: 'ReservationId', type: 'text' }, { name: 'OrderId', type: 'text' }, { name: 'ReportId', type: 'text' }, { name: 'Action', type: 'text' },
    ] },
    steps: [
      { id: 'cmd', name: 'Command', kind: 'switch', on: `${I}.Command`, cases: [
        commandCase('create', { plan: `${I}.Plan`, note: `${I}.Note` }, '"Licence " & Steps.Do_create.Output.licence.licenceId & " created (" & Steps.Do_create.Output.licence.plan & "). Its licence file is in Licence files."', [saveFile('create')]),
        commandCase('stamp', lic, '"A new licence file for " & ' + id + ' & " is in Licence files."', [saveFile('stamp')]),
        commandCase('plan', { ...lic, plan: `${I}.Plan` }, `${id} & " is now " & Steps.Do_plan.Output.licence.plan & "."`),
        // until the end of the chosen day (UTC)
        commandCase('updates', { ...lic, until: `(DateDiff(DateTimeValue("1970-01-01T00:00:00Z"), ${I}.UpdatesUntil, "Days") + 1) * 86400000 - 1` },
          `${id} & " gets updates until " & Left(Steps.Do_updates.Output.licence.updatesUntil, 10) & "."`),
        commandCase('updates-for-life', lic, `${id} & " gets updates for life."`),
        commandCase('suspend', notice, `${id} & " is suspended."`),
        commandCase('cancel', notice, `${id} & " is cancelled."`),
        commandCase('resume', lic, `${id} & " is active again."`),
        commandCase('revoke', lic, `Text(Steps.Do_revoke.Output.revoked) & " install key(s) of " & ${id} & " revoked."`),
        commandCase('release', { ...lic, installId: `${I}.InstallId` }, `"The install " & ${I}.InstallId & " no longer counts for duplicates."`),
        commandCase('delete', lic, `${id} & " is deleted."`),
        commandCase('show', lic, `${id} & ": " & Text(CountRows(Steps.Do_show.Output.installs)) & " install(s), " & Text(CountRows(Steps.Do_show.Output.keys)) & " key(s)."`, [
          ...clear('LicInstalls'),
          fill('LicInstalls', 'Steps.Do_show.Output.installs', 'Ins', { LicenceId: id, InstallId: 'Ins.install_id', FirstSeen: ms('Ins.first_seen'), LastSeen: ms('Ins.last_seen'), Version: txt('Ins.version'), Released: 'Text(Ins.released) = "1"' }),
        ]),
        commandCase('unreserve', { reservationId: `${I}.ReservationId` }, '"The place is free again."'),
        commandCase('delete-order', { orderId: `${I}.OrderId` }, '"The order " & ' + `${I}.OrderId` + ' & " is deleted."'),
        commandCase('mod-resolve', { reportId: `${I}.ReportId`, action: `${I}.Action`, note: `${I}.Note` }, '"Done: " & ' + `${I}.Action` + ' & "."'),
      ], default: [{ id: 'unknown', name: 'Unknown', kind: 'respond', body: '{Ok: false, Message: "Unknown command: " & Trigger.Inputs.Command}' }] },
      { id: 'refresh', name: 'RefreshTables', kind: 'callFlow', flow: FLOW_REFRESH_NOW, inputs: {}, runAfter: [{ step: 'cmd', when: ['succeeded', 'failed'] }] },
    ],
  }
}

/* ------------------------------------------------------------------ dashboard */

const daily = { table: 'LicDailyStats', bucket: { col: 'Day', unit: 'day' }, dateColumn: { col: 'Day', kind: 'date' } }
const sum = (id: string, label: string, col = id) => ({ id, label, fn: 'sum', col })
const kpi = (id: string, title: string, table: string, col: string, x: number, y: number, filter?: unknown) => ({
  id, title, kind: 'kpi', layout: { x, y, w: 3, h: 2 },
  query: { table, measures: [{ ...sum(col, title), ...(filter ? {} : {}) }], ...(filter ? { filter } : {}) }, visual: { kpi: { measure: col } },
})

export const DASHBOARD = {
  version: 1, title: DASHBOARD_NAME, description: 'The PA Studio licence server: licences, orders, revenue, installs and founding places. Refreshed every 30 minutes by the flow "Refresh admin data".',
  range: 'last30', refreshSeconds: 300, filters: [],
  tiles: [
    kpi('licences', 'Licences', 'LicSummary', 'Licences', 0, 0),
    kpi('orders', 'Orders', 'LicSummary', 'Orders', 3, 0),
    kpi('revenue', 'Revenue (all currencies)', 'LicSummary', 'Revenue', 6, 0),
    kpi('active', 'Active installs (7 days)', 'LicSummary', 'Active7d', 9, 0),
    kpi('freeLeft', 'Free places left', 'LicPlaces', 'Left', 0, 2, { col: 'Edition', op: 'eq', value: 'Free' }),
    kpi('heroLeft', 'Hero places left', 'LicPlaces', 'Left', 3, 2, { col: 'Edition', op: 'eq', value: 'Hero' }),
    kpi('superLeft', 'Super Hero places left', 'LicPlaces', 'Left', 6, 2, { col: 'Edition', op: 'eq', value: 'Super Hero' }),
    kpi('signups', 'Sign-ups', 'LicSummary', 'Signups', 9, 2),
    { id: 'signupsDaily', title: 'Sign-ups and new licences per day', kind: 'area', layout: { x: 0, y: 4, w: 6, h: 4 },
      query: { ...daily, measures: [sum('Signups', 'Sign-ups'), sum('Licences', 'Licences')] }, visual: { category: '__bucket', series: [{ key: 'Signups', label: 'Sign-ups' }, { key: 'Licences', label: 'Licences' }] } },
    { id: 'ordersDaily', title: 'Orders and refunds per day', kind: 'line', layout: { x: 6, y: 4, w: 6, h: 4 },
      query: { ...daily, measures: [sum('Orders', 'Orders'), sum('Refunds', 'Refunds')] }, visual: { category: '__bucket', series: [{ key: 'Orders', label: 'Orders' }, { key: 'Refunds', label: 'Refunds', dashed: true }] } },
    { id: 'revenueDaily', title: 'Revenue per day', kind: 'bar', layout: { x: 0, y: 8, w: 6, h: 4 },
      query: { ...daily, measures: [sum('Revenue', 'Revenue')] }, visual: { category: '__bucket', series: [{ key: 'Revenue', label: 'Revenue' }] } },
    { id: 'installsDaily', title: 'Active installs per day', kind: 'line', layout: { x: 6, y: 8, w: 6, h: 4 },
      query: { ...daily, measures: [sum('ActiveInstalls', 'Active installs'), sum('Checks', 'Licence checks')] }, visual: { category: '__bucket', series: [{ key: 'ActiveInstalls', label: 'Active installs' }, { key: 'Checks', label: 'Licence checks', dashed: true }] } },
    { id: 'plans', title: 'Licences by plan', kind: 'donut', layout: { x: 0, y: 12, w: 6, h: 4 },
      query: { table: 'LicPlans', groupBy: ['Plan'], measures: [sum('Count', 'Licences')] }, visual: { category: 'Plan', series: [{ key: 'Count', label: 'Licences' }] } },
    { id: 'places', title: 'Founding places taken and left', kind: 'bar', layout: { x: 6, y: 12, w: 6, h: 4 },
      query: { table: 'LicPlaces', groupBy: ['Edition'], measures: [sum('Taken', 'Taken'), sum('Left', 'Left')] }, visual: { category: 'Edition', stack: 'stacked', series: [{ key: 'Taken', label: 'Taken' }, { key: 'Left', label: 'Left' }] } },
    { id: 'note', title: 'About', kind: 'text', layout: { x: 0, y: 16, w: 12, h: 1 }, text: 'Numbers come from the licence server through the connection "Licence server". The flow "Refresh admin data" updates them every 30 minutes; the Refresh button of the Admin Centre app updates them now.' },
  ],
}

/* ------------------------------------------------------------------ the app */

interface Node { id: string; name: string; type: string; props: Record<string, string>; children: Node[] }
const node = (type: string, name: string, props: Record<string, string | number>, children: Node[] = []): Node =>
  ({ id: `ac_${name}`, name, type, props: Object.fromEntries(Object.entries(props).map(([k, v]) => [k, typeof v === 'number' ? `=${v}` : v])), children })
const q = (s: string) => `"${s.replace(/"/g, '""')}"`
const label = (name: string, x: number, y: number, w: number, text: string, more: Record<string, string | number> = {}) => node('Label', name, { X: x, Y: y, Width: w, Height: 28, Text: text, ...more })
const button = (name: string, x: number, y: number, w: number, text: string, onSelect: string, more: Record<string, string | number> = {}) => node('Button', name, { X: x, Y: y, Width: w, Height: 40, Text: `=${q(text)}`, OnSelect: `=${onSelect}`, ...more })
const table = (name: string, x: number, y: number, w: number, h: number, items: string, columns: string) => node('DataTable', name, { X: x, Y: y, Width: w, Height: h, Items: `=${items}`, Columns: `=${q(columns)}`, Searchable: '=true', PageSize: 15 })
const run = (inputs: string) => `RunFlow(${q(FLOW_COMMAND)}, ${inputs}, {Wait: true, Timeout: 30, Result: "Answer"}); Notify("Sent to the licence server", NotificationType.Information)`
const ask = (title: string, text: string, inputs: string) => `Set(Pending, {Title: ${title}, Text: ${text}, Inputs: ${inputs}})`

const SCREENS = [
  { name: 'OverviewScreen', label: 'Overview' }, { name: 'LicencesScreen', label: 'Licences' }, { name: 'CreateScreen', label: 'Create licence' },
  { name: 'PlacesScreen', label: 'Places' }, { name: 'OrdersScreen', label: 'Orders' }, { name: 'MessagesScreen', label: 'Messages' }, { name: 'ReportsScreen', label: 'Reports' }, { name: 'AuditScreen', label: 'Audit log' },
]

function chrome(key: string, title: string): Node[] {
  return [
    label(`${key}Title`, 32, 20, 700, `=${q(title)}`, { Height: 40, Size: 26, FontWeight: '=FontWeight.Bold' }),
    ...SCREENS.map((s, i) => button(`${key}Nav${i}`, 760 + i * 142, 20, 136, s.label, `Navigate(${s.name})`)),
    label(`${key}Answer`, 32, 1036, 1400, '=If(IsBlank(Answer), "", If(Answer.Ok, "Done: ", "Not done: ") & Answer.Message)', { Color: '=If(IsBlank(Answer) || Answer.Ok, RGBA(21, 128, 61, 1), RGBA(185, 28, 28, 1))' }),
  ]
}

function confirmDialog(key: string): Node {
  return node('Dialog', `${key}Confirm`, { X: 720, Y: 360, Width: 480, Height: 240, Open: '=!IsBlank(Pending)', Title: '=Pending.Title', Description: '=Pending.Text', OnClose: '=Set(Pending, Blank())' }, [
    button(`${key}ConfirmYes`, 24, 150, 200, 'Yes, do it', `RunFlow(${q(FLOW_COMMAND)}, Pending.Inputs, {Wait: true, Timeout: 30, Result: "Answer"}); Set(Pending, Blank()); Notify("Sent to the licence server", NotificationType.Information)`),
    button(`${key}ConfirmNo`, 248, 150, 200, 'Keep it', 'Set(Pending, Blank())'),
  ])
}

const sel = 'LicencesTable.Selected'
const needSel = { DisplayMode: `=If(IsBlank(${sel}), DisplayMode.Disabled, DisplayMode.Edit)` }
const card = (name: string, x: number, y: number, title: string, value: string, icon: string) => node('StatCard', name, { X: x, Y: y, Width: 420, Height: 112, Label: `=${q(title)}`, Value: `=${value}`, Delta: '=""', Icon: `=${q(icon)}` })
const S1 = 'First(LicSummary)'

export function adminApp() {
  const overview = node('Screen', 'OverviewScreen', { Fill: '=RGBA(248, 250, 252, 1)' }, [
    ...chrome('Ov', 'Licence server'),
    label('OvRefreshed', 32, 72, 900, `="Last refreshed: " & If(IsBlank(${S1}), "never (press Refresh)", Text(${S1}.RefreshedOn, "dd/mm/yyyy hh:mm"))`, { Color: '=RGBA(100, 116, 139, 1)' }),
    button('OvRefresh', 1688, 68, 200, 'Refresh now', `RunFlow(${q(FLOW_REFRESH_NOW)}, {}, {Wait: true, Timeout: 30, Result: "Answer"}); Notify("Refreshing...", NotificationType.Information)`),
    card('OvLicences', 32, 116, 'Licences', `Text(Coalesce(${S1}.Licences, 0))`, 'KeyRound'),
    card('OvOrders', 484, 116, 'Orders', `Text(Coalesce(${S1}.Orders, 0))`, 'ShoppingCart'),
    card('OvRevenue', 936, 116, 'Revenue', `Coalesce(${S1}.RevenueText, "")`, 'IndianRupee'),
    card('OvActive', 1388, 116, 'Active installs (7 days)', `Text(Coalesce(${S1}.Active7d, 0))`, 'Monitor'),
    card('OvFree', 32, 244, 'Free places left', `Text(Coalesce(${S1}.FreeLeft, 0))`, 'Gift'),
    card('OvHero', 484, 244, 'Hero places left', `Text(Coalesce(${S1}.HeroLeft, 0))`, 'Star'),
    card('OvSuper', 936, 244, 'Super Hero places left', `Text(Coalesce(${S1}.SuperHeroLeft, 0))`, 'Sparkles'),
    card('OvSignups', 1388, 244, 'Sign-ups', `Text(Coalesce(${S1}.Signups, 0))`, 'UserPlus'),
    node('Chart', 'OvDaily', { X: 32, Y: 380, Width: 1180, Height: 560, Items: '=SortByColumns(LicDailyStats, "Day")', CategoryField: '="Day"', ValueFields: '="Signups, Licences, Orders"', Title: '="Last 30 days"' }),
    node('Chart', 'OvPlaces', { X: 1240, Y: 380, Width: 648, Height: 560, Items: '=LicPlaces', CategoryField: '="Edition"', ValueFields: '="Taken, Left"', Title: '="Founding places"' }),
    label('OvDashboard', 32, 960, 1800, `="More charts: open Dashboards, then ${DASHBOARD_NAME}."`, { Color: '=RGBA(100, 116, 139, 1)' }),
  ])

  const licences = node('Screen', 'LicencesScreen', { Fill: '=RGBA(248, 250, 252, 1)' }, [
    ...chrome('Li', 'Licences'),
    table('LicencesTable', 32, 80, 1100, 600, 'SortByColumns(LicLicences, "CreatedAt", SortOrder.Descending)', 'LicenceId:Licence, Plan:Plan, State:State, UpdatesUntil:Updates until, Note:Note, CreatedAt:Created'),
    label('LiInstallsTitle', 32, 700, 600, '="Installs (press Show installs)"', { FontWeight: '=FontWeight.Semibold' }),
    table('InstallsTable', 32, 736, 1100, 280, `Filter(LicInstalls, LicenceId = ${sel}.LicenceId)`, 'InstallId:Install, Version:Version, FirstSeen:First seen, LastSeen:Last seen, Released:Released'),
    label('LiSelected', 1160, 80, 728, `=If(IsBlank(${sel}), "Select a licence", ${sel}.LicenceId & " (" & ${sel}.Plan & ", " & ${sel}.State & ")")`, { FontWeight: '=FontWeight.Semibold', Size: 18 }),
    node('Dropdown', 'LiPlan', { X: 1160, Y: 124, Width: 300, Height: 40, Items: `=[${PLANS.map(q).join(', ')}]`, Default: `=Coalesce(${sel}.Plan, "personal-hero")` }),
    button('LiChangePlan', 1480, 124, 220, 'Change plan', run(`{Command: "plan", LicenceId: ${sel}.LicenceId, Plan: LiPlan.SelectedText}`), needSel),
    node('DatePicker', 'LiUntil', { X: 1160, Y: 180, Width: 300, Height: 40 }),
    node('Checkbox', 'LiForLife', { X: 1160, Y: 228, Width: 300, Height: 24, Text: '="Updates for life"' }),
    button('LiUpdates', 1480, 180, 220, 'Extend updates', run(`If(LiForLife.Value, {Command: "updates-for-life", LicenceId: ${sel}.LicenceId}, {Command: "updates", LicenceId: ${sel}.LicenceId, UpdatesUntil: LiUntil.SelectedDate})`),
      { DisplayMode: `=If(IsBlank(${sel}) || (IsBlank(LiUntil.SelectedDate) && !LiForLife.Value), DisplayMode.Disabled, DisplayMode.Edit)` }),
    label('LiNoticeLabel', 1160, 276, 300, '="Days of notice"'),
    node('NumberInput', 'LiNotice', { X: 1160, Y: 308, Width: 140, Height: 40, Default: 0, Min: 0, Max: 365 }),
    node('TextInput', 'LiMessage', { X: 1320, Y: 308, Width: 568, Height: 40, Placeholder: '="Message shown in PA Studio (optional)"' }),
    button('LiSuspend', 1160, 364, 220, 'Suspend', ask(`"Suspend " & ${sel}.LicenceId & "?"`, '"PA Studio on this licence stops after the days of notice."', `{Command: "suspend", LicenceId: ${sel}.LicenceId, NoticeDays: LiNotice.Value, Message: LiMessage.Value}`), needSel),
    button('LiCancel', 1400, 364, 220, 'Cancel licence', ask(`"Cancel " & ${sel}.LicenceId & "?"`, '"The licence ends after the days of notice."', `{Command: "cancel", LicenceId: ${sel}.LicenceId, NoticeDays: LiNotice.Value, Message: LiMessage.Value}`), needSel),
    button('LiResume', 1640, 364, 220, 'Resume', run(`{Command: "resume", LicenceId: ${sel}.LicenceId}`), needSel),
    button('LiStamp', 1160, 420, 220, 'New licence file', run(`{Command: "stamp", LicenceId: ${sel}.LicenceId}`), needSel),
    button('LiRevoke', 1400, 420, 220, 'Revoke keys', ask(`"Revoke every install key of " & ${sel}.LicenceId & "?"`, '"Installs with these keys stop being licensed. Make a new licence file to go on."', `{Command: "revoke", LicenceId: ${sel}.LicenceId}`), needSel),
    button('LiShow', 1640, 420, 220, 'Show installs', run(`{Command: "show", LicenceId: ${sel}.LicenceId}`), needSel),
    button('LiRelease', 1160, 476, 220, 'Release install', run(`{Command: "release", LicenceId: ${sel}.LicenceId, InstallId: InstallsTable.Selected.InstallId}`),
      { DisplayMode: '=If(IsBlank(InstallsTable.Selected), DisplayMode.Disabled, DisplayMode.Edit)' }),
    button('LiDelete', 1400, 476, 220, 'Delete licence', ask(`"Delete " & ${sel}.LicenceId & "?"`, '"The licence and everything kept for it are deleted. This cannot be undone."', `{Command: "delete", LicenceId: ${sel}.LicenceId}`), needSel),
    confirmDialog('Li'),
  ])

  const create = node('Screen', 'CreateScreen', { Fill: '=RGBA(248, 250, 252, 1)' }, [
    ...chrome('Cr', 'Create licence'),
    label('CrPlanLabel', 32, 80, 300, '="Plan"'),
    node('Dropdown', 'CrPlan', { X: 32, Y: 112, Width: 300, Height: 40, Items: `=[${PLANS.map(q).join(', ')}]`, Default: '="personal-hero"' }),
    label('CrNoteLabel', 360, 80, 300, '="Note (who it is for)"'),
    node('TextInput', 'CrNote', { X: 360, Y: 112, Width: 600, Height: 40, Placeholder: '="Name, e-mail, order"' }),
    button('CrCreate', 988, 112, 200, 'Create', run('{Command: "create", Plan: CrPlan.SelectedText, Note: CrNote.Value}')),
    label('CrFilesTitle', 32, 176, 1200, '="Licence files made here. Each holds an install key: send it only to the licence holder."', { FontWeight: '=FontWeight.Semibold' }),
    table('FilesTable', 32, 212, 900, 800, 'SortByColumns(LicLicenceFiles, "createdOn", SortOrder.Descending)', 'LicenceId:Licence, Plan:Plan, KeyId:Key, createdOn:Made'),
    node('TextArea', 'CrFile', { X: 960, Y: 212, Width: 928, Height: 740, Default: '=Coalesce(FilesTable.Selected.FileJson, "")', Rows: 30 }),
    button('CrCopy', 960, 968, 240, 'Copy licence file', 'Copy(FilesTable.Selected.FileJson); Notify("Copied", NotificationType.Success)', { DisplayMode: '=If(IsBlank(FilesTable.Selected), DisplayMode.Disabled, DisplayMode.Edit)' }),
  ])

  const places = node('Screen', 'PlacesScreen', { Fill: '=RGBA(248, 250, 252, 1)' }, [
    ...chrome('Pl', 'Places and reservations'),
    table('PlacesTable', 32, 80, 700, 240, 'LicPlaces', 'Edition:Edition, Cap:Places, Taken:Taken, Left:Left'),
    table('ReservationsTable', 32, 340, 1856, 620, 'SortByColumns(LicReservations, "Edition", SortOrder.Ascending, "Place", SortOrder.Ascending)', 'Edition:Edition, Place:Place, Name:Name, Email:Email, Note:Note, ConfirmedAt:Confirmed, ReservationId:Reservation'),
    button('PlFree', 760, 80, 240, 'Free this place', ask('"Free place " & Text(ReservationsTable.Selected.Place) & " (" & ReservationsTable.Selected.Edition & ") of " & ReservationsTable.Selected.Name & "?"', '"The reservation is removed and the place is free for the next person."', '{Command: "unreserve", ReservationId: ReservationsTable.Selected.ReservationId}'),
      { DisplayMode: '=If(IsBlank(ReservationsTable.Selected), DisplayMode.Disabled, DisplayMode.Edit)' }),
    confirmDialog('Pl'),
  ])

  const orders = node('Screen', 'OrdersScreen', { Fill: '=RGBA(248, 250, 252, 1)' }, [
    ...chrome('Or', 'Orders'),
    table('OrdersTable', 32, 80, 1856, 880, 'SortByColumns(LicOrders, "CreatedAt", SortOrder.Descending)', 'OrderId:Order, Email:Email, Edition:Edition, LicenceId:Licence, Amount:Amount, Currency:Currency, CreatedAt:Paid, RefundedAt:Refunded'),
    button('OrDelete', 1648, 20, 240, 'Delete order', ask('"Delete the order " & OrdersTable.Selected.OrderId & "?"', '"Only the order record goes (a test payment). Its licence and place stay: delete or free those on their screens."', '{Command: "delete-order", OrderId: OrdersTable.Selected.OrderId}'),
      { DisplayMode: '=If(IsBlank(OrdersTable.Selected), DisplayMode.Disabled, DisplayMode.Edit)', Y: 980 }),
    confirmDialog('Or'),
  ])

  const messages = node('Screen', 'MessagesScreen', { Fill: '=RGBA(248, 250, 252, 1)' }, [
    ...chrome('Ms', 'Messages'),
    table('MessagesTable', 32, 80, 1100, 940, 'SortByColumns(LicMessages, "CreatedAt", SortOrder.Descending)', 'CreatedAt:Received, Kind:Kind, Topic:Topic, Email:Email, Message:Message'),
    node('TextArea', 'MsText', { X: 1160, Y: 80, Width: 728, Height: 940, Default: '=If(IsBlank(MessagesTable.Selected), "", MessagesTable.Selected.Email & Char(10) & MessagesTable.Selected.Topic & Char(10) & Char(10) & MessagesTable.Selected.Message & Char(10) & Char(10) & MessagesTable.Selected.Meta)', Rows: 30 }),
  ])

  const decide = (name: string, x: number, text: string, action: string, title: string, about: string) =>
    button(name, x, 980, 170, text, ask(title, about, `{Command: "mod-resolve", ReportId: ReportsTable.Selected.ReportId, Action: "${action}"}`), { DisplayMode: '=If(IsBlank(ReportsTable.Selected), DisplayMode.Disabled, DisplayMode.Edit)', Y: 980 })
  const reports = node('Screen', 'ReportsScreen', { Fill: '=RGBA(248, 250, 252, 1)' }, [
    ...chrome('Rp', 'Reports'),
    table('ReportsTable', 32, 80, 1100, 880, 'SortByColumns(LicReports, "At", SortOrder.Ascending)', 'At:Reported, Appeal:Appeal, Kind:About a, TargetHandle:Whose, Reports:Reporters, Hidden:Hidden now, Reason:Reason'),
    node('TextArea', 'RpText', { X: 1160, Y: 80, Width: 728, Height: 880, Rows: 28, Default: '=If(IsBlank(ReportsTable.Selected), "Choose a report.", "About a " & ReportsTable.Selected.Kind & " of @" & ReportsTable.Selected.TargetHandle & " (" & ReportsTable.Selected.TargetName & ", account " & ReportsTable.Selected.TargetStatus & ")" & Char(10) & If(ReportsTable.Selected.Appeal = "Yes", "APPEAL by @" & ReportsTable.Selected.ReporterHandle & " against our decision. They write: ", "Reported by @" & ReportsTable.Selected.ReporterHandle & ": ") & ReportsTable.Selected.Reason & Char(10) & Char(10) & If(ReportsTable.Selected.Kind = "message", "The message, as the reporter\'s computer opened it (we cannot read messages ourselves):", "What it says:") & Char(10) & ReportsTable.Selected.Content)' }),
    decide('RpDismiss', 32, 'Dismiss', 'dismiss', '"Dismiss this report?"', '"A report: nothing is wrong with it, and what reports alone had hidden is shown again. An appeal: our decision stays, and the person is told."'),
    decide('RpHide', 214, 'Hide it', 'hide', '"Hide this?"', '"A post, a comment or a public template is hidden from everybody but its maker, who is told. An account cannot be hidden: suspend it."'),
    decide('RpRestore', 396, 'Show it again', 'restore', '"Show this again?"', '"It becomes visible again and its maker is told."'),
    decide('RpSuspend', 578, 'Suspend account', 'suspend', '"Suspend the account of @" & ReportsTable.Selected.TargetHandle & "?"', '"The person can do nothing in the community and is not found until you lift it. They are told."'),
    decide('RpUnsuspend', 760, 'Lift suspension', 'unsuspend', '"Lift the suspension of @" & ReportsTable.Selected.TargetHandle & "?"', '"The account works again."'),
    confirmDialog('Rp'),
  ])

  const audit = node('Screen', 'AuditScreen', { Fill: '=RGBA(248, 250, 252, 1)' }, [
    ...chrome('Au', 'Audit log'),
    table('AuditTable', 32, 80, 1856, 940, 'SortByColumns(LicAuditLog, "At", SortOrder.Descending)', 'At:At, Command:Command, LicenceId:Licence, Actor:By, Details:Details'),
  ])

  return {
    formatVersion: 2, name: APP_NAME, width: 1920, height: 1080, scaleMode: 'responsive', theme: { mode: 'light' },
    dataSources: TABLES.map((t) => t.name),
    appProps: { OnStart: '=Set(Answer, Blank()); Set(Pending, Blank())' },
    screens: [overview, licences, create, places, orders, messages, reports, audit],
  }
}

/* ------------------------------------------------------------------ build through the API */

export interface ApiClient {
  post(path: string, body?: unknown): Promise<{ status: number; data: any }>
  req(method: string, path: string, body?: unknown): Promise<{ status: number; data: any }>
}

const must = async (what: string, p: Promise<{ status: number; data: any }>) => {
  const r = await p
  if (r.status !== 200) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.data)}`)
  return r.data
}

/** builds the whole solution in an environment; `connection` are the settings to create the connection with */
export async function buildAdminCentre(api: ApiClient, connection: Record<string, string>): Promise<{ solutionId: string }> {
  const components: { kind: string; id: string }[] = []
  for (const t of TABLES) components.push({ kind: 'table', id: (await must(`table ${t.name}`, api.post('/tables', { ...t, recycleDays: 0 }))).id })
  const conn = await must('connection', api.post('/connections', { name: CONNECTION_NAME, connector: 'http', settings: connection }))
  components.push({ kind: 'connection', id: conn.id })
  for (const a of ACTIONS) await must(`action ${a.id}`, api.req('PUT', `/connections/${conn.id}/custom-actions/${a.id}`, a))
  for (const f of [refreshNowFlow(conn.id), refreshScheduleFlow(), commandFlow(conn.id)]) {
    components.push({ kind: 'flow', id: (await must(`flow ${f.name}`, api.post('/flows', { ...f, enabled: false }))).flow.id })
  }
  components.push({ kind: 'dashboard', id: (await must('dashboard', api.post('/dashboards', { name: DASHBOARD_NAME, def: DASHBOARD }))).id })
  const app = await must('app', api.post('/apps', { name: APP_NAME, width: 1920, height: 1080 }))
  await must('app definition', api.req('PUT', `/apps/${app.id}`, { definition: adminApp() }))
  components.push({ kind: 'app', id: app.id })
  const sol = await must('solution', api.post('/solutions', SOLUTION))
  for (const comp of components) await must(`component ${comp.kind}`, api.post(`/solutions/${sol.id}/components`, comp))
  return { solutionId: sol.id }
}
