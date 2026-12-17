-- 135 · 01/12/2026 : « Appel à facturation ». Quand le dossier attend la facturation (paiement de l'assurance), le bureau clique :
-- le technicien reçoit « Vous pouvez nous facturer ce client » (notification + e-mail) et le voit dans son app. tech_facturation_at = dernier envoi.
alter table public.dossiers add column if not exists tech_facturation_at timestamptz;

-- 136 · 02/12/2026 : UN SEUL MOTEUR DE CONVERSION, vérifié par un audit croisé (4 auditeurs indépendants + 1 juge, en lecture seule).
-- Règle : un dossier est CONVERTI / ACQUIS quand le pare-brise est physiquement POSÉ = statut Posé/Facturé/Payé = acquis_at non nul.
-- Corrige ce que le CRM affichait faux :
--  1. etapes_auto passait « Intervention terminée » puis « Attente facturation » à la simple date du rendez-vous, SANS pose (D-26-0031) :
--     désormais l'étape n'avance que si la pose est faite ; sinon « pose à confirmer » (notification une fois).
--  2. « Intervention faite » (stats_completes) et « Posés » (leads_jour_par_jour) = acquis_at, plus l'étape automatique.
--  3. Dépenses : pub_jour lit aussi l'ancien relevé ads_stats (170,52 € Google début novembre) ; leads_pub_stats lit pub_jour (plus 0 €).
--  4. Plateformes : « LeadGold · Google / Meta » reconnus (avant : tout en « autre ») ; un posé est attribué à la plateforme du lead du
--     même client (même portable ou même e-mail) même s'il a été recréé en second dossier (D-26-0043 ← lead Meta de D-26-0029).
--  5. Dossiers et leads de TEST exclus partout (portable 07 83 25 91 57, e-mail « test » ou du propriétaire, nom « test »).
--  6. stats_acquisition : séries jour par jour, mois par mois (12 mois), entonnoir, coûts par plateforme.

-- ===== Tests =====
create or replace function public.est_test(p_tel text, p_email text, p_nom text) returns boolean
language sql immutable as
$$ select coalesce(right(regexp_replace(coalesce(p_tel, ''), '\D', '', 'g'), 9) = '783259157', false)
       or coalesce(p_email ilike '%yaronejami%' or p_email ilike 'test%@%' or p_email ilike '%@%test%' or p_email ilike '%.test', false)
       or coalesce(btrim(lower(p_nom)) in ('test', 'tests') or lower(p_nom) like 'test %', false) $$;

-- ===== Étapes : n'avancer en « terminée » que si la pose est faite =====
alter table public.dossiers add column if not exists pose_a_confirmer_at timestamptz;
create or replace function public.etapes_auto() returns int
language plpgsql security definer set search_path = public as
$$ declare auj date := (now() at time zone 'Europe/Paris')::date; n int := 0; k int; d record;
begin
  update public.dossiers set etape_bureau = 'intervention_en_cours'
   where purged_at is null and statut not in ('Annulé', 'Clos') and date_intervention::date = auj and pose_suspendue_at is null
     and etape_bureau not in ('intervention_en_cours', 'intervention_terminee', 'attente_facturation');
  get diagnostics k = row_count; n := n + k;
  update public.dossiers set etape_bureau = 'intervention_terminee'
   where purged_at is null and etape_bureau = 'intervention_en_cours' and pose_suspendue_at is null
     and (acquis_at is not null or statut in ('Posé', 'Facturé', 'Payé'));
  get diagnostics k = row_count; n := n + k;
  update public.dossiers set etape_bureau = 'attente_facturation'
   where purged_at is null and etape_bureau = 'intervention_terminee' and date_intervention::date < auj and pose_suspendue_at is null
     and (acquis_at is not null or statut in ('Posé', 'Facturé', 'Payé'));
  get diagnostics k = row_count; n := n + k;
  -- rendez-vous passé sans pose déclarée : le bureau est prévenu UNE fois (Pose terminée ou Pose suspendue)
  for d in select id from public.dossiers
            where purged_at is null and statut not in ('Annulé', 'Clos') and acquis_at is null and statut not in ('Posé', 'Facturé', 'Payé')
              and pose_suspendue_at is null and pose_a_confirmer_at is null and date_intervention::date < auj and date_intervention::date >= auj - 14 loop
    update public.dossiers set pose_a_confirmer_at = now() where id = d.id;
    begin perform public.dossier_evenement(d.id, 'pose', null, 'Rendez-vous passé : la pose est-elle faite ? Cliquez « Pose terminée » ou « Pose suspendue »', false);
    exception when others then null; end;
  end loop;
  return n;
end $$;
revoke all on function public.etapes_auto() from public, anon, authenticated;

-- Rattrapage : étapes « terminée / attente facturation » sans pose (ex. D-26-0031) → « intervention en cours », à confirmer par le bureau
update public.dossiers set etape_bureau = 'intervention_en_cours'
 where purged_at is null and etape_bureau in ('intervention_terminee', 'attente_facturation')
   and acquis_at is null and statut not in ('Posé', 'Facturé', 'Payé', 'Annulé', 'Clos');

-- ===== Dépense par jour : API (pub_depenses) > relevés manuels (pub_saisies) > ancien relevé (ads_stats) =====
create or replace function public.pub_jour(p_du date, p_au date)
returns table (jour date, plateforme text, depense numeric, impressions numeric, clics numeric, conversions numeric)
language plpgsql stable security definer set search_path = public as
$$ begin
  return query
    with a as (select d.jour, d.plateforme, sum(d.depense) dep, sum(d.impressions)::numeric imp, sum(d.clics)::numeric cl, sum(d.conversions)::numeric cv
                 from public.pub_depenses d where d.jour between p_du and p_au group by 1, 2),
         m as (select g::date as jour, s.plateforme, s.depense / (s.au - s.du + 1) dep, s.impressions::numeric / (s.au - s.du + 1) imp,
                      s.clics::numeric / (s.au - s.du + 1) cl, s.conversions / (s.au - s.du + 1) cv
                 from public.pub_saisies s cross join generate_series(greatest(s.du, p_du), least(s.au, p_au), interval '1 day') g
                where s.au >= p_du and s.du <= p_au),
         o as (select x.jour, case when x.plateforme = 'facebook' then 'meta' else x.plateforme end as plateforme, sum(x.cout) dep, sum(x.impressions)::numeric imp, sum(x.clics)::numeric cl, null::numeric cv
                 from public.ads_stats x where x.jour between p_du and p_au group by 1, 2)
    select a.jour, a.plateforme, a.dep, a.imp, a.cl, a.cv from a
    union all
    select m.jour, m.plateforme, m.dep, m.imp, m.cl, m.cv from m where not exists (select 1 from a where a.jour = m.jour and a.plateforme = m.plateforme)
    union all
    select o.jour, o.plateforme, o.dep, o.imp, o.cl, o.cv from o
     where not exists (select 1 from a where a.jour = o.jour and a.plateforme = o.plateforme)
       and not exists (select 1 from m where m.jour = o.jour and m.plateforme = o.plateforme);
end $$;
revoke all on function public.pub_jour(date, date) from public, anon, authenticated;

-- ===== Le moteur : stats_acquisition(du, au) =====
create or replace function public.plateforme_de(p_source text) returns text
language sql immutable as
$$ select case when p_source ilike '%meta%' or p_source ilike '%facebook%' or p_source ilike '%instagram%' then 'meta'
               when p_source ilike '%google%' then 'google'
               when p_source ilike '%landing%' or p_source ilike '%site%' then 'site'
               when p_source ilike '%saisie%' then 'saisie' else 'autre' end $$;

drop function if exists public.stats_acquisition(int);
create or replace function public.stats_acquisition(p_du date, p_au date) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare
  du date := least(p_du, p_au); au date := greatest(p_du, p_au);
  d0 timestamptz := du::timestamp at time zone 'Europe/Paris';
  d1 timestamptz := (au + 1)::timestamp at time zone 'Europe/Paris';
  argent boolean := coalesce(auth.role(), '') = 'service_role' or session_user = 'postgres' or public.is_admin();
  r jsonb;
begin
  if not (argent or public.is_active()) then raise exception 'Accès refusé'; end if;
  if au - du > 400 then raise exception 'Période trop longue'; end if;
  with
  ld as (select l.id, l.dossier_id, public.plateforme_de(l.source) pf, (coalesce(l.demande_at, l.created_at) at time zone 'Europe/Paris')::date jour,
                right(regexp_replace(coalesce(l.telephone, ''), '\D', '', 'g'), 9) tel9, lower(nullif(btrim(l.email), '')) mail
           from leads l where l.kind = 'client' and not public.est_test(l.telephone, l.email, l.contact_nom)),
  dos as (select d.id, d.numero, (d.created_at at time zone 'Europe/Paris')::date cree, (d.acquis_at at time zone 'Europe/Paris')::date pose, d.etape_bureau, d.statut,
                 right(regexp_replace(coalesce(d.client_telephone, ''), '\D', '', 'g'), 9) tel9, lower(nullif(btrim(d.client_email), '')) mail
            from dossiers d where d.purged_at is null and d.statut is distinct from 'Annulé' and not public.est_test(d.client_telephone, d.client_email, d.client_nom)),
  -- plateforme d'origine d'un dossier : son lead, sinon un lead du même client (même portable ou même e-mail), sinon « direct »
  orig as (select dos.*, coalesce((select ld.pf from ld where ld.dossier_id = dos.id limit 1),
                                  (select ld.pf from ld where (dos.tel9 <> '' and ld.tel9 = dos.tel9) or (dos.mail is not null and ld.mail = dos.mail) order by ld.jour limit 1),
                                  'direct') pf,
                   exists (select 1 from ld where ld.dossier_id = dos.id) de_lead from dos),
  pj as (select * from public.pub_jour(du, au)),
  pfs as (select unnest(array['google', 'meta', 'site', 'saisie', 'autre', 'direct']) pf),
  par as (select pfs.pf,
                 (select count(*) from ld where ld.pf = pfs.pf and ld.jour between du and au) leads,
                 (select count(*) from orig where orig.pf = pfs.pf and orig.cree between du and au) dossiers,
                 (select count(*) from orig where orig.pf = pfs.pf and orig.pose between du and au) poses,
                 (select coalesce(sum(pj.depense), 0) from pj where pj.plateforme = pfs.pf) dep,
                 (select coalesce(sum(pj.clics), 0) from pj where pj.plateforme = pfs.pf) clics,
                 (select coalesce(sum(pj.impressions), 0) from pj where pj.plateforme = pfs.pf) imp,
                 (select coalesce(sum(pj.conversions), 0) from pj where pj.plateforme = pfs.pf) conv
            from pfs),
  tot as (select (select count(*) from ld where ld.jour between du and au) leads,
                 (select count(*) from orig where orig.cree between du and au) dossiers,
                 (select count(*) from orig where orig.cree between du and au and orig.de_lead) dossiers_lead,
                 (select count(*) from orig where orig.pose between du and au) poses,
                 (select coalesce(sum(depense), 0) from pj) dep, (select coalesce(sum(clics), 0) from pj) clics, (select coalesce(sum(impressions), 0) from pj) imp,
                 (select coalesce(sum(conversions), 0) from pj) conv),
  -- entonnoir des dossiers créés sur la période : jusqu'où sont-ils allés ?
  rang as (select orig.*, coalesce(array_position(array['nouveau', 'attente_documents', 'attente_verif', 'attente_verif_rg', 'chez_rg', 'complement', 'acceptation', 'signature',
                   'intervention', 'intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation'], coalesce(orig.etape_bureau, 'nouveau')), 1) rg
             from orig where orig.cree between du and au),
  jours as (select g::date jour from generate_series(du, au, interval '1 day') g),
  mois as (select (date_trunc('month', (au::timestamp)) - make_interval(months => k))::date m from generate_series(0, 11) k)
  select jsonb_build_object(
    'du', du, 'au', au,
    'leads', t.leads, 'dossiers', t.dossiers, 'dossiers_lead', t.dossiers_lead, 'dossiers_direct', t.dossiers - t.dossiers_lead, 'acquis', t.poses,
    'taux', case when t.leads > 0 then round(100.0 * t.poses / t.leads, 2) end,
    'taux_dossier', case when t.dossiers > 0 then round(100.0 * t.poses / t.dossiers, 2) end,
    'taux_lead_dossier', case when t.leads > 0 then round(100.0 * t.dossiers_lead / t.leads, 1) end,
    'impressions', round(t.imp), 'clics', round(t.clics), 'conversions_pub', round(t.conv, 1),
    'depense', case when argent then round(t.dep, 2) end,
    'cout_clic', case when argent and t.clics > 0 then round(t.dep / t.clics, 2) end,
    'cout_lead', case when argent and t.leads > 0 then round(t.dep / t.leads, 2) end,
    'cout_acquisition', case when argent and t.poses > 0 then round(t.dep / t.poses, 2) end,
    'meta_sans_depense', (select dep = 0 and leads > 0 from par where pf = 'meta'),
    'par_plateforme', (select coalesce(jsonb_agg(jsonb_build_object('plateforme', p.pf, 'leads', p.leads, 'dossiers', p.dossiers, 'acquis', p.poses,
        'depense', case when argent then round(p.dep, 2) end, 'clics', round(p.clics), 'impressions', round(p.imp), 'conversions', round(p.conv, 1),
        'cout_lead', case when argent and p.leads > 0 and p.dep > 0 then round(p.dep / p.leads, 2) end,
        'cout_acquisition', case when argent and p.poses > 0 and p.dep > 0 then round(p.dep / p.poses, 2) end) order by p.leads desc), '[]'::jsonb)
        from par p where p.leads > 0 or p.dossiers > 0 or p.poses > 0 or p.dep > 0),
    'entonnoir', jsonb_build_array(
        jsonb_build_object('cle', 'leads', 'nom', 'Leads reçus', 'n', t.leads),
        jsonb_build_object('cle', 'dossiers', 'nom', 'Dossiers créés', 'n', t.dossiers),
        jsonb_build_object('cle', 'rg', 'nom', 'Envoyés à Réseau Glace', 'n', (select count(*) from rang where rg >= 5 or pose is not null)),
        jsonb_build_object('cle', 'accord', 'nom', 'Accord de l’assurance', 'n', (select count(*) from rang where rg >= 7 or pose is not null)),
        jsonb_build_object('cle', 'planifie', 'nom', 'Intervention planifiée', 'n', (select count(*) from rang where rg >= 10 or pose is not null)),
        jsonb_build_object('cle', 'pose', 'nom', 'Posés (convertis)', 'n', (select count(*) from rang where pose is not null))),
    'jours', (select coalesce(jsonb_agg(jsonb_build_object('jour', j.jour,
        'leads', (select count(*) from ld where ld.jour = j.jour), 'dossiers', (select count(*) from orig where orig.cree = j.jour),
        'poses', (select count(*) from orig where orig.pose = j.jour),
        'depense', case when argent then round((select coalesce(sum(pj.depense), 0) from pj where pj.jour = j.jour), 2) end) order by j.jour), '[]'::jsonb) from jours j),
    'mois', (select coalesce(jsonb_agg(jsonb_build_object('mois', to_char(mo.m, 'YYYY-MM'),
        'leads', (select count(*) from ld where date_trunc('month', ld.jour) = mo.m),
        'dossiers', (select count(*) from orig where date_trunc('month', orig.cree) = mo.m),
        'poses', (select count(*) from orig where date_trunc('month', orig.pose) = mo.m),
        'google', case when argent then round((select coalesce(sum(x.depense), 0) from public.pub_jour(mo.m, (mo.m + interval '1 month - 1 day')::date) x where x.plateforme = 'google'), 2) end,
        'meta', case when argent then round((select coalesce(sum(x.depense), 0) from public.pub_jour(mo.m, (mo.m + interval '1 month - 1 day')::date) x where x.plateforme = 'meta'), 2) end) order by mo.m desc), '[]'::jsonb) from mois mo),
    'poses_liste', (select coalesce(jsonb_agg(jsonb_build_object('numero', o.numero, 'jour', o.pose, 'plateforme', o.pf) order by o.pose desc), '[]'::jsonb) from orig o where o.pose between du and au)
  ) into r from tot t;
  return r;
end $$;
revoke all on function public.stats_acquisition(date, date) from public, anon;
grant execute on function public.stats_acquisition(date, date) to authenticated;

-- ===== Fonctions de stats existantes, corrigées (posé = acquis_at, tests exclus, dépense = pub_jour) =====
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
      x.acquis_at as fait   -- 02/12/2026 : intervention faite = pare-brise POSÉ (acquis_at), jamais une étape automatique
    from dossiers x where x.purged_at is null and x.created_at >= debut and not public.est_test(x.client_telephone, x.client_email, x.client_nom)),
  dd as (select d.*, case when cg is not null and att is not null then greatest(cg, att) end as complet from d),
  rel as (
    select lr.dossier_id, lr.etape, lr.canaux, lr.tente_le from lien_relances lr join dd on dd.id = lr.dossier_id
     where lr.canaux in ('email', 'email+sms', 'sms', 'bureau')),
  -- après quelle relance le client a fini d'envoyer ses documents (0 = sans relance)
  rep as (select dd.id, (select count(*) from rel where rel.dossier_id = dd.id and rel.canaux <> 'bureau' and rel.tente_le < dd.complet) as n from dd where dd.complet is not null and dd.lien is not null),
  jr as (select (auj - g)::date as jour from generate_series(0, least(j, 30) - 1) g),
  -- 28/11/2026 : leads LeadGold, datés du jour de LEUR demande (pas du jour où on les a importés)
  ld as (select l.*, coalesce(l.demande_at, l.created_at) as arrive from leads l where l.kind = 'client' and l.source like 'LeadGold%' and coalesce(l.demande_at, l.created_at) >= debut and not public.est_test(l.telephone, l.email, l.contact_nom))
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
      from leads x where x.kind = 'client' and x.source like 'LeadGold%' and (coalesce(x.demande_at, x.created_at) at time zone 'Europe/Paris')::date >= debut and not public.est_test(x.telephone, x.email, x.contact_nom)),
  d as (
    select x.id,
      exists (select 1 from dossier_changements c where c.dossier_id = x.id and c.quoi = 'etape' and c.apres in ('chez_rg', 'complement', 'acceptation', 'signature', 'intervention', 'intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation'))
        or x.rg_dossier is not null or coalesce(x.etape_bureau, '') in ('chez_rg', 'complement', 'acceptation', 'signature', 'intervention', 'intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation') as rg,
      exists (select 1 from dossier_changements c where c.dossier_id = x.id and c.quoi = 'etape' and c.apres in ('acceptation', 'signature', 'intervention', 'intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation'))
        or coalesce(x.etape_bureau, '') in ('acceptation', 'signature', 'intervention', 'intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation') as accord,
      x.acquis_at is not null as pose   -- 02/12/2026 : posé = acquis_at (statut Posé), jamais l'étape automatique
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
     where x.kind = 'client' and x.source like 'LeadGold%' and not public.est_test(x.telephone, x.email, x.contact_nom)
       and (coalesce(x.demande_at, x.created_at) at time zone 'Europe/Paris')::date >= debut),
  dep as (select plateforme pf, sum(depense) depense, sum(impressions) impressions, sum(clics) clics from public.pub_jour(debut, (now() at time zone 'Europe/Paris')::date) group by 1),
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
        'dep_meta', case when argent then (select coalesce(sum(d.depense), 0) from public.pub_jour(jr.jour, jr.jour) d where d.plateforme = 'meta') end,
        'dep_google', case when argent then (select coalesce(sum(d.depense), 0) from public.pub_jour(jr.jour, jr.jour) d where d.plateforme = 'google') end
      ) order by jr.jour) from jr),
    'campagnes', case when argent then (select coalesce(jsonb_agg(c order by (c->>'depense')::numeric desc), '[]'::jsonb) from (
        select jsonb_build_object('pf', plateforme, 'campagne', max(campagne), 'depense', sum(depense), 'clics', sum(clics), 'conversions', sum(conversions)) c
          from pub_depenses where jour >= debut group by plateforme, campagne_id having sum(depense) > 0) z) end,
    'maj', case when argent then (select max(maj_at) from pub_depenses) end
  ) into r;
  return r;
end $$;

do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.stats_acquisition(date, date) to service_role;
  grant execute on function public.pub_jour(date, date) to service_role;
end if; end $$;

-- 137 · 02/12/2026 : adresse d'intervention manquante → relance du client 48 h, 24 h puis le matin même (jamais le soir ni la nuit),
-- puis « adresse bien enregistrée » dès qu'il l'a donnée (fonction technicien, tâche de chaque minute).
alter table public.dossiers add column if not exists adresse_relance_n int not null default 0;
alter table public.dossiers add column if not exists adresse_relance_at timestamptz;
alter table public.dossiers add column if not exists adresse_confirmee_at timestamptz;
