-- 143 (09/12/2026) : rendez-vous de principe (interne).
-- La saisie note un jour et une heure convenus avec le client, même sans les documents (le lien est déjà parti).
-- Rien n'est envoyé au client ni au technicien. Dans le CRM, le dossier affiche « un rendez-vous de principe a déjà été pris ».
alter table public.dossiers add column if not exists rdv_principe_at timestamptz;
alter table public.dossiers add column if not exists rdv_principe_le timestamptz;
alter table public.dossiers add column if not exists rdv_principe_par text;
do $$ begin
  alter table public.dossiers add constraint dossiers_rdv_principe_par_len check (length(coalesce(rdv_principe_par, '')) <= 80);
exception when duplicate_object then null; end $$;
create index if not exists dossiers_rdv_principe_idx on public.dossiers (rdv_principe_at) where rdv_principe_at is not null;
select column_name from information_schema.columns where table_schema = 'public' and table_name = 'dossiers' and column_name like 'rdv_principe%';
