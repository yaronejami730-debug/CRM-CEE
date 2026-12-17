# Express Pare-Brise : toutes les logiques de l'app (état au 21/11/2026)

## 0. Règle d'or : ne pas harceler le client
Un client qui ne remplit rien reçoit **3 messages au total** : le lien du portail (mail + SMS), puis **une seule** relance le lendemain, **par mail seulement**.
Ne jamais ajouter de message automatique sans l'accord du propriétaire.

## 1. Site public
- Plus aucune landing page dans l'app. Depuis le 10/12/2026, **plus aucune redirection vers https://remplacement-parebrise-paris.fr/** : `www.expressparebrise.io/` (et les anciennes adresses `/landing-page…`, `/merci…`) ouvrent l'application, qui renvoie vers la connexion du CRM (`/crm`). Le site remplacement-parebrise-paris.fr reste un site séparé (son propre formulaire), simplement on n'y envoie plus personne depuis ici.
- Restent : pages légales (`/mentions-legales`, `/politique-de-confidentialite`).

## 2. Le parcours (le seul)
1. **CRM → Dossiers → Nouveau client** : téléphone portable et e-mail **obligatoires** ; prénom, nom, adresse facultatifs (complétés ensuite, le client donne sa plaque via la carte grise).
2. Le dossier s'ouvre et **le lien du portail part tout seul** : mail + SMS (le SMS contient le lien : c'est le seul SMS avec un lien).
3. Doublon bloqué (même téléphone ou même e-mail qu'un dossier **en cours** ; un dossier clos ou annulé ne bloque pas), sauf le contact de test 07 83 25 91 57 / yaronejami….
4. « Dossier complet » (bouton secondaire) : formulaire détaillé ; plaque facultative (obligatoire à partir du statut « Planifié »), plus de VIN.

Depuis un dossier, onglet Infos : renvoyer le lien, demander **une pièce en plus** ou **à refaire**. Ça ne relance pas la série.

## 3. Portail client (`/c/…`)
5 étapes : date du sinistre → carte grise → assurance (assureur + attestation) → photos → adresse d'intervention (autocomplétion) + récapitulatif → déclaration.
Photos : **une seule obligatoire, le pare-brise en entier** ; gros plan de l'impact et intérieur **facultatifs** (bouton « Passer »).
Pièces obligatoires : bouton « … plus tard » (carte grise, attestation, « Prendre la photo plus tard ») : le client continue, la relance du lendemain lui redemande ce qui manque.
**Chaque pièce arrive dans le CRM dès qu'elle est envoyée**, sans attendre « Enregistrer ma déclaration » (qui marque seulement le dossier comme complet). 3 pièces obligatoires : carte grise, attestation, pare-brise (SQL 70).
Lien personnel valable 7 jours. Puis page **Suivi** (`/suivi/…`).

- **Adresse d'intervention** : recommandée mais facultative (petit lien « Passer » sous « Continuer ») ; elle ne bloque plus la déclaration.
- **CRM** : « Ce que le client a envoyé » (carte grise, attestation, photos, date, adresse, assurance) en tête des Pièces du client ; le détail (valider, redemander, lecture auto) est replié dessous. Champ facultatif « Gros boîtier derrière le rétroviseur ? » dans Infos du dossier (indice caméra / capteur de pluie, ne règle rien).

- **Envoi du lien : manuel** (22/11). Le dossier est créé d'abord ; le bureau clique « Envoyer le lien (SMS + e-mail) » (carte « À faire maintenant » ou Pièces du client). Le lien est toujours affiché avec « Copier » pour le renvoyer soi-même (SMS, WhatsApp).
- **Un seul lien par dossier** (SQL 75) : créé au premier envoi, puis renvoyé tel quel (« Renvoyer le lien », changement d'e-mail, relance J+1). Gardé chiffré (clé DOC_ENCRYPTION_KEYS des fonctions serveur), valable 90 jours, prolongé à chaque envoi. Nouveau lien seulement sur « Régénérer le lien (client perdu) » (l'ancien cesse de marcher, ce qui a été envoyé est gardé) ou s'il a expiré. Les liens d'avant le 22/11 (non chiffrés) sont remplacés au prochain envoi.
- **👁 Suivi du lien** : envois, désactivations, relances, ouvertures, étapes vues, étapes passées, pièces envoyées, champs remplis, choix WhatsApp, déclaration (SQL 74, `portal_events`).
- **WhatsApp** : sur les étapes carte grise et attestation, « Je préfère l'envoyer par WhatsApp » ouvre WhatsApp vers le pro ([numéro à compléter]) avec un message prérempli (n° de dossier) ; le client joint ses photos lui-même. Noté dans le suivi.

## 4. Relance (22/11 : J+1, J+2, J+4, J+7)
- Tant qu'il manque la carte grise ou l'attestation : e-mail (même lien) à J+1, J+2, J+4, J+7 après le dernier envoi du lien par le bureau ; UN seul SMS sans lien, à J+1 (24/11/2026). S'il ne manque que le reste (photos, date, déclaration) : le client n'est pas relancé, le bureau est prévenu par notification dans l'app des dossiers ; entre 8 h et 21 h ; arrêt dès que tout est reçu ou que le dossier avance. Le bureau reçoit un e-mail à chaque relance. SQL 77.
- Fiche › Pièces du client › « 🔔 Historique des relances » : envois du bureau, relances (canal, échec, sautée), prochaine relance prévue, « Relancer maintenant ».
- Le client peut toujours « Terminer ma déclaration » même s'il manque des pièces (SQL 76) ; les relances continuent pour ce qui manque.

### Ancienne règle (si le dossier n'est pas complet)
- **Une seule, à J+1** après le **premier** envoi du lien : **mail seulement** (nouveau lien, liste de ce qui manque), entre 8 h et 21 h, + mail au bureau pour appeler le client.
- Cron `relance-lien` toutes les 10 min. ⚠ SQL `supabase/69_relance_unique.sql` à appliquer puis redéployer `relance-lien` ; avant ça la prod relance encore 5 fois (+2 h…+48 h).

## 5. Traitement du dossier (équipe)
- Validation des pièces ; tout validé → SMS « Vos documents ont bien été vérifiés ».
- Extraction automatique des documents, circonstances rédigées par IA.
- Statuts jusqu'à la clôture ; après le statut 55 / clôture, plus de lien ni de relance.
- **Fiche dossier** (21/11) : une carte « À faire maintenant » avec un seul bouton selon l'état (en attente du client → compléter → choisir le créneau → proposer / envoyer au technicien → chez le technicien → envoyer au calibreur → **Clôturer**). Le reste en sections repliables (Pièces du client, Rendez-vous et technicien, Infos du dossier, Prix-météo-SMS, Suivi). Exporter, Historique, Supprimer : menu « ⋯ ».
- **Clôturer** : proposé quand l'intervention est terminée (et le calibrage fait s'il est requis). Passe le dossier en « Clos » par la règle existante (`advance_status`, plaque exigée).
- Le rendez-vous (date, heure, technicien) se pose à un seul endroit : « Rendez-vous et technicien ». Le formulaire « Infos du dossier » ne le modifie plus (il pouvait écraser un rendez-vous pris entre-temps).

