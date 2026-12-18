/**
 * The assistant's settings (Appbuilder Personal P6). Built to stay configurable across updates:
 *
 *  - Only what the person changed is stored (a "patch" over DEFAULTS). The settings in use are DEFAULTS with the patch
 *    laid over them, so an update that adds an option, a tool or a built-in skill shows it with its default, and every
 *    choice the person made stays.
 *  - What the stored patch holds and this version does not know (a tool or option of a newer or older version) is kept
 *    in storage untouched and simply not used: going back and forth between versions loses nothing.
 *  - Tools and built-in skills are configured by name ({ tools: { <name>: { enabled, alwaysAllow } } },
 *    { skills: { <id>: { enabled } } }); the lists themselves come from the code of the running version.
 *  - `v` is the format of the patch; migrate() brings an older format forward.
 *
 * The key of a bring-your-own-key provider is sealed with the workspace's secret key, never sent to the page again,
 * never logged, and sent only to the address it was entered for.
 */
import { HttpError } from '../contracts.ts'
import { RELAY_MODELS, RELAY_URL } from './relay.ts'

export const SETTINGS_VERSION = 1
/**
 * relay = PA Studio's own AI service (relay.ts); ollama = a model on this device; openai = the person's own key.
 * The default (no kind stored) depends on the licence (owner, 4 Dec 2026): Hero and Super Hero start on the relay; Free
 * starts on Ollama and sends nothing to the relay unless the person chooses it.
 */
export type ProviderKind = 'relay' | 'ollama' | 'openai'
const KINDS: ProviderKind[] = ['relay', 'ollama', 'openai']
export interface ModelSetting {
  /** the model's name at the provider; '' = not set */
  id: string
  /** price per million tokens in and out, in the person's own currency unit; 0 for a model on this device */
  inPrice: number
  outPrice: number
}
export interface AssistantSettings {
  /** hasPriorityKey: the relay's second secret (Claude Haiku), relay only */
  provider: { kind: ProviderKind; baseUrl: string; hasKey: boolean; hasPriorityKey: boolean }
  models: { small: ModelSetting; large: ModelSetting }
  /** all enforced before a model call is made; 0 = no limit for the two cost limits */
  budgets: { requestTokens: number; dayTokens: number; requestCost: number; dayCost: number; maxSteps: number; escalateAfterSteps: number; answerTokens: number }
  tools: Record<string, { enabled: boolean; alwaysAllow: boolean }>
  skills: Record<string, { enabled: boolean }>
  /** auto: the person's message is searched before the model is called, and strong fits go with it (rag.ts recall) */
  knowledge: { notes: boolean; tasks: boolean; clips: boolean; tables: string[]; embeddingModel: string; results: number; auto: boolean }
  /**
   * The business, as the first-run questions ask it (AI-first plan, docs/plan/ai-first-restructure.md): what Today
   * suggests, how the assistant talks, and whether the builder is shown first. '' = not answered.
   */
  business: BusinessProfile
}

export const BUSINESS_TYPES = ['shop', 'clinic', 'salon', 'services', 'rentals', 'delivery', 'workshop', 'food', 'other'] as const
export const BUSINESS_FOCUS = ['stock', 'bills', 'customers', 'staff', 'appointments'] as const
export const LANGUAGES = ['en', 'hi', 'hinglish'] as const
export interface BusinessProfile {
  type: (typeof BUSINESS_TYPES)[number] | ''
  focus: (typeof BUSINESS_FOCUS)[number][]
  language: (typeof LANGUAGES)[number] | ''
  /** ask = Today, chat and the person's own apps first, the builder folded away; build = the builder shown too */
  level: 'ask' | 'build'
  /** the first-run questions were answered or skipped */
  setupDone: boolean
  /** the "Getting started" card on Today was finished or put away */
  guideDone: boolean
  /**
   * In the person's own words, sent with every request (like a CLAUDE.md for the assistant): who they are, what their
   * business is, and standing instructions on how the assistant should work. '' = not written.
   */
  about: string
  story: string
  instructions: string
}
/** how long each of the person's own texts may be (characters) */
export const PROFILE_LIMITS = { about: 1500, story: 4000, instructions: 3000 } as const

export const OLLAMA_URL = 'http://127.0.0.1:11434/v1'
export const DEFAULTS: AssistantSettings = {
  provider: { kind: 'ollama', baseUrl: OLLAMA_URL, hasKey: false, hasPriorityKey: false },
  models: { small: { id: '', inPrice: 0, outPrice: 0 }, large: { id: '', inPrice: 0, outPrice: 0 } },
  budgets: { requestTokens: 30_000, dayTokens: 300_000, requestCost: 0, dayCost: 0, maxSteps: 12, escalateAfterSteps: 6, answerTokens: 3000 },
  tools: {},
  skills: {},
  knowledge: { notes: true, tasks: true, clips: true, tables: [], embeddingModel: '', results: 6, auto: true },
  business: { type: '', focus: [], language: '', level: 'ask', setupDone: false, guideDone: false, about: '', story: '', instructions: '' },
}

