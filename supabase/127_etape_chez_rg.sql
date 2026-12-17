-- 127 · 28/11/2026 : l'étape « Instruction Réseau Glace » est coupée en deux, entièrement automatique :
--   attente_verif_rg = « À envoyer à Réseau Glace » : carte grise + attestation reçues, Réseau Glace ne nous a encore rien écrit sur ce dossier
--   chez_rg          = « Chez Réseau Glace » : dès le 1er e-mail de Réseau Glace sur ce dossier (fonction reseauglace-mail)
alter table public.dossiers drop constraint if exists dossiers_etape_bureau_check;
alter table public.dossiers add constraint dossiers_etape_bureau_check
  check (etape_bureau in ('nouveau', 'attente_documents', 'attente_verif_rg', 'chez_rg', 'complement', 'acceptation', 'signature', 'intervention',
                          'intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation'));

-- reprise : un dossier « Instruction Réseau Glace » qui a déjà un n° Réseau Glace ou un message de Réseau Glace est chez Réseau Glace
update public.dossiers d set etape_bureau = 'chez_rg'
 where d.etape_bureau = 'attente_verif_rg'
   and (d.rg_dossier is not null or exists (select 1 from public.dossier_messages m where m.dossier_id = d.id and m.author_role = 'reseauglace'));

create or replace function public.saisie_a_relancer() returns table (dossier_id uuid, quoi text, numero text, client text, depuis timestamptz)
language sql stable security definer set search_path = public as
$$
  with d as (
    select d.id, d.numero, d.etape_bureau, d.rg_dossier, d.date_intervention, nullif(trim(concat_ws(' ', d.client_prenom, d.client_nom)), '') as client,
           coalesce((select max(ch.created_at) from public.dossier_changements ch where ch.dossier_id = d.id and ch.quoi = 'etape' and ch.apres = d.etape_bureau), d.created_at) as depuis
      from public.dossiers d
     where d.purged_at is null and d.statut not in ('Annulé', 'Clos', 'Payé')
       and d.etape_bureau in ('attente_verif_rg', 'acceptation', 'signature', 'intervention'))
  select id, case when etape_bureau = 'attente_verif_rg' then 'rg_a_envoyer' else 'a_appeler' end, numero, client, depuis
    from d
   where depuis < now() - interval '2 hours'
     and ((etape_bureau = 'attente_verif_rg')
       or (etape_bureau in ('acceptation', 'signature', 'intervention') and date_intervention is null))
   order by depuis
$$;

create or replace function public.saisie_stats() returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare
  auj date := (now() at time zone 'Europe/Paris')::date;
  r jsonb;
