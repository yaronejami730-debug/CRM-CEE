-- 26/11/2026 : confirmation du rendez-vous au client (SMS + e-mail) 1 h après que la date est fixée (date du technicien validée ou mise à la main).
-- client_rdv_vu / client_rdv_vu_at : rendez-vous « AAAA-MM-JJ HH:MM » vu pour la première fois et quand ; client_rdv_confirme : rendez-vous déjà confirmé.
alter table public.dossiers add column if not exists client_rdv_vu text, add column if not exists client_rdv_vu_at timestamptz, add column if not exists client_rdv_confirme text;
-- Rendez-vous déjà fixés avant la mise en route : considérés comme déjà confirmés (le bureau a déjà appelé ces clients)
update public.dossiers set client_rdv_vu = to_char(date_intervention, 'YYYY-MM-DD') || ' ' || to_char(heure_intervention, 'HH24:MI'), client_rdv_vu_at = now(),
  client_rdv_confirme = to_char(date_intervention, 'YYYY-MM-DD') || ' ' || to_char(heure_intervention, 'HH24:MI')
 where date_intervention is not null and heure_intervention is not null and client_rdv_confirme is null;
