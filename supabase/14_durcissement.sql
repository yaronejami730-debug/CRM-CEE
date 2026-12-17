-- Étape 14 : durcissement après audit sécurité (13 agents). Rejouable. À lancer après 13_donnees_sensibles.sql.
-- Principes : le serveur ne croit rien de ce que dit le client ; le technicien n'a AUCUN accès direct à la table dossiers
-- (il lit une vue sans assurance ni montants et agit par fonctions) ; chaque écriture est bornée, tracée et horodatée par le serveur.

-- ===== 0. Utilitaires =====
-- « utilisateur final » = appel venant de l'API (rôle authenticated/anon), y compris dans une fonction SECURITY DEFINER
create or replace function public.is_end_user() returns boolean language sql stable as
$$ select coalesce(nullif(current_setting('role', true), 'none'), session_user) in ('authenticated', 'anon') $$;

create or replace function public.valid_gps(p_lat double precision, p_lng double precision) returns boolean language sql immutable as
$$ select (p_lat is null and p_lng is null) or (p_lat between -90 and 90 and p_lng between -180 and 180) $$;

-- Preuves minimales côté serveur : photos obligatoires présentes (avant / après)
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

-- ===== 1. Garde de la table dossiers : seuls l'admin et les fonctions internes écrivent (plus de drapeaux de session falsifiables) =====
create or replace function public.dossiers_guard() returns trigger language plpgsql as
$$ begin
  if new.numero is distinct from old.numero then raise exception 'Le numéro de dossier est immuable'; end if;
  if new.created_by is distinct from old.created_by then raise exception 'Créateur immuable'; end if;
  if current_user not in ('authenticated', 'anon') then return new; end if; -- appel interne (fonctions de l'application)
  if not public.is_admin() then raise exception 'Modification réservée à l''administrateur'; end if;
  return new;
end $$;

-- ===== 2. Le technicien n'a plus aucun accès direct à la table dossiers =====
drop policy if exists dossiers_tech_select on public.dossiers;
drop policy if exists dossiers_tech_update on public.dossiers;
drop policy if exists dossiers_tech_insert on public.dossiers;

-- Vue du technicien : ses dossiers, SANS assurance, franchise, montants, email, dates de sinistre.
-- Deux indicateurs masqués (0 / date fictive) pour que sa checklist sache seulement « renseigné ou non ».
drop view if exists public.dossiers_tech;
create view public.dossiers_tech with (security_barrier = true) as
select d.id, d.numero, d.statut, d.statut_change_at, d.technicien_id, d.created_at, d.updated_at,
       d.plaque, d.vin, d.marque, d.modele, d.annee, d.finition, d.equipements,
       d.client_nom, d.client_telephone, d.client_adresse,
       d.ref_pare_brise, d.date_intervention, d.creneau, d.calibrage_requis,
       d.calibration_status, d.calibration_note, d.calibration_at,
       d.sent_to_tech_at, d.tech_seen_at, d.tech_done_at, d.sent_to_calibreur_at,
       case when d.franchise is not null then 0::numeric end as franchise,
       case when d.date_declaration is not null then date '1970-01-01' end as date_declaration
  from public.dossiers d
 where d.technicien_id = auth.uid() and public.is_active();
revoke all on public.dossiers_tech from public, anon, authenticated;
grant select on public.dossiers_tech to authenticated;

-- Le technicien « ouvre » et « termine » par fonction (preuves minimales vérifiées côté serveur, heure du serveur)
create or replace function public.tech_mark(p_dossier uuid, p_seen boolean default false, p_done boolean default null,
  p_lat double precision default null, p_lng double precision default null, p_acc real default null)
returns void language plpgsql security definer set search_path = public as
$$ declare d public.dossiers;
begin
  if not public.can_access_dossier(p_dossier) or public.is_calibreur() then raise exception 'accès refusé'; end if;
  if not public.valid_gps(p_lat, p_lng) then raise exception 'position invalide'; end if;
  select * into d from public.dossiers where id = p_dossier;
  if d.statut in ('Clos', 'Payé', 'Facturé') and not public.is_admin() then raise exception 'Dossier clôturé'; end if;
  if p_seen and d.tech_seen_at is null then
    update public.dossiers set tech_seen_at = now(), geo_lat = p_lat, geo_lng = p_lng, geo_acc = p_acc where id = p_dossier;
  end if;
  if p_done is true and d.tech_done_at is null then
    if not public.is_admin() and not (public.tech_has_photos(p_dossier, 'avant') and public.tech_has_photos(p_dossier, 'apres')) then
      raise exception 'Photos obligatoires manquantes';
    end if;
    update public.dossiers set tech_done_at = now(), geo_lat = p_lat, geo_lng = p_lng, geo_acc = p_acc where id = p_dossier;
  elsif p_done is false and d.tech_done_at is not null then
    if not public.is_admin() and (d.sent_to_calibreur_at is not null or d.calibration_status is not null) then raise exception 'Dossier déjà transmis'; end if;
    update public.dossiers set tech_done_at = null, geo_lat = p_lat, geo_lng = p_lng, geo_acc = p_acc where id = p_dossier;
  end if;
end $$;

-- ===== 3. Avance de statut : preuves minimales, uniquement En cours / Posé pour un technicien =====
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

-- ===== 4. Calibrage : bornes, cadence, traçabilité de chaque réponse =====
create or replace function public.set_calibration(p_dossier uuid, p_result text, p_note text default null,
  p_lat double precision default null, p_lng double precision default null, p_acc real default null)
returns void language plpgsql security definer set search_path = public as
$$ declare d public.dossiers;
begin
  if not (public.can_calibrate(p_dossier) or public.is_admin()) then raise exception 'accès refusé'; end if;
  if p_result not in ('calibre', 'non_calibre') then raise exception 'résultat invalide'; end if;
  if p_result = 'non_calibre' and coalesce(btrim(p_note), '') = '' then raise exception 'Un motif est obligatoire quand le calibrage n''est pas réalisé'; end if;
  if length(coalesce(p_note, '')) > 1000 then raise exception 'Motif trop long'; end if;
  if not public.valid_gps(p_lat, p_lng) then raise exception 'position invalide'; end if;
  select * into d from public.dossiers where id = p_dossier;
  if not public.is_admin() then
    if d.statut in ('Clos', 'Payé', 'Facturé') then raise exception 'Dossier clôturé'; end if;
    if not (d.calibrage_requis or d.equipements ->> 'camera_adas' = 'oui') then raise exception 'Aucun calibrage prévu sur ce dossier'; end if;
    if d.calibration_at is not null and d.calibration_at > now() - interval '5 seconds' then raise exception 'Trop rapide, réessaie dans un instant'; end if;
  end if;
  update public.dossiers set calibration_status = p_result, calibration_note = nullif(btrim(p_note), ''), calibration_at = now(), calibration_by = auth.uid(),
         geo_lat = p_lat, geo_lng = p_lng, geo_acc = p_acc where id = p_dossier;
end $$;

-- Calibreur : plus de numéro de dossier ni de dates internes dans ce qu'il reçoit
create or replace function public.calibreur_dossiers() returns jsonb
language sql stable security definer set search_path = public as
$$ select coalesce(jsonb_agg(jsonb_build_object(
     'id', d.id, 'plaque', d.plaque, 'vin', d.vin, 'marque', d.marque, 'modele', d.modele, 'annee', d.annee,
     'finition', d.finition, 'equipements', d.equipements, 'ref_pare_brise', d.ref_pare_brise,
     'sent_to_calibreur_at', d.sent_to_calibreur_at,
     'calibration_status', d.calibration_status, 'calibration_note', d.calibration_note, 'calibration_at', d.calibration_at,
     'rapport_recu', exists (select 1 from public.dossier_documents x where x.dossier_id = d.id and x.kind = 'rapport_calibrage')
   ) order by d.sent_to_calibreur_at desc), '[]'::jsonb)
   from public.dossiers d where public.can_calibrate(d.id) $$;

create or replace function public.calibreur_photos(p_dossier uuid) returns jsonb
language sql stable security definer set search_path = public as
$$ select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'step_label', p.step_label, 'path', p.path_calibreur) order by p.step_key), '[]'::jsonb)
   from public.photos p
   where p.dossier_id = p_dossier and p.path_calibreur is not null and public.can_calibrate(p_dossier) and public.calibreur_photo_ok(p.step_key) $$;

