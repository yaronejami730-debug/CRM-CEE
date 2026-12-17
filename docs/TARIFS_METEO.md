# Tarif partenaire, météo du rendez-vous, parkings couverts

Migration `supabase/47_tarifs_meteo_parkings.sql` (+ `47_parkings_donnees.sql`, les 490 parkings de départ). Retour arrière : `supabase/down/47_tarifs_meteo_parkings.down.sql`.

## Mise en route (dans l'ordre)
1. **SQL** : coller dans Supabase › SQL Editor `47_tarifs_meteo_parkings.sql`, puis `47_parkings_donnees.sql` (rejouables).
2. **Fonctions Edge** : `supabase functions deploy meteo-recheck send-lieu-sms` (la première est publique : `verify_jwt = false` dans `config.toml`).
3. **Secrets** (Supabase › Edge Functions › Secrets) :
   - `METEO_RECHECK_SECRET` : au moins 16 caractères, au hasard.
   - `EQUIPE_ALERT_PHONE` (portable de l'équipe, alerte SMS) et `EQUIPE_ALERT_EMAIL` (sinon `LEAD_NOTIFY_EMAIL`, puis `BREVO_SENDER_EMAIL`).
   - Déjà utilisés par ailleurs : `ALLMYSMS_LOGIN`, `ALLMYSMS_API_KEY`, `ALLMYSMS_SENDER` (SMS), `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `PORTAL_BASE_URL` (e-mail d'alerte).
4. **Planification** (SQL Editor, rôle postgres, une seule fois) :
   `select public.schedule_meteo_recheck('https://<ref>.supabase.co/functions/v1/meteo-recheck', '<METEO_RECHECK_SECRET>');`
   pg_cron appelle la fonction **chaque heure** ; elle n'agit qu'à 7 h et 18 h, heure de Paris (été comme hiver).
   Essai : `curl -X POST -H "x-meteo-secret: <secret>" "https://<ref>.supabase.co/functions/v1/meteo-recheck?force=matin&dry=1"` liste ce qui serait vérifié sans rien écrire.
5. **Réglages › Tarifs partenaires** : onglet Réglages (gazole, créneau, base, simulations, arrondi, seuils météo), puis une fiche par partenaire (point de départ) et « Calculer la grille ».

## Fonctionnement
- **Prix** : le moteur `src/vendor/tarif-technicien.js` (fourni, non modifié) tourne dans le navigateur ; la grille (1 285 communes) est enregistrée dans `partenaires_tarif.grille`. Elle est recalculée automatiquement dès que le point de départ, un prix, une tournée, la consommation ou un réglage change (`grille_params` ≠ réglages actuels). Au rendez-vous, le prix est lu dans la grille, détaillé (base, détour, part trajet, arrondi, carburant, trajet direct) puis **figé** par « Valider et figer » ; ensuite seul le super administrateur peut le modifier.
- **Coût total de l'intervention** = prix arrondi payé au partenaire (le carburant, affiché pour contrôle, y est inclus).
- **Facturation** : à la fin de l'intervention du technicien, une ligne « à facturer » est créée avec le prix figé ; récapitulatif mensuel par partenaire (Réglages › Tarifs partenaires › Facturation).
- **Météo** : `meteoFavorable` = pluie max < 40 % ET cumul < 0,3 mm sur le créneau (réglable) ; avertissement si la température min est sous 5 °C ; « trop tôt » au-delà de 15 jours. Cache d'une heure par lieu (0,01°) et date.
- **Alertes** : si le verdict bascule (favorable ↔ pluie), notification dans la liste des dossiers, e-mail et SMS à l'équipe avec 3 parkings proches. La veille à 18 h, le texte du SMS du lieu est préparé ; il part seulement quand l'équipe clique « Valider et envoyer » (fiche du dossier, onglet Infos).
- **Parkings** : Réglages › Parkings couverts (carte, filtre par statut, ajout manuel). Retour terrain du technicien (fiche d'intervention) : un « non » → non viable, deux « oui » → validé sur place.
- **Agent vérificateur** (chaque mois) : `ANTHROPIC_API_KEY=… node scripts/verifier-parkings.mjs scripts/parkings-couverts-idf.json` produit `parkings-verifies.json` ; `node scripts/parkings-vers-sql.mjs parkings-verifies.json > maj.sql` puis coller `maj.sql` dans le SQL Editor (les parkings « terrain » et « ko » ne sont jamais écrasés).

Toutes les distances et durées sont des estimations (bouchons simulés, pas de trafic en temps réel).
