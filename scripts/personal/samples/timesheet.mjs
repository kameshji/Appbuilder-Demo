#!/usr/bin/env node
/**
 * DEVELOPER TOOL: writes the built-in template "Timesheet" (builtin.pa-timesheet), listed in PA Studio's Marketplace
 * (docs/plan/pa-timesheet.md), and seals it:
 *
 *   node scripts/personal/samples/timesheet.mjs
 *
 * writes server/core/templates/builtin/pa-timesheet.json and runs `node server/core/templates/manifest.ts --write`.
 * The output is the same on every run (UI component ids come from their names).
 *
 * One table (time entries) and one app of one page, designed for the phone (portrait, responsive) that the computer
 * shows as a phone-size page: a timer that starts and stops, time added by hand (from-to or hours), the week's
 * entries grouped by day with a total per day, totals per project, the week's total and its billable part, and the
 * week as a CSV file (Download with a data: address: saved on the computer, shared on the phone). Formulas use slot
 * tokens (Slot_Entries, Slot_Entries_Project ...), which the install rewrites to the table it creates. Every project
 * and note in the SAMPLE rows is made up.
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { C, TONE, q, geo, node, rect, label, icon, button, group } from './kit.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const OUT_FILE = path.join(root, 'server', 'core', 'templates', 'builtin', 'pa-timesheet.json')

/* ------------------------------------------------------------------ tokens and formula pieces */

const T = 'Slot_Entries'
const e = (x) => `Slot_Entries_${x}`

const PW = 390, PH = 844, M = 16, CW = PW - 2 * M
const stretch = { AnchorH: '=Anchor.Stretch' }
const end = { AnchorH: '=Anchor.End' }
const outline = { Style: '=ButtonStyle.Outline' }
const ghost = { Style: '=ButtonStyle.Ghost' }

/** the shown week: Monday varWeek to Sunday */
const WEEK = `Filter(${T}, ${e('WorkDate')} >= varWeek, ${e('WorkDate')} < DateAdd(varWeek, 7, "Days"))`
/** the week's entries that have hours (a running timer has none yet) */
const DONE = `Filter(${WEEK}, !IsBlank(${e('Hours')}))`
/** the running timer: started, not ended (at most one; Start refuses a second) */
const RUN = `LookUp(${T}, !IsBlank(${e('Started')}) && IsBlank(${e('Ended')}))`
const running = `!IsBlank(${RUN})`
/** a project's name without the SAMPLE label of the sample rows (▶ on a sample entry starts real work) */
const plain = (fx) => `If(StartsWith(${fx}, "SAMPLE "), Mid(${fx}, 8), ${fx})`
/** hours as "7h 30m" */
const hm = (h) => `With({mins: Round(Coalesce(${h}, 0) * 60, 0)}, Text(Int(mins / 60)) & "h " & Text(Mod(mins, 60), "00") & "m")`
/** a running clock h:mm:ss from a start to varNow (the Timer UI component sets varNow every second) */
const clock = (start) => `With({secs: Max(0, DateDiff(${start}, varNow, "Seconds"))}, Text(Int(secs / 3600)) & ":" & Text(Int(Mod(secs, 3600) / 60), "00") & ":" & Text(Mod(secs, 60), "00"))`
const day = (i) => `DateAdd(varWeek, ${i}, "Days")`
/** the time picker's "HH:MM" on a date */
const at = (dateFx, hhmm) => `DateAdd(${dateFx}, Value(Left(${hhmm}, 2)) * 60 + Value(Mid(${hhmm}, 4, 2)), "Minutes")`
const span = (row) => `If(IsBlank(${row}.${e('Started')}), "By hours", Text(${row}.${e('Started')}, "h:mm AM/PM") & " – " & If(IsBlank(${row}.${e('Ended')}), "now", Text(${row}.${e('Ended')}, "h:mm AM/PM")))`

/**
 * The week's list, grouped by day, newest day first: for each day with entries a header row (K "day", the day and
 * its total) and then its entries (K "e"), oldest first. Ungroup of a Table of tables joins them into one list. The
 * week is read once (wk); the days are made from it in the browser.
 */
