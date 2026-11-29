# Envoie les secrets locaux vers le Worker Cloudflare sans les afficher.
#_usage: .\scripts\push-secrets.ps1
# Le fichier .dev.vars est ignoré par Git et doit contenir toutes les valeurs réelles,
# y compris SUPABASE_SERVICE_ROLE_KEY, R2_*, GOOGLE_CLIENT_*, VPS_SYNC_SECRET et PAYPAL_*.

param(
  [string] $EnvFile = '.dev.vars',
  [string] $WorkerName = 'stream24-api'
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path $EnvFile)) {
  throw "Fichier introuvable : $EnvFile"
}

$lines = Get-Content $EnvFile
$count = 0

# Les variables publiques déjà définies dans wrangler.toml ne doivent pas être
# envoyées comme secrets (Cloudflare refuserait le nom avec code 10053).
$plainVars = @()
if (Test-Path 'wrangler.toml') {
  $inVars = $false
  foreach ($configLine in Get-Content 'wrangler.toml') {
    if ($configLine.Trim() -eq '[vars]') { $inVars = $true; continue }
    if ($inVars -and $configLine.Trim().StartsWith('[')) { $inVars = $false }
    if ($inVars -and $configLine -match '^\s*([A-Z0-9_]+)\s*=') { $plainVars += $Matches[1] }
  }
}

foreach ($line in $lines) {
  $trimmed = $line.Trim()
  if (-not $trimmed -or $trimmed.StartsWith('#')) { continue }

  $separator = $trimmed.IndexOf('=')
  if ($separator -lt 1) { continue }

  $name = $trimmed.Substring(0, $separator).Trim()
  $value = $trimmed.Substring($separator + 1).Trim()

  if ($name -notmatch '^[A-Z0-9_]+$' -or -not $value) { continue }
  if ($plainVars -contains $name) { continue }

  Write-Host "Envoi de $name..."
  $value | npx wrangler secret put $name --name $WorkerName
  if ($LASTEXITCODE -ne 0) {
    throw "Échec de l'envoi du secret $name"
  }
  $count++
}

Write-Host "$count secret(s) envoyé(s). Vérifiez avec : npx wrangler secret list --name $WorkerName"
