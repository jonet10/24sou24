# STREAM24 — checklist de mise en production

Ce document décrit l’ordre d’exécution **manuel**. Aucune commande ci-dessous ne doit être lancée automatiquement sans validation. Aucun secret réel ne doit être collé dans un chat, un commit ou un fichier suivi par Git : ils restent dans le terminal, dans `.dev.vars` (ignoré) ou dans `wrangler secret put`.

## 0. Décisions à arrêter avant de commencer

| Élément | Valeur à définir | Utilisé par |
| --- | --- | --- |
| Domaine Pages | `https://<site>.pages.dev` ou domaine personnalisé | `FRONTEND_URL`, `ALLOWED_ORIGINS`, CSP, Supabase Auth, Stripe |
| Domaine Worker | `https://<worker>.<sub>.workers.dev` ou domaine personnalisé | `NEXT_PUBLIC_WORKER_API_URL`, OAuth Google, webhook Stripe, CSP |
| Bucket R2 | `stream24-videos` (ou modifier `wrangler.toml`) | Worker + VPS |
| Compte Cloudflare | Account ID visible dans le dashboard | Wrangler, credentials R2 |
| Stripe | Price IDs `pro` / `business`, webhook secret, mode test puis live | Worker uniquement |
| Google OAuth | Client ID / secret, URI de redirection du Worker | Worker uniquement |
| VPSFree | Hôte, utilisateur non-root, FFmpeg installé, secret partagé | Agent + Worker |

> Un token Cloudflare fourni pendant la session a été rejeté par `GET /user/tokens/verify` avec `Invalid API Token`. Il faut en générer un nouveau (section 2) ; ne pas le réutiliser.

## 1. Supabase

Les migrations `0001` → `0005` ont déjà été appliquées au projet de développement via l’éditeur SQL. Pour un projet neuf, les appliquer dans l’ordre, puis vérifier :

```sql
-- Aucune table utilisateur ne doit être sans RLS.
select tablename from pg_tables
where schemaname = 'public' and rowsecurity = false
order by tablename;

-- Les tables de secrets ne doivent avoir aucune politique pour authenticated/anon.
select tablename, policyname, roles
from pg_policies
where schemaname = 'public'
  and tablename in ('youtube_channel_tokens', 'stream_secrets');

-- Les RPC de facturation ne doivent être exécutables que par service_role.
select has_function_privilege('service_role', 'public.get_billing_status(uuid)', 'EXECUTE') as billing_ok,
       has_function_privilege('service_role', 'public.reserve_egress(uuid, bigint)', 'EXECUTE') as egress_ok;

-- Vérifie que le quota est refusé sans rien enregistrer (1 Tio > quota Business).
select public.reserve_egress('<ADMIN_UUID>', 1099511627776) as doit_etre_faux;
```

Dans **Authentication → URL Configuration** :

- Site URL = domaine Pages ;
- Redirect URLs = `<domaine Pages>/callback` et `<domaine Worker>/api/youtube/oauth/callback` ;
- promouvoir l’administrateur après inscription :

```sql
update public.profiles set role = 'admin' where email = '<EMAIL_ADMIN>';
```

## 2. Cloudflare : token et Wrangler

Créer un token API dans **My Profile → API Tokens** avec les permissions minimales :

- Account → **Workers Scripts** : Edit ;
- Account → **Workers KV Storage** : Edit ;
- Account → **R2** (ou *Workers R2 Storage*) : Edit ;
- Account → **Account Settings** : Read ;
- Zone → **Zone** : Edit uniquement si un domaine personnalisé / DNS est configuré.

Vérifier le token dans le terminal, sans l’afficher :

```sh
export CLOUDFLARE_API_TOKEN="$(lire depuis le gestionnaire de secrets)"  # ou $env:... sur PowerShell
npx wrangler whoami
npx wrangler deploy --dry-run
```

Sur Windows PowerShell, définir la variable pour la session courante uniquement, en la saisissant directement dans le terminal :

```powershell
$secure = Read-Host 'Token Cloudflare' -AsSecureString
$env:CLOUDFLARE_API_TOKEN = [System.Net.NetworkCredential]::new('', $secure).Password
npx wrangler whoami
```

## 3. KV et R2

```sh
cd apps/worker
npx wrangler kv namespace create STREAM24_RATE_LIMIT
```

Reporter l’ID retourné dans `apps/worker/wrangler.toml` à la place de `00000000000000000000000000000000`. L’ID n’est pas un secret, mais il doit être correct avant le déploiement : sans lui, les limites de débit ne fonctionnent pas.

Créer le bucket `stream24-videos` et un token API R2 avec lecture/écriture sur ce bucket. Configurer son CORS pour autoriser uniquement les origines Pages et localhost en développement :

```json
[
  {
    "AllowedOrigins": ["https://<site>.pages.dev", "http://localhost:3000"],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedHeaders": ["content-type"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 6000
  }
]
```

Le bucket reste privé : les lectures passent par `/api/media/:id` avec une URL signée HMAC de 5 minutes. Les credentials R2 ne sont jamais exposés au navigateur.

## 4. Worker : variables, secrets, déploiement

1. Dans `apps/worker/wrangler.toml`, remplacer les valeurs de `[vars]` :

