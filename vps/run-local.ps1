param(
  [string]$VpsId = 'local-pc-01',
  [string]$ApiUrl = 'https://stream24-api.jftv1468.workers.dev',
  [int]$PollSeconds = 5
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $repoRoot 'apps\worker\.dev.vars'
if (-not (Test-Path $envFile)) {
  throw "Fichier introuvable : $envFile"
}

$secrets = @{}
Get-Content -LiteralPath $envFile | ForEach-Object {
  if ($_ -match '^([A-Z0-9_]+)=(.*)$') {
    $secrets[$Matches[1]] = $Matches[2]
  }
}
if (-not $secrets.ContainsKey('VPS_SYNC_SECRET') -or [string]::IsNullOrWhiteSpace($secrets.VPS_SYNC_SECRET)) {
  throw 'VPS_SYNC_SECRET absent de apps/worker/.dev.vars'
}

# L'installation winget de FFmpeg n'est pas toujours dans le PATH de la session courante.
$wingetLinks = Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links'
if (Test-Path $wingetLinks) {
  $env:PATH = "$wingetLinks;$env:PATH"
}

$env:STREAM24_API_URL = $ApiUrl.TrimEnd('/')
$env:STREAM24_VPS_ID = $VpsId
$env:STREAM24_VPS_SECRET = $secrets.VPS_SYNC_SECRET
$env:STREAM24_POLL_SECONDS = [string]$PollSeconds

Set-Location $PSScriptRoot
& py -3 stream24_agent.py
