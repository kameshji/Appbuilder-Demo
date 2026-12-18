/**
 * Starter products and services by kind of business (PA Studio onboarding; server/core/business). Names and kinds only:
 * no HSN/SAC code, no GST rate and no price, which the person fills in (with their accountant) for their own business.
 */
export type StarterKind = 'goods' | 'service'
export interface StarterItem { name: string; kind: StarterKind; /** rupees, as the person typed it (first-run setup) */ price?: string }

const g = (...names: string[]): StarterItem[] => names.map((name) => ({ name, kind: 'goods' }))
const s = (...names: string[]): StarterItem[] => names.map((name) => ({ name, kind: 'service' }))

export const STARTER_ITEMS: Record<string, StarterItem[]> = {
  shop: [...g('Rice', 'Wheat flour (atta)', 'Sugar', 'Cooking oil', 'Tea', 'Soap', 'Biscuits', 'Pulses (dal)'), ...s('Home delivery')],
  clinic: s('Consultation', 'Follow-up visit', 'Dressing', 'Injection', 'Blood test', 'Physiotherapy session'),
  salon: s('Haircut', 'Hair colour', 'Facial', 'Threading', 'Manicure', 'Pedicure', 'Bridal makeup', 'Monthly membership'),
  services: s('Site visit', 'Repair work (per hour)', 'Installation', 'Annual maintenance', 'Consulting (per hour)'),
  rentals: s('Monthly rent', 'Security deposit', 'Maintenance charge', 'Electricity charge', 'Late fee'),
  delivery: [...g('Milk (litre)', 'Newspaper', 'Tiffin', 'Water can (20 L)'), ...s('Delivery charge')],
  other: [],
}

/** the starter items for a kind of business ('' or unknown: none) */
export function starterFor(type: string): StarterItem[] {
  return STARTER_ITEMS[type] ?? []
}
