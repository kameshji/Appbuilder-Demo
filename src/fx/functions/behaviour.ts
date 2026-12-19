import type { FxRecord, FxValue } from '../../contracts.ts'
import { isRecord, toRows, withoutId } from '../values.ts'
import { FxError } from '../errors.ts'
import { def, MANY, NOT_PURE, type CallCtx, type FnDef } from './types.ts'

/** Items for Collect: records stay records, scalars become { Value }, tables are flattened. __id is dropped so the host assigns fresh ids. */
function itemsFrom(c: CallCtx, from: number): FxRecord[] {
  const out: FxRecord[] = []
  for (let i = from; i < c.argc; i++) {
    const v = c.value(i)
    if (v === null) continue
    if (Array.isArray(v)) out.push(...toRows(v).map(withoutId))
    else if (isRecord(v)) out.push(withoutId(v))
    else out.push({ Value: v })
  }
  return out
}

function recordsFrom(c: CallCtx, from: number): FxRecord[] {
  const out: FxRecord[] = []
  for (let i = from; i < c.argc; i++) {
    const v = c.value(i)
    if (v === null) continue
    if (Array.isArray(v)) out.push(...toRows(v))
    else if (isRecord(v)) out.push(v)
    else c.fail(i, "Remove needs records. Use the rows of a collection, like Remove(Contacts, ThisItem)")
  }
  return out
}

function existingRows(c: CallCtx, coll: string): FxRecord[] {
  const rows = c.currentRows(coll)
  if (rows === undefined) return c.fail(0, `Name isn't recognised: ${coll}`)
  return rows
}

function mergeChanges(c: CallCtx, from: number, row?: FxRecord): FxRecord {
  const out: FxRecord = {}
  for (let i = from; i < c.argc; i++) {
    const v = row ? c.row(i, row) : c.value(i)
    if (v === null) continue
    if (!isRecord(v)) return c.fail(i, 'The changes must be a record, like {Name: "Asha"}')
    for (const k of Object.keys(v)) if (k !== '__id' && k !== '__proto__') out[k] = v[k]!
  }
  return out
}

function upsert(rows: FxRecord[], rec: FxRecord): FxRecord[] {
  const id = rec.__id
  if (typeof id === 'string') {
    const idx = rows.findIndex((r) => r.__id === id)
    if (idx >= 0) {
      const next = rows.slice()
      next[idx] = rec
      return next
    }
  }
  return [...rows, rec]
}

const KINDS: Record<string, 'info' | 'success' | 'warning' | 'error'> = {
  information: 'info', info: 'info', success: 'success', warning: 'warning', error: 'error',
}

/** the row id of a record argument (Share / Unshare) */
function rowIdOf(c: CallCtx, i: number, fn: string): string {
  const rec = c.value(i)
  if (!isRecord(rec)) return c.fail(i, `${fn} needs a row as its first argument, like ${fn}(Gallery1.Selected, "asha@example.com")`)
  const id = typeof rec.__id === 'string' ? rec.__id : typeof rec.id === 'string' ? rec.id : ''
  if (!id) return c.fail(i, `${fn} needs a saved row (this record has no id)`)
  return id
}

/** the record of Print / GeneratePdf: a row (its id) or an id as text */
function printRowId(c: CallCtx, i: number, fn: string): string {
  const v = c.value(i)
  if (typeof v === 'string' && v.trim()) return v.trim()
  if (isRecord(v)) {
    const id = typeof v.__id === 'string' ? v.__id : typeof v.id === 'string' ? v.id : ''
    if (id) return id
    return c.fail(i, `${fn} needs a saved row (this record has no id)`)
  }
  return c.fail(i, `${fn} needs a row, like ${fn}("Inspection report", Gallery1.Selected)`)
}

/** a user or team argument: email, id or team code as text, or a record with Email / Id / Code */
function principalOf(c: CallCtx, i: number, fn: string): string {
  const v = c.value(i)
  if (typeof v === 'string' && v.trim()) return v.trim()
  if (isRecord(v)) {
    for (const k of ['Id', 'Email', 'Code', 'id', 'email']) {
      const x = v[k]
      if (typeof x === 'string' && x.trim()) return x.trim()
    }
  }
  return c.fail(i, `${fn} needs a person (email or User() record) or a team (code or team record)`)
}

