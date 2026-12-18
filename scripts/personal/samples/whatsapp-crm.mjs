#!/usr/bin/env node
/**
 * DEVELOPER TOOL: writes the built-in template "WhatsApp CRM" (builtin.pa-whatsapp-crm), the one built-in template PA
 * Studio lists in its Marketplace (docs/plan/pa-whatsapp-crm.md), and seals it:
 *
 *   node scripts/personal/samples/whatsapp-crm.mjs
 *
 * writes server/core/templates/builtin/pa-whatsapp-crm.json and runs `node server/core/templates/manifest.ts --write`.
 * Run it again after a change here; the output is the same on every run (UI component ids come from their names).
 *
 * A self-contained solution pack (no dependencies): three tables (contacts and leads, notes and activity, message
 * templates), a designed desktop app (pipeline board, contacts with their notes, follow-ups, message templates) and a
 * phone app, made with the design kit (kit.mjs). Formulas use slot tokens (Slot_Contacts, Slot_Contacts_Name ...),
 * which the install rewrites to the tables it creates.
 *
 * "Message on WhatsApp" only opens a wa.me link (Launch) with the chosen message filled in: the person presses Send in
 * WhatsApp themselves. Nothing here sends, reads or connects to WhatsApp. Every name, number and business in the SAMPLE
 * rows is made up (phone numbers +91 90000 1xxxx).
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { C, TONE, W, H, RAIL, TOP, q, geo, node, rect, label, icon, button, chrome, stat, money, screen, group } from './kit.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const OUT_FILE = path.join(root, 'server', 'core', 'templates', 'builtin', 'pa-whatsapp-crm.json')

/* ------------------------------------------------------------------ tokens */

const CT = 'Slot_Contacts'
const NT = 'Slot_Notes'
const MT = 'Slot_Messages'
const c = (x) => `Slot_Contacts_${x}`
const n = (x) => `Slot_Notes_${x}`
const m = (x) => `Slot_Messages_${x}`

export const STAGES = ['New lead', 'Contacted', 'Interested', 'Quote sent', 'Won', 'Lost']
const STAGE_TONES = [['New lead', 'blue'], ['Contacted', 'grey'], ['Interested', 'amber'], ['Quote sent', 'blue'], ['Won', 'green'], ['Lost', 'red']]
const SOURCES = ['WhatsApp', 'Walk-in', 'Referral', 'Instagram', 'Facebook', 'Website', 'Phone call', 'Other']
const KINDS = ['Note', 'WhatsApp', 'Call', 'Visit', 'Follow-up']
const LANGS = ['English', 'Hinglish', 'Hindi']
const list = (xs) => `[${xs.map(q).join(', ')}]`

/** open: neither won nor lost */
const OPEN = `${c('Stage')} <> "Won" && ${c('Stage')} <> "Lost"`
/** the digits wa.me wants: the number without +, spaces or dashes; a 10-digit Indian number gets 91 in front */
const digits = (phone) => `With({d: Concat(MatchAll(Coalesce(${phone}, ""), "[0-9]"), FullMatch)}, If(Len(d) = 10, "91" & d, Len(d) = 11 && Left(d, 1) = "0", "91" & Mid(d, 2), d))`
/** a contact's name as a person reads it: without the SAMPLE label of the sample rows (avatars, {name}) */
const plain = (nameFx) => `If(StartsWith(${nameFx}, "SAMPLE "), Mid(${nameFx}, 8), ${nameFx})`
/** a message template's text with {name} and {amount} filled in for a contact (record expression) */
const fill = (body, who) => `Substitute(Substitute(Coalesce(${body}, ""), "{name}", ${plain(`${who}.${c('Name')}`)}), "{amount}", Text(Coalesce(${who}.${c('DealValue')}, 0), "#,##0"))`
const waUrl = (phone, text) => `"https://wa.me/" & ${digits(phone)} & "?text=" & EncodeUrl(${text})`
/** after a WhatsApp link was opened: last contacted now, a new lead becomes Contacted, a line in the notes */
const logWhatsApp = (who, title) => `Patch(${CT}, LookUp(${CT}, id = ${who}.id), {${c('LastContacted')}: Now(), ${c('Stage')}: If(${who}.${c('Stage')} = "New lead", "Contacted", ${who}.${c('Stage')})}); Patch(${NT}, Defaults(${NT}), {${n('Note')}: "WhatsApp opened: " & ${title}, ${n('Kind')}: "WhatsApp", ${n('Contact')}: ${who}.id, ${n('At')}: Now()})`

const stageChip = (name, x, y, w, valueFx, p = {}) => {
  const sw = (i) => `Switch(${valueFx}, ${STAGE_TONES.map(([v, t]) => `${q(v)}, ${TONE[t][i]}`).join(', ')}, ${TONE.grey[i]})`
  return node(name, 'Badge', { ...geo(x, y, w, 24), Text: `=${valueFx}`, Size: '=12', TextColor: `=${sw(0)}`, Color: `=${sw(1)}`, ...p })
}
/** the follow-up chip: overdue (red), today (indigo), later (grey) */
const dueText = (d) => `If(IsBlank(${d}), "No follow-up", ${d} < Today(), "Overdue " & Text(DateDiff(${d}, Today(), "Days")) & "d", ${d} = Today(), "Due today", "Due " & Text(${d}, "d mmm"))`
const dueTone = (d, i) => `If(IsBlank(${d}), ${TONE.grey[i]}, ${d} < Today(), ${TONE.red[i]}, ${d} = Today(), ${TONE.blue[i]}, ${TONE.grey[i]})`
const dueChip = (name, x, y, w, d, p = {}) => node(name, 'Badge', { ...geo(x, y, w, 24), Text: `=${dueText(d)}`, Size: '=12', TextColor: `=${dueTone(d, 0)}`, Color: `=${dueTone(d, 1)}`, ...p })
const field = (name, x, y, w, title, valueFx, p = {}) => [
  label(`${name}Label`, x, y, w, 18, `=${q(title)}`, { Size: '=12', Color: C.muted, ...p }),
  label(`${name}Value`, x, y + 20, w, 24, valueFx, { Size: '=14', ...p }),
]
const fieldLabel = (name, x, y, w, text, p = {}) => label(name, x, y, w, 20, `=${q(text)}`, { Size: '=13', FontWeight: '=FontWeight.Semibold', ...p })
const outline = { Style: '=ButtonStyle.Outline' }
const ghost = { Style: '=ButtonStyle.Ghost' }

/* ------------------------------------------------------------------ the desktop app */

const APP = { name: 'WhatsApp CRM', icon: 'MessageCircle', foot: 'Messages open in WhatsApp' }
const NAV = [
  { screen: 'PipelineScreen', label: 'Pipeline', icon: 'Columns3' },
  { screen: 'ContactsScreen', label: 'Contacts', icon: 'Users' },
  { screen: 'FollowUpsScreen', label: 'Follow-ups', icon: 'CalendarClock' },
  { screen: 'MessagesScreen', label: 'Message templates', icon: 'MessageSquareText' },
]
const X0 = RAIL + 28
const CW = W - RAIL - 56

