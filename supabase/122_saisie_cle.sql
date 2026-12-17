-- 28/11/2026 : création de dossier SANS doublon depuis l'app de saisie, même si le réseau coupe (appel en cours sur l'iPhone).
-- Chaque formulaire porte une clé (uuid tiré par le téléphone). Le téléphone peut renvoyer autant de fois qu'il veut :
-- la 1re demande réserve la clé, crée le dossier et l'inscrit ; les suivantes reçoivent le même dossier.
create table if not exists public.saisie_creations (
  cle uuid primary key,
  dossier_id uuid references public.dossiers(id) on delete set null,
  numero text,
  created_at timestamptz not null default now()
);
alter table public.saisie_creations enable row level security;
revoke all on public.saisie_creations from anon, authenticated;
grant all on public.saisie_creations to service_role;
create index if not exists saisie_creations_date_idx on public.saisie_creations (created_at);
