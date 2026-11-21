/**
 * Appbuilder Personal: the product mode, activation, the edition (Free / Hero / Super Hero) with what each allows,
 * and THE gate for cloud features (docs/plan/personal-spec.md section 3; docs/dev/personal.md).
 *
 *   APPBUILDER_PRODUCT=personal             the server runs as Appbuilder Personal (the desktop shell sets it)
 *   <workspace>/personal-activation.json    the licence id and the install key (sealed) entered at activation
 *   <workspace>/personal.json               consent for cloud storage, per feature
 *   APPBUILDER_LICENCE_URL                  the licence service (as in the suite; no built-in address yet)
 *   APPBUILDER_CLOUD_URL                    the cloud endpoint (https). Read ONLY here: cloudEndpoint()
 *
 * The licence is the suite's online licence (licence/client.ts): the install checks with the licence service, keeps
 * the last signed answer and must reach the service again within 7 days (answer.ts PERSONAL_GRACE_MS); after that the
 * existing read-only gate applies (reading and export go on) until a check succeeds. Only seat counts and the version
 * travel; no user data. The licence's plan names the edition: personal-free, personal-hero, personal-superhero.
 *
 * Not activated (no licence entered, or never a valid answer for a Personal plan): the product does not let anyone in.
 * The router refuses every route except setup, sign-in and activation with 403 activation_required (router.ts calls
 * personalLocked).
 *
 * Editions (ENTITLEMENTS below; the numbers are defaults the owner may change):
 *   Free        no cloud features; limits on tables and flows (and whiteboards when they exist); marketplace open
 *   Hero        cloud features (each after consent); 2 years of updates (the licence's maintenanceUntil)
 *   Super Hero  as Hero with more cloud flows, 10% off in the marketplace, updates for life
 *
 * Cloud features are refused on the server, not hidden in the portal:
 *   - a cloud route is registered with the route option `cloud: <feature>`; the router calls cloudRouteRefusal()
 *     before the handler, so a handler cannot forget the check;
 *   - code that talks to the cloud endpoint gets its address only from cloudEndpoint(), which applies the same rule.
 * Answers: not Personal -> 404 not-found; Free -> 403 edition_required; Hero / Super Hero without consent for that
 * feature -> 403 cloud_consent_required.
 *
 *   GET  /api/v1/personal                        the signed-in person: activation, edition, entitlements, consent
 *   POST /api/v1/personal/activate               administrators: { licenceId, installKey }; works while not activated
 *   PUT  /api/v1/personal/cloud-consent          administrators: { feature, granted }; refused in Free
 *   GET  /api/v1/personal/cloud/<feature>/status the first cloud routes (each behind the gate)
 */
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Router } from '../contracts.ts'
import { HttpError } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { INSTALL_KEY_RE, LICENCE_ID_RE, PERSONAL_PLAN_PREFIX } from '../licence/answer.ts'
import { licenceFor, startLicence, type StartLicenceOptions } from '../licence/index.ts'
import type { LicenceView } from '../licence/client.ts'
import { errText, log } from '../util.ts'

export type Edition = 'free' | 'hero' | 'superhero'
export const EDITIONS: readonly Edition[] = ['free', 'hero', 'superhero']
export const EDITION_LABEL: Record<Edition, string> = { free: 'Free', hero: 'Hero', superhero: 'Super Hero' }

export interface Entitlements {
  /** how many tables, flows and whiteboards can exist (null: no limit) */
  tables: number | null
  flows: number | null
  whiteboards: number | null
  /** cloud features exist for this edition (each still needs consent) */
  cloud: boolean
  /** how many flows may run in the cloud */
  cloudFlows: number
  marketplaceDiscountPercent: number
  /** order in which preview features reach people: 1 first */
  previewRank: 1 | 2 | 3
}

/**
 * What each edition allows. One table, so a change of the offer is one edit. The numbers for Free and the cloud flow
 * counts are defaults chosen on 21 Nov 2026; the owner may change them.
 */
export const ENTITLEMENTS: Record<Edition, Entitlements> = {
  free: { tables: 5, flows: 3, whiteboards: 3, cloud: false, cloudFlows: 0, marketplaceDiscountPercent: 0, previewRank: 3 },
  hero: { tables: null, flows: null, whiteboards: null, cloud: true, cloudFlows: 5, marketplaceDiscountPercent: 0, previewRank: 2 },
  superhero: { tables: null, flows: null, whiteboards: null, cloud: true, cloudFlows: 25, marketplaceDiscountPercent: 10, previewRank: 1 },
}

export function editionOfPlan(plan: string | null | undefined): Edition | null {
  if (typeof plan !== 'string' || !plan.startsWith(PERSONAL_PLAN_PREFIX)) return null
  const e = plan.slice(PERSONAL_PLAN_PREFIX.length)
  return (EDITIONS as readonly string[]).includes(e) ? (e as Edition) : null
}
export const planOfEdition = (e: Edition): string => PERSONAL_PLAN_PREFIX + e