function pipeline() {
  const k = chrome('Pp', APP, NAV, 'PipelineScreen', 'Pipeline', `=Text(CountRows(Filter(${CT}, ${OPEN}))) & " open deals · " & ${money(`Sum(Filter(${CT}, ${OPEN}), ${c('DealValue')})`)} & " in play · " & ${money(`Sum(Filter(${CT}, ${c('Stage')} = "Won"), ${c('DealValue')})`)} & " won"`)
  k.push(button('PpNew', W - 28 - 140, 14, 140, 36, '+ New lead', 'Set(varOpenEdit, true); Navigate(ContactsScreen)'))
  const gap = 12, colW = Math.floor((CW - gap * (STAGES.length - 1)) / STAGES.length)
  const y = TOP + 20
  STAGES.forEach((s, i) => {
    const x = X0 + i * (colW + gap)
    const rows = `Filter(${CT}, ${c('Stage')} = ${q(s)})`
    k.push(group(`PpSum${i}`, x, y, colW, 60, [
      label(`PpSum${i}Label`, 14, 8, colW - 28, 18, `="Deal value"`, { Size: '=12', Color: C.muted }),
      label(`PpSum${i}Value`, 14, 28, colW - 28, 24, `=${money(`Sum(${rows}, ${c('DealValue')})`)}`, { Size: '=17', FontWeight: '=FontWeight.Semibold' }),
    ], { Fill: C.white, BorderColor: C.line, BorderWidth: '=1', Radius: '=10' }))
  })
  const by = y + 60 + 12
  k.push(node('PpBoard', 'Kanban', {
    ...geo(X0, by, CW, H - by - 20),
    // sorted first, then the shown columns added (a Sort over AddColumns is not read right on the first open)
    Items: `=AddColumns(Sort(${CT}, ${c('DealValue')}, SortOrder.Descending), "Line", Coalesce(${c('Company')}, ${c('Phone')}), "Foot", ${money(`Coalesce(${c('DealValue')}, 0)`)})`,
    GroupField: `=${q(c('Stage'))}`, Columns: `=${q(STAGES.join(', '))}`, TitleField: `=${q(c('Name'))}`, DescriptionField: '="Line"', TagField: `=${q(c('Source'))}`, FooterField: '="Foot"',
    ColumnWidth: `=${colW}`, AllowMove: '=true', AccentColor: C.brand,
    OnMove: `=Patch(${CT}, LookUp(${CT}, id = PpBoard.MovedItem.id), {${c('Stage')}: PpBoard.MovedTo}); Notify("Moved to " & PpBoard.MovedTo, NotificationType.Success)`,
    OnSelect: `=Set(varContact, LookUp(${CT}, id = PpBoard.Selected.id)); Navigate(ContactsScreen)`,
    EmptyText: '="No contacts yet: add your first lead"',
  }))
  return screen('PipelineScreen', k)
}

