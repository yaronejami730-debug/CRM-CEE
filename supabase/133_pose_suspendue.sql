-- 133 · 01/12/2026 : pose suspendue (avec la raison) et pose terminée par le bureau ; correctif de la date affichée.
-- 1. Le bureau peut suspendre la pose (client qui refuse, client absent, pièce en rupture, météo, autre) : le rendez-vous est libéré,
--    le technicien est prévenu, et la fiche garde la raison et l'ancien rendez-vous. Une nouvelle date lève la suspension.
-- 2. Une pose suspendue ne passe plus d'elle-même en « Intervention terminée » le lendemain (etapes_auto).
-- 3. Correctif : quand le bureau changeait la date, l'ancien créneau « validé » du technicien restait affiché (ex. jeudi 11 h 30
--    au lieu de 15 h). Rattrapage : les créneaux validés qui ne correspondent plus au rendez-vous du dossier sont écartés.

alter table public.dossiers add column if not exists pose_suspendue_at timestamptz;
alter table public.dossiers add column if not exists pose_suspendue_raison text;
alter table public.dossiers add column if not exists pose_suspendue_note text;
alter table public.dossiers add column if not exists pose_suspendue_rdv text;
alter table public.dossiers drop constraint if exists dossiers_pose_suspendue_raison_check;
alter table public.dossiers add constraint dossiers_pose_suspendue_raison_check
  check (pose_suspendue_raison is null or pose_suspendue_raison in ('client_refuse', 'client_absent', 'rupture_piece', 'meteo', 'autre'));
alter table public.dossiers drop constraint if exists dossiers_pose_suspendue_note_check;
alter table public.dossiers add constraint dossiers_pose_suspendue_note_check check (pose_suspendue_note is null or length(pose_suspendue_note) <= 300);

-- Jour de l'intervention, fin, lendemain : une pose suspendue reste où elle est
create or replace function public.etapes_auto() returns int
language plpgsql security definer set search_path = public as
$$ declare auj date := (now() at time zone 'Europe/Paris')::date; n int := 0; k int;
begin
  update public.dossiers set etape_bureau = 'intervention_en_cours'
   where purged_at is null and statut not in ('Annulé', 'Clos') and date_intervention::date = auj and pose_suspendue_at is null
     and etape_bureau not in ('intervention_en_cours', 'intervention_terminee', 'attente_facturation');
  get diagnostics k = row_count; n := n + k;
  update public.dossiers set etape_bureau = 'intervention_terminee'
   where purged_at is null and etape_bureau = 'intervention_en_cours' and pose_suspendue_at is null
     and (tech_done_at is not null or statut in ('Posé', 'Clos') or date_intervention::date < auj);
  get diagnostics k = row_count; n := n + k;
  update public.dossiers set etape_bureau = 'attente_facturation'
   where purged_at is null and etape_bureau = 'intervention_terminee' and date_intervention::date < auj and pose_suspendue_at is null;
  get diagnostics k = row_count; n := n + k;
  return n;
end $$;
revoke all on function public.etapes_auto() from public, anon, authenticated;

-- Rattrapage : créneau validé qui ne correspond plus au rendez-vous du dossier (date changée ensuite par le bureau)
update public.tech_creneaux c set annule_at = now()
  from public.dossiers d
 where c.dossier_id = d.id and c.annule_at is null and c.choisi_at is not null
   and (d.date_intervention is null or d.heure_intervention is null
        or (c.debut at time zone 'Europe/Paris')::date <> d.date_intervention
        or to_char(c.debut at time zone 'Europe/Paris', 'HH24:MI') <> to_char(d.heure_intervention, 'HH24:MI'));

-- Types d'événement (notifications du bureau) : pose suspendue / reprise / terminée, cadeau choisi
alter table public.dossier_changements drop constraint if exists dossier_changements_quoi_check;
alter table public.dossier_changements add constraint dossier_changements_quoi_check check (quoi in
  ('etape', 'statut', 'creation', 'rdv', 'technicien', 'declaration', 'photo', 'document', 'message', 'appel', 'lien_envoye', 'lien_ouvert', 'whatsapp', 'rappel',
   'creneaux', 'photo_tech', 'tech_envoye', 'calibrage', 'pose', 'cadeau'));
