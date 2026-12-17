-- Étape 57 : checklist du technicien réduite à l'essentiel : 3 photos obligatoires (1 avant, 1 pendant, 1 après) et 3 questions (1 par phase, OK / KO).
--   avant   : dommage en gros plan
--   pendant : baie vide
--   apres   : pendant + avant du véhicule, pare-brise posé
-- Toutes les autres prises de vue restent possibles, facultatives. Miroir de PHOTO_STEPS (src/dossiers/photoSteps.ts) et de tech.json. Rejouable. Après 51.
-- Retour arrière : supabase/down/57_checklist_3_photos.down.sql (réactive le modèle précédent et la liste de l'étape 49).
create or replace function public.tech_has_photos(p_dossier uuid, p_phase text) returns boolean
language sql stable security definer set search_path = public as
$$ select not exists (
     select unnest(
       case when p_phase = 'avant' then array['av_dommage_zoom']
            when p_phase = 'pendant' then array['pe_baie']
            else array['pe_baie', 'ap_finale']
       end)
     except select step_key from public.photos where dossier_id = p_dossier) $$;

-- Le calibreur voit les photos du technicien utiles au calibrage : les 3 essentielles (copies sans position ni EXIF) + celles d'avant, s'il en existe
create or replace function public.calibreur_photo_ok(step text) returns boolean language sql immutable as
$$ select step = any (array['av_dommage_zoom', 'pe_baie', 'ap_finale', 'av_vin', 'av_camera', 'pe_etiquette', 'ap_pose', 'ap_vin', 'ap_calibrage']) or step like 'cal\_%' $$;

do $m$
declare nouveau jsonb := $cfg${"version": 2, "mode": "technicien", "options": {"galerie": "facultatives"}, "phases": [{"key": "av", "title": "AVANT · Contrôle avant dépose", "steps": [{"key": "av_photos", "label": "Photo AVANT", "type": "photo", "photoGroup": "Avant", "required": true}, {"key": "av_fonctionne", "label": "Tout fonctionne avant l’intervention (caméra, capteurs, essuie-glaces, chauffant, voyants)", "type": "ctl", "required": true, "answers": "okko", "compact": true}]}, {"key": "pe", "title": "PENDANT · Pare-brise déposé", "steps": [{"key": "pe_photos", "label": "Photo PENDANT (pare-brise déposé)", "type": "photo", "photoGroup": "Pendant", "required": true}, {"key": "pe_feuillure", "label": "Feuillure saine et primaire appliqué partout", "type": "ctl", "required": true, "answers": "okko", "compact": true}]}, {"key": "ap", "title": "APRÈS · Contrôle après repose", "steps": [{"key": "ap_photos", "label": "Photo APRÈS", "type": "photo", "photoGroup": "Après", "required": true}, {"key": "ap_tout_ok", "label": "Pose conforme : colle bien répartie, étanche, tout refonctionne (essuie-glaces, capteurs, caméra)", "type": "ctl", "required": true, "answers": "okko", "compact": true}]}], "statusRules": [{"statut": "Pendant pose", "phases": ["av"]}, {"statut": "Après pose", "phases": ["pe"]}, {"statut": "Posé", "phases": ["ap"]}]}$cfg$::jsonb;
begin
  if not exists (select 1 from public.checklist_templates where active and config = nouveau) then
    update public.checklist_templates set active = false where active;
    if exists (select 1 from public.checklist_templates where config = nouveau) then
      update public.checklist_templates set active = true where id = (select min(id) from public.checklist_templates where config = nouveau);
    else
      insert into public.checklist_templates (name, config, active) values ('Modèle technicien 3 photos (avant / pendant / après)', nouveau, true);
    end if;
  end if;
end $m$;