function contacts() {
  const k = chrome('Ct', APP, NAV, 'ContactsScreen', 'Contacts', `=Text(CountRows(${CT})) & " contacts · " & Text(CountRows(Filter(${CT}, ${OPEN}, !IsBlank(${c('NextFollowUp')}), ${c('NextFollowUp')} <= Today()))) & " follow-ups due"`)
  k.push(button('CtNew', W - 28 - 150, 14, 150, 36, '+ New contact', 'Set(varIsNew, true); Set(varEditOpen, true)'))
  const y = TOP + 20, lw = 400, h = H - y - 20
  k.push(node('CtSearch', 'TextInput', { ...geo(X0, y, lw, 40), Placeholder: '="Search name, business, phone or tag"', Default: '=""' }))
  k.push(node('CtFilter', 'SegmentedControl', { ...geo(X0, y + 50, lw, 36), Items: '=["All", "Open", "Won", "Lost"]', Default: '="Open"' }))
  const gy = y + 98
  k.push(node('CtList', 'Gallery', {
    ...geo(X0, gy, lw, H - gy - 20),
    Items: `=Sort(Filter(${CT}, CtSearch.Value in (${c('Name')} & " " & ${c('Company')} & " " & ${c('Phone')} & " " & ${c('Tags')}), Switch(CtFilter.SelectedText, "Open", ${OPEN}, "Won", ${c('Stage')} = "Won", "Lost", ${c('Stage')} = "Lost", true)), ${c('Name')}, SortOrder.Ascending)`,
    TemplateHeight: '=76', Gap: '=8', ShowScrollbar: '=false', OnSelect: '=Set(varContact, CtList.Selected); Reset(CtNoteText)', EmptyText: '="No contact matches"',
  }, [
    rect('CtCard', 0, 0, lw, 76, { BorderColor: `=If(ThisItem.id = varContact.id, ${C.brand.slice(1)}, ${C.line.slice(1)})`, BorderWidth: '=If(ThisItem.id = varContact.id, 2, 1)' }),
    node('CtAvatar', 'Avatar', { ...geo(16, 18, 40, 40), Name: `=${plain(`ThisItem.${c('Name')}`)}`, Size: '=40' }),
    label('CtName', 68, 12, lw - 190, 24, `=ThisItem.${c('Name')}`, { Size: '=15', FontWeight: '=FontWeight.Semibold' }),
    label('CtCompany', 68, 38, lw - 190, 20, `=Coalesce(ThisItem.${c('Company')}, ThisItem.${c('Phone')})`, { Size: '=12', Color: C.muted }),
    stageChip('CtStageChip', lw - 112, 12, 96, `ThisItem.${c('Stage')}`, { Size: '=11' }),
    label('CtValue', lw - 136, 42, 120, 20, `=${money(`Coalesce(ThisItem.${c('DealValue')}, 0)`)}`, { Size: '=12', Color: C.muted, Align: '=Align.Right' }),
  ]))

  // the contact
  const rx = X0 + lw + 20, rw = W - 28 - rx
  const none = '=IsBlank(varContact)'
  const some = '=!IsBlank(varContact)'
  k.push(rect('CtPanel', rx, y, rw, h))
  k.push(label('CtEmpty', rx + 24, y + 24, rw - 48, 24, '="Choose a contact on the left, or add one."', { Size: '=14', Color: C.muted, Visible: none }))
  k.push(node('CtBigAvatar', 'Avatar', { ...geo(rx + 24, y + 24, 56, 56), Name: `=${plain(`varContact.${c('Name')}`)}`, Size: '=56', Visible: some }))
  k.push(label('CtPName', rx + 96, y + 24, rw - 340, 30, `=varContact.${c('Name')}`, { Size: '=20', FontWeight: '=FontWeight.Semibold', Visible: some }))
  k.push(label('CtPWhere', rx + 96, y + 56, rw - 340, 22, `=Coalesce(varContact.${c('Company')}, "No business") & " · from " & Coalesce(varContact.${c('Source')}, "unknown")`, { Size: '=13', Color: C.muted, Visible: some }))
  k.push(label('CtStageLabel', rx + rw - 224, y + 20, 200, 18, '="Stage"', { Size: '=12', Color: C.muted, Visible: some }))
  k.push(node('CtStage', 'Dropdown', { ...geo(rx + rw - 224, y + 40, 200, 40), Items: `=${list(STAGES)}`, Default: `=varContact.${c('Stage')}`, Visible: some,
    OnChange: `=If(!IsBlank(CtStage.SelectedText) && CtStage.SelectedText <> varContact.${c('Stage')}, Patch(${CT}, varContact, {${c('Stage')}: CtStage.SelectedText}); Set(varContact, LookUp(${CT}, id = varContact.id)); Notify("Stage: " & CtStage.SelectedText, NotificationType.Success))` }))
  const ay = y + 100
  k.push(button('CtWhatsApp', rx + 24, ay, 210, 40, 'Message on WhatsApp', 'Set(varWaOpen, true)', { Visible: some }))
  k.push(button('CtEdit', rx + 246, ay, 100, 40, 'Edit', 'Set(varIsNew, false); Set(varEditOpen, true)', { ...outline, Visible: some }))
  k.push(rect('CtDivider', rx + 24, ay + 60, rw - 48, 1, { Fill: C.line, BorderWidth: '=0', Radius: '=0', Visible: some }))
  // details, two columns
  const fy = ay + 80, fw = Math.floor((rw - 48 - 24) / 3)
  const cols = [
    ['CtPhone', 'Phone', `=Coalesce(varContact.${c('Phone')}, "–")`],
    ['CtEmail', 'Email', `=Coalesce(varContact.${c('Email')}, "–")`],
    ['CtDeal', 'Deal value', `=${money(`Coalesce(varContact.${c('DealValue')}, 0)`)}`],
    ['CtLast', 'Last contacted', `=If(IsBlank(varContact.${c('LastContacted')}), "Not yet", Text(varContact.${c('LastContacted')}, "d mmm yyyy, h:mm AM/PM"))`],
    ['CtNext', 'Next follow-up', `=If(IsBlank(varContact.${c('NextFollowUp')}), "None set", Text(varContact.${c('NextFollowUp')}, "dddd d mmm"))`],
    ['CtTags', 'Tags', `=Coalesce(varContact.${c('Tags')}, "–")`],
  ]
  cols.forEach(([nm, t, v], i) => k.push(...field(nm, rx + 24 + (i % 3) * (fw + 12), fy + Math.floor(i / 3) * 56, fw, t, v, { Visible: some })))
  k.push(...field('CtAbout', rx + 24, fy + 112, rw - 48, 'About', `=Coalesce(varContact.${c('Notes')}, "–")`, { Visible: some }))
  // next follow-up
  const uy = fy + 172
  k.push(fieldLabel('CtFollowTitle', rx + 24, uy, 300, 'Set the next follow-up', { Visible: some }))
  k.push(node('CtFollowDate', 'DatePicker', { ...geo(rx + 24, uy + 26, 200, 40), Default: `=Coalesce(varContact.${c('NextFollowUp')}, DateAdd(Today(), 1, "Days"))`, Visible: some }))
  const setFollow = (d) => `Patch(${CT}, varContact, {${c('NextFollowUp')}: ${d}}); Set(varContact, LookUp(${CT}, id = varContact.id)); Notify("Follow-up on " & Text(${d}, "d mmm"), NotificationType.Success)`
  k.push(button('CtFollowSet', rx + 236, uy + 26, 80, 40, 'Set', setFollow('CtFollowDate.SelectedDate'), { Visible: some }))
  k.push(button('CtFollow1', rx + 336, uy + 26, 100, 40, 'Tomorrow', setFollow('DateAdd(Today(), 1, "Days")'), { ...outline, Visible: some }))
  k.push(button('CtFollow3', rx + 446, uy + 26, 100, 40, 'In 3 days', setFollow('DateAdd(Today(), 3, "Days")'), { ...outline, Visible: some }))
  k.push(button('CtFollow7', rx + 556, uy + 26, 110, 40, 'Next week', setFollow('DateAdd(Today(), 7, "Days")'), { ...outline, Visible: some }))
  // notes and activity, newest first
  const ny = uy + 90
  k.push(fieldLabel('CtNotesTitle', rx + 24, ny, 300, 'Notes and activity', { Visible: some }))
  k.push(node('CtNoteText', 'TextInput', { ...geo(rx + 24, ny + 26, rw - 48 - 132, 40), Placeholder: '="Add a note: what was said, what to do next"', Default: '=""', Visible: some }))
  k.push(button('CtNoteAdd', rx + rw - 24 - 120, ny + 26, 120, 40, 'Add note', `If(IsBlank(Trim(CtNoteText.Value)), Notify("Write the note first", NotificationType.Warning), Patch(${NT}, Defaults(${NT}), {${n('Note')}: CtNoteText.Value, ${n('Kind')}: "Note", ${n('Contact')}: varContact.id, ${n('At')}: Now()}); Reset(CtNoteText))`, { ...outline, Visible: some }))
  const gy2 = ny + 80
  k.push(node('CtNotes', 'Gallery', {
    ...geo(rx + 16, gy2, rw - 32, y + h - gy2 - 12), Visible: some,
    Items: `=Sort(Filter(${NT}, ${n('Contact')} = Coalesce(varContact.id, "-")), ${n('At')}, SortOrder.Descending)`,
    TemplateHeight: '=52', Gap: '=4', ShowScrollbar: '=true', Selectable: '=false', EmptyText: '="No notes yet"',
  }, [
    rect('CtNoteDot', 8, 10, 32, 32, { Fill: C.brandSoft, BorderWidth: '=0', Radius: '=16' }),
    icon('CtNoteIcon', 16, 18, 16, 'StickyNote', { Color: C.brand, Icon: `=Switch(ThisItem.${n('Kind')}, "WhatsApp", "MessageCircle", "Call", "Phone", "Visit", "MapPin", "Follow-up", "CalendarCheck", "StickyNote")` }),
    label('CtNoteBody', 52, 4, rw - 32 - 64, 24, `=ThisItem.${n('Note')}`, { Size: '=14' }),
    label('CtNoteWhen', 52, 28, rw - 32 - 64, 18, `=ThisItem.${n('Kind')} & " · " & Text(Coalesce(ThisItem.${n('At')}, ThisItem.createdOn), "d mmm yyyy, h:mm AM/PM")`, { Size: '=12', Color: C.muted }),
  ]))

  // the WhatsApp sheet: choose a message, check it, open WhatsApp (the person presses Send there)
  const sw = 480, sx = W - sw, v = '=varWaOpen'
  const text = 'CtWaText.Value'
  k.push(
    rect('CtWaScrim', 0, 0, W, H, { Fill: '=RGBA(24, 24, 27, 0.28)', BorderWidth: '=0', Radius: '=0', Visible: v }),
    rect('CtWaSheet', sx, 0, sw, H, { Radius: '=0', Visible: v }),
    label('CtWaTitle', sx + 28, 24, sw - 56, 30, '="Message on WhatsApp"', { Size: '=20', FontWeight: '=FontWeight.Semibold', Visible: v }),
    label('CtWaWho', sx + 28, 58, sw - 56, 22, `=varContact.${c('Name')} & " · " & Coalesce(varContact.${c('Phone')}, "no phone number")`, { Size: '=13', Color: C.muted, Visible: v }),
    fieldLabel('CtWaPickLabel', sx + 28, 100, sw - 56, 'Choose a message', { Visible: v }),
    node('CtWaPick', 'Gallery', {
      ...geo(sx + 28, 126, sw - 56, 300), Visible: v,
      Items: `=Sort(${MT}, ${m('Position')}, SortOrder.Ascending)`, TemplateHeight: '=44', Gap: '=6', ShowScrollbar: '=true',
      OnSelect: '=Set(varTpl, CtWaPick.Selected)',
    }, [
      rect('CtWaPickCard', 0, 0, sw - 56, 44, { Fill: `=If(ThisItem.id = varTpl.id, ${C.brandSoft.slice(1)}, ${C.white.slice(1)})`, BorderColor: `=If(ThisItem.id = varTpl.id, ${C.brand.slice(1)}, ${C.line.slice(1)})`, Radius: '=8' }),
      label('CtWaPickTitle', 14, 10, sw - 56 - 130, 24, `=ThisItem.${m('Title')}`, { Size: '=14', FontWeight: '=FontWeight.Semibold' }),
      label('CtWaPickLang', sw - 56 - 112, 12, 100, 20, `=ThisItem.${m('Language')}`, { Size: '=12', Color: C.muted, Align: '=Align.Right' }),
    ]),
    fieldLabel('CtWaTextLabel', sx + 28, 444, sw - 56, 'Message (you can change it)', { Visible: v }),
    node('CtWaText', 'TextArea', { ...geo(sx + 28, 470, sw - 56, 190), Default: `=${fill(`varTpl.${m('Body')}`, 'varContact')}`, Rows: '=7', Visible: v }),
    label('CtWaNote', sx + 28, 672, sw - 56, 60, '="WhatsApp opens with this message ready. Check it and press Send there yourself. The contact is marked as contacted now."', { Size: '=12', Color: C.muted, Visible: v }),
    button('CtWaGo', sx + 28, H - 76, 200, 44, 'Open WhatsApp',
      `If(IsBlank(${digits(`varContact.${c('Phone')}`)}), Notify("Add a phone number to this contact first", NotificationType.Warning), Launch(${waUrl(`varContact.${c('Phone')}`, text)}); ${logWhatsApp('varContact', `varTpl.${m('Title')}`)}; Set(varContact, LookUp(${CT}, id = varContact.id)); Set(varWaOpen, false); Notify("WhatsApp opened. Press Send there.", NotificationType.Success))`, { Visible: v }),
    button('CtWaCancel', sx + 240, H - 76, 120, 44, 'Cancel', 'Set(varWaOpen, false)', { ...ghost, Visible: v }),
  )

  // the contact sheet: new or edit
  const ex = W - sw, e = '=varEditOpen'
  const val = (newV, editV) => `=If(varIsNew, ${newV}, ${editV})`
  const ey = (i) => 92 + i * 66
  const fields = `{${c('Name')}: Trim(CtEdName.Value), ${c('Phone')}: Trim(CtEdPhone.Value), ${c('Email')}: Trim(CtEdEmail.Value), ${c('Company')}: Trim(CtEdCompany.Value), ${c('Source')}: CtEdSource.SelectedText, ${c('Stage')}: CtEdStage.SelectedText, ${c('DealValue')}: CtEdValue.Value, ${c('Tags')}: Trim(CtEdTags.Value), ${c('NextFollowUp')}: CtEdFollow.SelectedDate, ${c('Notes')}: CtEdAbout.Value}`
  k.push(
    rect('CtEdScrim', 0, 0, W, H, { Fill: '=RGBA(24, 24, 27, 0.28)', BorderWidth: '=0', Radius: '=0', Visible: e }),
    rect('CtEdSheet', ex, 0, sw, H, { Radius: '=0', Visible: e }),
    label('CtEdTitle', ex + 28, 24, sw - 56, 30, '=If(varIsNew, "New contact", "Edit contact")', { Size: '=20', FontWeight: '=FontWeight.Semibold', Visible: e }),
    label('CtEdHint', ex + 28, 56, sw - 56, 22, '="Phone with the country code, for example +91 98765 43210"', { Size: '=12', Color: C.muted, Visible: e }),
    fieldLabel('CtEdNameLabel', ex + 28, ey(0), 200, 'Name', { Visible: e }),
    node('CtEdName', 'TextInput', { ...geo(ex + 28, ey(0) + 22, sw - 56, 38), Default: val('""', `varContact.${c('Name')}`), Placeholder: '="Full name"', Visible: e }),
    fieldLabel('CtEdPhoneLabel', ex + 28, ey(1), 200, 'Phone', { Visible: e }),
    node('CtEdPhone', 'TextInput', { ...geo(ex + 28, ey(1) + 22, 200, 38), Default: val('"+91 "', `varContact.${c('Phone')}`), Visible: e }),
    fieldLabel('CtEdEmailLabel', ex + 240, ey(1), 200, 'Email', { Visible: e }),
    node('CtEdEmail', 'TextInput', { ...geo(ex + 240, ey(1) + 22, sw - 268, 38), Default: val('""', `varContact.${c('Email')}`), Visible: e }),
    fieldLabel('CtEdCompanyLabel', ex + 28, ey(2), 200, 'Company or business', { Visible: e }),
    node('CtEdCompany', 'TextInput', { ...geo(ex + 28, ey(2) + 22, sw - 56, 38), Default: val('""', `varContact.${c('Company')}`), Visible: e }),
    fieldLabel('CtEdSourceLabel', ex + 28, ey(3), 200, 'Source', { Visible: e }),
    node('CtEdSource', 'Dropdown', { ...geo(ex + 28, ey(3) + 22, 200, 38), Items: `=${list(SOURCES)}`, Default: val('"WhatsApp"', `varContact.${c('Source')}`), Visible: e }),
    fieldLabel('CtEdStageLabel', ex + 240, ey(3), 200, 'Stage', { Visible: e }),
    node('CtEdStage', 'Dropdown', { ...geo(ex + 240, ey(3) + 22, sw - 268, 38), Items: `=${list(STAGES)}`, Default: val('"New lead"', `varContact.${c('Stage')}`), Visible: e }),
    fieldLabel('CtEdValueLabel', ex + 28, ey(4), 200, 'Deal value (₹)', { Visible: e }),
    node('CtEdValue', 'NumberInput', { ...geo(ex + 28, ey(4) + 22, 200, 38), Default: val('0', `Coalesce(varContact.${c('DealValue')}, 0)`), Visible: e }),
    fieldLabel('CtEdFollowLabel', ex + 240, ey(4), 200, 'Next follow-up', { Visible: e }),
    node('CtEdFollow', 'DatePicker', { ...geo(ex + 240, ey(4) + 22, sw - 268, 38), Default: val('DateAdd(Today(), 1, "Days")', `varContact.${c('NextFollowUp')}`), Visible: e }),
    fieldLabel('CtEdTagsLabel', ex + 28, ey(5), 300, 'Tags (comma separated)', { Visible: e }),
    node('CtEdTags', 'TextInput', { ...geo(ex + 28, ey(5) + 22, sw - 56, 38), Default: val('""', `varContact.${c('Tags')}`), Placeholder: '="e.g. Wholesale, Repeat"', Visible: e }),
    fieldLabel('CtEdAboutLabel', ex + 28, ey(6), 300, 'About', { Visible: e }),
    node('CtEdAbout', 'TextArea', { ...geo(ex + 28, ey(6) + 22, sw - 56, 96), Default: val('""', `varContact.${c('Notes')}`), Rows: '=3', Placeholder: '="What they need, how they found you"', Visible: e }),
    button('CtEdSave', ex + 28, H - 76, 160, 44, 'Save contact',
      `If(IsBlank(Trim(CtEdName.Value)), Notify("The name is needed", NotificationType.Warning), If(varIsNew, Set(varContact, Patch(${CT}, Defaults(${CT}), ${fields})), Patch(${CT}, varContact, ${fields}); Set(varContact, LookUp(${CT}, id = varContact.id))); Set(varEditOpen, false); Notify("Contact saved", NotificationType.Success))`, { Visible: e }),
    button('CtEdCancel', ex + 200, H - 76, 120, 44, 'Cancel', 'Set(varEditOpen, false)', { ...ghost, Visible: e }),
  )
  return screen('ContactsScreen', k, { OnVisible: '=Set(varWaOpen, varOpenWa); Set(varEditOpen, varOpenEdit); If(varOpenEdit, Set(varIsNew, true)); Set(varOpenWa, false); Set(varOpenEdit, false)' })
}

