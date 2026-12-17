-- 26/11/2026 : météo au technicien 2 h avant le rendez-vous (beau ou pluie). « AAAA-MM-JJ HH:MM » du RDV déjà vérifié.
alter table public.dossiers add column if not exists tech_meteo_notifie text;
