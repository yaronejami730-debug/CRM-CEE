-- Retour arrière de 51 : déclencheur de l'étape 23 (ultrason : photo ou attestation) et réactivation du modèle technicien de l'étape 23.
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

do $m$
declare ancien jsonb := $cfg${"version": 2, "mode": "technicien", "options": {"galerie": "facultatives"}, "phases": [{"key": "av", "title": "AVANT · Contrôle avant dépose", "steps": [{"key": "av_photos", "label": "Photos AVANT", "type": "photo", "photoGroup": "Avant", "required": true}, {"key": "av_adas", "label": "Caméra ADAS (aide au maintien de voie, freinage d'urgence) : présente, voyants au tableau de bord", "type": "ctl", "required": true}, {"key": "av_pluie", "label": "Capteur de pluie et de luminosité", "type": "ctl", "required": true}, {"key": "av_essuie", "label": "Essuie-glaces (toutes vitesses, intermittent, auto)", "type": "ctl", "required": true}, {"key": "av_lave", "label": "Lave-glace et gicleurs", "type": "ctl", "required": true}, {"key": "av_chauffant", "label": "Pare-brise chauffant / résistances de dégivrage", "type": "ctl", "required": true}, {"key": "av_hud", "label": "Affichage tête haute (HUD)", "type": "ctl", "required": true}, {"key": "av_retro", "label": "Rétroviseur intérieur (fixation, électrochrome, caméra / dashcam intégrée)", "type": "ctl", "required": true}, {"key": "av_capteurs", "label": "Capteur d'humidité / de buée, antenne intégrée au vitrage, zone télépéage, vignette Crit'Air, badges", "type": "ctl", "required": true}, {"key": "av_habitacle", "label": "Plafonnier, pare-soleil, garnitures de montants A, airbags rideaux (état visuel)", "type": "ctl", "required": true}, {"key": "av_joints", "label": "Joints, enjoliveurs, baguettes, grille d'auvent (torpédo)", "type": "ctl", "required": true}, {"key": "av_carrosserie_ctl", "label": "Carrosserie autour du pare-brise (rayures, rouille de la feuillure visible)", "type": "ctl", "required": true}, {"key": "av_tableau_ctl", "label": "Tableau de bord : état et voyants allumés avant intervention", "type": "ctl", "required": true}]}, {"key": "pe", "title": "PENDANT · Pare-brise déposé", "steps": [{"key": "pe_photos", "label": "Photos PENDANT (pare-brise déposé)", "type": "photo", "photoGroup": "Pendant", "required": true}, {"key": "pe_etat_feuillure", "label": "État de la feuillure (rouille, ancienne colle retirée)", "type": "ctl", "required": true}, {"key": "pe_primaire", "label": "Primaire appliqué avant la colle", "type": "ctl", "required": true}]}, {"key": "ap", "title": "APRÈS · Contrôle après repose", "steps": [{"key": "ap_photos", "label": "Photos APRÈS", "type": "photo", "photoGroup": "Après", "required": true}, {"key": "ap_colle", "label": "Colle bien répartie, aucun débordement, scellement uniforme", "type": "ctl", "required": true}, {"key": "ap_camera_ctl", "label": "Caméra : fenêtre du vitrage alignée avec l'objectif, aucune obstruction du champ (colle, film, saleté)", "type": "ctl", "required": true, "when": "camera"}, {"key": "ap_ultrason", "label": "Contrôle ultrason", "type": "ultrason", "required": true}, {"key": "ap_etancheite", "label": "Test d'étanchéité", "type": "ctl", "required": true}, {"key": "ap_retest_essuie", "label": "Re-test : essuie-glaces", "type": "ctl", "required": true}, {"key": "ap_retest_lave", "label": "Re-test : lave-glace", "type": "ctl", "required": true}, {"key": "ap_retest_capteurs", "label": "Re-test : capteurs (pluie, luminosité, humidité)", "type": "ctl", "required": true}, {"key": "ap_retest_degivrage", "label": "Re-test : dégivrage / pare-brise chauffant", "type": "ctl", "required": true}, {"key": "ap_retest_hud", "label": "Re-test : affichage tête haute (HUD)", "type": "ctl", "required": true}, {"key": "ap_calibrage_adas", "label": "Calibrage ADAS", "type": "calibrage", "required": true}, {"key": "ap_immobilisation", "label": "Temps d'immobilisation communiqué au client", "type": "check", "required": true}, {"key": "ap_nettoyage", "label": "Nettoyage effectué", "type": "check", "required": true}]}], "statusRules": [{"statut": "Pendant pose", "phases": ["av"]}, {"statut": "Après pose", "phases": ["pe"]}, {"statut": "Posé", "phases": ["ap"]}]}$cfg$::jsonb;
begin
  update public.checklist_templates set active = false where active;
  if exists (select 1 from public.checklist_templates where config = ancien) then
    update public.checklist_templates set active = true where id = (select min(id) from public.checklist_templates where config = ancien);
  else
    insert into public.checklist_templates (name, config, active) values ('Modèle technicien (avant / pendant / après)', ancien, true);
  end if;
end $m$;
