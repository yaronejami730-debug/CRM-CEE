-- Étape 20 (lot 0) : statuts (une seule source), vue simplifiée du technicien, forçage tracé. Rejouable. À lancer après 19_roles_operateur.sql.
-- Retour arrière : down/20_statuts.down.sql
--  * table `statuts` : liste, ordre et libellé technicien de chaque statut (remplace la contrainte CHECK et le tableau codé en dur)
--  * « En cours » (ancien) devient « Avant pose » ; la valeur « En cours » reste acceptée (obsolète)
--  * le statut ne change que par advance_status (automatique) ou force_status (super administrateur, motif obligatoire)
--  * le technicien ne reçoit plus le statut brut : sa vue expose `statut_technicien`

create table if not exists public.statuts (
  key text primary key,
  ordre integer,                                    -- rang dans le parcours ; null = hors parcours (Annulé)
  technicien text not null check (technicien in ('Ouvert', 'Avant pose', 'Pendant pose', 'Après pose', 'Posé', 'Clos')),
  legacy boolean not null default false             -- obsolète : accepté en base, jamais proposé
);
alter table public.statuts enable row level security;
drop policy if exists statuts_select on public.statuts;
create policy statuts_select on public.statuts for select to authenticated using (true);   -- aucune écriture par l'API
revoke all on public.statuts from anon;
revoke insert, update, delete on public.statuts from authenticated;

insert into public.statuts (key, ordre, technicien, legacy) values
  ('Nouveau', 10, 'Ouvert', false),
  ('Infos client reçues', 20, 'Ouvert', false),
  ('Garantie vérifiée', 30, 'Ouvert', false),
  ('Accord assureur', 40, 'Ouvert', false),
  ('Planifié', 50, 'Ouvert', false),
  ('En cours', 55, 'Avant pose', true),
  ('Avant pose', 60, 'Avant pose', false),
  ('Pendant pose', 70, 'Pendant pose', false),
  ('Après pose', 80, 'Après pose', false),
  ('Posé', 90, 'Posé', false),
  ('Facturé', 100, 'Posé', false),
  ('Payé', 110, 'Posé', false),
  ('Clos', 120, 'Clos', false),
  ('Annulé', null, 'Clos', false)
on conflict (key) do update set ordre = excluded.ordre, technicien = excluded.technicien, legacy = excluded.legacy;

-- La contrainte CHECK est remplacée par une clé étrangère vers la table de référence
alter table public.dossiers drop constraint if exists dossiers_statut_check;
alter table public.dossiers drop constraint if exists dossiers_statut_fk;
alter table public.dossiers add constraint dossiers_statut_fk foreign key (statut) references public.statuts(key) on update cascade;

-- Dossiers existants « En cours » → « Avant pose » (tracé dans le journal par le déclencheur habituel)
update public.dossiers set statut = 'Avant pose' where statut = 'En cours';

-- Plaque facultative à l'ouverture (saisie minimale), exigée à partir de « Planifié »
alter table public.dossiers alter column plaque drop not null;
alter table public.dossiers drop constraint if exists dossiers_plaque_requise_chk;
alter table public.dossiers add constraint dossiers_plaque_requise_chk
  check (plaque is not null or statut in ('Nouveau', 'Infos client reçues', 'Garantie vérifiée', 'Accord assureur', 'Annulé'));

create or replace function public.statut_ordre(p_statut text) returns integer
language sql stable as $$ select ordre from public.statuts where key = p_statut $$;

create or replace function public.dossier_closed(p_dossier uuid) returns boolean language sql stable security definer set search_path = public as
$$ select coalesce((select statut in ('Clos', 'Payé', 'Facturé', 'Annulé') from public.dossiers where id = p_dossier), false) $$;

