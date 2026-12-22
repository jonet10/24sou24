# Moteur STREAM24 sur Fly.io

> **DÉCOMMISSIONNÉ** : le moteur tourne désormais sur la VM Oracle Always Free
> `stream24-engine` (`oracle/`). Le code du Worker et du frontend n’a plus aucune
> dépendance à Fly, et aucun secret Fly n’est configuré. Les instructions ci-dessous
> sont conservées uniquement à titre d’historique ; ne pas redéployer sur Fly.
> Le jeton `FlyV1` exposé dans un chat est révoqué : la CLI renvoie `unauthorized`.
> Arrêter puis supprimer l’application `stream24-engine-jftv1468` depuis le
> dashboard Fly pour supprimer tout coût résiduel.

## État actuel

Application `stream24-engine-jftv1468` déployée dans `iad` (organisation H-Tec TV,
compte `jftv1468@gmail.com`). Machine principale `80e967eade0d08` démarrée avec
l’agent `fly-iad-01` et FFmpeg détecté ; machine standby arrêtée. L’agent du PC
local est arrêté pour éviter les commandes de diffusion en double.

Alternative au PC local : une machine Linux always-on exécute exactement le même
agent que `vps/stream24_agent.py`. Aucun port n'est ouvert en entrée : l'agent
interroge le Worker en HTTPS avec une signature HMAC.

> Le compte Fly connecté a un essai terminé. Une carte bancaire doit être ajoutée
> dans Fly.io avant de créer l'application. Ne jamais coller de jeton Fly dans un
> chat ; si cela arrive, le révoquer immédiatement dans *Access Tokens*.

## Déploiement

Depuis la racine du dépôt, avec le CLI Fly déjà authentifié :

```powershell
powershell -ExecutionPolicy Bypass -File fly\deploy.ps1
```

Le script :

1. lit `VPS_SYNC_SECRET` depuis `apps/worker/.dev.vars` sans l'afficher ;
2. pousse `STREAM24_API_URL`, `STREAM24_VPS_ID` et `STREAM24_VPS_SECRET` avec
   `fly secrets set` ;
3. lance `fly deploy` avec `fly.toml` à la racine ; le contexte Docker est donc
   bien la racine du dépôt, nécessaire pour `COPY vps/...`.

Si le nom `stream24-engine-jftv1468` est déjà pris, le modifier dans `fly.toml`.

## Vérification

```powershell
fly logs -a stream24-engine-jftv1468
fly ssh console -a stream24-engine-jftv1468 -C 'pgrep -af stream24_agent.py'
```

Attendu dans les logs : `Moteur FFmpeg détecté` puis `Agent STREAM24 ... démarré`,
aucun `HTTP 401`. Dans Supabase, une diffusion en cours doit montrer un
`last_heartbeat_at` à moins de 30 secondes et un `reported_status='live'` **uniquement**
après confirmation réelle du processus FFmpeg.

## Coût indicatif

- `shared-cpu-1x` 512 Mo, région `iad` : environ 3,69 $/mois en continu.
- Egress vers YouTube : environ 0,02 $/Go en Amérique du Nord/Europe. Une
  diffusion 1080p à 4,5 Mbps 24/7 représente environ 1,5 To/mois, soit ~30 $.
- La commande FFmpeg utilise `-c copy` : aucun ré-encodage, donc peu de CPU.

## Limite YouTube

Fly ne règle pas l'habilitation au direct. Si la chaîne connectée renvoie
`liveStreamingNotEnabled`, il faut d'abord utiliser un canal autorisé ou faire la
vérification téléphonique dans YouTube Studio.
