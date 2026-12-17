-- 26/11/2026 : app de saisie avec barre à gauche (Dashboard · Dossiers · Leads), leads des pubs Meta / Google, relances du bureau toutes les 2 h.
-- 1. Un lead de pub peut arriver SANS téléphone (e-mail ou plaque seulement) : la clé d'unicité devient le téléphone, sinon l'e-mail, sinon la plaque.
-- 2. Nouveau type d'alerte « suivi » (relances du bureau toutes les 2 h : documents à envoyer à Réseau Glace, client accepté à appeler…).
-- 3. Tableau de bord de l'app de saisie enrichi : dossiers par étape, leads (reçus, à traiter, transformés en dossier, délai), interventions à venir.

-- ===== 1. Leads sans téléphone =====
alter table public.leads alter column telephone drop not null;
alter table public.leads drop constraint if exists leads_telephone_check;
alter table public.leads add constraint leads_telephone_check check (telephone is null or length(telephone) between 6 and 30);

create or replace function public.leads_prepare() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if coalesce(btrim(new.telephone), '') <> '' then
    new.phone_norm := public.phone_digits(new.telephone);
    if length(new.phone_norm) < 6 then raise exception 'Numéro de téléphone invalide'; end if;
  elsif coalesce(btrim(new.email), '') <> '' then
    new.telephone := null; new.phone_norm := 'mail:' || lower(btrim(new.email));
  elsif coalesce(btrim(new.plaque), '') <> '' then
    new.telephone := null; new.phone_norm := 'plaque:' || upper(regexp_replace(new.plaque, '[^A-Za-z0-9]', '', 'g'));
  else
    raise exception 'Lead sans téléphone, e-mail ni plaque';
  end if;
  new.updated_at := now();
  if tg_op = 'INSERT' then
    if exists (select 1 from public.lead_optouts where phone_hash = public.phone_hash(new.phone_norm)) then
      new.do_not_contact := true; new.dnc_reason := 'Opposition déjà enregistrée'; new.dnc_at := now(); new.statut := 'Perdu';
    end if;
  else
    if new.do_not_contact and not old.do_not_contact then
      new.dnc_at := now(); new.locked_by := null; new.locked_until := null;
      insert into public.lead_optouts (phone_hash) values (public.phone_hash(new.phone_norm)) on conflict do nothing;
    elsif not new.do_not_contact and old.do_not_contact then
      if coalesce(btrim(new.dnc_reason), '') = '' or new.dnc_reason is not distinct from old.dnc_reason then raise exception 'Motif obligatoire pour lever une opposition'; end if;
      delete from public.lead_optouts where phone_hash = public.phone_hash(new.phone_norm);
      new.dnc_at := null;
    end if;
  end if;
  if new.do_not_contact then new.locked_by := null; new.locked_until := null; end if;
  return new;
end $$;

create index if not exists leads_a_traiter_idx on public.leads (kind, created_at desc) where dossier_id is null and not do_not_contact;

-- ===== 2. Alerte « suivi » =====
alter table public.saisie_alertes drop constraint if exists saisie_alertes_type_check;
alter table public.saisie_alertes add constraint saisie_alertes_type_check check (type in ('message', 'piece', 'declaration', 'relance', 'rappel', 'photos', 'appel', 'etape', 'technicien', 'suivi'));

-- Dossiers à relancer côté bureau (lu par la fonction relance-lien, toutes les 2 h de 8 h à 21 h) :
--   rg_a_envoyer : carte grise + attestation reçues (étape Instruction Réseau Glace) mais aucun n° Réseau Glace : pas encore envoyé à Réseau Glace
--   a_appeler    : l'assurance a accepté (Acceptation assurance / Faire signer / Organiser l'intervention), aucune date d'intervention
-- Seulement si le dossier est dans cette étape depuis plus de 2 h.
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
     and ((etape_bureau = 'attente_verif_rg' and rg_dossier is null)
       or (etape_bureau in ('acceptation', 'signature', 'intervention') and date_intervention is null))
   order by depuis
$$;
revoke all on function public.saisie_a_relancer() from public, anon, authenticated;
grant execute on function public.saisie_a_relancer() to service_role;

-- ===== 3. Tableau de bord =====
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
     where ch.quoi = 'etape' and ch.apres = 'attente_verif_rg' and ch.created_at > now() - interval '15 days'
     order by ch.dossier_id, (ch.created_at at time zone 'Europe/Paris')::date, ch.created_at),
  -- délai Réseau Glace → accord de l'assurance (première entrée en « Instruction Réseau Glace » puis première étape d'après)
  rga as (
    select ch.dossier_id, min(ch.created_at) filter (where ch.apres = 'attente_verif_rg') as entre,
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
    'rg_en_cours', (select count(*) from public.dossiers where purged_at is null and etape_bureau = 'attente_verif_rg'),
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
revoke all on function public.saisie_stats() from public, anon, authenticated;
grant execute on function public.saisie_stats() to service_role;