function followUps() {
  const due = c('NextFollowUp')
  const k = chrome('Fu', APP, NAV, 'FollowUpsScreen', 'Follow-ups', `=Text(Today(), "dddd d mmmm") & " · " & Text(CountRows(Filter(${CT}, ${OPEN}, !IsBlank(${due}), ${due} <= Today()))) & " to do now"`)
  const y = TOP + 20, sw = (CW - 3 * 16) / 4
  k.push(...stat('FuOverdue', X0, y, sw, 112, 'Overdue', 'AlarmClock', `=Text(CountRows(Filter(${CT}, ${OPEN}, !IsBlank(${due}), ${due} < Today())))`, '="follow-ups past their date"'))
  k.push(...stat('FuToday', X0 + (sw + 16), y, sw, 112, 'Due today', 'CalendarCheck', `=Text(CountRows(Filter(${CT}, ${OPEN}, ${due} = Today())))`, '="people to message today"'))
  k.push(...stat('FuWeek', X0 + 2 * (sw + 16), y, sw, 112, 'Next 7 days', 'CalendarDays', `=Text(CountRows(Filter(${CT}, ${OPEN}, ${due} > Today(), ${due} <= DateAdd(Today(), 7, "Days"))))`, '="coming up this week"'))
  k.push(...stat('FuOpen', X0 + 3 * (sw + 16), y, sw, 112, 'Open pipeline', 'IndianRupee', `=${money(`Sum(Filter(${CT}, ${OPEN}), ${c('DealValue')})`)}`, `=Text(CountRows(Filter(${CT}, ${OPEN}))) & " open deals"`))
  const fy = y + 112 + 20
  k.push(node('FuFilter', 'SegmentedControl', { ...geo(X0, fy, 380, 36), Items: '=["Due now", "Next 7 days", "All open"]', Default: '="Due now"' }))
  const ty = fy + 48, th = H - ty - 20
  k.push(rect('FuTable', X0, ty, CW, th))
  const items = `Sort(Filter(${CT}, ${OPEN}, Switch(FuFilter.SelectedText, "Next 7 days", !IsBlank(${due}) && ${due} > Today() && ${due} <= DateAdd(Today(), 7, "Days"), "All open", true, !IsBlank(${due}) && ${due} <= Today())), ${due}, SortOrder.Ascending)`
  const rw = CW - 16
  k.push(node('FuList', 'Gallery', { ...geo(X0 + 8, ty + 8, rw, th - 16), Items: `=${items}`, TemplateHeight: '=68', Gap: '=0', ShowScrollbar: '=true', Selectable: '=false', EmptyText: '="Nothing due. Well done."' }, [
    rect('FuLine', 12, 67, rw - 24, 1, { Fill: C.line, BorderWidth: '=0', Radius: '=0' }),
    node('FuAvatar', 'Avatar', { ...geo(16, 14, 40, 40), Name: `=${plain(`ThisItem.${c('Name')}`)}`, Size: '=40' }),
    label('FuName', 68, 12, 300, 24, `=ThisItem.${c('Name')}`, { Size: '=15', FontWeight: '=FontWeight.Semibold' }),
    label('FuCompany', 68, 36, 300, 20, `=Coalesce(ThisItem.${c('Company')}, ThisItem.${c('Phone')})`, { Size: '=12', Color: C.muted }),
    button('FuOpenContact', 8, 6, 360, 56, '', `Set(varContact, LookUp(${CT}, id = ThisItem.id)); Navigate(ContactsScreen)`, { ...ghost, Fill: C.none, Tooltip: '="Open the contact"' }),
    stageChip('FuStage', 390, 22, 100, `ThisItem.${c('Stage')}`, { Size: '=11' }),
    dueChip('FuDue', 506, 22, 116, `ThisItem.${due}`, { Size: '=11' }),
    label('FuValue', 640, 22, 120, 24, `=${money(`Coalesce(ThisItem.${c('DealValue')}, 0)`)}`, { Size: '=14' }),
    label('FuLast', 770, 22, 200, 24, `=If(IsBlank(ThisItem.${c('LastContacted')}), "Not contacted yet", "Last " & Text(ThisItem.${c('LastContacted')}, "d mmm"))`, { Size: '=12', Color: C.muted }),
    button('FuWhatsApp', rw - 346, 14, 120, 38, 'WhatsApp', `Set(varContact, LookUp(${CT}, id = ThisItem.id)); Set(varOpenWa, true); Navigate(ContactsScreen)`, { ...outline, Size: '=13' }),
    button('FuLater', rw - 218, 14, 100, 38, '+3 days', `Patch(${CT}, LookUp(${CT}, id = ThisItem.id), {${due}: DateAdd(Today(), 3, "Days")}); Notify("Moved to " & Text(DateAdd(Today(), 3, "Days"), "d mmm"), NotificationType.Success)`, { ...ghost, Size: '=13' }),
    button('FuDone', rw - 110, 14, 96, 38, 'Done', `Patch(${CT}, LookUp(${CT}, id = ThisItem.id), {${due}: Blank(), ${c('LastContacted')}: Now()}); Patch(${NT}, Defaults(${NT}), {${n('Note')}: "Follow-up done", ${n('Kind')}: "Follow-up", ${n('Contact')}: ThisItem.id, ${n('At')}: Now()}); Notify("Done. Set the next follow-up on the contact.", NotificationType.Success)`, { ...ghost, Size: '=13' }),
  ]))
  return screen('FollowUpsScreen', k)
}

