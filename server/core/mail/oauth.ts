/**
 * "Sign in with Microsoft" for Outlook.com, Hotmail, Live, MSN and Microsoft 365 mailboxes (PA Studio Mail, D93;
 * docs/plan/personal-mail-spec.md): OAuth 2.0 device code flow (RFC 8628) with a public client (no secret, no
 * redirect). The person opens microsoft.com/devicelogin themselves and types the code shown; this server asks the
 * token endpoint now and then until they are done. IMAP and SMTP then sign in with SASL XOAUTH2.
 *
 * The client id is the owner's own app registration in Microsoft Entra (public client flows allowed, delegated
 * permissions IMAP.AccessAsUser.All, SMTP.Send, offline_access): APPBUILDER_MS_MAIL_CLIENT_ID, else the one pasted in
 * Mail > Accounts (ab_mail_settings). None is built in.
 *
 * The tokens are sealed with the workspace key exactly like a mailbox password (secret_sealed, services.secrets) and
 * never shown or logged. The access token is renewed with the refresh token two minutes before it expires, and once
 * more when a mail server refuses it.
 *
 * Safety: https only (http to this computer for tests); the host passes the outbound policy and the request connects
 * to the address that was checked; no redirects; 10 s timeout; answers over 64 KB refused; errors carry the
 * provider's error code and first line only.
 */
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { HttpError } from '../contracts.ts'
import type { SqlDb } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { currentEnvironment } from '../env-context.ts'
import { assertOutboundHost } from '../net-policy.ts'
import { presetByKey } from './presets.ts'

/** changed by tests only (a fake token server and fake mail servers on this computer) */
export const MS_OAUTH = {
  loginBase: 'https://login.microsoftonline.com',
  /** personal (outlook.com) and work or school (Microsoft 365) accounts both */
  tenant: 'common',
  imap: presetByKey('outlook')!.imap as { host: string; port: number; security: 'tls' | 'starttls' | 'none' },
  smtp: presetByKey('outlook')!.smtp as { host: string; port: number; security: 'tls' | 'starttls' | 'none' },
  /** renew this long before the access token expires */
  renewBeforeMs: 2 * 60_000,
  now: (): number => Date.now(),
}

export const MS_SCOPES = 'https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send offline_access'
export const MS_CLIENT_ENV = 'APPBUILDER_MS_MAIL_CLIENT_ID'
const SETTING = 'ms-mail-client-id'
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isClientId = (v: string): boolean => GUID.test(v)

const settings = (): string => `"${currentEnvironment().schema}"."ab_mail_settings"`

/** the client id: the environment variable first, then the one pasted in Accounts */
export async function msClientId(d: SqlDb, env: NodeJS.ProcessEnv = process.env): Promise<{ clientId: string; source: 'env' | 'setting' } | null> {
  const fromEnv = (env[MS_CLIENT_ENV] ?? '').trim()
  if (fromEnv && isClientId(fromEnv)) return { clientId: fromEnv, source: 'env' }
  const row = (await d.query<{ value: string }>(`SELECT value FROM ${settings()} WHERE id = $1`, [SETTING]))[0]
  return row && isClientId(row.value) ? { clientId: row.value, source: 'setting' } : null
}

export async function saveMsClientId(d: SqlDb, clientId: string): Promise<void> {
  const v = clientId.trim()
  if (!v) {
    await d.exec(`DELETE FROM ${settings()} WHERE id = $1`, [SETTING])
    return
  }
  if (!isClientId(v)) throw new HttpError(422, 'invalid', 'The client id is the "Application (client) ID" of your app in Microsoft Entra: 36 letters and digits such as 00000000-0000-0000-0000-000000000000.', 'clientId')
  await d.exec(`INSERT INTO ${settings()} (id, value) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET value = EXCLUDED.value`, [SETTING, v])
}

export class OAuthError extends Error {
  /** the provider's error code (authorization_pending, invalid_grant, ...) or 'net' */
  code: string
  constructor(message: string, code: string) {
    super(message)
    this.code = code
  }
}

const endpoint = (path: 'devicecode' | 'token'): string => `${MS_OAUTH.loginBase.replace(/\/+$/, '')}/${encodeURIComponent(MS_OAUTH.tenant)}/oauth2/v2.0/${path}`

