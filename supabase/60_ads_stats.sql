-- Étape 60 : coûts publicitaires saisis chaque jour (Google Ads…) pour calculer le coût par lead et le coût d'acquisition dans l'écran « Leads ». Rejouable.
-- Une ligne par jour et par plateforme (et par campagne si renseignée). Réservé au super administrateur. Rien dans les landing pages ni dans les leads n'est modifié.
-- Retour arrière : supabase/down/60_ads_stats.down.sql
create table if not exists public.ads_stats (
  id uuid primary key default gen_random_uuid(),
  jour date not null,
  plateforme text not null default 'google' check (plateforme in ('google', 'facebook', 'autre')),
  campagne text check (campagne is null or length(campagne) <= 80),
  cout numeric(10,2) not null default 0 check (cout >= 0 and cout <= 1000000),
  clics integer not null default 0 check (clics >= 0 and clics <= 10000000),
  impressions integer not null default 0 check (impressions >= 0 and impressions <= 1000000000),
  note text check (note is null or length(note) <= 300),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists ads_stats_uq on public.ads_stats (jour, plateforme, coalesce(campagne, ''));
create index if not exists ads_stats_jour_idx on public.ads_stats (jour desc);
alter table public.ads_stats enable row level security;
drop policy if exists ads_stats_admin on public.ads_stats;
create policy ads_stats_admin on public.ads_stats for all to authenticated using (public.is_admin()) with check (public.is_admin());
create or replace function public.ads_stats_touch() returns trigger language plpgsql as $$ begin new.updated_at := now(); return new; end $$;
drop trigger if exists ads_stats_touch on public.ads_stats;
create trigger ads_stats_touch before update on public.ads_stats for each row execute function public.ads_stats_touch();