create or replace function public.calibreur_file_ok(p_bucket text, p_name text) returns boolean
language sql stable security definer set search_path = public as
$$ select case p_bucket
     when 'photos' then exists (select 1 from public.photos p where p.path_calibreur = p_name and split_part(p_name, '/', 1) = p.dossier_id::text
                                  and public.can_calibrate(p.dossier_id) and public.calibreur_photo_ok(p.step_key))
     when 'dossier-docs' then exists (select 1 from public.dossier_documents d where d.path = p_name and d.kind = 'rapport_calibrage' and split_part(p_name, '/', 1) = d.dossier_id::text
                                  and public.can_calibrate(d.dossier_id))
     else false end $$;

-- ===== 5. Photos : le serveur impose heure, plaque, numéro, auteur et chemins =====
alter table public.photos drop constraint if exists photos_gps_chk;
alter table public.photos add constraint photos_gps_chk check (public.valid_gps(lat, lng) and length(step_label) <= 200);

create or replace function public.photos_check() returns trigger
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers;
begin
  if not public.is_end_user() then return new; end if;
  select * into d from public.dossiers where id = new.dossier_id;
  if not found then raise exception 'dossier introuvable'; end if;
  if d.statut in ('Clos', 'Payé', 'Facturé') and not public.is_admin() then raise exception 'Dossier clôturé'; end if;
  new.user_id := auth.uid(); new.plaque := d.plaque; new.numero := d.numero; new.server_time := now();
  if new.device_time > now() + interval '5 minutes' then raise exception 'Heure de capture invalide'; end if;
  if new.path_original <> new.dossier_id::text || '/' || new.id::text || '/original.jpg'
     or new.path_stamped <> new.dossier_id::text || '/' || new.id::text || '/stamped.jpg'
     or (new.path_calibreur is not null and new.path_calibreur <> new.dossier_id::text || '/' || new.id::text || '/calibreur.jpg') then
    raise exception 'Chemin de fichier invalide';
  end if;
  return new;
