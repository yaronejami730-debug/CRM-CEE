-- Retour arrière de 21_audit_liens.sql. À appliquer en PREMIER (avant 20, 19, 18). Rejouable.
-- Les liens client, leur historique propre et les colonnes motif / statut_avant / statut_apres / user_agent du journal sont supprimés
-- (les lignes du journal elles-mêmes restent : le journal est immuable).

-- Fonctions et règles d'avant la migration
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

create or replace function public.items_audit() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
  values (new.dossier_id, new.done_by, case when new.done then 'etape_validee' else 'etape_annulee' end,
          jsonb_build_object('etape', new.step_label), new.lat, new.lng, new.accuracy);
  return new;
end $$;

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

drop policy if exists photos_insert on public.photos;
create policy photos_insert on public.photos for insert to authenticated with check (
  user_id = auth.uid() and (
    (step_key not like 'cal\_%' and public.can_access_dossier(dossier_id))
    or (step_key like 'cal\_%' and (public.is_admin() or public.can_calibrate(dossier_id)))));
drop policy if exists photos_select on public.photos;
create policy photos_select on public.photos for select to authenticated using (public.can_access_dossier(dossier_id));
drop policy if exists photos_files_select on storage.objects;
create policy photos_files_select on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (public.can_access_dossier(((storage.foldername(name))[1])::uuid) or public.calibreur_file_ok('photos', name)));
drop function if exists public.photo_hidden_from_technician(text);

drop trigger if exists client_tokens_audit on public.client_tokens;
drop trigger if exists client_tokens_guard on public.client_tokens;
drop function if exists public.mark_client_token_sent(uuid, text);
drop function if exists public.revoke_client_token(uuid);
drop function if exists public.issue_client_token(uuid, text, integer);
drop function if exists public.client_tokens_audit();
drop function if exists public.client_tokens_guard();
drop table if exists public.client_tokens;

drop trigger if exists audit_set_ua on public.audit_log;
drop function if exists public.audit_log_ua();
drop function if exists public.request_user_agent();
alter table public.audit_log drop constraint if exists audit_limits_chk;
alter table public.audit_log drop column if exists user_agent;
alter table public.audit_log drop column if exists statut_apres;
alter table public.audit_log drop column if exists statut_avant;
alter table public.audit_log drop column if exists motif;
