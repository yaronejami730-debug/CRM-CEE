# Recevoir automatiquement les leads Meta (Facebook / Instagram)

Deux voies, au choix ou ensemble :

## 1. Import du fichier (disponible tout de suite)
Gestionnaire de publicités Meta › **Leads** › télécharger le CSV. Dans l'application : **Prospection › Importer**. Les doublons (même numéro) sont ignorés ; la campagne, l'ensemble de pubs et l'annonce sont conservés ; le consentement n'est enregistré **que si la case est cochée** dans le formulaire.

## 2. Réception automatique (webhook)
La fonction `meta-leads` (dossier `supabase/functions/meta-leads`) reçoit chaque lead dès qu'il est envoyé. Elle vérifie la signature de Meta, relit le lead par l'API Graph, applique les mêmes règles que l'import et l'ajoute (doublons ignorés). Elle n'écrit aucune donnée personnelle dans ses journaux.

À faire chez Meta (je ne peux pas le faire à ta place) :
1. **developers.facebook.com** › créer une application (type « Entreprise »), ajouter le produit **Webhooks**, objet **Page**, champ **leadgen**.
2. URL de rappel : `https://gbzzhhdoxynjwwpxzvff.supabase.co/functions/v1/meta-leads` ; jeton de vérification : une chaîne secrète que tu choisis.
3. Autorisations de l'application : `leads_retrieval`, `pages_manage_metadata`, `pages_show_list` (examen Meta requis pour l'usage en production).
4. Abonner la **Page** à l'application (Graph API : `POST /{page-id}/subscribed_apps?subscribed_fields=leadgen`) et générer un **jeton d'accès de Page de longue durée**.

Puis enregistrer les secrets dans Supabase (jamais dans le code) :
```
supabase secrets set META_APP_SECRET=... META_VERIFY_TOKEN=... META_PAGE_TOKEN=...
# optionnel : formulaires de recrutement de partenaires
supabase secrets set META_FORM_KINDS='{"ID_FORMULAIRE_PARTENAIRES":"partenaire"}'
```
La fonction renvoie `503` tant que les secrets ne sont pas tous définis : elle n'accepte rien.

## Consentement (particuliers)
Depuis le 11 août 2026, appeler un particulier exige son **consentement préalable** (valable un an, preuve conservée trois ans). Ajoute dans ton formulaire Meta une **question de consentement** explicite, par exemple : « J'accepte d'être contacté par téléphone par Express Pare-Brise au sujet de ma demande », à cocher. Sans cette question, les leads clients seront importés mais **jamais proposés à l'appel**.
