-- 159 (15/12/2026) : défauts DÉJÀ présents sur le véhicule, photographiés par le technicien avant la pose (app /tech).
-- • Nouvelle phase « defauts » des photos du technicien : facultative (0 à 6 photos), horodatée comme la pose,
--   jamais exigée pour terminer la pose ni pour l'appel à facturation.
-- • Note facultative du technicien sur ces défauts (300 caractères au plus).
-- Sans ce SQL, l'app affiche l'étape mais l'envoi d'une photo de défaut est refusé avec un message clair (rien d'autre ne change).
alter table public.tech_photos drop constraint if exists tech_photos_phase_check;
alter table public.tech_photos add constraint tech_photos_phase_check
  check (phase in ('constat_impact', 'constat_compteur', 'constat_plaque', 'avant', 'repere_trace', 'pendant', 'repere_pose', 'apres', 'pieces', 'defauts'));

alter table public.tech_photos add column if not exists note text;
do $$ begin
  alter table public.tech_photos add constraint tech_photos_note_len check (note is null or length(note) <= 300);
exception when duplicate_object then null; end $$;

select phase, count(*) from public.tech_photos group by phase order by phase;
