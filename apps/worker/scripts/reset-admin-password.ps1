# Change le mot de passe de l'administrateur via l'API Admin Supabase.
# Aucun e-mail n'est envoye : contourne la limite de taux de recuperation.
# Usage : cd apps/worker ; powershell -ExecutionPolicy Bypass -File scripts/reset-admin-password.ps1
# Le mot de passe est saisi en masque et n'est jamais affiche ni ecrit dans un fichier.

param(
  [string] $EnvFile = '.dev.vars',
  [string] $UserId = '1331e906-5e72-4c34-abb8-9bf76db14798'
)

$ErrorActionPreference = 'Stop'

$vars = @{}
foreach ($line in (Get-Content -Path $EnvFile -Raw) -split "\r?\n") {
  if ($line -match '^([A-Z0-9_]+)=(.*)$') { $vars[$Matches[1]] = $Matches[2] }
}
$url = $vars['SUPABASE_URL']
$key = $vars['SUPABASE_SERVICE_ROLE_KEY']
if (-not $url -or -not $key) { throw "Identifiants Supabase absents de $EnvFile" }

function Read-Secret([string] $Prompt) {
  $secure = Read-Host $Prompt -AsSecureString
  return [System.Net.NetworkCredential]::new('', $secure).Password
}

$password = Read-Secret 'Nouveau mot de passe admin (12 caracteres minimum)'
if ($password.Length -lt 12) { throw 'Mot de passe trop court : 12 caracteres minimum.' }
$confirm = Read-Secret 'Confirmer le nouveau mot de passe'
if ($password -cne $confirm) { throw 'Les deux saisies ne correspondent pas.' }

$headers = @{
  apikey = $key
  Authorization = "Bearer $key"
  'Content-Type' = 'application/json'
}
$body = @{ password = $password } | ConvertTo-Json -Compress

try {
  $result = Invoke-RestMethod -Uri "$($url.TrimEnd('/'))/auth/v1/admin/users/$UserId" -Method Put -Headers $headers -Body $body
  Write-Host "Mot de passe admin mis a jour pour $($result.email)."
} catch {
  $message = $_.ErrorDetails.Message
  if (-not $message) { $message = $_.Exception.Message }
  throw "Echec de la mise a jour : $message"
}