```toml
[vars]
ENVIRONMENT = "production"
ALLOWED_ORIGINS = "https://<site>.pages.dev"
FRONTEND_URL = "https://<site>.pages.dev"
```

2. Renseigner `apps/worker/.dev.vars` (ignoré par Git) avec les vraies valeurs : `SUPABASE_*`, `R2_*`, `GOOGLE_CLIENT_*`, `STRIPE_*`, `VPS_SYNC_SECRET`. Régénérer des valeurs **différentes du local** pour `SECRETS_ENCRYPTION_KEY`, `MEDIA_SIGNING_KEY` et `VPS_SYNC_SECRET` (chaînes aléatoires longues). Si des secrets ont déjà circulé dans un chat, les faire pivoter ici aussi.

3. Envoyer les secrets :

```sh
cd apps/worker
powershell -ExecutionPolicy Bypass -File scripts/push-secrets.ps1
```

4. Déployer puis valider :

```sh
npx wrangler deploy
curl https://<worker>/health
```

`GET /health` doit afficher `status: "ok"` avec `supabase`, `r2`, `vps`, `youtubeOAuth`, `encryption` et `stripe` tous à `true`. Tant qu’un élément manque, l’API refuse les opérations sensibles avec `CONFIG_MISSING`.

> Un check GitHub « Workers Builds: 24sou24 » apparaît sur les pushes. Vérifier dans Cloudflare qu’il ne déploie pas un Worker obsolète ou avec les variables de développement ; le déploiement de référence reste `npx wrangler deploy` depuis `apps/worker`.

## 5. Stripe

1. Créer les prix récurrents (mode test puis production) et noter les IDs dans `STRIPE_PRICE_PRO` / `STRIPE_PRICE_BUSINESS`.
2. Déclarer le webhook `https://<worker>/api/billing/webhook` avec :
   - `checkout.session.completed`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
3. Reporter le `whsec_...` affiché par Stripe dans `STRIPE_WEBHOOK_SECRET`.
4. Vérifier le flux en mode test : `POST /api/billing/checkout`, paiement Stripe, réception du webhook, puis `GET /api/billing/status` doit indiquer `plan.code = "pro"` et les quotas Pro. Le navigateur ne reçoit jamais la clé secrète Stripe.
5. Ne passer en mode live qu’après validation complète du quota d’egress et de l’arrêt d’une diffusion réelle.

## 6. Google OAuth

1. Activer **YouTube Data API v3**.
2. Créer un *OAuth client ID* de type Web application.
3. Ajouter l’URI autorisée `https://<worker>/api/youtube/oauth/callback`.
4. Ajouter le domaine Pages comme origine autorisée si demandé.
5. Passer l’application OAuth en production ou ajouter les comptes de test.
6. Connecter une chaîne depuis l’interface, puis vérifier que les jetons sont chiffrés dans `youtube_channel_tokens` et qu’aucun secret n’est renvoyé au navigateur.

## 7. Pages (frontend)

1. Workers & Pages → Create → Pages → importer `https://github.com/jonet10/24sou24.git`.
2. Preset : **Next.js (Static HTML Export)**.
3. Build command : `npm run build -w @stream24/web` ; output : `apps/web/out`.
4. Variables :
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (ou `NEXT_PUBLIC_SUPABASE_ANON_KEY`)
   - `NEXT_PUBLIC_WORKER_API_URL` = domaine Worker
5. Si un domaine personnalisé est utilisé pour le Worker, l’ajouter à `connect-src` **et** `media-src` dans `apps/web/public/_headers`. Le fichier est copié dans `out/` à chaque build.
6. Vérifier : redirection non authentifiée vers `/login`, tableau de bord, `/settings → Gérer mon abonnement`, page `/abonnement`, lecture d’une vidéo de test.

## 8. VPSFree / FFmpeg

Suivre [`vps/README.md`](../vps/README.md) :

- utilisateur non-root, FFmpeg installé, aucun port entrant ouvert ;
- copier les fichiers `vps/agent.py`, `vps/engine.py` et la configuration ;
- renseigner l’URL du Worker et le même `VPS_SYNC_SECRET` que le Worker ;
- installer l’unité systemd, puis confirmer que `/api/vps/sync` reçoit un heartbeat avec `engine_available: true` ;
- lancer une vraie diffusion YouTube de test. Le statut `En direct` ne doit apparaître qu’après confirmation FFmpeg et heartbeat frais (< 30 s). Ne jamais simuler une diffusion.

## 9. Acceptance finale

- [ ] `/health` : tous les indicateurs à `true`.
- [ ] RLS et grants vérifiés en SQL ; secrets exposés pivotés.
- [ ] Import vidéo → `ready` → aperçu servi par le Worker avec `Range`.
- [ ] `reserve_egress()` refuse un dépassement sans créer de ligne `usage_records`.
- [ ] Checkout Stripe test → webhook signé → plan Pro actif → quotas Pro.
- [ ] Chaîne YouTube connectée, diffusion réelle démarrée, `live` confirmé par FFmpeg.
- [ ] `pause`, `restart`, `stop` et arrêt forcé admin cohérents avec l’état réel du moteur.
- [ ] Journaux sans clé RTMP, sans signature et sans URL signée.
- [ ] Aucun secret dans Git, aucun déploiement automatique non validé.
