/**
 * When something is to be done, read from a few words in English or Hinglish ("kal 5 baje", "tomorrow 5pm", "friday",
 * "25 dec 10:30", "shaam 6 baje"), for the chat's /task (server/core/assistant/commands.ts). The words found are taken
 * out of the text; what is left is the task. Local time of the computer. Nothing is guessed beyond these rules:
 *
 *  - a day: today / aaj, tomorrow / kal, day after tomorrow / parso, a weekday (English or Hindi: somvar ... ravivar;
 *    the next one, never today), a date (25 dec, dec 25, 25/12, 25-12-2026, 2026-12-25; a date already gone this year
 *    is next year's)
 *  - a time: 5pm, 5:30 pm, 17:30, at 5, 5 baje, subah 9 baje (morning), dopahar 2 baje, shaam 6 baje, raat 9 baje. An
 *    hour from 1 to 7 without am, pm or a part of the day is in the afternoon or evening ("5 baje" = 17:00)
 *  - a time without a day: today if it is still to come, else tomorrow
 */
export interface When { text: string; date: string | null; time: string | null }

const WEEKDAYS: [RegExp, number][] = [
  [/^(sunday|sun|ravivar|itwar|itvaar)$/, 0], [/^(monday|mon|somvar|somwar)$/, 1], [/^(tuesday|tue|tues|mangalvar|mangalwar)$/, 2],
  [/^(wednesday|wed|budhvar|budhwar)$/, 3], [/^(thursday|thu|thur|thurs|guruvar|guruwar|brihaspativar)$/, 4], [/^(friday|fri|shukravar|shukrawar)$/, 5],
  [/^(saturday|sat|shanivar|shaniwar)$/, 6],
]
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const monthOf = (w: string): number => { const i = MONTHS.indexOf(w.slice(0, 3).toLowerCase()); return /^[a-z]{3,9}$/i.test(w) ? i : -1 }

const pad = (n: number): string => String(n).padStart(2, '0')
const dayText = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const addDays = (d: Date, n: number): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
const validDay = (y: number, m: number, d: number): Date | null => {
  const x = new Date(y, m, d)
  return x.getFullYear() === y && x.getMonth() === m && x.getDate() === d ? x : null
}

export function parseWhen(input: string, now = new Date()): When {
  let text = ` ${input.replace(/\s+/g, ' ').trim()} `
  let date: Date | null = null
  let hour: number | null = null
  let minute = 0
  const take = (re: RegExp, fn: (m: RegExpExecArray) => boolean | void): void => {
    const m = re.exec(text)
    if (m && fn(m) !== false) text = text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length)
  }
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())

  // the day
  take(/ (day after tomorrow|parso|parson) /i, () => { date = addDays(today, 2) })
  if (!date) take(/ (tomorrow|tmrw|kal) /i, () => { date = addDays(today, 1) })
  if (!date) take(/ (today|aaj|tonight) /i, () => { date = today })
  // a weekday, anywhere in the text: the next one (never today)
  if (!date) {
    for (const word of text.trim().split(' ')) {
      const hit = WEEKDAYS.find(([re]) => re.test(word.toLowerCase()))
      if (!hit) continue
      const ahead = ((hit[1] - today.getDay() + 7) % 7) || 7
      date = addDays(today, ahead)
      take(new RegExp(` (?:(?:next|on|agle|is) )?${word} `, 'i'), () => {})
      break
    }
  }
  if (!date) take(/ (\d{4})-(\d{1,2})-(\d{1,2}) /, (m) => { const d = validDay(+m[1]!, +m[2]! - 1, +m[3]!); if (!d) return false; date = d })
  if (!date) take(/ (?:on )?(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))? /, (m) => {
    const y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : today.getFullYear()
    let d = validDay(y, +m[2]! - 1, +m[1]!)
    if (!d) return false
    if (!m[3] && d < today) d = validDay(y + 1, +m[2]! - 1, +m[1]!)
    date = d
  })
  if (!date) take(/ (?:on )?(\d{1,2})(?:st|nd|rd|th)? ([a-z]{3,9}) /i, (m) => {
    const mo = monthOf(m[2]!)
    if (mo < 0) return false
    let d = validDay(today.getFullYear(), mo, +m[1]!)
    if (!d) return false
    if (d < today) d = validDay(today.getFullYear() + 1, mo, +m[1]!)
    date = d
  })
  if (!date) take(/ (?:on )?([a-z]{3,9}) (\d{1,2})(?:st|nd|rd|th)? /i, (m) => {
    const mo = monthOf(m[1]!)
    if (mo < 0) return false
    let d = validDay(today.getFullYear(), mo, +m[2]!)
    if (!d) return false
    if (d < today) d = validDay(today.getFullYear() + 1, mo, +m[2]!)
    date = d
  })

  // the time
  let part: 'am' | 'pm' | null = null
  take(/ (subah|savere|morning) /i, () => { part = 'am' })
  take(/ (dopahar|dopehar|afternoon|shaam|sham|evening|raat|night) /i, () => { part = 'pm' })
  take(/ (?:at |@ )?(\d{1,2})(?::|\.)(\d{2}) ?(am|pm|baje)? /i, (m) => {
    const h = +m[1]!, mi = +m[2]!
    if (h > 23 || mi > 59) return false
    hour = h; minute = mi
    if (m[3] && /am|pm/i.test(m[3])) part = m[3].toLowerCase() as 'am' | 'pm'
  })
  if (hour === null) take(/ (?:at |@ )?(\d{1,2}) ?(am|pm) /i, (m) => { const h = +m[1]!; if (h < 1 || h > 12) return false; hour = h; part = m[2]!.toLowerCase() as 'am' | 'pm' })
  if (hour === null) take(/ (?:at )?(\d{1,2}) baje /i, (m) => { const h = +m[1]!; if (h > 23) return false; hour = h })
  if (hour === null) take(/ at (\d{1,2}) /i, (m) => { const h = +m[1]!; if (h > 23) return false; hour = h })
  let time: string | null = null
  if (hour !== null) {
    let h: number = hour
    if (part === 'pm' && h < 12) h += 12
    else if (part === 'am' && h === 12) h = 0
    else if (!part && h >= 1 && h <= 7) h += 12
    time = `${pad(h)}:${pad(minute)}`
    if (!date) {
      const at = new Date(today.getFullYear(), today.getMonth(), today.getDate(), h, minute)
      date = at > now ? today : addDays(today, 1)
    }
  }
  const d = date as Date | null
  return { text: text.replace(/\s+/g, ' ').trim().replace(/^(?:to|ko|ki|ke|-|:)\s+/i, '').replace(/\s+(?:at|on|ko|ke|ki|-)$/i, ''), date: d ? dayText(d) : null, time }
}
