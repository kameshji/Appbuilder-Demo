/**
 * Appbuilder Personal on Windows: installed for one Windows user, updated by swapping program folders (decision D91).
 * No administrator rights, no installer program: the downloaded folder installs itself at its first start.
 *
 *   <root> = %LOCALAPPDATA%\Programs\Appbuilder Personal  (APPBUILDER_INSTALL_ROOT in tests)
 *     app\             the program in use; the Start menu and desktop shortcuts point at app\Appbuilder Personal.exe
 *     app.previous\    the program before the last update (to go back by hand; replaced at the next update)
 *     updates\         downloads and the checked new version (updates\staged), written by the server
 *
 * An update: the server has checked updates\staged (personal/updates.ts). The shell writes a small PowerShell script,
 * starts it hidden and quits; the script waits until the program has ended, moves app to app.previous and staged to
 * app, and starts the new program. When a move fails it puts the old program back and starts that. Nothing here
 * touches the user's data (the user-data folder of Electron), which is not inside <root>.
 */
import fs from 'node:fs'
import path from 'node:path'

export const PRODUCT_NAME = 'Appbuilder Personal'
export const EXE_NAME = 'Appbuilder Personal.exe'
/** the key of the entry in Windows' list of installed programs (per user) */
export const UNINSTALL_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\AppbuilderPersonal'

export function installRoot(env = process.env) {
  if (env.APPBUILDER_INSTALL_ROOT) return path.resolve(env.APPBUILDER_INSTALL_ROOT)
  const local = env.LOCALAPPDATA || path.join(env.USERPROFILE || '', 'AppData', 'Local')
  return path.join(local, 'Programs', PRODUCT_NAME)
}
export const appDir = (root) => path.join(root, 'app')
export const previousDir = (root) => path.join(root, 'app.previous')
export const updatesDir = (root) => path.join(root, 'updates')

const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
/** is the program running from the installed place? */
export const runsInstalled = (exeDir, root) => same(exeDir, appDir(root))

/** a PowerShell string literal */
export const psQuote = (s) => `'${String(s).replace(/'/g, "''")}'`

/** the version of a program folder (release.json), or null */
export function folderVersion(dir) {
  try {
    const r = JSON.parse(fs.readFileSync(path.join(dir, 'release.json'), 'utf8'))
    return typeof r.version === 'string' ? r.version : null
  } catch {
    return null
  }
}

/**
 * Copies the program folder `from` into <root>\app (the previous one goes to app.previous). Returns the installed
 * exe. Throws when the installed program is in use (its files are locked).
 */
export async function copyIntoPlace(from, root) {
  fs.mkdirSync(root, { recursive: true })
  const target = appDir(root)
  const incoming = path.join(root, 'app.installing')
  fs.rmSync(incoming, { recursive: true, force: true })
  await fs.promises.cp(from, incoming, { recursive: true, verbatimSymlinks: true })
  if (fs.existsSync(target)) {
    fs.rmSync(previousDir(root), { recursive: true, force: true })
    fs.renameSync(target, previousDir(root))
  }
  fs.renameSync(incoming, target)
  return path.join(target, EXE_NAME)
}

/** the update script: wait for the program, swap the folders, start the new one (or the old one when that failed) */
export function swapScript({ root, staged, pid, log }) {
  const app = appDir(root)
  const prev = previousDir(root)
  return [
    '$ErrorActionPreference = "Stop"',
    `$app = ${psQuote(app)}; $prev = ${psQuote(prev)}; $staged = ${psQuote(staged)}; $log = ${psQuote(log)}`,
    'function Say($m) { Add-Content -LiteralPath $log -Value ((Get-Date -Format o) + " " + $m) }',
    'function Retry($what) { for ($i = 0; $i -lt 20; $i++) { try { & $what; return } catch { Start-Sleep -Milliseconds 500 } }; & $what }',
    `try { Wait-Process -Id ${Number(pid)} -Timeout 120 -ErrorAction SilentlyContinue } catch { }`,
    // the program's server and database run from the program folder too: wait until none of them is left (60 s at most)
    'for ($i = 0; $i -lt 120; $i++) { $left = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($app + "\\", [StringComparison]::OrdinalIgnoreCase) }); if ($left.Count -eq 0) { break }; Start-Sleep -Milliseconds 500 }',
    'Set-Location -LiteralPath ([IO.Path]::GetTempPath())',
    'Say "the program has ended; installing the update"',
    'try {',
    '  if (Test-Path -LiteralPath $prev) { Retry { Remove-Item -LiteralPath $prev -Recurse -Force } }',
    '  Retry { Move-Item -LiteralPath $app -Destination $prev }',
    '  try { Retry { Move-Item -LiteralPath $staged -Destination $app } } catch { Say ("the new version could not be moved in: " + $_); Retry { Move-Item -LiteralPath $prev -Destination $app }; throw }',
    '  Say "installed"',
    '} catch { Say ("the update failed; the version before stays: " + $_) }',
    `Start-Process -FilePath (Join-Path $app ${psQuote(EXE_NAME)})`,
    '',
  ].join('\r\n')
}

/** the uninstall script: wait for the program, then remove the program folder (the user's data stays) */
export function uninstallScript({ root, pid }) {
  return [
    `try { Wait-Process -Id ${Number(pid)} -Timeout 120 -ErrorAction SilentlyContinue } catch { }`,
    `for ($i = 0; $i -lt 20; $i++) { try { Remove-Item -LiteralPath ${psQuote(root)} -Recurse -Force -ErrorAction Stop; break } catch { Start-Sleep -Milliseconds 500 } }`,
    '',
  ].join('\r\n')
}

/** the values of the entry in Windows' list of installed programs */
export function uninstallEntry({ root, version }) {
  const exe = path.join(appDir(root), EXE_NAME)
  return {
    DisplayName: PRODUCT_NAME, DisplayVersion: version || '', Publisher: PRODUCT_NAME, InstallLocation: root,
    DisplayIcon: exe, UninstallString: `"${exe}" --uninstall`, NoModify: 1, NoRepair: 1,
  }
}
