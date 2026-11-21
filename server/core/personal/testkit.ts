/**
 * Test helper (not used at run time): an activated Appbuilder Personal install on the sandbox PostgreSQL, with the real
 * licence service in process (its own database) and a licence of the plan asked for.
 */
import type { AddressInfo } from 'node:net'
import type http from 'node:http'
import { createDatabase, dropDatabase, pgServer, testDatabaseName } from '../testdb.ts'
import { startHarness, type KernelHarness } from '../kernel-testkit.ts'
import { generateLicenceKey, loadSigningKey } from '../licence/answer.ts'
import { licenceFor } from '../licence/index.ts'
import { runLicenceCli } from '../../licence-service/cli.ts'
import { createHandler, listen } from '../../licence-service/service.ts'
import { openDb } from '../../licence-service/store.ts'
import type { Edition } from './edition.ts'

const PASS = 'test-passphrase-only'

export interface PersonalHarness {
  h: KernelHarness
  licenceId: string
  /** the licence service's public key (PEM): what a cloud gateway of the test must trust */
  licencePublicKey: string
  /** a licence service command, e.g. cli('plan', 'set', licenceId, 'personal-hero') */
  cli(...argv: string[]): Promise<string>
  /** asks the licence service now (after a plan change) */
  check(): Promise<void>
  close(): Promise<void>
}

export async function startPersonalHarness(suite: string, edition: Edition, extraEnv: NodeJS.ProcessEnv = {}): Promise<PersonalHarness> {
  const svcDbName = testDatabaseName(`${suite}svc`)
  await createDatabase(svcDbName)
  const c = pgServer!
  const svcEnv: NodeJS.ProcessEnv = { APPBUILDER_LICENCE_DB_URL: `postgres://${encodeURIComponent(c.user)}:${encodeURIComponent(c.password)}@${c.host}:${c.port}/${svcDbName}` }
  const cli = async (...argv: string[]) => {
    const out: string[] = []
    const code = await runLicenceCli(argv, svcEnv, { out: (s) => { out.push(s) }, err: (s) => { out.push(s) } })
    if (code !== 0) throw new Error(`licence-service ${argv.join(' ')}: ${out.join('\n')}`)
    return out.join('\n')
  }
  await cli('migrate')
  const svcDb = openDb(svcEnv)
  const k = generateLicenceKey(PASS)
  const licenceId = /licence id (lic_[a-z0-9]+)/.exec(await cli('org', 'create', '--name', 'Test person', '--kind', 'lifetime', '--full', '1', '--operator', '0', '--plan', `personal-${edition}`))![1]!
  const key = /^(abl_\S+)$/m.exec(await cli('key', 'issue', licenceId))![1]!
  const server: http.Server = await listen(createHandler({ db: svcDb, key: loadSigningKey(k.privatePem, PASS) }), { host: '127.0.0.1', port: 0 })
  const env: NodeJS.ProcessEnv = { APPBUILDER_PRODUCT: 'personal', APPBUILDER_LICENCE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, APPBUILDER_LICENCE_PUBLIC_KEY: k.publicPem, ...extraEnv }
  const h = await startHarness(suite, { env })
  const a = await h.admin.post('/personal/activate', { licenceId, installKey: key })
  if (a.status !== 200) throw new Error(`activation failed: ${a.status} ${JSON.stringify(a.data)}`)
  return {
    h, licenceId, licencePublicKey: k.publicPem, cli,
    async check() { await licenceFor(h.app.services)!.check() },
    async close() {
      await new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections() })
      await svcDb.close()
      await h.close()
      await dropDatabase(svcDbName)
    },
  }
}