const dayRows = (d) => `Filter(wk, ${e('WorkDate')} = ${d})`
const LINES = `With({wk: FirstN(${WEEK}, 2000)}, Ungroup(ForAll(Sequence(7, 6, -1), {R: With({d: DateAdd(varWeek, Value, "Days")}, If(CountRows(${dayRows('d')}) = 0 || (!IsBlank(varDay) && d <> varDay), Table(), Ungroup(Table({R: Table({K: "day", D: d, Total: Sum(${dayRows('d')}, ${e('Hours')})})}, {R: AddColumns(Sort(${dayRows('d')}, Coalesce(${e('Started')}, ${e('WorkDate')}), SortOrder.Ascending), "K", "e")}), "R")))}), "R"))`

/** the week as CSV (Excel reads the byte-order mark as UTF-8, so ₹ and Hindi names come through) */
const cell = (fx) => `"""" & Substitute(Coalesce(${fx}, ""), """", """""") & """"`
const CSV = `UniChar(65279) & "Date,Day,From,To,Hours,Project or client,Note,Billable" & Char(10) & Concat(FirstN(SortByColumns(${DONE}, ${q(e('WorkDate'))}, SortOrder.Ascending, ${q(e('Started'))}, SortOrder.Ascending), 2000), Text(${e('WorkDate')}, "yyyy-mm-dd") & "," & Text(${e('WorkDate')}, "ddd") & "," & If(IsBlank(${e('Started')}), "", Text(${e('Started')}, "hh:mm")) & "," & If(IsBlank(${e('Ended')}), "", Text(${e('Ended')}, "hh:mm")) & "," & Text(${e('Hours')}, "0.00") & "," & ${cell(e('Project'))} & "," & ${cell(e('Note'))} & "," & If(${e('Billable')}, "Yes", "No"), Char(10)) & Char(10) & ",,,,""" & Text(Sum(${DONE}, ${e('Hours')}), "0.00") & """,""Total"",""Billable " & Text(Sum(Filter(${DONE}, ${e('Billable')}), ${e('Hours')}), "0.00") & """," & Char(10)`
const SHARE = `If(CountRows(${DONE}) = 0, Notify("No time this week to share yet", NotificationType.Warning), Download("data:text/csv;charset=utf-8," & EncodeUrl(${CSV}), "Timesheet " & Text(varWeek, "yyyy-mm-dd") & ".csv"))`

/** Start: a new running entry today (one timer at a time) */
const START = (projectFx, noteFx, billFx = 'true', after = '') => `If(${running}, Notify("A timer is already running: stop it first", NotificationType.Warning), IsBlank(Trim(${projectFx})), Notify("Type a project or client first", NotificationType.Warning), Patch(${T}, Defaults(${T}), {${e('Project')}: Trim(${plain(projectFx)}), ${e('Note')}: Trim(Coalesce(${noteFx}, "")), ${e('WorkDate')}: Today(), ${e('Started')}: Now(), ${e('Billable')}: ${billFx}}); Set(varNow, Now()); Set(varWeek, DateAdd(Today(), -Weekday(Today(), 3), "Days")); Set(varDay, Blank())${after})`
const STOP = `With({r: ${RUN}}, If(!IsBlank(r), Patch(${T}, LookUp(${T}, id = r.id), {${e('Ended')}: Now(), ${e('Hours')}: Max(0.01, Round(DateDiff(r.${e('Started')}, Now(), "Seconds") / 3600, 2))}); Notify("Stopped: " & ${hm(`DateDiff(r.${e('Started')}, Now(), "Seconds") / 3600`)} & " on " & r.${e('Project')}, NotificationType.Success)))`

/* ------------------------------------------------------------------ the page */

function top() {
  return [
    rect('TsTop', 0, 0, PW, 60, { Radius: '=0', BorderWidth: '=0', ...stretch }),
    rect('TsTopLine', 0, 59, PW, 1, { Radius: '=0', BorderWidth: '=0', Fill: C.line, ...stretch }),
    rect('TsMark', M, 14, 32, 32, { Fill: C.brand, BorderWidth: '=0', Radius: '=8' }),
    icon('TsMarkIcon', M + 7, 21, 18, 'Clock', { Color: C.white }),
    label('TsAppName', 58, 9, 200, 24, '="Timesheet"', { Size: '=17', FontWeight: '=FontWeight.Semibold' }),
    label('TsAppSub', 58, 31, 200, 20, `=If(varWeek = DateAdd(Today(), -Weekday(Today(), 3), "Days"), "This week", "Week of " & Text(varWeek, "d mmm"))`, { Size: '=12', Color: C.muted }),
    button('TsShare', PW - M - 104, 12, 104, 36, 'Share CSV', SHARE, { ...outline, ...end, Tooltip: '="The week as a CSV file: saved on the computer, shared on the phone"' }),
  ]
}

