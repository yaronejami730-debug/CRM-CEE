-- Étape 46 : photos AVANT allégées. Le pare-brise ne concerne que l'avant : face avant, côtés gauche et droit, dommage (large + gros plan)
-- et tableau de bord. La photo de l'arrière devient facultative. Miroir de PHOTO_STEPS (src/dossiers/photoSteps.ts). Rejouable. Après 45.
create or replace function public.tech_has_photos(p_dossier uuid, p_phase text) returns boolean
language sql stable security definer set search_path = public as
$$ select not exists (
     select unnest(
       case when p_phase = 'avant' then
          array['av_face', 'av_cote_g', 'av_cote_d', 'av_dommage_large', 'av_dommage_zoom', 'av_tableau']
          || case when (select equipements ->> 'camera_adas' from public.dossiers where id = p_dossier) = 'oui' then array['av_camera'] else array[]::text[] end
        else
          array['pe_baie', 'pe_coin_hg', 'pe_coin_hd', 'pe_coin_bg', 'pe_coin_bd', 'pe_bord_haut', 'pe_bord_bas', 'pe_ancien', 'pe_feuillure', 'pe_cordon', 'pe_etiquette']
          || case when p_phase = 'pendant' then array[]::text[]
                  else array['ap_coin_hg', 'ap_coin_hd', 'ap_coin_bg', 'ap_coin_bd', 'ap_bord_haut', 'ap_bord_bas', 'ap_finale']
                       || case when (select equipements ->> 'camera_adas' from public.dossiers where id = p_dossier) = 'oui' then array['ap_camera_fenetre'] else array[]::text[] end
             end
        end)
     except select step_key from public.photos where dossier_id = p_dossier) $$;