export const behaviourFns: FnDef[] = [
  def('Share', 'Share(record, userOrTeam [, access])', 'Shares one row with a person (email, or a record such as User()) or a team (its code) for "Read" (default) or "Edit". You must own the row or have the Share privilege; sharing must be on for the table.', 2, 3, (c) => {
    const id = rowIdOf(c, 0, 'Share')
    const who = principalOf(c, 1, 'Share')
    const a = c.argc > 2 ? c.text(2).trim().toLowerCase() : 'read'
    const access = a === 'read' ? 'read' : a === 'edit' || a === 'update' || a === 'readwrite' || a === 'write' ? 'update' : c.fail(2, 'The access must be "Read" or "Edit"')
    if (!c.host!.share) return c.fail(null, 'Sharing is not available here', true)
    c.host!.share(id, who, access)
    return null
  }, 'behaviour'),
  def('Unshare', 'Unshare(record, userOrTeam)', 'Stops sharing one row with a person or a team.', 2, 2, (c) => {
    const id = rowIdOf(c, 0, 'Unshare')
    const who = principalOf(c, 1, 'Unshare')
    if (!c.host!.unshare) return c.fail(null, 'Sharing is not available here', true)
    c.host!.unshare(id, who)
    return null
  }, 'behaviour'),
  def('Set', 'Set(variable, value)', 'Sets a global variable.', 2, 2, (c) => {
    const name = c.nameOf(0)
    const value = c.value(1)
    c.host!.setVar(name, value)
    c.session.vars.set(name, value)
    return null
  }, 'behaviour'),
  def('UpdateContext', 'UpdateContext({ name: value, ... })', 'Sets context variables for the current screen.', 1, 1, (c) => {
    const rec = c.value(0)
    if (!isRecord(rec)) return c.fail(0, 'UpdateContext needs a record, like UpdateContext({count: 1})')
    c.host!.updateContext(rec)
    for (const k of Object.keys(rec)) c.session.vars.set(k, rec[k]!)
    return null
  }, 'behaviour'),
  def('Collect', 'Collect(collection, item [, item2, ...])', 'Adds records (or the rows of a table) to a collection.', 2, MANY, (c) => {
    const name = c.nameOf(0)
    const items = itemsFrom(c, 1)
    c.host!.collect(name, items, false)
    const rows = [...(c.currentRows(name) ?? []), ...items]
    c.session.colls.set(name, rows)
    return items
  }, 'behaviour'),
  def('ClearCollect', 'ClearCollect(collection, table)', 'Replaces the contents of a collection.', 2, MANY, (c) => {
    const name = c.nameOf(0)
    const items = itemsFrom(c, 1)
    c.host!.collect(name, items, true)
    c.session.colls.set(name, items)
    return items
  }, 'behaviour'),
  def('Clear', 'Clear(collection)', 'Removes every row from a collection.', 1, 1, (c) => {
    const name = c.nameOf(0)
    c.host!.clear(name)
    c.session.colls.set(name, [])
    return null
  }, 'behaviour'),
  def('Remove', 'Remove(collection, record [, record2, ...])', 'Removes records from a collection.', 2, MANY, (c) => {
    const name = c.nameOf(0)
    const recs = recordsFrom(c, 1)
    c.host!.remove(name, recs)
    const ids = new Set(recs.map((r) => r.__id).filter((x): x is string => typeof x === 'string'))
    const cur = c.currentRows(name)
    if (cur) c.session.colls.set(name, cur.filter((r) => !(typeof r.__id === 'string' && ids.has(r.__id)) && !recs.includes(r)))
    return null
  }, 'behaviour'),
  def('RemoveIf', 'RemoveIf(collection, condition)', 'Removes every row where the condition is true.', 2, 2, (c) => {
    const name = c.nameOf(0)
    const rows = existingRows(c, name)
    const gone = rows.filter((r) => c.rowBool(1, r))
    if (gone.length) {
      c.host!.remove(name, gone)
      c.session.colls.set(name, rows.filter((r) => !gone.includes(r)))
    }
    return null
  }, 'behaviour'),
  def('UpdateIf', 'UpdateIf(collection, condition, changes)', 'Changes every row where the condition is true.', 3, MANY, (c) => {
    const name = c.nameOf(0)
    const rows = existingRows(c, name)
    const next = rows.slice()
    rows.forEach((r, i) => {
      if (!c.rowBool(1, r)) return
      const changes = mergeChanges(c, 2, r)
      const stored = c.host!.patch(name, r, changes)
      next[i] = stored
    })
    c.session.colls.set(name, next)
    return null
  }, 'behaviour'),
  {
    ...def('Patch', 'Patch(collection, base, changes) or Patch(record, changes)', 'Changes a record, or creates a new one when base is Defaults(collection). Returns the stored record. With a record as the first argument it only merges the records and returns the result.', 2, MANY, (c) => {
    const name = c.nameOf(0)
    const baseV = c.value(1)
    if (baseV !== null && !isRecord(baseV)) return c.fail(1, 'Patch needs a record as its second argument, like Defaults(Contacts) or a row')
    const base: FxRecord = baseV ?? {}
    const changes = mergeChanges(c, 2)
    const stored = c.host!.patch(name, base, changes)
    const cur = c.currentRows(name) ?? []
    c.session.colls.set(name, upsert(cur, stored))
    return stored
  }, 'behaviour'),
    tryPure(c) {
      // Patch(record, record, ...): a pure merge. Anything that is not clearly a record uses the collection form.
      let first: FxValue
      try {
        first = c.value(0)
      } catch {
        return NOT_PURE
      }
      if (!isRecord(first)) return NOT_PURE
      const out: FxRecord = { ...first }
      for (let i = 1; i < c.argc; i++) {
        const v = c.value(i)
        if (v === null) continue
        if (!isRecord(v)) return c.fail(i, 'The changes must be a record, like {Name: "Asha"}')
        for (const k of Object.keys(v)) if (k !== '__id' && k !== '__proto__') out[k] = v[k]!
      }
      return out
    },
  },
  def('SendNotification', 'SendNotification(user, title [, body] [, link])', 'Sends an in-app notification (the bell) to a person in this environment: user is an email, a user id or a record such as User(). link is a link inside Appbuilder such as "#u". Unlike Notify, it reaches the other person; it is rate-limited.', 2, 4, (c) => {
    const who = principalOf(c, 0, 'SendNotification')
    const title = c.text(1).trim()
    if (!title) return c.fail(1, 'The title must not be empty')
    const body = c.argc > 2 ? c.text(2) : ''
    const link = c.argc > 3 ? c.text(3).trim() : ''
    if (link && !link.startsWith('#')) return c.fail(3, 'The link must be a link inside Appbuilder that starts with #, such as "#u"')
    if (!c.host!.sendNotification) return c.fail(null, 'Notifications are not available here', true)
    c.host!.sendNotification(who, title, body, link)
    return null
  }, 'behaviour'),
  def('RunFlow', 'RunFlow(flow, inputs [, options])', 'Starts a run of a flow that people and apps may start (server mode) and returns its run id. inputs is a record of the flow\'s inputs, like {Order: ThisItem.id}. options: {Wait: true, Timeout: 10, Result: "Answer"} puts the flow\'s response (its Respond step) in the global variable Answer (default FlowResult) when it arrives. You need the permission to run the flow.', 2, 3, (c) => {
    const name = c.text(0).trim()
    if (!name) return c.fail(0, 'Name the flow to run')
    const inputs = c.value(1)
    if (inputs !== null && !isRecord(inputs)) return c.fail(1, 'The inputs must be a record, like {Qty: 2}')
    const o = c.argc > 2 ? c.value(2) : null
    if (o !== null && !isRecord(o)) return c.fail(2, 'The options must be a record, like {Wait: true}')
    const opt = (o ?? {}) as FxRecord
    const wait = opt.Wait === true
    const timeout = typeof opt.Timeout === 'number' ? Math.max(1, Math.min(30, opt.Timeout)) : 10
    const result = typeof opt.Result === 'string' && opt.Result.trim() ? opt.Result.trim() : 'FlowResult'
    if (!c.host!.runFlow) return c.fail(null, 'Flows run on the server: RunFlow is not available here (demo mode).', true)
    return c.host!.runFlow(name, (inputs ?? {}) as FxRecord, { wait, timeoutSeconds: timeout, result })
  }, 'behaviour'),
  def('Print', 'Print(template [, record])', 'Opens the PDF of a print template (server mode) in a new tab; on a phone it is shared or downloaded. record is the row to print (its template has a record source), like Print("Inspection report", Gallery1.Selected). The document is made on the server with your access.', 1, 2, (c) => {
    const t = c.text(0).trim()
    if (!t) return c.fail(0, 'Name the print template')
    const id = c.argc > 1 && c.value(1) !== null ? printRowId(c, 1, 'Print') : null
    if (!c.host!.print) return c.fail(null, 'Print templates are made on the server: Print is not available here (demo mode).', true)
    c.host!.print(t, id)
    return null
  }, 'behaviour'),
  def('GeneratePdf', 'GeneratePdf(template [, record])', 'Makes the PDF of a print template on the server and returns a file token at once: put it in a file column with Patch, e.g. Patch(Inspections, ThisItem, {Report: GeneratePdf("Inspection report", ThisItem)}). The token is kept 24 hours.', 1, 2, (c) => {
    const t = c.text(0).trim()
    if (!t) return c.fail(0, 'Name the print template')
    const id = c.argc > 1 && c.value(1) !== null ? printRowId(c, 1, 'GeneratePdf') : null
    if (!c.host!.generateFile) return c.fail(null, 'Print templates are made on the server: GeneratePdf is not available here (demo mode).', true)
    return c.host!.generateFile('pdf', t, id)
  }, 'behaviour'),
  def('GenerateDocx', 'GenerateDocx(template [, record])', 'Fills a Word print template (.docx) on the server and returns a file token at once, like GeneratePdf. There is no conversion of Word files to PDF.', 1, 2, (c) => {
    const t = c.text(0).trim()
    if (!t) return c.fail(0, 'Name the print template')
    const id = c.argc > 1 && c.value(1) !== null ? printRowId(c, 1, 'GenerateDocx') : null
    if (!c.host!.generateFile) return c.fail(null, 'Print templates are made on the server: GenerateDocx is not available here (demo mode).', true)
    return c.host!.generateFile('docx', t, id)
  }, 'behaviour'),
  def('Navigate', 'Navigate(Screen)', 'Goes to another screen.', 1, 2, (c) => {
    c.host!.navigate(c.nameOf(0))
    return null
  }, 'behaviour'),
  def('Back', 'Back()', 'Returns to the previous screen.', 0, 0, (c) => {
    c.host!.back()
    return null
  }, 'behaviour'),
  def('Notify', 'Notify(message [, NotificationType])', 'Shows a message to the user.', 1, 2, (c) => {
    const msg = c.text(0)
    let kind: 'info' | 'success' | 'warning' | 'error' = 'info'
    if (c.argc > 1) {
      const k = KINDS[c.text(1).trim().toLowerCase()]
      if (!k) return c.fail(1, 'Notification type must be NotificationType.Information, Success, Warning or Error')
      kind = k
    }
    c.host!.notify(msg, kind)
    return null
  }, 'behaviour'),
  def('Reset', 'Reset(component)', 'Puts an input UI component back to its default value.', 1, 1, (c) => {
    c.host!.reset(c.nameOf(0))
    return null
  }, 'behaviour'),
  def('Refresh', 'Refresh(table)', 'Reloads a table from storage.', 1, 1, (c) => {
    c.host!.refresh(c.nameOf(0))
    return null
  }, 'behaviour'),
  def('SubmitForm', 'SubmitForm(Form)', 'Saves the data entered in a form.', 1, 1, (c) => { c.host!.form('submit', c.nameOf(0)); return null }, 'behaviour'),
  def('ResetForm', 'ResetForm(Form)', 'Puts every field of a form back to its starting value.', 1, 1, (c) => { c.host!.form('reset', c.nameOf(0)); return null }, 'behaviour'),
  def('NewForm', 'NewForm(Form)', 'Switches a form to New mode with empty fields.', 1, 1, (c) => { c.host!.form('new', c.nameOf(0)); return null }, 'behaviour'),
  def('EditForm', 'EditForm(Form)', 'Switches a form to Edit mode.', 1, 1, (c) => { c.host!.form('edit', c.nameOf(0)); return null }, 'behaviour'),
  def('ViewForm', 'ViewForm(Form)', 'Switches a form to View mode.', 1, 1, (c) => { c.host!.form('view', c.nameOf(0)); return null }, 'behaviour'),
  def('Select', 'Select(component)', 'Runs the OnSelect of a UI component.', 1, 1, (c) => { c.host!.select(c.nameOf(0)); return null }, 'behaviour'),
  def('SetFocus', 'SetFocus(component)', 'Moves the keyboard focus to a UI component.', 1, 1, (c) => { c.host!.setFocus(c.nameOf(0)); return null }, 'behaviour'),
  def('Launch', 'Launch(url)', 'Opens a web address.', 1, 1, (c) => { c.host!.launch(c.text(0)); return null }, 'behaviour'),
  def('Download', 'Download(url [, fileName])', 'Starts a download from a web address. A "data:" address the formula made (for example "data:text/csv;charset=utf-8," & EncodeUrl(csv)) is saved as a file named fileName on the computer, or shared on a phone.', 1, 2, (c) => {
    const url = c.text(0)
    if (c.host!.download) c.host!.download(url, c.argc > 1 ? c.text(1) : '')
    else c.host!.launch(url)
    return null
  }, 'behaviour'),
  def('Copy', 'Copy(text)', 'Copies text to the clipboard.', 1, 1, (c) => { c.host!.copy(c.text(0)); return null }, 'behaviour'),
  def('Trace', 'Trace(message [, data])', 'Writes a line to the debug console.', 1, 2, (c) => {
    const msg = c.text(0)
    if (c.argc > 1) c.host!.trace(msg, c.value(1))
    else c.host!.trace(msg)
    return null
  }, 'behaviour'),
  def('Exit', 'Exit()', 'Closes the running app.', 0, 0, (c) => { c.host!.exit(); return null }, 'behaviour'),
  def('Concurrent', 'Concurrent(action1, action2, ...)', 'Runs several actions. Every action runs even when one fails; the first failure is then reported.', 1, MANY, (c) => {
    let first: unknown
    for (let i = 0; i < c.argc; i++) {
      try {
        c.value(i)
      } catch (e) {
        if (!(e instanceof FxError) || e.fatal) throw e
        if (first === undefined) first = e
      }
    }
    if (first !== undefined) throw first
    return null
  }, 'behaviour'),
]

