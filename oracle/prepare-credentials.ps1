param(
  [string]$OutputFile = (Join-Path $env:TEMP 'opencode\stream24-oracle-vps.env'),
  [string]$VpsId = 'oracle-iad-01',
  [string]$ApiUrl = 'https://stream24-api.jftv1468.workers.dev'
)

$ErrorActionPreference = 'Stop'

$directory = Split-Path -Parent $OutputFile
New-Item -ItemType Directory -Force -Path $directory | Out-Null

# Secret HMAC neuf : rotation au moment de la bascule, jamais affiché.
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$bytes = New-Object byte[] 32
$rng.GetBytes($bytes)
$rng.Dispose()
$secret = [Convert]::ToBase64String($bytes).Replace('+', '-').Replace('/', '_').TrimEnd('=')

$lines = @(
  "STREAM24_API_URL=$ApiUrl",
  "STREAM24_VPS_ID=$VpsId",
  "STREAM24_VPS_SECRET=$secret",
  'STREAM24_POLL_SECONDS=5'
)

$encoding = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllLines($OutputFile, $lines, $encoding)

try {
  icacls $OutputFile /inheritance:r /grant "$($env:USERNAME):(R,W)" | Out-Null
} catch {
  # Le dossier temporaire OpenCode est déjà isolé ; l'ACL reste facultative.
}

"Fichier d'identifiants créé : $OutputFile"
'Valeurs non affichées. Ne jamais coller ce fichier dans un chat.'