end $$;
drop trigger if exists photos_check on public.photos;
create trigger photos_check before insert on public.photos for each row execute function public.photos_check();

-- ===== 6. Checklist : bornes, horodatage serveur, pas de réécriture de la validation d'un autre =====
alter table public.checklist_items add column if not exists synced_at timestamptz;
alter table public.checklist_items drop constraint if exists items_limits_chk;
alter table public.checklist_items add constraint items_limits_chk check (
  public.valid_gps(lat, lng) and length(step_key) <= 80 and length(step_label) <= 200 and length(coalesce(note, '')) <= 2000
  and octet_length(coalesce(value::text, '')) <= 4096);

create or replace function public.items_check() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if not public.is_end_user() then return new; end if;
  if public.dossier_closed(new.dossier_id) and not public.is_admin() then raise exception 'Dossier clôturé'; end if;
  if new.step_key = 'p4_calibrage' and not public.is_admin() then raise exception 'Étape réservée au calibreur'; end if;
  if new.done_at > now() + interval '5 minutes' then new.done_at := now(); end if;
  new.synced_at := now();
  return new;
end $$;
drop trigger if exists items_check on public.checklist_items;
create trigger items_check before insert or update on public.checklist_items for each row execute function public.items_check();

drop policy if exists items_update on public.checklist_items;
create policy items_update on public.checklist_items for update to authenticated
  using (public.can_access_dossier(dossier_id) and (done_by = auth.uid() or public.is_admin()))
  with check (done_by = auth.uid() and public.can_access_dossier(dossier_id));

-- ===== 7. Documents : un seul chemin d'insertion, borné ; le calibreur ne peut déposer qu'un rapport dans SON dossier =====
alter table public.dossier_documents drop constraint if exists ddocs_limits_chk;
alter table public.dossier_documents add constraint ddocs_limits_chk check (
  public.valid_gps(lat, lng) and length(label) <= 200 and length(coalesce(signer_name, '')) <= 120
  and (sha256 is null or sha256 ~ '^[0-9a-f]{64}$') and (size is null or size between 0 and 104857600));

drop policy if exists ddocs_insert on public.dossier_documents;
drop policy if exists ddocs_calibreur_insert on public.dossier_documents;
create policy ddocs_insert on public.dossier_documents for insert to authenticated with check (
  created_by = auth.uid() and numero is null and kind <> 'facture'
  and ((public.can_access_dossier(dossier_id) and (kind <> 'rapport_calibrage' or public.is_admin()))
       or (kind = 'rapport_calibrage' and signed = false and public.can_calibrate(dossier_id))));

