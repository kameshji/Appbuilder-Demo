/**
 * PA Studio, WhatsApp Business (official API): the calls PA Studio makes to Meta's Cloud API, behind an interface so
 * tests (and a later relay) can stand in. The real one goes through the suite connector's Graph client
 * (../whatsapp/graph.ts): fixed host graph.facebook.com, TLS verified, no redirects, Meta's errors in plain English,
 * the token only in the Authorization header (never in a log or an answer).
 */
import type { ConnectionRecord } from '../contracts.ts'
import { OutboundError } from '../actions/outbound.ts'
import { graphRequest } from '../whatsapp/graph.ts'
import { templatePayload } from '../whatsapp/send.ts'

/** the Graph API version PA Studio asks for (Meta's Cloud API pages used v27.0 on 18 Dec 2026); the owner may change it */
export const PA_API_VERSION = 'v27.0'

export interface WaConfig {
  phoneNumberId: string
  businessAccountId: string
  /** 91 for India: a number typed without a country code gets it */
  defaultCountryCode: string
  apiVersion: string
}
export interface WaSecret { accessToken: string; appSecret: string; verifyToken: string }

export interface WaTemplate { name: string; language: string; status: string; category: string; body: string; params: number }
export interface WaNumber { displayNumber: string; verifiedName: string; quality: string }
export interface WaSent { id: string; waId: string }

/** what PA Studio needs from Meta */
export interface WaCloud {
  sendText(to: string, text: string): Promise<WaSent>
  sendTemplate(to: string, t: { name: string; language: string; body: string[] }): Promise<WaSent>
  templates(): Promise<WaTemplate[]>
  number(): Promise<WaNumber>
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

/** the number of {{n}} places in a template body */
export const placeholders = (body: string): number => new Set([...body.matchAll(/\{\{\s*(\d+)\s*\}\}/g)].map((m) => m[1])).size

/** Meta's answer to a send: messages[0].id and contacts[0].wa_id */
export function sentOf(body: unknown): WaSent {
  const id = isObj(body) ? arr(body.messages).map((m) => (isObj(m) ? String(m.id ?? '') : ''))[0] ?? '' : ''
  const waId = isObj(body) ? arr(body.contacts).map((c) => (isObj(c) ? String(c.wa_id ?? '') : ''))[0] ?? '' : ''
  if (!id) throw new OutboundError('upstream', 'Meta answered without a message id; the message may not have been sent.')
  return { id: id.slice(0, 200), waId: waId.slice(0, 20) }
}

/** one page of GET /<WABA id>/message_templates as plain records */
export function templatesOf(body: unknown): WaTemplate[] {
  return arr(isObj(body) ? body.data : null).filter(isObj).map((t) => {
    const comp = arr(t.components).filter(isObj).find((c) => String(c.type ?? '').toUpperCase() === 'BODY')
    const text = comp ? String(comp.text ?? '') : ''
    return { name: String(t.name ?? ''), language: String(t.language ?? ''), status: String(t.status ?? ''), category: String(t.category ?? ''), body: text.slice(0, 1024), params: placeholders(text) }
  }).filter((t) => t.name)
}

/** the in-memory connection record the suite's Graph client reads (never stored as a connection) */
export function connectionFor(cfg: WaConfig, secret: WaSecret): ConnectionRecord {
  return {
    id: 'pa-whatsapp', name: 'WhatsApp Business (official API)', connector: 'whatsapp', status: 'connected',
    settings: { phoneNumberId: cfg.phoneNumberId, businessAccountId: cfg.businessAccountId, defaultCountryCode: cfg.defaultCountryCode, apiVersion: cfg.apiVersion || PA_API_VERSION },
    secret: JSON.stringify({ accessToken: secret.accessToken, appSecret: secret.appSecret, verifyToken: secret.verifyToken }),
  }
}

/** the real client: Meta's Graph API */
export function graphCloud(cfg: WaConfig, secret: WaSecret, timeoutMs = 15_000): WaCloud {
  const call = { connection: connectionFor(cfg, secret), cache: new Map<string, unknown>(), timeoutMs }
  const send = async (body: Record<string, unknown>) => sentOf((await graphRequest(call, 'POST', `/${cfg.phoneNumberId}/messages`, { messaging_product: 'whatsapp', recipient_type: 'individual', ...body })).body)
  return {
    sendText: (to, text) => send({ to, type: 'text', text: { preview_url: false, body: text } }),
    sendTemplate: (to, t) => send({ to, type: 'template', template: templatePayload({ kind: 'template', template: t.name, language: t.language, bodyParams: t.body }) }),
    async templates() {
      const out: WaTemplate[] = []
      let after = ''
      for (let page = 0; page < 10; page++) {
        const r = await graphRequest(call, 'GET', `/${cfg.businessAccountId}/message_templates`, undefined, { limit: '100', fields: 'name,language,status,category,components', ...(after ? { after } : {}) })
        out.push(...templatesOf(r.body))
        const paging = isObj(r.body) && isObj(r.body.paging) ? r.body.paging : {}
        after = isObj(paging.cursors) && paging.next ? String(paging.cursors.after ?? '') : ''
        if (!after) break
      }
      return out
    },
    async number() {
      const r = await graphRequest(call, 'GET', `/${cfg.phoneNumberId}`, undefined, { fields: 'display_phone_number,verified_name,quality_rating' })
      const b = isObj(r.body) ? r.body : {}
      return { displayNumber: String(b.display_phone_number ?? '').slice(0, 30), verifiedName: String(b.verified_name ?? '').slice(0, 100), quality: String(b.quality_rating ?? '').slice(0, 20) }
    },
  }
}

let factoryForTests: ((cfg: WaConfig, secret: WaSecret) => WaCloud) | null = null
/** tests only: stand in for Meta (null puts the real client back) */
export function setCloudForTests(f: ((cfg: WaConfig, secret: WaSecret) => WaCloud) | null): void { factoryForTests = f }
export const cloudFor = (cfg: WaConfig, secret: WaSecret): WaCloud => (factoryForTests ?? graphCloud)(cfg, secret)
