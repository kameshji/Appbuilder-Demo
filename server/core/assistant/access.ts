/**
 * The assistant's model for other parts of PA Studio: the settings the person chose (provider, key, models, daily
 * limits) and the model client made from them. The assistant's own routes use it (index.ts), and so does any feature
 * that asks the model for one piece of text (Mail's drafts: server/core/mail/ai.ts). No new provider and no new key:
 * whatever is set on the Assistant page is used, and every call is written to the assistant's audit and counted in its
 * daily limits.
 */
import { HttpError } from '../contracts.ts'
import type { SqlDb } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { currentEnvironment } from '../env-context.ts'
import { personalFor } from '../personal/edition.ts'
import { effective, sealedKey, type AssistantSettings } from './settings.ts'
import { ProviderError, createProvider, roughTokens, type Provider } from './provider.ts'
import { createRelayProvider, relayDefaultFor } from './relay.ts'
import { KNOWN_TOOLS } from './tools.ts'
import { BUILTIN_SKILLS } from './skills.ts'

const KNOWN = { tools: KNOWN_TOOLS, skills: BUILTIN_SKILLS.map((s) => s.id) }
const schema = (): string => `"${currentEnvironment().schema}"`
const S = (): string => `${schema()}."ab_assistant_settings"`
const A = (): string => `${schema()}."ab_assistant_audit"`

/** the relay's secrets given to this install in its environment (used when none is stored) */
export const relayEnv = () => ({ normal: process.env.PA_RELAY_KEY ?? '', priority: process.env.PA_RELAY_PRIORITY_KEY ?? '' })

/** what is stored, as JSON ({} when nothing or something unreadable is) */
export async function storedAssistantSettings(d: SqlDb): Promise<unknown> {
  const rows = await d.query<{ data: string }>(`SELECT data FROM ${S()} WHERE id = 'settings'`)
  if (!rows.length) return {}
  try {
    return JSON.parse(rows[0]!.data)
  } catch {
    return {}
  }
}

export async function assistantSettingsOf(services: CoreServices, d: SqlDb): Promise<{ settings: AssistantSettings; raw: unknown }> {
  const raw = await storedAssistantSettings(d)
  const env = relayEnv()
  // PA Studio AI is the default only for Hero and Super Hero; Free starts on this device (owner, 4 Dec 2026)
  return { settings: effective(raw, KNOWN, { relayDefault: relayDefaultFor(personalFor(services).edition), relayEnv: { normal: !!env.normal, priority: !!env.priority } }), raw }
}

/** the provider with the person's key (unsealed here, used for this call only); null when nothing is set */
export function assistantProviderOf(services: CoreServices, s: AssistantSettings, raw: unknown): Provider | null {
  if (!s.provider.baseUrl) return null
  const unseal = (sealed: string): string => {
    if (!sealed) return ''
    try {
      return services.secrets.decrypt(sealed)
    } catch {
      throw new HttpError(422, 'invalid', 'The stored key cannot be read (the workspace\'s secret key changed). Enter the key again in the assistant\'s settings.')
    }
  }
  // PA Studio's AI service: normal calls with the normal secret, priority calls with the priority one (relay.ts)
  if (s.provider.kind === 'relay') return createRelayProvider({ baseUrl: s.provider.baseUrl, keys: { normal: unseal(sealedKey(raw)) || relayEnv().normal, priority: unseal(sealedKey(raw, 'priorityKeySealed')) || relayEnv().priority } })
  return createProvider({ baseUrl: s.provider.baseUrl, key: unseal(sealedKey(raw)) })
}

export async function assistantDayUsage(d: SqlDb): Promise<{ tokens: number; cost: number; calls: number }> {
  const r = await d.query<{ tokens: string; cost: string; calls: number }>(`SELECT COALESCE(sum(tokens_in + tokens_out), 0) AS tokens, COALESCE(sum(cost), 0) AS cost, count(*)::int AS calls FROM ${A()} WHERE kind = 'turn' AND at >= date_trunc('day', now())`)
  return { tokens: Number(r[0]!.tokens), cost: Number(r[0]!.cost), calls: r[0]!.calls }
}

/** said when no model is set: where to set one up */
export const NO_AI = 'No AI is set up yet. Open Assistant, then its settings, and choose a model (PA Studio AI, a model on this computer, or your own key).'

export type OneShot = { ok: true; text: string; model: string } | { ok: false; setup: boolean; problem: string }

/**
 * One request to the person's small model, without tools: a system text and one message. Within the assistant's daily
 * limits, and written to its audit (the purpose in the tool column, so the audit page shows what it was for).
 * Not set up, over a limit or a failed call come back as { ok: false } in plain words, never as an error page.
 */
export async function askModelOnce(services: CoreServices, d: SqlDb, req: { purpose: string; system: string; message: string; maxTokens: number }): Promise<OneShot> {
  const { settings, raw } = await assistantSettingsOf(services, d)
  const provider = assistantProviderOf(services, settings, raw)
  const model = settings.models.small.id
  if (!provider || !model) return { ok: false, setup: true, problem: NO_AI }
  const messages = [{ role: 'system' as const, content: req.system }, { role: 'user' as const, content: req.message }]
  const b = settings.budgets
  const day = await assistantDayUsage(d)
  if (day.tokens + roughTokens(req.system + req.message) > b.dayTokens) return { ok: false, setup: false, problem: `Today's AI limit of ${b.dayTokens} tokens is reached. It can be changed in the assistant's settings.` }
  if (b.dayCost > 0 && day.cost >= b.dayCost) return { ok: false, setup: false, problem: `Today's AI cost limit (${b.dayCost}) is reached. It can be changed in the assistant's settings.` }
  const audit = (e: { tokensIn: number; tokensOut: number; cost: number; outcome: string }) => d.exec(
    `INSERT INTO ${A()} (chat_id, kind, provider, model, tokens_in, tokens_out, cost, tool, args, decision, outcome, result_bytes) VALUES (NULL, 'turn', $1, $2, $3, $4, $5, $6, '', '', $7, 0)`,
    [settings.provider.kind, model, e.tokensIn, e.tokensOut, e.cost, req.purpose, e.outcome],
  )
  try {
    const r = await provider.chat({ model, messages, tools: [], maxTokens: req.maxTokens })
    const m = settings.models.small
    await audit({ tokensIn: r.tokensIn, tokensOut: r.tokensOut, cost: (r.tokensIn * m.inPrice + r.tokensOut * m.outPrice) / 1_000_000, outcome: 'answer' })
    const text = r.text.trim()
    if (!text) return { ok: false, setup: false, problem: 'The model gave no answer. Try again.' }
    return { ok: true, text, model }
  } catch (e) {
    await audit({ tokensIn: 0, tokensOut: 0, cost: 0, outcome: 'error' })
    if (e instanceof ProviderError) return { ok: false, setup: false, problem: e.message }
    throw e
  }
}
