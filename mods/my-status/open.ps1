# Runs when a Herdr notification from toast.ps1 is clicked, with its link:
# herdr-notify:open?pane=<pane id>. Brings Herdr to the front, then goes to the pane.
param([string]$Link = "")
$exe = Join-Path $env:LOCALAPPDATA "Programs\herdr-app\herdr-app.exe"
$pane = if ($Link -match "[?&]pane=([^&]*)") { [uri]::UnescapeDataString($Matches[1]) } else { "" }

$window = Get-Process herdr-app -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0 | Select-Object -First 1
if (-not $window) { Start-Process $exe; exit }

Add-Type -Namespace Herdr -Name Window -MemberDefinition @"
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hwnd, int cmd);
[DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
"@
$hwnd = $window.MainWindowHandle
if ([Herdr.Window]::IsIconic($hwnd)) { [void][Herdr.Window]::ShowWindow($hwnd, 9) } # SW_RESTORE
[void][Herdr.Window]::SetForegroundWindow($hwnd)

if ($pane) { & $exe do pane.focus --pane $pane | Out-Null }
