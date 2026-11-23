/**
 * Windows Firewall and the phone door. A phone reaches the computer only when the firewall lets this program take
 * connections on the home network. Windows asks once when the door opens; a "Cancel" there leaves a Block rule for
 * the program, and from then on every phone is dropped silently (the phone only sees "cannot be reached").
 *
 * check(): reads the firewall's rules for this program and the category of the network the door is on. Read-only,
 *   needs no administrator rights.
 * allow(): on the person's click only. Windows asks (UAC) before anything changes: the program's inbound Block rules
 *   are removed and one Allow rule is added, for private networks and TCP only. A network Windows calls public is
 *   never opened; the page tells the person to mark their home network as private instead.
 *
 * Other systems: 'unknown', and allow() does nothing.
 */
import { spawn } from 'node:child_process'

export type FirewallState =
  | 'ok' // an Allow rule covers the door's network, no Block rule does
  | 'blocked' // a Block rule covers the door's network
  | 'missing' // no rule yet: Windows drops phones until the program is allowed
  | 'public' // the door's network is marked public in Windows
  | 'unknown' // not Windows, or the check did not answer

export interface FirewallView { state: FirewallState; network: string }

/** runs a PowerShell script and gives its standard output (the tests replace this) */
export type PowerShell = (script: string, elevated: boolean) => Promise<{ code: number; out: string }>

const RULE_NAME = 'PA Studio: paired phones'
/** a value inside a single-quoted PowerShell string */
const q = (s: string): string => `'${s.replace(/'/g, "''")}'`

const encoded = (script: string): string => Buffer.from(script, 'utf16le').toString('base64')

export const runPowerShell: PowerShell = (script, elevated) => new Promise((resolve) => {
  const args = elevated
    // Start-Process -Verb RunAs: Windows shows its own question; "No" there makes Start-Process fail (exit 1)
    ? ['-NoProfile', '-NonInteractive', '-Command', `try { $p = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','${encoded(script)}'; exit $p.ExitCode } catch { exit 1 }`]
    : ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded(script)]
  let out = ''
  let child
  try {
    child = spawn('powershell.exe', args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    resolve({ code: 1, out: '' })
    return
  }
  const timer = setTimeout(() => child.kill(), elevated ? 120_000 : 20_000)
  child.stdout.on('data', (d: Buffer) => { if (out.length < 10_000) out += d.toString('utf8') })
  child.on('error', () => { clearTimeout(timer); resolve({ code: 1, out: '' }) })
  child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? 1, out }) })
})

export const checkScript = (program: string, address: string): string => [
  `$rules = @(Get-NetFirewallApplicationFilter -ErrorAction SilentlyContinue | Where-Object { $_.Program -ieq ${q(program)} } | Get-NetFirewallRule -ErrorAction SilentlyContinue | Where-Object { $_.Enabled -eq 'True' -and $_.Direction -eq 'Inbound' })`,
  `$ip = Get-NetIPAddress -IPAddress ${q(address)} -ErrorAction SilentlyContinue | Select-Object -First 1`,
  `$cat = if ($ip) { (Get-NetConnectionProfile -InterfaceIndex $ip.InterfaceIndex -ErrorAction SilentlyContinue | Select-Object -First 1).NetworkCategory } else { '' }`,
  `[pscustomobject]@{ block = @($rules | Where-Object { $_.Action -eq 'Block' } | ForEach-Object { [string]$_.Profile }); allow = @($rules | Where-Object { $_.Action -eq 'Allow' } | ForEach-Object { [string]$_.Profile }); category = [string]$cat } | ConvertTo-Json -Compress`,
].join('\n')

export const allowScript = (program: string): string => [
  `$ErrorActionPreference = 'Stop'`,
  `Get-NetFirewallApplicationFilter -ErrorAction SilentlyContinue | Where-Object { $_.Program -ieq ${q(program)} } | Get-NetFirewallRule -ErrorAction SilentlyContinue | Where-Object { $_.Direction -eq 'Inbound' -and $_.Action -eq 'Block' } | Remove-NetFirewallRule`,
  `Get-NetFirewallRule -DisplayName ${q(RULE_NAME)} -ErrorAction SilentlyContinue | Remove-NetFirewallRule`,
  `New-NetFirewallRule -DisplayName ${q(RULE_NAME)} -Description 'Lets phones paired with PA Studio reach it on your home network.' -Direction Inbound -Action Allow -Program ${q(program)} -Protocol TCP -Profile Private | Out-Null`,
].join('\n')

/** does a rule's profile ("Private, Public", "Any", "Domain") cover a network category ("Private", "Public", "DomainAuthenticated")? */
const covers = (profile: string, category: string): boolean => {
  const p = profile.toLowerCase()
  if (p.includes('any')) return true
  const c = category.toLowerCase().startsWith('domain') ? 'domain' : category.toLowerCase()
  return p.split(/[,\s]+/).includes(c)
}

/** the answer of checkScript as a state */
export function readCheck(out: string): FirewallView {
  let r: { block?: unknown; allow?: unknown; category?: unknown }
  try {
    r = JSON.parse(out.trim())
  } catch {
    return { state: 'unknown', network: '' }
  }
  const list = (v: unknown): string[] => (Array.isArray(v) ? v : v == null ? [] : [v]).map(String)
  const network = typeof r.category === 'string' ? r.category : ''
  if (!network) return { state: 'unknown', network: '' }
  if (list(r.block).some((p) => covers(p, network))) return { state: 'blocked', network }
  if (network.toLowerCase() === 'public' && !list(r.allow).some((p) => covers(p, network))) return { state: 'public', network }
  if (list(r.allow).some((p) => covers(p, network))) return { state: 'ok', network }
  return { state: 'missing', network }
}

export function firewall(opts: { platform?: string; program?: string; run?: PowerShell } = {}) {
  const platform = opts.platform ?? process.platform
  const program = opts.program ?? process.execPath
  const run = opts.run ?? runPowerShell
  return {
    async check(address: string): Promise<FirewallView> {
      if (platform !== 'win32' || !/^[0-9.]+$/.test(address)) return { state: 'unknown', network: '' }
      const r = await run(checkScript(program, address), false)
      return r.code === 0 ? readCheck(r.out) : { state: 'unknown', network: '' }
    },
    /** true when Windows carried it out (the person said yes to its question) */
    async allow(): Promise<boolean> {
      if (platform !== 'win32') return false
      return (await run(allowScript(program), true)).code === 0
    },
  }
}
