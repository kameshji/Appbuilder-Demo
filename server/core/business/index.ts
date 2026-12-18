/**
 * Business API of PA Studio (service.ts; docs/plan/pa-business-core.md). 404 outside Personal.
 *
 *   GET  /business/state                         registration, books ready, counts, the accountant notice
 *   POST /business/start { legalName, address, stateCode, regType, gstin?, phone?, email? }   the business and its books
 *   GET  /business/parties?role=&find=           POST /business/parties     PATCH /business/parties/:id
 *   GET  /business/items?find=                   POST /business/items       PATCH /business/items/:id
 *   GET  /business/starter?type=                 POST /business/starter { items: [{ name, kind }] }
 *   GET  /business/bills?direction=&from=&to=&party=    POST /business/bills    GET /business/bills/:kind/:id/lines
 *   POST /business/bills/:kind/:id/cancel { reason }
 *   GET  /business/payments?from=&to=            POST /business/payments    POST /business/payments/:id/undo
 *   GET  /business/staff?find=                   POST /business/staff       PATCH|DELETE /business/staff/:id
 *   GET  /business/pay?month=                    POST /business/pay         POST /business/pay/:id/undo
 *   GET  /business/summary?from=&to=
 *   POST /business/extra { upiId?, logo? }        the UPI ID and logo printed on bills (GET /business/state has them)
 *   POST /business/opening { date?, cash?, bank?, owedBy: [{ name, phone?, amount }], owedTo: [...] }   day-one balances
 *   GET  /business/bills/:kind/:id/print          what a printed bill shows
 *   POST /business/import/read { fileName, data (base64) }   the first sheet of an .xlsx or .csv: headers and rows
 *   POST /business/import { what: customers|suppliers|products, rows: [{ name, phone?, ..., owes? }] }
 *   POST /business/sample                         a sample business, into an empty one only
 *   POST /business/sample/remove                  removes the sample (and anything added to it)
 *   GET  /business/stock, POST /business/stock/count { date?, counts: [{ itemId, counted }] }, POST /business/stock/reorder
 *   GET  /business/repeats[?due=YYYY-MM], POST /business/repeats (new or { id, ... }), POST /business/repeats/:id/delete,
 *   POST /business/repeats/make { month, bills: [{ id, lines? }] }   the month's monthly bills, each at most once
 *   POST /business/reminded { partyId }           someone was reminded of what they owe, today
 */
import { HttpError } from '../contracts.ts'
import type { Ctx, Router, SqlDb } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { personalFor } from '../personal/edition.ts'
import { DRAFT_NOTICE, T, dateOf, guarded, invalid, isObj, oneOf } from '../ledger/core.ts'
import { getBusiness, putBusiness } from '../gst/reference.ts'
import { starterFor } from '../../../src/platform/business-starter.ts'
import {
  addStarter, billLines, billPrint, getExtra, putExtra, readOpening, recordOpening, cancelBill, ensureBooks, listItems2, listParties, listPayments, listStaff, monthOf, paySheet, readBill, readPay, readPayment, recordBill, recordPay, recordPayment, register,
  registration, removeStaff, saveItem2, saveParty2, saveStaff, summary, today, undoPay, undoPayment,
} from './service.ts'
import { deleteRepeat, dueRepeats, listRepeats, makeRepeats, markReminded, recordCount, reminded, saveRepeat, setReorder, startedOn, stockList } from './upkeep.ts'
import { IMPORT_MAX_BYTES, addSample, importItems, importParties, isSample, readSheet, removeSample } from './onboarding.ts'

