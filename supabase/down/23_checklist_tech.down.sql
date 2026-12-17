-- Retour arrière de 23_checklist_tech.sql. À appliquer AVANT le down 21 (ordre inverse). Rejouable.
-- Le modèle technicien est désactivé (jamais supprimé) et le modèle précédent redevient actif ; les photos et réponses déjà enregistrées sont conservées.
drop trigger if exists items_sync_calibrage on public.checklist_items;
drop trigger if exists items_tech_check on public.checklist_items;
drop function if exists public.items_sync_calibrage();
drop function if exists public.items_tech_check();

do $m$ begin
  if exists (select 1 from public.checklist_templates where name = 'Modèle technicien (avant / pendant / après)' and active) then
    update public.checklist_templates set active = false where name = 'Modèle technicien (avant / pendant / après)';
    update public.checklist_templates set active = true
     where id = (select max(id) from public.checklist_templates where name <> 'Modèle technicien (avant / pendant / après)');
  end if;
end $m$;

-- Liste de photos obligatoires d'avant ce lot (migration 20)
create or replace function public.tech_has_photos(p_dossier uuid, p_phase text) returns boolean
language sql stable security definer set search_path = public as
$$ select not exists (
     select unnest(case p_phase
        when 'avant' then array['av_face', 'av_vin', 'av_dommage_large', 'av_dommage_zoom', 'av_carrosserie']
                          || case when (select equipements ->> 'camera_adas' from public.dossiers where id = p_dossier) = 'oui' then array['av_camera'] else array[]::text[] end
        when 'pendant' then array['pe_feuillure', 'pe_etiquette', 'pe_cordon']
        else array['pe_feuillure', 'pe_etiquette', 'pe_cordon', 'ap_pose', 'ap_vin', 'ap_moulures'] end)
     except select step_key from public.photos where dossier_id = p_dossier) $$;

alter table public.photos drop constraint if exists photos_capture_mode_chk;
alter table public.photos drop constraint if exists photos_gps_source_chk;
alter table public.photos drop column if exists capture_mode;
alter table public.photos drop column if exists gps_source;
