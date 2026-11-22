/**
 * desktop/install.mjs (D91): where the installed copy lives, copying it into place, and the real PowerShell swap of
 * the program folders on throw-away folders (Windows only). The "program" started at the end is a copy of Windows'
 * whoami.exe, which prints a name and ends.
 */
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { EXE_NAME, appDir, copyIntoPlace, folderVersion, installRoot, previousDir, programExe, psQuote, runsInstalled, swapScript, uninstallEntry, uninstallScript } from './install.mjs'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-install-'))
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))
const win = process.platform === 'win32'
const whoami = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'whoami.exe')

function folder(dir: string, version: string): string {
  fs.mkdirSync(path.join(dir, 'resources'), { recursive: true })
  fs.copyFileSync(whoami, path.join(dir, EXE_NAME))
  fs.writeFileSync(path.join(dir, 'release.json'), JSON.stringify({ name: 'appbuilder-personal', version }))
  fs.writeFileSync(path.join(dir, 'resources', 'marker.txt'), version)
  return dir
}

/** runs a script like the shell does, and waits for it to end */
function runScript(script: string): void {
  const file = path.join(tmp, `s-${Date.now()}.ps1`)
  fs.writeFileSync(file, script)
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file], { encoding: 'utf8', timeout: 120_000, windowsHide: true })
  if (r.status !== 0) throw new Error(r.stdout + r.stderr)
}

describe('installing and updating Appbuilder Personal on Windows', () => {
  it('the place: per user, under LOCALAPPDATA; the installed program is recognised', () => {
    expect(installRoot({ LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' })).toBe(path.join('C:\\Users\\a\\AppData\\Local', 'Programs', 'Appbuilder Personal'))
    expect(installRoot({ APPBUILDER_INSTALL_ROOT: tmp })).toBe(path.resolve(tmp))
    expect(runsInstalled(path.join(tmp, 'APP'), tmp)).toBe(win) // the same folder in another case on Windows
    expect(runsInstalled(path.join(tmp, 'Downloads', 'Appbuilder Personal'), tmp)).toBe(false)
    expect(psQuote("C:\\it's here")).toBe("'C:\\it''s here'")
    expect(uninstallEntry({ root: tmp, version: '1.0.0' })).toMatchObject({ DisplayName: 'Pothipath PA Studio', DisplayVersion: '1.0.0', UninstallString: `"${path.join(tmp, 'app', EXE_NAME)}" --uninstall`, NoModify: 1 })
  })

  it('copying into place: the first time, and again (the one before goes to app.previous)', async () => {
    const root = path.join(tmp, 'root-copy')
    const exe = await copyIntoPlace(folder(path.join(tmp, 'dl-1'), '1.0.0'), root)
    expect([exe, folderVersion(appDir(root))]).toEqual([path.join(root, 'app', EXE_NAME), '1.0.0'])
    await copyIntoPlace(folder(path.join(tmp, 'dl-2'), '1.1.0'), root)
    expect([folderVersion(appDir(root)), folderVersion(previousDir(root))]).toEqual(['1.1.0', '1.0.0'])
    expect(fs.existsSync(path.join(root, 'app.installing'))).toBe(false)
  })

  it.skipIf(!win)('the swap: waits for the program to end, puts the new version in place, keeps the one before, starts the new one', () => {
    const root = path.join(tmp, 'root-swap')
    folder(appDir(root), '1.0.0')
    const staged = folder(path.join(root, 'updates', 'staged'), '1.1.0')
    fs.mkdirSync(previousDir(root))
    fs.writeFileSync(path.join(previousDir(root), 'old.txt'), 'an older one')
    // "the program": a process that ends after a moment
    const running = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 1500)'], { stdio: 'ignore' })
    const log = path.join(root, 'updates', 'update.log')
    const started = Date.now()
    runScript(swapScript({ root, staged, pid: running.pid!, log }))
    expect(Date.now() - started).toBeGreaterThanOrEqual(1000)
    expect(folderVersion(appDir(root))).toBe('1.1.0')
    expect(folderVersion(previousDir(root))).toBe('1.0.0')
    expect(fs.existsSync(staged)).toBe(false)
    expect(fs.readFileSync(log, 'utf8')).toMatch(/installed/)
  }, 60_000)

  it.skipIf(!win)('the swap moves from the program file name before the rename to the new one, and starts the new one', () => {
    const root = path.join(tmp, 'root-rename')
    folder(appDir(root), '1.0.0')
    fs.renameSync(path.join(appDir(root), EXE_NAME), path.join(appDir(root), 'Appbuilder Personal.exe'))
    expect(programExe(appDir(root))).toBe(path.join(appDir(root), 'Appbuilder Personal.exe'))
    const staged = folder(path.join(root, 'updates', 'staged'), '1.1.0')
    const log = path.join(root, 'update.log')
    runScript(swapScript({ root, staged, pid: 999999, log }))
    expect(programExe(appDir(root))).toBe(path.join(appDir(root), 'PA Studio.exe'))
    expect(fs.readFileSync(log, 'utf8')).toMatch(/installed/)
    expect(fs.readFileSync(log, 'utf8')).not.toMatch(/no program file/)
  }, 60_000)

  it.skipIf(!win)('a swap that cannot move the new version in puts the old one back and starts that', () => {
    const root = path.join(tmp, 'root-fail')
    folder(appDir(root), '1.0.0')
    const log = path.join(root, 'update.log')
    // the staged folder does not exist: the move fails after the program was moved aside
    runScript(swapScript({ root, staged: path.join(root, 'updates', 'nothing-here'), pid: 999999, log }))
    expect(folderVersion(appDir(root))).toBe('1.0.0')
    expect(fs.existsSync(previousDir(root))).toBe(false)
    expect(fs.readFileSync(log, 'utf8')).toMatch(/failed; the version before stays/)
  }, 60_000)

  it.skipIf(!win)('uninstall removes the program folder once the program has ended', () => {
    const root = path.join(tmp, 'root-uninstall')
    folder(appDir(root), '1.0.0')
    runScript(uninstallScript({ root, pid: 999999 }))
    expect(fs.existsSync(root)).toBe(false)
  })
})
