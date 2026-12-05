/**
 * Local models (PA Studio): can this device run a model itself, and is a local inference app already running?
 *
 *  - The device: memory (os.totalmem), the graphics card and its memory where the system says (nvidia-smi; on Windows
 *    the video controllers; on a Mac the displays, whose Apple chips share the main memory), and a plain verdict.
 *  - Local apps: Ollama, LM Studio, a llama.cpp server, Jan, vLLM, KoboldCpp, text-generation-webui and GPT4All, on
 *    their usual ports on 127.0.0.1 only (never another host), each asked for its models with a short time-out. The
 *    page asks the person whether to connect one that is found; nothing is changed here.
 */
import os from 'node:os'
import { execFile } from 'node:child_process'

export interface Gpu { name: string; memoryMB: number | null }
export interface DeviceCheck {
  memoryGB: number
  cpus: number
  platform: string
  gpus: Gpu[]
  /** good: 7-8B models run well; ok: small models (3-4B); slow: tiny models, slowly; no: too little memory */
  verdict: 'good' | 'ok' | 'slow' | 'no'
  say: string
}
export interface LocalServer { app: string; baseUrl: string; models: string[] }

export interface LocalDeps {
  fetchImpl?: typeof fetch
  run?: (cmd: string, args: string[]) => Promise<string>
  totalmem?: () => number
  cpus?: () => number
  platform?: string
  arch?: string
}

/** the usual ports of local inference apps; probed on 127.0.0.1 only */
export const LOCAL_APPS: { app: string; port: number; ollama?: boolean }[] = [
  { app: 'Ollama', port: 11434, ollama: true },
  { app: 'LM Studio', port: 1234 },
  { app: 'llama.cpp server', port: 8080 },
  { app: 'Jan', port: 1337 },
  { app: 'vLLM', port: 8000 },
  { app: 'KoboldCpp', port: 5001 },
  { app: 'text-generation-webui', port: 5000 },
  { app: 'GPT4All', port: 4891 },
]
export const PROBE_TIMEOUT_MS = 800

const runCommand = (cmd: string, args: string[]): Promise<string> => new Promise((resolve, reject) => {
  execFile(cmd, args, { timeout: 4000, windowsHide: true, maxBuffer: 256 * 1024 }, (e, out) => (e ? reject(e) : resolve(String(out))))
})

/** the graphics cards the system reports (an empty list when it cannot say) */
export async function gpus(d: LocalDeps = {}): Promise<Gpu[]> {
  const run = d.run ?? runCommand
  const platform = d.platform ?? process.platform
  try {
    const out = await run('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'])
    const list = out.split(/\r?\n/).map((l) => l.split(',').map((x) => x.trim())).filter((p) => p[0]).map((p) => ({ name: p[0]!, memoryMB: Number(p[1]) > 0 ? Math.round(Number(p[1])) : null }))
    if (list.length) return list
  } catch { /* no NVIDIA card or driver */ }
  try {
    if (platform === 'win32') {
      const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_VideoController | ForEach-Object { $_.Name + "|" + $_.AdapterRAM }'])
      // AdapterRAM stops at 4 GB (a 32-bit field): a value at that limit means "at least 4 GB"
      return out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
        const [name, ram] = l.split('|')
        const mb = Number(ram) > 0 ? Math.round(Number(ram) / 1048576) : null
        return { name: (name ?? '').trim(), memoryMB: mb }
      }).filter((g) => g.name && !/basic display|remote display|virtual/i.test(g.name))
    }
    if (platform === 'darwin') {
      const out = await run('system_profiler', ['SPDisplaysDataType', '-json'])
      const items = (JSON.parse(out) as { SPDisplaysDataType?: { sppci_model?: string; _name?: string; spdisplays_vram?: string }[] }).SPDisplaysDataType ?? []
      return items.map((g) => ({ name: g.sppci_model ?? g._name ?? 'Graphics', memoryMB: /(\d+)\s*GB/i.test(g.spdisplays_vram ?? '') ? Number(/(\d+)\s*GB/i.exec(g.spdisplays_vram!)![1]) * 1024 : null }))
    }
  } catch { /* the system could not say */ }
  return []
}

/** the verdict from memory and graphics memory */
export function verdictOf(memoryGB: number, list: Gpu[], appleSilicon: boolean): Pick<DeviceCheck, 'verdict' | 'say'> {
  const vram = Math.max(0, ...list.map((g) => g.memoryMB ?? 0)) / 1024
  if (vram >= 8 || (appleSilicon && memoryGB >= 16)) return { verdict: 'good', say: 'This device can run local models of about 7 to 8 billion parameters at a good speed.' }
  if (vram >= 4 || memoryGB >= 16) return { verdict: 'ok', say: 'This device can run small local models (about 3 to 4 billion parameters). Larger ones will be slow.' }
  if (memoryGB >= 8) return { verdict: 'slow', say: 'This device can run only very small local models (1 to 3 billion parameters), slowly.' }
  return { verdict: 'no', say: 'This device has too little memory to run a local model well. PA Studio AI or your own key work better here.' }
}

let cached: { at: number; value: DeviceCheck } | null = null
export async function checkDevice(d: LocalDeps = {}): Promise<DeviceCheck> {
  if (cached && Date.now() - cached.at < 10 * 60_000 && !d.run) return cached.value
  const memoryGB = Math.round(((d.totalmem ?? os.totalmem)() / 1073741824) * 10) / 10
  const list = await gpus(d)
  const platform = d.platform ?? process.platform
  const value: DeviceCheck = { memoryGB, cpus: (d.cpus ?? (() => os.cpus().length))(), platform, gpus: list, ...verdictOf(memoryGB, list, platform === 'darwin' && (d.arch ?? process.arch) === 'arm64') }
  if (!d.run) cached = { at: Date.now(), value }
  return value
}

async function getJson(f: typeof fetch, url: string): Promise<unknown> {
  const res = await f(url, { headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) })
  if (!res.ok) throw new Error(String(res.status))
  return res.json()
}

/** the local inference apps that answer on their usual ports, with their models */
export async function findLocalServers(d: LocalDeps = {}): Promise<LocalServer[]> {
  const f = d.fetchImpl ?? fetch
  const found = await Promise.all(LOCAL_APPS.map(async (a): Promise<LocalServer | null> => {
    const base = `http://127.0.0.1:${a.port}`
    try {
      if (a.ollama) {
        const data = await getJson(f, `${base}/api/tags`) as { models?: { name?: unknown }[] }
        if (!Array.isArray(data?.models)) return null
        return { app: a.app, baseUrl: `${base}/v1`, models: data.models.map((m) => m.name).filter((n): n is string => typeof n === 'string').slice(0, 200) }
      }
      const data = await getJson(f, `${base}/v1/models`) as { data?: { id?: unknown; owned_by?: unknown }[] }
      if (!Array.isArray(data?.data)) return null
      const app = a.port === 8080 && !data.data.some((m) => m.owned_by === 'llamacpp') ? 'A local AI server' : a.app
      return { app, baseUrl: `${base}/v1`, models: data.data.map((m) => m.id).filter((n): n is string => typeof n === 'string').slice(0, 200) }
    } catch {
      return null
    }
  }))
  return found.filter((x): x is LocalServer => x !== null)
}
