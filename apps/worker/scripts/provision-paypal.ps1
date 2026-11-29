# Crée les objets PayPal Subscriptions nécessaires à STREAM24 en sandbox.
# Les secrets sont saisis dans le terminal (masqués) et écrits dans .dev.vars (ignoré par Git).
# Usage : cd apps/worker ; powershell -ExecutionPolicy Bypass -File scripts/provision-paypal.ps1
# Ajouter -Push pour envoyer ensuite tous les secrets au Worker.

param(
  [switch] $Push,
  [string] $EnvFile = '.dev.vars',
  [string] $Mode = 'sandbox',
  [string] $FrontendUrl = 'https://stream24-app.pages.dev',
  [string] $WorkerUrl = 'https://stream24-api.jftv1468.workers.dev'
)

$ErrorActionPreference = 'Stop'

if ($Mode -notin @('sandbox', 'live')) { throw "Mode invalide : $Mode" }
$base = if ($Mode -eq 'live') { 'https://api-m.paypal.com' } else { 'https://api-m.sandbox.paypal.com' }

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

function Read-Vars([string] $path) {
  $map = @{}
  if (Test-Path $path) {
    foreach ($line in (Get-Content -Path $path -Raw) -split "\r?\n") {
      if ($line -match '^([A-Z0-9_]+)=(.*)$') { $map[$Matches[1]] = $Matches[2] }
    }
  }
  return $map
}

$existing = Read-Vars $EnvFile
$clientId = (Read-Host 'Client ID PayPal (sandbox)').Trim()
if (-not $clientId) { throw 'Client ID manquant.' }
if ($existing.ContainsKey('PAYPAL_CLIENT_SECRET') -and $existing['PAYPAL_CLIENT_SECRET']) {
  $useExisting = (Read-Host 'Utiliser le secret déjà présent dans .dev.vars ? [o/N]').Trim()
  if ($useExisting -match '^[oOyY]') {
    $clientSecret = $existing['PAYPAL_CLIENT_SECRET']
  } else {
    $clientSecret = Read-Secret 'Secret PayPal régénéré (saisie masquée)'
  }
} else {
  $clientSecret = Read-Secret 'Secret PayPal (saisie masquée)'
}
if (-not $clientSecret) { throw 'Secret manquant.' }
if ($clientSecret.Length -lt 20) {
  throw 'Le secret saisi est trop court : recopiez la valeur complète depuis le dashboard PayPal (sans espaces ni retours à la ligne).'
}

