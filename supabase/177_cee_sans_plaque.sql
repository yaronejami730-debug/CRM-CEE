-- 177 · CEE (17/12/2026) : plus de plaque d'immatriculation. La règle « plaque obligatoire à partir de Planifié » (vitrage) est retirée.
alter table public.dossiers drop constraint if exists dossiers_plaque_requise_chk;