function week() {
  const y = 70
  return [
    button('TsPrev', M, y, 40, 36, '‹', 'Set(varWeek, DateAdd(varWeek, -7, "Days")); Set(varDay, Blank())', { ...ghost, Tooltip: '="Week before"' }),
    label('TsWeek', M + 44, y, CW - 88, 36, `=Text(varWeek, "d mmm") & " – " & Text(${day(6)}, "d mmm yyyy")`, { Size: '=14', FontWeight: '=FontWeight.Semibold', Align: '=Align.Center', ...stretch }),
    button('TsNext', PW - M - 40, y, 40, 36, '›', 'Set(varWeek, DateAdd(varWeek, 7, "Days")); Set(varDay, Blank())', { ...ghost, ...end, Tooltip: '="Week after"' }),
    group('TsSum', M, y + 42, CW, 72, [
      label('TsSumLabel', 16, 10, 150, 18, '="Week total"', { Size: '=12', Color: C.muted }),
      label('TsSumValue', 16, 30, 190, 32, `=${hm(`Sum(${DONE}, ${e('Hours')})`)}`, { Size: '=24', FontWeight: '=FontWeight.Semibold' }),
      label('TsBillLabel', CW - 166, 10, 150, 18, '="Billable"', { Size: '=12', Color: C.muted, Align: '=Align.Right', ...end }),
      label('TsBillValue', CW - 166, 32, 150, 26, `=${hm(`Sum(Filter(${DONE}, ${e('Billable')}), ${e('Hours')})`)}`, { Size: '=17', FontWeight: '=FontWeight.Semibold', Color: C.brand, Align: '=Align.Right', ...end }),
    ], { Fill: C.white, BorderColor: C.line, BorderWidth: '=1', Radius: '=12', ...stretch }),
  ]
}

function timerCard() {
  const y = 196, h = 104
  const on = `=${running}`, off = `=!${running}`
  return [
    // ticks once a second while the page is open: the running clock follows varNow
    node('TsTick', 'Timer', { ...geo(0, 0, 1, 1), Duration: '=1000', Repeat: '=true', AutoStart: '=true', ShowText: '=false', OnTimerEnd: '=Set(varNow, Now())' }),
    group('TsTimer', M, y, CW, h, [
      rect('TsRunDot', 16, 18, 8, 8, { Fill: `=RGBA(22, 163, 74, 1)`, BorderWidth: '=0', Radius: '=4', Visible: on }),
      label('TsRunSince', 30, 11, 200, 20, `="Running · since " & Text(${RUN}.${e('Started')}, "h:mm AM/PM")`, { Size: '=12', Color: C.muted, Visible: on }),
      label('TsRunProject', 16, 34, CW - 170, 26, `=${RUN}.${e('Project')}`, { Size: '=17', FontWeight: '=FontWeight.Semibold', Visible: on }),
      label('TsRunNote', 16, 62, CW - 150, 22, `=Coalesce(${RUN}.${e('Note')}, "")`, { Size: '=12', Color: C.muted, Visible: on }),
      label('TsRunClock', CW - 156, 10, 140, 40, `=With({r: ${RUN}}, ${clock(`r.${e('Started')}`)})`, { Size: '=28', FontWeight: '=FontWeight.Semibold', Align: '=Align.Right', Visible: on, ...end }),
      button('TsStop', CW - 16 - 104, 56, 104, 36, '■ Stop', STOP, { Visible: on, ...end, Fill: '=RGBA(185, 28, 28, 1)' }),
      node('TsProject', 'TextInput', { ...geo(16, 14, CW - 32 - 108, 40), Placeholder: '="Project or client"', Default: '=""', Visible: off, ...stretch }),
      button('TsStart', CW - 16 - 100, 14, 100, 40, '▶ Start', START('TsProject.Value', 'TsNote.Value', 'true', '; Reset(TsProject); Reset(TsNote)'), { Visible: off, ...end }),
      node('TsNote', 'TextInput', { ...geo(16, 60, CW - 32, 34), Placeholder: '="What are you working on? (optional)"', Default: '=""', Visible: off, ...stretch }),
    ], { Fill: C.white, BorderColor: `=If(${running}, RGBA(134, 239, 172, 1), RGBA(228, 228, 231, 1))`, BorderWidth: '=1', Radius: '=12', ...stretch }),
  ]
}

