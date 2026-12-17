-- Retour arrière de 47_tarifs_meteo_parkings.sql (les grilles, parkings, historiques météo et lignes à facturer sont perdus).
do $$ begin perform public.unschedule_meteo_recheck(); exception when others then null; end $$;
drop function if exists public.schedule_meteo_recheck(text, text), public.unschedule_meteo_recheck();
drop trigger if exists dossiers_partner_billing on public.dossiers;
drop trigger if exists dossiers_prix_fige on public.dossiers;
drop function if exists public.dossiers_partner_billing(), public.dossiers_prix_fige();
drop function if exists public.partner_recap(date), public.parking_du_dossier(uuid), public.parking_retour(uuid, boolean, boolean);
drop table if exists public.partner_billing, public.meteo_checks, public.parking_retours;
alter table public.dossiers drop constraint if exists dossiers_rdv_chk;
alter table public.dossiers drop column if exists rdv_adresse, drop column if exists rdv_lat, drop column if exists rdv_lon, drop column if exists rdv_code_insee,
  drop column if exists rdv_commune, drop column if exists heure_fin_intervention, drop column if exists rdv_parking_id, drop column if exists rdv_parking_nom,
  drop column if exists prix_partenaire, drop column if exists prix_detail, drop column if exists prix_fige_at, drop column if exists prix_partner_id,
  drop column if exists meteo_verdict, drop column if exists meteo_checked_at, drop column if exists sms_lieu_texte, drop column if exists sms_lieu_prepare_at,
  drop column if exists sms_lieu_envoye_at;
drop table if exists public.parkings, public.partenaires_tarif;
delete from public.app_settings where key in ('tarifs', 'meteo');