/** a form POST to Microsoft's endpoint; the answer's JSON (an error answer too) */
async function postForm(raw: string, form: Record<string, string>): Promise<{ status: number; json: Record<string, unknown> }> {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    throw new OAuthError('The sign-in address is not valid.', 'net')
  }
  const host = u.hostname.replace(/^\[|\]$/g, '')
  const loop = host === 'localhost' || host === '::1' || /^127\./.test(host)
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && loop)) throw new OAuthError('The sign-in address must start with https://.', 'net')
  let addrs: string[]
  try {
    addrs = await assertOutboundHost(host, 'Microsoft sign-in')
  } catch (e) {
    throw new OAuthError((e as Error).message, 'net')
  }
  const body = new URLSearchParams(form).toString()
  const res = await new Promise<{ status: number; text: string }>((resolve, reject) => {
    const mod = u.protocol === 'https:' ? https : http
    const req = mod.request({
      method: 'POST', host: addrs[0], port: u.port || (u.protocol === 'https:' ? 443 : 80), path: u.pathname + u.search,
      // the checked address; TLS still verifies the certificate for the host name
      ...(u.protocol === 'https:' ? { servername: net.isIP(host) ? undefined : host } : {}),
      headers: { Host: u.host, 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body), Accept: 'application/json', 'User-Agent': 'PA Studio' },
      timeout: 10_000,
    }, (r) => {
      let size = 0
      const chunks: Buffer[] = []
      r.on('data', (c: Buffer) => {
        size += c.length
        if (size > 64 * 1024) { req.destroy(new OAuthError('Microsoft sent an answer that is too large.', 'net')); return }
        chunks.push(c)
      })
      r.on('end', () => resolve({ status: r.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }))
      r.on('error', reject)
    })
    req.on('timeout', () => req.destroy(new OAuthError('Microsoft did not answer in time.', 'net')))
    req.on('error', (e) => reject(e instanceof OAuthError ? e : new OAuthError(`Could not reach Microsoft: ${e.message}`, 'net')))
    req.end(body)
  })
  let json: Record<string, unknown> = {}
  try { json = JSON.parse(res.text) as Record<string, unknown> } catch { /* not JSON */ }
  return { status: res.status, json }
}

const refusal = (r: { status: number; json: Record<string, unknown> }): OAuthError => {
  const code = typeof r.json.error === 'string' ? r.json.error : `HTTP ${r.status}`
  const desc = typeof r.json.error_description === 'string' ? `: ${r.json.error_description.split(/\r?\n/)[0]!.slice(0, 200)}` : ''
  return new OAuthError(`Microsoft refused (${code})${desc}`, code)
}

export interface DeviceCode { deviceCode: string; userCode: string; verificationUri: string; expiresIn: number; interval: number; message: string }

/** step 1: a code for the person to type at microsoft.com/devicelogin */
export async function startDeviceCode(clientId: string): Promise<DeviceCode> {
  const r = await postForm(endpoint('devicecode'), { client_id: clientId, scope: MS_SCOPES })
  const j = r.json
  if (r.status < 200 || r.status >= 300 || typeof j.device_code !== 'string' || typeof j.user_code !== 'string') throw refusal(r)
  const uri = typeof j.verification_uri === 'string' && /^https:\/\//.test(j.verification_uri) ? j.verification_uri : 'https://microsoft.com/devicelogin'
  return {
    deviceCode: j.device_code, userCode: j.user_code.slice(0, 40), verificationUri: uri,
    expiresIn: Number(j.expires_in) > 0 ? Number(j.expires_in) : 900,
    interval: Number.isFinite(Number(j.interval)) && Number(j.interval) >= 0 ? Number(j.interval) : 5,
    message: typeof j.message === 'string' ? j.message.slice(0, 400) : '',
  }
}

/** what is kept, sealed: never shown, never logged */
export interface TokenBundle { v: 1; refresh: string; access: string; expiresAt: number }

const bundleOf = (j: Record<string, unknown>, previousRefresh = ''): TokenBundle => {
  if (typeof j.access_token !== 'string' || !j.access_token) throw new OAuthError('Microsoft sent no access token.', 'invalid_response')
  const refresh = typeof j.refresh_token === 'string' && j.refresh_token ? j.refresh_token : previousRefresh
  if (!refresh) throw new OAuthError('Microsoft sent no refresh token (is offline_access among the permissions?).', 'invalid_response')
  const expires = Number(j.expires_in) > 0 ? Number(j.expires_in) : 3600
  return { v: 1, refresh, access: j.access_token, expiresAt: MS_OAUTH.now() + expires * 1000 }
}

export type PollAnswer = { status: 'pending' | 'slow_down' } | { status: 'declined' | 'expired'; problem: string } | { status: 'done'; tokens: TokenBundle }

