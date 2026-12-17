-- Étape 49 : photos obligatoires ESSENTIELLES. Le technicien ne passe pas son temps à photographier :
--   avant   : face avant, dommage en gros plan, tableau de bord (+ caméra et capteurs si ADAS)
--   pendant : baie vide, primaire et cordon de colle
--   apres   : pendant + avant du véhicule et tableau de bord (comme au début) (+ fenêtre de la caméra si ADAS)
-- Toutes les autres prises de vue restent possibles, facultatives. Miroir de PHOTO_STEPS (src/dossiers/photoSteps.ts). Rejouable. Après 46.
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