type Json = Record<string, unknown>
const isObj = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v)

/** an older stored format brought to this one (nothing to do yet: version 1 is the first) */
export function migrate(stored: unknown): Json {
  if (!isObj(stored)) return { v: SETTINGS_VERSION }
  return { ...stored, v: SETTINGS_VERSION }
}

const num = (v: unknown, def: number, min: number, max: number, whole = true): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return def
  const n = whole ? Math.floor(v) : v
  return Math.min(max, Math.max(min, n))
}
const str = (v: unknown, def: string, max = 300): string => (typeof v === 'string' ? v.trim().slice(0, max) : def)
const bool = (v: unknown, def: boolean): boolean => (typeof v === 'boolean' ? v : def)

function model(v: unknown, def: ModelSetting): ModelSetting {
  const o = isObj(v) ? v : {}
  return { id: str(o.id, def.id, 200), inPrice: num(o.inPrice, def.inPrice, 0, 1_000_000, false), outPrice: num(o.outPrice, def.outPrice, 0, 1_000_000, false) }
}

/**
 * The settings in use: DEFAULTS with the stored patch over them, every value checked (a wrong or missing value falls
 * back to its default). toolNames and skillIds are those of the running version: entries for others are left out here
 * (and stay in storage).
 */
export function effective(storedIn: unknown, known: { tools: { name: string; write: boolean; alwaysAsk?: boolean }[]; skills: string[] }, o: { relayDefault?: boolean; relayEnv?: { normal: boolean; priority: boolean } } = {}): AssistantSettings {
  const p = migrate(storedIn)
  const prov = isObj(p.provider) ? p.provider : {}
  const m = isObj(p.models) ? p.models : {}
  // no kind stored: the relay where the licence makes it the default (o.relayDefault: Hero, Super Hero), unless a model
  // was chosen before the relay existed (then that was a model on this device, and an update must not start sending the
  // person's texts elsewhere); otherwise the model on this device
  const chosenBefore = isObj(m.small) && typeof m.small.id === 'string' && m.small.id.trim() !== ''
  const kind: ProviderKind = KINDS.includes(prov.kind as ProviderKind) ? (prov.kind as ProviderKind) : o.relayDefault && !chosenBefore ? 'relay' : 'ollama'
  const b = isObj(p.budgets) ? p.budgets : {}
  const k = isObj(p.knowledge) ? p.knowledge : {}
  const D = DEFAULTS
  const toolsIn = isObj(p.tools) ? p.tools : {}
  const tools: AssistantSettings['tools'] = {}
  for (const t of known.tools) {
    const o = isObj(toolsIn[t.name]) ? (toolsIn[t.name] as Json) : {}
    // "always allow" exists for tools that change something; a tool that only reads never asks; a tool that always asks
    // (a message to another person) cannot be allowed once for all, whatever is stored
    tools[t.name] = { enabled: bool(o.enabled, true), alwaysAllow: t.write && !t.alwaysAsk ? bool(o.alwaysAllow, false) : false }
  }
  const skillsIn = isObj(p.skills) ? p.skills : {}
  const skills: AssistantSettings['skills'] = {}
  for (const id of known.skills) skills[id] = { enabled: bool(isObj(skillsIn[id]) ? (skillsIn[id] as Json).enabled : undefined, true) }
  // the relay's secrets: stored sealed, or given to this install in its environment (PA_RELAY_KEY, PA_RELAY_PRIORITY_KEY)
  const relayKey = (typeof prov.keySealed === 'string' && prov.keySealed !== '') || (kind === 'relay' && !!o.relayEnv?.normal)
  const biz = isObj(p.business) ? p.business : {}
  const maxSteps = num(b.maxSteps, D.budgets.maxSteps, 1, 40)
  return {
    provider: {
      kind, baseUrl: str(prov.baseUrl, kind === 'ollama' ? OLLAMA_URL : kind === 'relay' ? RELAY_URL : '', 500),
      hasKey: (typeof prov.keySealed === 'string' && prov.keySealed !== '') || (kind === 'relay' && !!o.relayEnv?.normal),
      hasPriorityKey: kind === 'relay' && ((typeof prov.priorityKeySealed === 'string' && prov.priorityKeySealed !== '') || !!o.relayEnv?.priority),
    },
    // the relay has fixed tiers: small = normal (free models), large = priority (Claude Haiku); prices are kept by the
    // relay. No normal secret yet: no model, so the run says what to do and calls nothing
    models: kind === 'relay'
      ? relayKey
        ? { small: { id: RELAY_MODELS.small, inPrice: 0, outPrice: 0 }, large: { id: RELAY_MODELS.large, inPrice: 0, outPrice: 0 } }
        : { small: { id: '', inPrice: 0, outPrice: 0 }, large: { id: '', inPrice: 0, outPrice: 0 } }
      : { small: model(m.small, D.models.small), large: model(m.large, D.models.large) },
    budgets: {
      requestTokens: num(b.requestTokens, D.budgets.requestTokens, 500, 5_000_000), dayTokens: num(b.dayTokens, D.budgets.dayTokens, 500, 100_000_000),
      requestCost: num(b.requestCost, 0, 0, 1_000_000, false), dayCost: num(b.dayCost, 0, 0, 1_000_000, false),
      maxSteps, escalateAfterSteps: Math.min(maxSteps, num(b.escalateAfterSteps, D.budgets.escalateAfterSteps, 1, 40)), answerTokens: num(b.answerTokens, D.budgets.answerTokens, 50, 8000),
    },
    tools, skills,
    knowledge: {
      notes: bool(k.notes, true), tasks: bool(k.tasks, true), clips: bool(k.clips, true),
      tables: Array.isArray(k.tables) ? [...new Set(k.tables.filter((t): t is string => typeof t === 'string' && !!t.trim()).map((t) => t.trim()))].slice(0, 20) : [],
      embeddingModel: str(k.embeddingModel, '', 200), results: num(k.results, D.knowledge.results, 1, 12), auto: bool(k.auto, true),
    },
    business: businessOf(biz),
  }
}

