/**
 * Turning a packaged program folder of Appbuilder Personal into a release (decision D91): used by the owner's
 * scripts/personal/release.mjs and by the tests, so both run the same code.
 *
 *   in the folder:  release.json { name, version, built, platform }, release-keys.json (the public release keys this
 *                   version trusts for the NEXT update), SHA256SUMS over every file, SHA256SUMS.sig (Ed25519)
 *   next to it:     appbuilder-personal-<version>-win-x64.zip (the folder's contents), latest.json (the signed manifest)
 *
 * The private key is the owner's release key (npm run release:keygen), encrypted with his passphrase; nothing here
 * keeps it.
 */
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { KEYS_FILE, SIG_FILE, checkSignature, keyIdOf, listFiles, readTrustedKeys, signSums, verifyTree, writeSums, type TrustedKey } from '../update/release.ts'
import { writeZip } from '../update/zip.ts'
import { MANIFEST_FILE, PERSONAL_RELEASE_FILE, PLATFORM, PRODUCT, freeFromDefault, manifestBytes, type SignedManifest, type UpdateManifest } from './updates.ts'

/** the program file of a packaged folder: this version's name, or the one before the rename (desktop/install.mjs) */
export const PROGRAM_FILES = ['PA Studio.exe', 'Appbuilder Personal.exe']

export interface BuildReleaseOptions {
  /** the packaged program folder (release-personal/PA Studio) */
  folder: string
  version: string
  /** the release keys this version trusts (scripts/release/release-keys.json) */
  trustedKeys: TrustedKey[]
  privatePem: string
  passphrase?: string
  notes: string
  security?: boolean
  /** the Free edition gets it this many days later (default 7; 0 at once) */
  freeAfterDays?: number
  /** where the ZIP and latest.json go */
  outDir: string
  now?: number
}

export interface BuiltRelease { zipFile: string; manifestFile: string; manifest: UpdateManifest; files: number }

export function buildRelease(o: BuildReleaseOptions): BuiltRelease {
  if (!/^\d{1,4}\.\d{1,4}\.\d{1,4}(-[0-9A-Za-z.-]{1,30})?$/.test(o.version)) throw new Error(`"${o.version}" is not a version (1.2.3 or 1.2.3-beta.1).`)
  if (!PROGRAM_FILES.some((f) => fs.existsSync(path.join(o.folder, f)))) throw new Error(`${o.folder} is not a packaged program folder (no ${PROGRAM_FILES.join(' or ')}).`)
  const key = createPrivateKey(o.passphrase === undefined ? o.privatePem : { key: o.privatePem, passphrase: o.passphrase })
  const keyId = keyIdOf(createPublicKey(key))
  // the copy that installs this version must already trust the key that signs it: the key is in the list it ships too
  if (!o.trustedKeys.some((k) => k.id === keyId)) throw new Error(`The signing key ${keyId} is not in the release keys of this build (scripts/release/release-keys.json). Add its public key there first.`)
  const now = o.now ?? Date.now()
  fs.writeFileSync(path.join(o.folder, PERSONAL_RELEASE_FILE), JSON.stringify({ name: PRODUCT, version: o.version, built: new Date(now).toISOString(), platform: PLATFORM }, null, 2) + '\n')
  fs.writeFileSync(path.join(o.folder, KEYS_FILE), JSON.stringify({ keys: o.trustedKeys }, null, 2) + '\n')
  fs.rmSync(path.join(o.folder, SIG_FILE), { force: true })
  const sums = writeSums(o.folder)
  fs.writeFileSync(path.join(o.folder, SIG_FILE), JSON.stringify(signSums(sums, o.privatePem, o.passphrase), null, 2) + '\n')
  // what goes out is what was checked
  const tree = verifyTree(o.folder)
  if (!tree.ok) throw new Error('The folder changed while it was being listed.')
  if (checkSignature(o.folder, readTrustedKeys(o.folder)).state !== 'valid') throw new Error('The signature does not verify with the keys the folder carries.')

  fs.mkdirSync(o.outDir, { recursive: true })
  // the file people download carries the product name; the manifest keeps PRODUCT as the id installed copies check
  const name = `pa-studio-${o.version}-win-x64.zip`
  const files = listFiles(o.folder)
  const zip = writeZip(files.map((f) => ({ name: f, data: fs.readFileSync(path.join(o.folder, ...f.split('/'))), mode: /\.(exe|dll|node)$/i.test(f) ? 0o755 : 0o644 })))
  const zipFile = path.join(o.outDir, name)
  fs.writeFileSync(zipFile, zip)
  const manifest: UpdateManifest = {
    v: 1, product: PRODUCT, platform: PLATFORM, version: o.version, releasedAt: new Date(now).toISOString(), security: !!o.security,
    freeFrom: freeFromDefault(now, o.security ? 0 : (o.freeAfterDays ?? 7)), notes: o.notes.trim().slice(0, 20_000),
    file: { name, size: zip.length, sha256: createHash('sha256').update(zip).digest('hex') },
  }
  const bytes = manifestBytes(manifest)
  const signed: SignedManifest = { alg: 'ed25519', keyId, manifest: bytes.toString('base64'), signature: sign(null, bytes, key).toString('base64') }
  const manifestFile = path.join(o.outDir, MANIFEST_FILE)
  fs.writeFileSync(manifestFile, JSON.stringify(signed, null, 2) + '\n')
  return { zipFile, manifestFile, manifest, files: files.length }
}

