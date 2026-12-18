/**
 * The provider of an address by its domain, as the server's presets list them (server/core/mail/presets.ts
 * presetForEmail, the same rule): exact domains, or 'name.*' for the same name under any country ending.
 */
export function domainMatches(domain: string, patterns: string[]): boolean {
  const d = domain.trim().toLowerCase()
  return patterns.some((p) => {
    if (!p.endsWith('.*')) return d === p
    const rest = d.slice(p.length - 1)
    return d.startsWith(p.slice(0, -1)) && /^[a-z]{2,6}(\.[a-z]{2,3})?$/.test(rest)
  })
}

/** the key of the preset for an address (gmail.com -> 'gmail'); null for an own or unknown domain */
export function presetKeyFor(email: string, presets: { key: string; domains?: string[] }[]): string | null {
  const at = email.lastIndexOf('@')
  if (at < 1) return null
  const domain = email.slice(at + 1)
  return presets.find((p) => p.domains && domainMatches(domain, p.domains))?.key ?? null
}
