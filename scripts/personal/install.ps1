# PA Studio: install or update for this Windows user, in one line (docs/plan/install-signing.md):
#
#   irm https://cloud.pothipath.com/updates/personal/install.ps1 | iex
#
# 1. Downloads latest.json and checks its Ed25519 signature against the release keys below (the same keys as
#    scripts/release/release-keys.json; a test keeps them equal), and that it is for this product and platform.
# 2. Downloads the ZIP it names and checks its size and SHA-256.
# 3. Unpacks it into %LOCALAPPDATA%\Programs\Appbuilder Personal\app (the copy there before goes to app.previous), as
#    the program's own install does (desktop/install.mjs), makes the Start menu and desktop shortcuts and the entry in
#    Windows' Installed apps, and starts PA Studio.
# No administrator rights. The user's data (%APPDATA%\Appbuilder Personal) is not touched.
#
# For tests only (a person running the line above has none of these set):
#   PA_STUDIO_UPDATE_BASE   where latest.json and the ZIP are (default https://cloud.pothipath.com/updates/personal)
#   PA_STUDIO_INSTALL_ROOT  the install folder (default %LOCALAPPDATA%\Programs\Appbuilder Personal)
#   PA_STUDIO_SHORTCUT_DIR  one folder for the shortcut instead of the Start menu and the desktop
#   PA_STUDIO_NO_REGISTRY=1 leave Installed apps alone;  PA_STUDIO_NO_START=1 do not start the program

