/**
 * PA Studio, AI first (docs/plan/ai-first-restructure.md, phase 1): the person's business as the first-run questions ask
 * it, what Today suggests from it, and the hand-off from Home to the assistant.
 *
 * The profile is stored with the assistant's settings on the server (server/core/assistant/settings.ts, business), so
 * the computer and a paired phone see the same one and the assistant talks in the chosen language.
 */
import { useSyncExternalStore } from 'react'
import { idCall } from '../identityApi'
import { go } from '@/router'

export type BusinessType = 'shop' | 'clinic' | 'salon' | 'services' | 'rentals' | 'delivery' | 'workshop' | 'food' | 'other'
export type Focus = 'stock' | 'bills' | 'customers' | 'staff' | 'appointments'
export type Language = 'en' | 'hi' | 'hinglish'
export type Level = 'ask' | 'build'
export interface BusinessProfile {
  type: BusinessType | ''; focus: Focus[]; language: Language | ''; level: Level; setupDone: boolean
  /** the "Getting started" card on Today was finished or put away */
  guideDone: boolean
  /** the person's own words, sent to the assistant with every request: about them, their business, standing instructions */
  about: string; story: string; instructions: string
}
/** the most characters each of those texts may have (as the server checks: server/core/assistant/settings.ts) */
export const PROFILE_LIMITS = { about: 1500, story: 4000, instructions: 3000 } as const

export const EMPTY_PROFILE: BusinessProfile = { type: '', focus: [], language: '', level: 'ask', setupDone: false, guideDone: false, about: '', story: '', instructions: '' }

export const TYPES: { id: BusinessType; label: string; hint: string }[] = [
  { id: 'shop', label: 'Shop or trader', hint: 'Kirana, hardware, clothes, wholesale' },
  { id: 'clinic', label: 'Clinic', hint: 'Doctor, dentist, physio, lab' },
  { id: 'salon', label: 'Salon or studio', hint: 'Beauty, fitness, coaching' },
  { id: 'services', label: 'Services', hint: 'Repairs, agency, consulting, contractor' },
  { id: 'rentals', label: 'Rentals', hint: 'Flats, shops, PG, equipment' },
  { id: 'delivery', label: 'Delivery round', hint: 'Milk, newspapers, tiffin, water' },
  { id: 'workshop', label: 'Workshop or maker', hint: 'Furniture, fabrication, tailoring, made to order' },
  { id: 'food', label: 'Food or restaurant', hint: 'Dhaba, cafe, sweets, catering, cloud kitchen' },
  { id: 'other', label: 'Something else', hint: 'Tell the assistant in your own words' },
]
export const FOCUS: { id: Focus; label: string }[] = [
  { id: 'stock', label: 'Stock' },
  { id: 'bills', label: 'Bills and payments' },
  { id: 'customers', label: 'Customers and follow-ups' },
  { id: 'staff', label: 'Staff' },
  { id: 'appointments', label: 'Appointments' },
]
export const LANGUAGES: { id: Language; label: string; sample: string }[] = [
  { id: 'en', label: 'English', sample: 'Who still owes me money?' },
  { id: 'hinglish', label: 'Hinglish', sample: 'Kis kis ka paisa baaki hai?' },
  { id: 'hi', label: 'हिन्दी', sample: 'किस-किस का पैसा बाकी है?' },
]

/**
 * A job Today offers, as a card:
 *  - ask: the button sends `ask` to the assistant (things it can do today: tasks, notes, rows of existing lists);
 *  - kit: a ready list and an app to use it, made after the person sees the plan (no AI: platform tables + autoapp);
 *  - sample: one of the ready-made apps that come with PA Studio (server/core/personal/samples.ts).
 */
export type Job =
  | { kind: 'ask'; id: string; title: string; text: string; ask: string }
  | { kind: 'kit'; id: string; title: string; text: string; kit: Kit }
  | { kind: 'sample'; id: string; title: string; text: string; sample: string }

/** a list (table) and its columns, in plain words; the app made from it has a list, a detail and an edit screen */
export interface Kit { table: string; columns: { name: string; type: 'text' | 'multiline' | 'phone' | 'number' | 'currency' | 'date' | 'boolean' | 'choice'; choices?: string[] }[] }

