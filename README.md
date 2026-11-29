# STREAM24

Plateforme SaaS de diffusion vidéo en direct 24 h/24 et 7 j/7 vers YouTube Live.

> **État : phases 1 à 10 terminées.** Authentification, tableau de bord, RLS, API Worker, vidéos (import R2 signé, aperçu, suppression), chaînes YouTube OAuth avec jetons chiffrés, diffusions pilotées par FFmpeg, états confirmés par heartbeat, journaux, administration, abonnements PayPal Subscriptions et quota d'egress mensuel sont en place. Voir [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Aucune diffusion n'est simulée : sans VPS, R2, YouTube ou secrets configurés, l'application affiche une erreur de configuration explicite.

## Architecture

| Composant | Technologie | Rôle |
| --- | --- | --- |
| Frontend | Next.js 16 (TypeScript, Tailwind CSS 4) en `output: "export"` | Interface française responsive, thème sombre, déployée sur **Cloudflare Pages** (preset *Next.js Static HTML Export*, répertoire `out`) |
| API | **Cloudflare Worker** TypeScript | JWT Supabase, RLS, quotas, URLs R2 signées, OAuth, commandes VPS |
| Données | **Supabase** (Postgres + Auth + RLS) | Comptes, vidéos, chaînes, diffusions, journaux, quotas |
| Stockage | **Cloudflare R2** | Fichiers vidéo, accès par URLs signées |
| Moteur | **VPSFree** Ubuntu/Debian + FFmpeg | Diffusion isolée par UUID, jamais exposée sur Internet |

### Pourquoi un export statique ?

Cloudflare recommande en 2026 `vinext`/Workers pour du Next.js SSR, mais l'infrastructure demandée impose Cloudflare Pages. Le mode **static export** est officiellement supporté par Pages ; tous les appels sensibles passent par le Worker. Le frontend ne contient que des variables `NEXT_PUBLIC_*`.

## Structure

```text
apps/web/        Next.js statique (Pages)
apps/worker/     API Cloudflare Worker
packages/shared/ Types et schémas Zod partagés
supabase/migrations/0001_initial_schema.sql
                0002_video_import_errors.sql
                0003_stream_usage_runs.sql
                0004_explicit_grants.sql
                0005_billing_and_egress.sql
                 0006_paypal_billing.sql
vps/             Agent Linux + moteur FFmpeg + unité systemd
docs/            Architecture et checklist de production (PRODUCTION.md)
```

## Prérequis local