begin
  with base as (
    select d.id, d.created_at,
           coalesce((select min(k.sent_at) from public.client_tokens k where k.dossier_id = d.id and k.kind = 'portail' and k.sent_at is not null), d.created_at) as debut,
           least((select min(p.server_time) from public.photos p where p.dossier_id = d.id and p.origine = 'client' and p.step_key = 'cl_carte_grise'),
                 (select min(x.created_at) from public.dossier_documents x where x.dossier_id = d.id and x.kind = 'carte_grise_client')) as cg,
           least((select min(p.server_time) from public.photos p where p.dossier_id = d.id and p.origine = 'client' and p.step_key = 'cl_memo_assurance'),
                 (select min(x.created_at) from public.dossier_documents x where x.dossier_id = d.id and x.kind = 'attestation_client')) as att
      from public.dossiers d
     where d.purged_at is null and d.statut <> 'Annulé' and d.created_at > now() - interval '12 months'),
  c as (select id, greatest(cg, att) as fini, extract(epoch from (greatest(cg, att) - debut)) / 3600 as h from base where cg is not null and att is not null),
  jours as (select (auj - g)::date as j from generate_series(0, 13) g),
  crees as (select (created_at at time zone 'Europe/Paris')::date as j, count(*) n from public.dossiers where purged_at is null and created_at > now() - interval '15 days' group by 1),
  rg as (
    select distinct on (ch.dossier_id, (ch.created_at at time zone 'Europe/Paris')::date)
           ch.dossier_id, (ch.created_at at time zone 'Europe/Paris')::date as j, ch.created_at
      from public.dossier_changements ch
     where ch.quoi = 'etape' and ch.apres = 'chez_rg' and ch.created_at > now() - interval '15 days'
     order by ch.dossier_id, (ch.created_at at time zone 'Europe/Paris')::date, ch.created_at),
  -- délai Réseau Glace → accord de l'assurance (première entrée en « Instruction Réseau Glace » puis première étape d'après)
  rga as (
    select ch.dossier_id, min(ch.created_at) filter (where ch.apres in ('chez_rg', 'attente_verif_rg')) as entre,
           min(ch.created_at) filter (where ch.apres in ('acceptation', 'signature', 'intervention', 'intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation')) as accepte
      from public.dossier_changements ch where ch.quoi = 'etape' and ch.created_at > now() - interval '12 months' group by 1),
  -- 28/11/2026 : leads LeadGold, datés du jour de leur demande
  ld as (select l.id, l.dossier_id, l.source, l.statut, coalesce(l.demande_at, l.created_at) as created_at from public.leads l where l.kind = 'client' and l.source like 'LeadGold%' and coalesce(l.demande_at, l.created_at) > now() - interval '90 days'),
  ldc as (select l.created_at, d.created_at as dossier_le from ld l join public.dossiers d on d.id = l.dossier_id where d.created_at >= l.created_at)
  select jsonb_build_object(
    'crees_auj', coalesce((select n from crees where j = auj), 0),
    'crees_jours', (select jsonb_agg(jsonb_build_object('j', jours.j, 'n', coalesce(crees.n, 0)) order by jours.j desc) from jours left join crees using (j)),
    'crees_30j', (select count(*) from public.dossiers where purged_at is null and created_at > now() - interval '30 days'),
    'complets', (select count(*) from c),
    'incomplets', (select count(*) from base) - (select count(*) from c),
    'complets_auj', (select count(*) from c where (fini at time zone 'Europe/Paris')::date = auj),
    'heures_moyenne', (select round(avg(greatest(h, 0))::numeric, 1) from c),
    'heures_mediane', (select round((percentile_cont(0.5) within group (order by greatest(h, 0)))::numeric, 1) from c),
    'rg_auj', (select count(*) from rg where j = auj),
    'rg_en_cours', (select count(*) from public.dossiers where purged_at is null and etape_bureau = 'chez_rg'),
    'rg_jours', (select jsonb_agg(jsonb_build_object('j', jours.j, 'n', (select count(*) from rg where rg.j = jours.j),
        'dossiers', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'numero', d.numero, 'client', nullif(trim(concat_ws(' ', d.client_prenom, d.client_nom)), ''), 'etape', d.etape_bureau, 'le', rg.created_at) order by rg.created_at)
                              from rg join public.dossiers d on d.id = rg.dossier_id where rg.j = jours.j), '[]'::jsonb)) order by jours.j desc) from jours),
    'rg_heures_accord', (select round(avg(extract(epoch from (accepte - entre)) / 3600)::numeric, 1) from rga where entre is not null and accepte > entre),
    'par_etape', (select coalesce(jsonb_object_agg(e, n), '{}'::jsonb) from (select coalesce(etape_bureau, 'nouveau') e, count(*) n from public.dossiers
                    where purged_at is null and statut not in ('Annulé', 'Clos', 'Payé') group by 1) x),
    'interventions_7j', (select count(*) from public.dossiers where purged_at is null and date_intervention between auj and auj + 6),
    'interventions_auj', (select count(*) from public.dossiers where purged_at is null and date_intervention = auj),
    'leads_auj', (select count(*) from ld where (created_at at time zone 'Europe/Paris')::date = auj),
    'leads_30j', (select count(*) from ld where created_at > now() - interval '30 days'),
    'leads_a_traiter', (select count(*) from public.leads where kind = 'client' and source like 'LeadGold%' and dossier_id is null and not do_not_contact and etat in ('nouveau', 'nrp1', 'nrp2', 'nrp3', 'nrp4', 'nrp5', 'rappeler', 'reflechit')),
    'leads_transformes_30j', (select count(*) from ld where dossier_id is not null and created_at > now() - interval '30 days'),
    'leads_heures_dossier', (select round(avg(extract(epoch from (dossier_le - created_at)) / 3600)::numeric, 1) from ldc),
    'leads_sources', (select coalesce(jsonb_object_agg(s, n), '{}'::jsonb) from (select coalesce(nullif(replace(source, 'LeadGold · ', ''), ''), 'Autre') s, count(*) n from ld where created_at > now() - interval '30 days' group by 1) x)
  ) into r;
  return r;
