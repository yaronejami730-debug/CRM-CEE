# Application technicien : diffusion par lien non référencé (App Store « non répertorié »)

Objectif : l'application est validée par Apple et installable par un simple lien App Store, mais **introuvable** dans la recherche de l'App Store et absente des classements. C'est l'« Unlisted App Distribution » d'Apple. Rien ne change dans le code : tout se passe dans App Store Connect et sur un formulaire Apple.

En attendant la validation (quelques jours), **TestFlight avec lien public** donne le même résultat pour les techniciens : un lien à envoyer, pas de référencement. Voir `docs/TESTFLIGHT.md`.

## 1. Avant de demander : la fiche App Store Connect doit être complète

Dans appstoreconnect.apple.com › Apps › Express Pare-Brise :

| Champ | Valeur à mettre |
|---|---|
| Nom | Express Pare-Brise |
| Sous-titre | Application des techniciens |
| Catégorie | Productivité (secondaire : Économie et entreprise) |
| URL de confidentialité | https://www.expressparebrise.io/politique-de-confidentialite/ |
| URL d'assistance | https://www.expressparebrise.io/ |
| Description | voir ci-dessous |
| Mots-clés | pare-brise, technicien, intervention (sans importance : l'app n'est pas recherchable) |
| Captures d'écran | 3 au minimum, iPhone 6,7" : accueil (Mes interventions), un dossier avec la checklist, Rendez-vous proposés. Prendre les captures sur l'app de démo (`EXPO_PUBLIC_DEMO=1`). |
| Âge | 4+ |
| Prix | Gratuit |
| Disponibilité | France |
| Connexion requise ? | Oui → fournir un compte de démonstration à Apple (voir § 3) |

**Description (à coller) :**

> Application réservée aux techniciens et calibreurs partenaires d'Express Pare-Brise. Elle affiche les interventions du jour, guide la pose étape par étape (photos avant, pendant, après), permet d'accepter ou de refuser un rendez-vous proposé et de déclarer ses disponibilités. L'accès se fait uniquement avec un compte fourni par Express Pare-Brise.

**Confidentialité de l'app (questionnaire « App Privacy ») :** données collectées et liées à l'utilisateur : nom, e-mail, position approximative (uniquement pendant l'intervention, pour horodater et géolocaliser les photos), photos (prises dans l'app). Aucune donnée utilisée pour le suivi publicitaire (« Tracking » : non).

**Chiffrement :** déjà déclaré dans l'app (`ITSAppUsesNonExemptEncryption: false`), rien à ajouter.

## 2. Demander la distribution non répertoriée (formulaire Apple)

Seul le titulaire du compte développeur peut le faire (connexion Apple obligatoire).

1. Construire et envoyer l'app : `npx eas-cli build -p ios --profile production` puis `npx eas-cli submit -p ios --latest` (dossier `mobile/`).
2. Dans App Store Connect, remplir la fiche (§ 1) et choisir le build, **sans cliquer « Soumettre pour examen »** pour l'instant.
3. Ouvrir https://developer.apple.com/contact/request/unlisted-app/ et remplir :
   - App : Express Pare-Brise, identifiant `fr.expresspb.technicien`.
   - Raison (à coller, en anglais) :
     > This app is an internal field tool for the partner technicians and calibration workshops of Express Pare-Brise, a French windscreen replacement company. It is only usable with an account created by our office, and it is not intended for the general public. We want to distribute it to our partners through a direct link only, without it being searchable on the App Store.
   - Nombre d'utilisateurs : moins de 100.
4. Apple répond par e-mail (en général sous quelques jours). Si la demande est acceptée, la fiche passe en « Distribution non répertoriée » ; **soumettre alors pour examen**.
5. Après validation : le lien App Store de la fiche (Apps › Express Pare-Brise › Informations sur l'app › « Afficher sur l'App Store ») est le lien à envoyer aux techniciens. Il ne sort dans aucune recherche.

## 3. Compte de démonstration pour l'examen Apple

Apple doit pouvoir ouvrir l'app. Dans App Store Connect › Informations pour l'examen › « Connexion requise » : cocher et donner un compte technicien de test (à créer dans le CRM : Tarifs et partenaires › Ajouter un technicien, type Technicien, avec un mot de passe choisi via le mail reçu). Ajouter en note :

> Account for a partner technician. Open the app, sign in, then "Rendez-vous proposés" shows a proposed appointment that can be accepted; "Mes interventions" shows the day's jobs with the photo checklist. Camera and location permissions are used only during an intervention.

Prévoir qu'un dossier de test soit affecté à ce compte pour que l'examinateur voie quelque chose (sinon l'écran dit « Rien de prévu »).

## 4. Mises à jour ensuite

- Correction JavaScript seulement : `npx eas-cli update --branch production --message "…"` ; les téléphones la reçoivent au prochain lancement, sans repasser par Apple.
- Changement natif (nouvelle permission, nouveau module) : nouveau build + submit + examen, la fiche reste non répertoriée.
