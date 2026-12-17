-- 28/11/2026 : statistiques des leads par plateforme (Meta, Google, site…) et dépenses publicitaires.
-- 1. pub_depenses : dépense par jour et par campagne, lue chaque heure dans l'API Meta (Marketing API) et l'API Google Ads
--    (fonction rappels → _shared/pub-depenses.ts). Personne ne l'écrit à la main ; lecture seulement via leads_pub_stats.
-- 2. leads_pub_stats(p_jours, p_argent) : leads LeadGold par plateforme (nombre, %, appelés, devenus dossiers, perdus), courbe jour par jour,
--    et, seulement si p_argent ET administrateur (ou serveur) : dépense, coût par lead, coût par dossier.
--    L'app de saisie l'appelle avec p_argent = false (Noam ne voit pas l'argent, comme la marge).

create table if not exists public.pub_depenses (
  jour date not null,
  plateforme text not null check (plateforme in ('meta', 'google')),
  campagne_id text not null,
  campagne text,
  depense numeric(12, 2) not null default 0,
  impressions bigint not null default 0,
  clics bigint not null default 0,
  conversions numeric(12, 2) not null default 0,
  maj_at timestamptz not null default now(),
  primary key (jour, plateforme, campagne_id)
);
alter table public.pub_depenses enable row level security;
revoke all on public.pub_depenses from anon, authenticated;
grant all on public.pub_depenses to service_role;

create or replace function public.leads_pub_stats(p_jours int default 30, p_argent boolean default true) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare
  j int := greatest(1, least(coalesce(p_jours, 30), 365));
  debut date := (now() at time zone 'Europe/Paris')::date - (j - 1);
  serveur boolean := coalesce(auth.role(), '') = 'service_role' or session_user = 'postgres';
  argent boolean;
  r jsonb;
begin
  if not (serveur or public.is_active()) then raise exception 'Accès refusé'; end if;
  argent := coalesce(p_argent, false) and (serveur or public.is_admin());
  with l as (
    select x.*, coalesce(x.demande_at, x.created_at) as arrive,
      case when x.source ilike '%meta%' or x.source ilike '%facebook%' or x.source ilike '%instagram%' then 'meta'
           when x.source ilike '%google%' then 'google'
           when x.source ilike '%site%' then 'site' else 'autre' end as pf
      from leads x
     where x.kind = 'client' and x.source like 'LeadGold%'
       and (coalesce(x.demande_at, x.created_at) at time zone 'Europe/Paris')::date >= debut),
  dep as (select plateforme pf, sum(depense) depense, sum(impressions) impressions, sum(clics) clics from pub_depenses where jour >= debut group by 1),
  pf as (select unnest(array['meta', 'google', 'site', 'autre']) pf),
  jr as (select (debut + g)::date jour from generate_series(0, j - 1) g),
  tot as (select count(*) n from l)
  select jsonb_build_object(
    'jours', j,
    'total', (select n from tot),
    'dossiers', (select count(*) from l where dossier_id is not null),
    'argent', argent,
    'par_plateforme', (select jsonb_agg(jsonb_build_object(
        'pf', pf.pf,
        'recus', (select count(*) from l where l.pf = pf.pf),
        'pct', (select case when tot.n > 0 then round(100.0 * count(*) / tot.n) end from l, tot where l.pf = pf.pf group by tot.n),
        'appeles', (select count(*) from l where l.pf = pf.pf and (l.ouvert_at is not null or l.call_count > 0 or l.dossier_id is not null)),
        'dossiers', (select count(*) from l where l.pf = pf.pf and l.dossier_id is not null),
        'perdus', (select count(*) from l where l.pf = pf.pf and l.statut = 'Perdu'),
        'depense', case when argent then (select depense from dep where dep.pf = pf.pf) end,
        'clics', case when argent then (select clics from dep where dep.pf = pf.pf) end,
        'impressions', case when argent then (select impressions from dep where dep.pf = pf.pf) end
      ) order by array_position(array['meta', 'google', 'site', 'autre'], pf.pf)) from pf),
    'par_jour', (select jsonb_agg(jsonb_build_object('j', jr.jour,
        'meta', (select count(*) from l where l.pf = 'meta' and (l.arrive at time zone 'Europe/Paris')::date = jr.jour),
        'google', (select count(*) from l where l.pf = 'google' and (l.arrive at time zone 'Europe/Paris')::date = jr.jour),
        'autres', (select count(*) from l where l.pf in ('site', 'autre') and (l.arrive at time zone 'Europe/Paris')::date = jr.jour),
        'dep_meta', case when argent then (select coalesce(sum(depense), 0) from pub_depenses d where d.plateforme = 'meta' and d.jour = jr.jour) end,
        'dep_google', case when argent then (select coalesce(sum(depense), 0) from pub_depenses d where d.plateforme = 'google' and d.jour = jr.jour) end
      ) order by jr.jour) from jr),
    'campagnes', case when argent then (select coalesce(jsonb_agg(c order by (c->>'depense')::numeric desc), '[]'::jsonb) from (
        select jsonb_build_object('pf', plateforme, 'campagne', max(campagne), 'depense', sum(depense), 'clics', sum(clics), 'conversions', sum(conversions)) c
          from pub_depenses where jour >= debut group by plateforme, campagne_id having sum(depense) > 0) z) end,
    'maj', case when argent then (select max(maj_at) from pub_depenses) end
  ) into r;
  return r;
end $$;
revoke all on function public.leads_pub_stats(int, boolean) from public, anon;
grant execute on function public.leads_pub_stats(int, boolean) to authenticated, service_role;
