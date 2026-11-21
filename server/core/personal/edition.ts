/**
 * Appbuilder Personal: the product mode, the edition (Hero / Super Hero) and THE gate for cloud features
 * (docs/plan/personal-spec.md section 3; docs/dev/personal.md).
 *
 *   APPBUILDER_PRODUCT=personal            the server runs as Appbuilder Personal (the desktop shell sets it)
 *   <workspace>/personal-licence.json      the signed, device-bound licence file (licence-file.ts); or the file named
 *                                          by APPBUILDER_PERSONAL_LICENCE_FILE
 *   <workspace>/personal.json              consent for cloud storage, per feature
 *   APPBUILDER_CLOUD_URL                   the cloud endpoint (https). Read ONLY here: cloudEndpoint()
 *
 * The edition is Super Hero only while a licence file verifies (signature by a trusted licence key, this product,
 * this device). Anything else is Hero: no file, an unreadable file, a wrong signature, another device.
 *
 * Cloud features (cloud flows, cloud sync, cloud backup) are refused on the server, not hidden in the portal:
 *   - a cloud route is registered with the route option `cloud: <feature>`; the router calls cloudRefusal() before the
 *     handler (router.ts), so a handler cannot forget the check;
 *   - code that talks to the cloud endpoint gets its address only from cloudEndpoint(), which applies the same rule.
 * Answers: not Personal -> 404 not-found; Hero -> 403 edition_required; Super Hero without consent for that feature ->
 * 403 cloud_consent_required.
 *
 *   GET  /api/v1/personal                        the signed-in person: product, edition, cloud features, consent
 *   POST /api/v1/personal/licence                administrators: install a licence file (the file's JSON as the body)
 *   PUT  /api/v1/personal/cloud-consent          administrators: { feature, granted }; refused in Hero
 *   GET  /api/v1/personal/cloud/<feature>/status the first cloud routes (each behind the gate)
 */
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Router } from '../contracts.ts'
import { HttpError } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { licenceKeys } from '../licence/keys.ts'
import type { TrustedLicenceKey } from '../licence/answer.ts'
import { errText, log } from '../util.ts'
import { deviceId as thisDeviceId } from './device.ts'
import { EDITION_LABEL, PROBLEM_TEXT, parseLicenceFileText, verifyPersonalLicence, type Edition, type PersonalLicence } from './licence-file.ts'

export type CloudFeature = 'flows' | 'sync' | 'backup'
export const CLOUD_FEATURES: readonly CloudFeature[] = ['flows', 'sync', 'backup']
export const CLOUD_FEATURE_LABEL: Record<CloudFeature, string> = { flows: 'Cloud flows', sync: 'Cloud sync', backup: 'Cloud backup' }
/** raise when a consent text changes: consent given for an older text no longer counts */
export const CONSENT_VERSION = 1

export const EDITION_REQUIRED_CODE = 'edition_required'
export const CONSENT_REQUIRED_CODE = 'cloud_consent_required'

export const LICENCE_FILE_NAME = 'personal-licence.json'
export const PERSONAL_FILE_NAME = 'personal.json'

export const personalMode = (env: NodeJS.ProcessEnv = process.env): boolean => env.APPBUILDER_PRODUCT?.trim().toLowerCase() === 'personal'

export interface ConsentRecord { at: string; userId: string; version: number }

export interface PersonalState {
  personal: boolean
  edition: Edition
  /** a licence file verified for this device */
  activated: boolean
  licence: PersonalLicence | null
  /** why a licence file that is present is not used (one sentence), or null */
  problem: string | null
  deviceId: string | null
  consent: Record<CloudFeature, ConsentRecord | null>
}

const noConsent = (): Record<CloudFeature, ConsentRecord | null> => ({ flows: null, sync: null, backup: null })
const NOT_PERSONAL: PersonalState = Object.freeze({ personal: false, edition: 'hero', activated: false, licence: null, problem: null, deviceId: null, consent: Object.freeze(noConsent()) }) as PersonalState

/* ------------------------------------------------------------------ files in the workspace */

