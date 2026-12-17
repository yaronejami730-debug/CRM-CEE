-- 129 · 28/11/2026 : calibrage caméra. Au moment d'envoyer le véhicule au technicien, le CRM demande « Un calibrage est-il nécessaire ? ».
-- Oui → l'app du technicien montre le guide « Repérage du support caméra » et demande 2 photos de plus, horodatées :
--   repere_trace (triangle tracé sur le calque, ancien pare-brise en place) et repere_pose (calque reposé sur le nouveau pare-brise).
alter table public.dossiers add column if not exists calibrage_reponse text check (calibrage_reponse in ('oui', 'non'));
alter table public.tech_photos drop constraint if exists tech_photos_phase_check;
alter table public.tech_photos add constraint tech_photos_phase_check
  check (phase in ('constat_impact', 'constat_compteur', 'constat_plaque', 'avant', 'repere_trace', 'pendant', 'repere_pose', 'apres'));
