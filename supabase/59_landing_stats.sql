-- Étape 59 : statistiques de fréquentation des landing pages pour l'écran « Leads » du super administrateur (lecture seule, aucune landing modifiée). Rejouable.
-- Source : landing_presence (un signal toutes les 20 s par visiteur : première et dernière vue). Durée = dernière vue - première vue (un visiteur qui part vite compte quelques secondes).
-- Les clics sur les boutons ne sont pas enregistrés par les landing pages : ils ne sont pas dans ces chiffres.
create or replace function public.landing_stats() returns table (page text, derniere_heure int, aujourdhui int, duree_moyenne_s int, duree_mediane_s int, plus_de_30s int, plus_de_2min int)
language plpgsql stable security definer set search_path = public as
$$ declare debut timestamptz := date_trunc('day', now() at time zone 'Europe/Paris') at time zone 'Europe/Paris';
begin
  if not public.is_admin() then raise exception 'accès refusé'; end if;
  return query
  with v as (select coalesce(nullif(regexp_replace(p.page, '/+$', ''), ''), '/') as pg, p.first_seen, extract(epoch from (p.last_seen - p.first_seen)) as dur
             from public.landing_presence p where p.first_seen >= least(debut, now() - interval '1 hour'))
  select pg,
    (count(*) filter (where first_seen >= now() - interval '1 hour'))::int,
    (count(*) filter (where first_seen >= debut))::int,
    coalesce(round(avg(dur) filter (where first_seen >= debut)), 0)::int,
    coalesce(round((percentile_cont(0.5) within group (order by dur) filter (where first_seen >= debut))::numeric), 0)::int,
    (count(*) filter (where first_seen >= debut and dur >= 30))::int,
    (count(*) filter (where first_seen >= debut and dur >= 120))::int
  from v group by pg;
end $$;
revoke all on function public.landing_stats() from public, anon;
grant execute on function public.landing_stats() to authenticated;
