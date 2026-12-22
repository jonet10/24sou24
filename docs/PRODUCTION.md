# STREAM24 — checklist de mise en production

Ce document décrit l’ordre d’exécution **manuel**. Aucune commande ci-dessous ne doit être lancée automatiquement sans validation. Aucun secret réel ne doit être collé dans un chat, un commit ou un fichier suivi par Git : ils restent dans le terminal, dans `.dev.vars` (ignoré) ou dans `wrangler secret put`. Si des secrets ont déjà circulé, appliquer d’abord [`SECRET_ROTATION.md`](SECRET_ROTATION.md). Pour la finalisation PayPal, voir aussi [`PAYPAL_SETUP.md`](PAYPAL_SETUP.md).

## 0. Décisions à arrêter avant de commencer

| Élément | Valeur à définir | Utilisé par |
| --- | --- | --- |
| Domaine Pages | `https://stream24-app.pages.dev` | `FRONTEND_URL`, `ALLOWED_ORIGINS`, CSP, Supabase Auth, PayPal |
| Domaine Worker | `https://stream24-api.jftv1468.workers.dev` | `NEXT_PUBLIC_WORKER_API_URL`, OAuth Google, webhook PayPal, CSP |
| Bucket R2 | `stream24-videos` | Worker + VPS |
| Compte Cloudflare | `939245182a936ed14db4077d7d6d2054` (sous-domaine `jftv1468.workers.dev`) | Wrangler, credentials R2 |
| PayPal Business (États-Unis) | Sandbox puis live : client ID/secret, webhook ID, plans Pro/Business | Worker uniquement |
| Google OAuth | Client ID / secret, URI de redirection du Worker | Worker uniquement |
| VPSFree | Hôte, utilisateur non-root, FFmpeg installé, secret partagé | Agent + Worker |

> Un ancien token Cloudflare avait été rejeté par `GET /user/tokens/verify` avec `Invalid API Token`. Un nouveau token minimal a depuis été créé, vérifié avec `wrangler whoami`, puis enregistré localement hors dépôt. L’ancien token ne doit jamais être réutilisé. Le compte est aussi connecté dans le navigateur, ce qui a permis les préparatifs ci-dessous.

## État des préparatifs Cloudflare

- [x] Namespace KV `STREAM24_RATE_LIMIT` créé : ID `7b2b5dc317da4a1ca4ac9ce60929e41c`, reporté dans `apps/worker/wrangler.toml`.
- [x] Build automatique Workers (intégration GitHub sur le Worker `24sou24`) désactivé : « Pushes to the production branch don't start builds ». Les builds manuels restent possibles ; le déploiement de référence est manuel via `npx wrangler deploy`.
- [x] Abonnement R2 activé avec la carte déjà enregistrée sur le compte ($0 dû, aucun achat payant).
- [x] Bucket `stream24-videos` créé : privé, classe Standard, localisation automatique (ENAM).
- [x] Politique CORS enregistrée : origines `https://stream24-app.pages.dev` et `http://localhost:3000`, méthodes `PUT`, `GET`, `HEAD`, en-tête `content-type`, `ETag` exposé, 6000 s.
- [x] Projet Pages `stream24-app` créé depuis GitHub (`jonet10/24sou24`, branche `main`), build et déploiement réussis sur `https://stream24-app.pages.dev`, avec les trois variables `NEXT_PUBLIC_*` compilées.
- [x] Déploiements automatiques Pages désactivés (production et preview) ; le projet reste connecté à Git pour des builds manuels validés.
- [x] Token API R2 `stream24-r2-object-rw` créé avec accès lecture/écriture au seul bucket `stream24-videos`, puis enregistré localement dans `.dev.vars`. À envoyer au Worker avec `push-secrets.ps1`.

## 1. Supabase

Les migrations `0001` → `0005` ont déjà été appliquées au projet de développement via l’éditeur SQL. La migration `0006_paypal_billing.sql` a ensuite été appliquée et vérifiée (`get_billing_status()` renvoie `provider = 'paypal'`). Pour un projet neuf, appliquer les six migrations dans l’ordre, puis vérifier :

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

- Site URL = `https://stream24-app.pages.dev` ;
- Redirect URLs = `https://stream24-app.pages.dev/**` et `http://localhost:3000/**` (le callback Google `https://stream24-api.jftv1468.workers.dev/api/youtube/oauth/callback` se déclare dans Google Cloud, pas ici) ;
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

Le namespace `STREAM24_RATE_LIMIT` existe déjà (ID `7b2b5dc317da4a1ca4ac9ce60929e41c`) et est renseigné dans `apps/worker/wrangler.toml`. Pour un compte neuf :

```sh
cd apps/worker
npx wrangler kv namespace create STREAM24_RATE_LIMIT
```

L’ID n’est pas un secret, mais il doit être correct avant le déploiement : sans lui, les limites de débit ne fonctionnent pas.

Le bucket `stream24-videos` et sa politique CORS sont déjà en place. Il reste à créer un token API R2 avec lecture/écriture sur ce bucket (valeur secrète, à ne jamais coller ici). La configuration appliquée est :