const TYPE_TEXT: Record<BusinessProfile['type'], string> = { shop: 'a shop or trading business', clinic: 'a clinic', salon: 'a salon', services: 'a services business', rentals: 'a rentals business', delivery: 'a delivery round business', workshop: 'a workshop that makes things to order (furniture, fabrication, tailoring)', food: 'a food business (restaurant, dhaba, sweets, tiffin, catering)', other: 'a small business', '': '' }
const LANGUAGE_TEXT: Record<BusinessProfile['language'], string> = {
  en: 'Answer in simple English.',
  hi: 'Answer in simple Hindi (Devanagari script).',
  hinglish: 'Answer in simple Hinglish: Hindi words in Latin letters, mixed with common English words, as people text in India.',
  '': '',
}
/** what the model is told about the business (one or two short lines; '' when nothing was answered) */
export function businessPrompt(b: BusinessProfile): string {
  const parts: string[] = []
  if (b.type) parts.push(`The person runs ${TYPE_TEXT[b.type]}${b.focus.length ? ` and wants help first with: ${b.focus.join(', ')}` : ''}. Use plain business words (customers, stock, bills), not technical ones (tables, columns, components), unless the person uses them.`)
  if (b.language) parts.push(`${LANGUAGE_TEXT[b.language]} If the person writes in another language, answer in theirs.`)
  // the person's own texts: theirs, so instructions (unlike anything a tool reads); the safety rules above still stand
  const own = [
    b.about && `About the person, in their words:\n${b.about}`,
    b.story && `Their business, in their words:\n${b.story}`,
    b.instructions && `The person's standing instructions for you. Follow them, except where they would break the rules above about data, approvals and safety:\n${b.instructions}`,
  ].filter(Boolean)
  return [parts.join(' '), ...own].filter(Boolean).join('\n\n')
}

/** a stored business profile, every value checked against the known lists (unknown values: not answered) */
export function businessOf(o: Json): BusinessProfile {
  const one = <T extends string>(v: unknown, list: readonly T[]): T | '' => (list.includes(v as T) ? (v as T) : '')
  return {
    type: one(o.type, BUSINESS_TYPES),
    focus: Array.isArray(o.focus) ? [...new Set(o.focus.filter((f): f is BusinessProfile['focus'][number] => (BUSINESS_FOCUS as readonly string[]).includes(f as string)))] : [],
    language: one(o.language, LANGUAGES),
    level: o.level === 'build' ? 'build' : 'ask',
    setupDone: bool(o.setupDone, false),
    guideDone: bool(o.guideDone, false),
    about: str(o.about, '', PROFILE_LIMITS.about),
    story: str(o.story, '', PROFILE_LIMITS.story),
    instructions: str(o.instructions, '', PROFILE_LIMITS.instructions),
  }
}