create or replace function public.ddocs_check() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if not public.is_end_user() then return new; end if;
  if public.dossier_closed(new.dossier_id) and not public.is_admin() then raise exception 'Dossier clôturé'; end if;
  if split_part(new.path, '/', 1) <> new.dossier_id::text or new.path ~ '\.\.' then raise exception 'Chemin de fichier invalide'; end if;
  if new.signed and (new.sha256 is null or new.signer_name is null or new.signed_at is null) then raise exception 'Signature incomplète'; end if;
  if new.signed_at is not null and new.signed_at > now() + interval '5 minutes' then raise exception 'Heure de signature invalide'; end if;
  new.created_by := auth.uid();
  return new;
end $$;
drop trigger if exists ddocs_check on public.dossier_documents;
create trigger ddocs_check before insert on public.dossier_documents for each row execute function public.ddocs_check();

-- ===== 8. Exports : administrateur seulement, bornés =====
alter table public.dossier_exports drop constraint if exists exports_limits_chk;
alter table public.dossier_exports add constraint exports_limits_chk check (
  public.valid_gps(lat, lng) and length(filename) <= 200 and (sha256 is null or sha256 ~ '^[0-9a-f]{64}$') and (size is null or size between 0 and 5368709120));
drop policy if exists exports_insert on public.dossier_exports;
create policy exports_insert on public.dossier_exports for insert to authenticated
  with check (created_by = auth.uid() and public.is_admin());
drop policy if exists exports_files_insert on storage.objects;
create policy exports_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'exports' and public.is_admin() and name ~ '^[0-9a-f-]{36}/[^/]+\.zip$' and name !~ '\.\.');

-- ===== 9. Stockage : noms de fichiers stricts (pas de fichier parasite, pas de « .. ») =====
drop policy if exists photos_files_insert on storage.objects;
create policy photos_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and public.can_access_dossier(((storage.foldername(name))[1])::uuid)
              and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/(original|stamped|calibreur)\.jpg$');
drop policy if exists ddocs_files_insert on storage.objects;
create policy ddocs_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'dossier-docs'
              and (public.can_access_dossier(((storage.foldername(name))[1])::uuid) or public.can_calibrate(((storage.foldername(name))[1])::uuid))
              and name ~ '^[0-9a-f-]{36}/([0-9a-f-]{36}\.[a-z0-9]{1,8}|[0-9a-f-]{36}/facture\.pdf)$');

-- ===== 10. Comptes, réglages et modèles : rien pour un compte inactif ; nouveaux comptes inactifs par défaut =====
alter table public.profiles alter column active set default false;
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or (public.is_active() and not public.is_calibreur()));
drop policy if exists settings_select on public.app_settings;
create policy settings_select on public.app_settings for select to authenticated using (public.is_active() and not public.is_calibreur());
drop policy if exists tpl_select on public.checklist_templates;
create policy tpl_select on public.checklist_templates for select to authenticated using (public.is_active() and not public.is_calibreur());

-- ===== 11. Journal d'audit : changements de rôle tracés ; plus de nom de signataire ni de fichier ; anonymisation RGPD contrôlée =====
create or replace function public.profiles_audit() returns trigger
language plpgsql security definer set search_path = public as
$$ declare changed text[];
begin
  select array_agg(n.key order by n.key) into changed from jsonb_each(to_jsonb(new)) n join jsonb_each(to_jsonb(old)) o using (key)
   where n.value is distinct from o.value and n.key in ('role', 'active', 'contact_id', 'nom');
  if changed is not null then
    insert into public.audit_log (dossier_id, user_id, action, details)
    values (null, auth.uid(), 'profil', jsonb_build_object('cible', new.id, 'champs', to_jsonb(changed), 'role', new.role, 'actif', new.active));
  end if;
  return new;
end $$;
drop trigger if exists profiles_audit on public.profiles;
create trigger profiles_audit after update on public.profiles for each row execute function public.profiles_audit();

create or replace function public.ddocs_audit() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if tg_op = 'INSERT' then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.dossier_id, new.created_by, case when new.signed then 'signature' else 'document' end,
            jsonb_build_object('type', new.kind, 'sha256', new.sha256), new.lat, new.lng, new.accuracy);
  else
    insert into audit_log (dossier_id, user_id, action, details)
    values (old.dossier_id, auth.uid(), 'document_supprime', jsonb_build_object('type', old.kind));
  end if;
  return coalesce(new, old);
end $$;