/** Mon to Sun: each day's hours; a tap shows that day only, a second tap the whole week again */
function dayStrip() {
  const y = 312, gap = 6, w = (CW - gap * 6) / 7
  const out = []
  for (let i = 0; i < 7; i++) {
    const d = day(i)
    const sel = `varDay = ${d}`
    out.push(group(`TsDay${i}`, M + i * (w + gap), y, w, 56, [
      label(`TsDay${i}Name`, 0, 8, w, 18, `=Text(${d}, "ddd")`, { Size: '=11', Align: '=Align.Center', Color: `=If(${sel}, RGBA(255, 255, 255, 1), ${d} = Today(), RGBA(79, 70, 229, 1), RGBA(113, 113, 122, 1))`, FontWeight: `=If(${d} = Today(), FontWeight.Semibold, FontWeight.Normal)`, AnchorH: '=Anchor.Stretch' }),
      label(`TsDay${i}Hours`, 0, 28, w, 20, `=With({h: Sum(Filter(${DONE}, ${e('WorkDate')} = ${d}), ${e('Hours')})}, If(h = 0, "–", Text(h, "0.#")))`, { Size: '=14', FontWeight: '=FontWeight.Semibold', Align: '=Align.Center', Color: `=If(${sel}, RGBA(255, 255, 255, 1), RGBA(24, 24, 27, 1))`, AnchorH: '=Anchor.Stretch' }),
      button(`TsDay${i}Tap`, 0, 0, w, 56, '', `Set(varDay, If(${sel}, Blank(), ${d})); Set(varView, "Entries")`, { ...ghost, Fill: C.none, AnchorH: '=Anchor.Stretch', Tooltip: `=Text(${d}, "dddd d mmm")` }),
    ], { Fill: `=If(${sel}, RGBA(79, 70, 229, 1), RGBA(255, 255, 255, 1))`, BorderColor: C.line, BorderWidth: '=1', Radius: '=10', AnchorH: '=Anchor.Scale' }))
  }
  return out
}