function messages() {
  const k = chrome('Ms', APP, NAV, 'MessagesScreen', 'Message templates', `=Text(CountRows(${MT})) & " ready messages · {name} becomes the contact's name, {amount} the deal value"`)
  k.push(button('MsNew', W - 28 - 160, 14, 160, 36, '+ New message', 'Set(varTplNew, true); Set(varTplOpen, true)'))
  const y = TOP + 20, tw = Math.floor((CW - 2 * 16) / 3)
  k.push(node('MsGrid', 'Gallery', {
    ...geo(X0, y, CW, H - y - 20), Items: `=Sort(${MT}, ${m('Position')}, SortOrder.Ascending)`, Layout: '="Grid"', Columns: '=3', TemplateWidth: `=${tw}`, TemplateHeight: '=164', Gap: '=16', ShowScrollbar: '=true',
    OnSelect: '=Set(varTplEdit, MsGrid.Selected); Set(varTplNew, false); Set(varTplOpen, true)',
  }, [
    rect('MsCard', 0, 0, tw, 164),
    rect('MsIconBg', 18, 18, 36, 36, { Fill: C.brandSoft, BorderWidth: '=0', Radius: '=10' }),
    icon('MsIcon', 27, 27, 18, 'MessageSquareText', { Color: C.brand }),
    label('MsCardTitle', 66, 16, tw - 170, 24, `=ThisItem.${m('Title')}`, { Size: '=15', FontWeight: '=FontWeight.Semibold' }),
    label('MsCardLang', 66, 38, tw - 170, 18, `=ThisItem.${m('Language')}`, { Size: '=12', Color: C.muted }),
    label('MsCardEdit', tw - 96, 22, 78, 20, '="Edit"', { Size: '=12', Color: C.brand, Align: '=Align.Right' }),
    label('MsCardBody', 18, 68, tw - 36, 80, `=ThisItem.${m('Body')}`, { Size: '=13', Color: C.muted }),
  ]))
  const sw = 480, sx = W - sw, v = '=varTplOpen'
  const val = (newV, editV) => `=If(varTplNew, ${newV}, ${editV})`
  const rec = `{${m('Title')}: Trim(MsEdTitle.Value), ${m('Body')}: MsEdBody.Value, ${m('Language')}: MsEdLang.SelectedText}`
  k.push(
    rect('MsScrim', 0, 0, W, H, { Fill: '=RGBA(24, 24, 27, 0.28)', BorderWidth: '=0', Radius: '=0', Visible: v }),
    rect('MsSheet', sx, 0, sw, H, { Radius: '=0', Visible: v }),
    label('MsEdHeading', sx + 28, 24, sw - 56, 30, '=If(varTplNew, "New message", "Edit message")', { Size: '=20', FontWeight: '=FontWeight.Semibold', Visible: v }),
    fieldLabel('MsEdTitleLabel', sx + 28, 84, 200, 'Title', { Visible: v }),
    node('MsEdTitle', 'TextInput', { ...geo(sx + 28, 108, sw - 56, 40), Default: val('""', `varTplEdit.${m('Title')}`), Placeholder: '="e.g. Price quote"', Visible: v }),
    fieldLabel('MsEdLangLabel', sx + 28, 164, 200, 'Language', { Visible: v }),
    node('MsEdLang', 'SegmentedControl', { ...geo(sx + 28, 188, sw - 56, 38), Items: `=${list(LANGS)}`, Default: val('"English"', `varTplEdit.${m('Language')}`), Visible: v }),
    fieldLabel('MsEdBodyLabel', sx + 28, 244, 200, 'Message', { Visible: v }),
    node('MsEdBody', 'TextArea', { ...geo(sx + 28, 268, sw - 56, 240), Default: val('"Hello {name}, "', `varTplEdit.${m('Body')}`), Rows: '=9', Visible: v }),
    label('MsEdHint', sx + 28, 520, sw - 56, 44, '="{name} is filled with the contact\'s name and {amount} with the deal value when you open WhatsApp."', { Size: '=12', Color: C.muted, Visible: v }),
    button('MsEdSave', sx + 28, H - 76, 150, 44, 'Save message',
      `If(IsBlank(Trim(MsEdTitle.Value)), Notify("The title is needed", NotificationType.Warning), If(varTplNew, Patch(${MT}, Defaults(${MT}), {${m('Title')}: Trim(MsEdTitle.Value), ${m('Body')}: MsEdBody.Value, ${m('Language')}: MsEdLang.SelectedText, ${m('Position')}: Max(${MT}, ${m('Position')}) + 1}), Patch(${MT}, varTplEdit, ${rec})); Set(varTplOpen, false); Notify("Message saved", NotificationType.Success))`, { Visible: v }),
    button('MsEdCancel', sx + 190, H - 76, 110, 44, 'Cancel', 'Set(varTplOpen, false)', { ...ghost, Visible: v }),
    button('MsEdDelete', sx + sw - 28 - 110, H - 76, 110, 44, 'Delete', `Remove(${MT}, varTplEdit); Set(varTplOpen, false); Notify("Message deleted", NotificationType.Success)`, { ...outline, Visible: '=varTplOpen && !varTplNew' }),
  )
  return screen('MessagesScreen', k, { OnVisible: '=Set(varTplOpen, false)' })
}