const KITS: Record<Focus, { title: string; text: string; kit: Kit }> = {
  stock: { title: 'Track my stock', text: 'A list of items with quantity, price and the level at which to buy more.', kit: { table: 'Stock', columns: [
    { name: 'Item', type: 'text' }, { name: 'Quantity', type: 'number' }, { name: 'Unit', type: 'choice', choices: ['pcs', 'kg', 'litre', 'packet', 'box'] }, { name: 'Buy more at', type: 'number' }, { name: 'Price', type: 'currency' },
  ] } },
  bills: { title: 'Keep bills and payments', text: 'Who bought what, how much, what is paid and what is still due.', kit: { table: 'Bills', columns: [
    { name: 'Customer', type: 'text' }, { name: 'Phone', type: 'phone' }, { name: 'Amount', type: 'currency' }, { name: 'Paid', type: 'currency' }, { name: 'Due on', type: 'date' }, { name: 'Note', type: 'multiline' },
  ] } },
  customers: { title: 'Keep my customer list', text: 'Names, phone numbers, notes and the next follow-up date.', kit: { table: 'Customers', columns: [
    { name: 'Name', type: 'text' }, { name: 'Phone', type: 'phone' }, { name: 'Area', type: 'text' }, { name: 'Next follow-up', type: 'date' }, { name: 'Note', type: 'multiline' },
  ] } },
  staff: { title: 'Manage my staff', text: 'Who works for you, their phone, salary and when they joined.', kit: { table: 'Staff', columns: [
    { name: 'Name', type: 'text' }, { name: 'Phone', type: 'phone' }, { name: 'Role', type: 'text' }, { name: 'Monthly salary', type: 'currency' }, { name: 'Joined on', type: 'date' },
  ] } },
  appointments: { title: 'Book appointments', text: 'Who is coming when, for what, and whether they came.', kit: { table: 'Appointments', columns: [
    { name: 'Name', type: 'text' }, { name: 'Phone', type: 'phone' }, { name: 'Date', type: 'date' }, { name: 'Time', type: 'text' }, { name: 'For', type: 'text' }, { name: 'Came', type: 'boolean' },
  ] } },
}
/** what each kind of business usually needs first, when the person picked no focus */
const TYPE_FOCUS: Record<BusinessType, Focus[]> = {
  shop: ['stock', 'bills', 'customers'],
  clinic: ['appointments', 'customers', 'bills'],
  salon: ['appointments', 'customers', 'staff'],
  services: ['customers', 'bills', 'staff'],
  rentals: ['bills', 'customers'],
  delivery: ['customers', 'bills'],
  workshop: ['customers', 'bills', 'staff'],
  food: ['bills', 'stock', 'staff'],
  other: ['customers', 'bills', 'stock'],
}
/** the ready-made app that fits a kind of business */
const TYPE_SAMPLE: Partial<Record<BusinessType, { sample: string; app: string; title: string; text: string }>> = {
  rentals: { sample: 'rentals', app: 'Rentals', title: 'Ready app: Rentals', text: 'Buildings, tenants, monthly rent and repairs, with sample data to try first.' },
  delivery: { sample: 'daily-rounds', app: 'Daily Rounds', title: 'Ready app: Daily Rounds', text: 'Routes, customers, holiday pauses, the morning sheet and monthly bills.' },
}

type Phrase = Record<Language, string>
/** the everyday jobs every business has (tasks and notes exist from the start, so the assistant can do them now) */
const DAILY: { id: string; title: string; text: string; ask: Phrase }[] = [
  { id: 'today', title: 'Plan my day', text: 'What is due today, from your tasks and notes.', ask: {
    en: 'What do I have to do today?', hinglish: 'Aaj mujhe kya kya karna hai?', hi: 'आज मुझे क्या-क्या करना है?',
  } },
  { id: 'remember', title: 'Write something down', text: 'A task or a note, just by saying it.', ask: {
    en: 'Remind me to call the supplier tomorrow at 11.', hinglish: 'Kal 11 baje supplier ko call karne ka yaad dilana.', hi: 'कल 11 बजे सप्लायर को फ़ोन करना याद दिलाना।',
  } },
]

const lang = (p: BusinessProfile): Language => p.language || 'en'

/**
 * The jobs Today offers (at most `max`): the ready-made app for the business type, the chosen focus, what the type
 * usually needs, then the daily ones. `have` = names of the person's lists and apps: what they already have is left out.
 */
