-- Étape 24 : un dossier « Annulé » est clôturé pour tech_mark et set_calibration (comme Clos / Payé / Facturé). Rejouable. À lancer après 21.
-- Retour arrière : down/24_statuts_suite.down.sql
create or replace function public.tech_mark(p_dossier uuid, p_seen boolean default false, p_done boolean default null,
  p_lat double precision default null, p_lng double precision default null, p_acc real default null)
returns void language plpgsql security definer set search_path = public as
$$ declare d public.dossiers;
begin
  if not public.can_access_dossier(p_dossier) or public.is_calibreur() then raise exception 'accès refusé'; end if;
  if not public.valid_gps(p_lat, p_lng) then raise exception 'position invalide'; end if;
  select * into d from public.dossiers where id = p_dossier;
  if d.statut in ('Clos', 'Payé', 'Facturé', 'Annulé') and not public.is_admin() then raise exception 'Dossier clôturé'; end if;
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
    if d.statut in ('Clos', 'Payé', 'Facturé', 'Annulé') then raise exception 'Dossier clôturé'; end if;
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

-- L'opérateur lit les contacts de type « Calibreur » (liste des sous-traitants du formulaire de dossier et de l'envoi). Lecture seule, rien d'autre.
drop policy if exists contacts_operateur_select on public.contacts;
create policy contacts_operateur_select on public.contacts for select to authenticated using (public.is_operateur() and type = 'Calibreur');