& {
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# BEGIN RELEASE KEYS (scripts/release/release-keys.json)
$TrustedKeys = @(
  @{ id = '39ddb5b65b3dccfb'; publicKey = 'MCowBQYDK2VwAyEAckLi1iKdPyRx4SH1wGszfKi80Zs8tpntNNqb6soaltM=' }
)
# END RELEASE KEYS

$Product = 'appbuilder-personal'
$Platform = 'win32-x64'
$ProductName = 'PA Studio'
$ExeNames = @('PA Studio.exe', 'Appbuilder Personal.exe')
$UninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\AppbuilderPersonal'

function Say($m) { Write-Host $m }
function Fail($m) { throw "PA Studio was not installed: $m" }

$base = if ($env:PA_STUDIO_UPDATE_BASE) { $env:PA_STUDIO_UPDATE_BASE.TrimEnd('/') } else { 'https://cloud.pothipath.com/updates/personal' }
if ($base -notmatch '^https://' -and $base -notmatch '^http://(127\.0\.0\.1|localhost)(:\d+)?/') { Fail "the download address must be https: $base" }
$root = if ($env:PA_STUDIO_INSTALL_ROOT) { [IO.Path]::GetFullPath($env:PA_STUDIO_INSTALL_ROOT) } else { Join-Path $env:LOCALAPPDATA 'Programs\Appbuilder Personal' }
if ([Environment]::Is64BitOperatingSystem -eq $false) { Fail 'PA Studio needs 64-bit Windows.' }
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

# ------------------------------------------------------------------ Ed25519 (RFC 8032) verification
# Windows PowerShell 5.1 (.NET Framework) has no Ed25519; this is the plain verification equation, compiled once.
if (-not ('PaStudioEd25519' -as [type])) {
  Add-Type -ReferencedAssemblies System.Numerics -TypeDefinition @'
using System;
using System.Numerics;
using System.Security.Cryptography;
public static class PaStudioEd25519 {
  static readonly BigInteger P = BigInteger.Pow(2, 255) - 19;
  static readonly BigInteger L = BigInteger.Pow(2, 252) + BigInteger.Parse("27742317777372353535851937790883648493");
  static readonly BigInteger D = Mod(-121665 * Inv(121666));
  static readonly BigInteger I = BigInteger.ModPow(2, (P - 1) / 4, P);
  static BigInteger Mod(BigInteger a) { a %= P; return a.Sign < 0 ? a + P : a; }
  static BigInteger Inv(BigInteger a) { return BigInteger.ModPow(Mod(a), P - 2, P); }
  static BigInteger LE(byte[] b, int off, int len) {
    var t = new byte[len + 1]; Array.Copy(b, off, t, 0, len); return new BigInteger(t);
  }
  // points in extended coordinates X, Y, Z, T
  static BigInteger[] Add(BigInteger[] p, BigInteger[] q) {
    BigInteger a = Mod((p[1] - p[0]) * (q[1] - q[0])), b = Mod((p[1] + p[0]) * (q[1] + q[0]));
    BigInteger c = Mod(2 * D * p[3] * q[3]), d = Mod(2 * p[2] * q[2]);
    BigInteger e = b - a, f = d - c, g = d + c, h = b + a;
    return new[] { Mod(e * f), Mod(g * h), Mod(f * g), Mod(e * h) };
  }
  static BigInteger[] Mul(BigInteger s, BigInteger[] p) {
    var r = new[] { BigInteger.Zero, BigInteger.One, BigInteger.One, BigInteger.Zero };
    while (s.Sign > 0) { if (!s.IsEven) r = Add(r, p); p = Add(p, p); s >>= 1; }
    return r;
  }
  static BigInteger[] Decode(byte[] b, int off) {
    var t = new byte[33]; Array.Copy(b, off, t, 0, 32);
    int sign = t[31] >> 7; t[31] &= 0x7f;
    var y = new BigInteger(t);
    if (y >= P) return null;
    var y2 = y * y;
    var x2 = Mod((y2 - 1) * Inv(D * y2 + 1));
    var x = BigInteger.ModPow(x2, (P + 3) / 8, P);
    if (Mod(x * x - x2) != 0) x = Mod(x * I);
    if (Mod(x * x - x2) != 0) return null;
    if (x.IsZero && sign == 1) return null;
    if ((int)(x % 2) != sign) x = P - x;
    return new[] { x, y, BigInteger.One, Mod(x * y) };
  }
  static bool Same(BigInteger[] p, BigInteger[] q) {
    return Mod(p[0] * q[2] - q[0] * p[2]) == 0 && Mod(p[1] * q[2] - q[1] * p[2]) == 0;
  }
  public static bool Verify(byte[] pub, byte[] msg, byte[] sig) {
    if (pub == null || sig == null || pub.Length != 32 || sig.Length != 64) return false;
    var a = Decode(pub, 0); var r = Decode(sig, 0);
    if (a == null || r == null) return false;
    var s = LE(sig, 32, 32);
    if (s >= L) return false;
    var by = Mod(4 * Inv(5));
    var bt = new byte[32]; var yb = by.ToByteArray(); Array.Copy(yb, bt, Math.Min(32, yb.Length));
    var B = Decode(bt, 0);
    byte[] h;
    using (var sha = SHA512.Create()) {
      var all = new byte[64 + msg.Length];
      Array.Copy(sig, 0, all, 0, 32); Array.Copy(pub, 0, all, 32, 32); Array.Copy(msg, 0, all, 64, msg.Length);
      h = sha.ComputeHash(all);
    }
    var k = LE(h, 0, 64) % L;
    return Same(Mul(s, B), Add(r, Mul(k, a)));
  }
}
'@
}

# ------------------------------------------------------------------ 1. the signed manifest
Say "Checking the latest version of $ProductName ..."
try { $signedText = (Invoke-WebRequest -UseBasicParsing -Uri "$base/latest.json" -Headers @{ 'Cache-Control' = 'no-cache' }).Content }
catch { Fail "the update information could not be downloaded from $base ($($_.Exception.Message))." }
if ($signedText -is [byte[]]) { $signedText = [Text.Encoding]::UTF8.GetString($signedText) }
try { $signed = $signedText | ConvertFrom-Json } catch { Fail 'the update information is not readable.' }
if ($signed.alg -ne 'ed25519' -or -not $signed.keyId -or -not $signed.manifest -or -not $signed.signature) { Fail 'the update information is not readable.' }
$key = $TrustedKeys | Where-Object { $_.id -eq $signed.keyId } | Select-Object -First 1
if (-not $key) { Fail 'the update information is signed by a key this installer does not trust.' }
$der = [Convert]::FromBase64String($key.publicKey)
$sha256 = [Security.Cryptography.SHA256]::Create()
$derId = (-join ($sha256.ComputeHash($der) | ForEach-Object { $_.ToString('x2') })).Substring(0, 16)
# an Ed25519 public key as SPKI DER: a 12-byte header, then the 32-byte key
$spki = [byte[]](0x30,0x2a,0x30,0x05,0x06,0x03,0x2b,0x65,0x70,0x03,0x21,0x00)
if ($der.Length -ne 44 -or $derId -ne $key.id -or (Compare-Object $spki $der[0..11] -SyncWindow 0)) { Fail 'a release key in this installer is damaged.' }
$pub = [byte[]]$der[12..43]
$manifestBytes = [Convert]::FromBase64String($signed.manifest)
if (-not [PaStudioEd25519]::Verify($pub, $manifestBytes, [Convert]::FromBase64String($signed.signature))) { Fail 'the signature of the update information is not valid.' }
$m = [Text.Encoding]::UTF8.GetString($manifestBytes) | ConvertFrom-Json
if ($m.v -ne 1 -or $m.product -ne $Product -or $m.platform -ne $Platform -or $m.version -notmatch '^\d{1,4}\.\d{1,4}\.\d{1,4}(-[0-9A-Za-z.-]{1,30})?$' `
  -or $m.file.name -notmatch '^[A-Za-z0-9._-]{1,120}\.zip$' -or $m.file.sha256 -notmatch '^[0-9a-f]{64}$' -or [int64]$m.file.size -le 0) {
  Fail 'the update information is for another product or not complete.'
}
Say "Version $($m.version), $([math]::Round([int64]$m.file.size / 1MB)) MB (signed by release key $($key.id))."

# ------------------------------------------------------------------ 2. the ZIP
$work = Join-Path ([IO.Path]::GetTempPath()) ("pa-studio-install-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Path $work | Out-Null
try {
  $zip = Join-Path $work $m.file.name
  Say 'Downloading ... (this takes a few minutes)'
  try { Invoke-WebRequest -UseBasicParsing -Uri "$base/$($m.file.name)" -OutFile $zip } catch { Fail "the download broke off ($($_.Exception.Message)). Run the line again." }
  if ((Get-Item -LiteralPath $zip).Length -ne [int64]$m.file.size) { Fail 'the download is not complete. Run the line again.' }
  if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant() -ne $m.file.sha256) { Fail 'the download is not the file that was signed (SHA-256 differs).' }
  Say 'The download is complete and matches the signed release.'

  # ---------------------------------------------------------------- 3. install
  $app = Join-Path $root 'app'
  $prev = Join-Path $root 'app.previous'
  $incoming = Join-Path $root 'app.installing'
  $running = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($app + '\', [StringComparison]::OrdinalIgnoreCase) })
  if ($running.Count) { Fail "$ProductName is open. Close it (also in the notification area) and run the line again." }
  New-Item -ItemType Directory -Force -Path $root | Out-Null
  if (Test-Path -LiteralPath $incoming) { Remove-Item -LiteralPath $incoming -Recurse -Force }
  Say "Installing into $app ..."
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [IO.Compression.ZipFile]::ExtractToDirectory($zip, $incoming)
  $exeName = $ExeNames | Where-Object { Test-Path -LiteralPath (Join-Path $incoming $_) } | Select-Object -First 1
  if (-not $exeName) { Remove-Item -LiteralPath $incoming -Recurse -Force; Fail 'the release holds no program file.' }
  try { $folderVersion = (Get-Content -LiteralPath (Join-Path $incoming 'release.json') -Raw | ConvertFrom-Json).version } catch { $folderVersion = $null }
  if ($folderVersion -ne $m.version) { Remove-Item -LiteralPath $incoming -Recurse -Force; Fail 'the release folder is not the version the update information names.' }
  if (Test-Path -LiteralPath $app) {
    if (Test-Path -LiteralPath $prev) { Remove-Item -LiteralPath $prev -Recurse -Force }
    Move-Item -LiteralPath $app -Destination $prev
  }
  try { Move-Item -LiteralPath $incoming -Destination $app }
  catch { if (Test-Path -LiteralPath $prev) { Move-Item -LiteralPath $prev -Destination $app }; throw }
  $exe = Join-Path $app $exeName
  $ico = Join-Path $app 'resources\app\desktop\pa-studio.ico'
  $icon = if (Test-Path -LiteralPath $ico) { $ico } else { $exe }

  # shortcuts (as desktop/main.mjs): the Start menu and the desktop; ones under the product's old name go
  $shell = New-Object -ComObject WScript.Shell
  $dirs = if ($env:PA_STUDIO_SHORTCUT_DIR) { @($env:PA_STUDIO_SHORTCUT_DIR) } else { @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('Desktop')) }
  foreach ($dir in $dirs) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    Remove-Item -LiteralPath (Join-Path $dir 'Appbuilder Personal.lnk') -Force -ErrorAction SilentlyContinue
    $lnk = $shell.CreateShortcut((Join-Path $dir "$ProductName.lnk"))
    $lnk.TargetPath = $exe; $lnk.WorkingDirectory = $app; $lnk.Description = $ProductName; $lnk.IconLocation = "$icon,0"
    $lnk.Save()
  }

  # Windows' Installed apps (as desktop/install.mjs uninstallEntry): uninstall runs the program with --uninstall
  if ($env:PA_STUDIO_NO_REGISTRY -ne '1') {
    New-Item -Path $UninstallKey -Force | Out-Null
    $entry = [ordered]@{ DisplayName = 'Pothipath PA Studio'; DisplayVersion = $m.version; Publisher = 'Pothipath Studio'; InstallLocation = $root; DisplayIcon = $icon; UninstallString = "`"$exe`" --uninstall" }
    foreach ($k in $entry.Keys) { New-ItemProperty -Path $UninstallKey -Name $k -Value $entry[$k] -PropertyType String -Force | Out-Null }
    foreach ($k in 'NoModify', 'NoRepair') { New-ItemProperty -Path $UninstallKey -Name $k -Value 1 -PropertyType DWord -Force | Out-Null }
  }
  Say "$ProductName $($m.version) is installed. It is in the Start menu and on the desktop."
  if ($env:PA_STUDIO_NO_START -ne '1') { Start-Process -FilePath $exe -WorkingDirectory $app }
} finally {
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}
}
