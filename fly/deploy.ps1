param(
  [string]$VpsId = 'fly-iad-01'
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $repoRoot 'apps\worker\.dev.vars'
if (-not (Test-Path -LiteralPath $envFile)) {
  throw "Fichier introuvable : $envFile"
}

# Le secret est lu localement et transmis à Fly sans jamais être affiché.
$secret = $null
foreach ($line in Get-Content -LiteralPath $envFile) {
  if ($line -match '^VPS_SYNC_SECRET=(.*)$') {
    $secret = $Matches[1].Trim()
    break
  }
}
if ([string]::IsNullOrWhiteSpace($secret)) {
  throw 'VPS_SYNC_SECRET absent de apps/worker/.dev.vars'
}

Set-Location $repoRoot

fly secrets set `
  STREAM24_API_URL='https://stream24-api.jftv1468.workers.dev' `
  STREAM24_VPS_ID=$VpsId `
  STREAM24_VPS_SECRET=$secret

fly deploy --config (Join-Path $repoRoot 'fly.toml')
