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
import { bindingNonce, type DeviceKey } from './gateway-sign.ts'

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
export async function startTestGateway(settings: string[] = [], o: { licencePublicKey?: string } = {}): Promise<TestGateway> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-gateway-'))
  const audience = 'https://gateway.test'
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const licenceKey: SigningKey = { key: privateKey, keyId: keyIdOf(publicKey) }
  const databaseFile = path.join(dir, 'gateway.sqlite')
  const writeConfig = (name: string, extra: string[]): string => {
    const file = path.join(dir, name)
    const entries = [
      `'audience' => '${audience}'`, `'db_dsn' => 'sqlite:${databaseFile.replace(/\\/g, '/')}'`, `'db_user' => null`, `'db_password' => null`,
      `'licence_public_keys' => [${JSON.stringify(o.licencePublicKey ?? publicKey.export({ type: 'spki', format: 'pem' }))}]`,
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
