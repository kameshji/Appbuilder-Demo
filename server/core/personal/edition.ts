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
 *   POST /api/v1/personal/activate               administrators: { licenceId, installKey }; works while not activated;
 *                                                refused in a stamped copy (stamp.ts: the licence is part of the copy)
 *   POST /api/v1/personal/licence-file           administrators: { file }: the licence file from the sign-up (or a new one after
 *                                                an upgrade); checked with the licence service, then kept (D90)
 *   POST /api/v1/personal/check                  administrators: ask the licence service now; works while not activated
 *   PUT  /api/v1/personal/cloud-consent          administrators: { feature, granted }; refused in Free
 *   GET  /api/v1/personal/cloud/<feature>/status the first cloud routes (each behind the gate)
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Router } from '../contracts.ts'
import { HttpError } from '../contracts.ts'
import type { CoreServices } from '../services.ts'
import { INSTALL_KEY_RE, LICENCE_ID_RE, PERSONAL_PLAN_PREFIX } from '../licence/answer.ts'
import { licenceFor, startLicence, type StartLicenceOptions } from '../licence/index.ts'
import type { LicenceView } from '../licence/client.ts'
import { errText, log } from '../util.ts'
import { checkPasswordPolicy, hashPassword } from '../password.ts'
import { licenceKeys } from '../licence/keys.ts'
import { personalMode } from './mode.ts'
import { STAMP_FILE_NAME, STAMP_PROBLEM_TEXT, readStamp, verifyStamp, type StampProblem, type StampResult } from './stamp.ts'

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
 * What each edition allows. One table, so a change of the offer is one edit. The numbers are the owner's (21 Nov 2026).
 */
export const ENTITLEMENTS: Record<Edition, Entitlements> = {
  free: { tables: 25, flows: 10, whiteboards: 3, cloud: false, cloudFlows: 0, marketplaceDiscountPercent: 0, previewRank: 3 },
  hero: { tables: null, flows: null, whiteboards: null, cloud: true, cloudFlows: 8, marketplaceDiscountPercent: 0, previewRank: 2 },
  superhero: { tables: null, flows: null, whiteboards: null, cloud: true, cloudFlows: 40, marketplaceDiscountPercent: 10, previewRank: 1 },
}

export function editionOfPlan(plan: string | null | undefined): Edition | null {
  if (typeof plan !== 'string' || !plan.startsWith(PERSONAL_PLAN_PREFIX)) return null
  const e = plan.slice(PERSONAL_PLAN_PREFIX.length)
  return (EDITIONS as readonly string[]).includes(e) ? (e as Edition) : null
}
export const planOfEdition = (e: Edition): string => PERSONAL_PLAN_PREFIX + e
const RANK: Record<Edition, number> = { free: 0, hero: 1, superhero: 2 }

export type CloudFeature = 'flows' | 'sync' | 'backup'
export const CLOUD_FEATURES: readonly CloudFeature[] = ['flows', 'sync', 'backup']
export const CLOUD_FEATURE_LABEL: Record<CloudFeature, string> = { flows: 'Cloud flows', sync: 'Cloud sync', backup: 'Cloud backup' }
/** raise when a consent text changes: consent given for an older text no longer counts */
export const CONSENT_VERSION = 1

export const ACTIVATION_REQUIRED_CODE = 'activation_required'
export const EDITION_REQUIRED_CODE = 'edition_required'
export const CONSENT_REQUIRED_CODE = 'cloud_consent_required'
export const COMMUNITY_REQUIRED_CODE = 'community_not_joined'
export const COMMUNITY_CONSENT_VERSION = 1

export const RESET_TRIES = 5
export const RESET_WINDOW_MS = 15 * 60_000
export const ACTIVATION_FILE_NAME = 'personal-activation.json'
export const PERSONAL_FILE_NAME = 'personal.json'

export { personalMode }

export interface ConsentRecord { at: string; userId: string; version: number }