create or replace function public.exports_audit() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if tg_op = 'INSERT' then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.dossier_id, new.created_by, 'export', jsonb_build_object('type', new.kind, 'sha256', new.sha256), new.lat, new.lng, new.accuracy);
  else
    insert into audit_log (dossier_id, user_id, action, details)
    values (old.dossier_id, auth.uid(), 'export_supprime', jsonb_build_object('type', old.kind));
  end if;
  return coalesce(new, old);
end $$;

create or replace function public.dossiers_audit() returns trigger
language plpgsql security definer set search_path = public as
$$ declare changed text[];
begin
  if tg_op = 'INSERT' then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'creation', jsonb_build_object('numero', new.numero), new.geo_lat, new.geo_lng, new.geo_acc);
    return new;
  elsif tg_op = 'DELETE' then
    insert into audit_log (dossier_id, user_id, action, details)
    values (old.id, auth.uid(), 'dossier_supprime', jsonb_build_object('numero', old.numero));
    return old;
  end if;
  if new.statut is distinct from old.statut then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'statut', jsonb_build_object('de', old.statut, 'vers', new.statut), new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  select array_agg(n.key order by n.key) into changed
    from jsonb_each(to_jsonb(new)) n join jsonb_each(to_jsonb(old)) o using (key)
   where n.value is distinct from o.value
     and n.key not in ('updated_at', 'statut_change_at', 'geo_lat', 'geo_lng', 'geo_acc', 'statut',
                       'sent_to_tech_at', 'tech_seen_at', 'tech_done_at', 'sent_to_calibreur_at',
                       'calibration_status', 'calibration_note', 'calibration_at', 'calibration_by');
  if changed is not null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'modification', jsonb_build_object('champs', to_jsonb(changed)), new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  if new.sent_to_tech_at is distinct from old.sent_to_tech_at and new.sent_to_tech_at is not null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'envoi_technicien', null, new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  if new.tech_seen_at is distinct from old.tech_seen_at and old.tech_seen_at is null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'ouverture_technicien', null, new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  if new.tech_done_at is distinct from old.tech_done_at then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), case when new.tech_done_at is not null then 'intervention_terminee' else 'intervention_rouverte' end, null, new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  if new.sent_to_calibreur_at is distinct from old.sent_to_calibreur_at and new.sent_to_calibreur_at is not null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'envoi_calibreur', null, new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  -- chaque réponse du calibreur est tracée (même résultat identique, même motif modifié)
  if new.calibration_at is distinct from old.calibration_at and new.calibration_at is not null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'calibrage', jsonb_build_object('resultat', new.calibration_status), new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  return new;
end $$;

-- Anonymisation RGPD des lignes d'audit d'un dossier SUPPRIMÉ : on garde l'évènement (type, date), on retire position et détails
create or replace function public.audit_immutable() returns trigger language plpgsql as
$$ begin
  if tg_op = 'UPDATE' and current_user not in ('authenticated', 'anon') and coalesce(current_setting('app.audit_purge', true), '') = '1'
     and new.id = old.id and new.action = old.action and new.created_at = old.created_at and new.dossier_id is not distinct from old.dossier_id then
    return new;
  end if;
  raise exception 'audit_log est en lecture seule';
end $$;

create or replace function public.purge_audit(p_dossier uuid) returns integer
language plpgsql security definer set search_path = public as
$$ declare n integer;
begin
  if not public.is_admin() then raise exception 'accès refusé'; end if;
  if exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'Le dossier existe encore : supprime-le d''abord'; end if;
  perform set_config('app.audit_purge', '1', true);
  update public.audit_log set details = jsonb_build_object('anonymise', true), lat = null, lng = null, accuracy = null, user_id = null where dossier_id = p_dossier;
  get diagnostics n = row_count;
  perform set_config('app.audit_purge', '', true);
  return n;
end $$;

-- ===== 12. Numéros de dossier : plus de séquence exposée =====
create or replace function public.next_dossier_numero() returns text
language plpgsql security definer set search_path = public as
$$ begin
  if public.is_end_user() and not public.is_admin() then raise exception 'accès refusé'; end if;
  return 'D-' || to_char(now(), 'YY') || '-' || lpad(nextval('public.dossier_num_seq')::text, 4, '0');
end $$;
alter table public.dossiers alter column numero set default public.next_dossier_numero();
revoke all on sequence public.dossier_num_seq from authenticated, anon;

