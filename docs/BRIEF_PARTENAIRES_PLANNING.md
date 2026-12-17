# Brief : partenaires, tarifs, planning, parkings, météo (état au 1er novembre 2026)

Périmètre : répartition des rendez-vous, paiement des techniciens partenaires, parkings, météo.
**Hors périmètre, à ne jamais toucher** : landing pages, leads entrants, SMS, mails, workflows de relance, campagnes (en ligne sur Google).

## 1. Ce qui existe dans le code (branche `tarifs-partenaires-planning`)

**Réglages › Tarifs partenaires** (`src/tarifs/`)
- Fiche partenaire : point de départ, prix minimum / maximum, interventions par jour, consommation, hauteur du véhicule, **départements desservis** (cases à décocher).
- Grille de prix par commune (1 285 communes d'Île-de-France), recalculée automatiquement quand un réglage change.
- **Montée du prix** : Proportionnel / Favorable (défaut) / Très favorable. Exemple Paris 15e, 50-70 € : Prunay-en-Yvelines passe de 60 € à 67 € (70 € en « très favorable »).
- **Carte des prix** : communes coloriées avec leurs vraies limites, tarif au survol, fiche détaillée, département exclu en gris.
- **Simulateur de trajet** : départ + n'importe quelle adresse (autocomplétion), trafic réel Mapbox selon le jour et l'heure, durée, kilomètres, carburant, tarif de la commune, **température et pluie à l'arrivée**, meilleur / pire moment de la journée, « je dois arriver à », tracé du chemin principal et du chemin alternatif non retenu.
- **Parkings couverts** : bouton « afficher tous les parkings d'Île-de-France », fiche au clic, 5 parkings les plus proches d'une commune ou d'une arrivée.
- **Météo en direct** : température sur place, radar de pluie (bouton, zoom 7 maximum).
- **Réglages** : carburant (gazole, SP95-E10, SP95, SP98, E85, GPL) avec le prix du jour (données prix-carburants.gouv.fr), circulation, arrondi, météo, **planning** (durée d'intervention, horaires, détour maximum, horizon de suggestion).
- **Démo planning** : génère 3 à 6 rendez-vous fictifs sur 2 jours, vue technicien (rendez-vous, trajets, gains, météo sur place) et vue CRM (pourquoi ce créneau, alternatives), carte avec zoom automatique, bloc « prendre un nouveau rendez-vous » avec suggestions.

**Suggestion de rendez-vous** (`src/rdv/suggestions.ts`, panneau `SuggestionsRdv`, dans la fiche dossier)
- Cherche sur 48 h les créneaux qui ajoutent le moins de trajet à la tournée du technicien, dans la limite de ses rendez-vous par jour et de ses horaires.
- Classe : détour d'abord ; la pluie (+25 min équivalent) et le froid sous le seuil de la colle (+40) font passer un créneau derrière. Le choix reste toujours libre.
- Pas d'IA : un calcul déterministe (insertion dans la tournée + temps de trajet Mapbox). C'est exact, instantané, gratuit et explicable. Une IA ne servirait qu'à rédiger une explication, pas à décider.

**Base de données** (fichiers `supabase/47_*`, `55_*`) : tables `partenaires_tarif`, `parkings`, `parking_retours`, `meteo_checks`, `partner_billing`, colonnes `rdv_*` / `prix_*` / `meteo_*` sur `dossiers`, prix figé (seul le super administrateur le modifie), ligne « à facturer » créée à la fin de l'intervention, récapitulatif mensuel.

## 2. Ce qui n'est PAS fait

| Point | État |
|---|---|
| Migrations en production | **Non appliquées.** La base de production n'a ni `partenaires_tarif`, ni `parkings`, ni les colonnes `rdv_*`. Le préalable (type de contact « Partenaire technicien ») est préparé. |
| Parkings : 490 de départ | Fichier prêt (`47_parkings_donnees.sql`), non chargé. |
| Parkings : 966 de plus (OpenStreetMap) | Récupérés en partie (Paris 140, 92 243, 94 177, 78 129, 91 118, 93 97, 77 52, **95 : 10 seulement**). La recherche a échoué sur plusieurs secteurs ; à relancer. Les surfaces sous un pont ou un viaduc n'ont rien donné : à ajouter à la main. |
| Sécurité du site (CSP, `vercel.json`) | **Non modifiée** : la règle s'applique aussi aux landings. En production, Mapbox, le radar RainViewer et le prix des carburants seraient bloqués tant que cette règle n'est pas étendue au CRM seul. |
| Variable `VITE_MAPBOX_TOKEN` | Existe en local seulement. À ajouter dans Vercel + restreindre le jeton à vos domaines dans la console Mapbox. |
| Fonctions Edge `meteo-recheck`, `send-lieu-sms` | Déployées, mais sans tables ni secrets (`METEO_RECHECK_SECRET`, etc.) ni planification pg_cron. |
| Nettoyage des données de test | **Non fait** (voir §4). |
| Trafic réel dans la grille de prix | Non : la grille utilise la simulation du moteur. Le trafic réel est branché sur le simulateur et sur les suggestions. |
| Envoi automatique du créneau au client | Non. Le panneau suggère, l'opérateur choisit. Le « proposer tout de suite un rendez-vous sous 48 h » dès que le dossier est complet reste à brancher. |
| Regroupement par zone dans la journée | Le moteur favorise déjà les rendez-vous voisins (moindre détour). Une règle stricte « une zone par jour » n'existe pas encore. |
| Tests 4 `calibreur_lien` | Échouent déjà sans mes modifications (problème antérieur). |

## 3. À faire, dans l'ordre

1. Valider l'application des migrations (voir §4) : 1) type de contact, 2) `47_tarifs_meteo_parkings.sql`, 3) `55_partenaires_zones.sql`, 4) parkings.
2. Créer les contacts « Partenaire technicien » et leurs fiches (point de départ, prix, zones).
3. Étendre la sécurité du site (CSP) au CRM seulement, ou valider une modification mesurée de `vercel.json` (n'ajoute que des autorisations).
4. Ajouter `VITE_MAPBOX_TOKEN` dans Vercel, restreindre le jeton.
5. Secrets et planification météo (`docs/TARIFS_METEO.md`, étapes 3 et 4).
6. Test complet : lead → client → portail → suggestion de rendez-vous → prix figé → intervention → ligne à facturer.

## 4. Base de production : ce que j'ai constaté

- Projet Supabase `EPPBRISE` (`gbzzhhdoxynjwwpxzvff`). La CLI de l'ordinateur est connectée à un autre compte (projet Orvolt) : elle ne voit pas ce projet.
- Migrations manquantes : 43 (lien calibreur), 44 (code SMS du suivi), 45 (équipe et leads), 47, 48 (push), 53 (leads répétés). **Seules 47 et 55 concernent ce périmètre.** 43, 44, 45, 48 et 53 touchent aux SMS, mails ou leads : volontairement laissées de côté.
- Données de test : 26 leads (tous des tests, sauf peut-être « Amidou BAH », saisi à la main le 27/10) et 9 dossiers (D-26-0001 à 0009, tous des tests). Un contact calibreur à conserver.

## 5. Règles à respecter

- Ne pas modifier : landing pages, `landing-lead`, SMS, mails, relances, campagnes, `vercel.json`.
- Un prix figé ne change plus (sauf super administrateur).
- Les estimations (trafic prévu, météo, carburant moyen) sont affichées comme des estimations.
