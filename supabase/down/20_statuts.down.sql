-- Retour arrière de 20_statuts.sql. À appliquer APRÈS le down 21, AVANT 19 et 18. Rejouable.
-- Les statuts nouveaux redeviennent les anciens : Infos client reçues → Nouveau ; Avant/Pendant/Après pose → En cours ; Annulé → Clos.
-- (Aucun dossier n'est supprimé ; le détail d'origine reste lisible dans le journal d'audit.)

drop view if exists public.dossiers_tech;
create view public.dossiers_tech with (security_barrier = true) as
select d.id, d.numero, d.statut, d.statut_change_at, d.technicien_id, d.created_at, d.updated_at,
       d.plaque, d.vin, d.marque, d.modele, d.annee, d.finition, d.equipements,
       d.client_nom, d.client_telephone, d.client_adresse,
       d.ref_pare_brise, d.date_intervention, d.creneau, d.calibrage_requis,
       d.calibration_status, d.calibration_note, d.calibration_at,
       d.sent_to_tech_at, d.tech_seen_at, d.tech_done_at, d.sent_to_calibreur_at,
       case when d.franchise is not null then 0::numeric end as franchise,
       case when d.date_declaration is not null then date '1970-01-01' end as date_declaration,
       d.calibration_conforme
  from public.dossiers d
 where d.technicien_id = auth.uid() and public.is_active();
revoke all on public.dossiers_tech from public, anon, authenticated;
grant select on public.dossiers_tech to authenticated;

create or replace function public.advance_status(p_dossier uuid, p_target text, p_lat double precision default null, p_lng double precision default null, p_acc real default null)
returns text language plpgsql security definer set search_path = public as
$$ declare
  ord text[] := array['Nouveau','Garantie vérifiée','Accord assureur','Planifié','En cours','Posé','Facturé','Payé','Clos'];
  d public.dossiers; ci int; ti int;
begin
  if not public.can_access_dossier(p_dossier) then raise exception 'accès refusé'; end if;
  if not public.valid_gps(p_lat, p_lng) then raise exception 'position invalide'; end if;
  select * into d from public.dossiers where id = p_dossier;
  ci := array_position(ord, d.statut); ti := array_position(ord, p_target);
  if ti is null then raise exception 'statut inconnu'; end if;
  if ti <= ci then return d.statut; end if;
  if not public.is_admin() then
    if d.sent_to_tech_at is null then raise exception 'Dossier non envoyé'; end if;
    if p_target = 'En cours' then
      if not public.tech_has_photos(p_dossier, 'avant')
         or not exists (select 1 from public.dossier_documents x where x.dossier_id = p_dossier and x.kind = 'cession' and x.signed)
         or not exists (select 1 from public.dossier_documents x where x.dossier_id = p_dossier and x.kind = 'ordre' and x.signed) then
        raise exception 'Étapes obligatoires manquantes';
      end if;
    elsif p_target = 'Posé' then
      if not public.tech_has_photos(p_dossier, 'apres') then raise exception 'Étapes obligatoires manquantes'; end if;
    else raise exception 'Statut réservé à l''administrateur'; end if;
  end if;
  update public.dossiers set statut = p_target, geo_lat = p_lat, geo_lng = p_lng, geo_acc = p_acc where id = p_dossier;
  return p_target;
end $$;

create or replace function public.tech_has_photos(p_dossier uuid, p_phase text) returns boolean
language sql stable security definer set search_path = public as
$$ select not exists (
     select unnest(case p_phase
        when 'avant' then array['av_face', 'av_vin', 'av_dommage_large', 'av_dommage_zoom', 'av_carrosserie']
                          || case when (select equipements ->> 'camera_adas' from public.dossiers where id = p_dossier) = 'oui' then array['av_camera'] else array[]::text[] end
        else array['pe_feuillure', 'pe_etiquette', 'pe_cordon', 'ap_pose', 'ap_vin', 'ap_moulures'] end)
     except select step_key from public.photos where dossier_id = p_dossier) $$;

create or replace function public.dossier_closed(p_dossier uuid) returns boolean language sql stable security definer set search_path = public as
$$ select coalesce((select statut in ('Clos', 'Payé', 'Facturé') from public.dossiers where id = p_dossier), false) $$;

create or replace function public.dossiers_guard() returns trigger language plpgsql as
$$ begin
  if new.numero is distinct from old.numero then raise exception 'Le numéro de dossier est immuable'; end if;
  if new.created_by is distinct from old.created_by then raise exception 'Créateur immuable'; end if;
  if current_user not in ('authenticated', 'anon') then return new; end if; -- appel interne (fonctions de l'application)
  if not public.is_admin() then raise exception 'Modification réservée à l''administrateur'; end if;
  return new;
end $$;

drop function if exists public.force_status(uuid, text, text, double precision, double precision, real);
drop trigger if exists dossiers_guard_insert on public.dossiers;
drop function if exists public.dossiers_guard_insert();

alter table public.dossiers drop constraint if exists dossiers_plaque_requise_chk;
update public.dossiers set plaque = 'A-RENSEIGNER' where plaque is null;
alter table public.dossiers alter column plaque set not null;

alter table public.dossiers drop constraint if exists dossiers_statut_fk;
update public.dossiers set statut = case statut
    when 'Infos client reçues' then 'Nouveau' when 'Avant pose' then 'En cours' when 'Pendant pose' then 'En cours'
    when 'Après pose' then 'En cours' when 'Annulé' then 'Clos' else statut end
  where statut in ('Infos client reçues', 'Avant pose', 'Pendant pose', 'Après pose', 'Annulé');
alter table public.dossiers drop constraint if exists dossiers_statut_check;
alter table public.dossiers add constraint dossiers_statut_check check (statut in
  ('Nouveau','Garantie vérifiée','Accord assureur','Planifié','En cours','Posé','Facturé','Payé','Clos'));
drop function if exists public.statut_ordre(text);
drop table if exists public.statuts;