- Node.js >= 20 (testé avec Node 24) et npm
- Python 3 (pour les tests de l'agent VPS)
- Un projet Supabase, un bucket R2, un compte Cloudflare et un VPSFree

## Installation locale

```sh
npm install
cp apps/web/.env.example apps/web/.env.local
cp apps/worker/.env.example apps/worker/.dev.vars
```

Renseignez les fichiers `.env.local` et `.dev.vars` avec vos propres valeurs. **Ne committez jamais ces fichiers** : ils sont ignorés par Git. Les fichiers `.env.example` ne contiennent que des valeurs fictives.

## Base de données

Appliquer dans l'ordre [`0001_initial_schema.sql`](supabase/migrations/0001_initial_schema.sql), [`0002_video_import_errors.sql`](supabase/migrations/0002_video_import_errors.sql), [`0003_stream_usage_runs.sql`](supabase/migrations/0003_stream_usage_runs.sql), [`0004_explicit_grants.sql`](supabase/migrations/0004_explicit_grants.sql) puis [`0005_billing_and_egress.sql`](supabase/migrations/0005_billing_and_egress.sql) et [`0006_paypal_billing.sql`](supabase/migrations/0006_paypal_billing.sql) dans l'éditeur SQL Supabase (ou `supabase db push`).

Ces migrations créent :

- `profiles`, `videos`, `youtube_channels`, `streams`, `stream_logs`, `usage_records` ;
- les tables secrètes `youtube_channel_tokens` et `stream_secrets` (aucun droit `SELECT` pour `authenticated`) ;
- les index, triggers `updated_at`, la création automatique de profil et la fonction `get_dashboard_stats()` ;
- le champ `videos.error_message` pour les raisons d'échec d'import et `usage_records.run_id` pour compter les minutes une seule fois par exécution ;
- les droits explicites `authenticated` / `service_role` nécessaires lorsque le projet n'a pas les grants par défaut du schéma `public` ;
- `plans`, `subscriptions`, `payment_events`, les colonnes PayPal (`profiles.paypal_customer_id`, `subscriptions.paypal_subscription_id`) et les RPC `get_billing_status()` / `reserve_egress()` ;
- les politiques RLS : chaque utilisateur ne voit que ses propres données, les administrateurs sont vérifiés via `is_admin()`.

Dans Supabase → Authentication → URL Configuration, ajouter :

- `http://localhost:3000/**`
- `https://stream24-app.pages.dev/**`

La route réelle de confirmation est `/callback` (le dossier `(auth)` est un groupe de routes et ne fait pas partie de l’URL).

## Développement

```sh
npm run dev:web      # http://localhost:3000
npm run dev:worker   # http://localhost:8787
```

## Vérifications

```sh
npm run typecheck
npm test
npm run build
python3 -m unittest discover -s vps/tests -v   # ou `py -3 -m unittest ...` sur Windows
```

`npm run build` doit produire `apps/web/out/` (frontend statique). Le build échoue volontairement si le code n'est pas valide ; il n'invente jamais de données de diffusion.

## Application des migrations Supabase

Le CLI est configuré dans `supabase/config.toml` (project_id `urxmhyxrmwoyvzxdsntx`). Pour appliquer les 6 migrations sur le projet distant :

```sh
supabase login                                   # une seule fois, ou remplacer SUPABASE_ACCESS_TOKEN par un vrai token sbp_...
supabase link --project-ref urxmhyxrmwoyvzxdsntx # demande le mot de passe DB, à saisir dans le terminal
supabase db push
```

Le mot de passe de la base ne doit jamais être collé dans un chat ni commité. Si le CLI n'est pas utilisable, ouvrir **Supabase → SQL Editor** et exécuter dans l'ordre les fichiers `0001_initial_schema.sql`, `0002_video_import_errors.sql`, `0003_stream_usage_runs.sql`, `0004_explicit_grants.sql`, `0005_billing_and_egress.sql`, `0006_paypal_billing.sql`.

Vérifier ensuite dans **Authentication → URL Configuration** : Site URL = domaine Pages, Redirect URLs = `<domaine Pages>/callback` et `<domaine Worker>/api/youtube/oauth/callback`. Promouvoir le premier admin après inscription :

```sql
update public.profiles set role = 'admin' where email = 'admin@exemple.com';
```

## Mise en production

Suivre la checklist complète et ordonnée dans [`docs/PRODUCTION.md`](docs/PRODUCTION.md) : Supabase/RLS, token Cloudflare, KV, R2/CORS, secrets Worker, PayPal, OAuth Google, Pages, VPS/FFmpeg et acceptance finale. Pour la finalisation PayPal, utiliser le guide dédié [`docs/PAYPAL_SETUP.md`](docs/PAYPAL_SETUP.md). Si des valeurs ont circulé dans un chat ou un ticket, appliquer [`docs/SECRET_ROTATION.md`](docs/SECRET_ROTATION.md) avant la mise en production. Aucun secret réel ne doit être collé dans un chat ni commité.

## Déploiement Cloudflare Pages (frontend)

1. Le code est poussé sur `origin/main` (le CI vérifie uniquement, aucun déploiement automatique).
2. Le projet Pages `stream24-app` est déjà créé depuis `jonet10/24sou24` (branche `main`) et sert `https://stream24-app.pages.dev`. Les déploiements automatiques sont désactivés ; relancer un build manuellement depuis le dashboard après validation.
3. Framework preset : **Next.js (Static HTML Export)**.
4. Build command : `npm run build -w @stream24/web` ; build output : `apps/web/out`.
5. Les variables Production sont renseignées : `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (clé `sb_publishable_*` ; l'ancienne `NEXT_PUBLIC_SUPABASE_ANON_KEY` reste acceptée) et `NEXT_PUBLIC_WORKER_API_URL` = `https://stream24-api.jftv1468.workers.dev`.
6. Le fichier `apps/web/public/_headers` applique CSP, HSTS et les en-têtes anti-clicage ; il est copié automatiquement dans `apps/web/out/` par le build. Si le Worker ou R2 utilise un domaine personnalisé, l'ajouter à `connect-src` / `media-src` de la CSP.

## Déploiement Cloudflare Worker (API)

`apps/worker/.dev.vars` (ignoré par Git) contient déjà les valeurs publiques Supabase et 3 clés générées localement (`SECRETS_ENCRYPTION_KEY`, `MEDIA_SIGNING_KEY`, `VPS_SYNC_SECRET`). Compléter ce fichier avec `SUPABASE_SERVICE_ROLE_KEY`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` et les valeurs PayPal (`PAYPAL_MODE`, `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_WEBHOOK_ID`, `PAYPAL_PLAN_PRO`, `PAYPAL_PLAN_BUSINESS`), puis envoyer le tout d'un coup :

```sh
cd apps/worker
powershell -ExecutionPolicy Bypass -File scripts/push-secrets.ps1
```

Ou, manuellement :

```sh
cd apps/worker
npx wrangler secret put SUPABASE_URL
npx wrangler secret put SUPABASE_PUBLISHABLE_KEY   # ou SUPABASE_ANON_KEY
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
npx wrangler secret put SECRETS_ENCRYPTION_KEY
npx wrangler secret put MEDIA_SIGNING_KEY
npx wrangler secret put VPS_SYNC_SECRET
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put R2_ACCOUNT_ID
npx wrangler secret put R2_ACCESS_KEY_ID
npx wrangler secret put R2_SECRET_ACCESS_KEY
npx wrangler secret put PAYPAL_MODE
npx wrangler secret put PAYPAL_CLIENT_ID
npx wrangler secret put PAYPAL_CLIENT_SECRET
npx wrangler secret put PAYPAL_WEBHOOK_ID
npx wrangler secret put PAYPAL_PLAN_PRO
npx wrangler secret put PAYPAL_PLAN_BUSINESS
# le namespace STREAM24_RATE_LIMIT existe déjà (id 7b2b5dc317da4a1ca4ac9ce60929e41c dans wrangler.toml)
npx wrangler deploy
```

Le bucket R2 `stream24-videos` est créé et son CORS autorise les PUT depuis le domaine Pages :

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

Les credentials R2 ne servent qu'au Worker pour signer les URL ; ils ne sont jamais envoyés au navigateur. La lecture passe par `/api/media/:id` avec une URL HMAC valable 5 minutes, signée par `MEDIA_SIGNING_KEY`.

`GET /health` retourne l'état de configuration (supabase, r2, vps, youtubeOAuth, encryption, paypal) et la liste des éléments manquants. Le tableau de bord l'affiche immédiatement.

### Routes vidéo

| Route | Rôle |
| --- | --- |
| `POST /api/videos/init` | Valide les métadonnées et quotas, crée la ligne `uploading`, renvoie une URL PUT SigV4 (15 min) |
| `PUT <URL R2 signée>` | Envoi direct du fichier par le navigateur, sans secret |
| `POST /api/videos/complete` | Vérifie taille/type MIME via `head()` R2 puis marque la vidéo `ready` |
| `POST /api/videos/:id/fail` | Marque un import en échec avec une raison lisible |
| `GET /api/videos/:id/play-url` | URL de lecture signée HMAC, 5 minutes |
| `GET /api/media/:id?exp=...&sig=...` | Sert le flux R2 (support `Range`) après vérification HMAC |
| `DELETE /api/videos/:id` | Supprime l'objet R2 puis l'enregistrement (RLS) |

### Routes abonnement

| Route | Rôle |
| --- | --- |
| `GET /api/billing/status` | Offre effective, quotas, consommation et plans actifs (JWT requis) |
| `POST /api/billing/checkout` | Crée un abonnement PayPal pour `pro` ou `business` ; renvoie uniquement l'URL d'approbation |
| `POST /api/billing/portal` | Renvoie la page PayPal de gestion des paiements automatiques |
| `POST /api/billing/webhook` | Vérifie la signature PayPal via l'API officielle sur le corps brut, enregistre l'événement de façon idempotente, synchronise `subscriptions` |

La page d'accueil présente les trois offres avec leurs tarifs (Gratuit, Pro 9,99 $/mois, Business 29,99 $/mois) et chaque bouton ouvre `/register?plan=<code>`. L'offre choisie est conservée dans le lien de confirmation (`/callback?plan=<code>`) puis proposée sur `/abonnement` : son activation nécessite toujours un clic explicite vers PayPal. La page **Abonnement** (`/abonnement`, accessible depuis le menu et Paramètres) affiche l'offre, la consommation du mois et les offres disponibles. Le quota d'egress est réservé atomiquement dans `reserve_egress()` avant chaque réponse de `/api/media/:id` : il s'applique donc aux aperçus **et** aux bytes lus par FFmpeg. Sans abonnement actif, les quotas du profil (administrateur inclus) restent appliqués.

Une route de compatibilité `/auth/callback` rend le même service que `/callback` pour les anciens e-mails de confirmation encore envoyés avec cette URL.

### Configuration PayPal

1. En sandbox puis en production, créer un produit `STREAM24` et deux plans mensuels USD. Le script `apps/worker/scripts/provision-paypal.ps1` le fait depuis le terminal et écrit les IDs dans `.dev.vars`.
2. Déclarer le webhook `https://VOTRE-WORKER/api/billing/webhook` avec `BILLING.SUBSCRIPTION.ACTIVATED`, `UPDATED`, `SUSPENDED`, `CANCELLED` et `EXPIRED`. Le script le crée aussi.
3. Renseigner `PAYPAL_WEBHOOK_ID` avec l'ID du webhook ; le secret PayPal reste uniquement dans le Worker.
4. `FRONTEND_URL` doit être l'URL publique de Pages : elle sert aux redirections `return_url` et `cancel_url`.
5. Attendre un webhook confirmé avant de considérer un paiement actif : la page affiche explicitement que l'activation est en attente.

### Routes YouTube

| Route | Rôle |
| --- | --- |
| `GET /api/youtube/oauth/start` | Crée un cookie d'état HttpOnly signé et renvoie l'URL d'autorisation Google |
| `GET /api/youtube/oauth/callback` | Échange le code, lit la chaîne, chiffre les jetons AES-GCM et redirige vers Pages |
| `POST /api/youtube/channels/:id/revoke` | Révoque le jeton chez Google puis supprime les secrets locaux |

Dans Google Cloud Console : activer **YouTube Data API v3**, créer un **OAuth client ID** (Web application) et ajouter comme URI de redirection autorisée `https://stream24-api.jftv1468.workers.dev/api/youtube/oauth/callback`. Le `FRONTEND_URL` du Worker doit pointer vers le site Pages.

### Routes diffusions, VPS et administration

| Route | Rôle |
| --- | --- |
| `POST /api/streams` | Crée une diffusion et chiffre la clé RTMP ; la clé n'est jamais renvoyée |
| `POST /api/streams/:id/command` | `start`, `stop`, `pause`, `restart` : écrit l'état voulu, sans prétendre que le direct est actif |
| `DELETE /api/streams/:id` | Supprime une diffusion arrêtée et son secret |
| `POST /api/vps/sync` | Rapport HMAC de l'agent + actions FFmpeg ; URL R2 signée 24 h et RTMP déchiffré à la volée |
| `GET /api/admin/users` | Liste des profils (rôle admin vérifié côté Worker) |
| `PATCH /api/admin/users/:id` | Modification des quotas et du rôle (auto-rétrogradation refusée) |
| `GET /api/admin/streams` | Vue admin des diffusions avec e-mail du propriétaire |
| `GET /api/admin/accounting` | Comptabilité admin : abonnements payants, revenu mensuel estimé, événements PayPal et consommation du mois |
| `POST /api/admin/streams/:id/force-stop` | Arrêt forcé : le moteur doit quand même confirmer l'arrêt réel |

La page `/admin/comptabilite` (menu **Administration → Comptabilité**) consomme cette route. Les montants sont calculés côté Worker à partir des plans PayPal : aucune donnée bancaire ni payload brut de webhook n'est exposé. Sur le tableau de bord, la section « État de l'infrastructure » est chargée et affichée uniquement pour les administrateurs.

## VPSFree

Voir [`vps/README.md`](vps/README.md). L'agent n'écoute aucun port : il contacte le Worker en HTTPS avec une signature HMAC et s'arrête proprement sur `SIGTERM`. Le moteur `vps/engine.py` lance FFmpeg sans shell, en `stream copy`, avec un UUID par diffusion, des limites systemd et des journaux redactés. Un statut `live` n'est rapporté qu'après confirmation de la sortie par FFmpeg et avec un heartbeat à chaque synchronisation.

## Sécurité

- RLS activée sur toutes les tables de données utilisateur.
- Secrets YouTube et clés RTMP chiffrés AES-GCM côté Worker, jamais exposés au frontend ; les colonnes secrètes n'ont aucune politique `SELECT`.
- JWT vérifié cryptographiquement (JWKS Supabase), pas seulement décodé.
- Limites de débit via KV Cloudflare.
- Validation Zod de toutes les entrées ; types MIME et tailles des vidéos vérifiés avant finalisation.
- Agent VPS sans API entrante ; HMAC + horodatage sur les échanges Worker ↔ VPS.
- URL RTMP et URL R2 signée absentes des journaux : masquage systématique avant écriture, y compris dans les messages renvoyés au Worker.
- `pause` suspend le processus FFmpeg (`SIGSTOP`) : YouTube peut considérer la session comme interrompue. `restart` crée une nouvelle exécution avec une URL R2 fraîche.
- `ProtectProc=invisible`, `NoNewPrivileges`, `PrivateTmp` et limites CPU/RAM dans l'unité systemd.

## Limitations actuelles

- Aucun déploiement ni achat n'a été effectué : les services distants doivent être configurés manuellement avec les instructions ci-dessus.
- L'URL R2 signée fournie au moteur est valable 24 h. Au-delà, l'agent rapporte une erreur et le Worker reprogramme automatiquement une nouvelle exécution tant que l'utilisateur n'a pas demandé l'arrêt.
- Le transcodage n'est pas utilisé : seuls les formats compatibles FLV (MP4/H.264/AAC principalement) peuvent être diffusés en `stream copy`. WebM/MKV/MOV peuvent nécessiter un transcodage à ajouter selon le profil VPS.
