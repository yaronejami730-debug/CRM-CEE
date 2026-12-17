-- Étape 23 (lot B) : checklist technicien AVANT / PENDANT / APRÈS, preuves photo alignées, métadonnées de capture. Additif, rejouable.
-- À lancer après 21_audit_liens.sql. Retour arrière : down/23_checklist_tech.down.sql
--  * photos : origine du GPS (navigateur / EXIF) et mode de capture (appareil photo / galerie)
--  * tech_has_photos : MIROIR de PHOTO_STEPS (src/dossiers/photoSteps.ts, source de vérité) ; le test src/sql/checklistTech.test.ts les compare
--  * modèle de checklist technicien (src/checklist/tech.json, copié ici) : actif ; l'ancien modèle est conservé (désactivé)
--  * contrôle ultrason : photo de l'écran OU attestation (case + nom), heure du serveur ajoutée
--  * calibrage ADAS : la réponse du technicien met à jour dossiers.calibrage_statut

-- ===== Photos : origine du GPS et mode de capture =====
alter table public.photos add column if not exists gps_source text;       -- navigateur | exif (null = GPS non disponible)
alter table public.photos add column if not exists capture_mode text;     -- camera | galerie
alter table public.photos drop constraint if exists photos_gps_source_chk;
alter table public.photos add constraint photos_gps_source_chk check (gps_source is null or gps_source in ('navigateur', 'exif'));
alter table public.photos drop constraint if exists photos_capture_mode_chk;
alter table public.photos add constraint photos_capture_mode_chk check (capture_mode is null or capture_mode in ('camera', 'galerie'));

-- ===== Preuves minimales : photos obligatoires par phase =====
-- avant   : 4 faces du véhicule, pare-brise endommagé (large + gros plan), tableau de bord (+ caméra si ADAS)
-- pendant : baie vide, 4 coins + bords haut / bas de la feuillure, ancien pare-brise, état de la feuillure, cordon, référence du nouveau
-- apres   : pendant + 4 coins, bords haut / bas, photo finale (+ fenêtre de la caméra si ADAS)
create or replace function public.tech_has_photos(p_dossier uuid, p_phase text) returns boolean
language sql stable security definer set search_path = public as
$$ select not exists (
     select unnest(
       case when p_phase = 'avant' then
          array['av_face', 'av_arriere', 'av_cote_g', 'av_cote_d', 'av_dommage_large', 'av_dommage_zoom', 'av_tableau']
          || case when (select equipements ->> 'camera_adas' from public.dossiers where id = p_dossier) = 'oui' then array['av_camera'] else array[]::text[] end
        else
          array['pe_baie', 'pe_coin_hg', 'pe_coin_hd', 'pe_coin_bg', 'pe_coin_bd', 'pe_bord_haut', 'pe_bord_bas', 'pe_ancien', 'pe_feuillure', 'pe_cordon', 'pe_etiquette']
          || case when p_phase = 'pendant' then array[]::text[]
                  else array['ap_coin_hg', 'ap_coin_hd', 'ap_coin_bg', 'ap_coin_bd', 'ap_bord_haut', 'ap_bord_bas', 'ap_finale']
                       || case when (select equipements ->> 'camera_adas' from public.dossiers where id = p_dossier) = 'oui' then array['ap_camera_fenetre'] else array[]::text[] end
             end
        end)
     except select step_key from public.photos where dossier_id = p_dossier) $$;

-- ===== Contrôle ultrason : photo de l'écran OU attestation (case cochée + nom) ; l'heure de l'attestation est celle du serveur =====
create or replace function public.items_tech_check() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if not public.is_end_user() then return new; end if;
  if new.step_key = 'ap_ultrason' and new.done then
    if not (coalesce(new.value ->> 'attestation', '') = 'true' and length(btrim(coalesce(new.value ->> 'nom', ''))) >= 2)
       and not exists (select 1 from public.photos p where p.dossier_id = new.dossier_id and p.step_key = 'ap_ultrason') then
      raise exception 'Contrôle ultrason : photo de l''écran de mesure ou attestation (case cochée et nom) requise';
    end if;
    if new.value is not null then new.value := new.value || jsonb_build_object('horodatage_serveur', now()); end if;
  end if;
  if new.step_key = 'ap_calibrage_adas' and new.done
     and coalesce(new.value ->> 'statut', '') not in ('non_requis', 'realise', 'sous_traite', 'a_planifier') then
    raise exception 'Calibrage ADAS : choix invalide';
  end if;
  return new;
end $$;
drop trigger if exists items_tech_check on public.checklist_items;
create trigger items_tech_check before insert or update on public.checklist_items for each row execute function public.items_tech_check();

-- ===== Calibrage ADAS : la réponse du technicien met à jour le dossier (le technicien n'a aucun droit d'écriture direct sur dossiers) =====
create or replace function public.items_sync_calibrage() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.step_key = 'ap_calibrage_adas' and new.done and new.value ->> 'statut' is not null then
    update public.dossiers set calibrage_statut = new.value ->> 'statut' where id = new.dossier_id and calibrage_statut is distinct from new.value ->> 'statut';
  end if;
  return new;
