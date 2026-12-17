drop function if exists public.lead_to_dossier(uuid);
alter table public.leads drop column if exists dossier_id;
