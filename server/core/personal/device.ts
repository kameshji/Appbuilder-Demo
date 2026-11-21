/**
 * The device id an Appbuilder Personal licence file is bound to (docs/plan/personal-spec.md 3.3).
 *
 * SHA-256 over a product prefix and the operating system's machine identifier: Windows MachineGuid, Linux
 * /etc/machine-id, macOS IOPlatformUUID. Only the hash leaves this module (the raw identifier is never stored, logged
 * or sent). It keeps an activated workspace folder from working on another computer; it does not stop someone who
 * changes the code on their own machine, and is not presented as doing so.
 *
 * When the operating system gives no identifier the id is null and no licence file verifies (the install stays Hero).
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'

const PREFIX = 'appbuilder-personal:device:v1:'

export const deviceIdFrom = (machineId: string): string => 'dev_' + createHash('sha256').update(PREFIX + machineId.trim().toLowerCase()).digest('hex').slice(0, 32)

function run(file: string, args: string[]): string {
  return execFileSync(file, args, { encoding: 'utf8', timeout: 5000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
}

/** the operating system's machine identifier, or null */
export function machineId(platform: NodeJS.Platform = process.platform): string | null {
  try {
    if (platform === 'win32') {
      const root = process.env.SystemRoot || 'C:\\Windows'
      const out = run(`${root}\\System32\\reg.exe`, ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'])
      const m = /MachineGuid\s+REG_SZ\s+([0-9a-fA-F-]{8,})/.exec(out)
      return m ? m[1]! : null
    }
    if (platform === 'darwin') {
      const m = /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(run('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice']))
      return m ? m[1]! : null
    }
    for (const f of ['/etc/machine-id', '/var/lib/dbus/machine-id']) {
      try {
        const v = fs.readFileSync(f, 'utf8').trim()
        if (/^[0-9a-f]{16,}$/i.test(v)) return v
      } catch {
        // try the next file
      }
    }
    return null
  } catch {
    return null
  }
}

let cached: string | null | undefined

/** this device's id (cached for the process), or null when the operating system gives no machine identifier */
export function deviceId(): string | null {
  if (cached === undefined) {
    const m = machineId()
    cached = m ? deviceIdFrom(m) : null
  }
  return cached
}