# ---------------------------------------------------------------------------
# Token OAuth (jamais affiché)
# ---------------------------------------------------------------------------
Write-Host "Environnement PayPal : $Mode ($([Uri]::new($base).Host))"
$basic = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("$clientId`:$clientSecret"))
try {
  $tokenResponse = Invoke-RestMethod -Uri "$base/v1/oauth2/token" -Method Post `
    -Headers @{ Authorization = "Basic $basic"; Accept = 'application/json' } `
    -ContentType 'application/x-www-form-urlencoded' `
    -Body 'grant_type=client_credentials'
} catch {
  throw @"
Authentification PayPal refusée (invalid_client). Vérifiez dans le dashboard :
  - que l'application est bien ouverte dans l'onglet $Mode (pas l'autre environnement) ;
  - que le Client ID et le Secret appartiennent à la même application ;
  - que le Secret a été régénéré puis recopié en entier.
Si l'application est dans l'onglet Live, relancez avec -Mode live (à réserver à la production).
"@
}
if (-not $tokenResponse.access_token) { throw "PayPal n'a pas renvoyé de token." }
$auth = @{ Authorization = "Bearer $($tokenResponse.access_token)"; 'Content-Type' = 'application/json'; Accept = 'application/json' }

function New-PayPalObject([string] $path, [hashtable] $body) {
  $json = $body | ConvertTo-Json -Depth 12
  return Invoke-RestMethod -Uri "$base$path" -Method Post -Headers $auth -Body $json
}

# ---------------------------------------------------------------------------
# Produit et plans (non recrees s'ils sont deja configures)
# ---------------------------------------------------------------------------
$planPro = if ($existing.ContainsKey('PAYPAL_PLAN_PRO')) { $existing['PAYPAL_PLAN_PRO'] } else { '' }
$planBusiness = if ($existing.ContainsKey('PAYPAL_PLAN_BUSINESS')) { $existing['PAYPAL_PLAN_BUSINESS'] } else { '' }
if ($planPro -match 'votre|fictif|example') { $planPro = '' }
if ($planBusiness -match 'votre|fictif|example') { $planBusiness = '' }

if (-not $planPro -or -not $planBusiness) {
  $product = New-PayPalObject '/v1/catalogs/products' @{
    name = 'STREAM24'
    type = 'SERVICE'
    description = 'Abonnements STREAM24 (diffusion vidéo 24/7).'
  }
  $productId = $product.id
  if (-not $productId) { throw 'Création du produit PayPal impossible.' }
  Write-Host "Produit PayPal créé : $productId"

  $plans = @(
    @{ Code = 'PRO'; Name = 'STREAM24 Pro'; Description = 'Offre Pro STREAM24.'; Price = '9.99' },
    @{ Code = 'BUSINESS'; Name = 'STREAM24 Business'; Description = 'Offre Business STREAM24.'; Price = '29.99' }
  )
  foreach ($plan in $plans) {
    $created = New-PayPalObject '/v1/billing/plans' @{
      product_id = $productId
      name = $plan.Name
      description = $plan.Description
      status = 'ACTIVE'
      billing_cycles = @(
        @{
          frequency = @{ interval_unit = 'MONTH'; interval_count = 1 }
          tenure_type = 'REGULAR'
          sequence = 1
          total_cycles = 0
          pricing_scheme = @{ fixed_price = @{ value = $plan.Price; currency_code = 'USD' } }
        }
      )
      payment_preferences = @{
        auto_bill_outstanding = $true
        setup_fee = @{ value = '0'; currency_code = 'USD' }
        setup_fee_failure_action = 'CONTINUE'
        payment_failure_threshold = 3
      }
      taxes = @{ percentage = '0'; inclusive = $false }
      quantity_supported = $false
    }
    if (-not $created.id) { throw "Création du plan $($plan.Name) impossible." }
    if ($plan.Code -eq 'PRO') { $planPro = $created.id } else { $planBusiness = $created.id }
    Write-Host "Plan $($plan.Name) créé : $($created.id)"
  }
}

# ---------------------------------------------------------------------------
# Webhook
# ---------------------------------------------------------------------------
$webhookId = if ($existing.ContainsKey('PAYPAL_WEBHOOK_ID')) { $existing['PAYPAL_WEBHOOK_ID'] } else { '' }
if ($webhookId -match 'votre|fictif|example') { $webhookId = '' }
if (-not $webhookId) {
  $webhook = New-PayPalObject '/v1/notifications/webhooks' @{
    url = "$WorkerUrl/api/billing/webhook"
    event_types = @(
      @{ name = 'BILLING.SUBSCRIPTION.ACTIVATED' },
      @{ name = 'BILLING.SUBSCRIPTION.UPDATED' },
      @{ name = 'BILLING.SUBSCRIPTION.SUSPENDED' },
      @{ name = 'BILLING.SUBSCRIPTION.CANCELLED' },
      @{ name = 'BILLING.SUBSCRIPTION.EXPIRED' },
      @{ name = 'BILLING.SUBSCRIPTION.PAYMENT.FAILED' },
      @{ name = 'PAYMENT.SALE.COMPLETED' },
      @{ name = 'PAYMENT.SALE.REFUNDED' },
      @{ name = 'PAYMENT.SALE.REVERSED' }
    )
  }
  if (-not $webhook.id) { throw 'Création du webhook PayPal impossible.' }
  $webhookId = $webhook.id
  Write-Host "Webhook PayPal créé : $webhookId"
}

# ---------------------------------------------------------------------------
# Écriture locale (valeurs non affichées)
# ---------------------------------------------------------------------------
$content = Get-Content $EnvFile -Raw
$updates = @(
  @{ Name = 'PAYPAL_MODE'; Value = $Mode },
  @{ Name = 'FRONTEND_URL'; Value = $FrontendUrl },
  @{ Name = 'PAYPAL_CLIENT_ID'; Value = $clientId },
  @{ Name = 'PAYPAL_CLIENT_SECRET'; Value = $clientSecret },
  @{ Name = 'PAYPAL_WEBHOOK_ID'; Value = $webhookId },
  @{ Name = 'PAYPAL_PLAN_PRO'; Value = $planPro },
  @{ Name = 'PAYPAL_PLAN_BUSINESS'; Value = $planBusiness }
)
foreach ($pair in $updates) { $content = Set-Var $content $pair.Name $pair.Value }
Set-Content -Path $EnvFile -Value $content -NoNewline

Write-Host "Configuration PayPal écrite dans $EnvFile (secret masqué)."

if ($Push) {
  $script = Join-Path $PSScriptRoot 'push-secrets.ps1'
  & powershell -ExecutionPolicy Bypass -File $script -EnvFile $EnvFile
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
