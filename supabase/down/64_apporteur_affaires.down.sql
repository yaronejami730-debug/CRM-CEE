drop index if exists public.dossiers_apporteur_idx;
alter table public.dossiers drop column if exists apporteur_contact_id;
drop index if exists public.contacts_apporteur_token_key;
alter table public.contacts drop constraint if exists contacts_apporteur_token_chk;
alter table public.contacts drop column if exists apporteur_token;
