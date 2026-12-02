/**
 * For tests only: the PHP gateway (gateway/site) under PHP's own web server with a throw-away SQLite file, and licence
 * answers signed with the product's real signing code and a key made for the run. Needs `php` (8.1 or newer, with
 * sodium and pdo_sqlite) on the PATH; havePhp says whether it is there.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { keyIdOf } from '../update/release.ts'
import { signAnswer, type LicencePayload, type LicenceStatus, type SignedAnswer, type SigningKey } from '../licence/answer.ts'
import { bindingNonce, newDeviceKey, signRequest, type DeviceKey } from './gateway-sign.ts'

const root = path.resolve(import.meta.dirname, '..', '..', '..')
export const gatewaySite = path.join(root, 'gateway', 'site')
const probe = spawnSync('php', ['-r', 'echo (PHP_VERSION_ID >= 80100 && function_exists("sodium_crypto_sign_verify_detached") && in_array("sqlite", PDO::getAvailableDrivers(), true)) ? "ok" : "no";'], { encoding: 'utf8' })
export const havePhp = probe.status === 0 && probe.stdout.trim() === 'ok'

export interface AnswerOptions { licenceId: string; installId: string; plan?: string | null; status?: LicenceStatus; issuedAgoMs?: number; validForMs?: number }

export interface TestGateway {
  /** where it listens */
  base: string
  /** the address the gateway believes it has (what requests are signed for) */
  audience: string
  databaseFile: string
  answerFor(device: DeviceKey, o: AnswerOptions): SignedAnswer
  /** the gateway's clean-up as the host's cron runs it, optionally with other settings (PHP array entries) */
  cron(settings?: string[]): string
  /** a fetch that reaches the test gateway when asked for its audience address */
  fetch: typeof fetch
  stop(): void
}

const freePort = (): Promise<number> => new Promise((resolve, reject) => {
  const s = net.createServer()
  s.once('error', reject)
  s.listen(0, '127.0.0.1', () => { const { port } = s.address() as net.AddressInfo; s.close(() => resolve(port)) })
})

/** settings: PHP array entries such as `'max_phones' => 2` that replace the defaults */
/** o.licencePublicKey: the licence service the gateway trusts instead of the kit's own key; with o.ownKeyToo both (answerFor keeps working) */
export async function startTestGateway(settings: string[] = [], o: { licencePublicKey?: string; ownKeyToo?: boolean } = {}): Promise<TestGateway> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-gateway-'))
  const audience = 'https://gateway.test'
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const licenceKey: SigningKey = { key: privateKey, keyId: keyIdOf(publicKey) }
  const databaseFile = path.join(dir, 'gateway.sqlite')
  const writeConfig = (name: string, extra: string[]): string => {
    const file = path.join(dir, name)
    const entries = [
      `'audience' => '${audience}'`, `'db_dsn' => 'sqlite:${databaseFile.replace(/\\/g, '/')}'`, `'db_user' => null`, `'db_password' => null`,
      `'licence_public_keys' => [${[...(o.licencePublicKey ? [o.licencePublicKey] : []), ...(!o.licencePublicKey || o.ownKeyToo ? [publicKey.export({ type: 'spki', format: 'pem' }) as string] : [])].map((k) => JSON.stringify(k)).join(', ')}]`,
      `'plans' => ['personal-hero' => ['cloudFlows' => 8], 'personal-superhero' => ['cloudFlows' => 40]]`, `'rate_device' => 100000`, `'rate_address' => 100000`,
      ...extra,
    ]
    // later entries win: array_merge of one-entry arrays
    fs.writeFileSync(file, `<?php return array_merge(${entries.map((e) => `[${e}]`).join(', ')});\n`)
    return file
  }
  const config = writeConfig('config.php', settings)
  const port = await freePort()
  const base = `http://127.0.0.1:${port}`
  const php: ChildProcess = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', gatewaySite, path.join(gatewaySite, 'index.php')], { env: { ...process.env, APPBUILDER_GATEWAY_CONFIG: config }, stdio: 'ignore', windowsHide: true })
  let up = false
  for (let i = 0; i < 100 && !up; i++) {
    try { up = (await fetch(base + '/v1/health')).ok } catch { /* not up yet */ }
    if (!up) await new Promise((r) => setTimeout(r, 100))
  }
  if (!up) { php.kill(); throw new Error('The PHP test server did not start.') }
  let n = 0
  return {
    base, audience, databaseFile,
    answerFor(device, o) {
      const issued = Date.now() - (o.issuedAgoMs ?? 0)
      const p: LicencePayload = {
        v: 1, licenceId: o.licenceId, installId: o.installId, status: o.status ?? 'active', plan: o.plan === undefined ? 'personal-hero' : o.plan, kind: 'lifetime',
        seats: { full: 1, operator: 0, external: 0 }, paidUntil: null, maintenanceUntil: null, noticeDays: 0, readOnlyFrom: null, message: '',
        issuedAt: new Date(issued).toISOString(), validUntil: new Date(issued + (o.validForMs ?? 7 * 86400_000)).toISOString(), serverTime: new Date(issued).toISOString(),
        nonce: bindingNonce(device.publicKey),
      }
      return signAnswer(p, licenceKey)
    },
    cron(extra = []) {
      const file = extra.length ? writeConfig(`config-cron-${++n}.php`, [...settings, ...extra]) : config
      const r = spawnSync('php', [path.join(gatewaySite, 'cron.php')], { env: { ...process.env, APPBUILDER_GATEWAY_CONFIG: file }, encoding: 'utf8' })
      if (r.status !== 0) throw new Error(`cron.php failed: ${r.stdout}${r.stderr}`)
      return r.stdout
    },
    fetch: ((input: string | URL | Request, init?: RequestInit) => fetch(String(input).replace(audience, base), init)) as typeof fetch,
    stop() {
      php.kill()
      try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* the server may still hold the file for a moment */ }
    },
  }
}