export type CloudFeature = 'flows' | 'sync' | 'backup'
export const CLOUD_FEATURES: readonly CloudFeature[] = ['flows', 'sync', 'backup']
export const CLOUD_FEATURE_LABEL: Record<CloudFeature, string> = { flows: 'Cloud flows', sync: 'Cloud sync', backup: 'Cloud backup' }
/** raise when a consent text changes: consent given for an older text no longer counts */
export const CONSENT_VERSION = 1

export const ACTIVATION_REQUIRED_CODE = 'activation_required'
export const EDITION_REQUIRED_CODE = 'edition_required'
export const CONSENT_REQUIRED_CODE = 'cloud_consent_required'

export const ACTIVATION_FILE_NAME = 'personal-activation.json'
export const PERSONAL_FILE_NAME = 'personal.json'

export const personalMode = (env: NodeJS.ProcessEnv = process.env): boolean => env.APPBUILDER_PRODUCT?.trim().toLowerCase() === 'personal'

export interface ConsentRecord { at: string; userId: string; version: number }

export interface PersonalState {
  personal: boolean
  /** a valid licence answer for a Personal plan exists: the product lets people in */
  activated: boolean
  /** the licence's edition; 'free' while not activated (nothing is usable then anyway) */
  edition: Edition
  entitlements: Entitlements
  licenceId: string | null
  /** Hero: updates are included until this day (ISO); null with updatesForLife false: not stated by the licence */
  updatesUntil: string | null
  updatesForLife: boolean
  /** why the product is not activated, or what is wrong with the licence (one sentence), or null */
  problem: string | null
  consent: Record<CloudFeature, ConsentRecord | null>
}

const noConsent = (): Record<CloudFeature, ConsentRecord | null> => ({ flows: null, sync: null, backup: null })
const NOT_PERSONAL: PersonalState = Object.freeze({
  personal: false, activated: false, edition: 'free', entitlements: ENTITLEMENTS.free, licenceId: null, updatesUntil: null, updatesForLife: false, problem: null, consent: Object.freeze(noConsent()),
}) as PersonalState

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

interface Activation { licenceId: string; installKey: string }

/** the licence id and install key entered at activation (the key sealed with the workspace's secret key), or null */
function readActivation(services: CoreServices): Activation | null {
  try {
    const o = JSON.parse(fs.readFileSync(path.join(services.config.workspaceDir, ACTIVATION_FILE_NAME), 'utf8')) as { licenceId?: unknown; keySealed?: unknown }
    if (typeof o.licenceId !== 'string' || !LICENCE_ID_RE.test(o.licenceId) || typeof o.keySealed !== 'string') return null
    const installKey = services.secrets.decrypt(o.keySealed)
    return INSTALL_KEY_RE.test(installKey) ? { licenceId: o.licenceId, installKey } : null
  } catch {
    return null
  }
}

function writeActivation(services: CoreServices, a: Activation): void {
  writeAtomic(path.join(services.config.workspaceDir, ACTIVATION_FILE_NAME), JSON.stringify({ v: 1, licenceId: a.licenceId, keySealed: services.secrets.encrypt(a.installKey) }, null, 2) + '\n')
}

const withActivation = (env: NodeJS.ProcessEnv, a: Activation): NodeJS.ProcessEnv => ({ ...env, APPBUILDER_LICENCE_ID: a.licenceId, APPBUILDER_LICENCE_KEY: a.installKey })

/**
 * The environment the licence client starts with (app.ts): in Personal, the licence id and install key entered at
 * activation, unless the environment names its own (development). The suite gets `env` unchanged.
 */
export function personalLicenceEnv(services: CoreServices, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  if (!personalMode(env) || env.APPBUILDER_LICENCE_ID || env.APPBUILDER_LICENCE_KEY || env.APPBUILDER_LICENCE_KEY_FILE) return env
  const a = readActivation(services)
  return a ? withActivation(env, a) : env
}

/* ------------------------------------------------------------------ the state of one server */

interface Running { env: NodeJS.ProcessEnv; workspaceDir: string; consent: Record<CloudFeature, ConsentRecord | null>; licence?: Pick<StartLicenceOptions, 'clock' | 'transport'> }
const running = new WeakMap<object, Running>()

export interface StartPersonalOptions {
  env?: NodeJS.ProcessEnv
  /** tests: the clock and transport the licence client is restarted with at activation */
  licence?: Pick<StartLicenceOptions, 'clock' | 'transport'>
}

