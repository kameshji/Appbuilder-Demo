/**
 * A fake Microsoft identity platform for tests (never used at run time): /{tenant}/oauth2/v2.0/devicecode and /token
 * on this computer, enough for the device code flow and refresh tokens (oauth.ts). Every access and refresh token it
 * gives is new ("at-1", "rt-1", ...), so a test can tell which one a mail server was shown. Point oauth.ts at it with
 * MS_OAUTH.loginBase = server.base.
 */
import http from 'node:http'
import type { AddressInfo } from 'node:net'

export interface FakeMsToken {
  base: string
  /** answers "authorization_pending" this many times before the sign-in counts as done */
  pendingPolls: number
  /** the next device code poll answers this error instead (authorization_declined, expired_token) */
  failNext: string | null
  /** seconds an access token lasts */
  expiresIn: number
  /** the newest access token handed out */
  lastAccess: string
  /** the refresh tokens still accepted */
  refreshTokens: Set<string>
  /** what was asked: grant or 'devicecode', with the client id (never a token) */
  requests: { path: string; grant: string; clientId: string; scope: string }[]
  close(): Promise<void>
}

export async function startFakeMsToken(o: { clientId: string; interval?: number }): Promise<FakeMsToken> {
  let n = 0
  let polls = 0
  const issue = (f: FakeMsToken) => {
    n++
    const access = `at-${n}`
    const refresh = `rt-${n}`
    f.lastAccess = access
    f.refreshTokens.add(refresh)
    return { token_type: 'Bearer', scope: 'https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send', expires_in: f.expiresIn, access_token: access, refresh_token: refresh }
  }
  const fake: FakeMsToken = {
    base: '', pendingPolls: 1, failNext: null, expiresIn: 3600, lastAccess: '', refreshTokens: new Set(), requests: [],
    close: async () => {},
  }
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (d) => { raw += d })
    req.on('end', () => {
      const f = new URLSearchParams(raw)
      const send = (status: number, body: unknown) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)) }
      const path = (req.url ?? '').replace(/^\/[^/]+\/oauth2\/v2\.0\//, '')
      fake.requests.push({ path, grant: f.get('grant_type') ?? 'devicecode', clientId: f.get('client_id') ?? '', scope: f.get('scope') ?? '' })
      if (req.method !== 'POST') return send(405, { error: 'invalid_request' })
      if (f.get('client_id') !== o.clientId) return send(400, { error: 'unauthorized_client', error_description: 'AADSTS700016: Application not found.' })
      if (path === 'devicecode') {
        polls = 0
        return send(200, {
          device_code: 'device-code-secret', user_code: 'FAKE-CODE', verification_uri: 'https://microsoft.com/devicelogin',
          expires_in: 900, interval: o.interval ?? 0, message: 'To sign in, use a web browser to open the page https://microsoft.com/devicelogin and enter the code FAKE-CODE to authenticate.',
        })
      }
      if (path !== 'token') return send(404, { error: 'not_found' })
      const grant = f.get('grant_type')
      if (grant === 'urn:ietf:params:oauth:grant-type:device_code') {
        if (f.get('device_code') !== 'device-code-secret') return send(400, { error: 'bad_verification_code' })
        if (fake.failNext) { const e = fake.failNext; fake.failNext = null; return send(400, { error: e }) }
        if (polls++ < fake.pendingPolls) return send(400, { error: 'authorization_pending', error_description: 'AADSTS70016: OAuth 2.0 device flow error. Authorization is pending.' })
        return send(200, issue(fake))
      }
      if (grant === 'refresh_token') {
        const rt = f.get('refresh_token') ?? ''
        if (!fake.refreshTokens.has(rt)) return send(400, { error: 'invalid_grant', error_description: 'AADSTS70000: The refresh token is not valid.' })
        // Microsoft rotates refresh tokens: the old one stops working
        fake.refreshTokens.delete(rt)
        return send(200, issue(fake))
      }
      return send(400, { error: 'unsupported_grant_type' })
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  fake.base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  fake.close = () => new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections() })
  return fake
}