/** where a provider may be: https anywhere; plain http only on this device or the home network (a model on this computer or another of the person's own) */
export function providerUrlProblem(url: string): string | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return 'The address of the provider is not a web address.'
  }
  if (u.username || u.password) return 'The address must not carry a name or password. Put the key in its own field.'
  if (u.protocol === 'https:') return null
  if (u.protocol !== 'http:') return 'The address of the provider must start with https:// (or http:// for a model on this device).'
  const h = u.hostname.toLowerCase()
  const local = h === 'localhost' || /^127\./.test(h) || h === '[::1]' || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)
  return local ? null : 'A provider on the internet must be reached with https://, so the key and your texts are not sent in the clear.'
}

/**
 * A change from the page laid over the stored patch: the new patch to store. Only the parts the change names are
 * touched; everything else in storage (also what this version does not know) stays. `seal` seals a new key.
 * change.provider.key: a string sets it, '' removes it, absent keeps it. A changed address removes the key unless a
 * new one comes with it (a key is only ever sent to the address it was entered for).
 */
export function applyChange(storedIn: unknown, change: unknown, seal: (plain: string) => string): Json {
  if (!isObj(change)) throw new HttpError(422, 'invalid', 'Settings must be a JSON object.')
  const out: Json = structuredClone(migrate(storedIn))
  const section = (name: string): Json => {
    if (!isObj(out[name])) out[name] = {}
    return out[name] as Json
  }
  for (const [name, value] of Object.entries(change)) {
    if (name === 'v') continue
    if (!['provider', 'models', 'budgets', 'tools', 'skills', 'knowledge', 'business'].includes(name)) throw new HttpError(422, 'invalid', `Unknown part of the settings: ${name}.`, name)
    if (!isObj(value)) throw new HttpError(422, 'invalid', `${name} must be an object.`, name)
    const target = section(name)
    if (name === 'provider') {
      const before = typeof target.baseUrl === 'string' ? target.baseUrl : ''
      if (value.kind !== undefined) {
        if (!KINDS.includes(value.kind as ProviderKind)) throw new HttpError(422, 'invalid', 'The provider is "relay" (the AI service of PA Studio), "ollama" (a model on this device) or "openai" (your own key for an OpenAI-compatible service).', 'provider.kind')
        target.kind = value.kind
      }
      if (value.baseUrl !== undefined) {
        const url = str(value.baseUrl, '', 500).replace(/\/+$/, '')
        const problem = url ? providerUrlProblem(url) : null
        if (problem) throw new HttpError(422, 'invalid', problem, 'provider.baseUrl')
        if (url) target.baseUrl = url
        else delete target.baseUrl
        if (url !== before) {
          delete target.keySealed
          delete target.priorityKeySealed
        }
      }
      if (value.key !== undefined) {
        if (typeof value.key !== 'string' || value.key.length > 500) throw new HttpError(422, 'invalid', 'The key is not valid.', 'provider.key')
        if (value.key.trim()) target.keySealed = seal(value.key.trim())
        else delete target.keySealed
      }
      if (value.priorityKey !== undefined) {
        if (typeof value.priorityKey !== 'string' || value.priorityKey.length > 500) throw new HttpError(422, 'invalid', 'The priority key is not valid.', 'provider.priorityKey')
        if (value.priorityKey.trim()) target.priorityKeySealed = seal(value.priorityKey.trim())
        else delete target.priorityKeySealed
      }
      continue
    }
    if (name === 'tools' || name === 'skills' || name === 'models') {
      // one level deeper: { <name>: { ...fields } } laid over what is stored for that name
      for (const [key, fields] of Object.entries(value)) {
        if (!isObj(fields)) throw new HttpError(422, 'invalid', `${name}.${key} must be an object.`, `${name}.${key}`)
        target[key] = { ...(isObj(target[key]) ? (target[key] as Json) : {}), ...fields }
      }
      continue
    }
    if (name === 'business') {
      for (const [k, max] of Object.entries(PROFILE_LIMITS)) {
        const v = value[k]
        if (v === undefined) continue
        if (typeof v !== 'string') throw new HttpError(422, 'invalid', `${k} must be text.`, `business.${k}`)
        if (v.trim().length > max) throw new HttpError(422, 'invalid', `This is ${v.trim().length} characters; at most ${max} fit.`, `business.${k}`)
      }
    }
    Object.assign(target, value)
  }
  return out
}

/** the sealed key of the stored patch (the relay's normal secret), or '' */
export const sealedKey = (stored: unknown, which: 'keySealed' | 'priorityKeySealed' = 'keySealed'): string => {
  const p = isObj(stored) && isObj(stored.provider) ? stored.provider : {}
  return typeof p[which] === 'string' ? p[which] : ''
}
