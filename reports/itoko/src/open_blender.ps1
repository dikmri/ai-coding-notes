# Open Blender 5.x on the sub monitor without taking focus, and start the
# Blender Lab MCP bridge (localhost:9876). Output goes to H:\test\yuri-anime\logs.
#   powershell -NoProfile -File open_blender.ps1 [-Blend <file.blend>]
param(
  [string]$Blend = "",
  [string]$Exe = "C:\Program Files (x86)\Steam\steamapps\common\Blender\blender.exe",
  [string]$LogDir = "H:\test\yuri-anime\logs"
)

Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class W {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
}
"@
Add-Type -AssemblyName System.Windows.Forms

$fg = [W]::GetForegroundWindow()
$sub = [System.Windows.Forms.Screen]::AllScreens | Where-Object { -not $_.Primary } | Select-Object -First 1
if ($sub) { $b = $sub.WorkingArea } else { $b = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea }

$py = "import bpy`ndef _go():`n    try:`n        bpy.ops.blmcp.server_start()`n        print('[itoko] mcp server started')`n    except Exception as e:`n        print('[itoko] mcp start failed', e)`n    return None`nbpy.app.timers.register(_go, first_interval=2.0)"
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$args = @("--online-mode", "-p", "$($b.X)", "0", "$($b.Width)", "$($b.Height)", "--python-expr", $py)
if ($Blend -ne "") { $args = @($Blend) + $args }
$quoted = $args | ForEach-Object { if ($_ -match '[\s"]') { '"' + ($_ -replace '"', '\"') + '"' } else { $_ } }
$p = Start-Process -FilePath $Exe -ArgumentList $quoted -NoNewWindow -PassThru `
  -RedirectStandardOutput (Join-Path $LogDir "blender-$stamp.out.txt") `
  -RedirectStandardError (Join-Path $LogDir "blender-$stamp.err.txt")

# wait for the main window, then move it to the sub monitor without activating it
$h = [IntPtr]::Zero
for ($i = 0; $i -lt 120; $i++) {
  Start-Sleep -Milliseconds 250
  $p.Refresh()
  if ($p.MainWindowHandle -ne [IntPtr]::Zero) { $h = $p.MainWindowHandle; break }
}
if ($h -ne [IntPtr]::Zero) {
  # SWP_NOACTIVATE 0x10 | SWP_NOZORDER 0x4
  [void][W]::SetWindowPos($h, [IntPtr]::Zero, $b.X, $b.Y, $b.Width, $b.Height, 0x14)
  if ($fg -ne [IntPtr]::Zero) { [void][W]::SetForegroundWindow($fg) }
}
"pid=$($p.Id) hwnd=$h log=blender-$stamp"