/** Personal mode on for these services (app.ts, before the licence client starts); in the suite nothing happens */
export function startPersonal(services: CoreServices, o: StartPersonalOptions = {}): void {
  const env = o.env ?? process.env
  if (!personalMode(env)) {
    running.delete(services)
    return
  }
  const workspaceDir = services.config.workspaceDir
  running.set(services, { env, workspaceDir, consent: readConsent(workspaceDir), licence: o.licence })
  // the Free edition's limits on tables and flows, enforced where they are stored (limits.ts)
  services.setCreationLimits(() => {
    const s = personalFor(services)
    return s.activated ? { tables: s.entitlements.tables, flows: s.entitlements.flows } : null
  })
  log('info', 'Appbuilder Personal: the licence decides the edition; not usable until activated.')
}

function stateOf(r: Running, view: LicenceView | null): PersonalState {
  const base: PersonalState = { ...NOT_PERSONAL, personal: true, consent: r.consent }
  if (!view || !view.configured) return { ...base, problem: null }
  const lic = view.licence
  if (!lic) return { ...base, problem: view.lastCheck?.error ? `The licence could not be verified: ${view.lastCheck.error}.` : view.problems[0] ?? 'The licence has not been verified yet.' }
  const edition = editionOfPlan(lic.plan)
  if (!edition) return { ...base, licenceId: lic.licenceId, problem: 'This licence is not an Appbuilder Personal licence.' }
  return {
    ...base, activated: true, edition, entitlements: ENTITLEMENTS[edition], licenceId: lic.licenceId,
    // Hero: the licence service sets maintenanceUntil (two years from purchase); Super Hero: updates for life
    updatesUntil: edition === 'hero' ? lic.maintenanceUntil : null, updatesForLife: edition === 'superhero',
    problem: view.readOnly ? view.readOnly.message : null,
  }
}

/** the state now: read from the licence client's current view each time (a check, a lapse or an upgrade shows at once) */
export function personalFor(services: object): PersonalState {
  const r = running.get(services)
  if (!r) return NOT_PERSONAL
  return stateOf(r, licenceFor(services)?.view() ?? null)
}

/* ------------------------------------------------------------------ not activated: nobody gets in */

/** routes that work before activation: status, first-run setup, signing in and out, and activation itself */
export function allowedBeforeActivation(method: string, segments: readonly string[]): boolean {
  const first = segments[0]
  if (first === 'status' || first === 'setup' || first === 'auth') return true
  const key = `${method} /${segments.join('/')}`
  return key === 'GET /personal' || key === 'POST /personal/activate'
}

/** the router's check (every route): Personal and not activated -> the error to answer with, else null */
export function personalLocked(services: object, method: string, segments: readonly string[]): HttpError | null {
  if (!running.has(services)) return null
  if (allowedBeforeActivation(method === 'HEAD' ? 'GET' : method, segments)) return null
  if (personalFor(services).activated) return null
  return new HttpError(403, ACTIVATION_REQUIRED_CODE, 'Appbuilder Personal is not activated yet. Enter your licence to start.')
}

/* ------------------------------------------------------------------ THE gate for cloud features */

