-- Étape 51 : boîte « Leads » du super administrateur et visiteurs en direct de la landing. Rejouable.
-- À lancer après 50_leads_champs_landing.sql.
-- 1. Un lead de la landing arrive au stade « lead » (boîte de réception du super administrateur) ; un bouton le passe au stade « client »,
--    où il rejoint la prospection et peut être confié à un téléprospecteur. Les leads existants restent « client ».
alter table public.leads add column if not exists stade text not null default 'client';
alter table public.leads drop constraint if exists leads_stade_chk;
alter table public.leads add constraint leads_stade_chk check (stade in ('lead', 'client'));
create index if not exists leads_stade_idx on public.leads (stade, created_at desc);

-- 2. Visiteurs en direct : chaque page ouverte envoie un signal toutes les 20 s (identifiant aléatoire créé à l'ouverture, jamais stocké
--    dans le navigateur, aucune adresse IP, aucun cookie, aucune donnée personnelle). « En ligne » = signal de moins de 45 s.
create table if not exists public.landing_presence (
  id uuid primary key, first_seen timestamptz not null default now(), last_seen timestamptz not null default now(), appareil text, page text);
alter table public.landing_presence enable row level security;   -- aucune règle : l'accès se fait uniquement par les fonctions ci-dessous
create index if not exists landing_presence_seen_idx on public.landing_presence (last_seen);

create or replace function public.landing_ping(p_id uuid, p_appareil text default null, p_page text default null) returns void
language plpgsql security definer set search_path = public as
$$ begin
  insert into public.landing_presence (id, appareil, page) values (p_id, left(p_appareil, 12), left(p_page, 60))
    on conflict (id) do update set last_seen = now(), page = excluded.page;
  if random() < 0.02 then delete from public.landing_presence where last_seen < now() - interval '1 day'; end if;
end $$;
revoke all on function public.landing_ping(uuid, text, text) from public;
grant execute on function public.landing_ping(uuid, text, text) to anon, authenticated;

create or replace function public.landing_online() returns table (en_ligne int, mobiles int, ordinateurs int, aujourdhui int)
language plpgsql stable security definer set search_path = public as
$$ begin
  if not public.is_admin() then raise exception 'accès refusé'; end if;
  return query select
    count(*) filter (where last_seen > now() - interval '45 seconds')::int,
    count(*) filter (where last_seen > now() - interval '45 seconds' and appareil = 'mobile')::int,
    count(*) filter (where last_seen > now() - interval '45 seconds' and appareil = 'ordinateur')::int,
    count(*) filter (where first_seen >= date_trunc('day', now()))::int
  from public.landing_presence;
end $$;
revoke all on function public.landing_online() from public, anon;
grant execute on function public.landing_online() to authenticated;
