-- Retour arrière du 154 (10/12/2026) : factures des techniciens. Les PDF du bucket « factures-tech » restent (à vider à la main si besoin).
drop trigger if exists dossiers_tech_poses on public.dossiers;
drop function if exists public.dossiers_tech_poses();
drop function if exists public.tech_pose_assurer(uuid);
drop function if exists public.tech_montant_du(uuid);
drop table if exists public.tech_poses;
drop table if exists public.tech_factures;
drop table if exists public.tech_factures_reglages;
drop function if exists public.tech_poses_facture_chk();
drop function if exists public.tech_factures_touch();
drop policy if exists factures_tech_select on storage.objects;
drop policy if exists factures_tech_insert on storage.objects;
drop policy if exists factures_tech_delete on storage.objects;