function lists() {
  const y = 378, gy = 424, gh = PH - 76 - gy
  const isDay = '=ThisItem.K = "day"', isEntry = '=ThisItem.K = "e"'
  const ent = (x) => `ThisItem.${e(x)}`
  const entries = node('TsList', 'Gallery', {
    ...geo(M, gy, CW, gh), Items: `=${LINES}`, TemplateHeight: '=62', Gap: '=6', ShowScrollbar: '=false', Visible: '=varView = "Entries"',
    AnchorH: '=Anchor.Stretch', AnchorV: '=Anchor.Stretch', EmptyText: `=If(IsBlank(varDay), "No time this week yet. Start the timer or add time.", "Nothing on " & Text(varDay, "dddd") & ". Tap the day again for the whole week.")`,
    // a tap on Restart also reaches the row: varSkipRow keeps the sheet closed then
    OnSelect: `=If(varSkipRow, Set(varSkipRow, false), TsList.Selected.K = "e", Set(varEntry, LookUp(${T}, id = TsList.Selected.id)); Set(varSheet, true); Reset(SdDate); Reset(SdMode); Reset(SdFrom); Reset(SdTo); Reset(SdHours); Reset(SdProject); Reset(SdNote); Reset(SdBill))`,
  }, [
    // a day: its name at the foot of the slot (the space above parts the days) and its total
    label('TsDayHead', 4, 30, CW - 120, 26, `=If(ThisItem.D = Today(), "Today", ThisItem.D = DateAdd(Today(), -1, "Days"), "Yesterday", Text(ThisItem.D, "dddd d mmm"))`, { Size: '=13', FontWeight: '=FontWeight.Semibold', Color: C.muted, Visible: isDay }),
    label('TsDayTotal', CW - 116, 30, 112, 26, `=${hm('ThisItem.Total')}`, { Size: '=13', FontWeight: '=FontWeight.Semibold', Color: C.muted, Align: '=Align.Right', Visible: isDay, ...end }),
    // an entry
    rect('TsCard', 0, 0, CW, 62, { Visible: isEntry, ...stretch }),
    label('TsProj', 14, 8, CW - 150, 24, `=${ent('Project')}`, { Size: '=15', FontWeight: '=FontWeight.Semibold', Visible: isEntry, ...stretch }),
    label('TsLine', 14, 34, CW - 150, 20, `=${span('ThisItem')} & If(IsBlank(${ent('Note')}), "", " · " & ${ent('Note')})`, { Size: '=12', Color: C.muted, Visible: isEntry, ...stretch }),
    label('TsHours', CW - 132, 8, 118, 26, `=If(IsBlank(${ent('Hours')}), "running", ${hm(ent('Hours'))})`, { Size: '=15', FontWeight: '=FontWeight.Semibold', Align: '=Align.Right', Visible: isEntry, ...end }),
    node('TsBillChip', 'Badge', { ...geo(CW - 14 - 84 - 34, 33, 84, 22), Text: `=If(${ent('Billable')}, "Billable", "Not billable")`, Size: '=11', TextColor: `=If(${ent('Billable')}, ${TONE.blue[0]}, ${TONE.grey[0]})`, Color: `=If(${ent('Billable')}, ${TONE.blue[1]}, ${TONE.grey[1]})`, Visible: isEntry, ...end }),
    node('TsAgain', 'IconButton', { ...geo(CW - 14 - 26, 31, 26, 26), Icon: '="Play"', Fill: C.brandSoft, Color: C.brand, Tooltip: '="Start the timer again on this"', Visible: `=ThisItem.K = "e" && !IsBlank(${ent('Hours')})`, ...end,
      OnSelect: `=Set(varSkipRow, true); ${START(ent('Project'), ent('Note'), ent('Billable'))}` }),
  ])
  const byProject = node('TsProjects', 'Gallery', {
    ...geo(M, gy, CW, gh), TemplateHeight: '=72', Gap: '=6', ShowScrollbar: '=false', Selectable: '=false', Visible: '=varView = "By project"',
    // the week read once, grouped in the browser (a week is a few dozen rows)
    Items: `=With({wk: FirstN(${DONE}, 2000)}, Sort(AddColumns(GroupBy(wk, ${q(e('Project'))}, "Rows"), "Total", Sum(Rows, ${e('Hours')}), "Bill", Sum(Filter(Rows, ${e('Billable')}), ${e('Hours')}), "Count", CountRows(Rows), "Share", Sum(Rows, ${e('Hours')}) / Max(0.01, Sum(wk, ${e('Hours')}))), Total, SortOrder.Descending))`,
    AnchorH: '=Anchor.Stretch', AnchorV: '=Anchor.Stretch', EmptyText: '="No time this week yet"',
  }, [
    rect('TsPCard', 0, 0, CW, 72, stretch),
    label('TsPName', 14, 10, CW - 140, 24, `=ThisItem.${e('Project')}`, { Size: '=15', FontWeight: '=FontWeight.Semibold', ...stretch }),
    label('TsPTotal', CW - 124, 10, 110, 24, '=' + hm('ThisItem.Total'), { Size: '=15', FontWeight: '=FontWeight.Semibold', Align: '=Align.Right', ...end }),
    label('TsPLine', 14, 34, CW - 28, 18, `=Text(ThisItem.Count) & If(ThisItem.Count = 1, " entry", " entries") & " · billable " & ${hm('ThisItem.Bill')}`, { Size: '=12', Color: C.muted, ...stretch }),
    rect('TsPBarBg', 14, 56, CW - 28, 6, { Fill: '=RGBA(244, 244, 245, 1)', BorderWidth: '=0', Radius: '=3', ...stretch }),
    rect('TsPBar', 14, 56, CW - 28, 6, { Width: '=Max(6, (Parent.Width - 28) * ThisItem.Share)', Fill: C.brand, BorderWidth: '=0', Radius: '=3' }),
  ])
  return [
    node('TsView', 'SegmentedControl', { ...geo(M, y, CW, 36), Items: '=["Entries", "By project"]', Default: '=varView', OnChange: '=Set(varView, TsView.SelectedText)', ...stretch }),
    entries,
    byProject,
    button('TsAdd', M, PH - 64, CW, 48, '+ Add time', 'Set(varEntry, Blank()); Set(varSheet, true); Reset(SdDate); Reset(SdMode); Reset(SdFrom); Reset(SdTo); Reset(SdHours); Reset(SdProject); Reset(SdNote); Reset(SdBill)', { ...stretch, AnchorV: '=Anchor.End', Radius: '=12' }),
  ]
}

