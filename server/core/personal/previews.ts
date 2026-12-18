/**
 * PA Studio: features that are built but held back until the owner releases them.
 *
 * A held feature is off for every end user: its routes answer 404, its background work does not start, and the portal
 * does not show it. For the owner's own testing, one computer can switch held features on with the environment variable
 * PA_PREVIEWS, a comma list of their names, for example PA_PREVIEWS=whatsapp-business.
 *
 * To release a feature, remove it from HELD. Only the owner decides that.
 *
 *   whatsapp-business   WhatsApp Business as a Tech Provider (server/core/pa-whatsapp, gateway/site/app/whatsapp.php);
 *                       held on 18 Dec 2026 "until I say so"
 */
export const HELD = ['whatsapp-business'] as const
export type HeldFeature = (typeof HELD)[number]

const asked = (env: NodeJS.ProcessEnv): string[] => (env.PA_PREVIEWS ?? '').split(',').map((s) => s.trim()).filter(Boolean)

/** is this feature on here: released, or switched on for testing with PA_PREVIEWS */
export function featureOn(f: HeldFeature | string, env: NodeJS.ProcessEnv = process.env): boolean {
  return !(HELD as readonly string[]).includes(f) || asked(env).includes(f)
}

/** the held features switched on here (GET /status tells the portal, so it shows them) */
export function previewsOn(env: NodeJS.ProcessEnv = process.env): HeldFeature[] {
  return HELD.filter((f) => asked(env).includes(f))
}
