#!/usr/bin/env node
/**
 * Appbuilder Personal: the licence signing key and the owner's admin key (decision D90). Run by the OWNER, once, on
 * his own computer:
 *
 *   node scripts/licence/keygen.mjs                 both keys
 *   node scripts/licence/keygen.mjs --admin-only    one more admin key (for example for a second computer)
 *
 * What it writes, and nothing else:
 *   gateway/config.local.php              'licence_signing_seed' (the private signing key) and the admin public key,
 *                                         so that deploy.mjs takes them to the host. The file is git-ignored.
 *   server/core/licence/licence-keys.json the PUBLIC signing key, built into every copy (commit this file)
 *   <home>/.appbuilder/licence-admin-key.json   the admin key (private); outside the project
 *
 * It prints no secret. Keep a copy of gateway/config.local.php and of the admin key file somewhere safe (not on this
 * computer only): without the signing key no new licence file can be made for the copies already given out, and a
 * new key means a new build for everybody.
 *
 * Options: --config <file> --keys <file> --admin-key <file> --replace (a new signing key although one is set)
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { keyIdOf } from '../../server/core/update/release.ts'

const root = path.resolve(import.meta.dirname, '..', '..')
const args = process.argv.slice(2)
const opt = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined }
const has = (n) => args.includes(`--${n}`)
const die = (s) => { console.error(`ERROR: ${s}`); process.exit(1) }

const configFile = path.resolve(opt('config') ?? path.join(root, 'gateway', 'config.local.php'))
const keysFile = path.resolve(opt('keys') ?? path.join(root, 'server', 'core', 'licence', 'licence-keys.json'))
const adminFile = path.resolve(opt('admin-key') ?? path.join(os.homedir(), '.appbuilder', 'licence-admin-key.json'))
const inside = (f) => !path.relative(root, f).startsWith('..') && !path.isAbsolute(path.relative(root, f))
if (inside(adminFile) && !path.relative(root, adminFile).startsWith('.sandbox')) die('The admin key file must be outside the project folder.')
if (!fs.existsSync(configFile)) die(`${configFile} does not exist. Copy gateway/site/config.sample.php there and fill in the database first.`)

let config = fs.readFileSync(configFile, 'utf8')
const head = /return\s*\[/.exec(config)
if (!head) die(`${configFile}: the line "return [" was not found.`)
const insertAfterHead = (text) => { const at = head.index + head[0].length; config = config.slice(0, at) + text + config.slice(at); head.index += 0 }
const hasSeed = /'licence_signing_seed'\s*=>\s*'[A-Za-z0-9+/=]{40,}'/.test(config)

if (!has('admin-only')) {
  if (hasSeed && !has('replace')) die('A licence signing key is already set. Every copy given out trusts it; a new one means a new build for everybody. Add --replace only if that is what you want.')
  const seed = randomBytes(32)
  const pub = createPublicKey(createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' }))
  const id = keyIdOf(pub)
  config = config.replace(/\n?\s*'licence_signing_seed'\s*=>\s*'[^']*',?/g, '')
  insertAfterHead(`\n    // the licence signing key (scripts/licence/keygen.mjs). SECRET: keep a copy of this file somewhere safe.\n    'licence_signing_seed' => '${seed.toString('base64')}',`)
  const keys = fs.existsSync(keysFile) ? JSON.parse(fs.readFileSync(keysFile, 'utf8')) : { keys: [] }
  keys.keys = (keys.keys ?? []).filter((k) => k.id !== id)
  keys.keys.push({ id, publicKey: pub.export({ type: 'spki', format: 'der' }).toString('base64'), comment: `Appbuilder Personal licence key, made ${new Date().toISOString().slice(0, 10)}` })
  fs.writeFileSync(keysFile, JSON.stringify(keys, null, 2) + '\n')
  console.log(`Licence signing key ${id}: private key in ${path.relative(root, configFile)}, public key in ${path.relative(root, keysFile)}.`)
}

// the admin key: an Ed25519 key pair like a device's (gateway-sign.ts DeviceKey)
if (fs.existsSync(adminFile) && !has('admin-only')) {
  console.log(`Admin key: ${adminFile} exists and is kept.`)
} else {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const admin = { publicKey: publicKey.export({ format: 'jwk' }).x, privateKey: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64url') }
  const file = has('admin-only') && fs.existsSync(adminFile) ? adminFile.replace(/\.json$/, `-${Date.now()}.json`) : adminFile
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(admin, null, 2) + '\n', { mode: 0o600 })
  const list = /'admin_public_keys'\s*=>\s*\[/.exec(config)
  if (list) {
    const at = list.index + list[0].length
    config = config.slice(0, at) + `'${admin.publicKey}', ` + config.slice(at)
  } else {
    insertAfterHead(`\n    // keys that may give licence commands (scripts/licence/admin.mjs)\n    'admin_public_keys' => ['${admin.publicKey}'],`)
  }
  console.log(`Admin key: ${file} (private; keep a copy). Its public half is in ${path.relative(root, configFile)}.`)
}
fs.writeFileSync(configFile, config)
console.log('Next: node scripts/gateway/deploy.mjs   (takes the settings to the host), then commit licence-keys.json.')