const START = [
  `Set(varContact, First(Sort(Filter(${CT}, ${OPEN}), ${c('Name')}, SortOrder.Ascending)))`, `Set(varTpl, First(Sort(${MT}, ${m('Position')}, SortOrder.Ascending)))`, `Set(varTplEdit, First(${MT}))`,
  'Set(varWaOpen, false)', 'Set(varEditOpen, false)', 'Set(varIsNew, false)', 'Set(varOpenWa, false)', 'Set(varOpenEdit, false)', 'Set(varTplOpen, false)', 'Set(varTplNew, false)',
]

export function desktopApp() {
  return {
    formatVersion: 2, name: APP.name, width: W, height: H, scaleMode: 'fit', theme: { mode: 'light' },
    dataSources: [CT, NT, MT],
    appProps: { OnStart: `=${START.join('; ')}` },
    screens: [pipeline(), contacts(), followUps(), messages()],
  }
}

/* ------------------------------------------------------------------ the phone app (portrait) */

const PW = 360, PH = 800
const stretch = { AnchorH: '=Anchor.Stretch' }

function phoneHome() {
  const due = c('NextFollowUp')
  const k = [
    rect('PhTop', 0, 0, PW, 64, { Radius: '=0', BorderWidth: '=0', ...stretch }),
    rect('PhTopLine', 0, 63, PW, 1, { Radius: '=0', BorderWidth: '=0', Fill: C.line, ...stretch }),
    rect('PhMark', 16, 16, 32, 32, { Fill: C.brand, BorderWidth: '=0', Radius: '=8' }),
    icon('PhMarkIcon', 23, 23, 18, 'MessageCircle', { Color: C.white }),
    label('PhAppName', 58, 12, 200, 24, '="WhatsApp CRM"', { Size: '=17', FontWeight: '=FontWeight.Semibold' }),
    label('PhAppSub', 58, 34, 280, 20, `=Text(CountRows(Filter(${CT}, ${OPEN}, !IsBlank(${due}), ${due} <= Today()))) & " follow-ups due · " & ${money(`Sum(Filter(${CT}, ${OPEN}), ${c('DealValue')})`)} & " open"`, { Size: '=12', Color: C.muted }),
    node('PhTabs', 'SegmentedControl', { ...geo(16, 76, PW - 32, 38), Items: '=["Due now", "Open", "All"]', Default: '="Due now"', ...stretch }),
    node('PhSearch', 'TextInput', { ...geo(16, 124, PW - 32, 40), Placeholder: '="Search name, business or phone"', Default: '=""', ...stretch }),
  ]
  const items = `Sort(Filter(${CT}, PhSearch.Value in (${c('Name')} & " " & ${c('Company')} & " " & ${c('Phone')}), Switch(PhTabs.SelectedText, "Open", ${OPEN}, "All", true, ${OPEN} && !IsBlank(${due}) && ${due} <= Today())), If(PhTabs.SelectedText = "Due now", ${due}, ${c('Name')}), SortOrder.Ascending)`
  const cw = PW - 32
  k.push(node('PhList', 'Gallery', { ...geo(16, 176, cw, PH - 176 - 12), Items: `=${items}`, TemplateHeight: '=72', Gap: '=8', ShowScrollbar: '=false', AnchorH: '=Anchor.Stretch', AnchorV: '=Anchor.Stretch', EmptyText: '="Nothing here. Well done."',
    OnSelect: '=Set(varContact, PhList.Selected); Navigate(PhContactScreen)' }, [
    rect('PhCard', 0, 0, cw, 72, stretch),
    node('PhAvatar', 'Avatar', { ...geo(12, 16, 40, 40), Name: `=${plain(`ThisItem.${c('Name')}`)}`, Size: '=40' }),
    label('PhName', 62, 10, cw - 74, 24, `=ThisItem.${c('Name')}`, { Size: '=15', FontWeight: '=FontWeight.Semibold', ...stretch }),
    label('PhLine', 62, 38, cw - 180, 20, `=ThisItem.${c('Stage')} & " · " & ${money(`Coalesce(ThisItem.${c('DealValue')}, 0)`)}`, { Size: '=12', Color: C.muted }),
    dueChip('PhDue', cw - 112, 36, 100, `ThisItem.${due}`, { Size: '=11', AnchorH: '=Anchor.End' }),
  ]))
  return node('PhHomeScreen', 'Screen', { Fill: C.page }, k)
}

