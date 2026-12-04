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

/** adapters that are not the home network: VPN clients and the virtual networks of this computer's own software */
const NOT_HOME = /warp|vpn|tailscale|zerotier|wireguard|vethernet|hyper-v|wsl|docker|virtualbox|vmware|vmnet|loopback|bluetooth|tunnel|tap-|utun|tun\d/i

/**
 * The address of this computer on the home network, or null. A computer often has several private addresses (a VPN
 * client, virtual switches); a phone can only reach the real one. So: adapters that are plainly not the home network
 * are left out, and of the rest an address a home router gives (192.168.x.x) comes before 10.x.x.x and 172.16-31.x.x.
 * Only when nothing else is left is a left-out adapter's private address used. APPBUILDER_PHONE_BIND overrides this.
 */
export function lanAddress(interfaces = os.networkInterfaces()): string | null {
  const rank = (a: string): number => (/^192\.168\./.test(a) ? 0 : /^10\./.test(a) ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(a) ? 2 : -1)
  const found: { address: string; rank: number; home: boolean }[] = []
  for (const [name, list] of Object.entries(interfaces)) {
    for (const i of list ?? []) {
      if (!i || i.family !== 'IPv4' || i.internal || rank(i.address) < 0) continue
      found.push({ address: i.address, rank: rank(i.address), home: !NOT_HOME.test(name) })
    }
  }
  found.sort((x, y) => Number(y.home) - Number(x.home) || x.rank - y.rank)
  return found[0]?.address ?? null
}

/**
 * This computer's address in a Tailscale network, or null: an IPv4 address in 100.64.0.0/10 (the range Tailscale gives
 * its devices) on an adapter whose name says Tailscale. Both must hold: other programs use that range too, and a
 * Tailscale adapter without such an address is not connected. Tailscale is another company's program that the person
 * installs and signs in to themselves; PA Studio only looks for the address (docs/plan/personal-tailscale.md).
 */
export function tailscaleAddress(interfaces = os.networkInterfaces()): string | null {
  for (const [name, list] of Object.entries(interfaces)) {
    if (!/tailscale/i.test(name)) continue
    for (const i of list ?? []) {
      if (!i || i.family !== 'IPv4' || i.internal) continue
      const m = /^100\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(i.address)
      if (m && Number(m[1]) >= 64 && Number(m[1]) <= 127 && Number(m[2]) <= 255 && Number(m[3]) <= 255) return i.address
    }
  }
  return null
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
 * a free one). The installed program removes every APPBUILDER_ variable (desktop/lib.mjs serverEnv), so for a customer
 * both are the defaults.
 *
 * Works with Tailscale (docs/plan/personal-tailscale.md): when the person chose "Home Wi-Fi and Tailscale" on the Phone
 * page (phoneAccess(services).tailscale) and this computer has a Tailscale address, a second door with the SAME
 * certificate, handler and gate listens on that address, on the same port where it is free. The home door does not
 * depend on it: it starts and stays open whatever Tailscale does. The Tailscale door is looked at again every 30 seconds
 * (Tailscale connected later, or went away) and whenever the setting changes (refreshTailscale).
 * opts.tailscale finds the Tailscale address (tests put in their own); while APPBUILDER_PHONE_BIND is set (development
 * and the checks) there is none unless a test gives one, so such a door stays on exactly one address.
 */
