-- 132 · 29/11/2026 : dans le CRM, le bureau voit les 3 photos du client (gros plan de l'impact, compteur, face avant plaque visible)
-- et choisit lui-même celles que le technicien doit (re)prendre, photo par photo (« Redemander »).
-- null = automatique (comme avant : le technicien prend celles qui manquent dans l'espace du client).
-- tableau = exactement ces photos du constat, même si le client en a déjà envoyé une (photo floue, mauvais angle…).
alter table public.dossiers add column if not exists tech_photos_demandees text[]
  check (tech_photos_demandees <@ array['constat_impact', 'constat_compteur', 'constat_plaque']::text[]);