function phoneContact() {
  const cw = PW - 32
  const some = '=!IsBlank(varContact)'
  const k = [
    rect('PcTop', 0, 0, PW, 64, { Radius: '=0', BorderWidth: '=0', ...stretch }),
    rect('PcTopLine', 0, 63, PW, 1, { Radius: '=0', BorderWidth: '=0', Fill: C.line, ...stretch }),
    button('PcBack', 8, 12, 72, 40, '‹ Back', 'Back()', { ...ghost }),
    label('PcName', 84, 10, PW - 100, 26, `=varContact.${c('Name')}`, { Size: '=17', FontWeight: '=FontWeight.Semibold', ...stretch }),
    label('PcWhere', 84, 34, PW - 100, 20, `=Coalesce(varContact.${c('Company')}, "") & If(IsBlank(varContact.${c('Company')}), "", " · ") & Coalesce(varContact.${c('Phone')}, "no phone")`, { Size: '=12', Color: C.muted, ...stretch }),
    node('PcStage', 'Dropdown', { ...geo(16, 76, 160, 38), Items: `=${list(STAGES)}`, Default: `=varContact.${c('Stage')}`, Visible: some,
      OnChange: `=If(!IsBlank(PcStage.SelectedText) && PcStage.SelectedText <> varContact.${c('Stage')}, Patch(${CT}, varContact, {${c('Stage')}: PcStage.SelectedText}); Set(varContact, LookUp(${CT}, id = varContact.id)))` }),
    label('PcValue', 186, 76, PW - 202, 38, `=${money(`Coalesce(varContact.${c('DealValue')}, 0)`)}`, { Size: '=17', FontWeight: '=FontWeight.Semibold', Align: '=Align.Right', ...stretch }),
    label('PcWaTitle', 16, 124, cw, 22, '="Message on WhatsApp"', { Size: '=13', FontWeight: '=FontWeight.Semibold' }),
    label('PcWaHint', 16, 146, cw, 18, '="Tap a message: WhatsApp opens with it, you press Send."', { Size: '=11', Color: C.muted, ...stretch }),
  ]
  k.push(node('PcWaList', 'Gallery', { ...geo(16, 170, cw, 196), Items: `=Sort(${MT}, ${m('Position')}, SortOrder.Ascending)`, TemplateHeight: '=40', Gap: '=6', ShowScrollbar: '=false', ...stretch,
    OnSelect: `=If(IsBlank(${digits(`varContact.${c('Phone')}`)}), Notify("Add a phone number first", NotificationType.Warning), Launch(${waUrl(`varContact.${c('Phone')}`, fill(`PcWaList.Selected.${m('Body')}`, 'varContact'))}); ${logWhatsApp('varContact', `PcWaList.Selected.${m('Title')}`)}; Set(varContact, LookUp(${CT}, id = varContact.id)))` }, [
    rect('PcWaCard', 0, 0, cw, 40, { Radius: '=8', ...stretch }),
    icon('PcWaIcon', 12, 11, 18, 'MessageCircle', { Color: C.brand }),
    label('PcWaName', 40, 8, cw - 140, 24, `=ThisItem.${m('Title')}`, { Size: '=14' }),
    label('PcWaLang', cw - 100, 10, 88, 20, `=ThisItem.${m('Language')}`, { Size: '=11', Color: C.muted, Align: '=Align.Right', AnchorH: '=Anchor.End' }),
  ]))
  const fy = 378
  k.push(
    label('PcFollowTitle', 16, fy, cw, 22, `="Next follow-up · " & If(IsBlank(varContact.${c('NextFollowUp')}), "none", Text(varContact.${c('NextFollowUp')}, "ddd d mmm"))`, { Size: '=13', FontWeight: '=FontWeight.Semibold', ...stretch }),
    node('PcFollowDate', 'DatePicker', { ...geo(16, fy + 26, 200, 40), Default: `=Coalesce(varContact.${c('NextFollowUp')}, DateAdd(Today(), 1, "Days"))` }),
    button('PcFollowSet', 226, fy + 26, PW - 242, 40, 'Set', `Patch(${CT}, varContact, {${c('NextFollowUp')}: PcFollowDate.SelectedDate}); Set(varContact, LookUp(${CT}, id = varContact.id)); Notify("Follow-up set", NotificationType.Success)`, { ...outline }),
    label('PcNotesTitle', 16, fy + 80, cw, 22, '="Notes"', { Size: '=13', FontWeight: '=FontWeight.Semibold' }),
    node('PcNoteText', 'TextInput', { ...geo(16, fy + 104, cw - 76, 40), Placeholder: '="Add a note"', Default: '=""', ...stretch }),
    button('PcNoteAdd', PW - 16 - 68, fy + 104, 68, 40, 'Add', `If(!IsBlank(Trim(PcNoteText.Value)), Patch(${NT}, Defaults(${NT}), {${n('Note')}: PcNoteText.Value, ${n('Kind')}: "Note", ${n('Contact')}: varContact.id, ${n('At')}: Now()}); Reset(PcNoteText))`, { AnchorH: '=Anchor.End' }),
  )
  const ny = fy + 156
  k.push(node('PcNotes', 'Gallery', { ...geo(16, ny, cw, PH - ny - 12), Items: `=Sort(Filter(${NT}, ${n('Contact')} = Coalesce(varContact.id, "-")), ${n('At')}, SortOrder.Descending)`, TemplateHeight: '=60', Gap: '=6', ShowScrollbar: '=false', Selectable: '=false', EmptyText: '="No notes yet"', AnchorH: '=Anchor.Stretch', AnchorV: '=Anchor.Stretch' }, [
    label('PcNoteBody', 0, 0, cw, 38, `=ThisItem.${n('Note')}`, { Size: '=13', ...stretch }),
    label('PcNoteWhen', 0, 40, cw, 18, `=ThisItem.${n('Kind')} & " · " & Text(Coalesce(ThisItem.${n('At')}, ThisItem.createdOn), "d mmm, h:mm AM/PM")`, { Size: '=11', Color: C.muted }),
  ]))
  return node('PhContactScreen', 'Screen', { Fill: C.page }, k)
}

export function phoneApp() {
  return {
    formatVersion: 2, name: 'WhatsApp CRM on the phone', width: PW, height: PH, scaleMode: 'responsive', theme: { mode: 'light' },
    dataSources: [CT, NT, MT],
    appProps: { OnStart: '=Set(varContact, Blank())' },
    screens: [phoneHome(), phoneContact()],
  }
}

/** UI component ids from their names (unique within an app), so the package is the same on every run */
function stableIds(app, prefix) {
  const seen = new Set()
  const walk = (nd) => {
    if (seen.has(nd.name)) throw new Error(`${app.name}: the name ${nd.name} is used twice`)
    seen.add(nd.name)
    nd.id = `${prefix}_${nd.name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()}`
    for (const ch of nd.children ?? []) walk(ch)
  }
  for (const s of app.screens) walk(s)
  return app
}

/* ------------------------------------------------------------------ tables, reference and SAMPLE rows */

const col = (id, label, type, create = {}, extra = {}) => ({ id, label, types: [type], required: !!create.required, ...extra, create: { type, ...create } })
export const SLOTS = [
  {
    id: 'Contacts', label: 'Contacts and leads', description: 'Everyone you talk to: new leads, customers, their stage in the pipeline and the next follow-up.', required: true, defaultMode: 'create',
    create: { name: 'CrmContacts', displayName: 'CRM contacts', primaryColumn: 'Name', description: 'Contacts and leads of the WhatsApp CRM: stage, deal value, last contact and next follow-up.' },
    columns: [
      col('Name', 'Name', 'text', { required: true, indexed: true }),
      { ...col('Phone', 'Phone', 'phone', { indexed: true }), types: ['phone', 'text'], description: 'With the country code, for example +91 98765 43210 (India is +91).' },
      { ...col('Email', 'Email', 'email'), types: ['email', 'text'] },
      col('Company', 'Company or business', 'text'),
      { ...col('Source', 'Source', 'choice', { choices: SOURCES, default: 'WhatsApp' }), types: ['choice', 'text'] },
      { ...col('Tags', 'Tags', 'text'), description: 'Several tags, separated by commas (Wholesale, Repeat).' },
      { ...col('Stage', 'Stage', 'choice', { required: true, choices: STAGES, default: 'New lead', indexed: true }), types: ['choice', 'text'] },
      { ...col('DealValue', 'Deal value (₹)', 'currency'), types: ['currency', 'decimal', 'number'] },
      col('LastContacted', 'Last contacted', 'datetime'),
      { ...col('NextFollowUp', 'Next follow-up', 'date', { indexed: true }), types: ['date', 'datetime'] },
      { ...col('Notes', 'About', 'multiline'), types: ['multiline', 'text'] },
    ],
  },
  {
    id: 'Notes', label: 'Notes and activity', description: 'Notes per contact and what happened (a WhatsApp opened, a call, a follow-up done), newest first.', required: true, defaultMode: 'create',
    create: { name: 'CrmNotes', displayName: 'CRM notes', primaryColumn: 'Note', description: 'Notes and activity per contact of the WhatsApp CRM.' },
    columns: [
      col('Note', 'Note', 'text', { required: true }),
      { ...col('Contact', 'Contact', 'lookup', { required: true, onDelete: 'cascade', indexed: true }), lookupSlot: 'Contacts' },
      { ...col('Kind', 'Kind', 'choice', { choices: KINDS, default: 'Note' }), types: ['choice', 'text'] },
      col('At', 'When', 'datetime', { default: '=Now()' }),
    ],
  },
  {
    id: 'Messages', label: 'Message templates', description: 'Ready messages for WhatsApp; {name} and {amount} are filled in for the contact.', required: true, defaultMode: 'create',
    create: { name: 'CrmMessageTemplates', displayName: 'Message templates', primaryColumn: 'Title', description: 'Ready WhatsApp messages of the WhatsApp CRM. {name} becomes the contact\'s name, {amount} the deal value.' },
    columns: [
      col('Title', 'Title', 'text', { required: true, unique: true }),
      { ...col('Body', 'Message', 'multiline', { required: true }), types: ['multiline', 'text'] },
      { ...col('Language', 'Language', 'choice', { choices: LANGS, default: 'English' }), types: ['choice', 'text'] },
      { ...col('Position', 'Position', 'number', { default: '0' }), types: ['number', 'decimal'] },
    ],
  },
]

