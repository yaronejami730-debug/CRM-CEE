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
