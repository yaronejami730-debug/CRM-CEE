-- Étape 171 (CRM Éco CEE, 17/12/2026) : réponses de qualification de la saisie (télépro) et catégorie de revenus du foyer.
--   qualif : réponses brutes (maison individuelle, Bâtiments de France, + de 15 ans, surface, compteur, pièces à vivre, hauteur sous plafond,
--            radiateurs, chauffage actuel, eau chaude, personnes au foyer, RFR) : voir supabase/functions/_shared/cee.ts
--   zone_revenus : 'idf' ou 'hors_idf' (commune du logement) ; categorie_revenus : barème 2026, calculé à la création.
-- Rejouable. Après 170.
alter table public.dossiers add column if not exists qualif jsonb;
alter table public.dossiers add column if not exists zone_revenus text;
alter table public.dossiers add column if not exists categorie_revenus text;
alter table public.dossiers drop constraint if exists dossiers_zone_revenus_chk;
alter table public.dossiers add constraint dossiers_zone_revenus_chk check (zone_revenus is null or zone_revenus in ('idf', 'hors_idf'));
alter table public.dossiers drop constraint if exists dossiers_categorie_revenus_chk;
alter table public.dossiers add constraint dossiers_categorie_revenus_chk check (categorie_revenus is null or categorie_revenus in ('tres_modeste', 'modeste', 'classique'));
alter table public.dossiers drop constraint if exists dossiers_qualif_chk;
alter table public.dossiers add constraint dossiers_qualif_chk check (qualif is null or (jsonb_typeof(qualif) = 'object' and pg_column_size(qualif) <= 4096));
create index if not exists dossiers_categorie_revenus_idx on public.dossiers (categorie_revenus);
