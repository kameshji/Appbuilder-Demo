// The Instagram queue: which post goes out on which day (the calendar's order, one a day from 28 Nov 2026, 18:30 IST).
// Prints JSON: [{ n, date, id, file, caption, alt }]. Post 01 was published by hand on 27 Nov.
import { POSTS } from './posts.mjs'
const ORDER = [2, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 3, 4, 17, 18, 19, 20, 21, 22, 23, 24, 29, 25, 26, 27, 28, 30]
const start = Date.UTC(2026, 10, 28)
console.log(JSON.stringify(ORDER.map((id, i) => {
  const p = POSTS.find((x) => x.id === id)
  const d = new Date(start + i * 86400000)
  return { n: i + 1, date: d.toISOString().slice(0, 10), id, file: `post-${String(id).padStart(2, '0')}.jpg`, caption: `${p.caption}\n\nStart free: pastudio.pothipath.com\n\n${p.tags.join(' ')}`, alt: p.alt }
}), null, 1))
