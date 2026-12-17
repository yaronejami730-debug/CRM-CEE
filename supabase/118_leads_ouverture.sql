-- 26/11/2026 : un lead de pub doit être ouvert (bouton « Appeler », « Créer le dossier »…) vite.
-- Pas ouvert après 5 min → notification au bureau ; puis à 15, 30 et 60 min. Jamais entre 22 h et 8 h (un lead de la nuit relance à 8 h).
alter table public.leads add column if not exists ouvert_at timestamptz, add column if not exists relance_n int not null default 0, add column if not exists relance_at timestamptz;
-- les leads déjà là ne déclenchent rien
update public.leads set ouvert_at = coalesce(ouvert_at, now()) where ouvert_at is null;
create index if not exists leads_pas_ouverts_idx on public.leads (created_at) where ouvert_at is null and dossier_id is null;
