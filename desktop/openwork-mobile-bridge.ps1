<#
.SYNOPSIS
  Lets the OpenWork Mobile app reach OpenWork desktop on this Windows PC.

.DESCRIPTION
  OpenWork desktop runs its server on 127.0.0.1 only, on a port it picks at start.
  This script finds that port and the owner token, then forwards a fixed port (default 8787)
  on this PC to it with Windows' built-in port proxy. A firewall rule only lets your
  home network and Tailscale (100.64.0.0/10) in.

  Run it from an elevated PowerShell (Run as administrator) while OpenWork is open:
      powershell -ExecutionPolicy Bypass -File .\openwork-mobile-bridge.ps1
  Re-run it if OpenWork's port ever changes. Use -Remove to undo everything.
#>
param(
  [int]$ListenPort = 8787,
  [switch]$Remove
)

$ErrorActionPreference = "Stop"
$RuleName = "OpenWork Mobile bridge"

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) { throw "Please run this from PowerShell opened with 'Run as administrator'." }

if ($Remove) {
  netsh interface portproxy delete v4tov4 listenport=$ListenPort listenaddress=0.0.0.0 | Out-Null
  Get-NetFirewallRule -DisplayName $RuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  Write-Host "Removed the OpenWork Mobile bridge."
  return
}

# OpenWork desktop keeps the server token in its Electron data folder (com.differentai.openwork);
# older builds used %APPDATA%\OpenWork.
$dataDir = @("com.differentai.openwork", "OpenWork", "openwork") |
  ForEach-Object { Join-Path $env:APPDATA $_ } |
  Where-Object { Test-Path (Join-Path $_ "openwork-server-tokens.json") } |
  Select-Object -First 1
if (-not $dataDir) { throw "Couldn't find openwork-server-tokens.json under $env:APPDATA. Open OpenWork desktop once, then try again." }
$tokenFile = Join-Path $dataDir "openwork-server-tokens.json"
$stateFile = Join-Path $dataDir "openwork-server-state.json"

$creds = (Get-Content $tokenFile -Raw | ConvertFrom-Json).credentials
$token = if ($creds.ownerToken) { $creds.ownerToken } else { $creds.clientToken }
if (-not $token) { throw "No token found in $tokenFile. Open OpenWork desktop, then try again." }

# Candidate ports: what OpenWork remembered, then anything listening on loopback in its range.
$candidates = New-Object System.Collections.Generic.List[int]
if (Test-Path $stateFile) {
  $state = Get-Content $stateFile -Raw | ConvertFrom-Json
  if ($state.preferredPort) { $candidates.Add([int]$state.preferredPort) }
  if ($state.workspacePorts) { $state.workspacePorts.PSObject.Properties | ForEach-Object { $candidates.Add([int]$_.Value) } }
}
$openworkPids = @(Get-Process -Name OpenWork -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1 -ErrorAction SilentlyContinue |
  Where-Object { ($_.LocalPort -ge 48000 -and $_.LocalPort -le 51000) -or ($openworkPids -contains $_.OwningProcess) } |
  ForEach-Object { $candidates.Add([int]$_.LocalPort) }

$port = $null
foreach ($p in ($candidates | Select-Object -Unique)) {
  try {
    $r = Invoke-RestMethod -Uri "http://127.0.0.1:$p/workspaces" -Headers @{ Authorization = "Bearer $token" } -TimeoutSec 3
    if ($r.items) { $port = $p; break }
  } catch { }
}
if (-not $port) { throw "OpenWork desktop doesn't seem to be running. Open it, wait for it to load, then run this again." }

netsh interface portproxy delete v4tov4 listenport=$ListenPort listenaddress=0.0.0.0 2>$null | Out-Null
netsh interface portproxy add v4tov4 listenport=$ListenPort listenaddress=0.0.0.0 connectport=$port connectaddress=127.0.0.1 | Out-Null

Get-NetFirewallRule -DisplayName $RuleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName $RuleName -Direction Inbound -Protocol TCP -LocalPort $ListenPort `
  -RemoteAddress LocalSubnet, "100.64.0.0/10" -Action Allow -Profile Any | Out-Null

$ips = Get-NetIPAddress -AddressFamily IPv4 |
  Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" -and $_.PrefixOrigin -ne "WellKnown" } |
  Select-Object -ExpandProperty IPAddress

Write-Host ""
Write-Host "OpenWork Mobile bridge is on (OpenWork port $port -> $ListenPort)." -ForegroundColor Green
Write-Host ""
Write-Host "In the app, use one of these addresses:"
foreach ($ip in $ips) {
  $label = if ($ip -like "100.*") { "Tailscale (works away from home)" } else { "Home Wi-Fi" }
  Write-Host ("  http://{0}:{1}    {2}" -f $ip, $ListenPort, $label)
}
Write-Host ""
Write-Host "Token (keep it private):"
Write-Host "  $token"
try { Set-Clipboard -Value $token; Write-Host "  (copied to the clipboard)" } catch { }
Write-Host ""
