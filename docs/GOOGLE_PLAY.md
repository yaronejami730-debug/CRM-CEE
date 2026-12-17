# Application technicien sur Google Play : tests internes (lien privé, sans examen)

But : les techniciens Android installent l'app depuis le Play Store par un lien d'invitation, et reçoivent les mises à jour automatiquement. En « tests internes », l'app n'est pas visible dans le Play Store, pas examinée par Google, et limitée à 100 testeurs.

## 1. Première publication (à la main, une seule fois)

Google exige que le tout premier fichier soit envoyé depuis la console, pas par la commande.

1. play.google.com/console › **Créer une application** : nom `Express Pare-Brise`, langue français, type Application, gratuite. Accepter les déclarations.
2. Menu **Tests › Tests internes › Créer une release**.
   - Signature : garder « Google Play App Signing » (Google gère la clé).
   - **Importer** le fichier `.aab` du build EAS (profil `production`, format app-bundle). Le lien de téléchargement est donné par `npx eas-cli build:list -p android --limit 3` ou sur expo.dev › express-pb-technicien › Builds.
   - Nom de la release : `1.0.0 (3)`. Notes : « Première version ».
   - Enregistrer, puis **Vérifier la release** › **Déployer en tests internes**.
3. Onglet **Testeurs** : créer une liste « Techniciens », y mettre les adresses Gmail des techniciens. Enregistrer.
4. Copier le **lien d'inscription** (bouton « Copier le lien »). C'est le lien à envoyer aux techniciens : ils l'ouvrent sur leur téléphone, acceptent l'invitation, puis installent depuis le Play Store.

Avant que le lien fonctionne, Google demande que la fiche « Tableau de bord › Configurer votre application » soit remplie au minimum : politique de confidentialité (`https://www.expressparebrise.io/politique-de-confidentialite/`), accès à l'app (compte de test requis : donner un compte technicien de test), contenu publicitaire (non), classification du contenu (questionnaire, utilitaire), public cible (18 ans et plus), sécurité des données (nom, e-mail, position pendant l'intervention, photos ; pas de partage à des tiers). Compter 15 minutes.

## 2. Mises à jour suivantes

- Code JavaScript seulement : `npx eas-cli update --branch production --message "…"` ; arrive au prochain lancement, sans passer par Google.
- Changement natif : `npx eas-cli build -p android --profile production` puis `npx eas-cli submit -p android --latest` (track `internal`, voir `eas.json`). La première fois, la commande demande une **clé de compte de service Google** : créer dans Google Cloud (projet lié à la console Play › Configuration › Accès à l'API) un compte de service avec le rôle « Administrateur de releases », télécharger sa clé JSON et l'enregistrer sous `mobile/google-play-service-account.json` (fichier ignoré par git).

## 3. Lien direct sans Google Play (secours)

Le profil `production-apk` produit un APK installable par un simple lien Expo, utile pour un technicien sans compte Google ou en attendant la fiche Play : `npx eas-cli build -p android --profile production-apk`.
