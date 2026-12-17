-- 28/11/2026 : liste de statuts des leads pour le bureau (app de saisie) + statistiques complètes des leads.
-- etat : où en est l'appel du lead, dans les mots du bureau. leads.statut (ancien champ, utilisé par les relances et le CRM)
-- est tenu à jour automatiquement à partir de etat.
alter table public.leads add column if not exists etat text not null default 'nouveau';
alter table public.leads drop constraint if exists leads_etat_check;
alter table public.leads add constraint leads_etat_check check (etat in
  ('nouveau', 'nrp1', 'nrp2', 'nrp3', 'nrp4', 'nrp5', 'rappeler', 'reflechit', 'pas_assure', 'deja_fait', 'hors_zone', 'faux_numero', 'pas_interesse', 'dossier'));
alter table public.leads add column if not exists etat_at timestamptz;
alter table public.leads add column if not exists premier_appel_at timestamptz;

-- reprise de l'existant
update public.leads set etat = case
    when dossier_id is not null or statut = 'Gagné' then 'dossier'
    when statut = 'Perdu' then 'pas_interesse'
    when statut = 'Injoignable' then 'nrp' || least(5, greatest(1, coalesce(call_count, 1)))::text
    when statut in ('À rappeler', 'Intéressé', 'Contacté') then 'rappeler'
    else 'nouveau' end
  where etat = 'nouveau';
update public.leads set premier_appel_at = coalesce(ouvert_at, last_call_at) where premier_appel_at is null and (ouvert_at is not null or last_call_at is not null);

create or replace function public.leads_etat_statut() returns trigger language plpgsql as
$$ begin
  if tg_op = 'INSERT' and new.etat = 'nouveau' and coalesce(new.statut, 'Nouveau') <> 'Nouveau' then
    new.etat := case new.statut when 'Gagné' then 'dossier' when 'Perdu' then 'pas_interesse' when 'Injoignable' then 'nrp1' else 'rappeler' end;
  end if;
  if tg_op = 'INSERT' or new.etat is distinct from old.etat then
    new.etat_at := now();
    new.statut := case
      when new.etat = 'nouveau' then 'Nouveau'
      when new.etat like 'nrp%' then 'Injoignable'
      when new.etat in ('rappeler', 'reflechit') then 'À rappeler'
      when new.etat = 'dossier' then 'Gagné'
      else 'Perdu' end;
  elsif new.statut is distinct from old.statut and new.etat = old.etat then
    -- un ancien écran a changé le statut : etat suit
    new.etat := case new.statut when 'Gagné' then 'dossier' when 'Perdu' then 'pas_interesse' when 'Injoignable' then 'nrp1'
      when 'À rappeler' then 'rappeler' when 'Nouveau' then 'nouveau' else 'rappeler' end;
    new.etat_at := now();
  end if;
  if new.dossier_id is not null and (tg_op = 'INSERT' or old.dossier_id is null) then new.etat := 'dossier'; new.statut := 'Gagné'; new.etat_at := now(); end if;
  if new.premier_appel_at is null and (new.ouvert_at is not null or new.last_call_at is not null) then new.premier_appel_at := coalesce(new.ouvert_at, new.last_call_at); end if;
  return new;
end $$;
drop trigger if exists leads_etat_statut on public.leads;
create trigger leads_etat_statut before insert or update on public.leads for each row execute function public.leads_etat_statut();

