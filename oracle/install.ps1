param(
  [Parameter(Mandatory = $true)]
  [string]$VmHost,
  [string]$User = 'ubuntu',
  [string]$CredentialsFile = (Join-Path $env:TEMP 'opencode\stream24-oracle-vps.env'),
  [string]$RepoRoot = ''
)

$ErrorActionPreference = 'Stop'
if (-not $RepoRoot) {
  $RepoRoot = (Resolve-Path (Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) '..')).Path
}

if (-not (Test-Path $CredentialsFile)) {
  throw "Fichier d'identifiants introuvable. Lancez d'abord oracle\\prepare-credentials.ps1."
}

$agent = Join-Path $RepoRoot 'vps\stream24_agent.py'
$engine = Join-Path $RepoRoot 'vps\engine.py'
$setup = Join-Path $PSScriptRoot 'setup-vm.sh'
foreach ($path in @($agent, $engine, $setup)) {
  if (-not (Test-Path $path)) {
    throw "Fichier introuvable : $path"
  }
}

$target = "$User@$VmHost"
$stage = "/home/$User/stream24-stage"
$sshArgs = @('-o', 'StrictHostKeyChecking=accept-new')

& ssh @sshArgs $target "mkdir -p $stage" | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Connexion SSH impossible.' }

& scp $agent "${target}:${stage}/stream24_agent.py" | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Copie impossible : $agent" }
& scp $engine "${target}:${stage}/engine.py" | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Copie impossible : $engine" }
& scp $setup "${target}:${stage}/setup-vm.sh" | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Copie impossible : $setup" }
& scp $CredentialsFile "${target}:/tmp/stream24-agent.env" | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Copie impossible : $CredentialsFile" }

& ssh @sshArgs $target "bash $stage/setup-vm.sh $stage"
if ($LASTEXITCODE -ne 0) { throw "Installation interrompue sur $VmHost." }

'Installation terminée. Aucun secret affiché.'
'Vérifiez ensuite le heartbeat Supabase et les logs : sudo journalctl -u stream24-agent -f'