end $$;
drop trigger if exists items_sync_calibrage on public.checklist_items;
create trigger items_sync_calibrage after insert or update on public.checklist_items for each row execute function public.items_sync_calibrage();

-- ===== Modèle de checklist technicien : actif ; l'ancien modèle est conservé (désactivé), rien n'est perdu =====
do $m$
declare nouveau jsonb := $cfg${"version": 2, "mode": "technicien", "options": {"galerie": "facultatives"}, "phases": [{"key": "av", "title": "AVANT · Contrôle avant dépose", "steps": [{"key": "av_photos", "label": "Photos AVANT", "type": "photo", "photoGroup": "Avant", "required": true}, {"key": "av_adas", "label": "Caméra ADAS (aide au maintien de voie, freinage d'urgence) : présente, voyants au tableau de bord", "type": "ctl", "required": true}, {"key": "av_pluie", "label": "Capteur de pluie et de luminosité", "type": "ctl", "required": true}, {"key": "av_essuie", "label": "Essuie-glaces (toutes vitesses, intermittent, auto)", "type": "ctl", "required": true}, {"key": "av_lave", "label": "Lave-glace et gicleurs", "type": "ctl", "required": true}, {"key": "av_chauffant", "label": "Pare-brise chauffant / résistances de dégivrage", "type": "ctl", "required": true}, {"key": "av_hud", "label": "Affichage tête haute (HUD)", "type": "ctl", "required": true}, {"key": "av_retro", "label": "Rétroviseur intérieur (fixation, électrochrome, caméra / dashcam intégrée)", "type": "ctl", "required": true}, {"key": "av_capteurs", "label": "Capteur d'humidité / de buée, antenne intégrée au vitrage, zone télépéage, vignette Crit'Air, badges", "type": "ctl", "required": true}, {"key": "av_habitacle", "label": "Plafonnier, pare-soleil, garnitures de montants A, airbags rideaux (état visuel)", "type": "ctl", "required": true}, {"key": "av_joints", "label": "Joints, enjoliveurs, baguettes, grille d'auvent (torpédo)", "type": "ctl", "required": true}, {"key": "av_carrosserie_ctl", "label": "Carrosserie autour du pare-brise (rayures, rouille de la feuillure visible)", "type": "ctl", "required": true}, {"key": "av_tableau_ctl", "label": "Tableau de bord : état et voyants allumés avant intervention", "type": "ctl", "required": true}]}, {"key": "pe", "title": "PENDANT · Pare-brise déposé", "steps": [{"key": "pe_photos", "label": "Photos PENDANT (pare-brise déposé)", "type": "photo", "photoGroup": "Pendant", "required": true}, {"key": "pe_etat_feuillure", "label": "État de la feuillure (rouille, ancienne colle retirée)", "type": "ctl", "required": true}, {"key": "pe_primaire", "label": "Primaire appliqué avant la colle", "type": "ctl", "required": true}]}, {"key": "ap", "title": "APRÈS · Contrôle après repose", "steps": [{"key": "ap_photos", "label": "Photos APRÈS", "type": "photo", "photoGroup": "Après", "required": true}, {"key": "ap_colle", "label": "Colle bien répartie, aucun débordement, scellement uniforme", "type": "ctl", "required": true}, {"key": "ap_camera_ctl", "label": "Caméra : fenêtre du vitrage alignée avec l'objectif, aucune obstruction du champ (colle, film, saleté)", "type": "ctl", "required": true, "when": "camera"}, {"key": "ap_ultrason", "label": "Contrôle ultrason", "type": "ultrason", "required": true}, {"key": "ap_etancheite", "label": "Test d'étanchéité", "type": "ctl", "required": true}, {"key": "ap_retest_essuie", "label": "Re-test : essuie-glaces", "type": "ctl", "required": true}, {"key": "ap_retest_lave", "label": "Re-test : lave-glace", "type": "ctl", "required": true}, {"key": "ap_retest_capteurs", "label": "Re-test : capteurs (pluie, luminosité, humidité)", "type": "ctl", "required": true}, {"key": "ap_retest_degivrage", "label": "Re-test : dégivrage / pare-brise chauffant", "type": "ctl", "required": true}, {"key": "ap_retest_hud", "label": "Re-test : affichage tête haute (HUD)", "type": "ctl", "required": true}, {"key": "ap_calibrage_adas", "label": "Calibrage ADAS", "type": "calibrage", "required": true}, {"key": "ap_immobilisation", "label": "Temps d'immobilisation communiqué au client", "type": "check", "required": true}, {"key": "ap_nettoyage", "label": "Nettoyage effectué", "type": "check", "required": true}]}], "statusRules": [{"statut": "Pendant pose", "phases": ["av"]}, {"statut": "Après pose", "phases": ["pe"]}, {"statut": "Posé", "phases": ["ap"]}]}$cfg$;
begin
  if not exists (select 1 from public.checklist_templates where active and config = nouveau) then
    update public.checklist_templates set active = false where active;
    if exists (select 1 from public.checklist_templates where config = nouveau) then
      update public.checklist_templates set active = true where id = (select min(id) from public.checklist_templates where config = nouveau);
    else
      insert into public.checklist_templates (name, config, active) values ('Modèle technicien (avant / pendant / après)', nouveau, true);
    end if;
  end if;
end $m$;
