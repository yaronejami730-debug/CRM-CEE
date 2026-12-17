-- Étape 15 : le calibreur prend SES photos (avant / pendant / après / rapport de calibrage) et atteste la conformité constructeur. Rejouable.
-- À lancer après 14_durcissement.sql.

alter table public.dossiers add column if not exists calibration_conforme boolean;

-- Photos du calibreur : types « cal_* » uniquement, sur SON dossier ; le technicien n'en prend pas
drop policy if exists photos_insert on public.photos;
create policy photos_insert on public.photos for insert to authenticated with check (
  user_id = auth.uid() and (
    (step_key not like 'cal\_%' and public.can_access_dossier(dossier_id))
    or (step_key like 'cal\_%' and (public.is_admin() or public.can_calibrate(dossier_id)))));

drop policy if exists photos_files_insert on storage.objects;
create policy photos_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'photos'
              and (public.can_access_dossier(((storage.foldername(name))[1])::uuid) or public.can_calibrate(((storage.foldername(name))[1])::uuid))
              and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/(original|stamped|calibreur)\.jpg$');

-- Le calibreur voit les photos utiles du technicien ET les siennes
create or replace function public.calibreur_photo_ok(step text) returns boolean language sql immutable as
$$ select step = any (array['av_vin', 'av_camera', 'pe_etiquette', 'ap_pose', 'ap_vin', 'ap_calibrage']) or step like 'cal\_%' $$;

create or replace function public.calibreur_photos(p_dossier uuid) returns jsonb
language sql stable security definer set search_path = public as
$$ select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'step_key', p.step_key, 'step_label', p.step_label, 'path', p.path_calibreur) order by p.step_key), '[]'::jsonb)
   from public.photos p
   where p.dossier_id = p_dossier and p.path_calibreur is not null and public.can_calibrate(p_dossier) and public.calibreur_photo_ok(p.step_key) $$;

-- Réponse « calibré » : exige la photo du rapport de calibrage ET l'attestation de conformité constructeur
drop function if exists public.set_calibration(uuid, text, text, double precision, double precision, real);
create or replace function public.set_calibration(p_dossier uuid, p_result text, p_note text default null,
  p_lat double precision default null, p_lng double precision default null, p_acc real default null, p_conforme boolean default false)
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
    if p_result = 'calibre' then
      if not coalesce(p_conforme, false) then raise exception 'Confirme que le calibrage respecte les préconisations du constructeur'; end if;
      if not exists (select 1 from public.photos where dossier_id = p_dossier and step_key = 'cal_rapport') then raise exception 'Photo du rapport de calibrage obligatoire'; end if;
    end if;
  end if;
  update public.dossiers set calibration_status = p_result, calibration_note = nullif(btrim(p_note), ''), calibration_at = now(), calibration_by = auth.uid(),
         calibration_conforme = case when p_result = 'calibre' then coalesce(p_conforme, false) else null end,
         geo_lat = p_lat, geo_lng = p_lng, geo_acc = p_acc where id = p_dossier;
end $$;

create or replace function public.calibreur_dossiers() returns jsonb
language sql stable security definer set search_path = public as
$$ select coalesce(jsonb_agg(jsonb_build_object(
     'id', d.id, 'plaque', d.plaque, 'vin', d.vin, 'marque', d.marque, 'modele', d.modele, 'annee', d.annee,
     'finition', d.finition, 'equipements', d.equipements, 'ref_pare_brise', d.ref_pare_brise,
     'sent_to_calibreur_at', d.sent_to_calibreur_at,
     'calibration_status', d.calibration_status, 'calibration_note', d.calibration_note, 'calibration_at', d.calibration_at, 'calibration_conforme', d.calibration_conforme,
     'rapport_recu', exists (select 1 from public.dossier_documents x where x.dossier_id = d.id and x.kind = 'rapport_calibrage')
   ) order by d.sent_to_calibreur_at desc), '[]'::jsonb)
   from public.dossiers d where public.can_calibrate(d.id) $$;

-- La vue du technicien voit aussi le résultat (information d'avancement)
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

-- Audit : la conformité est tracée avec la réponse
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
                       'calibration_status', 'calibration_note', 'calibration_at', 'calibration_by', 'calibration_conforme');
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
  if new.calibration_at is distinct from old.calibration_at and new.calibration_at is not null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'calibrage', jsonb_build_object('resultat', new.calibration_status, 'conforme_constructeur', new.calibration_conforme), new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  return new;
end $$;

-- Dernière étape : droits d'exécution (signature de set_calibration modifiée)
revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.is_admin(), public.is_active(), public.is_calibreur(), public.can_access_dossier(uuid), public.can_calibrate(uuid),
  public.calibreur_photo_ok(text), public.calibreur_dossiers(), public.calibreur_photos(uuid), public.calibreur_rapports(uuid),
  public.calibreur_file_ok(text, text),
  public.advance_status(uuid, text, double precision, double precision, real),
  public.set_calibration(uuid, text, text, double precision, double precision, real, boolean),
  public.tech_mark(uuid, boolean, boolean, double precision, double precision, real),
  public.purge_audit(uuid), public.next_dossier_numero(),
  public.issue_invoice(uuid), public.finalize_invoice(uuid, text, bigint)
to authenticated;