end $$;

create or replace function public.stats_completes(p_jours int default 30) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare
  j int := greatest(1, least(coalesce(p_jours, 30), 365));
  debut timestamptz := now() - make_interval(days => j);
  auj date := (now() at time zone 'Europe/Paris')::date;
  r jsonb;
begin
  if not (coalesce(auth.role(), '') = 'service_role' or public.is_active() or session_user = 'postgres') then raise exception 'Accès refusé'; end if;
  with d as (
    select x.id, x.created_at as cree, x.statut, x.etape_bureau, x.date_intervention, x.nrp,
      (select min(k.sent_at) from client_tokens k where k.dossier_id = x.id and k.kind = 'portail' and k.sent_at is not null) as lien,
      (select k.sent_channel from client_tokens k where k.dossier_id = x.id and k.kind = 'portail' and k.sent_at is not null order by k.sent_at limit 1) as canal,
      (select min(k.last_used_at) from client_tokens k where k.dossier_id = x.id and k.kind = 'portail') as ouvert,
      least((select min(p.server_time) from photos p where p.dossier_id = x.id and p.origine = 'client' and p.step_key = 'cl_carte_grise'),
            (select min(o.created_at) from dossier_documents o where o.dossier_id = x.id and o.kind = 'carte_grise_client')) as cg,
      least((select min(p.server_time) from photos p where p.dossier_id = x.id and p.origine = 'client' and p.step_key = 'cl_memo_assurance'),
            (select min(o.created_at) from dossier_documents o where o.dossier_id = x.id and o.kind = 'attestation_client')) as att,
      coalesce((select min(c.created_at) from dossier_changements c where c.dossier_id = x.id and c.quoi = 'etape' and c.apres = 'chez_rg'),
               (select min(c.created_at) from dossier_changements c where c.dossier_id = x.id and c.quoi = 'etape' and c.apres = 'attente_verif_rg' and x.rg_dossier is not null)) as rg,
      (select min(c.created_at) from dossier_changements c where c.dossier_id = x.id and c.quoi = 'etape' and c.apres in ('acceptation', 'signature', 'intervention', 'intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation')) as accord,
      coalesce((select min(c.created_at) from dossier_changements c where c.dossier_id = x.id and c.quoi = 'etape' and c.apres in ('intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation')),
               case when x.date_intervention is not null then x.statut_change_at end) as planif,
      coalesce(x.tech_done_at, (select min(c.created_at) from dossier_changements c where c.dossier_id = x.id and c.quoi = 'etape' and c.apres in ('intervention_terminee', 'attente_facturation'))) as fait
    from dossiers x where x.purged_at is null and x.created_at >= debut),
  dd as (select d.*, case when cg is not null and att is not null then greatest(cg, att) end as complet from d),
  rel as (
    select lr.dossier_id, lr.etape, lr.canaux, lr.tente_le from lien_relances lr join dd on dd.id = lr.dossier_id
     where lr.canaux in ('email', 'email+sms', 'sms', 'bureau')),
  -- après quelle relance le client a fini d'envoyer ses documents (0 = sans relance)
  rep as (select dd.id, (select count(*) from rel where rel.dossier_id = dd.id and rel.canaux <> 'bureau' and rel.tente_le < dd.complet) as n from dd where dd.complet is not null and dd.lien is not null),
  jr as (select (auj - g)::date as jour from generate_series(0, least(j, 30) - 1) g),
  -- 28/11/2026 : leads LeadGold, datés du jour de LEUR demande (pas du jour où on les a importés)
  ld as (select l.*, coalesce(l.demande_at, l.created_at) as arrive from leads l where l.kind = 'client' and l.source like 'LeadGold%' and coalesce(l.demande_at, l.created_at) >= debut)
  select jsonb_build_object(
    'jours', j,
    'entonnoir', jsonb_build_array(
      jsonb_build_object('cle', 'cree', 'nom', 'Dossiers créés', 'n', (select count(*) from dd)),
      jsonb_build_object('cle', 'lien', 'nom', 'Lien envoyé au client', 'n', (select count(*) from dd where lien is not null), 'h', (select percentile_cont(0.5) within group (order by extract(epoch from (lien - cree)) / 3600) from dd where lien >= cree)),
      jsonb_build_object('cle', 'ouvert', 'nom', 'Lien ouvert par le client', 'n', (select count(*) from dd where ouvert is not null)),
      jsonb_build_object('cle', 'cg', 'nom', 'Carte grise reçue', 'n', (select count(*) from dd where cg is not null), 'h', (select percentile_cont(0.5) within group (order by extract(epoch from (cg - lien)) / 3600) from dd where cg >= lien)),
      jsonb_build_object('cle', 'att', 'nom', 'Attestation reçue', 'n', (select count(*) from dd where att is not null), 'h', (select percentile_cont(0.5) within group (order by extract(epoch from (att - lien)) / 3600) from dd where att >= lien)),
      jsonb_build_object('cle', 'complet', 'nom', 'Dossier complet', 'n', (select count(*) from dd where complet is not null), 'h', (select percentile_cont(0.5) within group (order by extract(epoch from (complet - lien)) / 3600) from dd where complet >= lien)),
      jsonb_build_object('cle', 'rg', 'nom', 'Chez Réseau Glace', 'n', (select count(*) from dd where rg is not null), 'h', (select percentile_cont(0.5) within group (order by extract(epoch from (rg - complet)) / 3600) from dd where rg >= complet)),
      jsonb_build_object('cle', 'accord', 'nom', 'Accord de l’assurance', 'n', (select count(*) from dd where accord is not null), 'h', (select percentile_cont(0.5) within group (order by extract(epoch from (accord - rg)) / 3600) from dd where accord >= rg)),
      jsonb_build_object('cle', 'planif', 'nom', 'Intervention planifiée', 'n', (select count(*) from dd where planif is not null), 'h', (select percentile_cont(0.5) within group (order by extract(epoch from (planif - accord)) / 3600) from dd where planif >= accord)),
      jsonb_build_object('cle', 'fait', 'nom', 'Intervention faite', 'n', (select count(*) from dd where fait is not null), 'h', (select percentile_cont(0.5) within group (order by extract(epoch from (fait - cree)) / 3600) from dd where fait >= cree))),
    'liens', jsonb_build_object(
      'envoyes', (select count(*) from dd where lien is not null),
      'par_sms_email', (select count(*) from dd where canal = 'email+sms'), 'email_seul', (select count(*) from dd where canal = 'email'), 'sms_seul', (select count(*) from dd where canal = 'sms'),
      'ouverts', (select count(*) from dd where ouvert is not null),
      'jamais_ouverts', (select count(*) from dd where lien is not null and ouvert is null),
      'h_ouverture', (select percentile_cont(0.5) within group (order by extract(epoch from (ouvert - lien)) / 3600) from dd where ouvert >= lien)),
    'relances', jsonb_build_object(
      'total', (select count(*) from rel where canaux <> 'bureau'),
      'avec_sms', (select count(*) from rel where canaux = 'email+sms'),
      'bureau', (select count(*) from rel where canaux = 'bureau'),
      'dossiers_relances', (select count(distinct dossier_id) from rel where canaux <> 'bureau'),
      'par_numero', (select coalesce(jsonb_agg(jsonb_build_object('n', e, 'envoyees', (select count(*) from rel where etape = e and canaux <> 'bureau'),
                         'reponses', (select count(*) from rep where rep.n = e))
                       order by e), '[]'::jsonb) from generate_series(1, 5) e),
      'complets_sans_relance', (select count(*) from rep where n = 0),
      'complets_apres_relance', (select count(*) from rep where n > 0),
      'jamais_complets_relances', (select count(distinct rel.dossier_id) from rel join dd on dd.id = rel.dossier_id where dd.complet is null and rel.canaux <> 'bureau')),
    'leads', jsonb_build_object(
      'recus', (select count(*) from ld), 'ouverts', (select count(*) from ld where ouvert_at is not null or dossier_id is not null),
      'transformes', (select count(*) from ld where dossier_id is not null), 'perdus', (select count(*) from ld where statut = 'Perdu'),
      'h_dossier', (select percentile_cont(0.5) within group (order by extract(epoch from (x.created_at - l.arrive)) / 3600) from ld l join dossiers x on x.id = l.dossier_id where x.created_at >= l.arrive),
      'par_source', (select coalesce(jsonb_agg(jsonb_build_object('source', s, 'recus', n, 'transformes', t) order by n desc), '[]'::jsonb)
                      from (select coalesce(nullif(source, ''), 'Autre') s, count(*) n, count(dossier_id) t from ld group by 1) z)),
    'appels', jsonb_build_object(
      'dossiers', (select count(*) from dossier_messages m join dd on dd.id = m.dossier_id where m.author_role = 'appel'),
      'leads', (select count(*) from lead_calls c where c.created_at >= debut),
      'nrp_dossiers', (select count(*) from dd where coalesce(nrp, 0) > 0)),
    'reseauglace', jsonb_build_object(
      'messages', (select count(*) from dossier_messages m where m.author_role = 'reseauglace' and m.created_at >= debut),
      'demandes', (select count(*) from saisie_alertes a where a.type = 'suivi' and a.texte like '%Réseau Glace%' and a.created_at >= debut),
      'h_accord', (select percentile_cont(0.5) within group (order by extract(epoch from (accord - rg)) / 3600) from dd where accord >= rg)),
    'notifications', (select coalesce(jsonb_object_agg(type, n), '{}'::jsonb) from (select type, count(*) n from saisie_alertes where created_at >= debut group by 1) z),
    'par_jour', (select jsonb_agg(jsonb_build_object('j', jr.jour,
        'crees', (select count(*) from dd where (cree at time zone 'Europe/Paris')::date = jr.jour),
        'liens', (select count(*) from dd where (lien at time zone 'Europe/Paris')::date = jr.jour),
        'complets', (select count(*) from dd where (complet at time zone 'Europe/Paris')::date = jr.jour),
        'leads', (select count(*) from ld where (ld.arrive at time zone 'Europe/Paris')::date = jr.jour)) order by jr.jour) from jr),
    'par_etape', (select coalesce(jsonb_object_agg(e, n), '{}'::jsonb) from (select coalesce(etape_bureau, 'nouveau') e, count(*) n from dossiers
                    where purged_at is null and statut not in ('Annulé', 'Clos', 'Payé') group by 1) z),
    'bloques', (select count(*) from dossiers x where x.purged_at is null and x.statut not in ('Annulé', 'Clos', 'Payé')
                  and coalesce(x.etape_bureau, 'nouveau') not in ('intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation')
                  and coalesce((select max(c.created_at) from dossier_changements c where c.dossier_id = x.id and c.quoi = 'etape'), x.created_at) < now() - interval '7 days')
  ) into r;
  return r;
