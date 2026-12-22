# Moteur STREAM24 sur Oracle Cloud Always Free

Objectif : remplacer Fly.io par une machine gratuite permanente capable de piloter
**jusqu'à 11 diffusions simultanées** en 24/7, sans carte débitée.

## Limites à respecter

- Forme retenue : `VM.Standard.A2.Flex` (ARM Ampere), **1 OCPU / 6 Go / disque 50 Go**
  (Oracle impose un boot ≥ 50 Go), en `us-chicago-1`. Cette taille laisse 1 OCPU,
  6 Go et ~50 Go sur les quotas Always Free pour le futur serveur de messagerie
  (`cloudphone-server` reste intact). Stockage total utilisé : 150 Go / 200 Go.
  Aucune ouverture de port entrant : l'agent appelle le Worker en HTTPS et signe
  chaque requête avec un HMAC.
- Trafic sortant offert par Always Free : **10 To/mois**. Avec un bitrate source
  plafonné à **2 500 kbit/s**, 11 flux 24/7 consomment environ 8,9 To/mois,
  soit une marge pour l'overhead TCP/FLV.
- Le Worker applique aussi une capacité globale de **11 flux**
  (`MAX_TOTAL_CONCURRENT_STREAMS`) et refuse tout import vidéo dont le débit moyen
  estimé dépasse 2 500 kbit/s.
- Le bitrate est calculé côté navigateur et vérifié côté Worker à partir de
  `sizeBytes / durationSeconds`. Il faut donc ré-encoder les vidéos plus denses
  avant import.
- Oracle peut réclamer les instances peu utilisées : le trafic des lives maintient
  l'instance au-dessus du seuil d'activité.

## 1. Créer la machine (action utilisateur)

1. Créer un compte Oracle Cloud **Always Free** (carte demandée pour vérification
   d'identité, aucun débit tant que l'on reste dans les limites).
2. Créer une instance Ubuntu 22.04 ARM : `VM.Standard.A2.Flex`, 1 OCPU, 6 Go de
   RAM, disque d'amorçage de 50 Go minimum (47 Go est refusé par Oracle).
   Si Oracle répond `Out of host capacity`, réessayer dans un autre domaine de
   disponibilité ou plus tard.
3. Ajouter la clé SSH publique et noter l'adresse IP publique. Aucun port entrant
   n'est nécessaire, seul le SSH est utilisé pour l'installation.

## 2. Préparer les identifiants (local, sans affichage)

Depuis la racine du dépôt :

```powershell
powershell -ExecutionPolicy Bypass -File oracle\prepare-credentials.ps1
```

Le script crée `%TEMP%\opencode\stream24-oracle-vps.env` avec une nouvelle paire
`STREAM24_VPS_ID` / `STREAM24_VPS_SECRET`, l'URL du Worker et un poll de 5 s.
**Ne jamais coller le contenu de ce fichier dans un chat.** Cette rotation rend
les identifiants Fly précédents inutilisables après la bascule.

## 3. Bascule (à faire uniquement avec validation explicite)

1. Pousser le nouveau secret HMAC dans le Worker, sans l'afficher :

```powershell
$line = Get-Content (Join-Path $env:TEMP 'opencode\stream24-oracle-vps.env') |
  Where-Object { $_ -like 'STREAM24_VPS_SECRET=*' }
$line.Substring('STREAM24_VPS_SECRET='.Length) | wrangler secret put VPS_SYNC_SECRET
```

2. Arrêter le live Fly et l'agent Fly avec accord explicite : c'est la seule
   interruption prévue. Ne pas laisser les deux moteurs actifs en même temps.
3. Installer l'agent sur la VM Oracle :

```powershell
powershell -ExecutionPolicy Bypass -File oracle\install.ps1 -VmHost ADRESSE_IP
```

Le script copie `vps/stream24_agent.py` et `vps/engine.py`, installe FFmpeg et
Python, puis active le service systemd `stream24-agent`. Les secrets sont copiés
dans `/etc/stream24/agent.env` en mode `0600` et retirés de `/tmp`.

## 4. Déploiement du Worker et du site

Les modifications de code (plafond de débit, capacité globale, exclusion du sync
VPS du KV) doivent être déployées séparément :

```powershell
cd apps\worker
npm test
npm run typecheck
wrangler deploy
```

Le site est à reconstruire pour la nouvelle interface d'import :

```powershell
cd apps\web
npm run build
```

Aucun déploiement n'est effectué automatiquement.

## 5. Vérification

```bash
sudo journalctl -u stream24-agent -f
ffmpeg -version | head -n 1
```

Attendu : `Moteur FFmpeg détecté`, `Agent STREAM24 ... démarré`, aucun `HTTP 401`.
Dans Supabase, une diffusion confirmée doit rester à `reported_status='live'`
avec `last_heartbeat_at` à moins de 30 secondes. Si une vidéo est refusée avec
`BITRATE_TOO_HIGH`, ré-encodez-la sous 2 500 kbit/s puis réimportez-la.

## État Fly.io

Le live « Ma Vie » a été arrêté avant la bascule : il n'y a plus de diffusion à
protéger sur Fly. Le jeton `FlyV1` ayant été exposé dans un chat, il est révoqué :
la CLI renvoie `unauthorized` et ne peut plus piloter la machine
`80e967eade0d08`. Arrêter l'application `stream24-engine-jftv1468` depuis le
dashboard Fly pour supprimer le coût de compute et d'egress.
