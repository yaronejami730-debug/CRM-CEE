-- 137 · 02/12/2026 : adresse d'intervention manquante → relance du client 48 h, 24 h puis le matin même (jamais le soir ni la nuit),
-- puis « adresse bien enregistrée » dès qu'il l'a donnée (fonction technicien, tâche de chaque minute).
alter table public.dossiers add column if not exists adresse_relance_n int not null default 0;
alter table public.dossiers add column if not exists adresse_relance_at timestamptz;
alter table public.dossiers add column if not exists adresse_confirmee_at timestamptz;
