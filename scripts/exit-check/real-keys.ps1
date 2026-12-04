# Real key and pointer input (keybd_event / SetCursorPos) for one window only.
# Reads commands from stdin, one per line, answers one line each:
#   fg | down <vk hex> | up <vk hex> | tap <vk hex> | center | move <dx> <dy> | pos     (stdin closed: the end)
# Every key press is refused ("notfg") unless the window of process <pid> is in front. A key release is always sent.
# Used by personal-alt-keys.mjs (developer tool, Windows only).
param([int]$TargetPid)
$ErrorActionPreference = 'Stop'
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public static class K {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L; public int T; public int R; public int B; }
}
"@
[void][K]::SetProcessDPIAware()
$ext = @{ 0x25 = 1; 0x26 = 1; 0x27 = 1; 0x28 = 1 }
function Get-Target { (Get-Process -Id $TargetPid).MainWindowHandle }
function Test-Front {
  $h = [K]::GetForegroundWindow(); $p = 0; [void][K]::GetWindowThreadProcessId($h, [ref]$p)
  return ($p -eq $TargetPid)
}
function Send-Key([int]$vk, [bool]$isUp) {
  $flags = 0; if ($ext.ContainsKey($vk)) { $flags = $flags -bor 1 }; if ($isUp) { $flags = $flags -bor 2 }
  [K]::keybd_event([byte]$vk, [byte][K]::MapVirtualKey($vk, 0), [uint32]$flags, [UIntPtr]::Zero)
}
try {
  while ($null -ne ($line = [Console]::In.ReadLine())) {
    $a = $line.Trim() -split '\s+'
    switch ($a[0]) {
      'fg' {
        $h = Get-Target
        if (-not (Test-Front)) { [void][K]::ShowWindow($h, 6); Start-Sleep -Milliseconds 300; [void][K]::ShowWindow($h, 9); Start-Sleep -Milliseconds 300; [void][K]::SetForegroundWindow($h); Start-Sleep -Milliseconds 300 }
        if (Test-Front) { 'ok' } else { 'notfg' }
      }
      'down' { if (Test-Front) { Send-Key ([Convert]::ToInt32($a[1], 16)) $false; 'ok' } else { 'notfg' } }
      'up' { Send-Key ([Convert]::ToInt32($a[1], 16)) $true; 'ok' }
      'tap' { if (Test-Front) { $vk = [Convert]::ToInt32($a[1], 16); Send-Key $vk $false; Start-Sleep -Milliseconds 40; Send-Key $vk $true; 'ok' } else { 'notfg' } }
      'center' { $r = New-Object K+RECT; [void][K]::GetWindowRect((Get-Target), [ref]$r); [void][K]::SetCursorPos([int](($r.L + $r.R) / 2), [int](($r.T + $r.B) / 2)); 'ok' }
      'move' {
        $p = New-Object K+POINT; [void][K]::GetCursorPos([ref]$p); $dx = [int]$a[1]; $dy = [int]$a[2]
        for ($i = 1; $i -le 12; $i++) { [void][K]::SetCursorPos($p.X + [int]($dx * $i / 12), $p.Y + [int]($dy * $i / 12)); Start-Sleep -Milliseconds 15 }
        'ok'
      }
      'pos' { $p = New-Object K+POINT; [void][K]::GetCursorPos([ref]$p); $r = New-Object K+RECT; [void][K]::GetWindowRect((Get-Target), [ref]$r); "$($p.X) $($p.Y) $($r.L) $($r.T) $($r.R) $($r.B) front=$(Test-Front)" }
      default { 'unknown' }
    }
    [Console]::Out.Flush()
  }
} finally {
  # never leave Alt held down
  Send-Key 0x12 $true
}