## 5 bis. Messagerie du dossier (interne, 21/11)
- Onglet « Messages » dans chaque dossier : bureau, technicien affecté et calibreur du dossier. **Jamais le client.**
- Messages jamais modifiés ni supprimés ; effacés avec le dossier et par la purge RGPD. Hors ligne : envoyés au retour du réseau.
- Le bureau écrit → notification sur le téléphone du technicien / calibreur (« Message du bureau : plaque », sans le texte).
- Non lus : pastille sur l'onglet, la liste des dossiers (💬) et l'accueil (« Messages de l'équipe »). Technicien et calibreur : bloc « Messages avec le bureau » dans leur écran web.
- SQL 73 ; redéployer `push-notify`. L'application mobile (Expo) n'affiche pas encore les messages.

## 6. Rendez-vous, techniciens, calibreurs (inchangé)
- **Agenda** : propositions de rendez-vous aux techniciens (notifications). Le dimanche n'apparaît que s'il a un rendez-vous.
- « Changer » le rendez-vous propose tous les techniciens ; changer de technicien annule l'envoi à l'ancien (le nouveau doit le recevoir).
- Créneau enregistré « Matin » / « Après-midi » (un seul format, lu par la météo et le formulaire ; l'ancien « matin » reste lu).
- Itinéraire / Waze du technicien : parking couvert choisi s'il pleut, sinon adresse du rendez-vous, sinon adresse du client (SQL 71 pour que le technicien voie ces champs).
- Veille 18 h, après validation : SMS du lieu (bouton). Pluie : parking couvert (Réglages → Parkings).
- Application technicien (checklist, photos, hors ligne en partie) ; calibreurs (fiche de calibrage, lien calibreur).

## 7. Menu du CRM
**Tableau de bord** (accueil « Aujourd'hui » : rendez-vous du jour, à faire, à surveiller, météo), **Dossiers** (`/dossiers`, « En cours » par défaut), **Agenda** ; sous « Plus » : Calculateur de marge (admin), Cadeaux (admin, 16/12/2026, voir §11), Équipe, Réglages.
Technicien et calibreur : inchangés (leur accueil reste Interventions / Calibrages). Opérateur sans droit « tableau de bord » : accueil = Dossiers.
Appels, Leads et Prospection **supprimés** du code (21/11). Réglages rangés en 5 rubriques. **Équipe** (ex-Contacts internes) : création et modification par les formulaires complets (paramètres, zones, compte d'accès).
RGPD : l'écran et la purge automatique lisent la même durée (`app_settings.retention_months`, 12 mois par défaut) et les mêmes statuts.

## 8. Automatismes (crons)
| Cron | Fréquence | Rôle |
|---|---|---|
| `relance-lien` | 10 min | la relance J+1 (mail) |
| `relance-leads` | 5 min | ancien mail 2 des landings : n'a plus rien à envoyer (à arrêter, en attente de ton accord) |
| `purge-rgpd` | 3 h 15 chaque nuit | effacement des vieilles données |

## 9. Mails et SMS
Aperçu : `npx vite --config vite.apercu-mails.config.ts` → http://localhost:5300. Mails simples, charte du site, aucun cadeau ni montant.

## 10. En attente
- **Audit du 21/11** (`docs/AUDIT-CRM-2026-11-21.md`) : SQL **71** (lieu du RDV visible par le technicien), **72** (retrait des droits Appels/Prospection) **73** (messagerie + correction de la purge RGPD automatique, qui échouait sur chaque dossier) et **74** (question du boîtier) à coller après 69 et 70. Redéployer aussi `retention-cleanup`, `meteo-recheck`, `push-notify`.
- Décisions ouvertes : prix partenaire figé automatiquement au choix du créneau ? arrêt du cron `relance-leads` et dépublication de `lead-followup`, `meta-leads` (vérifier le webhook Meta) ?
- SQL 69 (relance unique J+1, mail) et SQL 70 (une seule photo obligatoire) à coller dans Supabase, PUIS redéployer `relance-lien`, `send-client-link` et le site (Vercel). Pas avant : sinon le serveur exige encore 3 photos.
- SQL 68 abandonné (il cassait l'import de leads) : l'exception du contact de test est gérée dans « Nouveau client ».
- (fait) Fonction `landing-lead` supprimée du code et de Supabase.
- Code de vérification du suivi : migration 44 + réglage `SUIVI_OTP_REQUIRED`.
- Commits pas poussés sur GitHub (connexion GitHub en échec).
- **Attestation de remise d'un avantage commercial (16/12/2026)** : coller `supabase/169_attestation_cadeau.sql`, PUIS déployer `cadeau-iban`, PUIS le site (détail au §11).

## 11. Attestation de remise d'un avantage commercial (16/12/2026)
- **Où** : onglet **Marge** du dossier, bloc « Attestation de remise du cadeau » sous « Cadeau client ». **CRM seulement** : jamais l'app de saisie (`/saisie`), ni le technicien, ni le calibreur, ni le client.
- **Qui** : **administrateur** seulement (onglet Marge, tables, bucket, fonction `cadeau-iban` et page Cadeaux réservés à l'administrateur).
- **Saisie** : type (chèque cadeau, cadeau physique, virement bancaire exceptionnel ; **jamais d'espèces**), valeur TTC (**une seule saisie** : elle écrit aussi le coût cadeau de la marge), émetteur + n° du chèque ou désignation de l'objet, date de remise (aujourd'hui par défaut), civilité, adresse (carte grise, sinon adresse du client), n° et date de facture (préremplis depuis la facture lue dans l'onglet Marge). Virement : « à valider par le dirigeant » + case obligatoire, alerte si le titulaire n'est pas le client.
- **Génération** : « Générer l'attestation » dès que les champs requis sont remplis : PDF d'une page A4 (logo rouge et noir), aperçu + téléchargement. Toute modification → « Régénérer » : chaque version est gardée, **jamais modifiée ni supprimée**, avec l'instantané de ce qui est imprimé (dont la version des conditions de l'offre en vigueur). Aucune phrase du type « sans incidence sur le prix facturé ».
- **Stockage hors purge, 10 ans** : tables `cadeau_avantages` et `cadeau_pieces`, bucket privé « cadeaux ». Ni la purge RGPD à 12 mois ni `retention-cleanup` n'y touchent. Dossier supprimé : la pièce reste (n° de dossier et nom du client recopiés).
- **IBAN** : collecté seulement pour un virement, **chiffré** par la fonction `cadeau-iban` (clés `DOC_ENCRYPTION_KEYS`). Le CRM ne voit que les 4 derniers caractères : jamais d'IBAN complet dans un PDF, un journal ou l'historique. Après le virement, « retirer » le sort de la base active ; il reste archivé chiffré 10 ans avec les pièces comptables (`cadeau_iban_archive`). Remplacer un IBAN archive d'abord l'ancien. Un dossier dont l'IBAN est encore en base ne peut pas être supprimé (« Retirez d'abord l'IBAN du virement »). Quitter le type virement propose de retirer l'IBAN ; la page Cadeaux signale « IBAN encore en base ».
- **Assurance : jointe seulement au clic**. Par défaut, l'attestation ne part dans aucun envoi à l'assurance. Bouton « **Joindre au dossier assurance** » (à tout moment, sur demande d'un assureur ou d'un expert) : une copie de la dernière version entre dans les documents du dossier (type `attestation_avantage`, « Attestation d'avantage commercial ») et part alors avec l'export assureur (ZIP + liste du PDF). « Retirer du dossier assurance » supprime cette copie. Jamais déposable à la main dans l'onglet Documents.
- **Preuves et pastille** : chèque ou cadeau physique → signature du client à l'écran (une nouvelle version de l'attestation est générée avec la signature dans « Bon pour réception ») ou capture horodatée d'un message du client (numéro ou e-mail du dossier), **et** la facture d'achat. Virement → avis de virement **et** message du client qui donne son IBAN ; libellé à copier : « Offre commerciale – dossier n° … – facture n° … ». Pastille : **gris** = pas d'attestation, **orange** = attestation sans preuve complète, **vert** = complet.
- **Pack comptable** : un seul PDF = facture du dossier + dernière attestation + preuves.
- **Page « Cadeaux »** (`/crm/cadeaux`, menu « Plus ») : seuls les avantages **attestés** comptent (valeurs de la dernière attestation, pastille « modifiée depuis vN » si le dossier a changé depuis) ; les autres sont listés « À remettre (sans attestation) ». Tableau par mois (dossier, client, type, valeur, date, état de la preuve), liste nominative des bénéficiaires, export CSV + ZIP des packs, total de l'exercice avec **alerte à 3 000 €**, nombre de clients par montant de cadeau.
- **Réglages** (Réglages → Rentabilité) : signataire et qualité (« Président » par défaut), image signature + cachet facultative (sinon cadre vide « Signature et cachet »), conditions de l'offre (version, date, lien https, versions archivées), seuil d'alerte, début de l'exercice, option « **Mentionner l'avantage sur le devis et la facture** » (**éteinte par défaut**).
- **Franchise offerte** : champ séparé du cadeau. « Offerte sur la facture » → ligne chiffrée « **Remise commerciale (franchise offerte)** » (−X € TTC ; HT = TTC / 1,2) déduite du total de l'ébauche de devis, et à reporter sur le devis et la facture Réseau Glace (bloc « Devis RéseauGlass », bouton « Copier la ligne »). Option des réglages allumée **et** attestation générée : mention sans montant au total « Avantage commercial remis au client : {type} de {valeur} € TTC ». Option éteinte : devis inchangé.
- **Historique** : onglet Historique du CRM (`audit_log`) : attestation générée, preuve ajoutée, jointe / retirée du dossier assurance, IBAN enregistré / affiché / retiré. Aucune notification : ni l'attestation, ni les preuves, ni la copie jointe (`evt_document` ignore le type `attestation_avantage`, SQL 169). Rien n'arrive dans la cloche de l'app de saisie. L'historique du cadeau ne part jamais dans le PDF envoyé à l'assureur.
- **Mise en ligne, dans cet ordre** : 1) coller `supabase/169_attestation_cadeau.sql` dans l'éditeur SQL Supabase ; 2) déployer la fonction `cadeau-iban` (secrets déjà présents pour `secure-docs`) ; 3) déployer le site (Vercel). Pas avant : sans le SQL 169, les tables n'existent pas et la base refuse le type de document `attestation_avantage`.
