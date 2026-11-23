/**
 * Feedback and support from the program's Help page (PA Studio, 23 Nov 2026). The page asks this server; this server
 * hands the message to PA Studio's licence server (`<licence service>/contact`, gateway/site/app/contact.php), which
 * keeps it and mails it to the owner. Only what the person typed goes, plus the program's version and edition so an
 * answer can fit; nothing else of the workspace.
 *
 *   POST /personal/contact { kind: 'feedback' | 'support', message, email?, topic?, rating? } -> { state, message }
 *
 * Signed in, any page of the program (also a paired phone). Without a licence service address (a development copy)
 * the route answers 503.
 */
import type { Router } from '../router.ts'
import type { CoreServices } from '../services.ts'
import { HttpError } from '../contracts.ts'
import { personalFor } from './edition.ts'
import { installedVersion } from './updates.ts'

export const CONTACT_TOPICS = ['install', 'licence', 'phone', 'data', 'other'] as const
const MESSAGE_MAX = 4000

/** the licence service's origin: where /contact lives */
export function contactUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = env.APPBUILDER_LICENCE_URL?.trim()
  if (!raw) return null
  try {
    const u = new URL(raw)
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && u.hostname === '127.0.0.1')) return null
    return `${u.origin}/contact`
  } catch {
    return null
  }
}

export function contactRoutes(router: Router, services: CoreServices, opts: { env?: NodeJS.ProcessEnv; fetch?: typeof fetch } = {}): void {
  const env = opts.env ?? process.env
  const send = opts.fetch ?? fetch
  router.add('POST', '/personal/contact', async (ctx) => {
    const p = personalFor(services)
    if (!p.personal) throw new HttpError(404, 'not-found', 'Unknown API route.')
    const b = (ctx.body && typeof ctx.body === 'object' && !Array.isArray(ctx.body) ? ctx.body : {}) as Record<string, unknown>
    const kind = b.kind === 'feedback' || b.kind === 'support' ? b.kind : null
    if (!kind) throw new HttpError(422, 'invalid', 'Choose feedback or support.')
    const message = typeof b.message === 'string' ? b.message.trim() : ''
    if (!message) throw new HttpError(422, 'invalid', 'Please write a message.')
    if (message.length > MESSAGE_MAX) throw new HttpError(422, 'invalid', `Please keep the message under ${MESSAGE_MAX} characters.`)
    const email = typeof b.email === 'string' ? b.email.trim() : ''
    if (kind === 'support' && !email) throw new HttpError(422, 'invalid', 'Please give your e-mail address, so we can answer.')
    const url = contactUrl(env)
    if (!url) throw new HttpError(503, 'unavailable', 'This copy has no address for PA Studio\'s server. Write to hello@pothipath.com instead.')
    const form = new URLSearchParams({
      kind, message, email, via: 'app', from: 'app',
      topic: typeof b.topic === 'string' && (CONTACT_TOPICS as readonly string[]).includes(b.topic) ? b.topic : 'other',
      rating: typeof b.rating === 'number' && Number.isInteger(b.rating) && b.rating >= 1 && b.rating <= 5 ? String(b.rating) : '',
      version: installedVersion(env.APPBUILDER_PROGRAM_DIR ?? null) ?? 'development',
      edition: p.edition,
    })
    let answer: { state?: unknown; message?: unknown }
    try {
      const r = await send(url, { method: 'POST', body: form, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, redirect: 'error', signal: AbortSignal.timeout(20_000) })
      answer = await r.json() as typeof answer
    } catch {
      throw new HttpError(503, 'unavailable', 'PA Studio\'s server could not be reached. Check the internet connection and try again, or write to hello@pothipath.com.')
    }
    const state = typeof answer.state === 'string' ? answer.state : 'error'
    const said = typeof answer.message === 'string' ? answer.message.slice(0, 300) : 'Something went wrong. Please try again.'
    if (state !== 'sent') throw new HttpError(state === 'wait' ? 429 : 422, state === 'wait' ? 'rate_limited' : 'invalid', said)
    return { state, message: said }
  }, { auth: 'user', noEnvironment: true })
}