function writeAtomic(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`
  fs.writeFileSync(tmp, text, { mode: 0o600 })
  fs.renameSync(tmp, file)
}

export function readConsent(workspaceDir: string): Record<CloudFeature, ConsentRecord | null> {
  const out = noConsent()
  let raw: unknown
  try {
    raw = JSON.parse(fs.readFileSync(path.join(workspaceDir, PERSONAL_FILE_NAME), 'utf8'))
  } catch {
    return out
  }
  const c = raw && typeof raw === 'object' ? (raw as { consent?: unknown }).consent : null
  if (!c || typeof c !== 'object') return out
  for (const f of CLOUD_FEATURES) {
    const r = (c as Record<string, unknown>)[f]
    if (!r || typeof r !== 'object') continue
    const o = r as Record<string, unknown>
    // consent for an older text does not carry over
    if (typeof o.at === 'string' && !Number.isNaN(Date.parse(o.at)) && typeof o.userId === 'string' && o.version === CONSENT_VERSION) out[f] = { at: o.at, userId: o.userId, version: CONSENT_VERSION }
  }
  return out
}

function writeConsent(workspaceDir: string, consent: Record<CloudFeature, ConsentRecord | null>): void {
  writeAtomic(path.join(workspaceDir, PERSONAL_FILE_NAME), JSON.stringify({ v: 1, consent }, null, 2) + '\n')
}

/* ------------------------------------------------------------------ the state of one server */

interface Running { state: PersonalState; env: NodeJS.ProcessEnv; keys: readonly TrustedLicenceKey[]; deviceId: string | null; workspaceDir: string; licenceFile: string }
const running = new WeakMap<object, Running>()

export interface StartPersonalOptions {
  env?: NodeJS.ProcessEnv
  /** tests: the device id instead of this computer's */
  deviceId?: string | null
}

function evaluate(r: Omit<Running, 'state'>): PersonalState {
  const consent = readConsent(r.workspaceDir)
  const base: PersonalState = { personal: true, edition: 'hero', activated: false, licence: null, problem: null, deviceId: r.deviceId, consent }
  let text: string
  try {
    text = fs.readFileSync(r.licenceFile, 'utf8')
  } catch (e) {
    // no file: not activated (no problem to report); an unreadable file is a problem
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') base.problem = 'The licence file cannot be read.'
    return base
  }
  if (!r.deviceId) return { ...base, problem: 'This computer gives no machine identifier, so a licence file cannot be checked.' }
  const v = verifyPersonalLicence(parseLicenceFileText(text), r.keys, r.deviceId)
  if (!v.ok) return { ...base, problem: PROBLEM_TEXT[v.problem] }
  return { ...base, edition: v.licence.edition, activated: true, licence: v.licence }
}

/** reads the licence file and consent of this workspace; in the suite (not Personal) nothing is read */
export function startPersonal(services: CoreServices, o: StartPersonalOptions = {}): PersonalState {
  const env = o.env ?? process.env
  if (!personalMode(env)) {
    running.delete(services)
    return NOT_PERSONAL
  }
  const workspaceDir = services.config.workspaceDir
  const r: Omit<Running, 'state'> = {
    env, keys: licenceKeys(env).keys, workspaceDir,
    deviceId: o.deviceId !== undefined ? o.deviceId : thisDeviceId(),
    licenceFile: env.APPBUILDER_PERSONAL_LICENCE_FILE?.trim() || path.join(workspaceDir, LICENCE_FILE_NAME),
  }
  const state = evaluate(r)
  running.set(services, { ...r, state })
  log('info', `Appbuilder Personal: ${EDITION_LABEL[state.edition]} edition${state.activated ? '' : ' (not activated)'}${state.problem ? `. ${state.problem}` : ''}`)
  return state
}

export function personalFor(services: object): PersonalState {
  return running.get(services)?.state ?? NOT_PERSONAL
}

function reload(services: object): PersonalState {
  const r = running.get(services)
  if (!r) return NOT_PERSONAL
  r.state = evaluate(r)
  return r.state
}

/* ------------------------------------------------------------------ THE gate */

/** null: this cloud feature may be used now; otherwise the error to answer with */
export function cloudRefusal(state: PersonalState, feature: CloudFeature): HttpError | null {
  if (!state.personal) return new HttpError(404, 'not-found', 'Unknown API route.')
  if (state.edition !== 'superhero') {
    return new HttpError(403, EDITION_REQUIRED_CODE, `${CLOUD_FEATURE_LABEL[feature]} is part of the Super Hero edition. This is the Hero edition: everything stays on this device.`)
  }
  if (!state.consent[feature]) {
    return new HttpError(403, CONSENT_REQUIRED_CODE, `${CLOUD_FEATURE_LABEL[feature]} stores data in the cloud. It stays off until you allow it in Settings.`)
  }
  return null
}

/** the router's check for a route registered with `cloud: <feature>` */
export function cloudRouteRefusal(services: object, feature: CloudFeature): HttpError | null {
  return cloudRefusal(personalFor(services), feature)
}

/**
 * The cloud endpoint's address for one feature. The ONLY place that reads APPBUILDER_CLOUD_URL: code that sends
 * anything to the cloud calls this first, so Hero and a missing consent stop it here.
 */
export function cloudEndpoint(services: object, feature: CloudFeature): string {
  const refusal = cloudRouteRefusal(services, feature)
  if (refusal) throw refusal
  const url = cloudUrl(running.get(services)?.env ?? {})
  if (!url) throw new HttpError(503, 'cloud_not_configured', 'The cloud endpoint is not set up in this build.')
  return url
}

function cloudUrl(env: NodeJS.ProcessEnv): string | null {
  const raw = env.APPBUILDER_CLOUD_URL?.trim()
  if (!raw) return null
  try {
    const u = new URL(raw)
    return u.protocol === 'https:' ? raw.replace(/\/+$/, '') : null
  } catch {
    return null
  }
}

/* ------------------------------------------------------------------ routes */

export interface PersonalView {
  personal: boolean
  edition: Edition
  editionLabel: string
  activated: boolean
  problem: string | null
  marketplaceDiscountPercent: number
  cloud: { feature: CloudFeature; label: string; available: boolean; consent: ConsentRecord | null }[]
  /** administrators only */
  licenceId?: string
  deviceId?: string | null
}

export function personalView(state: PersonalState, admin: boolean): PersonalView {
  const v: PersonalView = {
    personal: state.personal, edition: state.edition, editionLabel: EDITION_LABEL[state.edition], activated: state.activated, problem: state.problem,
    marketplaceDiscountPercent: state.licence?.marketplaceDiscountPercent ?? 0,
    cloud: CLOUD_FEATURES.map((f) => ({ feature: f, label: CLOUD_FEATURE_LABEL[f], available: state.personal && state.edition === 'superhero', consent: state.consent[f] })),
  }
  if (admin && state.personal) {
    v.deviceId = state.deviceId
    if (state.licence) v.licenceId = state.licence.licenceId
  }
  return v
}

const notPersonal = () => new HttpError(404, 'not-found', 'Unknown API route.')

async function audit(services: CoreServices, userId: string, action: string, details: unknown): Promise<void> {
  try {
    await services.install.audit({ userId, action, environmentId: null, details })
  } catch (e) {
    log('error', `audit write failed (${action}): ${errText(e)}`)
  }
}

export function personalRoutes(router: Router, services: CoreServices): void {
  router.add('GET', '/personal', async (ctx) => personalView(personalFor(services), !!ctx.user?.privileges.isAdmin), { auth: 'user', noEnvironment: true })

  router.add('POST', '/personal/licence', async (ctx) => {
    const r = running.get(services)
    if (!r) throw notPersonal()
    if (!r.deviceId) throw new HttpError(400, 'invalid', 'This computer gives no machine identifier, so a licence file cannot be checked.')
    const v = verifyPersonalLicence(ctx.body, r.keys, r.deviceId)
    // a file that does not verify changes nothing: the file in use stays
    if (!v.ok) throw new HttpError(400, 'invalid', PROBLEM_TEXT[v.problem])
    writeAtomic(r.licenceFile, JSON.stringify(ctx.body, null, 2) + '\n')
    const state = reload(services)
    await audit(services, ctx.user!.user.id, 'personal.licence_installed', { edition: v.licence.edition, licenceId: v.licence.licenceId })
    return personalView(state, true)
  }, { auth: 'admin', noEnvironment: true })

  router.add('PUT', '/personal/cloud-consent', async (ctx) => {
    const r = running.get(services)
    if (!r) throw notPersonal()
    const b = (ctx.body ?? {}) as { feature?: unknown; granted?: unknown }
    if (!CLOUD_FEATURES.includes(b.feature as CloudFeature)) throw new HttpError(400, 'invalid', 'feature is one of: flows, sync, backup.', 'feature')
    if (typeof b.granted !== 'boolean') throw new HttpError(400, 'invalid', 'granted is true or false.', 'granted')
    const feature = b.feature as CloudFeature
    // Hero has no cloud features to consent to (withdrawing is always possible)
    if (b.granted && r.state.edition !== 'superhero') throw cloudRefusal(r.state, feature)!
    const consent = readConsent(r.workspaceDir)
    consent[feature] = b.granted ? { at: new Date().toISOString(), userId: ctx.user!.user.id, version: CONSENT_VERSION } : null
    writeConsent(r.workspaceDir, consent)
    const state = reload(services)
    await audit(services, ctx.user!.user.id, 'personal.cloud_consent', { feature, granted: b.granted, version: CONSENT_VERSION })
    return personalView(state, true)
  }, { auth: 'admin', noEnvironment: true })

  // the first cloud routes: each is behind the gate (route option `cloud`), like every later one under /personal/cloud/
  for (const feature of CLOUD_FEATURES) {
    router.add('GET', `/personal/cloud/${feature}/status`, async () => {
      const r = running.get(services)
      return { feature, label: CLOUD_FEATURE_LABEL[feature], endpointConfigured: !!cloudUrl(r?.env ?? {}) }
    }, { auth: 'user', noEnvironment: true, cloud: feature })
  }
}