/** the messages every install starts with (reference rows: kept by "Remove sample data") */
export const MESSAGES = [
  ['greeting', 'Greeting', 'English', 'Hello {name}, thank you for getting in touch with us! How can we help you today?'],
  ['namaste', 'Namaste', 'Hinglish', 'Namaste {name} ji! Aapka message mil gaya. Batayiye, hum aapki kya madad kar sakte hain?'],
  ['quote', 'Price quote', 'English', 'Hi {name}, as discussed, the price for your order comes to ₹{amount}, delivery included. Shall we go ahead?'],
  ['payment', 'Payment reminder', 'Hinglish', 'Namaste {name} ji, ek chhota sa reminder: ₹{amount} ka payment abhi baaki hai. UPI ya cash, jo aapko aasaan ho. Dhanyavaad!'],
  ['ready', 'Order ready', 'English', 'Hi {name}, good news: your order is ready! You can pick it up today, or tell us a good time for delivery.'],
  ['festival', 'Festival offer', 'Hinglish', 'Tyohaar ki shubhkamnayein, {name} ji! Is hafte sabhi products par special discount hai. Aaiye, ya apna order yahin WhatsApp par bhejiye.'],
  ['thanks', 'Thank you', 'English', 'Thank you {name} for your order! It was a pleasure serving you. Please save our number for your next order.'],
  ['checkin', 'Checking in', 'English', 'Hi {name}, just checking in on the quote we sent. Do let us know if you have any questions.'],
].map(([_id, Title, Language, Body], i) => ({ _id, Title, Body, Language, Position: i + 1 }))

const at = (d, h = 11, mi = 0) => `2026-12-${String(d).padStart(2, '0')}T${String(h - 5).padStart(2, '0')}:${String(mi + 30).padStart(2, '0')}:00.000Z`
const day = (d) => `2026-12-${String(d).padStart(2, '0')}`
const phone = (i) => `+91 90000 1${String(i).padStart(4, '0')}`
/** [id, name, business, source, tags, stage, value, last contacted (day), next follow-up (day), about] */
const PEOPLE = [
  ['p1', 'Priya Sharma', 'Sharma Sweets', 'Instagram', 'Wholesale, Festive', 'New lead', 18000, null, 18, 'Wants 20 kg of kaju katli boxes for a family function.'],
  ['p2', 'Arjun Mehta', 'Mehta Electricals', 'Walk-in', 'Repeat', 'Contacted', 42000, 15, 17, 'Asked for LED panels for a new showroom.'],
  ['p3', 'Fatima Khan', 'Noor Boutique', 'Referral', 'Bulk, Wedding', 'Interested', 65000, 14, 18, 'Wedding season order, wants samples first.'],
  ['p4', 'Ravi Iyer', 'Iyer Caterers', 'WhatsApp', 'Events', 'Quote sent', 120000, 12, 16, 'Quote sent for 300 plates, waiting for a reply.'],
  ['p5', 'Neha Gupta', '', 'Website', 'Retail', 'New lead', 4500, null, 19, 'Filled the website form for a gift hamper.'],
  ['p6', 'Imran Shaikh', 'Shaikh Tours and Travels', 'Phone call', 'Corporate', 'Interested', 85000, 16, 22, 'Corporate gifting for 40 staff.'],
  ['p7', 'Kavita Reddy', 'Reddy Clinic', 'Referral', 'Repeat, Priority', 'Won', 56000, 10, null, 'Monthly supply agreed.'],
  ['p8', 'Manoj Patil', 'Patil Kirana Store', 'Walk-in', 'Wholesale', 'Contacted', 22000, 17, 20, 'Wants a better rate on monthly stock.'],
  ['p9', 'Ananya Bose', 'Bose Design Studio', 'Instagram', 'Gifting', 'Quote sent', 38000, 11, 18, 'Custom packaging, quote shared.'],
  ['p10', 'Suresh Yadav', 'Yadav Dairy', 'WhatsApp', 'Repeat', 'Won', 30000, 8, null, 'Pays by UPI on the 5th.'],
  ['p11', 'Pooja Nair', 'Nair Tuition Centre', 'Facebook', '', 'Lost', 15000, 1, null, 'Went with a cheaper option this time.'],
  ['p12', 'Harpreet Singh', 'Singh Auto Parts', 'WhatsApp', 'Wholesale, Priority', 'New lead', 75000, null, 18, 'Messaged about a bulk order of spare parts.'],
]
export const SAMPLE_CONTACTS = PEOPLE.map(([_id, name, company, source, tags, stage, value, last, next, about], i) => ({
  _id, Name: `SAMPLE ${name}`, Phone: phone(i + 1), ...(i % 3 === 0 ? {} : { Email: `${name.split(' ')[0].toLowerCase()}@sample.example.test` }),
  ...(company ? { Company: company } : {}), Source: source, ...(tags ? { Tags: tags } : {}), Stage: stage, DealValue: value,
  ...(last ? { LastContacted: at(last, 10 + (i % 6), (i * 7) % 30) } : {}), ...(next ? { NextFollowUp: day(next) } : {}), Notes: about,
}))
export const SAMPLE_NOTES = [
  ['n1', 'p2', 'Call', 'Called, he wants rates for 25 LED panels.', 15, 11],
  ['n2', 'p3', 'WhatsApp', 'WhatsApp opened: Greeting', 13, 16],
  ['n3', 'p3', 'Visit', 'Came to the shop, liked the zari work samples.', 14, 12],
  ['n4', 'p4', 'Note', 'Quote of ₹1,20,000 sent for 300 plates.', 12, 18],
  ['n5', 'p4', 'Call', 'Says the date may move by a week.', 9, 15],
  ['n6', 'p6', 'Call', 'Needs 40 gift boxes before the year-end party.', 16, 10],
  ['n7', 'p7', 'Note', 'Agreed: monthly supply, payment within 7 days.', 10, 17],
  ['n8', 'p8', 'WhatsApp', 'WhatsApp opened: Price quote', 17, 13],
  ['n9', 'p9', 'Note', 'Shared three packaging options and the quote.', 11, 14],
  ['n10', 'p10', 'Follow-up', 'Follow-up done', 8, 11],
  ['n11', 'p11', 'Note', 'Chose another supplier on price. Try again next season.', 1, 16],
  ['n12', 'p1', 'Note', 'Saw the Instagram post, asked for the price list.', 17, 19],
  ['n13', 'p12', 'Note', 'Asked for the catalogue and wholesale rates.', 17, 20],
].map(([_id, contact, kind, note, d, h]) => ({ _id, Note: `SAMPLE ${note}`, Contact: contact, Kind: kind, At: at(d, h) }))

export function pack() {
  return {
    format: 'appbuilder/template',
    formatVersion: 2,
    id: 'builtin.pa-whatsapp-crm',
    version: '1.0.0',
    kind: 'solution',
    name: 'WhatsApp CRM',
    shortName: 'WhatsApp CRM',
    prefix: 'Wa',
    description: 'A simple CRM for a small business that sells on WhatsApp: contacts and leads with their stage, deal value and next follow-up, a pipeline board, the follow-ups due today, notes per contact and ready messages in English and Hinglish. "Message on WhatsApp" opens WhatsApp with the message filled in; you press Send there yourself.',
    publisher: 'PA Studio',
    tags: ['crm', 'whatsapp', 'leads', 'follow-ups', 'pipeline', 'small business'],
    minPlatformVersion: '0.7.0',
    modes: ['copy', 'linked'],
    slots: SLOTS,
    payload: {
      apps: [
        { key: 'Crm', name: 'WhatsApp CRM', description: 'At the PC: pipeline board, contacts with notes and follow-ups, message templates.', app: stableIds(desktopApp(), 'wcrm') },
        { key: 'CrmPhone', name: 'WhatsApp CRM on the phone', description: 'On the phone: who to follow up today, a contact, a message in WhatsApp in one tap.', phone: true, app: stableIds(phoneApp(), 'wcrm_ph') },
      ],
      reference: { Messages: MESSAGES },
      sample: { Contacts: SAMPLE_CONTACTS, Notes: SAMPLE_NOTES },
    },
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  fs.writeFileSync(OUT_FILE, `${JSON.stringify(pack(), null, 2)}\n`)
  console.log(`wrote ${path.relative(root, OUT_FILE)}`)
  const r = spawnSync(process.execPath, [path.join('server', 'core', 'templates', 'manifest.ts'), '--write'], { cwd: root, stdio: 'inherit' })
  process.exitCode = r.status ?? 1
}