export interface PersonalState {
  personal: boolean
  /** a valid licence answer for a Personal plan exists: the product lets people in */
  activated: boolean
  /** this copy carries its licence (stamp.ts): it activates itself and takes no other licence */
  stamped: boolean
  /** the edition in use; 'free' while not activated (nothing is usable then anyway) */
  edition: Edition
  entitlements: Entitlements
  licenceId: string | null
  /** Hero: updates are included until this day (ISO); null with updatesForLife false: not stated by the licence */
  updatesUntil: string | null
  updatesForLife: boolean
  /** why the product is not activated, or what is wrong with the licence (one sentence), or null */
  problem: string | null
  /** a licence is being checked (an activation running, or a licence is set and its first check has not answered yet): the screen waits instead of asking for one */
  checking: boolean
  consent: Record<CloudFeature, ConsentRecord | null>
}

const noConsent = (): Record<CloudFeature, ConsentRecord | null> => ({ flows: null, sync: null, backup: null })
const NOT_PERSONAL: PersonalState = Object.freeze({
  personal: false, activated: false, stamped: false, edition: 'free', entitlements: ENTITLEMENTS.free, licenceId: null, updatesUntil: null, updatesForLife: false, problem: null, checking: false, consent: Object.freeze(noConsent()),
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

/** consent for the community (the platform account at our server; every edition), kept in the same file */
function readCommunity(workspaceDir: string): ConsentRecord | null {
  try {
    const o = (JSON.parse(fs.readFileSync(path.join(workspaceDir, PERSONAL_FILE_NAME), 'utf8')) as { community?: Record<string, unknown> | null }).community
    return o && typeof o.at === 'string' && !Number.isNaN(Date.parse(o.at)) && typeof o.userId === 'string' && o.version === COMMUNITY_CONSENT_VERSION ? { at: o.at, userId: o.userId, version: COMMUNITY_CONSENT_VERSION } : null
  } catch {
    return null
  }
}

/**
 * Revision 3 (docs/plan/personal-community-spec.md section 17.1): every activated copy is a member of the community.
 * The person may turn it off on this computer; that is kept here as `communityOff` (when and by whom), in the same file.
 */
function readCommunityOff(workspaceDir: string): ConsentRecord | null {
  try {
    const o = (JSON.parse(fs.readFileSync(path.join(workspaceDir, PERSONAL_FILE_NAME), 'utf8')) as { communityOff?: Record<string, unknown> | null }).communityOff
    return o && typeof o.at === 'string' && !Number.isNaN(Date.parse(o.at)) && typeof o.userId === 'string' ? { at: o.at, userId: o.userId, version: COMMUNITY_CONSENT_VERSION } : null
  } catch {
    return null
  }
}

function writeConsent(workspaceDir: string, consent: Record<CloudFeature, ConsentRecord | null>, community: ConsentRecord | null = readCommunity(workspaceDir), communityOff: ConsentRecord | null = readCommunityOff(workspaceDir)): void {
  writeAtomic(path.join(workspaceDir, PERSONAL_FILE_NAME), JSON.stringify({ v: 1, consent, community, communityOff }, null, 2) + '\n')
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
  if (!personalMode(env)) return env
  // a stamped copy uses the licence it carries and nothing else; a damaged stamp means no licence at all
  const stamp = running.get(services)?.stamp ?? null
  if (stamp) {
    const { APPBUILDER_LICENCE_ID: _i, APPBUILDER_LICENCE_KEY: _k, APPBUILDER_LICENCE_KEY_FILE: _f, ...rest } = env
    return stamp.ok ? withActivation(rest, stamp.stamp) : rest
  }
  if (env.APPBUILDER_LICENCE_ID || env.APPBUILDER_LICENCE_KEY || env.APPBUILDER_LICENCE_KEY_FILE) return env
  const a = readActivation(services)
  return a ? withActivation(env, a) : env
}

/* ------------------------------------------------------------------ the state of one server */

interface Running {
  env: NodeJS.ProcessEnv; workspaceDir: string; consent: Record<CloudFeature, ConsentRecord | null>; community: ConsentRecord | null; communityOff: ConsentRecord | null; stamp: StampResult | null; licence?: Pick<StartLicenceOptions, 'clock' | 'transport'>
  /** where a licence file chosen by the person is kept (the shell names one next to the user's data, so updates keep it) */
  licenceFile: string
  /** an activation (licence id and key, or a licence file) is running now */
  activating?: boolean
}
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
  // APPBUILDER_PERSONAL_LICENCE_FILE: the licence file of this copy (the desktop shell names one next to the user's
  // data). One download for everybody (D90): until the person has chosen their file it is simply not there yet, which
  // is not a damaged licence; the activation screen asks for it.
  const named = env.APPBUILDER_PERSONAL_LICENCE_FILE?.trim() || null
  const stamp = named && fs.existsSync(named) ? readStamp(named, licenceKeys(env).keys) : null
  running.set(services, { env, workspaceDir, consent: readConsent(workspaceDir), community: readCommunity(workspaceDir), communityOff: readCommunityOff(workspaceDir), stamp, licence: o.licence, licenceFile: named ?? path.join(workspaceDir, STAMP_FILE_NAME) })
  // the Free edition's limits on tables and flows, enforced where they are stored (limits.ts)
  services.setCreationLimits(() => {
    const s = personalFor(services)
    // one person, always; tables and flows by the edition once activated (before that nothing can be created anyway)
    return { tables: s.activated ? s.entitlements.tables : null, flows: s.activated ? s.entitlements.flows : null, people: 1 }
  })
  log('info', `PA Studio: ${stamp ? (stamp.ok ? `this copy has the licence ${stamp.stamp.licenceId} (${EDITION_LABEL[stamp.stamp.edition]})` : STAMP_PROBLEM_TEXT[stamp.problem]) : 'no licence file yet: the activation screen asks for it'}.`)
}

function stateOf(r: Running, view: LicenceView | null): PersonalState {
  const base: PersonalState = { ...NOT_PERSONAL, personal: true, stamped: !!r.stamp, consent: r.consent, checking: !!r.activating || (!!view?.configured && !view.licence && !view.lastCheck) }
  if (r.stamp && !r.stamp.ok) return { ...base, problem: STAMP_PROBLEM_TEXT[r.stamp.problem] }
  if (!view || !view.configured) return { ...base, problem: null }
  const lic = view.licence
  if (!lic) return { ...base, problem: view.lastCheck?.error ? `The licence could not be verified: ${view.lastCheck.error}.` : view.problems[0] ?? 'The licence has not been verified yet.' }
  const plan = editionOfPlan(lic.plan)
  if (!plan) return { ...base, licenceId: lic.licenceId, problem: 'This licence is not a PA Studio licence.' }
  // a stamped copy never runs above the edition it was made for (an upgrade is a new download), nor above the licence
  const edition = r.stamp?.ok && RANK[r.stamp.stamp.edition] < RANK[plan] ? r.stamp.stamp.edition : plan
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
  return key === 'GET /personal' || key === 'POST /personal/activate' || key === 'POST /personal/licence-file' || key === 'POST /personal/check'
}

const consentListeners = new WeakMap<object, ((feature: CloudFeature, granted: boolean) => void | Promise<void>)[]>()
/** called after consent for a cloud feature was given or withdrawn (cloud/index.ts: withdrawal deletes what the cloud holds) */
export function onCloudConsent(services: object, fn: (feature: CloudFeature, granted: boolean) => void | Promise<void>): void {
  consentListeners.set(services, [...(consentListeners.get(services) ?? []), fn])
}

/** the router's check (every route): Personal and not activated -> the error to answer with, else null */
export function personalLocked(services: object, method: string, segments: readonly string[]): HttpError | null {
  if (!running.has(services)) return null
  if (allowedBeforeActivation(method === 'HEAD' ? 'GET' : method, segments)) return null
  if (personalFor(services).activated) return null
  return new HttpError(403, ACTIVATION_REQUIRED_CODE, 'PA Studio is not activated yet. Enter your licence to start.')
}

/* ------------------------------------------------------------------ THE gate for cloud features */

/** null: this cloud feature may be used now; otherwise the error to answer with */
export function cloudRefusal(state: PersonalState, feature: CloudFeature): HttpError | null {
  if (!state.personal) return new HttpError(404, 'not-found', 'Unknown API route.')
  if (!state.activated) return new HttpError(403, ACTIVATION_REQUIRED_CODE, 'PA Studio is not activated yet. Enter your licence to start.')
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
 * The cloud endpoint's address for one feature. APPBUILDER_CLOUD_URL is read in this file only (cloudUrl): code that
 * sends anything to the cloud calls this first, so the Free edition and a missing consent stop it here. The community
 * has its own gate, communityEndpoint.
 */
export function cloudEndpoint(services: object, feature: CloudFeature): string {
  const refusal = cloudRouteRefusal(services, feature)
  if (refusal) throw refusal
  const url = cloudUrl(running.get(services)?.env ?? {})
  if (!url) throw new HttpError(503, 'cloud_not_configured', 'The cloud endpoint is not set up in this build.')
  return url
}

/* ------------------------------------------------------------------ the community (the platform account) */

/** the moment this copy became a member without asking (revision 3): there is no act of joining to record */
const MEMBER_BY_ACTIVATION: ConsentRecord = { at: '2026-12-18T00:00:00.000Z', userId: 'member', version: COMMUNITY_CONSENT_VERSION }

/**
 * Whether this computer takes part in the community: a record while it does (the person's own "turn on", or simply
 * being an activated copy), null when the person turned it off here. Outside Personal: null.
 */
export function communityConsent(services: object): ConsentRecord | null {
  const r = running.get(services)
  if (!r || r.communityOff) return null
  return r.community ?? MEMBER_BY_ACTIVATION
}

/** whether the person turned the community off on this computer (and when) */
export function communityTurnedOff(services: object): ConsentRecord | null {
  return running.get(services)?.communityOff ?? null
}

/** on again (a user id: the person turned it on) or off (null: the person turned it off); nothing happens outside Personal */
export function setCommunityConsent(services: object, userId: string | null, by: string | null = userId): void {
  const r = running.get(services)
  if (!r) return
  const now = new Date().toISOString()
  writeConsent(r.workspaceDir, readConsent(r.workspaceDir), userId ? { at: now, userId, version: COMMUNITY_CONSENT_VERSION } : null, userId ? null : { at: now, userId: by ?? 'unknown', version: COMMUNITY_CONSENT_VERSION })
  r.community = readCommunity(r.workspaceDir)
  r.communityOff = readCommunityOff(r.workspaceDir)
}

/**
 * The address for the community: every edition, the Free one too, but only when the product is activated and the
 * person has joined (their consent is recorded). What goes there is the account, never the workspace: tables, files
 * and notes stay on the device (docs/plan/personal-community-spec.md, section 2). Like cloudEndpoint, this is a gate:
 * code that talks to the platform gets the address here and nowhere else.
 */
export function communityEndpoint(services: object): string {
  const state = personalFor(services)
  if (!state.personal) throw new HttpError(404, 'not-found', 'Unknown API route.')
  if (!state.activated) throw new HttpError(403, ACTIVATION_REQUIRED_CODE, 'PA Studio is not activated yet. Enter your licence to start.')
  if (!communityConsent(services)) throw new HttpError(403, COMMUNITY_REQUIRED_CODE, 'The community is turned off on this computer.')
  const url = cloudUrl(running.get(services)?.env ?? {})
  if (!url) throw new HttpError(503, 'cloud_not_configured', 'The cloud endpoint is not set up in this build.')
  return url
}

/**
 * The address for WhatsApp Business through Pothipath's gateway (Pothipath as Meta's Tech Provider,
 * docs/plan/whatsapp-cloud-api.md): Hero and Super Hero, activated. The person's own act of connecting their number in
 * Settings, after the page says that customers' messages pass through Pothipath's server, is what turns it on; until a
 * number is connected nothing is sent there. Like cloudEndpoint, this is a gate.
 */
export function whatsappEndpoint(services: object): string {
  const state = personalFor(services)
  if (!state.personal) throw new HttpError(404, 'not-found', 'Unknown API route.')
  if (!state.activated) throw new HttpError(403, ACTIVATION_REQUIRED_CODE, 'PA Studio is not activated yet. Enter your licence to start.')
  if (!state.entitlements.cloud) throw new HttpError(403, EDITION_REQUIRED_CODE, `WhatsApp Business is part of the Hero and Super Hero editions. This is the ${EDITION_LABEL[state.edition]} edition.`)
  const url = cloudUrl(running.get(services)?.env ?? {})
  if (!url) throw new HttpError(503, 'cloud_not_configured', 'The cloud endpoint is not set up in this build.')
  return url
}

/** is there an address at all (the page says "not available in this build" otherwise) */
export function communityAvailable(services: object): boolean {
  return !!cloudUrl(running.get(services)?.env ?? {})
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
  stamped: boolean
  edition: Edition
  editionLabel: string
  entitlements: Entitlements
  updatesUntil: string | null
  updatesForLife: boolean
  problem: string | null
  /** a licence is being checked: wait, do not ask for one */
  checking: boolean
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
    personal: state.personal, activated: state.activated, stamped: state.stamped, edition: state.edition, editionLabel: EDITION_LABEL[state.edition], entitlements: state.entitlements,
    updatesUntil: state.updatesUntil, updatesForLife: state.updatesForLife, problem: state.problem, checking: state.checking,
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

/** what is wrong with a licence file the person chose */
const LICENCE_FILE_PROBLEM: Record<StampProblem, string> = {
  unreadable: 'That file cannot be read.',
  malformed: 'That is not a licence file of PA Studio (personal-licence.json).',
  'untrusted-key': 'That licence file was not issued for this version. Get a new one from the sign-up page.',
  'bad-signature': 'That licence file was changed after it was issued. Download it again from the sign-up page.',
  'bad-payload': 'That licence file is of a kind this version does not understand. Download it again from the sign-up page.',
  'other-product': 'That licence file is for another product.',
}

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
    // a stamped copy has its licence inside: it takes no other (an upgrade is a new download)
    if (r.stamp) throw new HttpError(403, 'denied', 'This copy carries its own licence. To use another licence, download the copy made for it.')
    const b = (ctx.body ?? {}) as { licenceId?: unknown; installKey?: unknown }
    const licenceId = typeof b.licenceId === 'string' ? b.licenceId.trim() : ''
    const installKey = typeof b.installKey === 'string' ? b.installKey.trim() : ''
    if (!LICENCE_ID_RE.test(licenceId)) throw new HttpError(400, 'invalid', 'That is not a licence id (it starts with lic_).', 'licenceId')
    if (!INSTALL_KEY_RE.test(installKey)) throw new HttpError(400, 'invalid', 'That is not an install key (it starts with abl_).', 'installKey')
    if (!r.env.APPBUILDER_LICENCE_URL?.trim()) throw new HttpError(503, 'unavailable', 'This build has no licence service address, so it cannot be activated.')
    if (activating) throw new HttpError(409, 'conflict', 'An activation is already running.')
    activating = true
    r.activating = true
    try {
      const before = personalLicenceEnv(services, r.env)
      const client = startLicence(services, { ...r.licence, env: withActivation(r.env, { licenceId, installKey }) })
      const v = await client.check()
      const edition = v.licence && v.licence.licenceId === licenceId ? editionOfPlan(v.licence.plan) : null
      if (!edition || (v.lastCheck && !v.lastCheck.ok)) {
        // back to what was in use before this attempt
        startLicence(services, { ...r.licence, env: before })
        const why = v.lastCheck && !v.lastCheck.ok ? `The licence could not be verified: ${v.lastCheck.error ?? 'no answer'}.` : 'This licence is not a PA Studio licence.'
        await audit(services, ctx.user!.user.id, 'personal.activation_failed', { licenceId })
        throw new HttpError(400, 'invalid', why)
      }
      writeActivation(services, { licenceId, installKey })
      await audit(services, ctx.user!.user.id, 'personal.activated', { licenceId, edition })
      return view(true)
    } finally {
      activating = false
      r.activating = false
    }
  }, { auth: 'admin', noEnvironment: true })

  /**
   * The licence file from the sign-up page, or a new one after an upgrade (D90). Its signature is checked here, then
   * the licence service is asked; only a valid Personal licence is kept, and the licence in use before stays otherwise.
   */
  router.add('POST', '/personal/licence-file', async (ctx) => {
    const r = running.get(services)
    if (!r) throw notPersonal()
    const v = verifyStamp((ctx.body as { file?: unknown } | null)?.file, licenceKeys(r.env).keys)
    if (!v.ok) throw new HttpError(400, 'invalid', LICENCE_FILE_PROBLEM[v.problem], 'file')
    if (!r.env.APPBUILDER_LICENCE_URL?.trim()) throw new HttpError(503, 'unavailable', 'This build has no licence service address, so it cannot be activated.')
    if (activating) throw new HttpError(409, 'conflict', 'An activation is already running.')
    activating = true
    r.activating = true
    try {
      const before = personalLicenceEnv(services, r.env)
      const a = { licenceId: v.stamp.licenceId, installKey: v.stamp.installKey }
      const client = startLicence(services, { ...r.licence, env: withActivation(r.env, a) })
      const checked = await client.check()
      const edition = checked.licence && checked.licence.licenceId === a.licenceId ? editionOfPlan(checked.licence.plan) : null
      if (!edition || (checked.lastCheck && !checked.lastCheck.ok)) {
        startLicence(services, { ...r.licence, env: before })
        await audit(services, ctx.user!.user.id, 'personal.activation_failed', { licenceId: a.licenceId, by: 'licence file' })
        throw new HttpError(400, 'invalid', checked.lastCheck && !checked.lastCheck.ok ? `The licence could not be verified: ${checked.lastCheck.error ?? 'no answer'}.` : 'This licence is not a PA Studio licence.')
      }
      fs.mkdirSync(path.dirname(r.licenceFile), { recursive: true })
      writeAtomic(r.licenceFile, JSON.stringify((ctx.body as { file: unknown }).file, null, 2) + '\n')
      r.stamp = v
      await audit(services, ctx.user!.user.id, 'personal.activated', { licenceId: a.licenceId, edition, by: 'licence file' })
      return view(true)
    } finally {
      activating = false
      r.activating = false
    }
  }, { auth: 'admin', noEnvironment: true })

  /** asks the licence service now (also before activation: a stamped copy that started without the internet) */
  router.add('POST', '/personal/check', async () => {
    if (!running.get(services)) throw notPersonal()
    await licenceFor(services)?.check()
    return view(true)
  }, { auth: 'admin', noEnvironment: true })

  /**
   * A forgotten password. There is nobody else to ask, so the person proves the copy is theirs with the licence it runs
   * on: the licence file, or the licence id and install key. Only on this computer (never through the phone door or
   * the network), a few tries per quarter of an hour, and every sign-in is ended. Two-step verification is not touched.
   * What this is worth: as much as the licence file is kept safe. Somebody who can read the person's files on this
   * computer can also read the database files, so this opens nothing that was closed to them.
   */
  const resetTries: number[] = []
  const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
  router.add('POST', '/personal/reset-password', async (ctx) => {
    const r = running.get(services)
    if (!r) throw notPersonal()
    const inUse = r.stamp ? (r.stamp.ok ? r.stamp.stamp : null) : readActivation(services)
    if (!inUse) throw new HttpError(409, 'conflict', 'This copy has no licence yet, so a password cannot be reset here.')
    const now = Date.now()
    while (resetTries.length && resetTries[0]! < now - RESET_WINDOW_MS) resetTries.shift()
    if (resetTries.length >= RESET_TRIES) throw new HttpError(429, 'rate_limited', 'Too many tries. Wait 15 minutes and try again.')
    const b = (ctx.body ?? {}) as { file?: unknown; licenceId?: unknown; installKey?: unknown; password?: unknown }
    let proof: Activation | null = null
    if (b.file !== undefined) {
      const v = verifyStamp(b.file, licenceKeys(r.env).keys)
      proof = v.ok ? { licenceId: v.stamp.licenceId, installKey: v.stamp.installKey } : null
    } else if (typeof b.licenceId === 'string' && typeof b.installKey === 'string') {
      proof = { licenceId: b.licenceId.trim(), installKey: b.installKey.trim() }
    }
    if (!proof || !same(proof.licenceId, inUse.licenceId) || !same(proof.installKey, inUse.installKey)) {
      resetTries.push(now)
      throw new HttpError(403, 'denied', 'That is not the licence this copy of PA Studio runs on.')
    }
    const people = (await services.meta.users.list()).filter((u) => u.kind !== 'service' && u.status === 'active')
    const person = people.find((u) => u.isInstallAdmin) ?? people[0]
    if (!person) throw new HttpError(409, 'conflict', 'There is no sign-in yet. Open PA Studio and create it.')
    const password = checkPasswordPolicy(b.password, person.email)
    await services.meta.users.update(person.id, { passwordHash: await hashPassword(password), mustChangePassword: false })
    await services.meta.sessions.removeForUser(person.id)
    await audit(services, person.id, 'personal.password_reset', { by: b.file !== undefined ? 'licence file' : 'licence id and key' })
    return { ok: true, email: person.email }
  }, { auth: 'none', loopbackOnly: true })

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
    for (const fn of consentListeners.get(services) ?? []) await Promise.resolve().then(() => fn(feature, b.granted as boolean)).catch((e) => log('warn', `cloud consent: ${e instanceof Error ? e.message : String(e)}`))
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
