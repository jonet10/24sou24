# Configure les secrets PayPal dans .dev.vars (ignoré par Git) sans les afficher.
# Usage : powershell -ExecutionPolicy Bypass -File scripts/setup-paypal.ps1
# Ajouter -Push pour envoyer ensuite tous les secrets au Worker avec push-secrets.ps1.

param(
  [switch] $Push,
  [string] $EnvFile = '.dev.vars'
)

$ErrorActionPreference = 'Stop'

function Read-Secret([string] $Prompt) {
  $secure = Read-Host $Prompt -AsSecureString
  return [System.Net.NetworkCredential]::new('', $secure).Password
}

function Set-Var([string] $text, [string] $name, [string] $value) {
  $lines = $text -split "\r?\n"
  $found = $false
  for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i] -match "^$name=") {
      $lines[$i] = "$name=$value"
      $found = $true
      break
    }
  }
  if (-not $found) { $lines += "$name=$value" }
  return ($lines -join "`n")
}

$mode = (Read-Host 'Mode PayPal (sandbox/live) [sandbox]').Trim()
if (-not $mode) { $mode = 'sandbox' }
if ($mode -notin @('sandbox', 'live')) { throw "Mode invalide : $mode" }

$clientId = (Read-Host 'Client ID PayPal').Trim()
$clientSecret = Read-Secret 'Secret PayPal (saisie masquée)'
$webhookId = (Read-Host 'Webhook ID PayPal').Trim()
$planPro = (Read-Host 'Plan ID Pro (P-...)').Trim()
$planBusiness = (Read-Host 'Plan ID Business (P-...)').Trim()

foreach ($pair in @(
  @{ Name = 'PAYPAL_CLIENT_ID'; Value = $clientId },
  @{ Name = 'PAYPAL_CLIENT_SECRET'; Value = $clientSecret },
  @{ Name = 'PAYPAL_WEBHOOK_ID'; Value = $webhookId },
  @{ Name = 'PAYPAL_PLAN_PRO'; Value = $planPro },
  @{ Name = 'PAYPAL_PLAN_BUSINESS'; Value = $planBusiness }
)) {
  if (-not $pair.Value) { throw "Valeur manquante : $($pair.Name)" }
}

if (-not (Test-Path $EnvFile)) { throw "Fichier introuvable : $EnvFile" }
$content = Get-Content $EnvFile -Raw
$content = Set-Var $content 'PAYPAL_MODE' $mode
foreach ($pair in @(
  @{ Name = 'PAYPAL_CLIENT_ID'; Value = $clientId },
  @{ Name = 'PAYPAL_CLIENT_SECRET'; Value = $clientSecret },
  @{ Name = 'PAYPAL_WEBHOOK_ID'; Value = $webhookId },
  @{ Name = 'PAYPAL_PLAN_PRO'; Value = $planPro },
  @{ Name = 'PAYPAL_PLAN_BUSINESS'; Value = $planBusiness }
)) {
  $content = Set-Var $content $pair.Name $pair.Value
}
Set-Content -Path $EnvFile -Value $content -NoNewline

Write-Host "Configuration PayPal écrite dans $EnvFile (valeurs masquées)."

if ($Push) {
  $script = Join-Path $PSScriptRoot 'push-secrets.ps1'
  & powershell -ExecutionPolicy Bypass -File $script -EnvFile $EnvFile
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