export function createPhoneListener(
  services: CoreServices, handle: (req: IncomingMessage, res: ServerResponse) => void, env: NodeJS.ProcessEnv = process.env,
  upgrade?: (req: IncomingMessage, socket: Duplex, head: Buffer) => boolean,
  opts: { tailscale?: () => string | null } = {},
): ListenerControl & { allowedHosts(): string[] } {
  const findTailscale = opts.tailscale ?? (env.APPBUILDER_PHONE_BIND ? () => null : () => tailscaleAddress())
  let server: https.Server | null = null
  let info: { url: string; fingerprint: string; host: string } | null = null
  let cert: PhoneCert | null = null
  let ts: { server: https.Server; host: string; url: string } | null = null
  let timer: ReturnType<typeof setInterval> | null = null
  let queue: Promise<void> = Promise.resolve()

  /** one door: HTTPS with the workspace's certificate; every request is marked as a phone's, so the gate applies */
  const makeServer = (c: PhoneCert): https.Server => {
    const s = https.createServer({ cert: c.certPem, key: c.keyPem, minVersion: 'TLSv1.2' }, (req, res) => {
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
    return s
  }
  const listen = (s: https.Server, port: number, host: string) => new Promise<void>((resolve, reject) => {
    s.once('error', reject)
    s.listen(port, host, () => { s.off('error', reject); resolve() })
  })
  /** listens on the wanted port, or on any free one when that is taken */
  const listenSomewhere = async (s: https.Server, wanted: number, host: string): Promise<number> => {
    try {
      await listen(s, wanted, host)
    } catch (e) {
      // the port used last time is taken: any free one (phones then need the new address from a new pairing code)
      if (!wanted || (e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e
      await listen(s, 0, host)
    }
    return (s.address() as AddressInfo).port
  }
  const close = (s: https.Server) => new Promise<void>((resolve) => {
    s.close(() => resolve())
    s.closeAllConnections()
  })

  /** opens, moves or closes the Tailscale door so that it matches the setting and the address found now. Never throws. */
  const syncTailscale = async (): Promise<void> => {
    const want = server && info && cert && phoneAccess(services).tailscale ? findTailscale() : null
    // the home address itself is never opened twice
    const host = want && want !== info?.host ? want : null
    if (ts && ts.host === host) return
    if (ts) {
      const old = ts.server
      ts = null
      await close(old)
    }
    if (!host || !server || !info || !cert) return
    const s = makeServer(cert)
    try {
      const port = await listenSomewhere(s, Number(new URL(info.url).port), host)
      // the home door may have been shut while this one opened
      if (!server) { await close(s); return }
      ts = { server: s, host, url: `https://${host}:${port}` }
    } catch {
      // the address went away between finding it and listening on it: tried again at the next look
    }
  }
  const refreshTailscale = (): Promise<void> => (queue = queue.then(syncTailscale, syncTailscale))

  const control = {
    async start(): Promise<void> {
      if (server) return
      const host = env.APPBUILDER_PHONE_BIND || lanAddress()
      if (!host) throw new Error('this computer has no address on a home network (is Wi-Fi or the network cable connected?)')
      const c = loadPhoneCert(services, [host])
      const s = makeServer(c)
      const port = await listenSomewhere(s, Number(env.APPBUILDER_PHONE_PORT) || phoneAccess(services).port || 0, host)
      rememberPhonePort(services, port)
      server = s
      cert = c
      info = { url: `https://${host}:${port}`, fingerprint: c.fingerprint, host }
      // the Tailscale door: after the home door is open, and never a reason for the home door not to start
      await refreshTailscale()
      timer = setInterval(() => { void refreshTailscale() }, 30_000)
      timer.unref()
    },
    async stop(): Promise<void> {
      const s = server
      server = null
      info = null
      cert = null
      if (timer) clearInterval(timer)
      timer = null
      await refreshTailscale()
      if (!s) return
      await close(s)
    },
    info: () => (info ? { url: info.url, fingerprint: info.fingerprint } : null),
    /** the Tailscale address found now (also while the door is shut), and where the Tailscale door listens (null: it does not) */
    tailscale: () => ({ address: findTailscale(), url: ts?.url ?? null }),
    refreshTailscale,
    /** the names a request through this door may carry in its Host header: the addresses it listens on */
    allowedHosts: () => (info ? [info.host, ...(ts ? [ts.host] : []), 'localhost'] : []),
  }
  setPhoneListener(services, control)
  return control
}