/** the sheet: time added by hand, or an entry changed or deleted */
function sheet() {
  const h = 540, v = '=varSheet', w = PW
  const editing = '!IsBlank(varEntry)'
  const byHours = 'SdMode.SelectedText = "Hours"'
  const fieldLabel = (name, lx, ly, lw, text, p = {}) => label(name, lx, ly, lw, 18, `=${q(text)}`, { Size: '=12', Color: C.muted, ...p })
  const f = at('SdDate.SelectedDate', 'SdFrom.Value')
  const t0 = at('SdDate.SelectedDate', 'SdTo.Value')
  const SAVE = `With({d: SdDate.SelectedDate, f: ${f}, t0: ${t0}}, With({t: If(t0 <= f, DateAdd(t0, 1, "Days"), t0)}, With({hrs: If(${byHours}, SdHours.Value, Round(DateDiff(f, t, "Minutes") / 60, 2))},
    If(IsBlank(d), Notify("Pick a date", NotificationType.Warning),
      IsBlank(Trim(SdProject.Value)), Notify("Type a project or client", NotificationType.Warning),
      !(${byHours}) && (Len(SdFrom.Value) < 5 || Len(SdTo.Value) < 5), Notify("Pick the time from and to", NotificationType.Warning),
      Coalesce(hrs, 0) <= 0 || hrs > 24, Notify("The hours must be more than 0 and at most 24", NotificationType.Warning),
      Patch(${T}, If(${editing}, LookUp(${T}, id = varEntry.id), Defaults(${T})), {${e('WorkDate')}: d, ${e('Started')}: If(${byHours}, Blank(), f), ${e('Ended')}: If(${byHours}, Blank(), t), ${e('Hours')}: hrs, ${e('Project')}: Trim(SdProject.Value), ${e('Note')}: Trim(SdNote.Value), ${e('Billable')}: SdBill.Value});
      Notify(If(${editing}, "Saved", "Time added: " & ${hm('hrs')}), NotificationType.Success); Set(varSheet, false); Set(varEntry, Blank())))))`.replace(/\n\s*/g, ' ')
  const kids = [
    label('SdTitle', 20, 16, w - 80, 28, `=If(${editing}, "Change time", "Add time")`, { Size: '=18', FontWeight: '=FontWeight.Semibold' }),
    button('SdClose', w - 44, 12, 36, 36, '×', 'Set(varSheet, false)', { ...ghost, ...end, Tooltip: '="Close"' }),
    fieldLabel('SdDateLabel', 20, 60, 150, 'Date'),
    node('SdDate', 'DatePicker', { ...geo(20, 80, 156, 40), Default: '=Coalesce(varEntry.' + e('WorkDate') + ', varDay, Today())' }),
    fieldLabel('SdModeLabel', 188, 60, w - 208, 'Time as', { ...stretch }),
    node('SdMode', 'SegmentedControl', { ...geo(188, 80, w - 208, 40), Items: '=["From–to", "Hours"]', Default: `=If(${editing} && IsBlank(varEntry.${e('Started')}), "Hours", "From–to")`, ...stretch }),
    fieldLabel('SdFromLabel', 20, 134, 150, 'From', { Visible: `=!(${byHours})` }),
    node('SdFrom', 'TimePicker', { ...geo(20, 154, 156, 40), Default: `=If(${editing} && !IsBlank(varEntry.${e('Started')}), Text(varEntry.${e('Started')}, "hh:mm"), "09:00")`, MinuteStep: '=5', Visible: `=!(${byHours})` }),
    fieldLabel('SdToLabel', 188, 134, 60, 'To', { Visible: `=!(${byHours})` }),
    node('SdTo', 'TimePicker', { ...geo(188, 154, w - 208, 40), Default: `=If(${editing} && !IsBlank(varEntry.${e('Ended')}), Text(varEntry.${e('Ended')}, "hh:mm"), "10:00")`, MinuteStep: '=5', Visible: `=!(${byHours})` }),
    fieldLabel('SdHoursLabel', 20, 134, 150, 'Hours', { Visible: `=${byHours}` }),
    node('SdHours', 'NumberInput', { ...geo(20, 154, 156, 40), Default: '=Coalesce(varEntry.' + e('Hours') + ', 1)', Min: '=0.25', Max: '=24', Step: '=0.25', Visible: `=${byHours}` }),
    label('SdSpan', 248, 134, w - 268, 18, `=With({f: ${f}, t0: ${t0}}, With({t: If(t0 <= f, DateAdd(t0, 1, "Days"), t0)}, "= " & ${hm('DateDiff(f, t, "Minutes") / 60')}))`, { Size: '=12', Color: C.brand, Align: '=Align.Right', Visible: `=!(${byHours})`, ...stretch }),
    fieldLabel('SdProjectLabel', 20, 208, w - 40, 'Project or client', stretch),
    node('SdProject', 'TextInput', { ...geo(20, 228, w - 40, 40), Placeholder: '="For example Sharma Sweets"', Default: `=Coalesce(varEntry.${e('Project')}, "")`, ...stretch }),
    fieldLabel('SdNoteLabel', 20, 282, w - 40, 'Note', stretch),
    node('SdNote', 'TextInput', { ...geo(20, 302, w - 40, 40), Placeholder: '="What was done (optional)"', Default: `=Coalesce(varEntry.${e('Note')}, "")`, ...stretch }),
    node('SdBill', 'Toggle', { ...geo(20, 358, w - 40, 32), Text: '="Billable"', Default: `=If(${editing}, varEntry.${e('Billable')}, true)`, ...stretch }),
    button('SdSave', 20, 408, w - 40, 48, 'Save', SAVE, { ...stretch, Radius: '=12' }),
    button('SdDelete', 20, 466, (w - 52) / 2, 40, 'Delete', `Remove(${T}, LookUp(${T}, id = varEntry.id)); Set(varSheet, false); Set(varEntry, Blank()); Notify("Entry deleted", NotificationType.Success)`, { ...ghost, Color: '=RGBA(185, 28, 28, 1)', Visible: `=${editing}` }),
    button('SdCancel', 20 + (w - 52) / 2 + 12, 466, (w - 52) / 2, 40, 'Cancel', 'Set(varSheet, false)', { ...outline, ...end }),
  ]
  return [
    rect('SdShade', 0, 0, PW, PH, { Fill: '=RGBA(24, 24, 27, 0.35)', BorderWidth: '=0', Radius: '=0', Visible: v, AnchorH: '=Anchor.Stretch', AnchorV: '=Anchor.Stretch' }),
    group('SdPanel', 0, PH - h, PW, h, kids, { Fill: C.white, BorderColor: C.line, BorderWidth: '=1', Radius: '=16', Visible: v, AnchorH: '=Anchor.Stretch', AnchorV: '=Anchor.End' }),
  ]
}

