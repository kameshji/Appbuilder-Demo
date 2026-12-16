/**
 * How the chat looks, set by the person (the gear at the foot of the chats card, ChatLookDialog): the accent colour of
 * the conversation, whether the assistant's thinking opens by itself, how dense the messages sit, and how lively the
 * colour orbs behind the app are. Kept on this computer (localStorage); applied as CSS variables and data attributes on
 * <html> (index.css: --pa-accent-h, [data-pa-orbs], [data-pa-density]).
 */
import { useSyncExternalStore } from 'react'

export const ACCENTS = {
  violet: { label: 'Violet', hue: 290 },
  indigo: { label: 'Indigo', hue: 268 },
  rose: { label: 'Rose', hue: 355 },
  teal: { label: 'Teal', hue: 190 },
  amber: { label: 'Amber', hue: 65 },
} as const
export type Accent = keyof typeof ACCENTS

export interface ChatLook {
  accent: Accent
  /** the thinking of an answer shows open (otherwise folded, opened on a click) */
  thinkingOpen: boolean
  density: 'comfortable' | 'compact'
  orbs: 'calm' | 'normal' | 'vivid'
}
export const DEFAULT_LOOK: ChatLook = { accent: 'violet', thinkingOpen: false, density: 'comfortable', orbs: 'normal' }

const KEY = 'pa.chat.look.v1'
const subs = new Set<() => void>()
let current: ChatLook = read()

function read(): ChatLook {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<ChatLook>
    return {
      accent: raw.accent && raw.accent in ACCENTS ? raw.accent : DEFAULT_LOOK.accent,
      thinkingOpen: raw.thinkingOpen === true,
      density: raw.density === 'compact' ? 'compact' : 'comfortable',
      orbs: raw.orbs === 'calm' || raw.orbs === 'vivid' ? raw.orbs : 'normal',
    }
  } catch {
    return DEFAULT_LOOK
  }
}

/** puts the look on <html>; called once at start and on every change */
export function applyLook(l: ChatLook = current): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.style.setProperty('--pa-accent-h', String(ACCENTS[l.accent].hue))
  root.dataset.paOrbs = l.orbs
  root.dataset.paDensity = l.density
}

export function setLook(change: Partial<ChatLook>): void {
  current = { ...current, ...change }
  try { localStorage.setItem(KEY, JSON.stringify(current)) } catch { /* private window: this visit only */ }
  applyLook(current)
  for (const f of subs) f()
}

export function useChatLook(): ChatLook {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => current, () => current)
}

applyLook()
