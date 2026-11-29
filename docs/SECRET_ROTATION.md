# STREAM24 — procedure de rotation des secrets exposés

Runbook à exécuter **manuellement**, dans l’ordre, sur le poste du propriétaire du compte.
Aucune valeur réelle ne doit être collée dans un chat, un ticket, un commit ou un fichier suivi par Git.
Les seules valeurs qui apparaissent ici sont des **espaces réservés** entre chevrons (`<...>`).

Règles générales :

1. Générer chaque nouveau secret depuis le service d’origine ou un gestionnaire de mots de passe, jamais depuis une conversation.
2. Saisir les valeurs directement dans le terminal (`Read-Host -AsSecureString`) ou les coller depuis le gestionnaire, sans les afficher.
3. Révoquer l’ancienne valeur **après** avoir mis à jour tous les consommateurs, sauf quand le service impose une révocation immédiate (cas Supabase et GitHub ci-dessous).
4. Mettre à jour les fichiers locaux ignorés par Git : `apps/worker/.dev.vars` et `apps/web/.env.local`.
5. Vérifier après chaque rotation ; noter la date dans un gestionnaire privé, jamais dans le dépôt.

## 1. Mot de passe administrateur (à faire en premier)

Compte concerné : `jftv1468@gmail.com`, profil `1331e906-5e72-4c34-abb8-9bf76db14798`, rôle `admin`. L’adresse fictive `admin@stream24.app` a été remplacée dans `auth.users` et dans `public.profiles`.

1. **Méthode recommandée, sans e-mail** (contourne `email rate limit exceeded`) : depuis `apps\worker`, lancer

   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\reset-admin-password.ps1
   ```

   Le script lit `SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY` dans `.dev.vars`, demande le nouveau mot de passe en saisie masquée avec confirmation, appelle `PUT /auth/v1/admin/users/<UUID>` et n’affiche jamais la valeur saisie.

2. Si le service d’e-mail de Supabase a encore du quota : utiliser « Mot de passe oublié ? » sur `https://stream24-app.pages.dev/login`. La fiche utilisateur du dashboard ne permet pas de définir directement un mot de passe ; son bouton « Send password recovery » envoie un e-mail et reste soumis à la limite de taux. Le lien envoyé depuis le dashboard pointe vers la racine avec un jeton en fragment : préférer le lien depuis l’application.
3. Stocker le nouveau mot de passe dans un gestionnaire privé, jamais dans le chat ni dans le dépôt.
3. Se connecter sur `https://stream24-app.pages.dev/login` et vérifier l’accès à `/admin` et `/settings`.
4. Confirmer le rôle :

```sql
select email, role from public.profiles where email = 'jftv1468@gmail.com';
```

Si la récupération par e-mail est préférable, utiliser le lien « Mot de passe oublié ? » de la page de connexion (nécessite la configuration SMTP de Supabase).

## 2. Clés API Supabase (exposées dans la conversation)

Anciennes valeurs à considérer comme compromises : la clé `service_role` et la clé publishable/anon collées dans le chat.

1. Supabase → **Project Settings → API** :
   - régénérer la clé **service_role** ;
   - régénérer la clé publique (`sb_publishable_*` ou l’ancienne clé anon).
2. Mettre à jour les consommateurs **avant** de supprimer définitivement les anciennes clés si l’interface propose une période de chevauchement :
   - Worker : `SUPABASE_PUBLISHABLE_KEY` et `SUPABASE_SERVICE_ROLE_KEY` via `npx wrangler secret put <NOM>` ;
   - Pages : variable `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` dans **Settings → Variables and secrets**, puis relancer un build manuel (les déploiements auto sont désactivés) ;
   - local : `apps/worker/.dev.vars` et `apps/web/.env.local` (fichiers ignorés par Git).
3. Révoquer les anciennes clés dans Supabase dès que les nouvelles sont actives.
4. Vérifier : connexion au frontend, `GET /health` (`supabase: true`), `GET /api/billing/status` avec un JWT valide.

## 3. Tokens GitHub (`ghp_*` exposés)

1. GitHub → **Settings → Developer settings → Personal access tokens → Tokens (classic)** : révoquer **tous** les tokens `ghp_*` apparus dans la conversation.
2. Faire de même pour les *fine-grained tokens* et les tokens OAuth d’applications tierces inconnus.
3. Sur Windows, supprimer les identifiants git stockés :

```powershell
cmdkey /list | Select-String github
cmdkey /delete:git:https://github.com
```

4. Se réauthentifier avec le flux officiel (device flow, sans token collé) :

```powershell
gh auth login --web --git-protocol https
gh auth status
git ls-remote origin HEAD
```

5. Vérifier dans Cloudflare → Pages → `stream24-app` → **Git repository** que la connexion GitHub fonctionne encore. Si le webhook est cassé : **Disconnect**, puis **Connect** à nouveau. Cela ne redéploie pas le site tant que les déploiements automatiques restent désactivés.
6. Vérifier qu’il n’existe aucun check `Workers Builds: 24sou24` sur le dernier push.

## 4. Token Cloudflare API et token R2

### Token API Wrangler

Le token fourni pendant la session a déjà été rejeté (`Invalid API Token`) : le supprimer s’il existe encore.

