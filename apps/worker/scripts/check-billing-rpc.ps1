# Vérifie si la RPC get_billing_status renvoie le contrat PayPal.
# Lit les secrets depuis .dev.vars sans les afficher.

param(
  [string] $EnvFile = '.dev.vars',
  [string] $UserId = '1331e906-5e72-4c34-abb8-9bf76db14798'
)

$ErrorActionPreference = 'Stop'

$map = @{}
foreach ($line in (Get-Content -Path $EnvFile)) {
  if ($line -match '^([A-Z0-9_]+)=(.*)$') { $map[$Matches[1]] = $Matches[2] }
}

$url = $map['SUPABASE_URL']
$key = $map['SUPABASE_SERVICE_ROLE_KEY']
if (-not $url -or -not $key) { throw 'SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY manquant dans .dev.vars' }

$headers = @{
  apikey = $key
  Authorization = "Bearer $key"
  'Content-Type' = 'application/json'
  Prefer = 'return=representation'
}
$body = @{ p_user_id = $UserId } | ConvertTo-Json -Compress

try {
  $response = Invoke-RestMethod -Uri "$($url.TrimEnd('/'))/rest/v1/rpc/get_billing_status" -Method Post -Headers $headers -Body $body
  $provider = if ($response.PSObject.Properties.Name -contains 'provider') { $response.provider } else { '(absent)' }
  Write-Host "RPC accessible: true"
  Write-Host "Provider: $provider"
  Write-Host "Plan: $($response.plan.code)"
  Write-Host "Champs presents: $(($response.PSObject.Properties.Name | Sort-Object) -join ', ')"
} catch {
  Write-Host "RPC accessible: false"
  Write-Host "Erreur: $($_.Exception.Message)"
  exit 1
}
