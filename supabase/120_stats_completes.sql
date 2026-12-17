-- 26/11/2026 : statistiques complètes, LES MÊMES dans le CRM (page Stats) et dans l'app de saisie (onglet Dashboard).
-- Sur les dossiers créés pendant la période (p_jours) : parcours complet étape par étape (nombre, % et délai médian depuis l'étape d'avant),
-- liens envoyés et ouverts, relances (combien, par canal, et après quelle relance le client a fini d'envoyer ses documents),
-- leads des pubs par source, appels, Réseau Glace, notifications du bureau, courbes jour par jour, étapes actuelles, dossiers bloqués.
-- Pas de montants ici (la marge reste dans le CRM, administrateur).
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
      (select min(c.created_at) from dossier_changements c where c.dossier_id = x.id and c.quoi = 'etape' and c.apres = 'attente_verif_rg') as rg,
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
revoke all on function public.stats_completes(int) from public, anon;
grant execute on function public.stats_completes(int) to authenticated, service_role;
