-- Étape 54 : visiteurs en direct par landing page (adresse), pour l'écran « Leads » du super administrateur. Rejouable.
-- « En ligne » = signal de moins de 45 s ; « aujourd'hui » = visiteurs arrivés depuis minuit (heure de Paris).
create or replace function public.landing_online_pages() returns table (page text, en_ligne int, mobiles int, ordinateurs int, aujourdhui int)
language plpgsql stable security definer set search_path = public as
$$ begin
  if not public.is_admin() then raise exception 'accès refusé'; end if;
  return query select
    coalesce(nullif(regexp_replace(p.page, '/+$', ''), ''), '/'),
    (count(*) filter (where p.last_seen > now() - interval '45 seconds'))::int,
    (count(*) filter (where p.last_seen > now() - interval '45 seconds' and p.appareil = 'mobile'))::int,
    (count(*) filter (where p.last_seen > now() - interval '45 seconds' and p.appareil = 'ordinateur'))::int,
    (count(*) filter (where p.first_seen >= date_trunc('day', now() at time zone 'Europe/Paris') at time zone 'Europe/Paris'))::int
  from public.landing_presence p
  group by 1;
end $$;
revoke all on function public.landing_online_pages() from public, anon;
grant execute on function public.landing_online_pages() to authenticated;
