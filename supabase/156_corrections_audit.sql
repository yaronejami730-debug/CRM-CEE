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
