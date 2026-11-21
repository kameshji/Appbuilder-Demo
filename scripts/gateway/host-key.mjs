/**
 * Appbuilder Personal cloud gateway: let the gateway ON THE HOST trust one more licence key for the time of a check.
 *
 * The gateway accepts only licence answers signed by a key in its settings. A check that runs a whole install (with a
 * licence service and a key of its own, made for the run) against the real gateway adds that public key here, and
 * takes it out again when it is done. The key goes into gateway/config.local.php between two marks and is uploaded
 * with scripts/gateway/deploy.mjs; the private half stays in the check's process.
 *
 * Never prints a password (deploy.mjs hands it to curl through standard input).
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..', '..')
const configFile = path.join(root, 'gateway', 'config.local.php')
const MARK = '/*host-check-key*/'

/** the gateway's address, from the owner's deploy settings */
export const gatewayUrl = () => JSON.parse(fs.readFileSync(path.join(root, 'gateway', 'deploy.local.json'), 'utf8')).url

function deploy() {
  const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'gateway', 'deploy.mjs')], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`deploy failed: ${(r.stdout + r.stderr).trim().split('\n').slice(-4).join(' | ')}`)
}
function withoutTestKey(text) {
  let s = text
  for (;;) {
    const a = s.indexOf(MARK)
    if (a < 0) return s
    const b = s.indexOf(MARK, a + MARK.length)
    if (b < 0) throw new Error('gateway/config.local.php has a half test-key mark; repair it by hand.')
    s = s.slice(0, a) + s.slice(b + MARK.length)
  }
}

/** the host trusts this public key (PEM) from now on, besides its own */
export function trustOnHost(publicPem) {
  const s = withoutTestKey(fs.readFileSync(configFile, 'utf8'))
  const re = /('licence_public_keys'\s*=>\s*\[)/
  if (!re.test(s)) throw new Error("gateway/config.local.php: the 'licence_public_keys' => [ line was not found.")
  fs.writeFileSync(configFile, s.replace(re, `$1${MARK}${JSON.stringify(publicPem)},${MARK}`))
  deploy()
}

/** every key a check added is out again, here and on the host */
export function untrustOnHost() {
  const before = fs.readFileSync(configFile, 'utf8')
  const after = withoutTestKey(before)
  if (after !== before) fs.writeFileSync(configFile, after)
  deploy()
}
