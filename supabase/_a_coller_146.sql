-- 146 (09/12/2026) : conseil météo du technicien (colle et précautions selon la météo de la pose).
-- Un CONSEIL, jamais un blocage. Catalogue des colles et seuils saisis par l'administrateur (fiches techniques des fabricants).
-- Traçabilité sur le dossier : météo relevée, colle conseillée, colle utilisée (+ pourquoi), fin de pose, heure de libération annoncée.
create table if not exists public.colles (
  id uuid primary key default gen_random_uuid(),
  nom text not null check (length(btrim(nom)) between 1 and 80),
  marque text check (length(coalesce(marque, '')) <= 60),
  type text not null default 'mono' check (type in ('mono', 'bi')),
  temp_min numeric not null default 5 check (temp_min between -30 and 40),
  temp_max numeric not null default 35 check (temp_max between -10 and 60),
  liberation_min integer not null default 60 check (liberation_min between 0 and 2880),
  application text not null default 'froid' check (application in ('chaud', 'froid')),
  prise_acceleree boolean not null default false,
  vitrage_lourd boolean not null default false,
  standard boolean not null default false,
  remarque text check (length(coalesce(remarque, '')) <= 300),
  actif boolean not null default true,
  ordre integer not null default 0,
  created_at timestamptz not null default now(),
  check (temp_min < temp_max)
);
alter table public.colles enable row level security;
drop policy if exists colles_lire on public.colles;
create policy colles_lire on public.colles for select to authenticated using (public.is_staff());
drop policy if exists colles_admin on public.colles;
create policy colles_admin on public.colles for all to authenticated using (public.is_admin()) with check (public.is_admin());

create table if not exists public.conseil_meteo_reglages (
  id integer primary key default 1 check (id = 1),
  reglages jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
insert into public.conseil_meteo_reglages (id) values (1) on conflict do nothing;
alter table public.conseil_meteo_reglages enable row level security;
drop policy if exists cmr_lire on public.conseil_meteo_reglages;
create policy cmr_lire on public.conseil_meteo_reglages for select to authenticated using (public.is_staff());
drop policy if exists cmr_admin on public.conseil_meteo_reglages;
create policy cmr_admin on public.conseil_meteo_reglages for update to authenticated using (public.is_admin()) with check (public.is_admin());

alter table public.dossiers add column if not exists grand_vitrage boolean not null default false;
alter table public.dossiers add column if not exists colle_conseil jsonb;            -- météo relevée + colle conseillée (dernier calcul vu par le technicien)
alter table public.dossiers add column if not exists colle_utilisee_id uuid references public.colles(id) on delete set null;
alter table public.dossiers add column if not exists colle_utilisee_nom text;
alter table public.dossiers add column if not exists colle_pourquoi text;
alter table public.dossiers add column if not exists fin_pose_at timestamptz;
alter table public.dossiers add column if not exists liberation_at timestamptz;
alter table public.dossiers add column if not exists tech_conseil_veille date;      -- récapitulatif de la veille envoyé pour cette date
do $$ begin
  alter table public.dossiers add constraint dossiers_colle_textes_len check (length(coalesce(colle_utilisee_nom, '')) <= 120 and length(coalesce(colle_pourquoi, '')) <= 300);
exception when duplicate_object then null; end $$;

select (select count(*) from public.colles) as colles, (select count(*) from public.conseil_meteo_reglages) as reglages;