-- statistiques complètes des leads (remplace la version du SQL 121)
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
    -- 28/11/2026 (SQL 124) : statistiques complètes des leads
    'kpi', jsonb_build_object(
      'auj', (select count(*) from l where (l.arrive at time zone 'Europe/Paris')::date = (now() at time zone 'Europe/Paris')::date),
      'hier', (select count(*) from l where (l.arrive at time zone 'Europe/Paris')::date = (now() at time zone 'Europe/Paris')::date - 1),
      'j7', (select count(*) from l where l.arrive > now() - interval '7 days'),
      'j7_avant', (select count(*) from l where l.arrive <= now() - interval '7 days' and l.arrive > now() - interval '14 days'),
      'a_traiter', (select count(*) from l where l.etat in ('nouveau', 'nrp1', 'nrp2', 'nrp3', 'nrp4', 'nrp5', 'rappeler', 'reflechit') and l.dossier_id is null),
      'jamais_appeles', (select count(*) from l where l.etat = 'nouveau' and l.dossier_id is null),
      'appel_min', (select round((percentile_cont(0.5) within group (order by extract(epoch from (l.premier_appel_at - l.arrive)) / 60))::numeric) from l where l.premier_appel_at >= l.arrive),
      'appel_5min', (select count(*) from l where l.premier_appel_at >= l.arrive and l.premier_appel_at < l.arrive + interval '5 minutes'),
      'appeles', (select count(*) from l where l.premier_appel_at is not null),
      'dossier_h', (select round((percentile_cont(0.5) within group (order by extract(epoch from (d.created_at - l.arrive)) / 3600))::numeric, 1) from l join dossiers d on d.id = l.dossier_id where d.created_at >= l.arrive)),
    'par_etat', (select coalesce(jsonb_object_agg(etat, n), '{}'::jsonb) from (select l.etat, count(*) n from l group by 1) z),
    'heures', (select jsonb_agg(jsonb_build_object('d', d, 'h', h, 'n', n)) from (
        select extract(isodow from l.arrive at time zone 'Europe/Paris')::int d, extract(hour from l.arrive at time zone 'Europe/Paris')::int h, count(*) n from l group by 1, 2) z),
    'dommages', (select coalesce(jsonb_agg(jsonb_build_object('nom', nom, 'n', n) order by n desc), '[]'::jsonb) from (
        select coalesce(nullif(initcap(btrim(l.dommage)), ''), 'Non précisé') nom, count(*) n from l group by 1 order by 2 desc limit 8) z),
    'departements', (select coalesce(jsonb_agg(jsonb_build_object('dep', dep, 'n', n) order by n desc), '[]'::jsonb) from (
        select left(l.code_postal, 2) dep, count(*) n from l where l.code_postal ~ '^[0-9]{5}$' group by 1 order by 2 desc limit 10) z),
    'marques', (select coalesce(jsonb_agg(jsonb_build_object('nom', nom, 'n', n) order by n desc), '[]'::jsonb) from (
        select initcap(m) nom, count(*) n from (
          select case
            when v ~ '(peugeot|^[0-9]{3,4}\b|^p ?[0-9]{3})' then 'peugeot' when v ~ '(renault|clio|megane|mégane|scenic|scénic|captur|twingo|master|kangoo)' then 'renault'
            when v ~ '(citro|c[1-5]\b|berlingo)' then 'citroën' when v ~ '(volkswagen|vw|golf|polo|passat|beetle|tiguan)' then 'volkswagen'
            when v ~ '(bmw|e46|e36|x5|x6)' then 'bmw' when v ~ '(mercedes|classe|viano)' then 'mercedes' when v ~ '(audi|a3|a4|q3)' then 'audi'
            when v ~ '(toyota|prius|chr|c-hr|corolla|camry|yaris)' then 'toyota' when v ~ '(dacia|sandero|duster)' then 'dacia' when v ~ '(fiat|tipo|500|600)' then 'fiat'
            when v ~ '(ford|fiesta|focus)' then 'ford' when v ~ '(nissan|qashqai|juke)' then 'nissan' when v ~ '(kia|ceed|cède)' then 'kia' when v ~ '(hyundai|i40|i20|i30)' then 'hyundai'
            when v ~ '(seat|leon|ibiza|cupra)' then 'seat / cupra' when v ~ '(opel|corsa|astra)' then 'opel' when v ~ '(ds[0-9]|ds )' then 'ds'
            else null end m
          from (select lower(coalesce(l.vehicule, '')) v from l where coalesce(l.vehicule, '') <> '') x) y where m is not null group by 1 order by 2 desc limit 8) z),
    'argent', argent,
    'par_plateforme', (select jsonb_agg(jsonb_build_object(
        'pf', pf.pf,
        'recus', (select count(*) from l where l.pf = pf.pf),
        'pct', (select case when tot.n > 0 then round(100.0 * count(*) / tot.n) end from l, tot where l.pf = pf.pf group by tot.n),
        'appeles', (select count(*) from l where l.pf = pf.pf and (l.ouvert_at is not null or l.call_count > 0 or l.dossier_id is not null)),
        'dossiers', (select count(*) from l where l.pf = pf.pf and l.dossier_id is not null),
        'perdus', (select count(*) from l where l.pf = pf.pf and l.statut = 'Perdu'),
        'a_traiter', (select count(*) from l where l.pf = pf.pf and l.etat in ('nouveau', 'nrp1', 'nrp2', 'nrp3', 'nrp4', 'nrp5', 'rappeler', 'reflechit') and l.dossier_id is null),
        'nrp', (select count(*) from l where l.pf = pf.pf and l.etat like 'nrp%'),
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
