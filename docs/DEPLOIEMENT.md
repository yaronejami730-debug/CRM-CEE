# Procédure de déploiement : à suivre à CHAQUE mise en ligne

Objectif : mettre en ligne sans rien casser pour le bureau, la saisie, les techniciens, les calibreurs et les clients.

Ce qui est en ligne :

- **Site et applications** (CRM, /saisie, /tech, /calibreur, portail client /c/, suivi) : Vercel, équipe `parebriseexpress521-9940`, projet `express-pb`. Adresse : https://www.expressparebrise.io. Depuis le 11/12/2026, https://express-pb.vercel.app redirige vers www (vercel.json « redirects »).
- **Base et fonctions** : Supabase, projet `gbzzhhdoxynjwwpxzvff` (EPPBRISE).
- **Tâches planifiées** : pg_cron dans la base. Il n'y a aucun cron sur Vercel.

Le script `scripts/verif-deploiement.sh` fait toutes les vérifications automatiques. **Il ne déploie rien et n'écrit rien en base.**

```bash
bash scripts/verif-deploiement.sh avant <commit>      # avant : git, règles, types, tests, compilation, incohérences, fonctions à redéployer
bash scripts/verif-deploiement.sh base               # avant et après, base en lecture seule : SQL appliqués, tâches planifiées, secrets, fonctions en ligne
bash scripts/verif-deploiement.sh apres              # après : pages, manifestes, service worker, fonctions
bash scripts/verif-deploiement.sh fonctions <commit> # seulement la liste des fonctions à redéployer depuis <commit>, avec la commande exacte de chacune
```