```json
[
  {
    "AllowedOrigins": ["https://stream24-app.pages.dev", "http://localhost:3000"],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedHeaders": ["content-type"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 6000
  }
]
```

Le bucket reste privé : les lectures passent par `/api/media/:id` avec une URL signée HMAC de 5 minutes. Les credentials R2 ne sont jamais exposés au navigateur.

## 4. Worker : variables, secrets, déploiement

1. `apps/worker/wrangler.toml` contient déjà les valeurs de production retenues :

```toml
[vars]
ENVIRONMENT = "production"
ALLOWED_ORIGINS = "https://stream24-app.pages.dev"
FRONTEND_URL = "https://stream24-app.pages.dev"
```

   Pour développer en local avec ces valeurs, lancer le frontend sur un domaine autorisé ou remplacer temporairement ces deux variables. Le déploiement reste manuel.

2. Renseigner `apps/worker/.dev.vars` (ignoré par Git) avec les vraies valeurs : `SUPABASE_*`, `R2_*`, `GOOGLE_CLIENT_*`, `PAYPAL_*`, `VPS_SYNC_SECRET`. Régénérer des valeurs **différentes du local** pour `SECRETS_ENCRYPTION_KEY`, `MEDIA_SIGNING_KEY` et `VPS_SYNC_SECRET` (chaînes aléatoires longues). Si des secrets ont déjà circulé dans un chat, les faire pivoter ici aussi.

3. Envoyer les secrets :

```sh
cd apps/worker
powershell -ExecutionPolicy Bypass -File scripts/push-secrets.ps1
```

4. Déployer puis valider :

```sh
npx wrangler deploy
curl https://stream24-api.jftv1468.workers.dev/health
```

`GET /health` doit afficher `status: "ok"` avec `supabase`, `r2`, `vps`, `youtubeOAuth`, `encryption` et `paypal` tous à `true`. Tant qu’un élément manque, l’API refuse les opérations sensibles avec `CONFIG_MISSING`.

> Le check GitHub « Workers Builds: 24sou24 » a été désactivé dans le dashboard : un push ne déclenche plus de déploiement Worker. Le déploiement de référence reste `npx wrangler deploy` depuis `apps/worker`.

## 5. PayPal Subscriptions

> Le compte PayPal Business de l’utilisateur est basé aux **États-Unis**, donc éligible. Stripe reste écarté pour un projet basé en Haïti. Toute clé PayPal déjà collée dans un chat doit être **régénérée** dans le dashboard avant usage. Ne jamais coller de secret dans le chat : le script ci-dessous le saisit de façon masquée dans le terminal.

1. Régénérer le secret exposé dans **PayPal Developer Dashboard → Apps & Credentials → Sandbox → STREAM24**.
2. Appliquer la migration `supabase/migrations/0006_paypal_billing.sql` dans l’éditeur SQL Supabase.
3. Depuis `apps/worker`, exécuter :

   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts/provision-paypal.ps1
   ```

   Le script demande le client ID, le secret régénéré, puis crée le produit `STREAM24`, les plans Pro (9,99 USD/mois) et Business (29,99 USD/mois) ainsi que le webhook `https://stream24-api.jftv1468.workers.dev/api/billing/webhook`. Il écrit les IDs et le secret dans `.dev.vars` sans les afficher.
4. Envoyer les secrets puis déployer manuellement le Worker :

   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts/push-secrets.ps1
   npx wrangler deploy
   ```

5. Vérifier le flux sandbox : `POST /api/billing/checkout`, approbation avec un compte acheteur sandbox, réception du webhook signé, puis `GET /api/billing/status` doit indiquer `plan.code = "pro"` et les quotas Pro. Le navigateur ne reçoit jamais le secret PayPal, seulement l’URL d’approbation.
6. Ne passer `PAYPAL_MODE` à `live` et ne recréer produits/plans/webhook en live qu’après validation complète du quota d’egress et d’une vraie diffusion YouTube.

## 6. Google OAuth

1. Activer **YouTube Data API v3**.
2. Créer un *OAuth client ID* de type Web application.
3. Ajouter l’URI autorisée `https://stream24-api.jftv1468.workers.dev/api/youtube/oauth/callback`.
4. Ajouter `https://stream24-app.pages.dev` comme origine autorisée si demandé.
5. Passer l’application OAuth en production ou ajouter les comptes de test.
6. Connecter une chaîne depuis l’interface, puis vérifier que les jetons sont chiffrés dans `youtube_channel_tokens` et qu’aucun secret n’est renvoyé au navigateur.

## 7. Pages (frontend)

Le projet `stream24-app` est créé depuis `https://github.com/jonet10/24sou24.git` et déployé sur `https://stream24-app.pages.dev`. Le nom `stream24` étant déjà pris mondialement, Cloudflare proposait `stream24-55w.pages.dev` ; le nom retenu est donc `stream24-app`.