/** null: this cloud feature may be used now; otherwise the error to answer with */
export function cloudRefusal(state: PersonalState, feature: CloudFeature): HttpError | null {
  if (!state.personal) return new HttpError(404, 'not-found', 'Unknown API route.')
  if (!state.activated) return new HttpError(403, ACTIVATION_REQUIRED_CODE, 'Appbuilder Personal is not activated yet. Enter your licence to start.')
  if (!state.entitlements.cloud) {
    return new HttpError(403, EDITION_REQUIRED_CODE, `${CLOUD_FEATURE_LABEL[feature]} is part of the Hero and Super Hero editions. This is the ${EDITION_LABEL[state.edition]} edition.`)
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
 * anything to the cloud calls this first, so the Free edition and a missing consent stop it here.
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
  activated: boolean
  edition: Edition
  editionLabel: string
  entitlements: Entitlements
  updatesUntil: string | null
  updatesForLife: boolean
  problem: string | null
  cloud: { feature: CloudFeature; label: string; available: boolean; consent: ConsentRecord | null }[]
  /** administrators only */
  licenceId?: string | null
  /** administrators only: until when the last answer is valid (the weekly check), and the last check */
  validUntil?: string | null
  lastCheck?: { at: string; ok: boolean; error: string | null } | null
  readOnly?: boolean
}

export function personalView(state: PersonalState, admin: boolean, licence: LicenceView | null = null): PersonalView {
  const v: PersonalView = {
    personal: state.personal, activated: state.activated, edition: state.edition, editionLabel: EDITION_LABEL[state.edition], entitlements: state.entitlements,
    updatesUntil: state.updatesUntil, updatesForLife: state.updatesForLife, problem: state.problem,
    cloud: CLOUD_FEATURES.map((f) => ({ feature: f, label: CLOUD_FEATURE_LABEL[f], available: state.personal && state.activated && state.entitlements.cloud, consent: state.consent[f] })),
  }
  if (admin && state.personal) {
    v.licenceId = state.licenceId
    v.validUntil = licence?.licence?.validUntil ?? null
    v.lastCheck = licence?.lastCheck ?? null
    v.readOnly = !!licence?.readOnly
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
  const view = (admin: boolean) => personalView(personalFor(services), admin, licenceFor(services)?.view() ?? null)

  router.add('GET', '/personal', async (ctx) => view(!!ctx.user?.privileges.isAdmin), { auth: 'user', noEnvironment: true })

  /**
   * Activation: the licence id and install key the person got with the licence. The licence client is restarted with
   * them and checks at once; they are kept only when the service answers with a valid Personal licence. Anything else
   * is refused with the reason, and the licence in use before (if any) stays.
   */
  let activating = false
  router.add('POST', '/personal/activate', async (ctx) => {
    const r = running.get(services)
    if (!r) throw notPersonal()
    const b = (ctx.body ?? {}) as { licenceId?: unknown; installKey?: unknown }
    const licenceId = typeof b.licenceId === 'string' ? b.licenceId.trim() : ''
    const installKey = typeof b.installKey === 'string' ? b.installKey.trim() : ''
    if (!LICENCE_ID_RE.test(licenceId)) throw new HttpError(400, 'invalid', 'That is not a licence id (it starts with lic_).', 'licenceId')
    if (!INSTALL_KEY_RE.test(installKey)) throw new HttpError(400, 'invalid', 'That is not an install key (it starts with abl_).', 'installKey')
    if (!r.env.APPBUILDER_LICENCE_URL?.trim()) throw new HttpError(503, 'unavailable', 'This build has no licence service address, so it cannot be activated.')
    if (activating) throw new HttpError(409, 'conflict', 'An activation is already running.')
    activating = true
    try {
      const before = personalLicenceEnv(services, r.env)
      const client = startLicence(services, { ...r.licence, env: withActivation(r.env, { licenceId, installKey }) })
      const v = await client.check()
      const edition = v.licence && v.licence.licenceId === licenceId ? editionOfPlan(v.licence.plan) : null
      if (!edition || (v.lastCheck && !v.lastCheck.ok)) {
        // back to what was in use before this attempt
        startLicence(services, { ...r.licence, env: before })
        const why = v.lastCheck && !v.lastCheck.ok ? `The licence could not be verified: ${v.lastCheck.error ?? 'no answer'}.` : 'This licence is not an Appbuilder Personal licence.'
        await audit(services, ctx.user!.user.id, 'personal.activation_failed', { licenceId })
        throw new HttpError(400, 'invalid', why)
      }
      writeActivation(services, { licenceId, installKey })
      await audit(services, ctx.user!.user.id, 'personal.activated', { licenceId, edition })
      return view(true)
    } finally {
      activating = false
    }
  }, { auth: 'admin', noEnvironment: true })

  router.add('PUT', '/personal/cloud-consent', async (ctx) => {
    const r = running.get(services)
    if (!r) throw notPersonal()
    const b = (ctx.body ?? {}) as { feature?: unknown; granted?: unknown }
    if (!CLOUD_FEATURES.includes(b.feature as CloudFeature)) throw new HttpError(400, 'invalid', 'feature is one of: flows, sync, backup.', 'feature')
    if (typeof b.granted !== 'boolean') throw new HttpError(400, 'invalid', 'granted is true or false.', 'granted')
    const feature = b.feature as CloudFeature
    const state = personalFor(services)
    // the Free edition has no cloud features to consent to (withdrawing is always possible)
    if (b.granted && !state.entitlements.cloud) throw cloudRefusal({ ...state, consent: noConsent() }, feature)!
    const consent = readConsent(r.workspaceDir)
    consent[feature] = b.granted ? { at: new Date().toISOString(), userId: ctx.user!.user.id, version: CONSENT_VERSION } : null
    writeConsent(r.workspaceDir, consent)
    r.consent = readConsent(r.workspaceDir)
    await audit(services, ctx.user!.user.id, 'personal.cloud_consent', { feature, granted: b.granted, version: CONSENT_VERSION })
    return view(true)
  }, { auth: 'admin', noEnvironment: true })

  // the first cloud routes: each is behind the gate (route option `cloud`), like every later one under /personal/cloud/
  for (const feature of CLOUD_FEATURES) {
    router.add('GET', `/personal/cloud/${feature}/status`, async () => {
      const r = running.get(services)
      const state = personalFor(services)
      return { feature, label: CLOUD_FEATURE_LABEL[feature], endpointConfigured: !!cloudUrl(r?.env ?? {}), ...(feature === 'flows' ? { cloudFlows: state.entitlements.cloudFlows } : {}) }
    }, { auth: 'user', noEnvironment: true, cloud: feature })
  }
}