`<commit>` = le commit de la **dernière mise en ligne** (pas `origin/main`). Sans lui, le script prend `origin/main` et ne voit que le travail non poussé : une fonction poussée mais jamais déployée passerait inaperçue (le script l'affiche en « À VOIR »). Pour la retrouver, la section 5 de `base` compare la date de chaque fonction en ligne au dernier commit qui la touche.

Chaque ligne affiche **OK**, **ÉCHEC** (on ne déploie pas, ou on revient en arrière) ou **À VOIR** (à lire, sans forcément bloquer).

---

## Résumé en 10 étapes

1. `git status` vide, tout est commité et poussé (sinon : `git stash -u` du travail en cours, et `git stash pop` à la fin).
2. Lancer `bash scripts/verif-deploiement.sh avant <commit-derniere-mise-en-ligne>` : **0 échec**.
3. Lancer `bash scripts/verif-deploiement.sh base` pour savoir quels SQL manquent en production et quelles fonctions en ligne sont en retard.
4. **SQL** d'abord : appliquer les fichiers manquants, dans l'ordre de leurs numéros.
5. **Secrets** nouveaux, s'il y en a (un secret JSON se pose en base64).
6. **Fonctions** ensuite : seulement celles listées par l'étape 2 (section 7), avec **la commande affichée par le script** (certaines exigent `--no-verify-jwt`, voir 2.3), une à la fois.
7. **Site** en dernier : compilation Vercel `prebuilt` depuis un dossier sans `.git`.
8. Lancer `bash scripts/verif-deploiement.sh apres` : **0 échec**, et le bundle servi est celui compilé ici.
9. Relancer `bash scripts/verif-deploiement.sh base` : les tâches planifiées passent, pg_net ne renvoie que des 200.
10. Contrôle à la main par public (section 4), en commençant par l'iPhone.

Pourquoi cet ordre (SQL, puis fonctions, puis site) : une fonction ou un écran qui appelle une colonne ou une fonction SQL absente plante. Les SQL du projet sont en général écrits pour être compatibles avec l'ancien code (`if not exists`, `create or replace`) : on peut alors les appliquer avant le reste. **Le vérifier dans chaque fichier** : un `drop`, un `rename`, un changement de paramètres d'une fonction SQL ou un `not null` ajouté casse l'ancien code tant que le nouveau n'est pas en ligne.

---

## 1. AVANT : vérifications

### 1.1 Git propre et poussé

```bash
git status                       # rien
git fetch && git status -sb      # pas de « ahead » ni de « behind »
git log --oneline origin/main -5
```

**Important** : `vercel build` compile le dossier tel qu'il est, **avec les fichiers non commités**. Si un autre travail est en cours (par exemple dans `src/marge/`), il partirait en ligne à moitié fini. Pour l'éviter :

```bash
git stash -u        # met de côté le travail en cours
# … déploiement …
git stash pop       # le remet
```

### 1.2 Types, tests, compilation

```bash
npx tsc --noEmit          # 0 erreur
npx vitest run            # tous les tests passent (1050 le 11/12/2026, travail en cours compris)
npx vite build            # compilation des 3 pages : app, saisie, tech
```

Le script `avant` fait les trois et contrôle aussi le résultat :

- chaque page HTML charge son bundle ;
- `dist/saisie.html` ne contient pas le manifeste du CRM ;
- `dist/sw.js` importe `push-sw.js` et n'appelle pas `clientsClaim()` ;
- le bundle principal reste sous la limite de précache (`maximumFileSizeToCacheInBytes` = 3 000 000 octets, contrôlé à 2 900 Ko ; il fait environ 830 Ko) ;
- chaque destination locale des `rewrites` de `vercel.json` existe dans `dist/` (`/app`, `/saisie`, `/tech`, `/tech/guide.pdf`, les 3 manifestes des liens) ;
- les 4 manifestes (CRM, saisie, technicien, calibreur) sont du JSON valide, leurs icônes existent, et leur `theme_color` est identique au `<meta name="theme-color">` de la page qui les charge (sinon la barre d'état et l'écran de lancement de l'app installée n'ont pas la même couleur).

Il lance aussi `deno check` sur les fonctions. Le 11/12/2026, 6 erreurs de type existaient déjà (apporteur-lead:89, client-portal:183/197/230/273, secure-docs:117 : un type Uint8Array passé à fetch, sans effet à l'exécution). Il faut seulement vérifier qu'il n'y en a pas de **nouvelles**.

### 1.3 Règles absolues contrôlées par le script

- Pas d'option `lock` dans `createClient` (`src/supabase.ts`, `src/saisie/webApp.ts`). Elle a provoqué le « Chargement… » interminable sur Safari le 4/11/2026.
- Service worker en `registerType: 'prompt'`, sans `skipWaiting: true` ni `clientsClaim: true`.
- `navigateFallback: '/app'` (jamais `/app.html`, que Vercel redirige, et Safari refuse une page redirigée).
- Manifeste de /saisie écrit dans `saisie.html` (l'iPhone le lit au chargement, pas après le JavaScript).

### 1.4 Incohérences front / fonctions / base

**Fonctions RPC appelées mais jamais créées** (le script le fait) :

```bash
grep -rhoE "\.rpc\(\s*['\"][a-z_0-9]+['\"]" src supabase/functions | grep -oE "['\"][a-z_0-9]+['\"]" | tr -d "'\"" | sort -u \
 | while read f; do grep -qiE "function +(public\.)?\"?$f\"? *\(" supabase/*.sql || echo "ABSENTE : $f"; done
```

**Fonctions Edge appelées mais absentes du dépôt** (le script le fait) : chaque `functions.invoke('x')` ou `/functions/v1/x` du front et des fonctions doit correspondre à `supabase/functions/x/index.ts`, sinon 404 à l'appel.

```bash
grep -rhoE "functions\.invoke\(\s*['\"\`][a-z0-9-]+['\"\`]|functions/v1/[a-z0-9-]+" src supabase/functions | grep -oE "[a-z0-9-]+['\"\`]?$" | tr -d "'\"\`" | sort -u \
 | while read f; do [ -f supabase/functions/$f/index.ts ] || echo "ABSENTE : $f"; done
```

**Tables ou vues utilisées mais créées dans aucun SQL** (le script le fait, en « À VOIR ») : chaque `.from('x')` (hors stockage) doit avoir un `create table` ou `create view` dans `supabase/*.sql`.

**SQL non appliqués en production** (lecture seule). Le script `base [N]` lit les N derniers fichiers `supabase/NNN_*.sql`, en tire les fonctions, tables, vues et colonnes créées, et vérifie leur présence en base. À la main, pour un objet précis :

```bash
supabase db query --remote=gbzzhhdoxynjwwpxzvff --read-only "
  select to_regclass('public.rdv_creneaux') is not null as table_ok,
         exists (select 1 from pg_proc where proname = 'rdv_creneau_reserver') as fonction_ok,
         exists (select 1 from information_schema.columns where table_name = 'dossiers' and column_name = 'dest_prevenu_at') as colonne_ok"
```

Un objet signalé absent peut aussi avoir été supprimé par un SQL plus récent : regarder le fichier avant de conclure.

**Secrets requis** : le script `base` compare les noms lus dans le code (`env('…')`, `Deno.env.get('…')`) à `supabase secrets list` et ne garde que les **noms**. La commande renvoie aussi une empreinte des valeurs : ne jamais la copier dans un document ni dans une conversation. Plusieurs secrets ont une valeur de repli dans le code (par exemple `TECH_CODE`, qui vaut 2600 par défaut, ou `EQUIPE_ALERT_EMAIL`, qui se rabat sur `LEAD_NOTIFY_EMAIL` puis sur l'expéditeur Brevo). Un « À VOIR » n'est donc bloquant que si la fonction concernée a été modifiée.

### 1.5 Quelles fonctions redéployer

Une fonction doit être redéployée dès qu'un fichier qu'elle importe a changé, même indirectement : `_shared/*.ts`, `client-portal/lib.ts` (importé par saisie-dossier), etc. La commande suivante calcule ces dépendances à partir des imports :

```bash
bash scripts/verif-deploiement.sh fonctions <commit-de-la-derniere-mise-en-ligne>
# exemple réel du 11/12/2026 : bash scripts/verif-deploiement.sh fonctions d72a88a
#   document-lecture  (_shared/lecture-documents.ts)
#   leadgold  (saisie-dossier/lib.ts)
#   saisie-dossier  (saisie-dossier/index.ts saisie-dossier/lib.ts)
#   Commandes (une à la fois, depuis la racine du dépôt, lancées par le propriétaire) :
#     supabase functions deploy document-lecture --remote=gbzzhhdoxynjwwpxzvff --use-api
#     supabase functions deploy leadgold --remote=gbzzhhdoxynjwwpxzvff --use-api --no-verify-jwt
#     supabase functions deploy saisie-dossier --remote=gbzzhhdoxynjwwpxzvff --use-api --no-verify-jwt
```

Les fichiers non commités sont toujours comptés. Sans argument, la référence est `origin/main` (voir l'avertissement en tête).

Rappels utiles :

- `leadgold` importe `saisie-dossier/lib.ts` : toute modification de ce fichier impose de redéployer **aussi** `leadgold`.
- `saisie-dossier` appelle la fonction `technicien` pour le moteur de rendez-vous (`crm_rdv_*`). Une modification de `technicien` peut donc casser les rendez-vous de la saisie.
- La tâche `rappels-clients` appelle `rappels`, qui appelle `technicien` chaque minute.
- Si `supabase/config.toml` change (`verify_jwt`), redéployer les fonctions concernées. Sans `verify_jwt = false`, une fonction appelée par pg_cron, un webhook ou un lien public répond 401.

---

## 2. Commandes de déploiement

Les déploiements sont lancés **par le propriétaire** : le classifieur refuse que Claude les lance. **Une commande à la fois**, jamais enchaînées avec `&&`.

### 2.1 SQL (en premier)

Méthode habituelle : coller dans l'éditeur SQL de Supabase (Dashboard → SQL Editor → Run) le fichier `supabase/_a_coller_NNN.sql` **s'il existe** (il n'y en a que pour certains numéros, de 69 à 151), sinon le fichier `supabase/NNN_*.sql` lui-même. Les fichiers `_a_coller_<nom>.sql` (bonamy, grondin, jeannot…) sont des corrections de données ponctuelles : ne jamais les recoller.

Méthode par la ligne de commande, **seulement si le propriétaire le demande lui-même** :

```bash
supabase db query --remote=gbzzhhdoxynjwwpxzvff --yes -f supabase/157_xxx.sql
```

Ensuite, vérifier : `bash scripts/verif-deploiement.sh base`. Il faut 0 objet absent.

### 2.2 Secrets (si nouveaux)

```bash
supabase secrets set --remote=gbzzhhdoxynjwwpxzvff NOM=valeur
```

Un secret au format JSON (par exemple `VAPID_KEYS`) se pose **en base64**, jamais en JSON brut dans un fichier env, car les guillemets s'y cassent :

```bash
supabase secrets set --remote=gbzzhhdoxynjwwpxzvff VAPID_KEYS="$(base64 < cles.json | tr -d '\n')"
```

### 2.3 Fonctions (ensuite)

Depuis la racine du dépôt (pour que `supabase/config.toml` et son `verify_jwt` soient pris en compte), **une commande par fonction listée en 1.5** :

```bash
supabase functions deploy saisie-dossier --remote=gbzzhhdoxynjwwpxzvff --use-api
```

- **`--no-verify-jwt` obligatoire pour `crm-outils`, `leadgold` et `leads-pub`** : elles sont en `verify_jwt=false` en production, mais **absentes de `supabase/config.toml`** (constaté le 11/12/2026). Sans l'option, le redéploiement les passe en `verify_jwt=true` et elles répondent 401 (webhook Leadgold via `/api/leadgold`, remontée pub, outils du CRM). La commande affichée par `fonctions` l'ajoute déjà. Solution durable : les ajouter à `config.toml` (décision du propriétaire).
- Ne jamais lancer `supabase functions deploy` sans nom : ça redéploie **toutes** les fonctions, y compris technicien.
- `technicien` sert à la fois l'app technicien **et** l'app calibreur, et la saisie et `rappels` en dépendent : ne la redéployer que si elle a changé, puis tester un RDV depuis la saisie et ouvrir un lien technicien et un lien calibreur.
- `--use-api` compile la fonction sur le serveur, sans Docker.
- Si le CLI répond 403 : `~/.supabase/access-token` est le jeton d'un autre compte. Se reconnecter avec `supabase login`, sur le compte EPPBRISE.

### 2.4 Site (en dernier) : Vercel `prebuilt`

Vercel refuse les déploiements lancés depuis le dépôt (« commit author doesn't have permission ») : l'auteur git n'est pas membre de l'équipe. La parade : compiler ici, puis envoyer le résultat depuis un dossier **sans `.git`**.

```bash
# 0. être connecté au bon compte (une fois) : npx vercel login
npx vercel whoami     # doit répondre le compte de l'équipe parebriseexpress521-9940

# 1. compiler la version de production (lance npm run build = tsc + vite build, avec les variables de .vercel/.env.production.local)
npx vercel build --prod --scope parebriseexpress521-9940

# 2. copier le résultat dans un dossier sans .git
D="$(mktemp -d)"; mkdir -p "$D/.vercel"
cp .vercel/project.json "$D/.vercel/"
cp -R .vercel/output "$D/.vercel/"

# 3. envoyer (depuis ce dossier)
cd "$D"
npx vercel deploy --prebuilt --prod --scope parebriseexpress521-9940 --yes
```

- Toujours passer par `npx vercel` : le raccourci Homebrew `vercel` est cassé.
- `scripts/vercel-express.sh` garde **sa propre session** (`~/.vercel-express`), distincte de celle de `npx vercel`. Ne pas mélanger les deux : si on se connecte avec l'un, toutes les commandes de la séance passent par le même.
- Si `.vercel/.env.production.local` manque (variables `VITE_SUPABASE_URL`, etc.) : `npx vercel pull --yes --environment=production --scope parebriseexpress521-9940`.
- La commande affiche l'adresse du déploiement (`https://express-pb-xxxx.vercel.app`). **La noter** : elle sert au retour arrière.

---

## 3. APRÈS : tests automatiques

```bash
bash scripts/verif-deploiement.sh apres                                 # www.expressparebrise.io
curl -sI https://express-pb.vercel.app/crm | grep -i '^location: https://www.expressparebrise.io/crm'   # la redirection marche
bash scripts/verif-deploiement.sh base                                  # tâches planifiées, pg_net
```

Ce que `apres` vérifie :

| Contrôle | Attendu |
|---|---|
| `/`, `/crm`, `/crm/dossiers`, `/c/…`, `/suivi/…`, `/apporteur/…`, `/disponibilite-calibrage`, `/reset-password` | 200, HTML, `/assets/main-*.js`, `<link rel="manifest" href="/manifest.webmanifest">` |
| `/app` | 200 **sans redirection** : c'est la page de repli du service worker hors ligne |
| `/mentions-legales`, `/politique-de-confidentialite` | 200 (pages statiques) |
| `/guide` | 200 `application/pdf` (guide du technicien) |
| `/saisie/…/`, `/tech/…/`, `/calibreur/…/` | 200, HTML, même bundle, manifeste **relatif** `manifest.webmanifest` (jamais celui du CRM) |
| bundle `/assets/main-*.js` | 200 `application/javascript`, et c'est le même que dans `dist/app.html` (sinon le déploiement n'est pas celui qui vient d'être compilé) |
| `/assets/inexistant.js` | **404** (si la page HTML était renvoyée à la place : « Unexpected token < » puis page blanche) |
| 4 manifestes (`/manifest.webmanifest`, `/saisie|tech|calibreur/<x>/manifest.webmanifest`) | 200 `application/manifest+json`, JSON valide, `start_url` et icônes |
| `/sw.js` | `Cache-Control: max-age=0`, importe `push-sw.js`, sans `clientsClaim()` |
| `/push-sw.js` | 200 |
| chaque fonction, en `OPTIONS` | 204. 405 est normal pour celles appelées seulement par pg_cron ou un webhook (lead-followup, leadgold, leads-pub, meta-leads, meteo-recheck, relance-lien, retention-cleanup). 503 « not configured » = secrets absents (À VOIR). 404 = fonction non déployée. Autre 5xx = fonction cassée. |

Ce que `base` vérifie après coup :

- Objets (fonctions, tables, vues, colonnes) des N derniers SQL présents en base.
- Tâches planifiées : la liste attendue est **tirée du dépôt** (appels `cron.schedule` de `supabase/*.sql` et `scripts/crons-supabase.sh`). Au 11/12/2026 : `rappels-clients` (chaque minute, appelle aussi technicien), `etapes-auto` (*/10), `relance-leads` (*/5), `relance-lien` (*/10), `ringover-contacts` (chaque minute), `leadgold-tirer` (10 s), `purge-rgpd` (03:15), `meteo-recheck` (chaque heure). Une tâche en base mais créée par aucun fichier est signalée aussi.
- Réponses `net._http_response` de la dernière heure. Des **401** veulent dire que le secret de la tâche est différent de celui de la fonction. Des **404** veulent dire qu'une fonction n'est pas déployée.
- Secrets lus par le code mais absents de Supabase (noms seulement).
- Fonctions en ligne (`supabase functions list`) : fonction jamais déployée (ÉCHEC), `verify_jwt` différent de `config.toml`, et code commité **après** le dernier déploiement de la fonction (« à redéployer ? »).

Ne pas appeler `saisie-dossier` en boucle pour tester : sa limite par empreinte d'IP est partagée avec les vrais utilisateurs (60 par heure dans la version en ligne au 11/12/2026 ; relevée à `PLAFOND_IP_HEURE` = 6000 dans le travail en cours de `saisie-dossier/lib.ts`, pas encore déployé).

---

## 4. Contrôle manuel par public (10 minutes)

Ouvrir sur **iPhone d'abord** : c'est là que les problèmes de cache et de manifeste se voient.

### Bureau : CRM sur ordinateur

- https://www.expressparebrise.io/crm : connexion, puis tableau de bord sans « Chargement… » qui dure (plus de 6 s = anomalie).
- Ouvrir un dossier : pièces, messagerie, onglet Marge, moteur de rendez-vous.
- Le bandeau « Nouvelle version disponible · Mettre à jour » apparaît sur un onglet resté ouvert depuis avant le déploiement. Cliquer dessus : la page se recharge dans la nouvelle version.

### Bureau : CRM installé sur l'iPhone (icône « Express PB »)

- Ouvrir l'icône. Si le bandeau « Mettre à jour » apparaît, cliquer dessus (« Recharger » seul **n'installe pas** la nouvelle version).
- Contrôler : connexion conservée, barre d'onglets du bas visible et cliquable, liste des dossiers, Leads avec sa pastille.
- Mode avion, puis rouvrir l'app : la coquille s'affiche et le bandeau « hors ligne » apparaît, sans page Safari d'erreur.

### Saisie : web app de l'écran d'accueil (icône « EPB Dossiers »)

- Ouvrir l'icône. Elle se met à jour toute seule en arrière-plan quand aucune saisie n'est en cours. Fermer l'app, la rouvrir.
- Code d'accès (3103), puis Rechercher, une fiche, la messagerie, l'agenda et les leads. Prendre un rendez-vous de test (il passe par la fonction technicien).
- **Notifications** : depuis le CRM, écrire un message sur un dossier. La notification arrive sur l'iPhone, et le clic ouvre la bonne fiche.
- Vérifier que l'icône ouvre toujours `/saisie/<jeton>/` (avec la barre oblique finale), en plein écran.

### Technicien : `/tech/<jeton>/` (lecture seule pour nous : on regarde, on ne modifie pas)

- Ouvrir le lien d'un technicien de test, avec son code : liste des interventions, une intervention, prise de photo par la caméra, bouton Lire du guide (`/guide` = PDF).
- Depuis l'icône de l'écran d'accueil (« EPB Technicien ») : elle rouvre bien `/tech/<jeton>/`, en plein écran.

### Calibreur : `/calibreur/<jeton>/` (même page `tech.html`, même lecture seule)

- Ouvrir le lien d'une entreprise : liste des calibrages, « Je la prends », dépôt du rapport.
- Icône « EPB Calibreur » : elle rouvre `/calibreur/<jeton>/`.

### Client : portail `/c/<jeton>` et suivi `/suivi/…`

- Depuis un dossier test (contact test 07 83 25 91 57), envoyer le lien, l'ouvrir sur téléphone, déposer une pièce. La pièce apparaît dans le CRM et dans la saisie.
- Le lien de suivi s'ouvre (code SMS/e-mail s'il est exigé).

### Partenaires : apporteur `/apporteur/<jeton>` et `/disponibilite-calibrage`

- Les deux pages s'affichent sans connexion au CRM.

### Site public

- https://www.expressparebrise.io/ : ouvre l'application, qui renvoie vers la connexion du CRM (`/crm`). Les pages légales `/mentions-legales` et `/politique-de-confidentialite` s'affichent.

Astuce : `bash scripts/verif-deploiement.sh apres` couvre déjà toutes ces adresses côté serveur (page, bundle, manifeste). Le contrôle à la main sert à voir ce que le serveur ne voit pas : connexion, cache du téléphone, notifications, caméra.

---

## 5. Pièges connus

| Piège | Symptôme | Ce qu'il faut savoir |
|---|---|---|
| **Verrou Safari** (option `lock` de supabase-js) | « Chargement… » sans fin, une fois sur quatre | Ne jamais remettre `auth: { lock: … }` dans `createClient`. Diagnostic dans Safari : `await navigator.locks.query()`. |
| **Service worker en mode « prompt »** et vieux cache | Le téléphone garde l'ancienne version après le déploiement | Normal : la nouvelle version attend le clic sur « Mettre à jour ». « Recharger » et la barrière d'erreur font un simple `location.reload()`, qui **ne l'active pas**. Ne pas remettre `skipWaiting`/`clientsClaim` (rechargements surprises en pleine saisie). En dernier recours dans Safari : fermer les onglets et vider les caches du site (`caches.delete`). |
| `/app.html` comme page de repli | Safari : « Response served by service worker has redirections » | Le repli doit rester `/app` (Vercel redirige `/app.html` en 308 à cause de `cleanUrls`). |
| **Manifeste iPhone** | Icône qui ouvre la mauvaise page, ou pas en plein écran | L'iPhone lit le `<link rel="manifest">` du HTML **servi**, au chargement. Le modifier en JavaScript ne sert à rien. Un lien `/saisie/<jeton>` sans « / » final donne un manifeste relatif faux : tous les liens envoyés doivent finir par « / ». |
| Icônes en cache 1 an (`immutable`) | Une nouvelle icône ne s'affiche pas | Changer le **nom du fichier** de l'icône, pas seulement son contenu. |
| **Secret JSON** | Fonction en erreur au démarrage (`JSON.parse`) | Poser le secret en base64. |
| **Page blanche** | Écran vide ou écran « Recharger » / « Une nouvelle version est disponible » | Souvent un morceau de code (`/assets/…js`) introuvable après le déploiement : cliquer sur le bandeau « Mettre à jour ». Si ça touche tout le monde : retour arrière (ci-dessous). |
| Fonction déployée sans `verify_jwt = false` | 401 sur pg_cron, sur la saisie, sur le portail, sur le webhook Leadgold | Déployer depuis la racine du dépôt, pour que `supabase/config.toml` soit lu, **et** ajouter `--no-verify-jwt` pour `crm-outils`, `leadgold`, `leads-pub` (absentes de `config.toml`). |
| Fonction technicien | Rendez-vous de la saisie, relances, apps technicien et calibreur cassés | La saisie et `rappels` dépendent d'elle : la redéployer seulement si elle a changé, puis tester un RDV depuis la saisie. |
| Couleur du manifeste ≠ `theme-color` de la page | Barre d'état et écran de lancement de couleurs différentes sur l'app installée | Corrigé pour le CRM le 11/12/2026 ; encore vrai pour `saisie/tech/calibreur.webmanifest` (`#CF3A12` contre `#FAF7F5`). Le script `avant` le signale. |
| Limite de fréquence de la saisie | « Trop de demandes » (429), app figée | Par empreinte d'IP, partagée entre tous les utilisateurs du bureau (même box) : 60/h en ligne au 11/12/2026, 6000/h une fois `saisie-dossier` redéployée. Ne pas faire de tests de charge. |

---

## 6. Retour arrière

**Site (le plus fréquent)** : remettre en ligne le déploiement précédent, sans recompiler.

```bash
npx vercel ls express-pb --scope parebriseexpress521-9940            # liste, le plus récent en haut
npx vercel rollback https://express-pb-ANCIEN.vercel.app --scope parebriseexpress521-9940
# ou bien : npx vercel promote https://express-pb-ANCIEN.vercel.app --scope parebriseexpress521-9940
```

Sur le forfait gratuit (Hobby) de Vercel, `rollback` ne revient qu'au déploiement de production **précédent** ; pour un plus ancien, utiliser `promote`. Après un `rollback`, Vercel désactive la mise en production automatique des déploiements suivants jusqu'à un `promote` (ou un nouveau `deploy --prod`).

Ensuite, relancer `bash scripts/verif-deploiement.sh apres`. Les téléphones verront le bandeau « Mettre à jour » vers l'ancienne version.

**Fonction** : la redéployer depuis le commit précédent, dans une copie à part du dépôt.

```bash
git worktree add /tmp/epb-retour <commit-precedent>
cd /tmp/epb-retour
supabase functions deploy <nom> --remote=gbzzhhdoxynjwwpxzvff --use-api     # + --no-verify-jwt pour crm-outils, leadgold, leads-pub
cd - && git worktree remove /tmp/epb-retour
```

**SQL** : il n'y a pas de retour automatique. Certains fichiers ont un script de retour dans `supabase/down/NNN_*.down.sql`. Le plus souvent, on garde le SQL : il est compatible avec l'ancien code, puisque les colonnes ajoutées sont simplement ignorées.

---

## 7. État constaté le 11/12/2026 (à corriger hors déploiement)

- `meta-leads` répond 503 « not configured » : les secrets `META_APP_SECRET`, `META_VERIFY_TOKEN` et `META_PAGE_TOKEN` sont absents. Les leads Meta n'arrivent donc pas par webhook.
- La tâche planifiée `meteo-recheck` est absente de `cron.job`, et le secret `METEO_RECHECK_SECRET` aussi. L'alerte météo horaire ne tourne pas. Elle s'installe avec `scripts/crons-supabase.sh` (à lancer par le propriétaire) ; attention, ce script **régénère aussi** les secrets de `relance-leads` et `purge-rgpd`.
- `crm-outils`, `leadgold` et `leads-pub` sont en `verify_jwt=false` en ligne mais absentes de `supabase/config.toml` (voir 2.3).
- 9 fonctions ont du code commité après leur dernier déploiement (surtout le commit `bbb951a` du 09/12, qui modifie `_shared/mails-equipe.ts`) : admin-users, apporteur-lead, client-portal, docs-verified-sms, lead-followup, meteo-recheck, send-lieu-sms, send-password-reset, plus document-lecture (commit d72a88a). Elles tournent donc avec l'ancienne version de ces fichiers partagés : à redéployer au prochain passage si le changement les concerne.
- Les manifestes des liens (saisie, technicien, calibreur) ont un `theme_color` différent du `theme-color` de leur page (voir section 5).
- Les fonctions Edge ont 6 erreurs de type `deno check` anciennes (voir 1.2).
- 23 secrets lus par le code ne sont pas posés (dont les secrets Meta et Google Ads) ; plusieurs ont une valeur de repli.
- Toutes les autres tâches planifiées sont actives et réussies. pg_net : 497 réponses 200 sur la dernière heure, aucune erreur.
- Travail non commité au 11/12 (marge, lecture de documents, saisie) : avec lui, il faudrait redéployer `document-lecture`, `leadgold` et `saisie-dossier`.