1. Preset : **Next.js (Static HTML Export)** ; branche de production `main`.
2. Build command : `npm run build -w @stream24/web` ; output : `apps/web/out`.
3. Variables publiques compilées au build (elles ne sont pas secrètes) : `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_WORKER_API_URL`.
4. **Piège rencontré** : `.env.local` contenait `NEXT_PUBLIC_WORKER_API_URL=http://localhost:8787`, valeur figée dans l’export statique ; le site déployé appelait donc localhost. La correction est triple :
   - `apps/web/.env.production.local` (ignoré par Git) fixe l’URL de production et est prioritaire sur `.env.local` lors de `next build` ;
   - `workerBaseUrl()` dans `apps/web/src/lib/api.ts` a un défaut sûr vers `https://stream24-api.jftv1468.workers.dev` ;
   - la commande reproductible est :

   ```powershell
   $env:NEXT_PUBLIC_WORKER_API_URL = 'https://stream24-api.jftv1468.workers.dev'
   npm run build -w @stream24/web
   npx wrangler pages deploy apps/web/out --project-name stream24-app --branch main
   ```

   Vérifier après build que `apps/web/out/_next/static/chunks/*.js` ne contient plus `localhost:8787`.
5. Les déploiements automatiques de la branche `main` et des branches de preview sont désactivés (`production_deployments_enabled: false`, `preview_deployment_setting: none`) : un push ne redéploie pas le site. Le projet reste connecté à Git ; relancer un build manuellement depuis le dashboard quand c’est validé.
6. Si un domaine personnalisé est utilisé pour le Worker, l’ajouter à `connect-src` **et** `media-src` dans `apps/web/public/_headers`. Le fichier est copié dans `out/` à chaque build.
7. La page d’accueil est une landing SaaS : fonctionnalités, fonctionnement, FAQ et trois offres avec tarifs. Les boutons mènent à `/register?plan=<code>` ; le choix est conservé par `/callback?plan=<code>` puis affiché sur `/abonnement`, où l’activation PayPal reste manuelle. `/auth/callback` est conservé pour les anciens e-mails.
8. Le menu principal contient **Abonnement** pour tous les utilisateurs. Pour les administrateurs, il contient aussi **Administration → Comptabilité** (`/admin/comptabilite`), alimentée par `GET /api/admin/accounting`. Sur `/dashboard`, « État de l’infrastructure » n’est chargé et affiché que pour les administrateurs.
9. Vérifier : landing et tarifs, redirection non authentifiée vers `/login`, tableau de bord, `/settings → Gérer mon abonnement`, page `/abonnement`, `/admin/comptabilite` (admin), lecture d’une vidéo de test.

## 8. VPSFree / FFmpeg

Suivre [`vps/README.md`](../vps/README.md) :

- utilisateur non-root, FFmpeg installé, aucun port entrant ouvert ;
- copier les fichiers `vps/stream24_agent.py`, `vps/engine.py` et la configuration ;
- renseigner l’URL du Worker et le même `VPS_SYNC_SECRET` que le Worker ;
- installer l’unité systemd, puis confirmer que `/api/vps/sync` reçoit un heartbeat avec `engine_available: true` ;
- lancer une vraie diffusion YouTube de test. Le statut `En direct` ne doit apparaître qu’après confirmation FFmpeg et heartbeat frais (< 30 s). Ne jamais simuler une diffusion.

### Fly.io (décommissionné, historique)

Le moteur actif est la VM Oracle Always Free `stream24-engine` (`oracle/`), sans
coût d’egress dans la limite Always Free. L’ancienne application Fly
`stream24-engine-jftv1468` est à arrêter/supprimer depuis le dashboard Fly ; son
jeton `FlyV1` exposé est révoqué. Voir [`fly/README.md`](../fly/README.md) :

- `fly.toml` à la racine, `fly/Dockerfile` (Python 3.12 + FFmpeg), aucun service entrant ;
- `fly secrets set` alimenté par `fly/deploy.ps1` depuis `.dev.vars`, sans afficher le secret ;
- region `iad`, `shared-cpu-1x` 512 Mo, pas d’auto-stop ;
- le compte Fly doit avoir une carte bancaire (essai terminé) ;
- l’egress YouTube reste facturé (~0,02 $/Go en Amérique du Nord/Europe).

## 9. Acceptance finale

- [ ] `/health` : tous les indicateurs à `true`.
- [ ] RLS et grants vérifiés en SQL ; secrets exposés pivotés.
- [ ] Import vidéo → `ready` → aperçu servi par le Worker avec `Range`.
- [ ] `reserve_egress()` refuse un dépassement sans créer de ligne `usage_records`.
- [ ] Checkout PayPal sandbox → webhook vérifié → plan Pro actif → quotas Pro.
- [ ] Chaîne YouTube connectée, diffusion réelle démarrée, `live` confirmé par FFmpeg.
- [ ] `pause`, `restart`, `stop` et arrêt forcé admin cohérents avec l’état réel du moteur.
- [ ] Journaux sans clé RTMP, sans signature et sans URL signée.
- [ ] Aucun secret dans Git, aucun déploiement automatique non validé.