-- ===== 13. Facture : empreinte et taille validées =====
create or replace function public.finalize_invoice(p_id uuid, p_sha text, p_size bigint) returns void
language plpgsql security definer set search_path = public as
$$ begin
  if not public.is_admin() then raise exception 'Facturation réservée à l''administrateur'; end if;
  if p_sha !~ '^[0-9a-f]{64}$' or p_size is null or p_size <= 0 then raise exception 'empreinte ou taille invalide'; end if;
  update public.dossier_documents set sha256 = p_sha, size = p_size where id = p_id and kind = 'facture' and sha256 is null;
end $$;

-- ===== 14. Moindre privilège (suite) : journal, exports, factures, réglages =====
-- Journal d'audit : réservé à l'administrateur (le technicien n'en a pas besoin)
drop policy if exists audit_select on public.audit_log;
create policy audit_select on public.audit_log for select to authenticated using (public.is_admin());
-- Exports : l'administrateur seul les voit (lignes et fichiers)
drop policy if exists exports_select on public.dossier_exports;
create policy exports_select on public.dossier_exports for select to authenticated using (public.is_admin());
drop policy if exists exports_files_select on storage.objects;
create policy exports_files_select on storage.objects for select to authenticated using (bucket_id = 'exports' and public.is_admin());
-- Les lignes de facture ne sont visibles que de l'administrateur
drop policy if exists ddocs_select on public.dossier_documents;
create policy ddocs_select on public.dossier_documents for select to authenticated
  using (public.can_access_dossier(dossier_id) and (kind <> 'facture' or public.is_admin()));
-- Réglages : un non-admin ne lit que ce dont il a besoin pour signer (société, modèles de cession et d'ordre)
drop policy if exists settings_select on public.app_settings;
create policy settings_select on public.app_settings for select to authenticated
  using (public.is_admin() or (public.is_active() and not public.is_calibreur() and key in ('societe', 'tpl_cession', 'tpl_ordre')));
drop policy if exists tpl_select on public.checklist_templates;
create policy tpl_select on public.checklist_templates for select to authenticated
  using (public.is_admin() or (active and public.is_active() and not public.is_calibreur()));

-- ===== 15. Quotas par dossier (contre le remplissage abusif) =====
create or replace function public.quota_check(p_table text, p_dossier uuid) returns void
language plpgsql security definer set search_path = public as
$$ declare n int; lim int;
begin
  if p_table = 'photos' then select count(*) into n from public.photos where dossier_id = p_dossier; lim := 80;
  elsif p_table = 'items' then select count(*) into n from public.checklist_items where dossier_id = p_dossier; lim := 150;
  else select count(*) into n from public.dossier_documents where dossier_id = p_dossier; lim := 60; end if;
  if n >= lim then raise exception 'Limite atteinte pour ce dossier (%)', p_table; end if;
end $$;

create or replace function public.photos_quota() returns trigger language plpgsql as
$$ begin if public.is_end_user() then perform public.quota_check('photos', new.dossier_id); end if; return new; end $$;
drop trigger if exists photos_quota on public.photos;
create trigger photos_quota before insert on public.photos for each row execute function public.photos_quota();

create or replace function public.items_quota() returns trigger language plpgsql as
$$ begin if public.is_end_user() then perform public.quota_check('items', new.dossier_id); end if; return new; end $$;
drop trigger if exists items_quota on public.checklist_items;
create trigger items_quota before insert on public.checklist_items for each row execute function public.items_quota();

create or replace function public.ddocs_quota() returns trigger language plpgsql as
$$ begin if public.is_end_user() then perform public.quota_check('docs', new.dossier_id); end if; return new; end $$;
drop trigger if exists ddocs_quota on public.dossier_documents;
create trigger ddocs_quota before insert on public.dossier_documents for each row execute function public.ddocs_quota();

-- ===== Dernière étape (à garder EN DERNIER) : droits d'exécution =====
revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.is_admin(), public.is_active(), public.is_calibreur(), public.can_access_dossier(uuid), public.can_calibrate(uuid),
  public.calibreur_photo_ok(text), public.calibreur_dossiers(), public.calibreur_photos(uuid), public.calibreur_rapports(uuid),
  public.calibreur_file_ok(text, text),
  public.advance_status(uuid, text, double precision, double precision, real),
  public.set_calibration(uuid, text, text, double precision, double precision, real),
  public.tech_mark(uuid, boolean, boolean, double precision, double precision, real),
  public.purge_audit(uuid), public.next_dossier_numero(),
  public.issue_invoice(uuid), public.finalize_invoice(uuid, text, bigint)
to authenticated;
