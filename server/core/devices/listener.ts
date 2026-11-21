/**
 * The phone listener of Appbuilder Personal (package P7): a second door of the server, for paired phones on the home
 * network. HTTPS with the certificate made on this computer (cert.ts); the phone accepts exactly that certificate
 * (its fingerprint is in the pairing code). Every request that comes in here is marked, and the router lets only
 * paired phones through (index.ts phoneGate). It runs only while phone access is switched on.
 *
 * The certificate is kept in the workspace: phone-cert.pem, and its key sealed with the workspace's secret key
 * (phone-key.json). They are made at the first start and kept, so a paired phone keeps recognising this computer.
 */
import fs from 'node:fs'
import https from 'node:https'
import os from 'node:os'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import type { CoreServices } from '../services.ts'
import { certProblem, fingerprintOf, makePhoneCert, type PhoneCert } from './cert.ts'
import { SESSION_COOKIE } from '../../../src/platform/http.ts'
import { hashToken } from '../auth.ts'
import { cookieValue } from '../router.ts'
import { isDeviceSession, markPhoneRequest, phoneAccess, rememberPhonePort, setPhoneListener, type ListenerControl } from './index.ts'

export const CERT_FILE = 'phone-cert.pem'
export const KEY_FILE = 'phone-key.json'

/** the address of this computer on the home network: the first private IPv4 address, or null */
export function lanAddress(interfaces = os.networkInterfaces()): string | null {
  const all = Object.values(interfaces).flat().filter((i): i is os.NetworkInterfaceInfo => !!i && i.family === 'IPv4' && !i.internal)
  const isPrivate = (a: string) => /^10\./.test(a) || /^192\.168\./.test(a) || /^172\.(1[6-9]|2\d|3[01])\./.test(a)
  return all.find((i) => isPrivate(i.address))?.address ?? null
}

/** the certificate of this workspace: read, or made and stored when there is none (or it is unusable) */
export function loadPhoneCert(services: CoreServices, addresses: string[]): PhoneCert {
  const dir = services.config.workspaceDir
  try {
    const certPem = fs.readFileSync(path.join(dir, CERT_FILE), 'utf8')
    const keyPem = services.secrets.decrypt((JSON.parse(fs.readFileSync(path.join(dir, KEY_FILE), 'utf8')) as { keySealed: string }).keySealed)
    if (!certProblem({ certPem, keyPem })) return { certPem, keyPem, fingerprint: fingerprintOf(certPem) }
  } catch {
    // none yet, or unreadable: a new one is made (paired phones must be paired again)
  }
  const c = makePhoneCert(addresses)
  fs.writeFileSync(path.join(dir, KEY_FILE), JSON.stringify({ v: 1, keySealed: services.secrets.encrypt(c.keyPem) }) + '\n', { mode: 0o600 })
  fs.writeFileSync(path.join(dir, CERT_FILE), c.certPem)
  return c
}

/**
 * Makes the phone listener of a server and tells the devices module about it. handle: the app's own request handler
 * followed by the static files (as for the main listener); upgrade: the app's realtime socket. env: APPBUILDER_PHONE_BIND (the address to listen on;
 * default: this computer's address on the home network) and APPBUILDER_PHONE_PORT (default: the port used before, else
 * a free one).
 */
export function createPhoneListener(
  services: CoreServices, handle: (req: IncomingMessage, res: ServerResponse) => void, env: NodeJS.ProcessEnv = process.env,
  upgrade?: (req: IncomingMessage, socket: Duplex, head: Buffer) => boolean,
): ListenerControl & { allowedHosts(): string[] } {
  let server: https.Server | null = null
  let info: { url: string; fingerprint: string; host: string } | null = null
  const control = {
    async start(): Promise<void> {
      if (server) return
      const host = env.APPBUILDER_PHONE_BIND || lanAddress()
      if (!host) throw new Error('this computer has no address on a home network (is Wi-Fi or the network cable connected?)')
      const cert = loadPhoneCert(services, [host])
      const s = https.createServer({ cert: cert.certPem, key: cert.keyPem, minVersion: 'TLSv1.2' }, (req, res) => {
        markPhoneRequest(req)
        handle(req, res)
      })
      s.requestTimeout = 10 * 60 * 1000
      // the realtime socket (live updates): for the session of a paired phone only; everything else is cut off here
      s.on('upgrade', (req, socket, head) => {
        markPhoneRequest(req)
        const token = cookieValue(req, SESSION_COOKIE)
        if (!upgrade || !token || token.length > 200 || !isDeviceSession(services, hashToken(token)) || !upgrade(req, socket, head)) socket.destroy()
      })
      const wanted = Number(env.APPBUILDER_PHONE_PORT) || phoneAccess(services).port || 0
      const listen = (port: number) => new Promise<void>((resolve, reject) => {
        s.once('error', reject)
        s.listen(port, host, () => { s.off('error', reject); resolve() })
      })
      try {
        await listen(wanted)
      } catch (e) {
        // the port used last time is taken: any free one (phones then need the new address from a new pairing code)
        if (!wanted || (e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e
        await listen(0)
      }
      const port = (s.address() as AddressInfo).port
      rememberPhonePort(services, port)
      server = s
      info = { url: `https://${host}:${port}`, fingerprint: cert.fingerprint, host }
    },
    async stop(): Promise<void> {
      const s = server
      server = null
      info = null
      if (!s) return
      await new Promise<void>((resolve) => {
        s.close(() => resolve())
        s.closeAllConnections()
      })
    },
    info: () => (info ? { url: info.url, fingerprint: info.fingerprint } : null),
    /** the names a request through this door may carry in its Host header */
    allowedHosts: () => (info ? [info.host, 'localhost'] : []),
  }
  setPhoneListener(services, control)
  return control
}
