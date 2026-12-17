# Mettre l'application technicien sur TestFlight

Ce qui est déjà fait :
- le projet Expo existe : **@yarine/express-pb-technicien** (compte Expo « yarine ») ;
- la configuration de l'app est prête (identifiant `fr.expresspb.technicien`, icône, textes des autorisations appareil photo et position, chiffrement déclaré « non ») ;
- l'adresse Supabase et la clé publique sont enregistrées chez Expo : l'app construite sur leurs serveurs se connectera bien.

Il te faut : ton **identifiant Apple** (celui du compte Apple Developer payant, 99 €/an), son mot de passe et ton téléphone pour le code à 6 chiffres.

Les commandes se tapent dans Claude Code en commençant par `!`. Si une question s'affiche mal ou qu'on ne peut pas répondre, ouvre l'app **Terminal** du Mac et tape la même commande sans le `!`.

---

## 1. Vérifier que tu es connecté à Expo

```
! cd "/Users/yarone/Express parebrise/mobile" && npx eas-cli whoami
```

Ça doit afficher `yarine`. Sinon : `! cd "/Users/yarone/Express parebrise/mobile" && npx eas-cli login` (e-mail et mot de passe Expo).

## 2. Construire l'app iPhone (20 à 40 minutes)

```
! cd "/Users/yarone/Express parebrise/mobile" && npx eas-cli build -p ios --profile production
```

Réponses aux questions :

| Question affichée | Réponse |
|---|---|
| Do you want to log in to your Apple account? | **Y** (oui) |
| Apple ID | ton e-mail Apple |
| Password | ton mot de passe Apple (rien ne s'affiche quand tu tapes, c'est normal) |
| code à 6 chiffres | le code reçu sur ton iPhone |
| Select a Team / Provider | choisis l'équipe de l'entreprise |
| Generate a new Apple Distribution Certificate? | **Y** |
| Generate a new Apple Provisioning Profile? | **Y** |
| Would you like to set up Push Notifications? | **Y** |
| Generate a new Apple Push Notifications service key? | **Y** |

Expo crée tout seul chez Apple l'identifiant de l'app, les certificats et la clé des notifications. Ensuite la construction tourne sur les serveurs Expo : tu peux fermer, le lien affiché permet de suivre. Attends le message « Build finished ».

## 3. Envoyer la construction à Apple (TestFlight)

```
! cd "/Users/yarone/Express parebrise/mobile" && npx eas-cli submit -p ios --latest
```

| Question affichée | Réponse |
|---|---|
| Do you want to log in to your Apple account? | **Y**, puis e-mail, mot de passe, code (comme à l'étape 2) |
| Generate a new App Store Connect API Key? | **Y** |
| App name (si demandé) | `Express Pare-Brise` ; si Apple dit que le nom est pris : `Express Pare-Brise Technicien` |
| Language / SKU (si demandé) | laisse la réponse proposée (Entrée) |

C'est ici que **l'app est créée dans App Store Connect** si elle n'existe pas encore. Message final : « Submitted your app to Apple App Store Connect ». Apple traite ensuite l'envoi : **10 à 30 minutes**, tu reçois un e-mail d'Apple quand c'est prêt.

> Astuce pour les fois suivantes : `npx eas-cli build -p ios --profile production --auto-submit` fait les étapes 2 et 3 d'un coup. Le numéro de version (build) augmente tout seul.

## 4. Trouver l'app dans TestFlight

1. Va sur **https://appstoreconnect.apple.com** › **Apps** › **Express Pare-Brise**.
2. Onglet **TestFlight** : la construction apparaît (état « En traitement », puis « Prêt à tester »).
3. Si Apple demande « Conformité export / chiffrement » : c'est déjà répondu dans l'app (pas de chiffrement spécial), rien à faire.

## 5. Ajouter des testeurs

**Testeurs internes** (toi et les personnes de l'équipe, disponibles tout de suite, 100 maximum) :
1. App Store Connect › **Utilisateurs et accès** › **+** : ajoute la personne (son e-mail Apple), rôle « Marketing » ou « Développeur » suffit.
2. Dans l'app › **TestFlight** › **Test interne** › **+** à côté de « Groupes » : crée un groupe « Équipe », ajoute les personnes, coche la construction.

**Testeurs externes** (techniciens qui n'ont pas de compte dans App Store Connect) :
1. **TestFlight** › **Test externe** › **+** : crée un groupe « Techniciens ».
2. Ajoute leurs e-mails (ou active le **lien public** et envoie-le-leur).
3. Ajoute la construction au groupe : Apple fait une petite vérification (environ 24 h) la première fois.

**Côté testeur** : installer l'app **TestFlight** depuis l'App Store sur l'iPhone, ouvrir l'invitation reçue par e-mail (ou le lien public), puis **Installer**.

---

Après le premier envoi, on peut noter le numéro de l'app Apple (App Store Connect › l'app › Informations sur l'app › **Identifiant Apple**, une suite de chiffres) dans `mobile/eas.json`, rubrique `submit.production.ios.ascAppId`. Ce n'est pas obligatoire.
