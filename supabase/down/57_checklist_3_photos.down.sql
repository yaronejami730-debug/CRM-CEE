-- Retour arrière de 57 : liste des photos de l'étape 49 et modèle de l'étape 51 réactivé.
create or replace function public.tech_has_photos(p_dossier uuid, p_phase text) returns boolean
language sql stable security definer set search_path = public as
$$ select not exists (
     select unnest(
       case when p_phase = 'avant' then
          array['av_face', 'av_dommage_zoom', 'av_tableau']
          || case when (select equipements ->> 'camera_adas' from public.dossiers where id = p_dossier) = 'oui' then array['av_camera'] else array[]::text[] end
        else
          array['pe_baie', 'pe_cordon']
          || case when p_phase = 'pendant' then array[]::text[]
                  else array['ap_finale', 'ap_tableau']
                       || case when (select equipements ->> 'camera_adas' from public.dossiers where id = p_dossier) = 'oui' then array['ap_camera_fenetre'] else array[]::text[] end
             end
        end)
     except select step_key from public.photos where dossier_id = p_dossier) $$;

update public.checklist_templates set active = false where active and name like 'Modèle technicien 3 photos%';
update public.checklist_templates set active = true where id = (select min(id) from public.checklist_templates where name like 'Modèle technicien allégé%');

create or replace function public.calibreur_photo_ok(step text) returns boolean language sql immutable as
$$ select step = any (array['av_vin', 'av_camera', 'pe_etiquette', 'ap_pose', 'ap_vin', 'ap_calibrage']) or step like 'cal\_%' $$;