-- Preuves minimales côté serveur. Phases : avant, pendant (photos pe_*), apres (pe_* + ap_*, comme avant le lot 0)
create or replace function public.tech_has_photos(p_dossier uuid, p_phase text) returns boolean
language sql stable security definer set search_path = public as
$$ select not exists (
     select unnest(case p_phase
        when 'avant' then array['av_face', 'av_vin', 'av_dommage_large', 'av_dommage_zoom', 'av_carrosserie']
                          || case when (select equipements ->> 'camera_adas' from public.dossiers where id = p_dossier) = 'oui' then array['av_camera'] else array[]::text[] end
        when 'pendant' then array['pe_feuillure', 'pe_etiquette', 'pe_cordon']
        else array['pe_feuillure', 'pe_etiquette', 'pe_cordon', 'ap_pose', 'ap_vin', 'ap_moulures'] end)
     except select step_key from public.photos where dossier_id = p_dossier) $$;

-- ===== Garde de la table dossiers =====
--  * le statut ne se modifie jamais par UPDATE direct (même super administrateur) : uniquement advance_status / force_status
--  * super administrateur et opérateur modifient le reste ; les autres rôles n'ont aucun accès en écriture
create or replace function public.dossiers_guard() returns trigger language plpgsql as
$$ begin
  if new.numero is distinct from old.numero then raise exception 'Le numéro de dossier est immuable'; end if;
  if new.created_by is distinct from old.created_by then raise exception 'Créateur immuable'; end if;
  if current_user not in ('authenticated', 'anon') then return new; end if; -- appel interne (fonctions de l'application)
  if new.statut is distinct from old.statut then raise exception 'Le statut ne se modifie que par les fonctions dédiées (avancer ou forcer)'; end if;
  if not public.is_staff() then raise exception 'Modification réservée à l''administrateur'; end if;
  return new;
end $$;

-- À la création, le statut est « Nouveau » (un autre statut passe par advance_status / force_status)
create or replace function public.dossiers_guard_insert() returns trigger language plpgsql as
$$ begin
  if current_user in ('authenticated', 'anon') and new.statut <> 'Nouveau' then raise exception 'Un dossier démarre au statut « Nouveau »'; end if;
  return new;
end $$;
drop trigger if exists dossiers_guard_insert on public.dossiers;
create trigger dossiers_guard_insert before insert on public.dossiers for each row execute function public.dossiers_guard_insert();

-- ===== Avance automatique (jamais en arrière) =====
--  super administrateur : toute étape du parcours. Opérateur : étapes de gestion. Technicien : Avant pose / Pendant pose / Après pose / Posé avec preuves.
--  « Annulé » et les statuts obsolètes ne s'obtiennent pas par cette fonction.
create or replace function public.advance_status(p_dossier uuid, p_target text, p_lat double precision default null, p_lng double precision default null, p_acc real default null)
returns text language plpgsql security definer set search_path = public as
$$ declare
  d public.dossiers; ci int; ti int; leg boolean;
begin
  if not public.can_access_dossier(p_dossier) then raise exception 'accès refusé'; end if;
  if not public.valid_gps(p_lat, p_lng) then raise exception 'position invalide'; end if;
  select * into d from public.dossiers where id = p_dossier;
  select ordre, legacy into ti, leg from public.statuts where key = p_target;
  if not found then raise exception 'statut inconnu'; end if;
  if leg then raise exception 'Statut obsolète'; end if;
  if ti is null then raise exception 'Statut réservé à l''administrateur'; end if;
  ci := public.statut_ordre(d.statut);
  if ci is null then return d.statut; end if;        -- dossier annulé : il n'avance plus
  if ti <= ci then return d.statut; end if;
  if ti >= 50 and d.plaque is null then raise exception 'Plaque d''immatriculation requise'; end if;
  if public.is_admin() then null;
  elsif public.is_operateur() then
    if p_target <> all (array['Infos client reçues', 'Garantie vérifiée', 'Accord assureur', 'Planifié', 'Facturé', 'Payé', 'Clos']) then
      raise exception 'Statut réservé au technicien ou à l''administrateur';
    end if;
  else
    if d.sent_to_tech_at is null then raise exception 'Dossier non envoyé'; end if;
    if p_target = 'Avant pose' then null;
    elsif p_target = 'Pendant pose' then
      if not public.tech_has_photos(p_dossier, 'avant') then raise exception 'Étapes obligatoires manquantes'; end if;
    elsif p_target = 'Après pose' then
      if not public.tech_has_photos(p_dossier, 'pendant') then raise exception 'Étapes obligatoires manquantes'; end if;
    elsif p_target = 'Posé' then
      if not public.tech_has_photos(p_dossier, 'apres') then raise exception 'Étapes obligatoires manquantes'; end if;
    else raise exception 'Statut réservé à l''administrateur'; end if;
  end if;
  perform set_config('app.status_action', 'avance', true);   -- (n'autorise rien : sert seulement à étiqueter le journal)
  perform set_config('app.status_motif', '', true);
  update public.dossiers set statut = p_target, geo_lat = p_lat, geo_lng = p_lng, geo_acc = p_acc where id = p_dossier;
  perform set_config('app.status_action', '', true);
  return p_target;
end $$;

-- ===== Forçage : super administrateur uniquement, motif obligatoire, tracé (action « statut_force ») =====
create or replace function public.force_status(p_dossier uuid, p_statut text, p_motif text,
  p_lat double precision default null, p_lng double precision default null, p_acc real default null)
returns text language plpgsql security definer set search_path = public as
$$ declare d public.dossiers; m text := btrim(coalesce(p_motif, ''));
begin
  if not public.is_super_admin() then raise exception 'Forcer un statut est réservé au super administrateur'; end if;
  if length(m) < 3 then raise exception 'Un motif est obligatoire pour forcer un statut'; end if;
  if length(m) > 500 then raise exception 'Motif trop long'; end if;
  if not public.valid_gps(p_lat, p_lng) then raise exception 'position invalide'; end if;
  if not exists (select 1 from public.statuts where key = p_statut and not legacy) then raise exception 'Statut inconnu ou obsolète'; end if;
  select * into d from public.dossiers where id = p_dossier for update;
  if not found then raise exception 'dossier introuvable'; end if;
  if d.statut = p_statut then raise exception 'Le dossier est déjà à ce statut'; end if;
  if coalesce(public.statut_ordre(p_statut), 0) >= 50 and d.plaque is null then raise exception 'Plaque d''immatriculation requise'; end if;
  perform set_config('app.status_action', 'force', true);
  perform set_config('app.status_motif', m, true);
  update public.dossiers set statut = p_statut, geo_lat = p_lat, geo_lng = p_lng, geo_acc = p_acc where id = p_dossier;
  perform set_config('app.status_action', '', true);
  perform set_config('app.status_motif', '', true);
  return p_statut;
end $$;

-- ===== Vue du technicien : statut simplifié, jamais le statut brut (Facturé, Payé…) =====
drop view if exists public.dossiers_tech;
create view public.dossiers_tech with (security_barrier = true) as
select d.id, d.numero, s.technicien as statut_technicien, d.statut_change_at, d.technicien_id, d.created_at, d.updated_at,
       d.plaque, d.vin, d.marque, d.modele, d.annee, d.finition, d.equipements,
       d.client_nom, d.client_prenom, d.client_telephone, d.client_adresse,
       d.ref_pare_brise, d.date_intervention, d.heure_intervention, d.creneau, d.calibrage_requis, d.calibrage_statut,
       d.calibration_status, d.calibration_note, d.calibration_at,
       d.sent_to_tech_at, d.tech_seen_at, d.tech_done_at, d.sent_to_calibreur_at,
       case when d.franchise is not null then 0::numeric end as franchise,
       case when d.date_declaration is not null then date '1970-01-01' end as date_declaration,
       d.calibration_conforme
  from public.dossiers d
  left join public.statuts s on s.key = d.statut
 where d.technicien_id = auth.uid() and public.is_active();
revoke all on public.dossiers_tech from public, anon, authenticated;
grant select on public.dossiers_tech to authenticated;

revoke execute on function public.statut_ordre(text), public.force_status(uuid, text, text, double precision, double precision, real),
  public.dossiers_guard_insert() from public, anon;
grant execute on function public.statut_ordre(text), public.force_status(uuid, text, text, double precision, double precision, real) to authenticated;
