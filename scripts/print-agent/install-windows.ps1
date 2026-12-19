<#
  Installs the POS print agent on a Windows shop computer so bills print straight to the
  printer with no print dialog. It starts by itself whenever this Windows user signs in,
  restarts if it ever stops, and runs hidden (no window).

  Run in PowerShell (no admin needed), from the folder with the POS files:
    powershell -ExecutionPolicy Bypass -File scripts\print-agent\install-windows.ps1 -Site https://pos.yourshop.lk

  Then open the POS > Settings > Printing, choose the printer and print a test bill.

  Remove it again:
    powershell -ExecutionPolicy Bypass -File scripts\print-agent\install-windows.ps1 -Uninstall
#>
param(
  # The POS website address (the one in the browser's address bar), e.g. https://pos.yourshop.lk
  [string]$Site,
  [int]$Port = 9101,
  [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'PosPrintAgent'),
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
$TaskName = 'POS Print Agent'

function Stop-Agent {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  }
  # A copy started by hand would keep the port busy
  Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*print-agent.mjs*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

if ($Uninstall) {
  Stop-Agent
  Write-Host "The POS print agent was removed. Its files are still in $InstallDir (delete the folder if you like)."
  exit 0
}

if (-not $Site) {
  throw 'Give the POS website address, e.g.  -Site https://pos.yourshop.lk'
}
$Site = $Site.Trim().TrimEnd('/')
if ($Site -notmatch '^https?://[^/\s]+$') {
  throw "The site must look like https://pos.yourshop.lk (no path). Got: $Site"
}

# Node.js runs the agent
$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) {
  if (Get-Command winget.exe -ErrorAction SilentlyContinue) {
    Write-Host 'Node.js is not installed. Installing Node.js LTS with winget...'
    winget install --id OpenJS.NodeJS.LTS --exact --silent --accept-package-agreements --accept-source-agreements
    $node = Join-Path $env:ProgramFiles 'nodejs\node.exe'
  }
  if (-not $node -or -not (Test-Path $node)) {
    throw 'Node.js is needed. Install the LTS version from https://nodejs.org, then run this again.'
  }
}

$source = Join-Path $PSScriptRoot '..\print-agent.mjs'
if (-not (Test-Path $source)) { throw "Cannot find print-agent.mjs next to this script ($source)." }

Stop-Agent
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
$agent = Join-Path $InstallDir 'print-agent.mjs'
Copy-Item -Force $source $agent

# Settings: keep the printers already chosen, update the site and port
$configPath = Join-Path $InstallDir 'print-agent.config.json'
$config = [ordered]@{ port = $Port; allowedOrigins = @($Site); printers = [ordered]@{ thermal = ''; invoice = '' } }
if (Test-Path $configPath) {
  try {
    $old = Get-Content $configPath -Raw | ConvertFrom-Json
    if ($old.printers) {
      if ($old.printers.thermal) { $config.printers.thermal = $old.printers.thermal }
      if ($old.printers.invoice) { $config.printers.invoice = $old.printers.invoice }
    }
    if ($old.thermalOptions) { $config.thermalOptions = $old.thermalOptions }
    if ($old.allowedOrigins) { $config.allowedOrigins = @(@($Site) + @($old.allowedOrigins | Where-Object { $_ -ne $Site })) }
  } catch { }
}
$config | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 $configPath

# Run hidden at sign-in, restart if it stops; output goes to agent.log
$log = Join-Path $InstallDir 'agent.log'
$command = "& '$node' '$agent' *>> '$log'"
$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -Command `"$command`"" `
  -WorkingDirectory $InstallDir
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
  -Description 'Prints POS bills straight to the shop printer (no print dialog).' | Out-Null
Start-ScheduledTask -TaskName $TaskName

# Check it answers
$ok = $false
for ($i = 0; $i -lt 20 -and -not $ok; $i++) {
  Start-Sleep -Milliseconds 500
  try { $ok = (Invoke-RestMethod -Uri "http://127.0.0.1:$Port/health" -TimeoutSec 2).ok } catch { }
}
if (-not $ok) { throw "The print agent did not start. See $log" }

Write-Host ''
Write-Host 'The POS print agent is installed and running.' -ForegroundColor Green
Write-Host "  Website allowed : $Site"
Write-Host "  Files and log   : $InstallDir"
Write-Host ''
Write-Host 'Printers on this computer:'
Get-Printer | ForEach-Object { Write-Host "  - $($_.Name)" }
Write-Host ''
Write-Host 'Next: open the POS > Settings > Printing, choose the printer and print a test bill.'
Write-Host 'The first time, the browser asks to let the website reach this computer: click Allow.'
