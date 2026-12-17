# Sécurité — Express Pare-Brise

État vérifié : base locale et projet réel `EPPBRISE` (migrations 01 → 14). 96 tests automatiques (`npm test`), dont 63 attaques sur un vrai Postgres, et 107 attaques de l'API réelle (Auth, REST, Storage) avec de vrais jetons.

## Qui voit quoi (appliqué par la base, pas par l'écran)

| | Administrateur | Technicien | Calibreur | Compte inactif / inconnu |
|---|---|---|---|---|
| Dossiers | tous | **les siens, via une vue sans assurance, franchise, montants, email** | le véhicule seulement (fonction dédiée) | rien |
| Modifier un dossier | oui | **non** (il ouvre / termine par fonction) | **non** (il répond calibré / non calibré) | non |
| Créer / supprimer un dossier | oui | non | non | non |
| Photos | tout (originaux, GPS) | ajoute, ne modifie ni ne supprime | 4 types utiles, **version sans GPS ni EXIF** | non |
| Client (nom, tél., adresse) | oui | oui (pour intervenir) | **non** | non |
| Assurance, n° contrat/sinistre, montants | oui | **non** | **non** | non |
| Journal d'audit | oui (lecture seule) | non | non | non |
| Exports, liens de partage | oui | non | non | non |
| Contacts, réglages, utilisateurs, RGPD | oui | non | non | non |
| Photos de carte grise / attestation | oui | oui | **non** | non |
| Photos de calibrage (avant, pendant, après, rapport) | oui (voit) | oui (voit) | **les prend** (sur son dossier envoyé) | non |

