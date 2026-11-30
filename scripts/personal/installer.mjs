#!/usr/bin/env node
/**
 * PA Studio: build a Setup.exe with Inno Setup 6 (free, https://jrsoftware.org/isinfo.php) from a released program
 * folder (docs/plan/install-signing.md). Run by the OWNER after scripts/personal/release.mjs, on the release PC.
 *
 *   node scripts/personal/installer.mjs [--folder "release-personal/PA Studio"] [--out release-personal/updates]
 *        [--iscc <ISCC.exe>] [--sign "<sign command, $f is the file>"] [--iss-only]
 *
 * Writes pa-studio-<version>.iss into --out and, unless --iss-only, compiles it to pa-studio-<version>-setup.exe.
 * The Setup.exe installs as the program's own install does (desktop/install.mjs): for this Windows user, no
 * administrator rights, into %LOCALAPPDATA%\Programs\Appbuilder Personal\app (the copy there before goes to
 * app.previous), the Start menu and desktop shortcuts, and the entry in Installed apps whose uninstall runs
 * "PA Studio.exe --uninstall". So the program's signed updates keep working after it, and Inno Setup leaves no
 * uninstaller of its own.
 *
 * --sign: once the owner has a code-signing certificate, the command that signs one file, for example
 *   --sign "signtool sign /fd sha256 /tr http://time.certum.pl /td sha256 /n \"Pothipath Studio\" $f"
 * Inno Setup runs it on the Setup.exe. The certificate itself never goes into the project.
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { DISPLAY_NAME, EXE_NAME, OLD_SHORTCUT_NAMES, PRODUCT_NAME, PUBLISHER, ROOT_FOLDER } from '../../desktop/install.mjs'

/** fixed for good: Windows and Inno Setup know the product by it */
export const APP_ID = '{8E3B0C4A-5D2F-4B7E-9A61-3C2D7F0E9B14}'
const UNINSTALL_SUBKEY = 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\AppbuilderPersonal'

/** an Inno Setup quoted value: double quotes doubled */
const q = (s) => `"${String(s).replace(/"/g, '""')}"`
/** a Pascal string literal */
const pas = (s) => `'${String(s).replace(/'/g, "''")}'`

/** the Inno Setup script for a program folder */
export function innoScript({ folder, version, outDir, signed = false }) {
  if (!/^\d{1,4}\.\d{1,4}\.\d{1,4}(-[0-9A-Za-z.-]{1,30})?$/.test(version)) throw new Error(`"${version}" is not a version.`)
  const icon = path.join(folder, 'resources', 'app', 'desktop', 'pa-studio.ico')
  const appDir = `{localappdata}\\Programs\\${ROOT_FOLDER}\\app`
  const exe = `{app}\\${EXE_NAME}`
  const iconRef = fs.existsSync(icon) ? '{app}\\resources\\app\\desktop\\pa-studio.ico' : exe
  const reg = (name, type, value) => `Root: HKCU; Subkey: ${q(UNINSTALL_SUBKEY)}; ValueType: ${type}; ValueName: ${q(name)}; ValueData: ${q(value)}`
  return [
    '; made by scripts/personal/installer.mjs: do not edit, make it again',
    '[Setup]',
    `AppId=${APP_ID.replace('{', '{{')}`,
    `AppName=${PRODUCT_NAME}`,
    `AppVersion=${version}`,
    `AppVerName=${PRODUCT_NAME} ${version}`,
    `AppPublisher=${PUBLISHER}`,
    `VersionInfoVersion=${version.split('-')[0]}.0`,
    `VersionInfoProductName=${PRODUCT_NAME}`,
    `VersionInfoCompany=${PUBLISHER}`,
    `DefaultDirName=${appDir}`,
    'DisableDirPage=yes',
    'DisableProgramGroupPage=yes',
    'DisableReadyPage=yes',
    'PrivilegesRequired=lowest',
    'ArchitecturesAllowed=x64compatible',
    'ArchitecturesInstallIn64BitMode=x64compatible',
    'MinVersion=10.0',
    // the program's own entry in Installed apps (below) removes it; Inno Setup keeps no uninstaller
    'Uninstallable=no',
    'CreateUninstallRegKey=no',
    'CloseApplications=yes',
    'RestartApplications=no',
    'Compression=lzma2',
    'SolidCompression=yes',
    'LZMAUseSeparateProcess=yes',
    'WizardStyle=modern',
    `OutputDir=${outDir}`,
    `OutputBaseFilename=pa-studio-${version}-setup`,
    ...(fs.existsSync(icon) ? [`SetupIconFile=${icon}`] : []),
    ...(signed ? ['SignTool=pastudio', 'SignToolRetryCount=3'] : []),
    '',
    '[Files]',
    `Source: ${q(path.join(folder, '*'))}; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs`,
    '',
    '[InstallDelete]',
    ...OLD_SHORTCUT_NAMES.flatMap((n) => [`Type: files; Name: ${q(`{userprograms}\\${n}`)}`, `Type: files; Name: ${q(`{userdesktop}\\${n}`)}`]),
    '',
    '[Icons]',
    `Name: ${q(`{userprograms}\\${PRODUCT_NAME}`)}; Filename: ${q(exe)}; WorkingDir: "{app}"; IconFilename: ${q(iconRef)}; Comment: ${q(PRODUCT_NAME)}`,
    `Name: ${q(`{userdesktop}\\${PRODUCT_NAME}`)}; Filename: ${q(exe)}; WorkingDir: "{app}"; IconFilename: ${q(iconRef)}; Comment: ${q(PRODUCT_NAME)}`,
    '',
    '[Registry]',
    // as desktop/install.mjs uninstallEntry
    `Root: HKCU; Subkey: ${q(UNINSTALL_SUBKEY)}; Flags: uninsdeletekey`,
    reg('DisplayName', 'string', DISPLAY_NAME),
    reg('DisplayVersion', 'string', version),
    reg('Publisher', 'string', PUBLISHER),
    reg('InstallLocation', 'string', `{localappdata}\\Programs\\${ROOT_FOLDER}`),
    reg('DisplayIcon', 'string', iconRef),
    reg('UninstallString', 'string', `"${exe}" --uninstall`),
    reg('NoModify', 'dword', 1),
    reg('NoRepair', 'dword', 1),
    '',
    '[Run]',
    `Filename: ${q(exe)}; WorkingDir: "{app}"; Description: ${q(`Start ${PRODUCT_NAME}`)}; Flags: nowait postinstall skipifsilent`,
    '',
    '[Code]',
    '// the copy there before goes to app.previous, as an update does (desktop/install.mjs); only in the fixed place',
    'procedure CurStepChanged(CurStep: TSetupStep);',
    'var App, Prev, Want: String;',
    'begin',
    '  if CurStep <> ssInstall then exit;',
    '  App := ExpandConstant(\'{app}\');',
    `  Want := ExpandConstant(${pas(appDir)});`,
    '  if CompareText(RemoveBackslashUnlessRoot(App), RemoveBackslashUnlessRoot(Want)) <> 0 then',
    `    RaiseException(${pas(`${PRODUCT_NAME} installs only into its own folder: `)} + Want);`,
    '  Prev := App + \'.previous\';',
    '  if DirExists(App) then begin',
    '    if DirExists(Prev) then DelTree(Prev, True, True, True);',
    '    if not RenameFile(App, Prev) then',
    `      RaiseException(${pas(`The installed ${PRODUCT_NAME} is in use. Close it and run Setup again.`)});`,
    '  end;',
    'end;',
    '',
  ].join('\r\n')
}

