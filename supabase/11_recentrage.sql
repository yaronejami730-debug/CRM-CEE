-- Étape 11 : recentrage produit. Rejouable. À lancer après 10_droits.sql.
--  * Le technicien ne modifie rien (ni infos, ni création de dossier) : il ajoute des photos, répond à la checklist, signe/joint des documents.
--  * Le calibreur ne connaît que le véhicule ; il répond « calibré » / « non calibré ».
--  * Devis et facturation : hors application (fonctions conservées mais réservées à l'admin, désactivées côté interface).

-- ===== Résultat du calibrage =====
alter table public.dossiers add column if not exists calibration_status text;
alter table public.dossiers add column if not exists calibration_note text;
alter table public.dossiers add column if not exists calibration_at timestamptz;
alter table public.dossiers add column if not exists calibration_by uuid references auth.users(id);
alter table public.dossiers drop constraint if exists dossiers_calibration_status_check;
alter table public.dossiers add constraint dossiers_calibration_status_check check (calibration_status is null or calibration_status in ('calibre', 'non_calibre'));

-- ===== Le technicien ne crée pas de dossier =====
drop policy if exists dossiers_tech_insert on public.dossiers;

-- ===== Garde-fou : colonnes modifiables par un non-admin =====
create or replace function public.dossiers_guard() returns trigger language plpgsql as
$$ declare changed text[];
begin
  if new.numero is distinct from old.numero then raise exception 'Le numéro de dossier est immuable'; end if;
  if new.created_by is distinct from old.created_by then raise exception 'Créateur immuable'; end if;
  if public.is_admin() then return new; end if;

  select array_agg(n.key) into changed
    from jsonb_each(to_jsonb(new)) n join jsonb_each(to_jsonb(old)) o using (key)
   where n.value is distinct from o.value;
  if changed is null then return new; end if;

  -- seules colonnes qu'un technicien peut toucher : accusé d'ouverture, fin d'intervention, position GPS de l'action, horodatages techniques
  changed := array(select c from unnest(changed) c
                    where c not in ('tech_seen_at', 'tech_done_at', 'geo_lat', 'geo_lng', 'geo_acc', 'updated_at', 'statut_change_at'));
  if 'statut' = any(changed) then
    if coalesce(current_setting('app.status_rpc', true), '') <> '1' then raise exception 'Changement de statut réservé à l''administrateur'; end if;
    changed := array_remove(changed, 'statut');
  end if;
  if array_length(changed, 1) is not null then
    if changed && array['calibration_status', 'calibration_note', 'calibration_at', 'calibration_by'] and coalesce(current_setting('app.cal_rpc', true), '') = '1' then
      changed := array(select c from unnest(changed) c where c not like 'calibration\_%');
    end if;
  end if;
  if array_length(changed, 1) is not null then
    raise exception 'Modification réservée à l''administrateur (champs : %)', array_to_string(changed, ', ');
  end if;
  return new;
end $$;

-- ===== Le calibreur répond « calibré » / « non calibré » =====
create or replace function public.set_calibration(p_dossier uuid, p_result text, p_note text default null,
  p_lat double precision default null, p_lng double precision default null, p_acc real default null)
returns void language plpgsql security definer set search_path = public as
$$ begin
  if not (public.can_calibrate(p_dossier) or public.is_admin()) then raise exception 'accès refusé'; end if;
  if p_result not in ('calibre', 'non_calibre') then raise exception 'résultat invalide'; end if;
  if p_result = 'non_calibre' and coalesce(btrim(p_note), '') = '' then raise exception 'Un motif est obligatoire quand le calibrage n''est pas réalisé'; end if;
  perform set_config('app.cal_rpc', '1', true);
  update public.dossiers set calibration_status = p_result, calibration_note = nullif(btrim(p_note), ''), calibration_at = now(), calibration_by = auth.uid(),
         geo_lat = p_lat, geo_lng = p_lng, geo_acc = p_acc where id = p_dossier;
end $$;

-- ===== Ce que voit le calibreur : le véhicule, rien d'autre (ni client, ni adresse, ni assurance, ni montants, ni dates) =====
create or replace function public.calibreur_dossiers() returns jsonb
language sql stable security definer set search_path = public as
$$ select coalesce(jsonb_agg(jsonb_build_object(
     'id', d.id, 'numero', d.numero, 'plaque', d.plaque, 'vin', d.vin, 'marque', d.marque, 'modele', d.modele, 'annee', d.annee,
     'finition', d.finition, 'equipements', d.equipements, 'ref_pare_brise', d.ref_pare_brise,
     'sent_to_calibreur_at', d.sent_to_calibreur_at, 'tech_done_at', d.tech_done_at,
     'calibration_status', d.calibration_status, 'calibration_note', d.calibration_note, 'calibration_at', d.calibration_at,
     'rapport_recu', exists (select 1 from public.dossier_documents x where x.dossier_id = d.id and x.kind = 'rapport_calibrage')
   ) order by d.sent_to_calibreur_at desc), '[]'::jsonb)
   from public.dossiers d where public.can_calibrate(d.id) $$;

-- ===== Photos visibles par le calibreur : uniquement celles utiles au calibrage =====
create or replace function public.calibreur_photo_ok(step text) returns boolean
language sql immutable as
$$ select step = any (array['av_vin', 'av_camera', 'pe_etiquette', 'ap_pose', 'ap_vin', 'ap_calibrage']) $$;

drop policy if exists photos_select on public.photos;
create policy photos_select on public.photos for select to authenticated
  using (public.can_access_dossier(dossier_id) or (public.can_calibrate(dossier_id) and public.calibreur_photo_ok(step_key)));

drop policy if exists photos_files_select on storage.objects;
create policy photos_files_select on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (
    public.can_access_dossier(((storage.foldername(name))[1])::uuid)
    or (public.can_calibrate(((storage.foldername(name))[1])::uuid)
        and exists (select 1 from public.photos p
                     where p.dossier_id = ((storage.foldername(name))[1])::uuid
                       and (p.path_original = name or p.path_stamped = name) and public.calibreur_photo_ok(p.step_key)))));

-- ===== Audit : ajoute le résultat du calibrage =====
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
    values (new.id, auth.uid(), 'envoi_technicien', jsonb_build_object('technicien', (select nom from public.profiles where id = new.technicien_id)), new.geo_lat, new.geo_lng, new.geo_acc);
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
  if new.calibration_status is distinct from old.calibration_status and new.calibration_status is not null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'calibrage', jsonb_build_object('resultat', new.calibration_status), new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  return new;
end $$;

revoke execute on function public.set_calibration(uuid, text, text, double precision, double precision, real), public.calibreur_photo_ok(text) from public, anon;
grant execute on function public.set_calibration(uuid, text, text, double precision, double precision, real), public.calibreur_photo_ok(text) to authenticated;
