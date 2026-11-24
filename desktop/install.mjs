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

/** the name people see (window, shortcuts, dialogs) */
export const PRODUCT_NAME = 'PA Studio'
/** Windows' list of installed programs */
export const DISPLAY_NAME = 'Pothipath PA Studio'
export const PUBLISHER = 'Pothipath Studio'
/** the program file of this version */
export const EXE_NAME = 'PA Studio.exe'
/**
 * Program files of earlier versions (the product was called Appbuilder Personal up to 1.0.0). An update or an install
 * starts whichever of these the program folder holds, so a version with another file name can follow.
 */
export const EXE_NAMES = [EXE_NAME, 'Appbuilder Personal.exe']
/** shortcuts made by earlier versions, removed when this one installs */
export const OLD_SHORTCUT_NAMES = ['Appbuilder Personal.lnk']
/**
 * The install folder keeps its first name on purpose: renaming it would move every installed copy. People do not see
 * it; the shortcuts and Windows' list show PRODUCT_NAME and DISPLAY_NAME.
 */
export const ROOT_FOLDER = 'Appbuilder Personal'
/** the key of the entry in Windows' list of installed programs (per user) */
export const UNINSTALL_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\AppbuilderPersonal'

export function installRoot(env = process.env) {
  if (env.APPBUILDER_INSTALL_ROOT) return path.resolve(env.APPBUILDER_INSTALL_ROOT)
  const local = env.LOCALAPPDATA || path.join(env.USERPROFILE || '', 'AppData', 'Local')
  return path.join(local, 'Programs', ROOT_FOLDER)
}
export const appDir = (root) => path.join(root, 'app')
export const previousDir = (root) => path.join(root, 'app.previous')
export const updatesDir = (root) => path.join(root, 'updates')

const same = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
/** is the program running from the installed place? */
export const runsInstalled = (exeDir, root) => same(exeDir, appDir(root))

/** a PowerShell string literal */
export const psQuote = (s) => `'${String(s).replace(/'/g, "''")}'`

/** the program file in a program folder (this version's name, or an earlier one), or null */
export function programExe(dir) {
  for (const name of EXE_NAMES) if (fs.existsSync(path.join(dir, name))) return path.join(dir, name)
  return null
}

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
  const exe = programExe(target)
  if (!exe) throw new Error(`No program file (${EXE_NAMES.join(' or ')}) in ${from}.`)
  return exe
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
    // whichever program file the folder in place holds: the new version may have another name than the one before
    `$exe = @(${EXE_NAMES.map(psQuote).join(', ')}) | ForEach-Object { Join-Path $app $_ } | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1`,
    'if ($exe) { Start-Process -FilePath $exe } else { Say "no program file to start" }',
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

/**
 * The PA Studio icon for a program file: resources/app/desktop/pa-studio.ico next to it (the program file itself still
 * carries Electron's icon), or the program file when the icon is not there (an older version).
 */
export function iconFor(exe) {
  const ico = path.join(path.dirname(exe), 'resources', 'app', 'desktop', 'pa-studio.ico')
  return fs.existsSync(ico) ? ico : exe
}

/** the values of the entry in Windows' list of installed programs */
export function uninstallEntry({ root, version }) {
  const exe = programExe(appDir(root)) ?? path.join(appDir(root), EXE_NAME)
  return {
    DisplayName: DISPLAY_NAME, DisplayVersion: version || '', Publisher: PUBLISHER, InstallLocation: root,
    DisplayIcon: iconFor(exe), UninstallString: `"${exe}" --uninstall`, NoModify: 1, NoRepair: 1,
  }
}
