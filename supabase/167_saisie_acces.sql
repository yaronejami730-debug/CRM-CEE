-- 16/12/2026 : liens de saisie nominatifs. Mêmes droits que le lien principal (SAISIE_TOKEN) et même code (SAISIE_CODE) ;
-- seul le menu change (vues). Lu uniquement par la fonction saisie-dossier (clé service) : RLS active, aucune politique.
create table if not exists public.saisie_acces (
  id uuid primary key default gen_random_uuid(),
  nom text not null,
  jeton text not null unique check (jeton ~ '^[A-Za-z0-9_-]{32,64}$'),
  vues text[],            -- null = tout le menu
  actif boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.saisie_acces enable row level security;
revoke all on public.saisie_acces from anon, authenticated;

-- Le lien de chaque personne s'ajoute à part (jeton secret, jamais dans le dépôt) :
-- insert into public.saisie_acces (nom, jeton, vues) values ('<Prénom>', '<jeton 32 à 64 caractères>', array['dossiers','agenda','messages','leads']);
