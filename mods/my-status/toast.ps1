# Shows a Windows notification for an agent, as Herdr, and flashes Herdr's
# taskbar button until it's focused. Clicking it runs open.ps1 through the
# herdr-notify: link, registered here (per user) the first time.
#   toast.ps1 -Title "Copilot needs you" -Body "acquire, tab 1" -Pane <pane id> -Tag <id>
#   toast.ps1 -Clear     removes Herdr's notifications from the notification centre
param([string]$Title = "Herdr", [string]$Body = "", [string]$Pane = "", [string]$Tag = "herdr", [switch]$Clear)
$ErrorActionPreference = "Stop"

$exe = Join-Path $env:LOCALAPPDATA "Programs\herdr-app\herdr-app.exe"
# Herdr's Start menu app ID (Get-StartApps): the toast shows its name and icon.
$app = $exe
$null = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
$null = [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]

if ($Clear) {
  [Windows.UI.Notifications.ToastNotificationManager]::History.Clear($app)
  exit
}

# conhost --headless runs the handler without flashing a console window.
$open = Join-Path $PSScriptRoot "open.ps1"
$command = "conhost.exe --headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$open`" `"%1`""
$key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey("Software\Classes\herdr-notify")
$current = $key.OpenSubKey("shell\open\command")
if (-not $current -or $current.GetValue("") -ne $command) {
  $key.SetValue("", "URL:Herdr notification")
  $key.SetValue("URL Protocol", "")
  $key.CreateSubKey("shell\open\command").SetValue("", $command)
}

$x = { param($s) [Security.SecurityElement]::Escape($s) }
$launch = "herdr-notify:open?pane=" + [uri]::EscapeDataString($Pane)
$xml = @"
<toast activationType="protocol" launch="$(& $x $launch)">
  <visual><binding template="ToastGeneric">
    <text>$(& $x $Title)</text>
    <text>$(& $x $Body)</text>
  </binding></visual>
  <audio silent="true"/>
</toast>
"@
$doc = [Windows.Data.Xml.Dom.XmlDocument]::new()
$doc.LoadXml($xml)
$toast = [Windows.UI.Notifications.ToastNotification]::new($doc)
$toast.Tag = $Tag
$toast.Group = "herdr"
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show($toast)

$window = Get-Process herdr-app -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0 | Select-Object -First 1
if ($window) {
  Add-Type -Namespace Herdr -Name Flash -MemberDefinition @"
[StructLayout(LayoutKind.Sequential)] public struct Info { public uint size; public IntPtr hwnd; public uint flags; public uint count; public uint timeout; }
[DllImport("user32.dll")] public static extern bool FlashWindowEx(ref Info info);
"@
  $info = New-Object Herdr.Flash+Info
  $info.size = [Runtime.InteropServices.Marshal]::SizeOf($info)
  $info.hwnd = $window.MainWindowHandle
  $info.flags = 2 -bor 12 # FLASHW_TRAY | FLASHW_TIMERNOFG: until it comes to the front
  [void][Herdr.Flash]::FlashWindowEx([ref]$info)
}
