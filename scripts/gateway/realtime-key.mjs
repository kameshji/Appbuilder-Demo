#!/usr/bin/env node
/**
 * PA Studio community doorbell (docs/plan/community-realtime.md, section 9): the ES256 key the gateway signs its short
 * Supabase Realtime tokens with. Run by the OWNER, once, on his own computer:
 *
 *   node scripts/gateway/realtime-key.mjs [--config <gateway/config.local.php>] [--jwk <file>] [--replace]
 *
 * What it writes, and nothing else:
 *   gateway/config.local.php                 'realtime_jwt_kid' and 'realtime_jwt_private' (the private key, SECRET),
 *                                            and empty lines for the three settings the owner copies from Supabase
 *                                            ('realtime_url', 'realtime_publishable_key', 'realtime_secret_key')
 *   <home>/.appbuilder/supabase-signing-key.json   the same key as JWK, to paste into Supabase:
 *                                            Project Settings > JWT Keys > "Create standby key" > import, then "Rotate"
 *
 * It prints no secret. Delete the JWK file after importing it (the gateway keeps its own copy in config.local.php).
 */
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..', '..')
const args = process.argv.slice(2)
const opt = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined }
const has = (n) => args.includes(`--${n}`)
const die = (s) => { console.error(`ERROR: ${s}`); process.exit(1) }

const configFile = path.resolve(opt('config') ?? path.join(root, 'gateway', 'config.local.php'))
const jwkFile = path.resolve(opt('jwk') ?? path.join(os.homedir(), '.appbuilder', 'supabase-signing-key.json'))
if (!fs.existsSync(configFile)) die(`${configFile} does not exist. Give the gateway's config.local.php with --config.`)

let config = fs.readFileSync(configFile, 'utf8')
const head = /return\s*\[/.exec(config)
if (!head) die(`${configFile}: the line "return [" was not found.`)
if (/'realtime_jwt_private'\s*=>\s*'[A-Za-z0-9+/=]{40,}'/.test(config) && !has('replace')) {
  die('A Realtime signing key is already set. Add --replace to make a new one (then import the new one into Supabase too).')
}

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const kid = randomUUID()
const jwk = { ...privateKey.export({ format: 'jwk' }), kid, use: 'sig', key_ops: ['sign', 'verify'], alg: 'ES256', ext: true }
const der = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')

for (const k of ['realtime_jwt_kid', 'realtime_jwt_private']) config = config.replace(new RegExp(`\\n?[ \\t]*'${k}'\\s*=>\\s*'[^']*',?`, 'g'), '')
config = config.replace(/\n?[ \t]*\/\/ the community doorbell \(scripts\/gateway\/realtime-key\.mjs\)[^\n]*/g, '')
let block = `\n    // the community doorbell (scripts/gateway/realtime-key.mjs). SECRET: the private key and the secret key.`
for (const k of ['realtime_url', 'realtime_publishable_key', 'realtime_secret_key']) if (!new RegExp(`'${k}'\\s*=>`).test(config)) block += `\n    '${k}' => '',`
block += `\n    'realtime_jwt_kid' => '${kid}',\n    'realtime_jwt_private' => '${der}',`
const at = head.index + head[0].length
config = config.slice(0, at) + block + config.slice(at)

fs.mkdirSync(path.dirname(jwkFile), { recursive: true })
fs.writeFileSync(jwkFile, JSON.stringify(jwk, null, 2) + '\n', { mode: 0o600 })
fs.writeFileSync(configFile, config)
console.log(`Realtime signing key ${kid}:`)
console.log(`  private key in ${configFile}`)
console.log(`  to import into Supabase: ${jwkFile} (delete it after importing)`)
console.log("Next: fill 'realtime_url', 'realtime_publishable_key' and 'realtime_secret_key' in the same file, then deploy the gateway.")
