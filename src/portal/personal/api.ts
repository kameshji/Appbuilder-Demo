/**
 * Server calls of Appbuilder Personal (server/core/personal/edition.ts): activation, the edition and what it allows,
 * consent for cloud storage. The server decides; these only ask.
 */
import { idCall } from '../identityApi'
import type { Edition } from './nav'

export type CloudFeature = 'flows' | 'sync' | 'backup'
export interface ConsentRecord { at: string; userId: string; version: number }
export interface Entitlements {
  tables: number | null
  flows: number | null
  whiteboards: number | null
  cloud: boolean
  cloudFlows: number
  marketplaceDiscountPercent: number
  previewRank: 1 | 2 | 3
}
export interface PersonalView {
  personal: boolean
  activated: boolean
  /** this copy carries its licence: nothing to type, and it takes no other licence */
  stamped: boolean
  edition: Edition
  editionLabel: string
  entitlements: Entitlements
  updatesUntil: string | null
  updatesForLife: boolean
  problem: string | null
  /** a licence is being checked (server/core/personal/edition.ts): the activation screen waits */
  checking: boolean
  cloud: { feature: CloudFeature; label: string; available: boolean; consent: ConsentRecord | null }[]
  licenceId?: string | null
  validUntil?: string | null
  lastCheck?: { at: string; ok: boolean; error: string | null } | null
  readOnly?: boolean
}

export const fetchPersonal = () => idCall<PersonalView>('GET', '/personal')
export const activate = (licenceId: string, installKey: string) => idCall<PersonalView>('POST', '/personal/activate', { licenceId, installKey })
/** the licence file from the sign-up page, or a new one after an upgrade: checked by the server and kept (D90) */
export const sendLicenceFile = (file: unknown) => idCall<PersonalView>('POST', '/personal/licence-file', { file })
/** a forgotten password: the licence this copy runs on proves it is the person's (only on the computer itself) */
export const resetPasswordWithLicence = (proof: { file: unknown } | { licenceId: string; installKey: string }, password: string) => idCall<{ ok: true; email: string }>('POST', '/personal/reset-password', { ...proof, password })
/** asks the licence service now; works before activation (a copy with its licence inside that started offline) */
export const checkPersonalNow = () => idCall<PersonalView>('POST', '/personal/check', {})
export const setCloudConsent = (feature: CloudFeature, granted: boolean) => idCall<PersonalView>('PUT', '/personal/cloud-consent', { feature, granted })
/** asks the licence service now (the same check that runs by itself); an upgrade bought a minute ago shows after it */
export const checkLicenceNow = () => idCall<unknown>('POST', '/install/licence/check', {})

/** what each cloud feature stores, shown before consent (final wording: to be reviewed by a lawyer) */
export const CLOUD_STORES: Record<CloudFeature, string> = {
  flows: 'Stores the automations you choose to run in the cloud, and the data they act on, on our cloud service, so they can run while this computer is off.',
  sync: 'Stores an encrypted copy of the tables you choose on our cloud service, so your devices can sync when they are not on the same network.',
  backup: 'Stores encrypted backups of this workspace on our cloud service.',
}

/** "5 tables", "No limit" */
export const limitText = (n: number | null, what: string): string => (n === null ? 'No limit' : `${n} ${what}`)
/** the line about updates of an edition */
export function updatesText(v: Pick<PersonalView, 'edition' | 'updatesUntil' | 'updatesForLife'>): string {
  if (v.updatesForLife) return 'Updates for life.'
  if (v.edition === 'hero') return v.updatesUntil ? `Updates until ${v.updatesUntil.slice(0, 10)}.` : 'Updates for 2 years from purchase.'
  return 'Updates after the Hero and Super Hero editions have them.'
}
