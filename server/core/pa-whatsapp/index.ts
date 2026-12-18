/**
 * PA Studio, WhatsApp Business (official API) routes (service.ts; docs/plan/whatsapp-cloud-api.md). 404 outside
 * Personal. The WhatsApp Web path of Socials (desktop/browser.mjs) is separate and unchanged.
 *
 *   GET    /personal/whatsapp                       the settings without secrets, the connection, unread count
 *   PUT    /personal/whatsapp { defaultCountryCode?, on?, mode?, and for the hidden developer mode: phoneNumberId?,
 *                               businessAccountId?, apiVersion?, accessToken?, appSecret?, verifyToken? }   (admin)
 *   DELETE /personal/whatsapp                       (admin) disconnects (through the gateway) and forgets everything
 * Through Pothipath's gateway (the normal way, provider.ts):
 *   POST   /personal/whatsapp/connect               (admin) the Embedded Signup page's address, for the browser
 *   GET    /personal/whatsapp/account[?refresh=1]   (admin) the connection as the gateway knows it (refresh: ask Meta)
 *   POST   /personal/whatsapp/register { pin }      (admin) registers the number with the owner's 6-digit PIN
 *   DELETE /personal/whatsapp/connection            (admin) disconnects the number from PA Studio
 *   POST   /personal/whatsapp/pull                  collects the messages the gateway holds (also every 30 s, server/main.ts)
 *   POST   /personal/whatsapp/test                  (admin) asks Meta for the number's name and quality
 *   GET    /personal/whatsapp/templates[?fresh=1]   the account's templates
 *   GET    /personal/whatsapp/threads               conversations, newest first, with unread and the 24-hour window
 *   GET    /personal/whatsapp/threads/:phone        one conversation (marks it seen)
 *   DELETE /personal/whatsapp/threads/:phone        deletes the copy here (not on the customer's phone)
 *   POST   /personal/whatsapp/consent { phone, status: opted_in|opted_out, evidence }
 *   POST   /personal/whatsapp/prepare { to, text } | { to, template, language, params }   a draft: nothing is sent
 *   POST   /personal/whatsapp/send { draftId }      sends the draft the owner approved
 *   GET    /personal/whatsapp/hook                  developer mode: Meta's verification handshake (no sign-in)
 *   POST   /personal/whatsapp/hook                  developer mode: Meta's deliveries (no sign-in; Meta's signature instead)
 */
import { createHash, timingSafeEqual } from 'node:crypto'
import { HttpError } from '../contracts.ts'
import type { Ctx, Router, SqlDb } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { personalFor } from '../personal/edition.ts'
import { featureOn } from '../personal/previews.ts'
import { log } from '../util.ts'
import { normalizePhone } from '../whatsapp/phone.ts'
import { HOOK_BODY_LIMIT } from '../whatsapp/webhook.ts'
import {
  confirm, connectStart, conversation, deleteConversation, disconnect, forget, ingest, markSeen, prepare, pullInbox, readView, recordConsent, refreshAccount, registerPin, rematch, saveConfig,
  templates, testConnection, threads, unreadCount, verifyTokenFor,
} from './service.ts'

export { PA_WHATSAPP_TABLES, paWhatsappDdl } from './ddl.ts'
export { startWaPull, stopWaPull } from './service.ts'

const same = (a: string, b: string) => {
  const x = createHash('sha256').update(a).digest()
  const y = createHash('sha256').update(b).digest()
  return timingSafeEqual(x, y) && a.length === b.length
}

