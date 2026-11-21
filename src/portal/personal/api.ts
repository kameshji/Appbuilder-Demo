/**
 * Server calls of Appbuilder Personal (server/core/personal/edition.ts): the edition, the licence file and consent for
 * cloud storage. The server decides; these only ask.
 */
import { idCall } from '../identityApi'
import type { Edition } from './nav'

export type CloudFeature = 'flows' | 'sync' | 'backup'
export interface ConsentRecord { at: string; userId: string; version: number }
export interface PersonalView {
  personal: boolean
  edition: Edition
  editionLabel: string
  activated: boolean
  problem: string | null
  marketplaceDiscountPercent: number
  cloud: { feature: CloudFeature; label: string; available: boolean; consent: ConsentRecord | null }[]
  licenceId?: string
  deviceId?: string | null
}

export const fetchPersonal = () => idCall<PersonalView>('GET', '/personal')
export const setCloudConsent = (feature: CloudFeature, granted: boolean) => idCall<PersonalView>('PUT', '/personal/cloud-consent', { feature, granted })
export const installLicenceFile = (file: unknown) => idCall<PersonalView>('POST', '/personal/licence', file)

/** what each cloud feature stores, shown before consent (final wording: to be reviewed by a lawyer) */
export const CLOUD_STORES: Record<CloudFeature, string> = {
  flows: 'Stores the automations you choose to run in the cloud, and the data they act on, on our cloud service, so they can run while this computer is off.',
  sync: 'Stores an encrypted copy of the tables you choose on our cloud service, so your devices can sync when they are not on the same network.',
  backup: 'Stores encrypted backups of this workspace on our cloud service.',
}