export interface Sent { status: number; data: any }
/** a call's outcome in a word: "200 ok", "403 computer_only" */
export const code = (s: Sent): string => `${s.status} ${s.data?.error?.code ?? 'ok'}`
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
/**
 * The gateway's brakes count per clock minute. A test that counts requests against a brake must not run across the
 * turn of a minute (the count starts again there): this waits for the next minute when fewer than `seconds` are left.
 */
export async function roomInThisMinute(seconds: number): Promise<void> {
  const left = 60_000 - (Date.now() % 60_000)
  if (left < seconds * 1000) await sleep(left + 200)
}

/** for tests of the platform calls: signed calls, reads with a ticket, a registered computer, a look into the database */
export function gatewayKit(g: () => TestGateway) {
  const raw = async (method: string, uri: string, headers: Record<string, string>, body = ''): Promise<Sent> => {
    const res = await fetch(g().base + uri, { method, headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers, body: body || undefined })
    const text = await res.text()
    let data: any = null
    try { data = JSON.parse(text) } catch { data = { raw: text.slice(0, 300) } }
    return { status: res.status, data }
  }
  /** a call signed with the device's key */
  const send = (device: DeviceKey, method: 'GET' | 'POST' | 'DELETE', uri: string, json?: unknown): Promise<Sent> => {
    const body = json === undefined ? '' : JSON.stringify(json)
    return raw(method, uri, signRequest(device, { audience: g().audience, method, uri, body }), body)
  }
  /** a read with a ticket: no signature */
  const read = (ticket: string, uri: string, method = 'GET'): Promise<Sent> => raw(method, uri, { 'X-Ab-Ticket': ticket })
  const ticket = async (device: DeviceKey): Promise<string> => {
    const t = await send(device, 'POST', '/v1/pf/ticket', {})
    if (t.status !== 200) throw new Error(`no ticket: ${code(t)}`)
    return t.data.ticket as string
  }
  let n = 0
  /** a computer registered with a licence of this plan */
  const computer = async (plan: string): Promise<{ pc: DeviceKey; lic: { licenceId: string; installId: string } }> => {
    const pc = newDeviceKey()
    const i = String(++n).padStart(4, '0')
    const lic = { licenceId: `lic_platform${i}`, installId: `ins_platform0000${i}` }
    const r = await send(pc, 'POST', '/v1/register', { answer: g().answerFor(pc, { ...lic, plan }), publicKey: pc.publicKey, name: 'Computer' })
    if (r.status !== 200) throw new Error(`register: ${code(r)}`)
    return { pc, lic }
  }
  const sql = (statement: string): string => {
    const r = spawnSync('php', ['-r', '$p = new PDO("sqlite:" . $argv[1]); $s = $p->query($argv[2]); echo $s ? json_encode($s->fetchAll(PDO::FETCH_NUM)) : "";', g().databaseFile, statement], { encoding: 'utf8' })
    if (r.status !== 0) throw new Error(r.stderr)
    return r.stdout
  }
  return { raw, send, read, ticket, computer, sql }
}
