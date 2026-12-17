# Portail client (lien à jeton) et envoi par Brevo

Le client reçoit un lien personnel `https://<votre-domaine>/c/<jeton>`. Sans compte, il déclare son sinistre en **5 étapes guidées, un geste par écran**
(voir « Parcours » ci-dessous) : date du sinistre, carte grise, assurance + attestation, 3 photos du vitrage, récapitulatif.
L'interne voit l'avancement (« 4/5 éléments reçus », étape côté client) dans l'onglet **Infos** du dossier et fait le pré-diagnostic (valider / demander une autre photo).

## Parcours (étape 41, `supabase/41_portail_etapes.sql`)

| # | Écran | Stocké | Bloquant tant que |
|---|---|---|---|
| 1 | **Date du sinistre** (Aujourd'hui · Hier · Une autre date) | `dossiers.date_sinistre` via `portal_save_form` | date ISO, pas dans le futur (jour courant à Paris), ≤ 2 ans |
| 2 | **Carte grise** (scanner : caméra avec détection, galerie ou PDF) | `cl_carte_grise` | pièce reçue et pas « à refaire » |
| 3 | **Assurance** : compagnie (liste ou « Autre ») + attestation (scanner) | `dossiers.assureur`, `cl_memo_assurance` | assureur **et** attestation |
| 4 | **3 photos, une par écran** : 1 gros plan de l'impact (`cl_bris_2`), 2 plan large (`cl_bris_1`), 3 intérieur (`cl_bris_3`) | `photos` (+ `photos.qualite`) | chaque photo reçue |
| 5 | **Récapitulatif** → « Enregistrer ma déclaration » | `portal_declare` | date + 5 pièces + rien « à refaire » (**contrôle serveur**) |
| — | Confirmation (page verte, e-mail + lien de suivi) ; bandeau orange « à refaire » avec « Reprendre » si l'équipe demande une nouvelle pièce après coup | | |

- **Reprise** : l'étape de départ se déduit de l'état serveur (`src/portal/steps.ts`, `startStep`) : déclaration faite → confirmation ; une pièce « à refaire » → son écran ; sinon
  la première étape incomplète. Rien en `localStorage` : deux appareils voient le même point. Retour par `history.pushState` (le geste retour revient à l'étape précédente).
- **Vitrage** : colonne `dossiers.vitrage` (défaut `pare_brise` ; `vitre_avant_gauche`, `vitre_avant_droite`, `vitre_arriere_gauche`, `vitre_arriere_droite`, `lunette_arriere`),
  saisie **par l'opérateur** (formulaire du dossier), jamais par le client. Le portail la lit pour adapter titres, consignes et illustrations des 3 photos. Vitrage ≠ pare-brise →
  calibrage « non requis » (page de suivi, CRM `needsCalibrage`). Le technicien la voit (`dossiers_tech`, chip dans la fiche).
- **Photos du vitrage** : appareil photo natif (`capture="environment"`) ou galerie ; ré-encodage JPEG ≤ 2400 px sans EXIF ; contrôles qualité sur le téléphone
  (`src/portal/photoChecks.ts` : flou, sombre, reflets, image trop petite) **jamais bloquants** : « Reprendre » (principal) / « Envoyer quand même ». Le verdict part dans
  l'en-tête `x-portal-meta` (≤ 2 Ko, liste blanche) et finit dans `photos.qualite` : l'équipe voit un ⚠ (onglet Infos et Photos).
- **Circonstances** : `contexte_sinistre` n'est plus accepté du client (liste blanche du portail) ; c'est le champ de l'opérateur (`circonstance_tags` facultatif).
- **Lien expiré en cours de session** : écran « Ce lien n'est plus valable » avec l'adresse `PORTAL_CONTACT_EMAIL` (`src/contracts.ts`).
- **Réinitialiser le lien** efface aussi la date du sinistre ; le vitrage est conservé.
- Tests : `src/portal/steps.test.ts` (étape de départ, date, consignes, contrôles qualité), `src/portal/portal.test.ts` (liste blanche, métadonnées, e-mail),
  `src/sql/portail_etapes.test.ts` (fonctions SQL de l'étape 41).

## Sécurité en bref
- Jeton aléatoire de 256 bits. **Seule son empreinte SHA-256 est en base** : un lien perdu ne peut pas être retrouvé, « Renvoyer » crée un nouveau lien et désactive l'ancien.
- Expiration (7 jours par défaut, 1 à 90), révocable à tout moment. Un seul lien actif par dossier. Dossier clôturé ou annulé : le lien ne fonctionne plus.
- Le client n'a **aucun accès direct à la base** (rôle `anon` fermé). Tout passe par l'Edge Function `client-portal` (clé de service) qui n'appelle que les fonctions
  `portal_*` de `supabase/22_portail.sql`. Le client ne voit ni statut, ni montants, ni documents, ni technicien, ni RéseauGlass / GlassConnect.
- Limitation de fréquence (par empreinte salée de l'adresse IP, jamais l'adresse elle-même), 8 Mo par photo, JPEG vérifié sur le contenu,
  4 photos par pièce et 24 par dossier. Les photos sont ré-encodées par le navigateur du client (l'EXIF et le GPS de son téléphone sont retirés).
- Photos stockées dans le bucket privé `photos` (URL signées uniquement), marquées `origine = client`. Le mémo d'assurance reste invisible du technicien.
- Journal : `lien_envoye`, `lien_revoque`, `saisie_client` (champs renseignés, jamais les valeurs), `diagnostic_photo`.
- Aucune donnée personnelle dans les journaux des fonctions.

## Mise en place

### 1. Base de données
Coller `supabase/22_portail.sql` dans Supabase › SQL Editor › Run (après 18 à 21). Retour arrière : `supabase/down/22_portail.down.sql`.
Parcours guidé : `supabase/41_portail_etapes.sql` (après 40 ; ou `_tout_en_un.sql`, rejouable).

### 2. Brevo
- Créer une clé API (SMTP & API › Clés API) et vérifier le domaine d'envoi (SPF / DKIM) ainsi que l'adresse expéditrice.
- SMS (facultatif) : activer les SMS transactionnels sur le compte Brevo et déclarer un expéditeur (3 à 11 lettres ou chiffres, ex. `EXPRESSPB`).
  **Tant que `BREVO_SMS_SENDER` n'est pas défini, le SMS est désactivé** (l'option est refusée par la fonction). Le client doit avoir été informé de cet envoi lors de l'appel.

### 3. Secrets des fonctions
```bash
supabase secrets set \
  PORTAL_BASE_URL=https://app.votre-domaine.fr \
  PORTAL_RATE_SALT="$(openssl rand -hex 32)" \
  BREVO_API_KEY=xkeysib-... \
  BREVO_SENDER_EMAIL=ne-pas-repondre@votre-domaine.fr \
  BREVO_SENDER_NAME="Express Pare-Brise"
# facultatif : SMS
supabase secrets set BREVO_SMS_SENDER=EXPRESSPB
```
`PORTAL_BASE_URL` sert à fabriquer le lien envoyé et à n'autoriser que cette origine pour les appels du portail (plusieurs origines : `PORTAL_ALLOWED_ORIGINS=https://a.fr,https://b.fr`).
`SUPABASE_URL`, `SUPABASE_ANON_KEY` et `SUPABASE_SERVICE_ROLE_KEY` sont fournis automatiquement. **Aucune clé n'est dans le code ni dans le navigateur.**

### 4. Déploiement
```bash
supabase functions deploy send-client-link            # appelée par l'interne connecté (jeton vérifié)
supabase functions deploy client-portal --no-verify-jwt   # publique : le jeton du lien fait foi
```

### 5. Vérifier
1. Ouvrir un dossier, renseigner l'e-mail du client (et le vitrage si ce n'est pas le pare-brise), onglet **Infos › Envoyer le lien client**.
2. Ouvrir le lien reçu sur un téléphone : « Étape 1 sur 5 » (date du sinistre) ; `…/c/n-importe-quoi` affiche « lien indisponible ».
3. Fermer la page après la carte grise, rouvrir le lien : « Bon retour ! Vous en étiez à l'étape 3 sur 5 ».
4. Révoquer le lien : le même lien doit répondre « n'est plus valable » (avec l'adresse de contact).

## Points d'attention
- L'URL de l'API SMS de Brevo (`/v3/transactionalSMS/sms`) est à confirmer dans votre compte avant d'activer les SMS : si Brevo l'a renommée, la changer dans `supabase/functions/send-client-link/index.ts`.
- Le client voit une demande de nouvelle photo en rouvrant son lien (aucune notification automatique). S'il a expiré, renvoyer un lien.
- La CSP (`vercel.json`) autorise déjà `https://*.supabase.co` (appels de la fonction) et `blob:` (aperçus) : rien à modifier.

## Fermeture du lien (migration 27)
Le lien se ferme dès que le dossier atteint « Avant pose » (ou l'ancien « En cours ») et au-delà, ou s'il est clôturé / annulé : le client ne peut plus modifier adresse, plaque, VIN, assureur ni déposer de photos pendant ou après la pose. Il redevient « Lien indisponible ». À appliquer après 22 (`supabase/27_portail_fermeture.sql`, retour : `supabase/down/27_portail_fermeture.down.sql`).

## Déclaration et suivi (étape 37)

1. Le client dépose assurance (menu déroulant), attestation (photo ou PDF), carte grise (photo ou PDF), 3 photos du pare-brise.
   Carte grise et attestation : scan redressé sur le téléphone, chiffrement AES-256 avant stockage, lecture IA (OpenAI) pour pré-remplir le dossier.
2. « Enregistrer ma déclaration » (actif quand tout est fourni) → `portal_declare` : `dossiers.client_declared_at`, journal `declaration_client`,
   page de confirmation verte, e-mail « Merci, votre sinistre est déclaré » avec le bouton **Suivre mon sinistre**.
3. Le lien de suivi (`/suivi/<jeton>`) est un jeton distinct (`client_tokens.kind = 'suivi'`, 13 mois, un seul actif par dossier). Il n'ouvre
   jamais le dépôt et ne renvoie que 4 étapes : déclaration, programmation de l'intervention, programmation du calibrage (ou « non nécessaire »),
   clôture. Jamais l'accord de l'assureur, les montants ni les documents. Plus rien après purge RGPD.
4. Le lien de dépôt (`kind = 'portail'`) garde ses règles : 7 jours, fermé dès « Avant pose », renvoyer en crée un nouveau sans toucher au suivi.
