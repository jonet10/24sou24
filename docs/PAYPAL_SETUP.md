# STREAM24 — finalisation PayPal

Ce guide complète [`PRODUCTION.md`](PRODUCTION.md). Aucune valeur secrète ne doit être collée dans un chat : tout se saisit dans le terminal ou dans le dashboard PayPal.

## État vérifié

- [x] Code Worker/frontend adapté à PayPal.
- [x] Secrets déjà disponibles envoyés au Worker `stream24-api` (11 secrets, noms seulement affichés).
- [x] Migration `0006` créée dans le dépôt.
- [x] Migration `0006` appliquée à Supabase et vérifiée : la RPC renvoie `Provider: paypal`.
- [x] URLs d’auth Supabase corrigées : Site URL `https://stream24-app.pages.dev`, redirect URLs `https://stream24-app.pages.dev/**` et `http://localhost:3000/**`.
- [x] Pages reconstruit avec la correction de route : les nouveaux liens d’auth pointent vers `/callback`, pas `/auth/callback`.
- [ ] Identifiants PayPal renseignés dans `.dev.vars`.
- [ ] Worker déployé avec le nouveau code.
- [ ] Test sandbox effectué.

> Le Worker `stream24-api` existe désormais avec ses secrets, mais le code n’a pas été déployé : `/health` renvoie donc 404 tant que `npx wrangler deploy` n’a pas été lancé. Le déploiement reste manuel et doit être validé explicitement.

> Un lien de réinitialisation déjà reçu pointait vers `http://localhost:3000` et contenait un jeton de session réel dans son fragment. Ne pas l’utiliser : demander un nouvel e-mail maintenant que la configuration d’URL est corrigée.

## 1. Régénérer le secret PayPal exposé

1. Ouvrir **PayPal Developer Dashboard → Apps & Credentials → Sandbox**.
2. Sélectionner l’application `STREAM24`.
3. Régénérer le **Secret**. Le client ID peut rester inchangé.
4. Ne jamais coller le secret dans le chat, un ticket ou un fichier suivi par Git.

> Si `provision-paypal.ps1` renvoie `invalid_client` : le script affiche l’environnement utilisé (`sandbox` par défaut). Vérifier que l’application est ouverte dans l’onglet **Sandbox** du dashboard, que le Client ID et le Secret viennent de la même application, et que le secret a été recopié en entier. Si l’application est dans l’onglet **Live**, ne pas la utiliser pour les tests : relancer avec `-Mode live` uniquement en production.

## 2. Appliquer la migration Supabase

Dans **Supabase → SQL Editor**, exécuter le contenu de :

```text
supabase/migrations/0006_paypal_billing.sql
```

Vérifier ensuite depuis `apps/worker` :

```powershell
powershell -ExecutionPolicy Bypass -File scripts\check-billing-rpc.ps1
```

Attendu :

```text
RPC accessible: true
Provider: paypal
Plan: free
```

Si `Provider: (absent)` apparaît encore, la migration n’a pas été appliquée au bon projet Supabase.

## 3. Créer les objets PayPal en sandbox

Depuis `apps/worker` :

```powershell
powershell -ExecutionPolicy Bypass -File scripts\provision-paypal.ps1
```

Le script demande :

- le client ID sandbox ;
- le secret régénéré (saisie masquée) ;
- puis crée le produit `STREAM24`, les plans Pro (9,99 USD) et Business (29,99 USD) et le webhook `https://stream24-api.jftv1468.workers.dev/api/billing/webhook`.

Il écrit dans `.dev.vars` (ignoré par Git) :

```text
PAYPAL_MODE
PAYPAL_CLIENT_ID
PAYPAL_CLIENT_SECRET
PAYPAL_WEBHOOK_ID
PAYPAL_PLAN_PRO
PAYPAL_PLAN_BUSINESS
FRONTEND_URL
```

Si les plans et le webhook existent déjà dans le dashboard, utiliser plutôt :

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup-paypal.ps1
```

## 4. Envoyer les secrets puis déployer

Toujours depuis `apps/worker`, avec le token Cloudflare défini uniquement dans la session courante (voir la section 2 de `PRODUCTION.md`) :

```powershell
$env:CLOUDFLARE_API_TOKEN = 'votre-token-cloudflare'
powershell -ExecutionPolicy Bypass -File scripts\push-secrets.ps1
```

Le déploiement du Worker ne doit être lancé qu’après validation explicite :

```powershell
npx wrangler deploy
```

Vérification :

```powershell
curl https://stream24-api.jftv1468.workers.dev/health
```

Avant configuration complète, `status` reste `degraded` et `missing` peut contenir Google OAuth et PayPal. C’est normal : l’API refuse alors uniquement les opérations qui en dépendent.

## 5. Test sandbox

1. Créer deux comptes de test dans **PayPal Developer Dashboard → Sandbox → Accounts** : un business et un buyer.
2. Se connecter sur `https://stream24-app.pages.dev`, puis ouvrir **Paramètres → Gérer mon abonnement**.
3. Choisir Pro : le navigateur doit être redirigé vers `www.sandbox.paypal.com`, jamais vers un formulaire hébergé par STREAM24.
4. Approuver avec le compte buyer sandbox.
5. Vérifier dans les logs du Worker que le webhook `BILLING.SUBSCRIPTION.ACTIVATED` a été reçu et vérifié.
6. Recharger `/abonnement` : `plan.code` doit passer à `pro` et les quotas doivent changer.

## 6. Passage en live

Ne faire qu’après validation complète du flux sandbox et d’une vraie diffusion FFmpeg :

1. Créer une application live séparée dans PayPal.
2. Recréer produit, plans et webhook en live : les IDs sandbox ne sont pas valables en live.
3. Mettre `PAYPAL_MODE=live` et les nouveaux IDs dans `.dev.vars`.
4. Renvoyer les secrets puis redéployer manuellement.
5. Vérifier `/health` et un premier abonnement réel de faible montant.

## Autres points encore bloqués

- **VPS** : hôte + clé SSH absents. Sans agent, aucun heartbeat réel et aucun statut « En direct ».
- **Google OAuth** : client ID/secret et URI de redirection `https://stream24-api.jftv1468.workers.dev/api/youtube/oauth/callback` à déclarer.
- **Admin** : si l’e-mail de récupération est limité (`email rate limit exceeded`), utiliser `powershell -ExecutionPolicy Bypass -File scripts\reset-admin-password.ps1` depuis `apps\worker` (voir [`SECRET_ROTATION.md`](SECRET_ROTATION.md)). Sinon, passer par `https://stream24-app.pages.dev/forgot-password`. Le lien envoyé depuis le dashboard Supabase pointe vers la racine avec un jeton en fragment que le client PKCE ne traite pas ; ne pas utiliser un lien déjà reçu dans un chat.
- **Pages** : après validation, relancer un build manuel du projet `stream24-app` pour publier le code adapté à PayPal.

Aucune commande de cette checklist ne doit être lancée automatiquement sans validation explicite.