end $$;

create or replace function public.leads_jour_par_jour(p_jours int default 30) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare
  j int := greatest(1, least(coalesce(p_jours, 30), 365));
  debut date := (now() at time zone 'Europe/Paris')::date - (j - 1);
  r jsonb;
begin
  if not (coalesce(auth.role(), '') = 'service_role' or session_user = 'postgres' or public.is_active()) then raise exception 'Accès refusé'; end if;
  with l as (
    select x.id, x.dossier_id, x.etat, (coalesce(x.demande_at, x.created_at) at time zone 'Europe/Paris')::date jour,
      case when x.source ilike '%meta%' then 'meta' when x.source ilike '%google%' then 'google' else 'autre' end pf
      from leads x where x.kind = 'client' and x.source like 'LeadGold%' and (coalesce(x.demande_at, x.created_at) at time zone 'Europe/Paris')::date >= debut),
  d as (
    select x.id,
      exists (select 1 from dossier_changements c where c.dossier_id = x.id and c.quoi = 'etape' and c.apres in ('chez_rg', 'complement', 'acceptation', 'signature', 'intervention', 'intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation'))
        or x.rg_dossier is not null or coalesce(x.etape_bureau, '') in ('chez_rg', 'complement', 'acceptation', 'signature', 'intervention', 'intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation') as rg,
      exists (select 1 from dossier_changements c where c.dossier_id = x.id and c.quoi = 'etape' and c.apres in ('acceptation', 'signature', 'intervention', 'intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation'))
        or coalesce(x.etape_bureau, '') in ('acceptation', 'signature', 'intervention', 'intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation') as accord,
      x.tech_done_at is not null or coalesce(x.etape_bureau, '') in ('intervention_terminee', 'attente_facturation') or x.statut in ('Payé', 'Clos') as pose
      from dossiers x where x.id in (select dossier_id from l where dossier_id is not null)),
  jr as (select (debut + g)::date jour from generate_series(0, j - 1) g)
  select jsonb_build_object(
    'jours', (select jsonb_agg(jsonb_build_object('j', jr.jour,
        'leads', (select count(*) from l where l.jour = jr.jour),
        'meta', (select count(*) from l where l.jour = jr.jour and l.pf = 'meta'),
        'google', (select count(*) from l where l.jour = jr.jour and l.pf = 'google'),
        'autres', (select count(*) from l where l.jour = jr.jour and l.pf = 'autre'),
        'appeles', (select count(*) from l where l.jour = jr.jour and l.etat <> 'nouveau'),
        'nrp', (select count(*) from l where l.jour = jr.jour and l.etat like 'nrp%'),
        'perdus', (select count(*) from l where l.jour = jr.jour and l.etat in ('pas_assure', 'deja_fait', 'hors_zone', 'faux_numero', 'pas_interesse')),
        'dossiers', (select count(*) from l where l.jour = jr.jour and l.dossier_id is not null),
        'rg', (select count(*) from l join d on d.id = l.dossier_id where l.jour = jr.jour and d.rg),
        'accord', (select count(*) from l join d on d.id = l.dossier_id where l.jour = jr.jour and d.accord),
        'poses', (select count(*) from l join d on d.id = l.dossier_id where l.jour = jr.jour and d.pose)
      ) order by jr.jour desc) from jr),
    'total', jsonb_build_object(
        'leads', (select count(*) from l), 'meta', (select count(*) from l where pf = 'meta'), 'google', (select count(*) from l where pf = 'google'),
        'appeles', (select count(*) from l where etat <> 'nouveau'), 'dossiers', (select count(*) from l where dossier_id is not null),
        'rg', (select count(*) from l join d on d.id = l.dossier_id where d.rg), 'accord', (select count(*) from l join d on d.id = l.dossier_id where d.accord),
        'poses', (select count(*) from l join d on d.id = l.dossier_id where d.pose))
  ) into r;
  return r;
end $$;
