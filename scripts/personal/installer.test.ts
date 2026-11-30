/**
 * scripts/personal/installer.mjs: the Inno Setup script installs as the program's own install does (per user, the
 * fixed folder, the same Installed-apps entry), and the command writes it for a released folder. Compiling it needs
 * Inno Setup 6, which the owner installs on the release PC; this test does not compile.
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { innoScript } from './installer.mjs'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-installer-'))
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

describe('installer.mjs', () => {
  const folder = path.join(tmp, 'PA Studio')
  fs.mkdirSync(path.join(folder, 'resources', 'app', 'desktop'), { recursive: true })
  fs.writeFileSync(path.join(folder, 'PA Studio.exe'), 'x')
  fs.writeFileSync(path.join(folder, 'resources', 'app', 'desktop', 'pa-studio.ico'), 'x')

  it('installs per user into the fixed folder, with the program\'s own uninstall entry', () => {
    const s = innoScript({ folder, version: '1.2.3', outDir: tmp })
    for (const line of [
      'PrivilegesRequired=lowest',
      'DefaultDirName={localappdata}\\Programs\\Appbuilder Personal\\app',
      'Uninstallable=no',
      'CreateUninstallRegKey=no',
      'AppVersion=1.2.3',
      'VersionInfoVersion=1.2.3.0',
      'OutputBaseFilename=pa-studio-1.2.3-setup',
      `Source: "${path.join(folder, '*')}"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs`,
      'Root: HKCU; Subkey: "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\AppbuilderPersonal"; ValueType: string; ValueName: "UninstallString"; ValueData: """{app}\\PA Studio.exe"" --uninstall"',
      'Root: HKCU; Subkey: "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\AppbuilderPersonal"; ValueType: string; ValueName: "DisplayName"; ValueData: "Pothipath PA Studio"',
      'Root: HKCU; Subkey: "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\AppbuilderPersonal"; ValueType: dword; ValueName: "NoModify"; ValueData: "1"',
      'Name: "{userprograms}\\PA Studio"; Filename: "{app}\\PA Studio.exe"; WorkingDir: "{app}"; IconFilename: "{app}\\resources\\app\\desktop\\pa-studio.ico"; Comment: "PA Studio"',
      'Type: files; Name: "{userdesktop}\\Appbuilder Personal.lnk"',
    ]) expect(s.split('\r\n')).toContain(line)
    expect(s).toMatch(/^AppId=\{\{[0-9A-F-]{36}\}$/m)
    expect(s).toContain("Prev := App + '.previous';")
    expect(s).not.toContain('SignTool=')
    expect(innoScript({ folder, version: '1.2.3', outDir: tmp, signed: true })).toContain('SignTool=pastudio')
    expect(() => innoScript({ folder, version: '1.2', outDir: tmp })).toThrow()
  })

  it('writes the script for a released folder and refuses one that is not signed', () => {
    const cli = path.join(import.meta.dirname, 'installer.mjs')
    const run = () => spawnSync(process.execPath, [cli, '--folder', folder, '--out', path.join(tmp, 'out'), '--iss-only'], { encoding: 'utf8' })
    expect(run().status).not.toBe(0)
    fs.writeFileSync(path.join(folder, 'release.json'), JSON.stringify({ version: '1.2.3' }))
    fs.writeFileSync(path.join(folder, 'SHA256SUMS'), '')
    const r = run()
    expect(r.stderr).toBe('')
    expect(r.status).toBe(0)
    expect(fs.readFileSync(path.join(tmp, 'out', 'pa-studio-1.2.3.iss'), 'utf8')).toContain('AppVersion=1.2.3')
  })
})
