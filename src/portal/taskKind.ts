/**
 * The kind of a task, read from its words (tasks have no category column): what the picture on its board card shows.
 * English and the Hinglish a one-person business writes ("Sharma ko call karo", "udhaar lena", "maal mangwana").
 * The first kind whose words match wins, so the more particular kinds come first.
 */
export const TASK_KINDS = ['money', 'call', 'meeting', 'write', 'delivery', 'buy', 'repair', 'general'] as const
export type TaskKind = (typeof TASK_KINDS)[number]

export const TASK_KIND_LABEL: Record<TaskKind, string> = {
  money: 'Money', call: 'Call', meeting: 'Meeting', delivery: 'Delivery', buy: 'Buying', repair: 'Repair or service', write: 'Writing', general: 'To do',
}

/** the words of each kind; each also matches with -s, -es, -ing or -ed ("payments", "calling", "delivered") */
const WORDS: [TaskKind, string[]][] = [
  ['money', ['pay', 'paid', 'payment', 'bill', 'invoice', 'collect', 'due', 'owe', 'udhaar', 'udhar', 'baaki', 'paisa', 'paise', 'rupee', 'rs', 'gst', 'tax', 'bank', 'emi', 'loan', 'salary', 'refund', 'deposit', 'khata', 'hisaab', 'hisab', 'cash', 'amount']],
  ['call', ['call', 'phone', 'ring', 'dial', 'whatsapp', 'follow up', 'follow-up', 'followup', 'remind', 'baat']],
  ['meeting', ['meet', 'meeting', 'visit', 'appointment', 'demo', 'review', 'interview', 'milna', 'mulaqat']],
  ['write', ['write', 'draft', 'email', 'e-mail', 'mail', 'quote', 'quotation', 'proposal', 'letter', 'note', 'report', 'likhna', 'likho']],
  ['delivery', ['deliver', 'delivery', 'dispatch', 'ship', 'courier', 'parcel', 'send', 'pickup', 'pick up', 'drop', 'bhejna', 'bhejo', 'pahunchana']],
  ['buy', ['buy', 'order', 'purchase', 'stock', 'restock', 'supplier', 'maal', 'kharid', 'kharidna', 'mangwana', 'mangwao', 'grocery', 'groceries', 'inventory']],
  ['repair', ['fix', 'repair', 'service', 'install', 'clean', 'maintenance', 'ac', 'fridge', 'plumber', 'plumbing', 'wiring', 'theek']],
]
const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[ -]/g, '[ -]?')
const MATCH: [TaskKind, RegExp][] = WORDS.map(([k, ws]) => [k, new RegExp(`\\b(?:${ws.map(esc).join('|')})(?:s|es|ing|ed)?\\b|${k === 'money' ? '₹' : '(?!)'}`)])

/** the kind of a task from its subject and, when given, its description */
export function taskKind(subject: string, description?: string | null): TaskKind {
  const text = `${subject} ${description ?? ''}`.toLowerCase()
  for (const [k, re] of MATCH) if (re.test(text)) return k
  return 'general'
}
