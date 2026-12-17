# Retour arrière des migrations

Chaque migration `NN_nom.sql` à partir de **18** a son script `down/NN_nom.down.sql`.

- **Ordre** : on défait dans l'ordre inverse : `21`, `20`, `19`, `18`. Un `down` suppose que les migrations suivantes sont déjà défaites.
- **Rejouables** : `up` et `down` peuvent être relancés sans erreur (`if exists`, `create or replace`).
- **Données** : un `down` n'efface que ce que son `up` a ajouté (colonnes, tables, photos déposées par un client). Les valeurs qui n'existent plus dans l'ancien modèle sont ramenées à l'équivalent le plus proche et restent lisibles dans le journal d'audit :
  `Infos client reçues → Nouveau`, `Avant / Pendant / Après pose → En cours`, `Annulé → Clos` ; catégories de documents `ordre_reparation → ordre`, `signe_electroniquement` et `pv_livraison → autre` ; comptes `opérateur → technicien`.
- **Le journal d'audit** n'est jamais purgé : seules ses nouvelles colonnes (`motif`, `statut_avant`, `statut_apres`, `user_agent`) disparaissent.
- Application : coller le fichier dans Supabase › SQL Editor › Run (comme les migrations). Vérifié par `src/sql/migrations18.test.ts` (up → down → up sur une vraie base Postgres).
- Après un `down`, régénérer au besoin `_tout_en_un.sql` à partir des migrations restantes.
