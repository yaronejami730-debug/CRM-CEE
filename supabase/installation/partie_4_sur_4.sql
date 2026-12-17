-- CRM Éco CEE · installation sur base NEUVE · partie 4/4 : 125_leads_dossiers_crm.sql → 171_cee_qualification.sql
-- Supabase > SQL Editor > New query > coller > Run. Parties dans l'ordre.

-- ===== 125_leads_dossiers_crm.sql =====
-- 28/11/2026 : leads ↔ dossiers, statistiques jour par jour (saisie ET CRM), notifications du CRM, page Leads du CRM.

-- ===== 1. Un client n'est jamais traité deux fois =====
-- Un lead dont le téléphone (9 derniers chiffres) ou l'e-mail correspond à un dossier = « Dossier créé » (rattaché au dossier).
-- Dans les deux sens : dossier créé après le lead (déclencheur sur dossiers), lead arrivé alors que le client a déjà un dossier
-- de moins de 90 jours (déclencheur sur leads). Le déclencheur leads_etat_statut (SQL 124) passe alors l'état à « dossier ».
create or replace function public.tel9(t text) returns text language sql immutable as
$$ select case when length(regexp_replace(coalesce(t, ''), '\D', '', 'g')) >= 9 then right(regexp_replace(t, '\D', '', 'g'), 9) end $$;

create index if not exists leads_tel9_idx on public.leads (public.tel9(telephone)) where dossier_id is null;
create index if not exists dossiers_tel9_idx on public.dossiers (public.tel9(client_telephone));

create or replace function public.dossier_lier_leads() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  update leads l set dossier_id = new.id
   where l.kind = 'client' and l.dossier_id is null
     and ((public.tel9(new.client_telephone) is not null and public.tel9(l.telephone) = public.tel9(new.client_telephone))
       or (coalesce(new.client_email, '') <> '' and lower(l.email) = lower(new.client_email)));
  return null;
end $$;
drop trigger if exists dossier_lier_leads on public.dossiers;
create trigger dossier_lier_leads after insert on public.dossiers for each row execute function public.dossier_lier_leads();

create or replace function public.lead_lier_dossier() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.kind = 'client' and new.dossier_id is null then
    select d.id into new.dossier_id from dossiers d
     where d.purged_at is null and d.created_at > now() - interval '90 days'
       and ((public.tel9(new.telephone) is not null and public.tel9(d.client_telephone) = public.tel9(new.telephone))
         or (coalesce(new.email, '') <> '' and lower(d.client_email) = lower(new.email)))
     order by d.created_at desc limit 1;
  end if;
  return new;
end $$;
drop trigger if exists lead_lier_dossier on public.leads;
create trigger lead_lier_dossier before insert on public.leads for each row execute function public.lead_lier_dossier();

-- reprise : chaque lead sans dossier rattaché au dossier le plus récent du même client
update public.leads l set dossier_id = (
    select d.id from public.dossiers d where d.purged_at is null
       and ((public.tel9(l.telephone) is not null and public.tel9(d.client_telephone) = public.tel9(l.telephone))
         or (coalesce(l.email, '') <> '' and lower(d.client_email) = lower(l.email)))
     order by d.created_at desc limit 1)
 where l.kind = 'client' and l.dossier_id is null
   and exists (select 1 from public.dossiers d where d.purged_at is null
       and ((public.tel9(l.telephone) is not null and public.tel9(d.client_telephone) = public.tel9(l.telephone))
         or (coalesce(l.email, '') <> '' and lower(d.client_email) = lower(l.email))));

-- ===== 2. Jour par jour : du lead jusqu'à la pose =====
-- Pour chaque jour d'arrivée des leads LeadGold : combien de leads (Meta, Google, autres), combien devenus dossiers, envoyés
-- à Réseau Glace, acceptés par l'assurance, posés (intervention faite). Les mêmes chiffres dans l'app de saisie et le CRM.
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
      exists (select 1 from dossier_changements c where c.dossier_id = x.id and c.quoi = 'etape' and c.apres in ('attente_verif_rg', 'complement', 'acceptation', 'signature', 'intervention', 'intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation'))
        or x.rg_dossier is not null or coalesce(x.etape_bureau, '') in ('attente_verif_rg', 'complement', 'acceptation', 'signature', 'intervention', 'intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation') as rg,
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
revoke all on function public.leads_jour_par_jour(int) from public, anon;
grant execute on function public.leads_jour_par_jour(int) to authenticated, service_role;

-- ===== 3. Notifications sur le CRM installé (ordinateur, téléphone) =====
-- Les abonnements du CRM vont dans la même table que ceux de l'app de saisie, marqués « crm » : ils reçoivent les notifications
-- des leads (nouveau lead, lead pas appelé), jamais d'e-mail ni de SMS.
alter table public.saisie_push add column if not exists origine text not null default 'saisie';
alter table public.saisie_push drop constraint if exists saisie_push_origine_check;
alter table public.saisie_push add constraint saisie_push_origine_check check (origine in ('saisie', 'crm'));
alter table public.saisie_push add column if not exists user_id uuid;