export function jobsFor(p: BusinessProfile, have: string[] = [], max = 4): Job[] {
  const owned = new Set(have.map((h) => h.trim().toLowerCase()))
  const out: Job[] = []
  const sample = p.type ? TYPE_SAMPLE[p.type] : undefined
  if (sample && !owned.has(sample.app.toLowerCase())) out.push({ kind: 'sample', id: `sample-${sample.sample}`, sample: sample.sample, title: sample.title, text: sample.text })
  const seen = new Set<Focus>()
  for (const f of [...p.focus, ...(p.type ? TYPE_FOCUS[p.type] : (['customers', 'bills', 'stock'] as Focus[]))]) {
    if (seen.has(f)) continue
    seen.add(f)
    const k = KITS[f]
    if (owned.has(k.kit.table.toLowerCase())) continue
    out.push({ kind: 'kit', id: `kit-${f}`, ...k })
  }
  const jobs = out.slice(0, Math.max(0, max - 1))
  for (const d of DAILY) if (jobs.length < max) jobs.push({ kind: 'ask', id: d.id, title: d.title, text: d.text, ask: d.ask[lang(p)] })
  return jobs
}

/** the short example questions under the ask box (use-case examples, in the chosen language) */
export function examplesFor(p: BusinessProfile): string[] {
  const l = lang(p)
  const by: Record<Language, string[]> = {
    en: ['What do I have to do today?', 'Who still owes me money?', 'Note: 50 kg rice arrived', 'Remind me to call Ramesh at 5'],
    hinglish: ['Aaj kya kya karna hai?', 'Kis kis ka paisa baaki hai?', 'Likh lo: 50 kg chawal aaya', 'Shaam 5 baje Ramesh ko call yaad dilana'],
    hi: ['आज क्या-क्या करना है?', 'किस-किस का पैसा बाकी है?', 'लिख लो: 50 किलो चावल आया', 'शाम 5 बजे रमेश को फ़ोन याद दिलाना'],
  }
  return by[l]
}

/* ------------------------------------------------------------------ the stored profile (one copy for the page) */

let profile: BusinessProfile | null = null
let loading: Promise<void> | null = null
const listeners = new Set<() => void>()
const emit = () => { for (const l of listeners) l() }

function load(): Promise<void> {
  loading ??= idCall<{ settings: { business?: BusinessProfile } }>('GET', '/assistant').then(
    (o) => { profile = { ...EMPTY_PROFILE, ...(o.settings.business ?? {}) }; emit() },
    () => { loading = null },
  )
  return loading
}

/** the business profile: null until loaded (the assistant's overview) */
export function useBusiness(): BusinessProfile | null {
  return useSyncExternalStore(
    (l) => { listeners.add(l); if (!profile) void load(); return () => listeners.delete(l) },
    () => profile,
  )
}

/** saves part of the profile; the page shows the change at once */
export async function saveBusiness(change: Partial<BusinessProfile>): Promise<BusinessProfile> {
  const o = await idCall<{ settings: { business: BusinessProfile } }>('PUT', '/assistant/settings', { business: change })
  profile = { ...EMPTY_PROFILE, ...o.settings.business }
  emit()
  return profile
}

/** for tests: forget the loaded profile */
export function resetBusiness(p: BusinessProfile | null = null): void { profile = p; loading = null; emit() }

/* ------------------------------------------------------------------ Home -> the assistant */

const HANDOFF = 'pa-ask-handoff'
/** opens the assistant and sends `text` there as a new chat */
export function askAssistant(text: string): void {
  const t = text.trim()
  if (!t) return
  try { sessionStorage.setItem(HANDOFF, t) } catch { /* private window: the assistant just opens */ }
  go({ page: 'u', id: 'assistant' })
}
const OPEN_CHAT = 'pa-open-chat'
/** opens the assistant on one chat (Today's "Waiting for your OK": the chat that waits) */
export function openAssistantChat(id: string): void {
  try { sessionStorage.setItem(OPEN_CHAT, id) } catch { /* private window: the assistant opens on its last chat */ }
  go({ page: 'u', id: 'assistant' })
}
/** the chat Home asked to open, once (the assistant page opens it) */
export function takeOpenChat(): string {
  try {
    const t = sessionStorage.getItem(OPEN_CHAT) ?? ''
    sessionStorage.removeItem(OPEN_CHAT)
    return t
  } catch {
    return ''
  }
}
/** the question Home handed over, once (the assistant page sends it) */
export function takeHandoff(): string {
  try {
    const t = sessionStorage.getItem(HANDOFF) ?? ''
    sessionStorage.removeItem(HANDOFF)
    return t
  } catch {
    return ''
  }
}
