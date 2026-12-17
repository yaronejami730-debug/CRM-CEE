-- 128 · 28/11/2026 : photos du technicien en deux phases, appareil photo seulement (jamais la galerie).
--   Phase 1 · Constat (sans horodatage) : constat_impact, constat_compteur, constat_plaque (si le client ne les a pas envoyées).
--   Phase 2 · La pose (horodatée par le serveur + signée) : avant, pendant, apres.
alter table public.tech_photos drop constraint if exists tech_photos_phase_check;
update public.tech_photos set phase = 'constat_plaque' where phase = 'plaque';
alter table public.tech_photos add constraint tech_photos_phase_check
  check (phase in ('constat_impact', 'constat_compteur', 'constat_plaque', 'avant', 'pendant', 'apres'));
alter table public.tech_photos add column if not exists horo_at timestamptz;      -- heure de la prise, donnée par le serveur
alter table public.tech_photos add column if not exists horo_ref text;           -- référence imprimée sur la photo
alter table public.tech_photos add column if not exists signature text;          -- HMAC(secret serveur, empreinte | dossier | phase | heure)