create or replace function public.crm_push_abonner(p_endpoint text, p_p256dh text, p_auth text) returns boolean
language plpgsql security definer set search_path = public as
$$ begin
  if not public.is_active() then raise exception 'Accès refusé'; end if;
  insert into saisie_push (endpoint, p256dh, auth, origine, user_id) values (p_endpoint, p_p256dh, p_auth, 'crm', auth.uid())
    on conflict (endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, origine = 'crm', user_id = excluded.user_id, updated_at = now();
  return true;
end $$;
revoke all on function public.crm_push_abonner(text, text, text) from public, anon;
grant execute on function public.crm_push_abonner(text, text, text) to authenticated;

-- ===== 4. Page Leads du CRM =====
create or replace function public.crm_leads() returns setof jsonb
language plpgsql stable security definer set search_path = public as
$$ begin
  if not public.is_active() then raise exception 'Accès refusé'; end if;
  return query
    select jsonb_build_object('id', l.id, 'contact_prenom', l.contact_prenom, 'contact_nom', l.contact_nom, 'telephone', l.telephone, 'email', l.email,
      'plaque', l.plaque, 'ville', l.ville, 'code_postal', l.code_postal, 'source', l.source, 'vehicule', l.vehicule, 'dommage', l.dommage, 'notes', l.notes,
      'statut', l.statut, 'etat', l.etat, 'call_count', l.call_count, 'last_call_at', l.last_call_at, 'demande_at', l.demande_at, 'created_at', l.created_at,
      'dossier_id', l.dossier_id, 'dossier_numero', (select d.numero from dossiers d where d.id = l.dossier_id))
      from leads l
     where l.kind = 'client' and l.source like 'LeadGold%' and not l.do_not_contact
     order by coalesce(l.demande_at, l.created_at) desc limit 1000;
end $$;
revoke all on function public.crm_leads() from public, anon;
grant execute on function public.crm_leads() to authenticated;

create or replace function public.crm_lead_etat(p_id uuid, p_etat text, p_appel boolean default false) returns boolean
language plpgsql security definer set search_path = public as
$$ begin
  if not public.is_active() then raise exception 'Accès refusé'; end if;
  if p_etat is not null and p_etat not in ('nouveau', 'nrp1', 'nrp2', 'nrp3', 'nrp4', 'nrp5', 'rappeler', 'reflechit', 'pas_assure', 'deja_fait', 'hors_zone', 'faux_numero', 'pas_interesse') then raise exception 'Statut inconnu'; end if;
  update leads set etat = coalesce(p_etat, etat), ouvert_at = coalesce(ouvert_at, now()),
    call_count = call_count + case when p_appel then 1 else 0 end, last_call_at = case when p_appel then now() else last_call_at end
   where id = p_id and kind = 'client';
  return found;
end $$;
revoke all on function public.crm_lead_etat(uuid, text, boolean) from public, anon;
grant execute on function public.crm_lead_etat(uuid, text, boolean) to authenticated;

-- Même navigateur pour la saisie et le CRM (même service worker = même abonnement) : l'abonnement sert aux deux (« tous »).
alter table public.saisie_push drop constraint if exists saisie_push_origine_check;
alter table public.saisie_push add constraint saisie_push_origine_check check (origine in ('saisie', 'crm', 'tous'));
create or replace function public.saisie_push_origine() returns trigger language plpgsql as
$$ begin
  if old.origine is distinct from new.origine and old.origine <> 'tous' then new.origine := 'tous'; end if;
  if old.origine = 'tous' then new.origine := 'tous'; end if;
  return new;
end $$;
drop trigger if exists saisie_push_origine on public.saisie_push;
create trigger saisie_push_origine before update on public.saisie_push for each row execute function public.saisie_push_origine();

-- compteur du menu du CRM : leads LeadGold à traiter (pas de dossier, pas terminés)
create or replace function public.crm_leads_a_traiter() returns int
language sql stable security definer set search_path = public as
$$ select case when public.is_active() then (select count(*)::int from leads where kind = 'client' and source like 'LeadGold%' and dossier_id is null and not do_not_contact
     and etat in ('nouveau', 'nrp1', 'nrp2', 'nrp3', 'nrp4', 'nrp5', 'rappeler', 'reflechit')) else 0 end $$;
revoke all on function public.crm_leads_a_traiter() from public, anon;
grant execute on function public.crm_leads_a_traiter() to authenticated;


-- ===== 126_leadgold_10s.sql =====
-- 28/11/2026 : leads LeadGold quasi en direct : récupérés toutes les 10 secondes (au lieu de chaque minute) par la fonction leadgold.
-- Même secret que la tâche des rappels. Quand LeadGold aura branché son webhook (envoi à la seconde), cette tâche reste en filet.
do $$ declare u text; cmd text; begin
  select replace(url, '/functions/v1/rappels', '/functions/v1/leadgold') into u from public.rappels_reglage where id;
  if u is null then raise exception 'Adresse des fonctions inconnue (rappels_reglage.url)'; end if;
  cmd := format('select net.http_post(url := %L, headers := jsonb_build_object(''Content-Type'', ''application/json'', ''x-rappels-secret'', (select secret from public.rappels_reglage where id)), body := ''{"action":"tirer"}''::jsonb, timeout_milliseconds := 20000)', u);
  if exists (select 1 from cron.job where jobname = 'leadgold-tirer') then perform cron.unschedule('leadgold-tirer'); end if;
  perform cron.schedule('leadgold-tirer', '10 seconds', cmd);
end $$;


-- ===== 127_etape_chez_rg.sql =====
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


-- ===== 128_photos_tech_deux_phases.sql =====
-- 128 · 28/11/2026 : photos du technicien en deux phases, appareil photo seulement (jamais la galerie).
--   Phase 1 · Constat (sans horodatage) : constat_impact, constat_compteur, constat_plaque (si le client ne les a pas envoyées).
--   Phase 2 · La pose (horodatée par le serveur + signée) : avant, pendant, apres.
alter table public.tech_photos drop constraint if exists tech_photos_phase_check;
update public.tech_photos set phase = 'constat_plaque' where phase = 'plaque';
alter table public.tech_photos add constraint tech_photos_phase_check
  check (phase in ('constat_impact', 'constat_compteur', 'constat_plaque', 'avant', 'pendant', 'apres'));
alter table public.tech_photos add column if not exists horo_at timestamptz;      -- heure de la prise, donnée par le serveur
alter table public.tech_photos add column if not exists horo_ref text;           -- référence imprimée sur la photo
alter table public.tech_photos add column if not exists signature text;          -- HMAC(secret serveur, empreinte | dossier | phase | heure)


-- ===== 129_calibrage_repere.sql =====
-- 129 · 28/11/2026 : calibrage caméra. Au moment d'envoyer le véhicule au technicien, le CRM demande « Un calibrage est-il nécessaire ? ».
-- Oui → l'app du technicien montre le guide « Repérage du support caméra » et demande 2 photos de plus, horodatées :
--   repere_trace (triangle tracé sur le calque, ancien pare-brise en place) et repere_pose (calque reposé sur le nouveau pare-brise).
alter table public.dossiers add column if not exists calibrage_reponse text check (calibrage_reponse in ('oui', 'non'));
alter table public.tech_photos drop constraint if exists tech_photos_phase_check;
alter table public.tech_photos add constraint tech_photos_phase_check
  check (phase in ('constat_impact', 'constat_compteur', 'constat_plaque', 'avant', 'repere_trace', 'pendant', 'repere_pose', 'apres'));


-- ===== 130_photos_client_question.sql =====
-- 130 · 28/11/2026 : à l'envoi au technicien, le CRM demande aussi « Le client a-t-il envoyé toutes les photos ? ».
-- Oui → pas de phase 1 (constat) pour le technicien. Non → phase 1 avec seulement les photos qui manquent.
-- Les 2 photos de repère du calibrage ne sont plus demandées (le guide reste, via un bouton).
alter table public.dossiers add column if not exists photos_client text check (photos_client in ('oui', 'non'));


-- ===== 131_photos_geo.sql =====
-- 131 · 28/11/2026 : photos du technicien géolocalisées (en silence : le technicien ne voit ni l'horodatage ni le lieu).
-- Le CRM montre l'heure et le lieu ; au téléchargement, il imprime sur la photo l'horodatage, avec ou sans le lieu.
alter table public.tech_photos add column if not exists geo_lat double precision check (geo_lat between -90 and 90);
alter table public.tech_photos add column if not exists geo_lon double precision check (geo_lon between -180 and 180);
alter table public.tech_photos add column if not exists geo_precision real check (geo_precision >= 0);


-- ===== 132_photos_demandees.sql =====
-- 132 · 29/11/2026 : dans le CRM, le bureau voit les 3 photos du client (gros plan de l'impact, compteur, face avant plaque visible)
-- et choisit lui-même celles que le technicien doit (re)prendre, photo par photo (« Redemander »).
-- null = automatique (comme avant : le technicien prend celles qui manquent dans l'espace du client).
-- tableau = exactement ces photos du constat, même si le client en a déjà envoyé une (photo floue, mauvais angle…).
alter table public.dossiers add column if not exists tech_photos_demandees text[]
  check (tech_photos_demandees <@ array['constat_impact', 'constat_compteur', 'constat_plaque']::text[]);


-- ===== 133_pose_suspendue.sql =====
-- 133 · 01/12/2026 : pose suspendue (avec la raison) et pose terminée par le bureau ; correctif de la date affichée.
-- 1. Le bureau peut suspendre la pose (client qui refuse, client absent, pièce en rupture, météo, autre) : le rendez-vous est libéré,
--    le technicien est prévenu, et la fiche garde la raison et l'ancien rendez-vous. Une nouvelle date lève la suspension.
-- 2. Une pose suspendue ne passe plus d'elle-même en « Intervention terminée » le lendemain (etapes_auto).
-- 3. Correctif : quand le bureau changeait la date, l'ancien créneau « validé » du technicien restait affiché (ex. jeudi 11 h 30
--    au lieu de 15 h). Rattrapage : les créneaux validés qui ne correspondent plus au rendez-vous du dossier sont écartés.

alter table public.dossiers add column if not exists pose_suspendue_at timestamptz;
alter table public.dossiers add column if not exists pose_suspendue_raison text;
alter table public.dossiers add column if not exists pose_suspendue_note text;
alter table public.dossiers add column if not exists pose_suspendue_rdv text;
alter table public.dossiers drop constraint if exists dossiers_pose_suspendue_raison_check;
alter table public.dossiers add constraint dossiers_pose_suspendue_raison_check
  check (pose_suspendue_raison is null or pose_suspendue_raison in ('client_refuse', 'client_absent', 'rupture_piece', 'meteo', 'autre'));
alter table public.dossiers drop constraint if exists dossiers_pose_suspendue_note_check;
alter table public.dossiers add constraint dossiers_pose_suspendue_note_check check (pose_suspendue_note is null or length(pose_suspendue_note) <= 300);

-- Jour de l'intervention, fin, lendemain : une pose suspendue reste où elle est
create or replace function public.etapes_auto() returns int
language plpgsql security definer set search_path = public as
$$ declare auj date := (now() at time zone 'Europe/Paris')::date; n int := 0; k int;
begin
  update public.dossiers set etape_bureau = 'intervention_en_cours'
   where purged_at is null and statut not in ('Annulé', 'Clos') and date_intervention::date = auj and pose_suspendue_at is null
     and etape_bureau not in ('intervention_en_cours', 'intervention_terminee', 'attente_facturation');
  get diagnostics k = row_count; n := n + k;
  update public.dossiers set etape_bureau = 'intervention_terminee'
   where purged_at is null and etape_bureau = 'intervention_en_cours' and pose_suspendue_at is null
     and (tech_done_at is not null or statut in ('Posé', 'Clos') or date_intervention::date < auj);
  get diagnostics k = row_count; n := n + k;
  update public.dossiers set etape_bureau = 'attente_facturation'
   where purged_at is null and etape_bureau = 'intervention_terminee' and date_intervention::date < auj and pose_suspendue_at is null;
  get diagnostics k = row_count; n := n + k;
  return n;
end $$;
revoke all on function public.etapes_auto() from public, anon, authenticated;

-- Rattrapage : créneau validé qui ne correspond plus au rendez-vous du dossier (date changée ensuite par le bureau)
update public.tech_creneaux c set annule_at = now()
  from public.dossiers d
 where c.dossier_id = d.id and c.annule_at is null and c.choisi_at is not null
   and (d.date_intervention is null or d.heure_intervention is null
        or (c.debut at time zone 'Europe/Paris')::date <> d.date_intervention
        or to_char(c.debut at time zone 'Europe/Paris', 'HH24:MI') <> to_char(d.heure_intervention, 'HH24:MI'));

-- Types d'événement (notifications du bureau) : pose suspendue / reprise / terminée, cadeau choisi
alter table public.dossier_changements drop constraint if exists dossier_changements_quoi_check;
alter table public.dossier_changements add constraint dossier_changements_quoi_check check (quoi in
  ('etape', 'statut', 'creation', 'rdv', 'technicien', 'declaration', 'photo', 'document', 'message', 'appel', 'lien_envoye', 'lien_ouvert', 'whatsapp', 'rappel',
   'creneaux', 'photo_tech', 'tech_envoye', 'calibrage', 'pose', 'cadeau'));


-- ===== 134_cadeau_acquisition.sql =====
-- 134 · 01/12/2026 : cadeau du client + client acquis (« Pose terminée ») + coût d'acquisition.
-- 1. Cadeau choisi par la saisie (ou le bureau) : chèque cadeau 25 à 250 € ou cadeau physique de la pub. Au choix, e-mail + SMS au client
--    (confirmation écrite : le cadeau, la date de l'intervention, quand il le recevra). cadeau_annonce_at = dernier envoi.
-- 2. « Pose terminée » = client ACQUIS (acquis_at) : c'est ce qui compte comme conversion. Remerciement e-mail + SMS + lien avis Google (merci_envoye_at).
-- 3. Dépenses pub saisies à la main (pub_saisies) : plateforme, période du… au…, montant, impressions, clics, conversions (relevés dans
--    Google Ads / Meta). Réparties jour par jour sur la période ; un jour déjà relevé automatiquement par l'API (pub_depenses) n'est pas compté deux fois.
-- 4. stats_acquisition(du, au) : leads reçus, clients acquis, taux, dépense, coût par lead et par client acquis, par plateforme. Montants : administrateur.

alter table public.dossiers add column if not exists cadeau_id text;
alter table public.dossiers add column if not exists cadeau_nom text;
alter table public.dossiers add column if not exists cadeau_type text;
alter table public.dossiers add column if not exists cadeau_valeur numeric(10, 2);
alter table public.dossiers add column if not exists cadeau_choisi_at timestamptz;
alter table public.dossiers add column if not exists cadeau_choisi_par text;
alter table public.dossiers add column if not exists cadeau_annonce_at timestamptz;
alter table public.dossiers add column if not exists cadeau_remis_at timestamptz;
alter table public.dossiers add column if not exists acquis_at timestamptz;
alter table public.dossiers add column if not exists merci_envoye_at timestamptz;
alter table public.dossiers drop constraint if exists dossiers_cadeau_type_check;
alter table public.dossiers add constraint dossiers_cadeau_type_check check (cadeau_type is null or cadeau_type in ('cheque', 'objet'));
create index if not exists dossiers_acquis_at on public.dossiers (acquis_at) where acquis_at is not null;

-- Rattrapage : les dossiers déjà posés comptent comme acquis (date = fin d'intervention, sinon jour de l'intervention)
update public.dossiers set acquis_at = coalesce(tech_done_at, (date_intervention::timestamp + coalesce(heure_intervention, '12:00'::time)) at time zone 'Europe/Paris', statut_change_at, updated_at)
 where acquis_at is null and purged_at is null and statut in ('Posé', 'Facturé', 'Payé');

-- Fin de pose repérée TOUTE SEULE (photos du technicien complètes ou statut Posé) : le client compte comme acquis,
-- MAIS rien n'est envoyé au client. Le bureau / la saisie est prévenu (notification) qu'il faut cliquer « Envoyer le remerciement ».
alter table public.dossiers add column if not exists merci_a_envoyer boolean not null default false;
create or replace function public.pose_detectee() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.acquis_at is null and new.merci_envoye_at is null and new.purged_at is null and new.statut is distinct from 'Annulé'
     and (new.tech_done_at is not null or new.statut in ('Posé', 'Facturé', 'Payé')) then
    new.acquis_at := now();
    new.merci_a_envoyer := true;
    begin
      perform public.dossier_evenement(new.id, 'pose', null, 'Pose terminée : pensez à envoyer le remerciement au client (bouton « Envoyer le remerciement »)', false);
    exception when others then null; end;
  end if;
  return new;
end $$;
revoke all on function public.pose_detectee() from public, anon, authenticated;
drop trigger if exists pose_detectee on public.dossiers;
create trigger pose_detectee before update of tech_done_at, statut on public.dossiers for each row execute function public.pose_detectee();

create table if not exists public.pub_saisies (
  id uuid primary key default gen_random_uuid(),
  plateforme text not null check (plateforme in ('google', 'meta', 'autre')),
  du date not null, au date not null check (au >= du and au - du <= 366),
  depense numeric(12, 2) not null default 0 check (depense >= 0),
  impressions bigint check (impressions is null or impressions >= 0),
  clics bigint check (clics is null or clics >= 0),
  conversions numeric(12, 2) check (conversions is null or conversions >= 0),
  note text check (note is null or length(note) <= 300),
  created_at timestamptz not null default now(), created_by uuid default auth.uid()
);
alter table public.pub_saisies enable row level security;
drop policy if exists pub_saisies_admin on public.pub_saisies;
create policy pub_saisies_admin on public.pub_saisies for all to authenticated using (public.is_admin()) with check (public.is_admin());
revoke all on public.pub_saisies from anon;

-- Dépense par jour et par plateforme : l'API (pub_depenses) quand elle a le jour, sinon la saisie manuelle répartie également sur sa période
create or replace function public.pub_jour(p_du date, p_au date)
returns table (jour date, plateforme text, depense numeric, impressions numeric, clics numeric, conversions numeric)
language plpgsql stable security definer set search_path = public as
$$ declare api boolean := to_regclass('public.pub_depenses') is not null;
begin
  if api then
    return query execute $q$
      with a as (select d.jour, d.plateforme, sum(d.depense) dep, sum(d.impressions)::numeric imp, sum(d.clics)::numeric cl, sum(d.conversions)::numeric cv
                   from public.pub_depenses d where d.jour between $1 and $2 group by 1, 2),
           m as (select g::date as jour, s.plateforme, s.depense / (s.au - s.du + 1) dep, s.impressions::numeric / (s.au - s.du + 1) imp,
                        s.clics::numeric / (s.au - s.du + 1) cl, s.conversions / (s.au - s.du + 1) cv
                   from public.pub_saisies s cross join generate_series(greatest(s.du, $1), least(s.au, $2), interval '1 day') g
                  where s.au >= $1 and s.du <= $2)
      select a.jour, a.plateforme, a.dep, a.imp, a.cl, a.cv from a
      union all
      select m.jour, m.plateforme, m.dep, m.imp, m.cl, m.cv from m where not exists (select 1 from a where a.jour = m.jour and a.plateforme = m.plateforme)
    $q$ using p_du, p_au;
  else
    return query select g::date, s.plateforme, s.depense / (s.au - s.du + 1), s.impressions::numeric / (s.au - s.du + 1), s.clics::numeric / (s.au - s.du + 1), s.conversions / (s.au - s.du + 1)
      from public.pub_saisies s cross join generate_series(greatest(s.du, p_du), least(s.au, p_au), interval '1 day') g
     where s.au >= p_du and s.du <= p_au;
  end if;
end $$;
revoke all on function public.pub_jour(date, date) from public, anon, authenticated;

drop function if exists public.stats_acquisition(int);
create or replace function public.stats_acquisition(p_du date, p_au date) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare
  du date := least(p_du, p_au); au date := greatest(p_du, p_au);
  d0 timestamptz := du::timestamp at time zone 'Europe/Paris';
  d1 timestamptz := (au + 1)::timestamp at time zone 'Europe/Paris';
  argent boolean := coalesce(auth.role(), '') = 'service_role' or session_user = 'postgres' or public.is_admin();
  n_leads int; n_dossiers int; n_acquis int; dep numeric; imp numeric; cl numeric; cv numeric; plat jsonb; src jsonb;
begin
  if not (argent or public.is_active()) then raise exception 'Accès refusé'; end if;
  if au - du > 400 then raise exception 'Période trop longue'; end if;
  select count(*) into n_leads from leads l where l.kind = 'client' and coalesce(l.demande_at, l.created_at) >= d0 and coalesce(l.demande_at, l.created_at) < d1;
  select count(*) into n_dossiers from dossiers d where d.purged_at is null and d.created_at >= d0 and d.created_at < d1;
  select count(*) into n_acquis from dossiers d where d.purged_at is null and d.acquis_at >= d0 and d.acquis_at < d1;
  select sum(p.depense), sum(p.impressions), sum(p.clics), sum(p.conversions) into dep, imp, cl, cv from public.pub_jour(du, au) p;
  -- par plateforme : dépense, clics, conversions comptées par la pub, leads reçus et clients acquis venus de cette plateforme
  with pj as (select p.plateforme, sum(p.depense) dep, sum(p.impressions) imp, sum(p.clics) cl, sum(p.conversions) cv from public.pub_jour(du, au) p group by 1),
       ll as (select case when l.source ilike 'google%' then 'google' when l.source ilike any (array['meta%', 'facebook%', 'instagram%']) then 'meta' else 'autre' end as plateforme,
                     count(*) leads, count(*) filter (where dd.acquis_at is not null) acquis
                from leads l left join dossiers dd on dd.id = l.dossier_id and dd.purged_at is null
               where l.kind = 'client' and coalesce(l.demande_at, l.created_at) >= d0 and coalesce(l.demande_at, l.created_at) < d1 group by 1)
  select coalesce(jsonb_agg(jsonb_build_object('plateforme', x.plateforme,
           'depense', case when argent then round(coalesce(pj.dep, 0), 2) end, 'impressions', round(coalesce(pj.imp, 0)), 'clics', round(coalesce(pj.cl, 0)),
           'conversions', round(coalesce(pj.cv, 0), 1), 'leads', coalesce(ll.leads, 0), 'acquis', coalesce(ll.acquis, 0),
           'cout_lead', case when argent and coalesce(ll.leads, 0) > 0 then round(coalesce(pj.dep, 0) / ll.leads, 2) end,
           'cout_acquisition', case when argent and coalesce(ll.acquis, 0) > 0 then round(coalesce(pj.dep, 0) / ll.acquis, 2) end) order by x.plateforme), '[]'::jsonb) into plat
    from (select plateforme from pj union select plateforme from ll) x left join pj using (plateforme) left join ll using (plateforme);
  select coalesce(jsonb_agg(jsonb_build_object('source', s.source, 'leads', s.leads, 'acquis', s.acquis) order by s.leads desc), '[]'::jsonb) into src from (
    select coalesce(nullif(l.source, ''), 'Autre') as source, count(*) as leads, count(*) filter (where d.acquis_at is not null) as acquis
      from leads l left join dossiers d on d.id = l.dossier_id and d.purged_at is null
     where l.kind = 'client' and coalesce(l.demande_at, l.created_at) >= d0 and coalesce(l.demande_at, l.created_at) < d1 group by 1) s;
  return jsonb_build_object('du', du, 'au', au, 'leads', n_leads, 'dossiers', n_dossiers, 'acquis', n_acquis,
    'taux', case when n_leads > 0 then round(100.0 * n_acquis / n_leads, 1) end,
    'impressions', round(coalesce(imp, 0)), 'clics', round(coalesce(cl, 0)), 'conversions_pub', round(coalesce(cv, 0), 1),
    'depense', case when argent then round(coalesce(dep, 0), 2) end,
    'cout_clic', case when argent and coalesce(cl, 0) > 0 then round(dep / cl, 2) end,
    'cout_lead', case when argent and n_leads > 0 then round(coalesce(dep, 0) / n_leads, 2) end,
    'cout_acquisition', case when argent and n_acquis > 0 then round(coalesce(dep, 0) / n_acquis, 2) end,
    'par_plateforme', plat, 'par_source', src);
end $$;
revoke all on function public.stats_acquisition(date, date) from public, anon;
grant execute on function public.stats_acquisition(date, date) to authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.stats_acquisition(date, date) to service_role;
  grant execute on function public.pub_jour(date, date) to service_role;
end if; end $$;


-- ===== 135_appel_facturation.sql =====
-- 135 · 01/12/2026 : « Appel à facturation ». Quand le dossier attend la facturation (paiement de l'assurance), le bureau clique :
-- le technicien reçoit « Vous pouvez nous facturer ce client » (notification + e-mail) et le voit dans son app. tech_facturation_at = dernier envoi.
alter table public.dossiers add column if not exists tech_facturation_at timestamptz;


-- ===== 136_moteur_conversion.sql =====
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


-- ===== 137_relance_adresse.sql =====
-- 137 · 02/12/2026 : adresse d'intervention manquante → relance du client 48 h, 24 h puis le matin même (jamais le soir ni la nuit),
-- puis « adresse bien enregistrée » dès qu'il l'a donnée (fonction technicien, tâche de chaque minute).
alter table public.dossiers add column if not exists adresse_relance_n int not null default 0;
alter table public.dossiers add column if not exists adresse_relance_at timestamptz;
alter table public.dossiers add column if not exists adresse_confirmee_at timestamptz;


-- ===== 138_pose_suspendue_agenda.sql =====
-- 138 (02/12/2026) : une pose suspendue garde sa date prévue pour l'agenda (« pose prévue mais suspendue ») et l'alerte du bureau la veille.
-- date_intervention reste vidée à la suspension : aucun rappel ni SMS client ne peut partir.
alter table public.dossiers add column if not exists pose_suspendue_date date;
alter table public.dossiers add column if not exists pose_suspendue_heure time;
alter table public.dossiers add column if not exists pose_suspendue_alerte text;   -- date (AAAA-MM-JJ) de la dernière alerte « prévue demain mais suspendue »

-- Martin (D-26-0062) : suspendue le 01/12, pose qui était prévue le jeudi 3 décembre à 15 h
update public.dossiers set pose_suspendue_date = date '2026-12-03', pose_suspendue_heure = time '15:00'
where numero = 'D-26-0062' and pose_suspendue_at is not null and pose_suspendue_date is null;


-- Reprogrammer une pose suspendue (nouvelle date, d'où qu'elle vienne : CRM, saisie, technicien) lève la suspension :
-- la pose redevient « programmée » et les messages au client repartent normalement.
create or replace function public.lever_suspension_si_reprogrammee() returns trigger language plpgsql as $$
begin
  if new.pose_suspendue_at is not null and old.pose_suspendue_at is not null
     and new.date_intervention is not null and new.date_intervention is distinct from old.date_intervention then
    new.pose_suspendue_at := null; new.pose_suspendue_raison := null; new.pose_suspendue_note := null; new.pose_suspendue_rdv := null;
    new.pose_suspendue_date := null; new.pose_suspendue_heure := null; new.pose_suspendue_alerte := null;
  end if;
  return new;
end $$;
drop trigger if exists trg_lever_suspension on public.dossiers;
create trigger trg_lever_suspension before update of date_intervention on public.dossiers
  for each row execute function public.lever_suspension_si_reprogrammee();

select numero, client_nom, pose_suspendue_date, pose_suspendue_heure, pose_suspendue_raison from public.dossiers where pose_suspendue_at is not null;


-- ===== 139_lead_rappel.sql =====
-- 139 (02/12/2026) : lead « À rappeler » avec une date et une heure (leads.next_callback_at) dans le CRM.
-- La saisie passe par sa fonction (saisie-dossier) ; le CRM par ces fonctions. Notification à l'heure : fonction « rappels ».
create or replace function public.crm_leads() returns setof jsonb language plpgsql stable security definer set search_path to 'public' as $function$ begin
  if not public.is_active() then raise exception 'Accès refusé'; end if;
  return query
    select jsonb_build_object('id', l.id, 'contact_prenom', l.contact_prenom, 'contact_nom', l.contact_nom, 'telephone', l.telephone, 'email', l.email,
      'plaque', l.plaque, 'ville', l.ville, 'code_postal', l.code_postal, 'source', l.source, 'vehicule', l.vehicule, 'dommage', l.dommage, 'notes', l.notes,
      'statut', l.statut, 'etat', l.etat, 'next_callback_at', l.next_callback_at, 'call_count', l.call_count, 'last_call_at', l.last_call_at, 'demande_at', l.demande_at, 'created_at', l.created_at,
      'dossier_id', l.dossier_id, 'dossier_numero', (select d.numero from dossiers d where d.id = l.dossier_id))
      from leads l
     where l.kind = 'client' and l.source like 'LeadGold%' and not l.do_not_contact
     order by coalesce(l.demande_at, l.created_at) desc limit 1000;
end $function$;

-- changer de statut (autre que « À rappeler ») efface la date de rappel
create or replace function public.crm_lead_etat(p_id uuid, p_etat text, p_appel boolean default false) returns boolean language plpgsql security definer set search_path to 'public' as $function$ begin
  if not public.is_active() then raise exception 'Accès refusé'; end if;
  if p_etat is not null and p_etat not in ('nouveau', 'nrp1', 'nrp2', 'nrp3', 'nrp4', 'nrp5', 'rappeler', 'reflechit', 'pas_assure', 'deja_fait', 'hors_zone', 'faux_numero', 'pas_interesse') then raise exception 'Statut inconnu'; end if;
  update leads set etat = coalesce(p_etat, etat), ouvert_at = coalesce(ouvert_at, now()),
    next_callback_at = case when p_etat is not null and p_etat <> 'rappeler' then null else next_callback_at end,
    call_count = call_count + case when p_appel then 1 else 0 end, last_call_at = case when p_appel then now() else last_call_at end
   where id = p_id and kind = 'client';
  return found;
end $function$;

create or replace function public.crm_lead_rappel(p_id uuid, p_quand timestamptz) returns boolean language plpgsql security definer set search_path to 'public' as $function$ begin
  if not public.is_active() then raise exception 'Accès refusé'; end if;
  if p_quand is null or p_quand < now() - interval '5 minutes' or p_quand > now() + interval '90 days' then raise exception 'Date de rappel invalide'; end if;
  update leads set etat = 'rappeler', next_callback_at = p_quand, ouvert_at = coalesce(ouvert_at, now()) where id = p_id and kind = 'client';
  return found;
end $function$;
revoke all on function public.crm_lead_rappel(uuid, timestamptz) from public, anon;
grant execute on function public.crm_lead_rappel(uuid, timestamptz) to authenticated;

select 'ok 139' as fait, count(*) filter (where proname = 'crm_lead_rappel') as fonction from pg_proc where proname in ('crm_lead_rappel');


-- ===== 140_pose_par_etape.sql =====
-- 140 (02/12/2026) : une pose compte aussi quand le bureau met l'étape « Intervention terminée » ou « Facturation »
-- (sans avoir appuyé sur « Pose terminée »). Cas réel : D-26-0031 Bod, en Facturation mais pas compté posé.
-- L'étape automatique ne va jamais en « terminée » sans pose (SQL 136) : ces étapes viennent donc d'une personne.
create or replace function public.pose_detectee() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.acquis_at is null and new.merci_envoye_at is null and new.purged_at is null and new.statut is distinct from 'Annulé'
     and (new.tech_done_at is not null or new.statut in ('Posé', 'Facturé', 'Payé')
          or new.etape_bureau in ('intervention_terminee', 'attente_facturation')) then
    new.acquis_at := now();
    new.merci_a_envoyer := true;
    begin
      perform public.dossier_evenement(new.id, 'pose', null, 'Pose terminée : pensez à envoyer le remerciement au client (bouton « Envoyer le remerciement »)', false);
    exception when others then null; end;
  end if;
  return new;
end $$;
revoke all on function public.pose_detectee() from public, anon, authenticated;
drop trigger if exists pose_detectee on public.dossiers;
create trigger pose_detectee before update of tech_done_at, statut, etape_bureau on public.dossiers for each row execute function public.pose_detectee();

-- rattrapage : dossiers déjà en « terminée » / « facturation » sans pose comptée (hors dossiers de test) ; date = jour de l'intervention
update public.dossiers d set acquis_at = coalesce((d.date_intervention::timestamp + coalesce(d.heure_intervention, '12:00'::time)) at time zone 'Europe/Paris', d.updated_at),
       merci_a_envoyer = d.merci_envoye_at is null
 where d.acquis_at is null and d.purged_at is null and d.statut is distinct from 'Annulé'
   and d.etape_bureau in ('intervention_terminee', 'attente_facturation')
   and not public.est_test(d.client_telephone, d.client_email, d.client_nom);

-- Bod (D-26-0031) : statut « Posé » (demande du propriétaire) ; si une règle de statut refuse, le reste est gardé
do $$ begin
  update public.dossiers set statut = 'Posé' where numero = 'D-26-0031' and statut not in ('Posé', 'Facturé', 'Payé', 'Annulé');
exception when others then raise notice 'statut Posé refusé pour D-26-0031 : %', sqlerrm;
end $$;

select numero, client_prenom || ' ' || client_nom client, statut, etape_bureau, acquis_at from public.dossiers where acquis_at is not null and purged_at is null order by acquis_at;


-- ===== 141_lead_commentaire.sql =====
-- 141 (07/12/2026) : leads de la saisie : commentaire du bureau (repris dans la messagerie quand le dossier est créé)
-- et brouillon du formulaire « Créer le dossier » gardé quand on programme un rappel sans tout remplir.
alter table public.leads add column if not exists commentaire text;
alter table public.leads add column if not exists brouillon jsonb;
do $$ begin
  alter table public.leads add constraint leads_commentaire_len check (length(coalesce(commentaire, '')) <= 2000);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.leads add constraint leads_brouillon_len check (brouillon is null or length(brouillon::text) <= 8000);
exception when duplicate_object then null; end $$;
select column_name from information_schema.columns where table_schema = 'public' and table_name = 'leads' and column_name in ('commentaire', 'brouillon');


-- ===== 142_lead_appele.sql =====
-- 142 (09/12/2026) : leads — nouvel état « Appelé ».
-- Appuyer sur « Appeler » ou sur le numéro passe un lead « À appeler » (nouveau) en « Appelé » : il est traité,
-- il ne compte plus dans « À traiter ». NRP ne compte plus comme un appel (le compteur NRP 1, 2, 3… est l'état lui-même).
alter table public.leads drop constraint if exists leads_etat_check;
alter table public.leads add constraint leads_etat_check check (etat in
  ('nouveau', 'appele', 'nrp1', 'nrp2', 'nrp3', 'nrp4', 'nrp5', 'rappeler', 'reflechit', 'pas_assure', 'deja_fait', 'hors_zone', 'faux_numero', 'pas_interesse', 'dossier'));

create or replace function public.leads_etat_statut() returns trigger language plpgsql as
$$ begin
  if tg_op = 'INSERT' and new.etat = 'nouveau' and coalesce(new.statut, 'Nouveau') <> 'Nouveau' then
    new.etat := case new.statut when 'Gagné' then 'dossier' when 'Perdu' then 'pas_interesse' when 'Injoignable' then 'nrp1' when 'Contacté' then 'appele' else 'rappeler' end;
  end if;
  if tg_op = 'INSERT' or new.etat is distinct from old.etat then
    new.etat_at := now();
    new.statut := case
      when new.etat = 'nouveau' then 'Nouveau'
      when new.etat = 'appele' then 'Contacté'
      when new.etat like 'nrp%' then 'Injoignable'
      when new.etat in ('rappeler', 'reflechit') then 'À rappeler'
      when new.etat = 'dossier' then 'Gagné'
      else 'Perdu' end;
  elsif new.statut is distinct from old.statut and new.etat = old.etat then
    -- un ancien écran a changé le statut : etat suit
    new.etat := case new.statut when 'Gagné' then 'dossier' when 'Perdu' then 'pas_interesse' when 'Injoignable' then 'nrp1'
      when 'À rappeler' then 'rappeler' when 'Nouveau' then 'nouveau' when 'Contacté' then 'appele' else 'rappeler' end;
    new.etat_at := now();
  end if;
  if new.dossier_id is not null and (tg_op = 'INSERT' or old.dossier_id is null) then new.etat := 'dossier'; new.statut := 'Gagné'; new.etat_at := now(); end if;
  if new.premier_appel_at is null and (new.ouvert_at is not null or new.last_call_at is not null) then new.premier_appel_at := coalesce(new.ouvert_at, new.last_call_at); end if;
  return new;
end $$;

-- CRM : « Appeler » (p_appel sans état) passe « À appeler » en « Appelé » ; NRP n'ajoute plus d'appel (le front n'envoie plus p_appel avec NRP)
create or replace function public.crm_lead_etat(p_id uuid, p_etat text, p_appel boolean default false) returns boolean language plpgsql security definer set search_path to 'public' as $function$ begin
  if not public.is_active() then raise exception 'Accès refusé'; end if;
  if p_etat is not null and p_etat not in ('nouveau', 'appele', 'nrp1', 'nrp2', 'nrp3', 'nrp4', 'nrp5', 'rappeler', 'reflechit', 'pas_assure', 'deja_fait', 'hors_zone', 'faux_numero', 'pas_interesse') then raise exception 'Statut inconnu'; end if;
  update leads set etat = coalesce(p_etat, case when p_appel and etat = 'nouveau' then 'appele' else etat end), ouvert_at = coalesce(ouvert_at, now()),
    next_callback_at = case when p_etat is not null and p_etat <> 'rappeler' then null else next_callback_at end,
    call_count = call_count + case when p_appel then 1 else 0 end, last_call_at = case when p_appel then now() else last_call_at end
   where id = p_id and kind = 'client';
  return found;
end $function$;

-- leads déjà appelés mais restés « À appeler »
update public.leads set etat = 'appele' where etat = 'nouveau' and call_count > 0 and dossier_id is null;


-- ===== 143_rdv_principe.sql =====
-- 143 (09/12/2026) : rendez-vous de principe (interne).
-- La saisie note un jour et une heure convenus avec le client, même sans les documents (le lien est déjà parti).
-- Rien n'est envoyé au client ni au technicien. Dans le CRM, le dossier affiche « un rendez-vous de principe a déjà été pris ».
alter table public.dossiers add column if not exists rdv_principe_at timestamptz;
alter table public.dossiers add column if not exists rdv_principe_le timestamptz;
alter table public.dossiers add column if not exists rdv_principe_par text;
do $$ begin
  alter table public.dossiers add constraint dossiers_rdv_principe_par_len check (length(coalesce(rdv_principe_par, '')) <= 80);
exception when duplicate_object then null; end $$;
create index if not exists dossiers_rdv_principe_idx on public.dossiers (rdv_principe_at) where rdv_principe_at is not null;


-- ===== 144_franchise_auto_rg.sql =====
-- 144 (09/12/2026) : la franchise se remplit toute seule depuis la messagerie.
-- Quand Réseau Glace écrit dans un dossier « Franchise : 80 € » (compte rendu de la vérification bris de glace),
-- dossiers.franchise prend ce montant (le dernier message fait foi). Montants acceptés : 0 à 5 000 €.
create or replace function public.franchise_depuis_message(p_body text) returns numeric language sql immutable as
$$ select case when m is null then null else replace(replace(m[1], ' ', ''), ',', '.')::numeric end
   from (select regexp_match(coalesce(p_body, ''), 'franchise\s*:?\s*([0-9][0-9 ]{0,5}(?:[.,][0-9]{1,2})?)\s*(?:€|euros?)', 'i') m) x $$;

create or replace function public.franchise_auto_message() returns trigger language plpgsql security definer set search_path = public as
$$ declare v numeric; begin
  if new.author_role = 'reseauglace' then
    v := public.franchise_depuis_message(new.body);
    if v is not null and v between 0 and 5000 then
      update public.dossiers set franchise = v where id = new.dossier_id and franchise is distinct from v;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists franchise_auto_message on public.dossier_messages;
create trigger franchise_auto_message after insert on public.dossier_messages for each row execute function public.franchise_auto_message();

-- dossiers déjà là : la dernière franchise annoncée par Réseau Glace
update public.dossiers d set franchise = x.v
  from (select distinct on (dossier_id) dossier_id, public.franchise_depuis_message(body) v
          from public.dossier_messages
         where author_role = 'reseauglace' and public.franchise_depuis_message(body) between 0 and 5000
         order by dossier_id, created_at desc) x
 where d.id = x.dossier_id and d.franchise is distinct from x.v;

select count(*) filter (where franchise is not null) as dossiers_avec_franchise from public.dossiers;


-- ===== 145_portail_elements.sql =====
-- 145 (09/12/2026) : les consignes photo du portail suivent les éléments cochés par la saisie (custode, vitre gauche, lunette, toit…),
-- pas seulement la colonne vitrage (6 valeurs). portal_state renvoie aussi elements_endommages (lecture seule, jamais modifiable par le client).
create or replace function public.portal_state(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare d public.dossiers;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found then return null; end if;
  return jsonb_build_object(
    'form', jsonb_build_object('assureur', d.assureur, 'date_sinistre', d.date_sinistre, 'date_declaration', d.date_declaration, 'vitrage', d.vitrage,
      'elements', coalesce(to_jsonb(d.elements_endommages), '[]'::jsonb)),
    'renseigne', jsonb_build_object('nom', coalesce(btrim(d.client_nom), '') <> '', 'adresse', coalesce(btrim(d.client_adresse), '') <> '',
      'immatriculation', coalesce(d.plaque, '') <> '', 'n_contrat', coalesce(btrim(d.n_contrat), '') <> ''),
    'numero', d.numero,
    'declared_at', d.client_declared_at,
    'completude', public.portal_completude(p_dossier));
end $$;
revoke all on function public.portal_state(uuid) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_state(uuid) to service_role; end if; end $$;
select (public.portal_state(id)->'form') from public.dossiers where elements_endommages is not null limit 1;


-- ===== 146_conseil_meteo_colle.sql =====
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


-- ===== 147_commande_pieces_confirmation_calib.sql =====
-- 147 (09/12/2026) : commande des pièces et confirmation du calibreur sans l'app.
-- • Commande : le bureau note « Commande VSF » ou « Commande normale » ; le technicien répond « J'ai bien reçu les pièces » (photo facultative,
--   phase « pieces » des photos du technicien) ; relance le matin (8 h - 11 h) tant que ce n'est pas fait.
-- • Calibreur : bouton « Confirmer la date d'intervention » dans l'e-mail (jeton à usage unique, gardé haché), même sans l'app installée.
alter table public.dossiers add column if not exists commande_type text;
alter table public.dossiers add column if not exists commande_at timestamptz;
alter table public.dossiers add column if not exists pieces_recues_at timestamptz;
alter table public.dossiers add column if not exists pieces_relance_le date;
do $$ begin
  alter table public.dossiers add constraint dossiers_commande_type_ck check (commande_type is null or commande_type in ('vsf', 'normale'));
exception when duplicate_object then null; end $$;

alter table public.tech_photos drop constraint if exists tech_photos_phase_check;
alter table public.tech_photos add constraint tech_photos_phase_check
  check (phase in ('constat_impact', 'constat_compteur', 'constat_plaque', 'avant', 'repere_trace', 'pendant', 'repere_pose', 'apres', 'pieces'));

alter table public.cal_missions add column if not exists confirme_at timestamptz;
alter table public.cal_missions add column if not exists confirme_par text;
alter table public.cal_missions add column if not exists confirme_jeton text;   -- empreinte SHA-256 du jeton du bouton de l'e-mail
do $$ begin
  alter table public.cal_missions add constraint cal_missions_confirme_par_len check (length(coalesce(confirme_par, '')) <= 80);
exception when duplicate_object then null; end $$;

select count(*) filter (where commande_type is not null) commandes from public.dossiers;


-- ===== 148_moteur_rdv.sql =====
-- 148 (09/12/2026) : moteur de rendez-vous. La cliente, le technicien et le calibreur convergent sur le même créneau,
-- pose puis calibrage collés (le calibrage commence à la minute où la pose finit). Rien n'est officiel avant « Confirmer » dans le CRM.
create table if not exists public.rdv_moteur_reglages (
  id integer primary key default 1 check (id = 1),
  duree_pose_min integer not null default 90 check (duree_pose_min between 30 and 300),
  tech_defaut uuid references public.contacts(id) on delete set null,
  calib_defaut uuid references public.contacts(id) on delete set null,
  defaut_jusqua date,                    -- affectation par défaut valable jusqu'à cette date (règle du propriétaire, ~2 mois)
  relance_h integer not null default 3,  -- relance d'une question sans réponse
  alerte_h integer not null default 48,  -- alerte au bureau sans accord
  updated_at timestamptz not null default now()
);
insert into public.rdv_moteur_reglages (id, duree_pose_min, tech_defaut, calib_defaut, defaut_jusqua)
values (1, 90, null, null, null)   -- CEE : techniciens par défaut à choisir dans le CRM
on conflict (id) do nothing;
alter table public.rdv_moteur_reglages enable row level security;
drop policy if exists rdvr_lire on public.rdv_moteur_reglages;
create policy rdvr_lire on public.rdv_moteur_reglages for select to authenticated using (public.is_staff());
drop policy if exists rdvr_admin on public.rdv_moteur_reglages;
create policy rdvr_admin on public.rdv_moteur_reglages for update to authenticated using (public.is_admin()) with check (public.is_admin());

create table if not exists public.rdv_creneaux (
  id uuid primary key default gen_random_uuid(),
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  debut_pose timestamptz not null,
  duree_pose_min integer not null check (duree_pose_min between 30 and 300),
  debut_calib timestamptz,
  calibrage boolean not null,
  source text not null check (source in ('client', 'calibreur', 'technicien', 'bureau')),
  client_ok boolean, tech_ok boolean, calib_ok boolean,
  client_rep_at timestamptz, tech_rep_at timestamptz, calib_rep_at timestamptz,
  tech_demande_at timestamptz, calib_demande_at timestamptz, relance_at timestamptz,
  accord_notifie_at timestamptz,
  confirme_at timestamptz, confirme_par text,
  annule_at timestamptz,
  created_at timestamptz not null default now(),
  -- la règle du moteur, garantie par la base : avec calibrage, il commence à la minute où la pose finit
  constraint rdv_creneaux_colle check ((not calibrage and debut_calib is null) or (calibrage and debut_calib = debut_pose + make_interval(mins => duree_pose_min)))
);
create index if not exists rdv_creneaux_dossier on public.rdv_creneaux (dossier_id) where annule_at is null;
alter table public.rdv_creneaux enable row level security;
revoke all on public.rdv_creneaux from anon, authenticated;
grant select on public.rdv_creneaux to authenticated;
drop policy if exists rdvc_lire on public.rdv_creneaux;
create policy rdvc_lire on public.rdv_creneaux for select to authenticated using (public.is_staff());
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'rdv_creneaux') then
    alter publication supabase_realtime add table public.rdv_creneaux;
  end if;
end $$;

alter table public.dossiers add column if not exists rdv_moteur_at timestamptz;          -- recherche lancée
alter table public.dossiers add column if not exists rdv_moteur_alerte_at timestamptz;   -- alerte « pas d'accord » envoyée au bureau

-- score de fiabilité des externes (visible par le bureau seulement) : réponses, délais, « oui »
create or replace view public.rdv_fiabilite with (security_invoker = true) as
select x.contact_id, count(*) as questions,
  count(*) filter (where x.rep_at is not null) as reponses,
  count(*) filter (where x.ok) as oui,
  round(avg(extract(epoch from (x.rep_at - x.demande_at)) / 3600.0) filter (where x.rep_at is not null)::numeric, 1) as delai_moyen_h
from (
  select d.tech_contact_id as contact_id, c.tech_demande_at as demande_at, c.tech_rep_at as rep_at, c.tech_ok as ok
    from public.rdv_creneaux c join public.dossiers d on d.id = c.dossier_id where c.tech_demande_at is not null
  union all
  select m.contact_id, c.calib_demande_at, c.calib_rep_at, c.calib_ok
    from public.rdv_creneaux c join public.cal_missions m on m.dossier_id = c.dossier_id and m.annule_at is null where c.calib_demande_at is not null
) x group by x.contact_id;
grant select on public.rdv_fiabilite to authenticated;

select (select duree_pose_min from public.rdv_moteur_reglages) duree, (select defaut_jusqua from public.rdv_moteur_reglages) jusqua;


-- ===== 149_dispo_calibreur_mail.sql =====
-- 149 (09/12/2026) : UNE seule façon de faire (demande du propriétaire). Le calibreur dit seulement s'il est disponible
-- (Oui / Non, dans l'app ou avec les boutons de l'e-mail, sans l'app) ; seul le bureau confirme le rendez-vous dans le CRM.
-- Jeton à usage unique par question (gardé haché) pour les boutons de l'e-mail ; qui a répondu (app ou e-mail).
alter table public.rdv_creneaux add column if not exists calib_jeton text;
alter table public.rdv_creneaux add column if not exists calib_rep_par text;
do $$ begin
  alter table public.rdv_creneaux add constraint rdv_creneaux_calib_rep_par_len check (length(coalesce(calib_rep_par, '')) <= 80);
exception when duplicate_object then null; end $$;
select count(*) from public.rdv_creneaux;


-- ===== 150_leads_recrutement.sql =====
-- 150 (10/12/2026) : leads de RECRUTEMENT séparés des leads clients (demande du propriétaire : « on ne mélange pas »).
-- Une demande LeadGold de la campagne recrutement arrive en kind = 'recrutement' : onglet « 👷 Recrutement » de la saisie,
-- jamais dans les leads clients, jamais de mail ni de relance client. Étapes simples : à appeler → appelé / NRP → entretien → retenu / pas retenu.
alter table public.leads drop constraint if exists leads_kind_check;
alter table public.leads add constraint leads_kind_check check (kind in ('partenaire', 'client', 'recrutement'));
alter table public.leads drop constraint if exists leads_etat_check;
alter table public.leads add constraint leads_etat_check check (etat in
  ('nouveau', 'appele', 'nrp1', 'nrp2', 'nrp3', 'nrp4', 'nrp5', 'rappeler', 'reflechit', 'pas_assure', 'deja_fait', 'hors_zone', 'faux_numero', 'pas_interesse', 'dossier',
   'entretien', 'retenu', 'pas_retenu'));
alter table public.leads add column if not exists entretien_at timestamptz;
alter table public.leads add column if not exists candidat_contact_id uuid references public.contacts(id) on delete set null;
select kind, count(*) from public.leads group by 1;


-- ===== 151_a_traiter_clients.sql =====
-- 151 (10/12/2026) : « à traiter » du CRM : leads CLIENTS seulement (les candidats du recrutement restent dans l'onglet Recrutement de la saisie).
create or replace function public.a_traiter() returns table (dossier_id uuid, lead_id uuid, numero text, client text, quoi text, texte text, depuis timestamptz)
language plpgsql stable security definer set search_path = public as
$$ begin
  if not (coalesce(auth.role(), '') = 'service_role' or public.is_active() or session_user = 'postgres') then raise exception 'Accès refusé'; end if;
  return query
    select x.dossier_id, null::uuid, x.numero, x.client, x.quoi,
           case x.quoi when 'rg_a_envoyer' then 'Carte grise + attestation reçues : à envoyer à Réseau Glace' else 'Accepté par l’assurance : appeler le client pour fixer l’intervention' end, x.depuis
      from public.saisie_a_relancer() x
    union all
    select distinct on (a.dossier_id) a.dossier_id, null, d.numero, nullif(trim(concat_ws(' ', d.client_prenom, d.client_nom)), ''), 'reseauglace', a.texte, a.created_at
      from public.saisie_alertes a join public.dossiers d on d.id = a.dossier_id
     where a.type = 'suivi' and a.vu_at is null and a.created_at > now() - interval '7 days' and a.texte like '%Réseau Glace%' and d.purged_at is null
    union all
    select null, l.id, null, coalesce(nullif(trim(concat_ws(' ', l.contact_prenom, l.contact_nom)), ''), l.telephone, l.email, l.plaque), 'lead', 'Lead ' || coalesce(l.source, 'pub') || ' pas encore ouvert', l.created_at
      from public.leads l where l.kind = 'client' and l.ouvert_at is null and l.dossier_id is null and not l.do_not_contact and l.statut = 'Nouveau'
    order by 7;
end $$;
revoke all on function public.a_traiter() from public, anon;
grant execute on function public.a_traiter() to authenticated, service_role;
select count(*) from public.a_traiter();


-- ===== 152_documents_devis_fournisseur.sql =====
-- 152 (10/12/2026, demande du propriétaire) : onglet Documents du CRM, deux rubriques claires + lecture par l'IA.
--   « Devis / Facture — Ordre de réparation (Réseau Glace) »          → kind 'devis_reseauglace'
--   « Facture / Bon de livraison fournisseur (VSF, Distri Pare-Brise) » → kind 'facture_fournisseur'
-- Plusieurs fichiers par rubrique. Au clic « Lire avec l'IA » (fonction document-lecture, CRM seulement), la lecture structurée (lignes,
-- montants HT, véhicule de chaque ligne, lignes de CE dossier / des autres dossiers) est rangée dans lecture_ia, pour l'onglet Marge.
-- L'IA lit, l'humain contrôle : la correction d'un rattachement et « J'ai contrôlé » passent par la même fonction.
-- À exécuter dans l'éditeur SQL Supabase. Rejouable.

alter table public.dossier_documents drop constraint if exists dossier_documents_kind_check;
alter table public.dossier_documents add constraint dossier_documents_kind_check check (kind in (
  'cession', 'ordre', 'devis', 'facture', 'attestation_garantie', 'accord', 'preuve_notif', 'rapport_calibrage', 'echange', 'autre',
  'ordre_reparation', 'signe_electroniquement', 'pv_livraison', 'attestation_client', 'carte_grise_client',
  'devis_reseauglace', 'facture_fournisseur'));

alter table public.dossier_documents add column if not exists lecture_ia jsonb;
alter table public.dossier_documents add column if not exists lecture_ia_le timestamptz;
alter table public.dossier_documents drop constraint if exists dossier_documents_lecture_ia_chk;
alter table public.dossier_documents add constraint dossier_documents_lecture_ia_chk
  check (lecture_ia is null or (jsonb_typeof(lecture_ia) = 'object' and pg_column_size(lecture_ia) <= 262144));

-- Écriture de la lecture (pas de droit UPDATE direct sur dossier_documents : seule cette colonne change, par l'équipe interne)
create or replace function public.document_lecture_enregistrer(p_doc uuid, p_lecture jsonb) returns void
language plpgsql security definer set search_path = public as
$$ declare d public.dossier_documents;
begin
  if not public.is_staff() then raise exception 'Accès refusé'; end if;
  select * into d from public.dossier_documents where id = p_doc;
  if not found then raise exception 'Document introuvable'; end if;
  if d.kind not in ('devis_reseauglace', 'facture_fournisseur', 'devis', 'facture') then raise exception 'Ce document ne se lit pas automatiquement'; end if;
  if d.kind = 'facture' and d.numero is not null and not public.is_admin() then raise exception 'Accès refusé'; end if;
  if p_lecture is not null and (jsonb_typeof(p_lecture) <> 'object' or (p_lecture->>'v') is distinct from '1'
      or (p_lecture->>'type') not in ('reseauglace', 'fournisseur') or jsonb_typeof(p_lecture->'lignes') <> 'array') then
    raise exception 'Lecture invalide';
  end if;
  update public.dossier_documents set lecture_ia = p_lecture, lecture_ia_le = case when p_lecture is null then null else now() end where id = p_doc;
  insert into public.audit_log (dossier_id, user_id, action, details)
  values (d.dossier_id, auth.uid(), 'document_lecture',
          jsonb_build_object('document', d.id, 'kind', d.kind, 'verifie', p_lecture ? 'verifie' and jsonb_typeof(p_lecture->'verifie') = 'object'));
end $$;
revoke execute on function public.document_lecture_enregistrer(uuid, jsonb) from public, anon;
grant execute on function public.document_lecture_enregistrer(uuid, jsonb) to authenticated;


-- ===== 153_tarifs_technicien.sql =====
-- 153 (10/12/2026) : grille tarifaire PAR technicien, pour la marge automatique du dossier (demande du propriétaire).
-- Chaque technicien a SON contrat : le coût technicien de l'onglet Marge se remplit tout seul selon le vitrage du dossier
-- (pare-brise, vitre latérale / déflecteur / custode, lunette arrière, toit), l'avis client 5 étoiles si connu, et la colle
-- facturée en plus (ligne distincte, plafonnée par pose). Montants HT nets ; « sans TVA » = technicien en franchise de TVA
-- (EI, « TVA non applicable, art. 293 B du CGI ») : le prix payé est le coût.
-- Un montant vide = non renseigné dans le contrat (à compléter) : l'onglet Marge le signale et prend le coût par défaut.
-- Administrateur seulement (la marge n'est visible que de l'administrateur). Rejouable.
create table if not exists public.tarifs_technicien (
  contact_id uuid primary key references public.contacts(id) on delete cascade,
  pare_brise numeric(7,2),
  pare_brise_avis5 numeric(7,2),          -- pare-brise quand le client laisse un avis 5 étoiles
  vitre_laterale numeric(7,2),            -- vitre latérale, déflecteur, custode
  lunette_arriere numeric(7,2),
  toit numeric(7,2),
  colle_plafond numeric(7,2),             -- colle en supplément selon la quantité, plafond HT par pose
  sans_tva boolean not null default true, -- franchise de TVA (EI) : le prix payé est le coût
  idf_seulement boolean not null default true,  -- hors Île-de-France : prix convenu à part
  note text,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  constraint tarifs_technicien_chk check (
    (pare_brise is null or pare_brise between 0 and 2000) and (pare_brise_avis5 is null or pare_brise_avis5 between 0 and 2000)
    and (vitre_laterale is null or vitre_laterale between 0 and 2000) and (lunette_arriere is null or lunette_arriere between 0 and 2000)
    and (toit is null or toit between 0 and 2000) and (colle_plafond is null or colle_plafond between 0 and 500)
    and length(coalesce(note, '')) <= 1000)
);
alter table public.tarifs_technicien enable row level security;
drop policy if exists tarifs_technicien_admin on public.tarifs_technicien;
create policy tarifs_technicien_admin on public.tarifs_technicien for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Contrat RIDE GLASS (Ulrich DODOU SERI), Annexe 1 : vitre latérale / déflecteur / custode 90 € ; pare-brise 100 € ;
-- pare-brise avec avis client 5 étoiles 110 € ; lunette arrière non renseignée (à compléter) ; hors Île-de-France : prix convenu à part ;
-- colle en supplément selon la quantité, plafond 30 € HT par pose. Colle et consommables fournis par lui (inclus, sauf la colle).
-- « sans TVA » est prérempli à oui (EI) : à confirmer avec sa facture (mention « TVA non applicable, art. 293 B »).
insert into public.tarifs_technicien (contact_id, pare_brise, pare_brise_avis5, vitre_laterale, lunette_arriere, toit, colle_plafond, sans_tva, idf_seulement, note)
select c.id, 100, 110, 90, null, null, 30, true, true,
  'Contrat RIDE GLASS, Annexe 1. Prix nets. Lunette arrière : non renseignée, à compléter. Hors Île-de-France : prix convenu à part. Colle et consommables fournis (inclus, sauf la colle : supplément selon quantité, 30 € HT maximum par pose).'
from public.contacts c where c.id = '6957d770-2383-4fc7-a435-2d8a189b1450'
on conflict (contact_id) do nothing;

select (select count(*) from public.tarifs_technicien) as tarifs_technicien;


-- ===== 154_factures_techniciens.sql =====
-- 154 · 10/12/2026 : FACTURES DES TECHNICIENS (payé / pas payé, décompte, appel à facturation automatique).
-- Demande du propriétaire : « je vais envoyer les factures des techniciens (payées ou non) ». Pour chaque pose terminée par un technicien :
-- le montant dû (contrat), la facture reçue ou non (PDF), payée ou non (date, montant) ; un décompte par technicien au fil de l'eau
-- (dû, facturé, payé, reste à payer, échéance attendue d'après l'art. 10 du contrat).
-- « Appel à facturation » : dès que la pose est terminée ET justifiée dans l'app (toutes les photos, contrat art. 6), le technicien reçoit
-- UNE fois une notification + un e-mail (jamais de SMS) avec le montant attendu ; l'horodatage est gardé ici (appel_at) et sur le dossier
-- (tech_facturation_at, SQL 135, que l'app du technicien affiche « 💶 À facturer »). Envoi par la tâche planifiée de la fonction technicien.
-- Ordre : coller ce fichier, PUIS déployer la fonction technicien, PUIS le site.

-- ===== 1. Réglages (une ligne) =====
-- appel_auto_depuis : seules les poses terminées APRÈS l'application de ce fichier déclenchent l'appel automatique
-- (pas de rafale d'e-mails pour les anciennes poses). montant_defaut : montant dû quand ni prix figé ni grille (marge : 80 € par défaut).
create table if not exists public.tech_factures_reglages (
  id integer primary key default 1 check (id = 1),
  appel_auto boolean not null default true,
  appel_auto_depuis timestamptz not null default now(),
  montant_defaut numeric(7,2) not null default 80 check (montant_defaut between 0 and 2000),
  updated_at timestamptz not null default now()
);
insert into public.tech_factures_reglages (id) values (1) on conflict (id) do nothing;
alter table public.tech_factures_reglages enable row level security;
drop policy if exists tech_factures_reglages_select on public.tech_factures_reglages;
drop policy if exists tech_factures_reglages_update on public.tech_factures_reglages;
create policy tech_factures_reglages_select on public.tech_factures_reglages for select to authenticated using (public.is_staff());
create policy tech_factures_reglages_update on public.tech_factures_reglages for update to authenticated using (public.is_admin()) with check (public.is_admin());
revoke insert, delete on public.tech_factures_reglages from authenticated, anon;

-- ===== 2. Factures reçues des techniciens =====
create table if not exists public.tech_factures (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.contacts(id) on delete restrict,
  numero text check (length(coalesce(numero, '')) <= 60),
  date_emission date not null,
  montant numeric(8,2) not null check (montant between 0 and 100000),
  pdf_path text check (length(coalesce(pdf_path, '')) <= 300),
  pdf_nom text check (length(coalesce(pdf_nom, '')) <= 200),
  payee_le date,
  paye_montant numeric(8,2) check (paye_montant is null or paye_montant between 0 and 100000),
  paiement_note text check (length(coalesce(paiement_note, '')) <= 300),
  note text check (length(coalesce(note, '')) <= 500),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  constraint tech_factures_paiement_chk check ((payee_le is null) = (paye_montant is null))
);
create index if not exists tech_factures_contact_idx on public.tech_factures (contact_id, date_emission desc);
alter table public.tech_factures enable row level security;
drop policy if exists tech_factures_staff on public.tech_factures;
create policy tech_factures_staff on public.tech_factures for all to authenticated using (public.is_staff()) with check (public.is_staff());
revoke all on public.tech_factures from anon;

-- ===== 3. Une ligne par pose (dossier terminé par un technicien) =====
create table if not exists public.tech_poses (
  dossier_id uuid primary key references public.dossiers(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  montant_du numeric(7,2) not null default 0 check (montant_du between 0 and 2000),
  -- colle déclarée sur la facture (ligne distincte, 30 € HT max par pose, contrat art. 8)
  colle numeric(6,2) check (colle is null or colle between 0 and 30),
  -- assureur avec expert : paiement au plus tard 60 jours (art. 10)
  avec_expert boolean not null default false,
  pose_le date,
  payable_at timestamptz,                      -- pose terminée ET justifiée dans l'app (toutes les photos)
  appel_at timestamptz,                        -- appel à facturation envoyé (une seule fois)
  appel_par text check (appel_par is null or appel_par in ('auto', 'bureau')),
  appel_canaux text check (length(coalesce(appel_canaux, '')) <= 60),
  facture_id uuid references public.tech_factures(id) on delete set null,
  note text check (length(coalesce(note, '')) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists tech_poses_contact_idx on public.tech_poses (contact_id, pose_le desc);
create index if not exists tech_poses_facture_idx on public.tech_poses (facture_id) where facture_id is not null;
alter table public.tech_poses enable row level security;
drop policy if exists tech_poses_staff_select on public.tech_poses;
drop policy if exists tech_poses_staff_update on public.tech_poses;
create policy tech_poses_staff_select on public.tech_poses for select to authenticated using (public.is_staff());
create policy tech_poses_staff_update on public.tech_poses for update to authenticated using (public.is_staff()) with check (public.is_staff());
-- les lignes viennent du serveur (déclencheur ci-dessous) ; le bureau corrige le montant, la colle, l'expert, la facture liée, la note
revoke insert, delete, update on public.tech_poses from authenticated, anon;
grant update (montant_du, colle, avec_expert, facture_id, note) on public.tech_poses to authenticated;

create or replace function public.tech_factures_touch() returns trigger language plpgsql as
$$ begin new.updated_at := now(); return new; end $$;
drop trigger if exists tech_factures_touch on public.tech_factures;
create trigger tech_factures_touch before update on public.tech_factures for each row execute function public.tech_factures_touch();
drop trigger if exists tech_poses_touch on public.tech_poses;
create trigger tech_poses_touch before update on public.tech_poses for each row execute function public.tech_factures_touch();

-- Une facture ne peut couvrir que les poses de SON technicien
create or replace function public.tech_poses_facture_chk() returns trigger language plpgsql security definer set search_path = public as
$$ begin
  if new.facture_id is not null and new.facture_id is distinct from old.facture_id
     and not exists (select 1 from public.tech_factures f where f.id = new.facture_id and f.contact_id is not distinct from new.contact_id) then
    raise exception 'Cette facture est celle d’un autre technicien';
  end if;
  return new;
end $$;
drop trigger if exists tech_poses_facture_chk on public.tech_poses;
create trigger tech_poses_facture_chk before update of facture_id on public.tech_poses for each row execute function public.tech_poses_facture_chk();

-- ===== 4. Montant dû selon le contrat =====
-- Prix figé du rendez-vous (prix_partenaire, SQL 47) sinon montant par défaut (réglage ci-dessus).
-- 10/12/2026 : la grille de tarifs par technicien (autre chantier en cours) remplacera ce calcul en redéfinissant CETTE fonction.
create or replace function public.tech_montant_du(p_dossier uuid) returns numeric
language sql stable security definer set search_path = public as
$$ select coalesce((select d.prix_partenaire from public.dossiers d where d.id = p_dossier),
                   (select r.montant_defaut from public.tech_factures_reglages r where r.id = 1), 80)::numeric(7,2) $$;
revoke all on function public.tech_montant_du(uuid) from public, anon;
grant execute on function public.tech_montant_du(uuid) to authenticated, service_role;

-- Crée la ligne de la pose si elle manque (déclencheur, tâche planifiée). Rien si pas de technicien ou pose pas terminée.
create or replace function public.tech_pose_assurer(p_dossier uuid) returns void
language plpgsql security definer set search_path = public as
$$ begin
  insert into public.tech_poses (dossier_id, contact_id, montant_du, pose_le)
  select d.id, d.tech_contact_id, public.tech_montant_du(d.id), coalesce(d.date_intervention::date, (d.tech_done_at at time zone 'Europe/Paris')::date)
    from public.dossiers d where d.id = p_dossier and d.tech_done_at is not null and d.tech_contact_id is not null
  on conflict (dossier_id) do nothing;
end $$;
revoke all on function public.tech_pose_assurer(uuid) from public, anon, authenticated;
grant execute on function public.tech_pose_assurer(uuid) to service_role;

-- Pose terminée → ligne « à facturer ». Réouverture (tech_done_at effacé) → la ligne disparaît si rien n'a encore été envoyé ni facturé.
-- Changement de technicien avant tout appel / facture → la ligne suit.
create or replace function public.dossiers_tech_poses() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.tech_done_at is not null and new.tech_contact_id is not null then
    perform public.tech_pose_assurer(new.id);
    update public.tech_poses set contact_id = new.tech_contact_id, montant_du = public.tech_montant_du(new.id)
     where dossier_id = new.id and contact_id is distinct from new.tech_contact_id and appel_at is null and facture_id is null;
  elsif new.tech_done_at is null and old.tech_done_at is not null then
    delete from public.tech_poses where dossier_id = new.id and appel_at is null and facture_id is null;
  end if;
  return new;
end $$;
drop trigger if exists dossiers_tech_poses on public.dossiers;
create trigger dossiers_tech_poses after update of tech_done_at, tech_contact_id on public.dossiers for each row execute function public.dossiers_tech_poses();

-- ===== 5. Reprise des poses déjà faites (sans envoyer d'appel : l'appel automatique ne vise que les poses après aujourd'hui) =====
insert into public.tech_poses (dossier_id, contact_id, montant_du, pose_le, appel_at, appel_par)
select d.id, d.tech_contact_id, public.tech_montant_du(d.id), coalesce(d.date_intervention::date, (d.tech_done_at at time zone 'Europe/Paris')::date),
       d.tech_facturation_at, case when d.tech_facturation_at is not null then 'bureau' end
  from public.dossiers d
 where d.tech_done_at is not null and d.tech_contact_id is not null and d.purged_at is null
on conflict (dossier_id) do nothing;

-- ===== 6. PDF des factures (privé, bureau seulement) =====
insert into storage.buckets (id, name, public) values ('factures-tech', 'factures-tech', false) on conflict (id) do nothing;
update storage.buckets set file_size_limit = 10485760, allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png'] where id = 'factures-tech';
drop policy if exists factures_tech_select on storage.objects;
drop policy if exists factures_tech_insert on storage.objects;
drop policy if exists factures_tech_delete on storage.objects;
create policy factures_tech_select on storage.objects for select to authenticated using (bucket_id = 'factures-tech' and public.is_staff());
create policy factures_tech_insert on storage.objects for insert to authenticated with check (bucket_id = 'factures-tech' and public.is_staff());
create policy factures_tech_delete on storage.objects for delete to authenticated using (bucket_id = 'factures-tech' and public.is_staff());

-- Vérification
select (select count(*) from public.tech_poses) as poses_reprises, (select appel_auto_depuis from public.tech_factures_reglages where id = 1) as appel_auto_depuis;


-- ===== 155_messages_programmes.sql =====
-- 155 · Messagerie du dossier : parler au technicien OU au calibreur, et messages programmés (10/12/2026). Rejouable. Après 112 et 151.
-- Demande du propriétaire (10/12/2026) : « dans la messagerie, pouvoir parler soit au calibreur, soit au technicien » et « programmer » :
-- écrire maintenant et choisir quand le message part (jour + heure de Paris), par ex. un rappel au technicien la veille ; annulable avant l'envoi.
--
--  1. dossier_messages.envoyer_at : quand le message doit partir (vide = tout de suite). envoye_at : quand il est parti.
--     annule_at / annule_par : annulé avant l'envoi. Un message programmé reste dans le fil du bureau (« ⏰ programmé pour… »),
--     mais le technicien et le calibreur ne le voient qu'une fois parti. À l'envoi, sa date (created_at) devient l'heure d'envoi :
--     il se range à sa place dans le fil, et compte comme « non lu » à ce moment-là.
--  2. Seule l'équipe (bureau : admin, opérateur ; lien de saisie) programme. Pas de vocal programmé. 90 jours au plus.
--  3. L'envoi : messages_programmes_envoyer(), appelée chaque minute par la fonction « technicien » (tâche planifiée de la fonction
--     « rappels »), qui prévient ensuite le destinataire (notification + e-mail ; jamais de SMS, jamais le client).
--  4. Le calibreur écrit depuis son app (/calibreur) : calibreur_message (clé de service), rôle « calibreur_app ».
--  5. Lecture (comptes connectés) : le bureau voit tout ; un technicien ou un calibreur connecté ne voit que ses messages et ceux de l'équipe
--     qui lui sont adressés ET partis. Jamais l'un l'autre. (Les apps /tech et /calibreur filtrent pareil côté serveur.)

alter table public.dossier_messages add column if not exists envoyer_at timestamptz;
alter table public.dossier_messages add column if not exists envoye_at timestamptz;
alter table public.dossier_messages add column if not exists annule_at timestamptz;
alter table public.dossier_messages add column if not exists annule_par text;
create index if not exists dossier_messages_a_envoyer on public.dossier_messages (envoyer_at) where envoyer_at is not null and envoye_at is null and annule_at is null;

-- Auteur imposé par la base : même fonction qu'en 110, plus le calibreur de l'app /calibreur (clé de service, rôle « calibreur_app »)
create or replace function public.dossier_messages_auteur() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  new.body := btrim(new.body);
  new.created_at := now();
  if auth.uid() is null and current_setting('app.saisie_message', true) = '1' then
    new.author_id := null; new.author_nom := 'Lien de saisie'; new.author_role := 'saisie'; new.audio := null; new.appel_id := null;
    return new;
  end if;
  if auth.uid() is null and current_setting('app.ringover_message', true) = '1' then
    new.author_id := null; new.author_nom := 'Ringover'; new.author_role := 'appel';
    new.created_at := coalesce(nullif(current_setting('app.ringover_le', true), '')::timestamptz, now());
    return new;
  end if;
  if auth.uid() is null and current_setting('app.tech_message', true) = '1' then
    new.author_id := null; new.author_nom := coalesce(nullif(current_setting('app.tech_nom', true), ''), 'Technicien');
    new.author_role := 'technicien_app'; new.audio := null; new.appel_id := null; new.pour := null;
    return new;
  end if;
  if auth.uid() is null and current_setting('app.calibreur_message', true) = '1' then
    new.author_id := null; new.author_nom := coalesce(nullif(current_setting('app.calibreur_nom', true), ''), 'Calibreur');
    new.author_role := 'calibreur_app'; new.audio := null; new.appel_id := null; new.pour := null;
    return new;
  end if;
  if auth.uid() is null and current_setting('app.reseauglace_message', true) = '1' then
    new.author_id := null; new.author_nom := coalesce(nullif(current_setting('app.reseauglace_nom', true), ''), '🤖 Réseau Glace');
    new.author_role := 'reseauglace'; new.audio := null; new.appel_id := null;
    new.created_at := coalesce(nullif(current_setting('app.reseauglace_le', true), '')::timestamptz, now());
    return new;
  end if;
  new.author_id := auth.uid(); new.audio := null; new.appel_id := null;
  select coalesce(nullif(btrim(p.nom), ''), 'Équipe'), p.role into new.author_nom, new.author_role from public.profiles p where p.id = auth.uid();
  return new;
end $$;

-- Programmation contrôlée par la base (déclencheur nommé pour passer APRÈS dossier_messages_auteur : ordre alphabétique)
create or replace function public.dossier_messages_programme() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  new.envoye_at := null; new.annule_at := null; new.annule_par := null;
  if new.envoyer_at is null then return new; end if;
  -- seule l'équipe programme ; pas de vocal programmé ; moins d'une minute d'avance = tout de suite
  if coalesce(new.author_role, '') not in ('admin', 'operateur', 'saisie') or new.vocal is not null or new.envoyer_at <= now() + interval '1 minute' then
    new.envoyer_at := null; return new;
  end if;
  if new.envoyer_at > now() + interval '90 days' then raise exception 'Date d’envoi trop lointaine (90 jours au plus).'; end if;
  return new;
end $$;
revoke all on function public.dossier_messages_programme() from public, anon, authenticated;
drop trigger if exists dossier_messages_programme on public.dossier_messages;
create trigger dossier_messages_programme before insert on public.dossier_messages for each row execute function public.dossier_messages_programme();

-- Lien de saisie : même fonction, avec l'heure d'envoi (vide = tout de suite). L'ancienne (3 paramètres) reste pour les anciens appels.
create or replace function public.saisie_message(p_dossier uuid, p_body text, p_pour text, p_envoyer_at timestamptz) returns bigint
language plpgsql security definer set search_path = public as
$$ declare v bigint;
begin
  perform set_config('app.saisie_message', '1', true);
  insert into public.dossier_messages (dossier_id, body, pour, envoyer_at)
  values (p_dossier, p_body, case when p_pour in ('equipe', 'technicien', 'calibreur', 'tous') then p_pour end, p_envoyer_at)
  returning id into v;
  perform set_config('app.saisie_message', '', true);
  return v;
end $$;
revoke all on function public.saisie_message(uuid, text, text, timestamptz) from public, anon, authenticated;
do $g$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.saisie_message(uuid, text, text, timestamptz) to service_role; end if; end $g$;

-- Le calibreur écrit depuis son app (fonction « technicien », clé de service) : auteur imposé
create or replace function public.calibreur_message(p_dossier uuid, p_body text, p_nom text) returns void
language plpgsql security definer set search_path = public as
$$ begin
  perform set_config('app.calibreur_message', '1', true);
  perform set_config('app.calibreur_nom', left(coalesce(p_nom, ''), 80), true);
  insert into public.dossier_messages (dossier_id, body) values (p_dossier, p_body);
  perform set_config('app.calibreur_message', '', true);
end $$;
revoke all on function public.calibreur_message(uuid, text, text) from public, anon, authenticated;
do $g$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.calibreur_message(uuid, text, text) to service_role; end if; end $g$;

-- Annuler un message programmé avant son envoi : le bureau (n'importe lequel)…
create or replace function public.annuler_message_programme(p_id bigint) returns boolean
language plpgsql security definer set search_path = public as
$$ declare n int;
begin
  if not (public.is_active() and public.is_staff()) then raise exception 'Réservé au bureau.'; end if;
  update public.dossier_messages
     set annule_at = now(), annule_par = coalesce((select nullif(btrim(nom), '') from public.profiles where id = auth.uid()), 'Bureau')
   where id = p_id and envoyer_at is not null and envoye_at is null and annule_at is null;
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke all on function public.annuler_message_programme(bigint) from public, anon;
grant execute on function public.annuler_message_programme(bigint) to authenticated;

-- … et le lien de saisie (clé de service), pour un message de CE dossier
create or replace function public.saisie_annuler_message(p_dossier uuid, p_id bigint) returns boolean
language plpgsql security definer set search_path = public as
$$ declare n int;
begin
  update public.dossier_messages set annule_at = now(), annule_par = 'Saisie'
   where id = p_id and dossier_id = p_dossier and envoyer_at is not null and envoye_at is null and annule_at is null;
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke all on function public.saisie_annuler_message(uuid, bigint) from public, anon, authenticated;
do $g$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.saisie_annuler_message(uuid, bigint) to service_role; end if; end $g$;

-- Envoi des messages arrivés à l'heure (chaque minute, fonction « technicien ») : une seule fois chacun (verrou, skip locked).
-- La date du message devient l'heure d'envoi. Retourne ce qu'il faut pour prévenir le destinataire.
create or replace function public.messages_programmes_envoyer(p_limit integer default 50) returns table (id bigint, dossier_id uuid, pour text, created_at timestamptz)
language sql security definer set search_path = public as
$$ update public.dossier_messages m set envoye_at = now(), created_at = now()
    where m.id in (select x.id from public.dossier_messages x
                    where x.envoyer_at is not null and x.envoyer_at <= now() and x.envoye_at is null and x.annule_at is null
                    order by x.envoyer_at limit greatest(1, least(coalesce(p_limit, 50), 200)) for update skip locked)
   returning m.id, m.dossier_id, m.pour, m.created_at $$;
revoke all on function public.messages_programmes_envoyer(integer) from public, anon, authenticated;
do $g$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.messages_programmes_envoyer(integer) to service_role; end if; end $g$;

-- Notification du bureau (91) : un message programmé ne compte qu'à son envoi (pas à l'écriture)
create or replace function public.evt_message() returns trigger language plpgsql security definer set search_path = public as
$$ begin
  if new.envoyer_at is not null and new.envoye_at is null then return new; end if;
  perform public.dossier_evenement(new.dossier_id, case when new.author_role = 'appel' then 'appel' else 'message' end, coalesce(new.author_nom, 'Équipe'), new.body);
  return new;
end $$;
revoke all on function public.evt_message() from public, anon, authenticated;

-- À l'envoi d'un message programmé : notification du bureau (comme un message neuf) et la web app /saisie relit le fil (temps réel, 80)
create or replace function public.dossier_messages_envoye() returns trigger language plpgsql security definer set search_path = public as
$$ declare c text;
begin
  if old.envoye_at is null and new.envoye_at is not null and new.annule_at is null then
    perform public.dossier_evenement(new.dossier_id, 'message', coalesce(new.author_nom, 'Équipe'), '⏰ ' || new.body);
    select canal into c from public.saisie_reglage where id;
    begin perform realtime.send(jsonb_build_object('dossier_id', new.dossier_id), 'message', 'saisie-' || c, false); exception when others then null; end;
  end if;
  return new;
end $$;
revoke all on function public.dossier_messages_envoye() from public, anon, authenticated;
drop trigger if exists dossier_messages_envoye on public.dossier_messages;
create trigger dossier_messages_envoye after update of envoye_at on public.dossier_messages for each row execute function public.dossier_messages_envoye();

-- Non lus (79) : un message programmé pas encore parti, ou annulé, ne compte pas
create or replace function public.messages_non_lus() returns table (dossier_id uuid, n integer, dernier timestamptz)
language sql stable security invoker set search_path = public as
$$ select m.dossier_id, count(*)::int, max(m.created_at)
     from public.dossier_messages m
     left join public.dossier_messages_lus l on l.dossier_id = m.dossier_id and l.user_id = auth.uid()
    where m.author_id is distinct from auth.uid() and (l.lu_at is null or m.created_at > l.lu_at)
      and m.annule_at is null and (m.envoyer_at is null or m.envoye_at is not null)
    group by m.dossier_id $$;
revoke execute on function public.messages_non_lus() from public, anon;
grant execute on function public.messages_non_lus() to authenticated;

-- Rôle de la personne connectée (lecture des messages par un technicien ou un calibreur connecté)
create or replace function public.mon_role() returns text
language sql stable security definer set search_path = public as
$$ select role::text from public.profiles where id = auth.uid() $$;
revoke all on function public.mon_role() from public, anon;
grant execute on function public.mon_role() to authenticated;

-- Lecture (73) resserrée : le bureau voit tout ; technicien / calibreur connectés : leurs messages + ceux de l'équipe qui leur sont adressés et partis
drop policy if exists dossier_messages_select on public.dossier_messages;
create policy dossier_messages_select on public.dossier_messages for select to authenticated
  using (public.is_active() and (public.can_access_dossier(dossier_id) or public.can_calibrate(dossier_id))
         and (public.is_staff()
              or author_id = auth.uid()
              or (author_role in ('admin', 'operateur', 'saisie') and annule_at is null and (envoyer_at is null or envoye_at is not null)
                  and (pour = 'tous' or pour = case public.mon_role() when 'technicien' then 'technicien' when 'calibreur' then 'calibreur' end))));


-- ===== 156_corrections_audit.sql =====
-- 156 · Corrections de l'audit du 10/12/2026 (bugs confirmés). Rejouable. Après 155_messages_programmes.sql.
-- À coller AVANT de déployer les fonctions « technicien », « saisie-dossier », « push-notify », « rappels » (LeadGold) et le site :
-- le code marche aussi sans (repli prévu), mais les protections ci-dessous n'existent qu'une fois ce fichier appliqué.
--
--  1. « Confirmer » un rendez-vous du moteur devient atomique (rdv_creneau_reserver, verrou sur le dossier) : deux clics en même temps
--     (CRM + saisie, ou requête renvoyée) ne confirment plus deux créneaux et n'envoient plus deux fois les messages.
--  2. dossier_messages.dest_prevenu_at : un message de l'équipe au technicien / calibreur écrit hors ligne (ou programmé puis rejoué après
--     son heure) est rattrapé par la tâche de chaque minute : le destinataire est prévenu (notification + e-mail), une seule fois.
--  3. leads_lg_ids : chaque demande LeadGold n'est traitée qu'une fois (deux demandes du même téléphone ne bouclent plus toutes les 10 s).
--  4. Réimport Réseau Glace : un e-mail ancien (daté de plus de 30 min) posté dans la messagerie ne déclenche plus de notification.
--  5. Montant dû au technicien (factures, appel à facturation) = SA grille (SQL 153), même règle que l'onglet Marge :
--     contrat selon le vitrage, sinon prix figé, sinon défaut. Plus exécutable par les comptes connectés (fonction interne).
--  6. Page Stats : les anciennes marges (acquisition déduite avant le 10/12) sont remises sans acquisition, comme le tableau de marge.
--  7. a_traiter() et crm_lead_etat() réservés au bureau (un compte technicien / calibreur ne lit plus ni ne classe les leads).
--  8. Dossier passé en « Annulé » : la mission du calibreur est annulée et les créneaux du moteur encore ouverts aussi
--     (le calibreur ne le voit plus, ne reçoit plus « Rapport de calibrage », personne ne confirme un rendez-vous annulé).

-- ===== 1. Réservation atomique du créneau confirmé =====
-- Verrou sur le DOSSIER d'abord (jamais d'interblocage), puis le créneau est relu : un second appel attend le premier, voit son créneau
-- déjà confirmé ou écarté, et renvoie false (409 côté fonction). Confirme ce créneau et écarte les autres créneaux ouverts du dossier.
create or replace function public.rdv_creneau_reserver(p_creneau uuid, p_par text, p_le timestamptz) returns boolean
language plpgsql security definer set search_path = public as
$$ declare v_dossier uuid; n int;
begin
  select dossier_id into v_dossier from public.rdv_creneaux where id = p_creneau;
  if v_dossier is null then return false; end if;
  perform 1 from public.dossiers where id = v_dossier for update;
  update public.rdv_creneaux set confirme_at = p_le, confirme_par = left(coalesce(p_par, 'Bureau'), 40)
   where id = p_creneau and annule_at is null and confirme_at is null;
  get diagnostics n = row_count;
  if n = 0 then return false; end if;
  update public.rdv_creneaux set annule_at = p_le
   where dossier_id = v_dossier and id <> p_creneau and annule_at is null and confirme_at is null;
  return true;
end $$;
revoke all on function public.rdv_creneau_reserver(uuid, text, timestamptz) from public, anon, authenticated;
do $g$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.rdv_creneau_reserver(uuid, text, timestamptz) to service_role; end if; end $g$;

-- ===== 2. Destinataire prévenu (messages au technicien / calibreur) =====
alter table public.dossier_messages add column if not exists dest_prevenu_at timestamptz;
-- tout l'existant est considéré comme prévenu (jamais de rafale de vieux messages à l'application de ce fichier)
update public.dossier_messages set dest_prevenu_at = coalesce(envoye_at, created_at) where dest_prevenu_at is null;
create index if not exists dossier_messages_a_prevenir on public.dossier_messages (created_at)
  where dest_prevenu_at is null and envoyer_at is null and annule_at is null and pour in ('technicien', 'calibreur', 'tous');

-- ===== 3. Demandes LeadGold déjà traitées =====
create table if not exists public.leads_lg_ids (
  id text primary key check (length(id) between 4 and 100),
  recu_at timestamptz not null default now()
);
alter table public.leads_lg_ids enable row level security;
revoke all on public.leads_lg_ids from public, anon, authenticated;
insert into public.leads_lg_ids (id) select distinct external_id from public.leads where external_id like 'lg:%' on conflict (id) do nothing;

-- ===== 4. Notification d'un message : pas pour un e-mail Réseau Glace ancien (réimport) =====
-- Même fonction qu'en 155, plus : un message Réseau Glace daté de plus de 30 min (réimport des e-mails manqués) ne notifie personne.
create or replace function public.evt_message() returns trigger language plpgsql security definer set search_path = public as
$$ begin
  if new.envoyer_at is not null and new.envoye_at is null then return new; end if;
  if new.author_role = 'reseauglace' and new.created_at < now() - interval '30 minutes' then return new; end if;
  perform public.dossier_evenement(new.dossier_id, case when new.author_role = 'appel' then 'appel' else 'message' end, coalesce(new.author_nom, 'Équipe'), new.body);
  return new;
end $$;
revoke all on function public.evt_message() from public, anon, authenticated;

-- ===== 5. Montant dû au technicien selon SA grille =====
-- Catégorie du vitrage : même règle que l'onglet Marge (src/marge/tarif-technicien.ts, categorieDossier), en SQL :
-- le premier vitrage coché à la saisie ; si la colonne « vitrage » a été changée ensuite dans le CRM, elle l'emporte ;
-- sinon la colonne ; sinon le pare-brise. Phare / rétroviseur seuls = « autre » (pas de prix au contrat).
create or replace function public.categorie_pose_dossier(p_vitrage text, p_elements text[]) returns text
language sql immutable set search_path = public as
$$ with el as (
     select lower(regexp_replace(e, '\s*-\s*\[(gauche|droite)\]\s*$', '', 'i')) as b, o
       from unnest(coalesce(p_elements, '{}'::text[])) with ordinality as t(e, o)),
   ce as (
     select case
              when b = 'pare-brise' then 'pare_brise'
              when b like 'lunette arrière%' or b like '%chargement arrière%' then 'lunette'
              when b ~ '(pavillon|toit|lamelle)' then 'toit'
              when b ~ '(custode|triangulaire|porte latérale|panneau latéral)' then 'laterale'
            end as c,
            (b ~ '(rétroviseur|phare|clignotant|feu)') as autre, o
       from el),
   v as (
     select case when p_vitrage = 'pare_brise' then 'pare_brise' when p_vitrage = 'lunette_arriere' then 'lunette' when p_vitrage = 'toit' then 'toit'
                 when p_vitrage like 'vitre%' then 'laterale' end as c),
   e1 as (select c from ce where c is not null order by o limit 1)
 select case
          when (select c from e1) is not null and (select c from v) is not null and (select c from e1) <> (select c from v)
               and (select c from e1) in ('pare_brise', 'lunette', 'laterale') then (select c from v)
          when (select c from e1) is not null then (select c from e1)
          when (select c from v) is not null then (select c from v)
          when exists (select 1 from ce where autre) then 'autre'
          else 'pare_brise'
        end $$;
revoke all on function public.categorie_pose_dossier(text, text[]) from public, anon;

-- Ordre (identique à coutTechnicien de l'onglet Marge) : prix du CONTRAT du technicien pour la catégorie (tarifs_technicien, SQL 153),
-- sinon le prix figé du rendez-vous (prix_partenaire, SQL 47), sinon le montant par défaut (réglage), sinon 80 €.
-- L'avis 5 étoiles n'est pas connu ici : le bureau corrige le montant dû à la main s'il y a droit (110 € pour RIDE GLASS).
create or replace function public.tech_montant_du(p_dossier uuid) returns numeric
language sql stable security definer set search_path = public as
$$ select coalesce(
     (select case public.categorie_pose_dossier(d.vitrage, d.elements_endommages)
               when 'pare_brise' then t.pare_brise when 'laterale' then t.vitre_laterale when 'lunette' then t.lunette_arriere when 'toit' then t.toit end
        from public.dossiers d join public.tarifs_technicien t on t.contact_id = d.tech_contact_id
       where d.id = p_dossier),
     (select d.prix_partenaire from public.dossiers d where d.id = p_dossier),
     (select r.montant_defaut from public.tech_factures_reglages r where r.id = 1),
     80)::numeric(7,2) $$;
-- fonction interne (déclencheurs, tâche planifiée) : plus exécutable par un compte connecté (elle lisait le prix de n'importe quel dossier)
revoke all on function public.tech_montant_du(uuid) from public, anon, authenticated;
do $g$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.tech_montant_du(uuid) to service_role; end if; end $g$;

-- Poses pas encore appelées ni facturées, dont le montant n'a pas été corrigé à la main (= encore l'ancien calcul) : remises à la grille
update public.tech_poses p
   set montant_du = public.tech_montant_du(p.dossier_id)
  from public.dossiers d
 where d.id = p.dossier_id and p.appel_at is null and p.facture_id is null
   and p.montant_du = coalesce(d.prix_partenaire, (select r.montant_defaut from public.tech_factures_reglages r where r.id = 1), 80)
   and p.montant_du is distinct from public.tech_montant_du(p.dossier_id);

-- ===== 6. Page Stats : marges sans acquisition =====
-- Avant le 10/12/2026, le coût d'acquisition (lead) était compté dans la marge enregistrée ; depuis, non. On le rajoute
-- (lignes[0].resume.lead, comme margeSansAcquisition du tableau de marge) pour comparer ce qui est comparable.
create or replace function public.marge_lead(p_lignes jsonb) returns numeric
language plpgsql immutable set search_path = public as
$$ begin
  return coalesce(nullif(p_lignes -> 0 -> 'resume' ->> 'lead', '')::numeric, 0);
exception when others then return 0;
end $$;
revoke all on function public.marge_lead(jsonb) from public, anon;

create or replace function public.stats_marges() returns table (dossiers int, ca numeric, couts numeric, benefice numeric, benefice_moyen numeric, mois jsonb)
language plpgsql stable security definer set search_path = public as
$$ begin
  if not public.is_admin() then raise exception 'Accès refusé'; end if;
  return query
  select count(*)::int, coalesce(sum(m.ca), 0), coalesce(sum(m.couts - public.marge_lead(m.lignes)), 0), coalesce(sum(m.benefice + public.marge_lead(m.lignes)), 0),
         coalesce(round(avg(m.benefice + public.marge_lead(m.lignes)), 2), 0),
         coalesce((select jsonb_agg(x order by x->>'mois') from (
            select jsonb_build_object('mois', to_char(date_trunc('month', d2.created_at), 'YYYY-MM'), 'ca', sum(m2.ca), 'benefice', sum(m2.benefice + public.marge_lead(m2.lignes)), 'n', count(*)) x
              from public.dossier_marges m2 join public.dossiers d2 on d2.id = m2.dossier_id
             where d2.purged_at is null and d2.created_at > now() - interval '12 months'
             group by date_trunc('month', d2.created_at)) t), '[]'::jsonb)
    from public.dossier_marges m join public.dossiers d on d.id = m.dossier_id
   where d.purged_at is null and d.statut <> 'Annulé';
end $$;
revoke all on function public.stats_marges() from public, anon;
grant execute on function public.stats_marges() to authenticated;

-- ===== 7. Leads : bureau seulement =====
create or replace function public.a_traiter() returns table (dossier_id uuid, lead_id uuid, numero text, client text, quoi text, texte text, depuis timestamptz)
language plpgsql stable security definer set search_path = public as
$$ begin
  -- 10/12/2026 (audit) : is_staff() en plus (avant : tout compte actif, technicien ou calibreur compris, lisait les leads)
  if not (coalesce(auth.role(), '') = 'service_role' or (public.is_active() and public.is_staff()) or session_user = 'postgres') then raise exception 'Accès refusé'; end if;
  return query
    select x.dossier_id, null::uuid, x.numero, x.client, x.quoi,
           case x.quoi when 'rg_a_envoyer' then 'Carte grise + attestation reçues : à envoyer à Réseau Glace' else 'Accepté par l’assurance : appeler le client pour fixer l’intervention' end, x.depuis
      from public.saisie_a_relancer() x
    union all
    select distinct on (a.dossier_id) a.dossier_id, null, d.numero, nullif(trim(concat_ws(' ', d.client_prenom, d.client_nom)), ''), 'reseauglace', a.texte, a.created_at
      from public.saisie_alertes a join public.dossiers d on d.id = a.dossier_id
     where a.type = 'suivi' and a.vu_at is null and a.created_at > now() - interval '7 days' and a.texte like '%Réseau Glace%' and d.purged_at is null
    union all
    select null, l.id, null, coalesce(nullif(trim(concat_ws(' ', l.contact_prenom, l.contact_nom)), ''), l.telephone, l.email, l.plaque), 'lead', 'Lead ' || coalesce(l.source, 'pub') || ' pas encore ouvert', l.created_at
      from public.leads l where l.kind = 'client' and l.ouvert_at is null and l.dossier_id is null and not l.do_not_contact and l.statut = 'Nouveau'
    order by 7;
end $$;
revoke all on function public.a_traiter() from public, anon;
grant execute on function public.a_traiter() to authenticated, service_role;

create or replace function public.crm_lead_etat(p_id uuid, p_etat text, p_appel boolean default false) returns boolean language plpgsql security definer set search_path to 'public' as $function$ begin
  -- 10/12/2026 (audit) : bureau seulement (avant : tout compte actif pouvait classer un lead « pas intéressé »)
  if not (public.is_active() and public.is_staff()) then raise exception 'Accès refusé'; end if;
  if p_etat is not null and p_etat not in ('nouveau', 'appele', 'nrp1', 'nrp2', 'nrp3', 'nrp4', 'nrp5', 'rappeler', 'reflechit', 'pas_assure', 'deja_fait', 'hors_zone', 'faux_numero', 'pas_interesse') then raise exception 'Statut inconnu'; end if;
  update leads set etat = coalesce(p_etat, case when p_appel and etat = 'nouveau' then 'appele' else etat end), ouvert_at = coalesce(ouvert_at, now()),
    next_callback_at = case when p_etat is not null and p_etat <> 'rappeler' then null else next_callback_at end,
    call_count = call_count + case when p_appel then 1 else 0 end, last_call_at = case when p_appel then now() else last_call_at end
   where id = p_id and kind = 'client';
  return found;
end $function$;

-- ===== 8. Dossier annulé : calibrage et créneaux du moteur annulés =====
create or replace function public.dossiers_annule_terrain() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.statut = 'Annulé' and old.statut is distinct from 'Annulé' then
    update public.cal_missions set annule_at = now() where dossier_id = new.id and annule_at is null;
    update public.rdv_creneaux set annule_at = now() where dossier_id = new.id and annule_at is null and confirme_at is null;
  end if;
  return new;
end $$;
revoke all on function public.dossiers_annule_terrain() from public, anon, authenticated;
drop trigger if exists dossiers_annule_terrain on public.dossiers;
create trigger dossiers_annule_terrain after update of statut on public.dossiers for each row execute function public.dossiers_annule_terrain();

select (select count(*) from public.leads_lg_ids) as leadgold_ids,
       (select count(*) from public.dossier_messages where dest_prevenu_at is null) as messages_a_prevenir;


-- ===== 157_calibreur_whatsapp_tampon.sql =====
-- 157 (15/12/2026) : le calibreur ne veut plus de l'app pour les rendez-vous (appel du 15/12).
--  • Les créneaux lui sont proposés par WhatsApp (texte prêt depuis la saisie ou le CRM) ; sa réponse est saisie à la main.
--  • Un tampon entre la fin de la pose et l'arrivée du calibreur (20 min par défaut) : les deux ne se chevauchent plus.
-- À coller AVANT de déployer les fonctions « technicien » et « saisie-dossier ».
alter table public.rdv_moteur_reglages add column if not exists tampon_calib_min integer not null default 20 check (tampon_calib_min between 0 and 60);
alter table public.rdv_moteur_reglages add column if not exists calib_whatsapp boolean not null default true;

-- avant : le calibrage commençait exactement à la fin de la pose ; maintenant : entre la fin de la pose et 60 min après
alter table public.rdv_creneaux drop constraint if exists rdv_creneaux_colle;
alter table public.rdv_creneaux add constraint rdv_creneaux_colle check (
  (not calibrage and debut_calib is null)
  or (calibrage and debut_calib >= debut_pose + make_interval(mins => duree_pose_min)
               and debut_calib <= debut_pose + make_interval(mins => duree_pose_min + 60)));

select tampon_calib_min, calib_whatsapp from public.rdv_moteur_reglages;


-- ===== 158_cession_plaque_cadeau_factures.sql =====
-- 158 (15/12/2026, demandes du propriétaire)
-- 1. Cession de créance : la réponse « signée ? » est commune au CRM et à la saisie (avant : gardée sur l'appareil).
-- 2. Alerte plaque : carte grise et attestation d'assurance ne portent pas la même plaque → signalé sur le dossier (jamais bloquant).
-- 3. Cadeau du client : réglé (chèque cadeau / virement payé) ou envoyé (cadeau physique), par qui ; usage interne seulement.
-- 4. Facture du technicien : lecture par l'IA (numéro, total), pour la référence du virement.
-- 5. Notification au technicien quand sa facture est payée : une seule fois par facture.

alter table public.dossiers add column if not exists cession_signee boolean;
alter table public.dossiers add column if not exists cession_signee_at timestamptz;
alter table public.dossiers add column if not exists cession_signee_par text;

alter table public.dossiers add column if not exists alerte_plaque text;
alter table public.dossiers add column if not exists alerte_plaque_at timestamptz;

-- cadeau_remis_at existe depuis la 134 (jamais utilisée) : elle devient « réglé / envoyé »
alter table public.dossiers add column if not exists cadeau_remis_par text;

alter table public.tech_factures add column if not exists lecture_ia jsonb;
alter table public.tech_factures add column if not exists lecture_ia_le timestamptz;
alter table public.tech_factures add column if not exists payee_prevenu_at timestamptz;

-- Les deux dossiers repérés au contrôle du 15/12/2026
update public.dossiers set alerte_plaque = 'Attestation d’assurance au nom d’un autre véhicule (GE-006-TN) : la carte grise porte CL-819-GN.', alerte_plaque_at = now()
  where numero = 'D-26-0053' and alerte_plaque is null;
update public.dossiers set alerte_plaque = 'Une attestation porte une autre plaque (FF-562-LB) et la carte grise est illisible : redemandez une carte grise lisible.', alerte_plaque_at = now()
  where numero = 'D-26-0087' and alerte_plaque is null;

-- 6. Onglet « Historique » du dossier (à côté de Marge) : les événements du dossier (boutons, technicien, calibrage, messages, appels…)
--    sont lisibles par le super administrateur, en lecture seule.
drop policy if exists dossier_changements_lecture_admin on public.dossier_changements;
create policy dossier_changements_lecture_admin on public.dossier_changements for select to authenticated using (public.is_admin());

-- 7. Cession de créance : chaque réponse (saisie ou CRM) part dans la cloche du bureau et dans l'Historique.
--    « Non, pas encore » : rappel de la faire signer AVANT de fixer le rendez-vous (pour ne pas être surpris au téléphone).
alter table public.dossier_changements drop constraint if exists dossier_changements_quoi_check;
alter table public.dossier_changements add constraint dossier_changements_quoi_check check (quoi in
  ('etape','statut','creation','rdv','technicien','declaration','photo','document','message','appel','lien_envoye','lien_ouvert',
   'whatsapp','rappel','creneaux','photo_tech','tech_envoye','calibrage','pose','cadeau','cession'));
create or replace function public.cession_noter() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.cession_signee is distinct from old.cession_signee then
    perform public.dossier_evenement(new.id, 'cession', coalesce(new.cession_signee_par, 'Bureau'),
      case when new.cession_signee then '✍️ Cession de créance signée : le rendez-vous peut être pris'
           when new.cession_signee = false then '⚠️ Cession de créance PAS signée : la faire signer au client avant de fixer le rendez-vous'
           else 'Cession de créance : réponse effacée' end);
  end if;
  return new;
end $$;
drop trigger if exists cession_noter on public.dossiers;
create trigger cession_noter after update of cession_signee on public.dossiers for each row execute function public.cession_noter();


-- ===== 159_phase_defauts.sql =====
-- 159 (15/12/2026) : défauts DÉJÀ présents sur le véhicule, photographiés par le technicien avant la pose (app /tech).
-- • Nouvelle phase « defauts » des photos du technicien : facultative (0 à 6 photos), horodatée comme la pose,
--   jamais exigée pour terminer la pose ni pour l'appel à facturation.
-- • Note facultative du technicien sur ces défauts (300 caractères au plus).
-- Sans ce SQL, l'app affiche l'étape mais l'envoi d'une photo de défaut est refusé avec un message clair (rien d'autre ne change).
alter table public.tech_photos drop constraint if exists tech_photos_phase_check;
alter table public.tech_photos add constraint tech_photos_phase_check
  check (phase in ('constat_impact', 'constat_compteur', 'constat_plaque', 'avant', 'repere_trace', 'pendant', 'repere_pose', 'apres', 'pieces', 'defauts'));

alter table public.tech_photos add column if not exists note text;
do $$ begin
  alter table public.tech_photos add constraint tech_photos_note_len check (note is null or length(note) <= 300);
exception when duplicate_object then null; end $$;

select phase, count(*) from public.tech_photos group by phase order by phase;


-- ===== 160_cession_non_recontacter.sql =====
-- 160 (15/12/2026, propriétaire) : une cession « pas encore signée » ne bloque plus le rendez-vous. On propose les créneaux
-- quand même et le client est recontacté pour la signer. Texte de la notification du bureau mis à jour (déclencheur du SQL 158).
create or replace function public.cession_noter() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.cession_signee is distinct from old.cession_signee then
    perform public.dossier_evenement(new.id, 'cession', coalesce(new.cession_signee_par, 'Bureau'),
      case when new.cession_signee then '✍️ Cession de créance signée'
           when new.cession_signee = false then '⚠️ Cession de créance pas encore signée : recontacter le client pour la faire signer'
           else 'Cession de créance : réponse effacée' end);
  end if;
  return new;
end $$;


-- ===== 161_etape_termine_paye.sql =====
-- 161 (16/12/2026, propriétaire) : dernière étape « Terminé · payé » = l'assurance nous a payés (encaissé).
-- Le paiement du technicien et du calibreur se suit à part (facturation technicien) : cette étape ne les touche pas.
-- Miroir de supabase/functions/_shared/etapes.ts.
alter table public.dossiers drop constraint if exists dossiers_etape_bureau_check;
alter table public.dossiers add constraint dossiers_etape_bureau_check check (etape_bureau in
  ('nouveau','attente_documents','attente_verif_rg','chez_rg','complement','acceptation','signature','intervention',
   'intervention_planifiee','intervention_en_cours','intervention_terminee','attente_facturation','termine_paye'));

-- Étapes automatiques (SQL 136) : un dossier « Terminé · payé » n'est jamais ramené en arrière
create or replace function public.etapes_auto_garde() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if old.etape_bureau = 'termine_paye' and new.etape_bureau in ('intervention_en_cours', 'intervention_terminee', 'attente_facturation')
     and current_query() ilike '%etapes_auto%' then   -- seulement la tâche automatique ; un changement à la main (CRM, saisie) passe
    new.etape_bureau := old.etape_bureau;
  end if;
  return new;
end $$;
revoke all on function public.etapes_auto_garde() from public, anon, authenticated;
drop trigger if exists etapes_auto_garde on public.dossiers;
create trigger etapes_auto_garde before update of etape_bureau on public.dossiers for each row execute function public.etapes_auto_garde();

-- Une pose compte aussi quand le bureau met directement « Terminé · payé » (SQL 140)
create or replace function public.pose_detectee() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.acquis_at is null and new.merci_envoye_at is null and new.purged_at is null and new.statut is distinct from 'Annulé'
     and (new.tech_done_at is not null or new.statut in ('Posé', 'Facturé', 'Payé')
          or new.etape_bureau in ('intervention_terminee', 'attente_facturation', 'termine_paye')) then
    new.acquis_at := now();
    new.merci_a_envoyer := true;
    begin
      perform public.dossier_evenement(new.id, 'pose', null, 'Pose terminée : pensez à envoyer le remerciement au client (bouton « Envoyer le remerciement »)', false);
    exception when others then null; end;
  end if;
  return new;
end $$;


-- ===== 162_verif_bdg.sql =====
-- 162 (16/12/2026, propriétaire) : « Vérif BDG » (vérification bris de glace par Réseau Glace / l'assurance), 3 boutons au CRM :
--   ok       🟢 Vérif BDG OK : les travaux peuvent commencer (on le dit au téléprospecteur)
--   attente  🟠 Vérif BDG en attente : ne pas commencer les travaux
--   refuse   🔴 BDG refusé : le client n'est pas assuré bris de glace
-- Chaque changement part dans la cloche (CRM et saisie) et l'Historique.
alter table public.dossiers add column if not exists verif_bdg text check (verif_bdg in ('ok', 'attente', 'refuse'));
alter table public.dossiers add column if not exists verif_bdg_at timestamptz;

alter table public.dossier_changements drop constraint if exists dossier_changements_quoi_check;
alter table public.dossier_changements add constraint dossier_changements_quoi_check check (quoi in
  ('etape','statut','creation','rdv','technicien','declaration','photo','document','message','appel','lien_envoye','lien_ouvert',
   'whatsapp','rappel','creneaux','photo_tech','tech_envoye','calibrage','pose','cadeau','cession','verif_bdg'));

create or replace function public.verif_bdg_noter() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.verif_bdg is distinct from old.verif_bdg then
    new.verif_bdg_at := now();
    perform public.dossier_evenement(new.id, 'verif_bdg', old.verif_bdg,
      case new.verif_bdg when 'ok' then '🟢 Vérif BDG OK : les travaux peuvent commencer'
                         when 'attente' then '🟠 Vérif BDG en attente : ne pas commencer les travaux'
                         when 'refuse' then '🔴 Bris de glace refusé : le client n’est pas assuré'
                         else 'Vérif BDG effacée' end);
  end if;
  return new;
end $$;
revoke all on function public.verif_bdg_noter() from public, anon, authenticated;
drop trigger if exists verif_bdg_noter on public.dossiers;
create trigger verif_bdg_noter before update of verif_bdg on public.dossiers for each row execute function public.verif_bdg_noter();


-- ===== 163_rdv_souhaits.sql =====
-- 163 (16/12/2026, propriétaire) : les dates souhaitées par la cliente sont ENREGISTRÉES sur le dossier (saisie et CRM voient les mêmes),
-- même si rien n'est encore envoyé (WhatsApp au calibreur, technicien). Liste [{date:'AAAA-MM-JJ', moment:'HH:MM'}], 12 au plus.
alter table public.dossiers add column if not exists rdv_souhaits jsonb;


-- ===== 164_verif_bdg_termes.sql =====
-- 164 (16/12/2026) : termes de Réseau Glace dans la notification « Vérif BDG »
create or replace function public.verif_bdg_noter() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.verif_bdg is distinct from old.verif_bdg then
    new.verif_bdg_at := now();
    perform public.dossier_evenement(new.id, 'verif_bdg', old.verif_bdg,
      case new.verif_bdg when 'ok' then '✅ Client assuré BDG : les travaux peuvent démarrer'
                         when 'attente' then '⏳ En attente de validation par l’assurance : ne pas démarrer les travaux'
                         when 'refuse' then '❌ Client non assuré BDG'
                         else 'Vérif BDG effacée' end);
  end if;
  return new;
end $$;
revoke all on function public.verif_bdg_noter() from public, anon, authenticated;


-- ===== 165_cloche_crm.sql =====
-- 16/12/2026 (propriétaire) : la cloche de notifications aussi dans le CRM.
-- Mêmes notifications que la cloche de la saisie (table saisie_alertes, 3 derniers jours), lues par le personnel du CRM.
-- Le CRM ne touche jamais vu_at : ce que le bureau a vu reste à voir pour la saisie (l'état « lu » du CRM est gardé sur l'appareil).
create or replace function public.crm_cloche() returns jsonb
language plpgsql stable security definer set search_path = public as
$$ begin
  if not public.is_staff() then raise exception 'Réservé au bureau.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', a.id, 'dossier_id', a.dossier_id, 'type', a.type, 'texte', a.texte, 'le', a.created_at,
             'numero', d.numero, 'client', nullif(btrim(coalesce(d.client_prenom, '') || ' ' || coalesce(d.client_nom, '')), ''),
             'plaque', d.plaque, 'vehicule', nullif(btrim(coalesce(d.marque, '') || ' ' || coalesce(d.modele, '')), '')) order by a.created_at desc)
      from (select * from public.saisie_alertes where created_at > now() - interval '3 days' order by created_at desc limit 150) a
      join public.dossiers d on d.id = a.dossier_id and d.purged_at is null), '[]'::jsonb);
end $$;
revoke all on function public.crm_cloche() from public, anon;
grant execute on function public.crm_cloche() to authenticated;


-- ===== 166_verif_bdg_variantes.sql =====
-- 166 (16/12/2026, propriétaire) : Vérif BDG en 4 états, comme chez Réseau Glace.
--   ok             : client assuré BDG, les travaux peuvent démarrer
--   assure_attente : client assuré BDG, mais en attente de validation par l'assurance : ne pas démarrer
--   attente        : vérification en cours (pas encore de réponse) : ne pas démarrer
--   refuse         : client non assuré BDG
alter table public.dossiers drop constraint if exists dossiers_verif_bdg_check;
alter table public.dossiers add constraint dossiers_verif_bdg_check check (verif_bdg in ('ok', 'assure_attente', 'attente', 'refuse'));

create or replace function public.verif_bdg_noter() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.verif_bdg is distinct from old.verif_bdg then
    new.verif_bdg_at := now();
    perform public.dossier_evenement(new.id, 'verif_bdg', old.verif_bdg,
      case new.verif_bdg when 'ok' then '✅ Client assuré BDG : les travaux peuvent démarrer'
                         when 'assure_attente' then '🟡 Client assuré BDG, en attente de validation par l’assurance : ne pas démarrer les travaux'
                         when 'attente' then '⏳ Vérif BDG en attente : ne pas démarrer les travaux'
                         when 'refuse' then '❌ Client non assuré BDG'
                         else 'Vérif BDG effacée' end);
  end if;
  return new;
end $$;
revoke all on function public.verif_bdg_noter() from public, anon, authenticated;


-- ===== 167_saisie_acces.sql =====
-- 16/12/2026 : liens de saisie nominatifs. Mêmes droits que le lien principal (SAISIE_TOKEN) et même code (SAISIE_CODE) ;
-- seul le menu change (vues). Lu uniquement par la fonction saisie-dossier (clé service) : RLS active, aucune politique.
create table if not exists public.saisie_acces (
  id uuid primary key default gen_random_uuid(),
  nom text not null,
  jeton text not null unique check (jeton ~ '^[A-Za-z0-9_-]{32,64}$'),
  vues text[],            -- null = tout le menu
  actif boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.saisie_acces enable row level security;
revoke all on public.saisie_acces from anon, authenticated;

-- Le lien de chaque personne s'ajoute à part (jeton secret, jamais dans le dépôt) :
-- insert into public.saisie_acces (nom, jeton, vues) values ('<Prénom>', '<jeton 32 à 64 caractères>', array['dossiers','agenda','messages','leads']);


-- ===== 168_saisie_acces_code.sql =====
-- 16/12/2026 : chaque lien de saisie nominatif peut avoir son propre code (null = le code principal SAISIE_CODE).
-- Depuis l'écran de connexion du CRM (code seul), le code tapé choisit le lien à ouvrir : un code ne sert qu'à un seul lien.
alter table public.saisie_acces add column if not exists code text check (code ~ '^\d{4,8}$');
create unique index if not exists saisie_acces_code_uniq on public.saisie_acces (code) where code is not null and actif;
-- Le code de chaque personne se pose à part (jamais dans le dépôt) : update public.saisie_acces set code = '<code>' where nom = '<Prénom>';


-- ===== 169_attestation_cadeau.sql =====
-- 169 (16/12/2026, propriétaire) : attestation de remise d'un avantage commercial au client (CRM, onglet Marge, administrateur seulement).
-- Rejouable. Ordre de mise en ligne : coller ce fichier, PUIS déployer la fonction cadeau-iban, PUIS le site.
--
-- 1. cadeau_avantages : une ligne par dossier. La saisie du bloc (type chèque / objet / virement, valeur TTC, détails, date de remise,
--    civilité, adresse, facture) est rangée dans « saisie » (jsonb), lue par src/cadeaux/attestation.ts (lireSaisie).
--    Le numéro du dossier et le nom du client y sont recopiés : la pièce comptable survit à la suppression ou à la purge du dossier
--    (dossier_id passe à null, rien n'est effacé).
-- 2. cadeau_pieces : versions de l'attestation (PDF) et preuves de remise (signature du client à l'écran, capture d'un message du client,
--    facture d'achat du cadeau, avis de virement, message qui donne l'IBAN, facture du dossier pour le pack comptable).
--    Fichiers dans le bucket privé « cadeaux ». Une attestation n'est jamais modifiée ni supprimée : toute modification = nouvelle version.
-- 3. Conservation 10 ans (pièces comptables) : ni ces tables ni le bucket « cadeaux » ne sont touchés par la purge à 12 mois
--    (purge_dossier_rgpd ne vise que dossier_documents et les tables du dossier ; retention-cleanup ne vide que photos, dossier-docs,
--    client-docs et exports). Rien n'efface ces pièces aujourd'hui.
-- 4. IBAN : jamais dans « dossiers » (lu par select * et gardé hors ligne). Chiffré (AES-256-GCM, clés DOC_ENCRYPTION_KEYS) par la fonction
--    cadeau-iban, rangé dans cadeau_iban (clé de service seulement), puis, une fois le virement fait, retiré de la base active et archivé
--    10 ans dans cadeau_iban_archive (clé de service seulement). Le CRM ne voit que les 4 derniers caractères (iban_fin).
-- 5. Historique du dossier : audit_log (onglet Historique du CRM). Pas de dossier_evenement : ces actions n'ont rien à faire dans la cloche
--    de l'app de saisie.
-- 6. « Joindre au dossier assurance » : une copie de l'attestation entre dans dossier_documents avec le nouveau type attestation_avantage.
--    Sans ce clic, l'attestation ne fait partie d'aucun envoi à l'assurance.
-- 7. (17/12/2026) Un dossier dont l'IBAN du virement est encore dans la base active (cadeau_iban) ne se supprime pas : il faut d'abord
--    « Virement fait : retirer l'IBAN » (onglet Marge), qui l'archive. Sinon l'IBAN restait chiffré en base active, sans moyen de le retirer.

-- ===== 1. Avantage du dossier =====
create table if not exists public.cadeau_avantages (
  id uuid primary key default gen_random_uuid(),
  dossier_id uuid references public.dossiers(id) on delete set null,
  dossier_numero text,
  client_nom text,
  saisie jsonb not null default '{}'::jsonb,
  iban_fin text,
  iban_retire_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
create unique index if not exists cadeau_avantages_dossier_uq on public.cadeau_avantages (dossier_id);
alter table public.cadeau_avantages drop constraint if exists cadeau_avantages_chk;
alter table public.cadeau_avantages add constraint cadeau_avantages_chk check (
  (iban_fin is null or iban_fin ~ '^[A-Z0-9]{4}$')
  and length(coalesce(dossier_numero, '')) <= 40 and length(coalesce(client_nom, '')) <= 200
  and jsonb_typeof(saisie) = 'object' and octet_length(saisie::text) <= 8000);

-- ===== 2. Versions de l'attestation et preuves =====
create table if not exists public.cadeau_pieces (
  id uuid primary key default gen_random_uuid(),
  avantage_id uuid not null references public.cadeau_avantages(id) on delete restrict,
  dossier_id uuid references public.dossiers(id) on delete set null,
  kind text not null,
  version int,
  label text not null,
  path text not null,
  sha256 text not null,
  mime text not null,
  size bigint not null,
  empreinte text,
  instantane jsonb,
  joint_document_id uuid,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create unique index if not exists cadeau_pieces_path_uq on public.cadeau_pieces (path);
create unique index if not exists cadeau_pieces_version_uq on public.cadeau_pieces (avantage_id, version) where kind = 'attestation';
create index if not exists cadeau_pieces_avantage_idx on public.cadeau_pieces (avantage_id, created_at desc);
alter table public.cadeau_pieces drop constraint if exists cadeau_pieces_chk;
alter table public.cadeau_pieces add constraint cadeau_pieces_chk check (
  kind in ('attestation', 'signature', 'capture', 'facture_achat', 'avis_virement', 'message_iban', 'facture_dossier')
  and ((kind = 'attestation') = (version is not null and version >= 1))
  and length(label) between 1 and 200
  and path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(pdf|jpg|png|webp|heic)$'
  and sha256 ~ '^[0-9a-f]{64}$'
  and mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic')
  and size > 0 and size <= 20971520
  and (instantane is null or octet_length(instantane::text) <= 8000)
  and length(coalesce(empreinte, '')) <= 4000);

-- Une attestation ne change jamais : seule la copie jointe au dossier assurance (joint_document_id) peut être posée ou retirée.
create or replace function public.cadeau_pieces_garde() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    -- seul changement permis en plus : dossier supprimé (on delete set null), et alors RIEN d'autre ne change
    -- (16/12/2026 : avant, vider dossier_id dans la même requête laissait réécrire toute la pièce, sha256 compris)
    if (new.avantage_id, new.kind, new.version, new.label, new.path, new.sha256, new.mime, new.size, new.empreinte, new.instantane, new.created_by, new.created_at)
       is distinct from (old.avantage_id, old.kind, old.version, old.label, old.path, old.sha256, old.mime, old.size, old.empreinte, old.instantane, old.created_by, old.created_at)
       or (new.dossier_id is distinct from old.dossier_id and new.dossier_id is not null) then
      raise exception 'Pièce comptable : seule la copie jointe au dossier assurance peut changer.';
    end if;
    return new;
  end if;
  if old.kind = 'attestation' then raise exception 'Une attestation n’est jamais supprimée : générez une nouvelle version.'; end if;
  return old;
end $$;
drop trigger if exists cadeau_pieces_garde on public.cadeau_pieces;
create trigger cadeau_pieces_garde before update or delete on public.cadeau_pieces for each row execute function public.cadeau_pieces_garde();

-- ===== 3. Droits : administrateur seulement =====
alter table public.cadeau_avantages enable row level security;
alter table public.cadeau_pieces enable row level security;
drop policy if exists cadeau_avantages_admin on public.cadeau_avantages;
create policy cadeau_avantages_admin on public.cadeau_avantages for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists cadeau_pieces_select on public.cadeau_pieces;
drop policy if exists cadeau_pieces_insert on public.cadeau_pieces;
drop policy if exists cadeau_pieces_update on public.cadeau_pieces;
drop policy if exists cadeau_pieces_delete on public.cadeau_pieces;
create policy cadeau_pieces_select on public.cadeau_pieces for select to authenticated using (public.is_admin());
create policy cadeau_pieces_insert on public.cadeau_pieces for insert to authenticated with check (public.is_admin() and created_by = auth.uid());
create policy cadeau_pieces_update on public.cadeau_pieces for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy cadeau_pieces_delete on public.cadeau_pieces for delete to authenticated using (public.is_admin() and kind <> 'attestation');
revoke all on public.cadeau_avantages from anon;
revoke all on public.cadeau_pieces from anon;
grant select, insert, update, delete on public.cadeau_avantages to authenticated;
grant select, insert, update, delete on public.cadeau_pieces to authenticated;

-- updated_at / updated_by tenus par la base
create or replace function public.cadeau_avantages_maj() returns trigger
language plpgsql set search_path = public as $$
begin new.updated_at := now(); new.updated_by := coalesce(auth.uid(), new.updated_by); return new; end $$;
drop trigger if exists cadeau_avantages_maj on public.cadeau_avantages;
create trigger cadeau_avantages_maj before update on public.cadeau_avantages for each row execute function public.cadeau_avantages_maj();

-- ===== 4. IBAN chiffré : clé de service seulement =====
create table if not exists public.cadeau_iban (
  avantage_id uuid primary key references public.cadeau_avantages(id) on delete restrict,
  chiffre text not null check (length(chiffre) between 20 and 400),
  titulaire text check (length(coalesce(titulaire, '')) <= 140),
  created_at timestamptz not null default now()
);
create table if not exists public.cadeau_iban_archive (
  id uuid primary key default gen_random_uuid(),
  avantage_id uuid not null references public.cadeau_avantages(id) on delete restrict,
  chiffre text not null check (length(chiffre) between 20 and 400),
  titulaire text check (length(coalesce(titulaire, '')) <= 140),
  archive_le timestamptz not null default now(),
  conserver_jusqu_au date not null default ((now() + interval '10 years')::date)
);
alter table public.cadeau_iban enable row level security;
alter table public.cadeau_iban_archive enable row level security;
revoke all on public.cadeau_iban from anon, authenticated;
revoke all on public.cadeau_iban_archive from anon, authenticated;

-- ===== 5. Fichiers : bucket privé « cadeaux », administrateur seulement, sans modification =====
insert into storage.buckets (id, name, public) values ('cadeaux', 'cadeaux', false) on conflict (id) do nothing;
update storage.buckets set file_size_limit = 20971520, allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'] where id = 'cadeaux';
drop policy if exists cadeaux_select on storage.objects;
drop policy if exists cadeaux_insert on storage.objects;
drop policy if exists cadeaux_delete on storage.objects;
create policy cadeaux_select on storage.objects for select to authenticated using (bucket_id = 'cadeaux' and public.is_admin());
create policy cadeaux_insert on storage.objects for insert to authenticated with check (bucket_id = 'cadeaux' and public.is_admin());
-- un fichier se supprime seulement si sa pièce n'existe plus (preuve retirée) ou n'a jamais été enregistrée (envoi interrompu)
create policy cadeaux_delete on storage.objects for delete to authenticated using (bucket_id = 'cadeaux' and public.is_admin()
  and not exists (select 1 from public.cadeau_pieces p where p.path = storage.objects.name));

-- ===== 6. Historique du dossier (onglet Historique du CRM) =====
create or replace function public.cadeau_pieces_journal() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.dossier_id is null then return new; end if;
  if tg_op = 'INSERT' then
    insert into public.audit_log (dossier_id, user_id, action, details)
    values (new.dossier_id, auth.uid(), case when new.kind = 'attestation' then 'cadeau_attestation' else 'cadeau_preuve' end,
            jsonb_build_object('kind', new.kind, 'version', new.version, 'label', new.label));
  elsif new.joint_document_id is distinct from old.joint_document_id then
    insert into public.audit_log (dossier_id, user_id, action, details)
    values (new.dossier_id, auth.uid(), case when new.joint_document_id is null then 'cadeau_retire_assurance' else 'cadeau_joint_assurance' end,
            jsonb_build_object('version', new.version));
  end if;
  return new;
end $$;
drop trigger if exists cadeau_pieces_journal on public.cadeau_pieces;
create trigger cadeau_pieces_journal after insert or update on public.cadeau_pieces for each row execute function public.cadeau_pieces_journal();
revoke all on function public.cadeau_pieces_journal() from public, anon, authenticated;
revoke all on function public.cadeau_pieces_garde() from public, anon, authenticated;
revoke all on function public.cadeau_avantages_maj() from public, anon, authenticated;

-- ===== 7. Copie jointe au dossier assurance : nouveau type de document =====
alter table public.dossier_documents drop constraint if exists dossier_documents_kind_check;
alter table public.dossier_documents add constraint dossier_documents_kind_check check (kind in (
  'cession', 'ordre', 'devis', 'facture', 'attestation_garantie', 'accord', 'preuve_notif', 'rapport_calibrage', 'echange', 'autre',
  'ordre_reparation', 'signe_electroniquement', 'pv_livraison', 'attestation_client', 'carte_grise_client',
  'devis_reseauglace', 'facture_fournisseur', 'attestation_avantage'));

-- La copie jointe ne déclenche AUCUNE notification (ni cloche du CRM, ni cloche de l'app de saisie) : evt_document (SQL 91) l'ignore.
create or replace function public.evt_document() returns trigger language plpgsql security definer set search_path = public as
$$ begin
  if new.kind = 'attestation_avantage' then return new; end if;   -- 16/12/2026 (169)
  perform public.dossier_evenement(new.dossier_id, 'document', null, new.kind::text, false); return new;
end $$;
revoke all on function public.evt_document() from public, anon, authenticated;

-- ===== 8. Réglages (lus et écrits par l'administrateur seulement : politique settings_admin) =====
insert into public.app_settings (key, value) values ('cadeaux', '{"signataireNom":"","signataireQualite":"Président","conditionsVersion":"","conditionsDate":"","conditionsUrl":"","mentionDevis":false,"seuilAlerte":3000,"debutExercice":1}'::jsonb)
on conflict (key) do nothing;

-- ===== 9. Dossier supprimé avec un IBAN en base active (17/12/2026) =====
-- Une fois le dossier supprimé, l'avantage perd son dossier (dossier_id vide) et la fonction cadeau-iban, qui le cherche par dossier,
-- ne le retrouve plus : l'IBAN chiffré serait resté indéfiniment dans la base active, contre la règle « retiré après le virement ».
-- La suppression (supprimer_dossier, page RGPD) est donc refusée tant qu'une ligne cadeau_iban existe pour un avantage du dossier ;
-- toute la transaction est annulée (le journal « dossier_supprime » n'est pas écrit). L'IBAN déjà retiré (archivé) ne bloque rien.
create or replace function public.cadeau_dossier_suppression() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.cadeau_iban i join public.cadeau_avantages a on a.id = i.avantage_id where a.dossier_id = old.id) then
    raise exception 'Retirez d’abord l’IBAN du virement (onglet Marge) avant de supprimer ce dossier.';
  end if;
  return old;
end $$;
drop trigger if exists cadeau_dossier_suppression on public.dossiers;
create trigger cadeau_dossier_suppression before delete on public.dossiers for each row execute function public.cadeau_dossier_suppression();
revoke all on function public.cadeau_dossier_suppression() from public, anon, authenticated;

-- Vérification
select (select count(*) from public.cadeau_avantages) as avantages, (select count(*) from public.cadeau_pieces) as pieces,
  (select public from storage.buckets where id = 'cadeaux') as bucket_public;


-- ===== 170_cee_pieces.sql =====
-- Étape 170 (CRM Éco CEE, 17/12/2026) : le portail client demande les pièces d'un dossier CEE au lieu de celles d'un sinistre vitrage.
--   Pièces obligatoires : avis d'impôt, taxe foncière, carte d'identité. Toutes chiffrées (bucket client-docs), photo ou PDF.
--   Clés internes conservées pour ne pas réécrire les 170 migrations : cl_carte_grise = avis d'impôt, cl_memo_assurance = taxe foncière.
--   Nouvelle clé : cl_identite (kind identite_client). Plus de date du sinistre ni d'assureur exigés, plus de photo du véhicule.
-- Remplace portal_register_doc (34), portal_completude (70), portal_declare (76), lien_relance_manquants (70). Rejouable. Après 169.
begin;

alter table public.dossier_documents drop constraint if exists dossier_documents_kind_check;
alter table public.dossier_documents add constraint dossier_documents_kind_check check (kind in (
  'cession', 'ordre', 'devis', 'facture', 'attestation_garantie', 'accord', 'preuve_notif', 'rapport_calibrage', 'echange', 'autre',
  'ordre_reparation', 'signe_electroniquement', 'pv_livraison', 'attestation_client', 'carte_grise_client',
  'devis_reseauglace', 'facture_fournisseur', 'attestation_avantage', 'identite_client'));

-- L'équipe peut marquer la carte d'identité « validée » ou « à refaire »
alter table public.client_photo_reviews drop constraint if exists client_photo_reviews_slot_check;
alter table public.client_photo_reviews add constraint client_photo_reviews_slot_check check (slot ~ '^cl_(vin|carte_grise|memo_assurance|identite|bris_[1-6])$');

-- slot client → kind du document chiffré
create or replace function public.cee_slot_kind(p_slot text) returns text
language sql immutable set search_path = public as
$$ select case p_slot when 'cl_carte_grise' then 'carte_grise_client' when 'cl_memo_assurance' then 'attestation_client'
                      when 'cl_identite' then 'identite_client' end $$;

create or replace function public.portal_register_doc(p_dossier uuid, p_id uuid, p_slot text, p_sha text, p_size bigint, p_mime text, p_enc text) returns void
language plpgsql security definer set search_path = public as
$$ declare k text; l text;
begin
  if p_slot not in ('cl_carte_grise', 'cl_memo_assurance', 'cl_identite') then raise exception 'Pièce inconnue'; end if;
  if p_sha is null or p_sha !~ '^[0-9a-f]{64}$' then raise exception 'empreinte invalide'; end if;
  if p_mime not in ('application/pdf', 'image/jpeg') then raise exception 'format invalide'; end if;
  if p_enc is distinct from 'aes-256-gcm-v1' then raise exception 'document non chiffré refusé'; end if;
  if not exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  k := public.cee_slot_kind(p_slot);
  l := case p_slot when 'cl_carte_grise' then 'Avis d''impôt (client)' when 'cl_memo_assurance' then 'Taxe foncière (client)' else 'Carte d''identité (client)' end;
  if (select count(*) from public.dossier_documents where dossier_id = p_dossier and kind = k) >= 6 then raise exception 'Trop de documents pour cette pièce'; end if;
  insert into public.dossier_documents (id, dossier_id, kind, label, path, sha256, mime, size, created_by, bucket, enc)
  values (p_id, p_dossier, k, l, p_dossier::text || '/' || p_id::text || '.bin', p_sha, p_mime, p_size, null, 'client-docs', p_enc);
end $$;
revoke all on function public.portal_register_doc(uuid, uuid, text, text, bigint, text, text) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_register_doc(uuid, uuid, text, text, bigint, text, text) to service_role; end if; end $$;

create or replace function public.portal_completude(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare
  slots text[] := array['cl_carte_grise', 'cl_memo_assurance', 'cl_identite', 'cl_bris_4', 'cl_bris_5', 'cl_bris_6'];
  s text; n integer; lastp timestamptz; r public.client_photo_reviews; st text; msg text;
  out jsonb := '[]'::jsonb; recus integer := 0; d public.dossiers; formok boolean;
begin
  foreach s in array slots loop
    select count(*), max(p.server_time) into n, lastp from public.photos p where p.dossier_id = p_dossier and p.step_key = s and p.origine = 'client';
    if public.cee_slot_kind(s) is not null then
      select n + count(*), greatest(lastp, max(dd.created_at)) into n, lastp from public.dossier_documents dd
       where dd.dossier_id = p_dossier and dd.kind = public.cee_slot_kind(s);
    end if;
    select * into r from public.client_photo_reviews x where x.dossier_id = p_dossier and x.slot = s order by x.created_at desc limit 1;
    st := case when n = 0 then 'manquante' else 'recue' end; msg := null;
    if found and (lastp is null or r.created_at >= lastp) then
      if r.decision = 'a_refaire' then st := 'a_refaire'; msg := r.message; elsif n > 0 then st := 'validee'; end if;
    end if;
    if public.cee_slot_kind(s) is not null and n > 0 and st <> 'a_refaire' then recus := recus + 1; end if;   -- 3 pièces obligatoires
    out := out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('slot', s, 'photos', n, 'statut', st, 'message', msg)));
  end loop;
  select * into d from public.dossiers where id = p_dossier;
  formok := coalesce(btrim(d.client_nom), '') <> '' and coalesce(btrim(d.client_prenom), '') <> '' and coalesce(btrim(d.client_email), '') <> ''
        and coalesce(btrim(d.client_telephone), '') <> '' and coalesce(btrim(d.client_adresse), '') <> '';
  return jsonb_build_object('recus', recus, 'attendus', 3, 'form_ok', formok, 'date_ok', true, 'slots', out);
end $$;

-- Le client peut toujours terminer (comme l'étape 76) ; ce qui manque est noté au journal et relancé.
create or replace function public.portal_declare(p_dossier uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers; first boolean := false; c jsonb; manque text[] := array[]::text[]; s jsonb; k text;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found then raise exception 'dossier introuvable'; end if;
  if d.client_declared_at is null then
    c := public.portal_completude(p_dossier);
    foreach k in array array['cl_carte_grise', 'cl_memo_assurance', 'cl_identite'] loop
      select x into s from jsonb_array_elements(c -> 'slots') x where x ->> 'slot' = k;
      if s is null or (s ->> 'photos')::int = 0 or (s ->> 'statut') = 'a_refaire' then manque := array_append(manque, k); end if;
    end loop;
    update public.dossiers set client_declared_at = now() where id = p_dossier;
    insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, null, 'declaration_client', jsonb_build_object('manquait', to_jsonb(manque)));
    first := true;
  end if;
  return jsonb_build_object('premiere', first, 'declared_at', coalesce(d.client_declared_at, now()));
end $$;
revoke all on function public.portal_declare(uuid) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.portal_declare(uuid) to service_role; end if; end $$;

-- Codes de relance : carte_grise = avis d'impôt, attestation = taxe foncière, identite = carte d'identité (libellés dans relance-lien/lib.ts)
create or replace function public.lien_relance_manquants(p_dossier uuid) returns text[]
language plpgsql stable security definer set search_path = public as
$$ declare c jsonb; out text[]; decl timestamptz;
begin
  select client_declared_at into decl from public.dossiers where id = p_dossier;
  if not found then return null; end if;
  c := public.portal_completude(p_dossier);
  select coalesce(array_agg(case when x.st = 'a_refaire' then m.code || ':refaire' else m.code end order by m.ord), '{}') into out
    from (values (1, 'cl_carte_grise', 'carte_grise'), (2, 'cl_memo_assurance', 'attestation'), (3, 'cl_identite', 'identite')) m(ord, slot, code)
    left join lateral (select e ->> 'statut' st from jsonb_array_elements(c -> 'slots') e where e ->> 'slot' = m.slot limit 1) x on true
   where coalesce(x.st, 'manquante') in ('manquante', 'a_refaire');
  if decl is null then out := out || 'declaration'::text; end if;
  return out;
end $$;

commit;


-- ===== 171_cee_qualification.sql =====
-- Étape 171 (CRM Éco CEE, 17/12/2026) : réponses de qualification de la saisie (télépro) et catégorie de revenus du foyer.
--   qualif : réponses brutes (maison individuelle, Bâtiments de France, + de 15 ans, surface, compteur, pièces à vivre, hauteur sous plafond,
--            radiateurs, chauffage actuel, eau chaude, personnes au foyer, RFR) : voir supabase/functions/_shared/cee.ts
--   zone_revenus : 'idf' ou 'hors_idf' (commune du logement) ; categorie_revenus : barème 2026, calculé à la création.
-- Rejouable. Après 170.
alter table public.dossiers add column if not exists qualif jsonb;
alter table public.dossiers add column if not exists zone_revenus text;
alter table public.dossiers add column if not exists categorie_revenus text;
alter table public.dossiers drop constraint if exists dossiers_zone_revenus_chk;
alter table public.dossiers add constraint dossiers_zone_revenus_chk check (zone_revenus is null or zone_revenus in ('idf', 'hors_idf'));
alter table public.dossiers drop constraint if exists dossiers_categorie_revenus_chk;
alter table public.dossiers add constraint dossiers_categorie_revenus_chk check (categorie_revenus is null or categorie_revenus in ('tres_modeste', 'modeste', 'classique'));
alter table public.dossiers drop constraint if exists dossiers_qualif_chk;
alter table public.dossiers add constraint dossiers_qualif_chk check (qualif is null or (jsonb_typeof(qualif) = 'object' and pg_column_size(qualif) <= 4096));
create index if not exists dossiers_categorie_revenus_idx on public.dossiers (categorie_revenus);


-- ===== 172_cee_etapes.sql =====
-- 172 · Étapes du dossier CEE (17/12/2026, propriétaire Eco Habitat). Miroir de supabase/functions/_shared/etapes.ts.
--   Nouveau → Attente documents → Documents reçus → Pose planifiée → Pose en cours (jour J) → Pose réalisée
--   → Dossier envoyé au CEE → Attente paiement CEE → Contrôle Cofrac → Terminé
-- Les clés internes des étapes automatiques sont gardées (attente_verif_rg = Documents reçus, intervention_* = pose).
-- Les anciennes clés du vitrage restent admises par la contrainte (aucune écriture automatique ne casse) mais ne sont plus proposées.
alter table public.dossiers drop constraint if exists dossiers_etape_bureau_check;
alter table public.dossiers add constraint dossiers_etape_bureau_check check (etape_bureau in
  ('nouveau','attente_documents','attente_verif_rg','intervention_planifiee','intervention_en_cours','intervention_terminee',
   'dossier_cee','attente_paiement','cofrac','termine_paye',
   'chez_rg','complement','acceptation','signature','intervention','attente_facturation'));

-- Anciennes étapes → équivalent CEE
update public.dossiers set etape_bureau = 'attente_verif_rg' where etape_bureau in ('chez_rg','complement','acceptation','signature','intervention');
update public.dossiers set etape_bureau = 'intervention_terminee' where etape_bureau = 'attente_facturation';

-- Rendez-vous de pose confirmé (technicien + date + heure) → « Pose planifiée » ; retiré → retour à « Documents reçus »
create or replace function public.etape_intervention_planifiee() returns trigger
language plpgsql set search_path = public as $$
declare pret boolean := new.tech_contact_id is not null and new.date_intervention is not null and new.heure_intervention is not null;
begin
  if new.etape_bureau in ('intervention_en_cours','intervention_terminee','attente_facturation','dossier_cee','attente_paiement','cofrac','termine_paye') then return new; end if;
  if pret and new.date_intervention::date >= (now() at time zone 'Europe/Paris')::date then
    new.etape_bureau := 'intervention_planifiee';
  elsif not pret and new.etape_bureau = 'intervention_planifiee' then
    new.etape_bureau := 'attente_verif_rg';
  end if;
  return new;
end $$;
revoke all on function public.etape_intervention_planifiee() from public, anon, authenticated;

-- Tâche « etapes-auto » : jour J → Pose en cours ; pose déclarée → Pose réalisée. Plus de passage automatique après la pose :
-- l'envoi du dossier au CEE, le paiement et le Cofrac se changent à la main.
create or replace function public.etapes_auto() returns int
language plpgsql security definer set search_path = public as
$$ declare auj date := (now() at time zone 'Europe/Paris')::date; n int := 0; k int; d record;
begin
  update public.dossiers set etape_bureau = 'intervention_en_cours'
   where purged_at is null and statut not in ('Annulé', 'Clos') and date_intervention::date = auj and pose_suspendue_at is null
     and etape_bureau not in ('intervention_en_cours','intervention_terminee','attente_facturation','dossier_cee','attente_paiement','cofrac','termine_paye');
  get diagnostics k = row_count; n := n + k;
  update public.dossiers set etape_bureau = 'intervention_terminee'
   where purged_at is null and etape_bureau = 'intervention_en_cours' and pose_suspendue_at is null
     and (acquis_at is not null or statut in ('Posé', 'Facturé', 'Payé'));
  get diagnostics k = row_count; n := n + k;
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

-- La tâche automatique ne ramène jamais en arrière un dossier déjà parti au CEE
create or replace function public.etapes_auto_garde() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if old.etape_bureau in ('dossier_cee','attente_paiement','cofrac','termine_paye')
     and new.etape_bureau in ('intervention_en_cours','intervention_terminee','attente_facturation')
     and current_query() ilike '%etapes_auto%' then
    new.etape_bureau := old.etape_bureau;
  end if;
  return new;
end $$;
revoke all on function public.etapes_auto_garde() from public, anon, authenticated;

-- Une pose compte aussi quand le bureau passe directement à une étape d'après la pose
create or replace function public.pose_detectee() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.acquis_at is null and new.merci_envoye_at is null and new.purged_at is null and new.statut is distinct from 'Annulé'
     and (new.tech_done_at is not null or new.statut in ('Posé', 'Facturé', 'Payé')
          or new.etape_bureau in ('intervention_terminee','attente_facturation','dossier_cee','attente_paiement','cofrac','termine_paye')) then
    new.acquis_at := now();
    new.merci_a_envoyer := true;
    begin
      perform public.dossier_evenement(new.id, 'pose', null, 'Pose terminée : pensez à envoyer le remerciement au client (bouton « Envoyer le remerciement »)', false);
    exception when others then null; end;
  end if;
  return new;
end $$;

-- ===== 173_cee_commande.sql =====
-- 173 · Commande et pose de la PAC sur la fiche du dossier (17/12/2026, Eco Habitat) :
-- pompe à chaleur posée, poseur (= technicien du dossier, tech_contact_id), prix de la PAC, prix du poseur, télépro, source du lead.
alter table public.dossiers add column if not exists pac_modele text;
alter table public.dossiers add column if not exists pac_prix numeric(10,2);
alter table public.dossiers add column if not exists poseur_prix numeric(10,2);
alter table public.dossiers add column if not exists telepro text;
alter table public.dossiers add column if not exists lead_source text;
alter table public.dossiers drop constraint if exists dossiers_cee_commande_chk;
alter table public.dossiers add constraint dossiers_cee_commande_chk check (
  length(coalesce(pac_modele, '')) <= 200 and length(coalesce(telepro, '')) <= 120 and length(coalesce(lead_source, '')) <= 300
  and (pac_prix is null or pac_prix between 0 and 1000000) and (poseur_prix is null or poseur_prix between 0 and 1000000));

-- Un lead rattaché à un dossier lui donne sa source (et le télépro qui l'a pris), si la fiche ne les a pas déjà
create or replace function public.lead_source_vers_dossier() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.dossier_id is not null and new.dossier_id is distinct from old.dossier_id then
    update public.dossiers d set
      lead_source = coalesce(d.lead_source, nullif(concat_ws(' · ', nullif(new.source, ''), nullif(new.plateforme, ''), nullif(new.campagne, '')), '')),
      telepro = coalesce(d.telepro, (select nullif(p.nom, '') from public.profiles p where p.id = new.assigned_to))
     where d.id = new.dossier_id;
  end if;
  return new;
exception when others then return new;
end $$;
revoke all on function public.lead_source_vers_dossier() from public, anon, authenticated;
drop trigger if exists lead_source_vers_dossier on public.leads;
create trigger lead_source_vers_dossier after update of dossier_id on public.leads for each row execute function public.lead_source_vers_dossier();

-- ===== 174_leads_toutes_sources.sql =====
-- 174 · Leads de toutes les sources (17/12/2026, Eco Habitat). Avant : seuls les leads « LeadGold · … » (fournisseur d'Express Pare-Brise)
-- apparaissaient dans le CRM, la saisie et les statistiques. Maintenant : tout lead client, sauf les rappels manuels et les retours terrain.
create or replace function public.est_lead_pub(p_source text) returns boolean language sql immutable as
$$ select coalesce(p_source, '') not in ('Rappel manuel', 'Retour terrain du technicien') $$;

do $$ declare r record; def text; begin
  for r in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.prokind = 'f' and pg_get_functiondef(p.oid) like '%like ''LeadGold\%''%' loop
    def := regexp_replace(pg_get_functiondef(r.oid), '([a-z_]+\.)?source like ''LeadGold%''', 'public.est_lead_pub(\1source)', 'g');
    execute def;
  end loop;
end $$;

-- ===== 175_cee_quatre_fiches.sql =====
-- 175 · Fiche de revenus du foyer : bleue (très modeste), jaune (modeste), violette (intermédiaire), rose (supérieur). 17/12/2026.
-- Miroir de supabase/functions/_shared/cee.ts (barème Anah 2025 en attendant le nouveau).
alter table public.dossiers drop constraint if exists dossiers_categorie_revenus_chk;
update public.dossiers set categorie_revenus = 'superieur' where categorie_revenus = 'classique';
alter table public.dossiers add constraint dossiers_categorie_revenus_chk
  check (categorie_revenus is null or categorie_revenus in ('tres_modeste', 'modeste', 'intermediaire', 'superieur'));

grant execute on function public.est_lead_pub(text) to authenticated, service_role;

-- ===== 176_leads_fiche_estimee.sql =====
-- 176 · Fiche estimée d'un lead (17/12/2026, Eco Habitat) : pré-classement d'après ce que donne la pub / la data
-- (tranche de revenus déclarée, nombre de personnes, code postal). Indicatif seulement : la vraie fiche se calcule à la saisie
-- avec le revenu fiscal de référence (ancien barème 2026 en attendant le 2027, supabase/functions/_shared/cee.ts).
alter table public.leads add column if not exists fiche_estimee text;
alter table public.leads drop constraint if exists leads_fiche_estimee_chk;
alter table public.leads add constraint leads_fiche_estimee_chk check (fiche_estimee is null or fiche_estimee in ('tres_modeste', 'modeste', 'intermediaire', 'superieur'));

do $$ declare r record; def text; begin
  for r in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname = 'crm_leads' and p.prokind = 'f' loop
    def := pg_get_functiondef(r.oid);
    if def not like '%fiche_estimee%' then
      execute replace(def, '''dossier_id'', l.dossier_id,', '''dossier_id'', l.dossier_id, ''fiche_estimee'', l.fiche_estimee, ''commentaire'', l.commentaire,');
    end if;
  end loop;
end $$;

-- ===== 177_cee_sans_plaque.sql =====
-- 177 · CEE (17/12/2026) : plus de plaque d'immatriculation. La règle « plaque obligatoire à partir de Planifié » (vitrage) est retirée.
alter table public.dossiers drop constraint if exists dossiers_plaque_requise_chk;

-- ===== 178_pieces_purge_6_mois.sql =====
-- 178 · Pièces sensibles du client (avis d'impôt, taxe foncière, carte d'identité) supprimées 6 mois après la pose (17/12/2026).
-- Liste lue par la fonction Edge pieces-purge (service_role seulement). Date de pose : acquis_at, sinon date_intervention.
create or replace function public.pieces_a_purger(p_mois int, p_kinds text[])
returns table (id uuid, bucket text, path text) language sql stable security definer set search_path = public as
$$ select dd.id, dd.bucket, dd.path from public.dossier_documents dd join public.dossiers d on d.id = dd.dossier_id
    where dd.kind = any (p_kinds)
      and coalesce(d.acquis_at::date, case when d.date_intervention::date < current_date then d.date_intervention::date end) < current_date - make_interval(months => greatest(p_mois, 1))
    limit 2000 $$;
revoke all on function public.pieces_a_purger(int, text[]) from public, anon, authenticated;
grant execute on function public.pieces_a_purger(int, text[]) to service_role;

-- ===== 179_photos_equipement.sql =====
-- 179 · Photos de l'équipement du client (17/12/2026, Eco Habitat) : le bureau peut demander, depuis le CRM, une photo des radiateurs
-- (cl_bris_1), du chauffage actuel (cl_bris_2) et du ballon d'eau chaude (cl_bris_3). Le portail les montre seulement quand elles sont
-- demandées (statut « à refaire »). Facultatives : elles ne comptent pas dans les 3 pièces obligatoires.
create or replace function public.portal_completude(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare
  slots text[] := array['cl_carte_grise', 'cl_memo_assurance', 'cl_identite', 'cl_bris_1', 'cl_bris_2', 'cl_bris_3', 'cl_bris_4', 'cl_bris_5', 'cl_bris_6'];
  s text; n integer; lastp timestamptz; r public.client_photo_reviews; st text; msg text;
  out jsonb := '[]'::jsonb; recus integer := 0; d public.dossiers; formok boolean;
begin
  foreach s in array slots loop
    select count(*), max(p.server_time) into n, lastp from public.photos p where p.dossier_id = p_dossier and p.step_key = s and p.origine = 'client';
    if public.cee_slot_kind(s) is not null then
      select n + count(*), greatest(lastp, max(dd.created_at)) into n, lastp from public.dossier_documents dd
       where dd.dossier_id = p_dossier and dd.kind = public.cee_slot_kind(s);
    end if;
    select * into r from public.client_photo_reviews x where x.dossier_id = p_dossier and x.slot = s order by x.created_at desc limit 1;
    st := case when n = 0 then 'manquante' else 'recue' end; msg := null;
    if found and (lastp is null or r.created_at >= lastp) then
      if r.decision = 'a_refaire' then st := 'a_refaire'; msg := r.message; elsif n > 0 then st := 'validee'; end if;
    end if;
    if public.cee_slot_kind(s) is not null and n > 0 and st <> 'a_refaire' then recus := recus + 1; end if;   -- 3 pièces obligatoires
    out := out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('slot', s, 'photos', n, 'statut', st, 'message', msg)));
  end loop;
  select * into d from public.dossiers where id = p_dossier;
  formok := coalesce(btrim(d.client_nom), '') <> '' and coalesce(btrim(d.client_prenom), '') <> '' and coalesce(btrim(d.client_email), '') <> ''
        and coalesce(btrim(d.client_telephone), '') <> '' and coalesce(btrim(d.client_adresse), '') <> '';
  return jsonb_build_object('recus', recus, 'attendus', 3, 'form_ok', formok, 'date_ok', true, 'slots', out);
end $$;
