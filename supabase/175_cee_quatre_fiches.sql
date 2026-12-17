-- 175 · Fiche de revenus du foyer : bleue (très modeste), jaune (modeste), violette (intermédiaire), rose (supérieur). 17/12/2026.
-- Miroir de supabase/functions/_shared/cee.ts (ancien barème 2026, en attendant le barème 2027).
alter table public.dossiers drop constraint if exists dossiers_categorie_revenus_chk;
update public.dossiers set categorie_revenus = 'superieur' where categorie_revenus = 'classique';
alter table public.dossiers add constraint dossiers_categorie_revenus_chk
  check (categorie_revenus is null or categorie_revenus in ('tres_modeste', 'modeste', 'intermediaire', 'superieur'));