export function paWhatsappRoutes(router: Router, services: CoreServices): void {
  const db = (): SqlDb => {
    // held back until the owner releases it (server/core/personal/previews.ts): unknown to end users
    if (!personalFor(services).personal || !featureOn('whatsapp-business')) throw new HttpError(404, 'not-found', 'Unknown API route.')
    const d = services.state.db
    if (!d) throw new HttpError(503, 'unavailable', 'The database is not configured yet.')
    return d
  }
  const body = (ctx: Ctx): Record<string, unknown> => {
    const b = ctx.body
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new HttpError(422, 'invalid', 'Request body must be a JSON object.')
    return b as Record<string, unknown>
  }
  const phone = (ctx: Ctx): string => {
    try {
      return normalizePhone(decodeURIComponent(ctx.params.phone), undefined)
    } catch {
      throw new HttpError(404, 'not-found', 'No such conversation.')
    }
  }
  const by = (ctx: Ctx): string => ctx.user!.user.id

  router.add('GET', '/personal/whatsapp', async () => {
    const d = db()
    return { whatsapp: await readView(services, d), unread: await unreadCount(d) }
  }, { auth: 'user' })
  router.add('PUT', '/personal/whatsapp', async (ctx) => ({ whatsapp: await saveConfig(services, db(), body(ctx)) }), { auth: 'admin' })
  router.add('DELETE', '/personal/whatsapp', async () => { await forget(services, db()); return { ok: true } }, { auth: 'admin' })
  router.add('POST', '/personal/whatsapp/connect', async (ctx) => connectStart(services, db(), by(ctx)), { auth: 'admin' })
  router.add('GET', '/personal/whatsapp/account', async (ctx) => ({ whatsapp: await refreshAccount(services, db(), ctx.query.get('refresh') === '1') }), { auth: 'admin' })
  router.add('POST', '/personal/whatsapp/register', async (ctx) => ({ whatsapp: await registerPin(services, db(), body(ctx).pin) }), { auth: 'admin' })
  router.add('DELETE', '/personal/whatsapp/connection', async () => ({ whatsapp: await disconnect(services, db()) }), { auth: 'admin' })
  router.add('POST', '/personal/whatsapp/pull', async () => ({ pulled: await pullInbox(services, db()) }), { auth: 'user' })
  router.add('POST', '/personal/whatsapp/test', async () => ({ number: await testConnection(services, db()) }), { auth: 'admin' })
  router.add('GET', '/personal/whatsapp/templates', async (ctx) => ({ templates: await templates(services, db(), ctx.query.get('fresh') === '1') }), { auth: 'user' })

  let lastPull = 0
  router.add('GET', '/personal/whatsapp/threads', async () => {
    const d = db()
    // the page asks every few seconds: collect from the cloud now and then on the way (the timer does it too)
    if (Date.now() - lastPull > 10_000) {
      lastPull = Date.now()
      await pullInbox(services, d).catch(() => undefined)
    }
    const v = await readView(services, d)
    await rematch(d, v.defaultCountryCode)
    return { threads: await threads(d) }
  }, { auth: 'user' })
  router.add('GET', '/personal/whatsapp/threads/:phone', async (ctx) => {
    const d = db()
    const p = phone(ctx)
    const messages = await conversation(d, p)
    await markSeen(d, p)
    return { phone: p, messages }
  }, { auth: 'user' })
  router.add('DELETE', '/personal/whatsapp/threads/:phone', async (ctx) => ({ deleted: await deleteConversation(db(), phone(ctx)) }), { auth: 'user' })
  router.add('POST', '/personal/whatsapp/consent', async (ctx) => ({ consent: await recordConsent(services, db(), by(ctx), body(ctx)) }), { auth: 'user' })
  router.add('POST', '/personal/whatsapp/prepare', async (ctx) => ({ draft: await prepare(services, db(), by(ctx), body(ctx)) }), { auth: 'user' })
  router.add('POST', '/personal/whatsapp/send', async (ctx) => ({ message: await confirm(services, db(), by(ctx), String(body(ctx).draftId ?? '')) }), { auth: 'user' })

  // Meta's side: no sign-in, so nothing here answers anything but the handshake word and "ok"
  router.add('GET', '/personal/whatsapp/hook', async (ctx) => {
    const d = db()
    const want = await verifyTokenFor(services, d)
    const mode = ctx.query.get('hub.mode') ?? ''
    const token = ctx.query.get('hub.verify_token') ?? ''
    const challenge = ctx.query.get('hub.challenge') ?? ''
    if (mode !== 'subscribe' || !want || !same(token, want) || !/^[A-Za-z0-9_-]{1,200}$/.test(challenge)) throw new HttpError(403, 'denied', 'Verification failed.')
    return { raw: true as const, status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: challenge }
  }, { auth: 'none' })
  router.add('POST', '/personal/whatsapp/hook', async (ctx) => {
    const d = db()
    const raw = await ctx.readBody!(HOOK_BODY_LIMIT)
    const header = ctx.req.headers['x-hub-signature-256']
    const r = await ingest(services, d, raw, Array.isArray(header) ? header[0] : header)
    if (r.optedOut) log('info', `whatsapp (PA Studio): ${r.optedOut} customer(s) sent STOP`)
    return { raw: true as const, status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ ok: true }) }
  }, { auth: 'none', raw: true, streamBody: true, maxBodyMB: 1, csrfExempt: true })
}