1. Cloudflare → **My Profile → API Tokens** : révoquer les tokens exposés.
2. Créer un token avec le minimum : Account → *Workers Scripts* Edit, *Workers KV Storage* Edit, *R2* Edit, *Account Settings* Read ; ajouter Zone Edit uniquement si un domaine personnalisé est configuré.
3. Dans le terminal uniquement :

```powershell
$secure = Read-Host 'Token Cloudflare' -AsSecureString
$env:CLOUDFLARE_API_TOKEN = [System.Net.NetworkCredential]::new('', $secure).Password
npx wrangler whoami
npx wrangler deploy --dry-run
```

### Token API R2

1. Cloudflare → R2 → **Manage API Tokens** : supprimer le token exposé, en créer un nouveau limité à l’accès **Object Read/Write** sur le bucket `stream24-videos`.
2. Mettre à jour `R2_ACCESS_KEY_ID` et `R2_SECRET_ACCESS_KEY` dans `apps/worker/.dev.vars`, puis les envoyer au Worker :

```powershell
cd apps/worker
powershell -ExecutionPolicy Bypass -File scripts/push-secrets.ps1
```

3. Vérifier `GET /health` (`r2: true`) et l’import d’une vidéo de test (URL PUT signée, puis `complete`).

## 5. Clés cryptographiques de l’application

Noms concernés : `SECRETS_ENCRYPTION_KEY`, `MEDIA_SIGNING_KEY`, `VPS_SYNC_SECRET`.

> **Attention** : `SECRETS_ENCRYPTION_KEY` chiffre les jetons YouTube stockés dans `youtube_channel_tokens`. La remplacer rend les jetons existants illisibles : il faut ensuite reconnecter chaque chaîne via OAuth (ou prévoir une migration de rechiffrement avant la rotation).

Génération locale, sans afficher la valeur :

```powershell
[Convert]::ToBase64String([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
```

Procédure :

1. Générer trois valeurs distinctes et les stocker dans le gestionnaire de secrets.
2. Mettre à jour `apps/worker/.dev.vars` et le fichier de configuration du VPS avec la **même** valeur `VPS_SYNC_SECRET`.
3. Envoyer les secrets au Worker (`push-secrets.ps1`), puis déployer manuellement `npx wrangler deploy`.
4. Redémarrer l’agent VPS et confirmer un heartbeat frais sur `/api/vps/sync`.
5. Reconnecter les chaînes YouTube si `SECRETS_ENCRYPTION_KEY` a changé.
6. Vérifier la lecture d’une vidéo (URL HMAC valable 5 minutes) et l’absence de secret dans les réponses API.

## 6. PayPal

1. **PayPal Developer Dashboard → Apps & Credentials → Sandbox/Live → STREAM24** : régénérer immédiatement tout secret déjà affiché dans un chat. Récupérer la nouvelle valeur uniquement dans le dashboard.
2. Saisir le nouveau secret avec `powershell -ExecutionPolicy Bypass -File scripts/provision-paypal.ps1` (saisie masquée, écriture dans `.dev.vars` sans affichage).
3. Mettre à jour `PAYPAL_CLIENT_SECRET` dans le Worker avec `scripts/push-secrets.ps1`, puis déployer manuellement.
4. Vérifier que le webhook `https://stream24-api.jftv1468.workers.dev/api/billing/webhook` existe toujours et que `PAYPAL_WEBHOOK_ID` correspond à l’environnement utilisé.
5. Les IDs de plans (`PAYPAL_PLAN_PRO`, `PAYPAL_PLAN_BUSINESS`) et le client ID ne sont pas des secrets ; les conserver tels quels.
6. Vérifier en sandbox : `POST /api/billing/checkout`, approbation avec un compte acheteur sandbox, réception du webhook vérifié, puis `GET /api/billing/status` avec `plan.code = "pro"`.

## 7. Google OAuth

1. Google Cloud Console → **APIs & Services → Credentials** : créer un nouvel *OAuth client ID* de type Web application.
2. URI de redirection autorisée : `https://stream24-api.jftv1468.workers.dev/api/youtube/oauth/callback` ; origine autorisée : `https://stream24-app.pages.dev`.
3. Mettre à jour `GOOGLE_CLIENT_ID` et `GOOGLE_CLIENT_SECRET` dans `.dev.vars` puis dans le Worker.
4. Supprimer l’ancien client OAuth une fois le nouveau validé.
5. Reconnecter une chaîne et vérifier que les jetons restent chiffrés et ne sont jamais renvoyés au navigateur.

## 8. Contrôles finaux après rotation

```sh
npm run typecheck
npm test
npm run build -w @stream24/web
npx wrangler deploy --dry-run
py -3 -m unittest discover -s vps/tests -v
```

Puis, dans le navigateur :

- connexion avec le nouveau mot de passe admin ;
- `/health` : tous les indicateurs à `true` ;
- `/settings → Gérer mon abonnement` et `/abonnement` ;
- une vraie diffusion de test avec heartbeat FFmpeg frais (jamais de statut « En direct » simulé) ;
- absence de secrets dans les réponses réseau et dans les chunks JavaScript (seules les variables `NEXT_PUBLIC_*` doivent être publiques).

Le déploiement du Worker et le rebuild Pages restent **manuels** et doivent être validés explicitement.
