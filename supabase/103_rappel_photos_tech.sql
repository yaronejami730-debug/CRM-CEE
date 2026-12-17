-- 26/11/2026 : rappels photos de la web app technicien (1 h après le début du rendez-vous, puis 1 h après la fin prévue ~2 h).
-- Valeur « AAAA-MM-JJ HH:MM:n » : rendez-vous concerné + dernier rappel envoyé (1 ou 2). Un changement de date repart de zéro.
alter table public.dossiers add column if not exists tech_photos_rappel text;