function main() {
  const root = path.resolve(import.meta.dirname, '..', '..')
  const args = process.argv.slice(2)
  const opt = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined }
  const has = (n) => args.includes(`--${n}`)
  const die = (m) => { console.error(`ERROR: ${m}`); process.exit(1) }

  const folder = path.resolve(opt('folder') ?? path.join(root, 'release-personal', 'PA Studio'))
  const outDir = path.resolve(opt('out') ?? path.join(root, 'release-personal', 'updates'))
  if (!fs.existsSync(path.join(folder, EXE_NAME))) die(`${folder} holds no ${EXE_NAME}: package it first (scripts/personal/package.mjs).`)
  let version
  try { version = JSON.parse(fs.readFileSync(path.join(folder, 'release.json'), 'utf8')).version } catch { /* below */ }
  if (!version) die(`${folder} has no release.json: make the release first (scripts/personal/release.mjs), so the folder is signed.`)
  if (!fs.existsSync(path.join(folder, 'SHA256SUMS'))) die(`${folder} is not signed: make the release first (scripts/personal/release.mjs).`)

  const sign = opt('sign')
  fs.mkdirSync(outDir, { recursive: true })
  const iss = path.join(outDir, `pa-studio-${version}.iss`)
  fs.writeFileSync(iss, '\ufeff' + innoScript({ folder, version, outDir, signed: Boolean(sign) }))
  console.log(`Wrote ${iss}`)
  if (has('iss-only')) return

  const candidates = [opt('iscc'), process.env.INNO_ISCC,
    path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Inno Setup 6', 'ISCC.exe'),
    path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Inno Setup 6', 'ISCC.exe'),
    path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Inno Setup 6', 'ISCC.exe')].filter(Boolean)
  const iscc = candidates.find((c) => fs.existsSync(c))
  if (!iscc) die('Inno Setup 6 is not installed (ISCC.exe not found). Install it from https://jrsoftware.org/isinfo.php, or pass --iscc <path>.')
  console.log('Compiling the Setup.exe: this takes several minutes ...')
  const r = spawnSync(iscc, ['/Qp', ...(sign ? [`/Spastudio=${sign}`] : []), iss], { stdio: 'inherit', windowsHide: true })
  if (r.status !== 0) die(`ISCC ended with ${r.status}.`)
  const exe = path.join(outDir, `pa-studio-${version}-setup.exe`)
  console.log(`Built ${exe} (${Math.round(fs.statSync(exe).size / 1048576)} MB)${sign ? ', signed' : ', NOT signed: Windows shows SmartScreen for it'}`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main()