export function app() {
  return {
    formatVersion: 2, name: 'Timesheet', width: PW, height: PH, scaleMode: 'responsive', theme: { mode: 'light' },
    dataSources: [T],
    appProps: { OnStart: '=Set(varWeek, DateAdd(Today(), -Weekday(Today(), 3), "Days")); Set(varNow, Now()); Set(varDay, Blank()); Set(varView, "Entries"); Set(varSheet, false); Set(varEntry, Blank()); Set(varSkipRow, false)' },
    screens: [node('TsScreen', 'Screen', { Fill: C.page }, [...top(), ...week(), ...timerCard(), ...dayStrip(), ...lists(), ...sheet()])],
  }
}

/** UI component ids from their names (unique within an app), so the package is the same on every run */
function stableIds(a, prefix) {
  const seen = new Set()
  const walk = (nd) => {
    if (seen.has(nd.name)) throw new Error(`${a.name}: the name ${nd.name} is used twice`)
    seen.add(nd.name)
    nd.id = `${prefix}_${nd.name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase()}`
    for (const ch of nd.children ?? []) walk(ch)
  }
  for (const s of a.screens) walk(s)
  return a
}

/* ------------------------------------------------------------------ the table and its SAMPLE rows */

const col = (id, lbl, type, create = {}, extra = {}) => ({ id, label: lbl, types: [type], required: !!create.required, ...extra, create: { type, ...create } })
export const SLOTS = [
  {
    id: 'Entries', label: 'Time entries', description: 'Every stretch of work: the date, from and to (or just the hours), the project or client, a note and whether it is billable.', required: true, defaultMode: 'create',
    create: { name: 'TimeEntries', displayName: 'Time entries', primaryColumn: 'Project', description: 'Time entries of the Timesheet: a timer or time added by hand, per project or client.' },
    columns: [
      col('Project', 'Project or client', 'text', { required: true, indexed: true }),
      { ...col('Note', 'Note', 'text'), types: ['text', 'multiline'] },
      { ...col('WorkDate', 'Date', 'date', { required: true, indexed: true }), types: ['date', 'datetime'] },
      col('Started', 'From', 'datetime'),
      col('Ended', 'To', 'datetime'),
      { ...col('Hours', 'Hours', 'decimal'), types: ['decimal', 'number', 'currency'], description: 'Worked hours; blank while the timer runs.' },
      col('Billable', 'Billable', 'boolean', { default: 'true' }),
    ],
  },
]