Rien n'est modifiable ni supprimable dans le journal d'audit, par personne (le propriétaire de la base non plus, sauf anonymisation RGPD d'un dossier supprimé).

## Protections en place

- **Aucun droit pour l'utilisateur non connecté** (tables, vues, fonctions) ; pas de `TRUNCATE` pour les utilisateurs.
- **Sécurité par ligne sur toutes les tables** ; fonctions sensibles à `search_path` figé ; toutes les écritures bornées (taille, longueur, GPS valide, chemins).
- **Le serveur ne croit pas le client** : plaque, numéro, auteur et heure d'enregistrement d'une photo sont imposés par le serveur ; heure de capture future refusée ; chemins de fichiers liés au dossier ; quotas par dossier ; dossier clos = lecture seule.
- **Calibrage** : « calibré » n'est accepté qu'avec la photo du rapport de calibrage **et** l'attestation de conformité aux préconisations du constructeur ; chaque réponse est tracée (conformité comprise).
- **Avance de statut / fin d'intervention** : preuves minimales vérifiées côté serveur (photos obligatoires, signatures).
- **Stockage** : buckets privés ; photos = `image/jpeg` seulement, documents = PDF/images, exports = ZIP ; 20 Mo (50 Mo exports) ; noms de fichiers stricts ; pas d'écrasement ; pas de HTML/SVG.
- **Comptes** : tout nouveau compte (inscription, invitation) est **inactif** jusqu'à activation par l'admin ; dernier admin protégé ; changements de rôle tracés.
- **Double authentification (TOTP)** : dès qu'un admin l'active (Réglages › Sécurité du compte), la base n'accepte ses droits admin qu'avec une session « deux facteurs ».
- **Appareil** : cache et file d'envoi liés à l'utilisateur ; jamais rejoués sous un autre compte ; vidage du cache à la déconnexion ; avertissement s'il reste des éléments non envoyés.
- **Navigateur** : `vercel.json` (CSP stricte sans script inline, HSTS, anti-iframe, permissions caméra/GPS limitées, pas de microphone) ; polices hébergées (aucune requête vers Google) ; liens `mailto:` validés.
- **RGPD** : journal sans valeurs saisies ; purge complète (3 variantes de photos, documents, exports, journal anonymisé) vérifiée avant suppression du dossier ; durée de conservation paramétrable.

## Pièces client chiffrées (carte grise, attestation d'assurance)

- Chiffrées **avant stockage** par la fonction `client-portal` : AES-256-GCM, IV aléatoire par fichier, identifiant du document comme donnée
  authentifiée (un fichier recopié sous un autre identifiant ne se déchiffre pas). Format stocké : `EPB1` · version · IV · chiffré + étiquette.
- Clé : secret `DOC_ENCRYPTION_KEY` des fonctions Edge (32 octets, hexadécimal). Absente de la base, du stockage et des sauvegardes.
  **La perdre rend les pièces illisibles** : conserve-la dans un gestionnaire de mots de passe (`supabase secrets list` ne la montre pas en clair).
- Bucket `client-docs` : fichiers chiffrés uniquement (`application/octet-stream`), aucune politique pour `authenticated` ni `anon` :
  seule la clé de service (fonctions) y accède. Lecture déchiffrée par `secure-docs`, qui vérifie d'abord que la ligne `dossier_documents`
  est visible de l'appelant (RLS : super administrateur et opérateur). Ni technicien ni calibreur.
- Preuve vérifiable : Réglages › Sécurité › « Chiffrement des pièces client » : lecture brute du stockage (en-tête, absence de signature JPEG/PDF,
  empreintes), téléchargement du fichier stocké (illisible) et ouverture déchiffrée. Sans l'application : télécharger le `.bin`, `file x.bin` → `data`.
- L'export assureur (ZIP) n'inclut pas ces pièces.
- Lecture IA (OpenAI) : les octets en clair, encore en mémoire au moment du dépôt, sont envoyés à l'API avec `store: false` (pas de conservation).
  À déclarer comme sous-traitant ; activer la non-conservation sur le compte OpenAI.
- Pièces déposées avant la migration 34 : les photos de carte grise sont restées dans le bucket `photos` (en clair, droits habituels).

## Conservation (RGPD)

- Un dossier **clôturé, annulé, facturé ou payé** est conservé **12 mois** (`RETENTION_MONTHS`) à compter du changement de statut, puis purgé :
  fichiers supprimés dans `photos`, `dossier-docs`, `client-docs`, `exports` ; lignes photos / documents / liens / exports supprimées ;
  données personnelles du dossier effacées (nom, prénom, e-mail, téléphone, adresse, VIN, contexte, n° contrat / sinistre). Le dossier
  (numéro, dates, statut, montants) reste, marqué `purged_at`. Journal : `purge_rgpd` avec des compteurs seulement.
- Mécanisme : `pg_cron` (03:15, tâche `purge-rgpd`) appelle la fonction Edge `retention-cleanup` via `pg_net`, avec l'en-tête `x-retention-secret`
  (= secret `RETENTION_SECRET`). Sans lui : 401. Test à blanc : `POST …/retention-cleanup?dry=1`.
- Le client en est informé sur le portail (« supprimées 12 mois après sa clôture »).

## Demandes de rappel (landing page) : assureur et relance

- Le formulaire demande **« Votre assureur »** (liste du portail + « Autre » / « Je ne sais pas », contrôlée côté serveur) : stocké dans `leads.assureur`,
  visible dans Prospection (liste et fiche), dans l'alerte interne, repris dans le dossier créé depuis le lead (sauf « Autre » / « Je ne sais pas »).
- E-mail 1 (immédiat, `landing-lead`) : « votre demande a bien été enregistrée ». E-mail 2 (`lead-followup`) : « préparation de votre dossier »
  (carte grise, attestation ou Mémo Véhicule Assuré de l'assureur nommé, date du sinistre, trois photos ; puis le déroulé : appel du conseiller,
  lien personnel envoyé pendant l'appel). Planifié par `landing-lead` dans `leads.prep_mail_due_at` : 45 min après la demande,
  ou 08:00 (heure de Paris) si la demande ou l'échéance tombe entre minuit et 08:00 (`supabase/functions/_shared/lead-followup.ts`, constantes en tête).
- Pas d'envoi si, à l'échéance, le lead est déjà converti en dossier (`dossier_id`), est « RDV pris » / « Gagné » / « Perdu » / « Injoignable », est opposé
  au contact, n'a pas d'e-mail ou n'est pas un particulier (`kind` ≠ client).
  Idempotent (`prep_mail_sent_at`), réservation atomique (`lead_followup_claim`, `for update skip locked`), 5 essais au plus, erreur conservée sans donnée personnelle.
- L'e-mail 2 ne contient ni bouton ni lien et ne crée rien : pas de dossier, pas de lien de dépôt, statut du lead inchangé. Le lien personnel du portail
  est envoyé par le conseiller depuis le dossier, après l'appel (conversion manuelle `lead_to_dossier`, qui reprend l'assureur du lead sauf « Autre » / « Je ne sais pas »).
- Mécanisme : `pg_cron` (toutes les 5 min, tâche `relance-leads`) appelle la fonction Edge `lead-followup` via `pg_net`, avec l'en-tête `x-followup-secret`
  (= secret `LEAD_FOLLOWUP_SECRET`). Sans lui : 401. Installation, une fois, dans le SQL Editor :
  `select public.schedule_lead_followup('https://<ref>.supabase.co/functions/v1/lead-followup', '<LEAD_FOLLOWUP_SECRET>');` (arrêt : `unschedule_lead_followup()`).
  Test à blanc : `POST …/lead-followup?dry=1` (liste les leads échus sans rien envoyer).
- SMS : point d'accroche `sendSms` (TODO, aucun fournisseur) ; rien n'est envoyé.

## À régler DANS SUPABASE (je ne peux pas le faire à ta place)

1. **Authentication › Sign In / Providers : désactive « Allow new users to sign up »** (les comptes sont créés par invitation).
2. **Authentication › Policies** : mot de passe de **12 caractères minimum** ; active la **protection contre les mots de passe compromis**.
3. **Authentication › Multi-Factor** : TOTP autorisé ; puis **active-le sur ton compte admin** dans l'application (Réglages › Sécurité du compte) et garde la clé de secours dans un gestionnaire de mots de passe.
4. **Authentication › Sessions** : durée du jeton (JWT) ≤ 1 h, rotation des jetons de rafraîchissement activée.
5. **Authentication › URL Configuration** : Site URL et redirections limitées à ton domaine de production.
6. **Database › Backups** : sauvegardes quotidiennes (plan Pro) et **PITR** ; teste une restauration. Les fichiers du Storage ne sont **pas** dans les sauvegardes de base : exporte-les régulièrement.
7. **Project Settings › API** : ne jamais exposer la clé `service_role` ; sur Vercel, définir uniquement `VITE_SUPABASE_URL` et `VITE_SUPABASE_ANON_KEY`.
8. Active l'application de **SSL** sur la base et les alertes de sécurité (Advisors).

## Limites connues (honnêtes)

- **Déclaratif, non prouvé par le serveur** : le hash SHA-256, la position GPS, l'heure de capture (bornée dans le futur seulement), `has_exif`, et le fait que la photo vienne bien de la caméra. Un technicien déterminé qui appelle l'API directement peut envoyer une autre image avec son propre hash. Pour une preuve opposable : (1) Edge Function d'ingestion qui recalcule le SHA-256 et signe côté serveur, (2) horodatage certifié RFC 3161 (point d'extension prêt, désactivé), (3) attestation d'appareil. À décider avec ton assureur / juriste.
- **Données sur le téléphone** : le cache et la file d'envoi sont stockés en clair dans le navigateur. Exige un verrouillage de l'écran ; en cas de perte, désactive le compte (accès coupé immédiatement côté base) et révoque les sessions dans Supabase.
- **Pas de déconnexion automatique** : volontaire, car se déconnecter hors ligne empêcherait de se reconnecter dans un parking souterrain.
- **Liens de partage** (mode calibreur sans compte) : toute personne qui possède le lien peut télécharger jusqu'à expiration (24 h par défaut, 72 h maximum). Révocable en supprimant l'export. Privilégie l'envoi dans l'application.
- **Dépendances** : `react-router` 6.x signale une redirection ouverte (modérée) qui ne s'applique que si une URL non fiable alimente un lien — ce n'est pas le cas ; montée en v7 à planifier. Les alertes de `vite`/`vitest` ne concernent que le poste de développement.
- **Limitation de débit** : à régler côté Supabase (Auth, API) ; non gérée par l'application.
- Le texte d'information RGPD (mentions, base légale, registre des traitements) reste à rédiger. Sous-traitants à y inscrire :
  Supabase (base, stockage, fonctions ; hébergé sur AWS, région à vérifier), Cloudflare (hébergement du site, journaux d'URL),
  Brevo (e-mails et SMS transactionnels : adresses, contenus des liens), OpenAI (lecture de la carte grise et de l'attestation :
  document complet, hors UE, demander la non-conservation « Zero Data Retention » ou signer le DPA).

## Prospection (leads partenaires et télépros)

- Rôle `telepro` : voit uniquement ses leads (RLS), aucun accès aux dossiers, contacts, journal ou profils des autres. Aucune écriture directe : tout passe par `claim_next_lead`, `log_call`, `release_lead`.
- Journal d'appels `lead_calls` en lecture seule (trigger) ; suppression seulement via `purge_leads` (leads clos, ancienneté en mois).
- Opposition (« ne plus appeler ») : enregistrée par empreinte du numéro (`lead_optouts`), persiste même si le lead est supprimé puis réimporté. La levée est réservée à l'admin avec un nouveau motif obligatoire.
- Particuliers (B2C) : appelables seulement avec consentement de moins d'un an et preuve, 4 appels maximum sur 30 jours, jours ouvrables 10h-13h / 14h-20h. Partenaires (B2B) : 9h-19h, désactivable (réglage `call_window_b2b`).
- Webhook Meta (`supabase/functions/meta-leads`) : signature HMAC vérifiée, 503 tant que les secrets ne sont pas définis. Voir `docs/META_LEADS.md`.
- À valider avec un juriste : base légale du démarchage, Bloctel, durées de conservation.
