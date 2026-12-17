-- 157 (15/12/2026) : le calibreur ne veut plus de l'app pour les rendez-vous (appel du 15/12).
--  • Les créneaux lui sont proposés par WhatsApp (texte prêt depuis la saisie ou le CRM) ; sa réponse est saisie à la main.
--  • Un tampon entre la fin de la pose et l'arrivée du calibreur (20 min par défaut) : les deux ne se chevauchent plus.
-- À coller AVANT de déployer les fonctions « technicien » et « saisie-dossier ».
alter table public.rdv_moteur_reglages add column if not exists tampon_calib_min integer not null default 20 check (tampon_calib_min between 0 and 60);
alter table public.rdv_moteur_reglages add column if not exists calib_whatsapp boolean not null default true;

-- avant : le calibrage commençait exactement à la fin de la pose ; maintenant : entre la fin de la pose et 60 min après
alter table public.rdv_creneaux drop constraint if exists rdv_creneaux_colle;
alter table public.rdv_creneaux add constraint rdv_creneaux_colle check (
  (not calibrage and debut_calib is null)
  or (calibrage and debut_calib >= debut_pose + make_interval(mins => duree_pose_min)
               and debut_calib <= debut_pose + make_interval(mins => duree_pose_min + 60)));

select tampon_calib_min, calib_whatsapp from public.rdv_moteur_reglages;