/* the sample week: Monday 14 to Saturday 19 December 2026 (India time) */
const ist = (d, hh, mm) => new Date(Date.UTC(2026, 11, d, hh, mm) - 330 * 60_000).toISOString()
/** [id, day, from, to (or null and hours), project, note, billable] */
const ROWS = [
  ['t1', 14, '09:30', '12:45', 'Sharma Sweets', 'Diwali catalogue layout', true],
  ['t2', 14, '14:00', '17:15', 'Mehta Electricals', 'Showroom price list', true],
  ['t3', 15, '10:00', '13:00', 'Sharma Sweets', 'Box labels, second round', true],
  ['t4', 15, null, 1.5, 'Admin', 'GST papers and invoices', false],
  ['t5', 16, '09:00', '11:30', 'Noor Boutique', 'Wedding lookbook photos', true],
  ['t6', 16, '12:15', '15:45', 'Mehta Electricals', 'Website banner', true],
  ['t7', 17, '10:30', '13:30', 'Noor Boutique', 'Lookbook retouching', true],
  ['t8', 17, '16:00', '17:00', 'Learning', 'Course: colour basics', false],
  ['t9', 18, '09:15', '12:15', 'Iyer Caterers', 'Menu card', true],
  ['t10', 18, '13:00', '15:30', 'Sharma Sweets', 'Instagram posts for the week', true],
  ['t11', 19, '10:00', '12:00', 'Iyer Caterers', 'Menu card changes', true],
]
export const SAMPLE_ENTRIES = ROWS.map(([_id, d, from, to, project, note, billable]) => {
  const day = `2026-12-${String(d).padStart(2, '0')}`
  if (from === null) return { _id, Project: `SAMPLE ${project}`, Note: note, WorkDate: day, Hours: to, Billable: billable }
  const [fh, fm] = from.split(':').map(Number), [th, tm] = to.split(':').map(Number)
  const hours = Math.round(((th * 60 + tm) - (fh * 60 + fm)) / 60 * 100) / 100
  return { _id, Project: `SAMPLE ${project}`, Note: note, WorkDate: day, Started: ist(d, fh, fm), Ended: ist(d, th, tm), Hours: hours, Billable: billable }
})

export function pack() {
  return {
    format: 'appbuilder/template',
    formatVersion: 2,
    id: 'builtin.pa-timesheet',
    version: '1.0.0',
    kind: 'solution',
    name: 'Timesheet',
    shortName: 'Timesheet',
    prefix: 'Ts',
    description: 'Track your working time on one page, made for the phone: start and stop a timer, or add time by hand (from–to or hours) for a project or client. See the week by day and by project with its totals and billable hours, and share the week as a CSV file.',
    publisher: 'PA Studio',
    tags: ['timesheet', 'time tracking', 'timer', 'hours', 'billable', 'freelancer', 'small business'],
    minPlatformVersion: '0.7.0',
    modes: ['copy', 'linked'],
    slots: SLOTS,
    payload: {
      apps: [
        { key: 'Timesheet', name: 'Timesheet', description: 'One page for the phone (the computer shows it phone-size): timer, time by hand, the week by day and by project, CSV.', phone: true, app: stableIds(app(), 'tsht') },
      ],
      sample: { Entries: SAMPLE_ENTRIES },
    },
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  fs.writeFileSync(OUT_FILE, `${JSON.stringify(pack(), null, 2)}\n`)
  console.log(`wrote ${path.relative(root, OUT_FILE)}`)
  const r = spawnSync(process.execPath, [path.join('server', 'core', 'templates', 'manifest.ts'), '--write'], { cwd: root, stdio: 'inherit' })
  process.exitCode = r.status ?? 1
}
