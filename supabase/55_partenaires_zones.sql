-- Zones exclues par partenaire (départements non desservis). Rejouable.
alter table public.partenaires_tarif add column if not exists deps_exclus text[] not null default '{}';