export function businessRoutes(router: Router, services: CoreServices): void {
  const db = (): SqlDb => {
    if (!personalFor(services).personal) throw new HttpError(404, 'not-found', 'Unknown API route.')
    const d = services.state.db
    if (!d) throw new HttpError(503, 'unavailable', 'The database is not configured yet.')
    return d
  }
  const body = (ctx: Ctx): Record<string, unknown> => {
    if (!isObj(ctx.body)) throw invalid('Request body must be a JSON object.')
    return ctx.body
  }
  const by = (ctx: Ctx): string => ctx.user!.user.id
  const q = (ctx: Ctx, k: string): string => ctx.query.get(k) ?? ''
  const qDate = (ctx: Ctx, k: string): string | null => (q(ctx, k) ? dateOf(q(ctx, k), k, k) : null)
  const add = (method: string, path: string, fn: (ctx: Ctx, d: SqlDb) => Promise<unknown>) =>
    router.add(method as 'GET', path, async (ctx) => { const d = db(); return guarded(() => fn(ctx, d)) }, { auth: 'user' })

  add('GET', '/business/state', async (_ctx, d) => {
    const [business, reg, staff, parties, items, extra] = await Promise.all([getBusiness(d), registration(d), listStaff(d), listParties(d), listItems2(d), getExtra(d)])
    const bills = await d.query<{ n: number }>(`SELECT (SELECT count(*) FROM ${T('ab_biz_bills')} WHERE NOT opening) + (SELECT count(*) FROM ${T('ab_gst_documents')} WHERE state <> 'draft') AS n`)
    const pays = await d.query<{ p: number; s: number }>(`SELECT (SELECT count(*) FROM ${T('ab_biz_payments')} WHERE NOT reversed)::int AS p, (SELECT count(*) FROM ${T('ab_biz_pay')})::int AS s`)
    const years = await d.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${T('ab_led_years')}`)
    return {
      business, extra, sample: await isSample(d), startedOn: await startedOn(d), reminded: await reminded(d), registration: reg, booksReady: Number(years[0]?.n) > 0, notice: DRAFT_NOTICE,
      counts: { staff: staff.filter((s) => s.active).length, customers: parties.filter((p) => p.role !== 'supplier').length, suppliers: parties.filter((p) => p.role !== 'customer').length, items: items.length, bills: Number(bills[0]?.n ?? 0), payments: Number(pays[0]?.p ?? 0), pay: Number(pays[0]?.s ?? 0) },
    }
  })
  add('POST', '/business/start', async (ctx, d) => {
    const b = body(ctx)
    await ensureBooks(d, today(), by(ctx))
    const business = await putBusiness(d, { regType: 'unregistered', ...b, gstin: b.regType === 'unregistered' || !b.regType ? '' : b.gstin })
    return { business, registration: await registration(d) }
  })

  add('GET', '/business/parties', async (ctx, d) => ({ items: await listParties(d, { role: q(ctx, 'role') || undefined, find: q(ctx, 'find') }) }))
  add('POST', '/business/parties', async (ctx, d) => ({ party: await saveParty2(d, null, body(ctx)) }))
  add('PATCH', '/business/parties/:id', async (ctx, d) => ({ party: await saveParty2(d, ctx.params.id, body(ctx)) }))

  add('GET', '/business/items', async (ctx, d) => ({ items: await listItems2(d, q(ctx, 'find')) }))
  add('POST', '/business/items', async (ctx, d) => ({ item: await saveItem2(d, null, body(ctx), by(ctx)) }))
  add('PATCH', '/business/items/:id', async (ctx, d) => ({ item: await saveItem2(d, ctx.params.id, body(ctx), by(ctx)) }))

  add('GET', '/business/starter', async (ctx) => ({ items: starterFor(q(ctx, 'type')) }))
  add('POST', '/business/starter', async (ctx, d) => {
    const b = body(ctx)
    if (!Array.isArray(b.items)) throw invalid('items is a list of { name, kind }.', 'items')
    return { added: await addStarter(d, b.items.filter(isObj).map((x) => ({ name: String(x.name ?? ''), kind: x.kind === 'service' ? 'service' : 'goods', price: x.price === undefined || x.price === '' ? undefined : String(x.price).slice(0, 20) }))) }
  })

  add('GET', '/business/bills', async (ctx, d) => ({
    items: await register(d, { direction: q(ctx, 'direction') ? oneOf(q(ctx, 'direction'), ['sale', 'purchase'], 'direction', 'direction') : undefined, from: qDate(ctx, 'from'), to: qDate(ctx, 'to'), partyId: q(ctx, 'party') || null }),
  }))
  add('POST', '/business/bills', async (ctx, d) => ({ bill: await recordBill(d, readBill(body(ctx)), by(ctx)) }))
  add('GET', '/business/bills/:kind/:id/print', async (ctx, d) => ({ bill: await billPrint(d, oneOf(ctx.params.kind, ['bill', 'gst'], 'kind', 'kind'), ctx.params.id, DRAFT_NOTICE) }))
  add('POST', '/business/extra', async (ctx, d) => ({ extra: await putExtra(d, body(ctx)) }))
  add('POST', '/business/opening', async (ctx, d) => ({ opening: await recordOpening(d, readOpening(body(ctx)), by(ctx)) }))
  router.add('POST', '/business/import/read', async (ctx) => {
    const d = db()
    void d
    return guarded(async () => {
      const b = body(ctx)
      return readSheet(String(b.fileName ?? ''), String(b.data ?? ''), b.what === 'suppliers' || b.what === 'products' ? b.what : 'customers')
    })
  }, { auth: 'user', maxBodyMB: Math.ceil((IMPORT_MAX_BYTES * 4) / 3 / 1024 / 1024) + 1 })
  add('POST', '/business/import', async (ctx, d) => {
    const b = body(ctx)
    const what = oneOf(b.what, ['customers', 'suppliers', 'products'], 'what', 'what')
    if (!Array.isArray(b.rows)) throw invalid('rows is a list.', 'rows')
    const rows = b.rows.filter(isObj)
    return { result: what === 'products' ? await importItems(d, rows, by(ctx)) : await importParties(d, what === 'customers' ? 'customer' : 'supplier', rows, by(ctx)) }
  })
  add('POST', '/business/sample', async (ctx, d) => { await addSample(d, by(ctx)); return { ok: true } })
  add('POST', '/business/sample/remove', async (_ctx, d) => { await removeSample(d); return { ok: true } })
  add('GET', '/business/stock', async (_ctx, d) => ({ items: await stockList(d) }))
  add('POST', '/business/stock/count', async (ctx, d) => ({ changes: await recordCount(d, body(ctx), by(ctx)) }))
  add('POST', '/business/stock/reorder', async (ctx, d) => { const b = body(ctx); await setReorder(d, String(b.itemId ?? ''), b.at); return { ok: true } })
  add('GET', '/business/repeats', async (ctx, d) => ({ items: q(ctx, 'due') ? await dueRepeats(d, q(ctx, 'due')) : await listRepeats(d) }))
  add('POST', '/business/repeats', async (ctx, d) => { const b = body(ctx); return { item: await saveRepeat(d, b.id ? String(b.id) : null, b, by(ctx)) } })
  add('POST', '/business/repeats/:id/delete', async (ctx, d) => { await deleteRepeat(d, ctx.params.id); return { ok: true } })
  add('POST', '/business/repeats/make', async (ctx, d) => {
    const b = body(ctx)
    const picks = (Array.isArray(b.bills) ? b.bills : []).filter(isObj).map((x) => ({ id: String(x.id ?? ''), ...(x.lines !== undefined ? { lines: x.lines } : {}) }))
    return { result: await makeRepeats(d, String(b.month ?? ''), picks, by(ctx)) }
  })
  add('POST', '/business/reminded', async (ctx, d) => ({ reminded: await markReminded(d, String(body(ctx).partyId ?? '')) }))
  add('GET', '/business/bills/:kind/:id/lines', async (ctx, d) => ({ lines: await billLines(d, oneOf(ctx.params.kind, ['bill', 'gst'], 'kind', 'kind'), ctx.params.id) }))
  add('POST', '/business/bills/:kind/:id/cancel', async (ctx, d) => {
    const b = isObj(ctx.body) ? ctx.body : {}
    await cancelBill(d, oneOf(ctx.params.kind, ['bill', 'gst'], 'kind', 'kind'), ctx.params.id, String(b.reason ?? '').slice(0, 300), by(ctx))
    return { ok: true }
  })

  add('GET', '/business/payments', async (ctx, d) => ({ items: await listPayments(d, { from: qDate(ctx, 'from'), to: qDate(ctx, 'to') }) }))
  add('POST', '/business/payments', async (ctx, d) => ({ payment: await recordPayment(d, readPayment(body(ctx)), by(ctx)) }))
  add('POST', '/business/payments/:id/undo', async (ctx, d) => { await undoPayment(d, ctx.params.id, by(ctx)); return { ok: true } })

  add('GET', '/business/staff', async (ctx, d) => ({ items: await listStaff(d, q(ctx, 'find')) }))
  add('POST', '/business/staff', async (ctx, d) => ({ staff: await saveStaff(d, null, body(ctx), by(ctx)) }))
  add('PATCH', '/business/staff/:id', async (ctx, d) => ({ staff: await saveStaff(d, ctx.params.id, body(ctx), by(ctx)) }))
  add('DELETE', '/business/staff/:id', async (ctx, d) => ({ result: await removeStaff(d, ctx.params.id) }))

  add('GET', '/business/pay', async (ctx, d) => ({ month: q(ctx, 'month') || monthOf(today()), items: await paySheet(d, q(ctx, 'month') || monthOf(today())) }))
  add('POST', '/business/pay', async (ctx, d) => ({ pay: await recordPay(d, readPay(body(ctx)), by(ctx)) }))
  add('POST', '/business/pay/:id/undo', async (ctx, d) => { await undoPay(d, ctx.params.id, by(ctx)); return { ok: true } })

  add('GET', '/business/summary', async (ctx, d) => {
    const to = qDate(ctx, 'to') ?? today()
    const from = qDate(ctx, 'from') ?? `${to.slice(0, 7)}-01`
    if (from > to) throw invalid('from is on or before to.', 'from')
    return { summary: await summary(d, from, to) }
  })
}