/** step 2: asks once whether the person finished signing in */
export async function pollDeviceCode(clientId: string, deviceCode: string): Promise<PollAnswer> {
  const r = await postForm(endpoint('token'), { grant_type: 'urn:ietf:params:oauth:grant-type:device_code', client_id: clientId, device_code: deviceCode })
  if (r.status >= 200 && r.status < 300) return { status: 'done', tokens: bundleOf(r.json) }
  const code = typeof r.json.error === 'string' ? r.json.error : ''
  if (code === 'authorization_pending') return { status: 'pending' }
  if (code === 'slow_down') return { status: 'slow_down' }
  if (code === 'authorization_declined' || code === 'access_denied') return { status: 'declined', problem: 'The sign-in was declined at Microsoft. Try again and choose Accept.' }
  if (code === 'expired_token' || code === 'code_expired' || code === 'bad_verification_code') return { status: 'expired', problem: 'The code expired before the sign-in was finished. Start again for a new code.' }
  throw refusal(r)
}

/** a new access token from the refresh token (Microsoft may send a new refresh token too) */
export async function refreshTokens(clientId: string, refresh: string): Promise<TokenBundle> {
  const r = await postForm(endpoint('token'), { grant_type: 'refresh_token', client_id: clientId, refresh_token: refresh, scope: MS_SCOPES })
  if (r.status < 200 || r.status >= 300) throw refusal(r)
  return bundleOf(r.json, refresh)
}

export const sealTokens = (services: CoreServices, t: TokenBundle): string => services.secrets.encrypt(JSON.stringify(t))

export function unsealTokens(services: CoreServices, sealed: string): TokenBundle {
  const again = new HttpError(422, 'invalid', 'This mailbox must be signed in with Microsoft again (Mail > Accounts > Sign in again).')
  if (!sealed) throw again
  let t: Partial<TokenBundle>
  try {
    t = JSON.parse(services.secrets.decrypt(sealed)) as Partial<TokenBundle>
  } catch {
    throw again
  }
  if (t.v !== 1 || typeof t.refresh !== 'string' || typeof t.access !== 'string' || typeof t.expiresAt !== 'number') throw again
  return t as TokenBundle
}

/** renewals running, per account: two callers at once share one */
const renewing = new Map<string, Promise<string>>()

/**
 * A valid access token of an OAuth account: the stored one while it has more than `renewBeforeMs` left, else (or with
 * `force`, after a mail server refused it) a new one, stored sealed at once.
 */
export async function accessTokenFor(services: CoreServices, d: SqlDb, a: { id: string; secret_sealed: string }, o: { force?: boolean } = {}): Promise<string> {
  const t = unsealTokens(services, a.secret_sealed)
  if (!o.force && t.expiresAt - MS_OAUTH.renewBeforeMs > MS_OAUTH.now()) return t.access
  const key = `${currentEnvironment().schema}\u0000${a.id}`
  const running = renewing.get(key)
  if (running) return running
  const run = (async () => {
    const c = await msClientId(d)
    if (!c) throw new HttpError(422, 'invalid', 'Sign in with Microsoft is not set up on this computer: the app\'s client id is missing (Mail > Accounts).')
    // the newest stored tokens: another renewal may have rotated the refresh token meanwhile
    const row = (await d.query<{ secret_sealed: string }>(`SELECT secret_sealed FROM "${currentEnvironment().schema}"."ab_mail_accounts" WHERE id = $1`, [a.id]))[0]
    const now = unsealTokens(services, row?.secret_sealed ?? a.secret_sealed)
    if (!o.force && now.expiresAt - MS_OAUTH.renewBeforeMs > MS_OAUTH.now()) return now.access
    let fresh: TokenBundle
    try {
      fresh = await refreshTokens(c.clientId, now.refresh)
    } catch (e) {
      if (e instanceof OAuthError && (e.code === 'invalid_grant' || e.code === 'interaction_required' || e.code === 'invalid_client' || e.code === 'unauthorized_client')) {
        throw new HttpError(422, 'invalid', `Microsoft no longer accepts this sign-in (${e.code}). Sign in with Microsoft again (Mail > Accounts > Sign in again).`)
      }
      throw new HttpError(502, 'unavailable', e instanceof Error ? e.message : String(e))
    }
    const sealed = sealTokens(services, fresh)
    await d.exec(`UPDATE "${currentEnvironment().schema}"."ab_mail_accounts" SET secret_sealed = $2 WHERE id = $1`, [a.id, sealed])
    a.secret_sealed = sealed
    return fresh.access
  })()
  renewing.set(key, run)
  try {
    return await run
  } finally {
    renewing.delete(key)
  }
}
