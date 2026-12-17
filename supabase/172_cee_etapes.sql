-- 172 · Étapes du dossier CEE (17/12/2026, propriétaire Eco Habitat). Miroir de supabase/functions/_shared/etapes.ts.
--   Nouveau → Attente documents → Documents reçus → Pose planifiée → Pose en cours (jour J) → Pose réalisée
--   → Dossier envoyé au CEE → Attente paiement CEE → Contrôle Cofrac → Terminé
-- Les clés internes des étapes automatiques sont gardées (attente_verif_rg = Documents reçus, intervention_* = pose).
-- Les anciennes clés du vitrage restent admises par la contrainte (aucune écriture automatique ne casse) mais ne sont plus proposées.
alter table public.dossiers drop constraint if exists dossiers_etape_bureau_check;
alter table public.dossiers add constraint dossiers_etape_bureau_check check (etape_bureau in
  ('nouveau','attente_documents','attente_verif_rg','intervention_planifiee','intervention_en_cours','intervention_terminee',
   'dossier_cee','attente_paiement','cofrac','termine_paye',
   'chez_rg','complement','acceptation','signature','intervention','attente_facturation'));

-- Anciennes étapes → équivalent CEE
update public.dossiers set etape_bureau = 'attente_verif_rg' where etape_bureau in ('chez_rg','complement','acceptation','signature','intervention');
update public.dossiers set etape_bureau = 'intervention_terminee' where etape_bureau = 'attente_facturation';

-- Rendez-vous de pose confirmé (technicien + date + heure) → « Pose planifiée » ; retiré → retour à « Documents reçus »
create or replace function public.etape_intervention_planifiee() returns trigger
language plpgsql set search_path = public as $$
declare pret boolean := new.tech_contact_id is not null and new.date_intervention is not null and new.heure_intervention is not null;
begin
  if new.etape_bureau in ('intervention_en_cours','intervention_terminee','attente_facturation','dossier_cee','attente_paiement','cofrac','termine_paye') then return new; end if;
  if pret and new.date_intervention::date >= (now() at time zone 'Europe/Paris')::date then
    new.etape_bureau := 'intervention_planifiee';
  elsif not pret and new.etape_bureau = 'intervention_planifiee' then
    new.etape_bureau := 'attente_verif_rg';
  end if;
  return new;
end $$;
revoke all on function public.etape_intervention_planifiee() from public, anon, authenticated;

-- Tâche « etapes-auto » : jour J → Pose en cours ; pose déclarée → Pose réalisée. Plus de passage automatique après la pose :
-- l'envoi du dossier au CEE, le paiement et le Cofrac se changent à la main.
create or replace function public.etapes_auto() returns int
language plpgsql security definer set search_path = public as
$$ declare auj date := (now() at time zone 'Europe/Paris')::date; n int := 0; k int; d record;
begin
  update public.dossiers set etape_bureau = 'intervention_en_cours'
   where purged_at is null and statut not in ('Annulé', 'Clos') and date_intervention::date = auj and pose_suspendue_at is null
     and etape_bureau not in ('intervention_en_cours','intervention_terminee','attente_facturation','dossier_cee','attente_paiement','cofrac','termine_paye');
  get diagnostics k = row_count; n := n + k;
  update public.dossiers set etape_bureau = 'intervention_terminee'
   where purged_at is null and etape_bureau = 'intervention_en_cours' and pose_suspendue_at is null
     and (acquis_at is not null or statut in ('Posé', 'Facturé', 'Payé'));
  get diagnostics k = row_count; n := n + k;
  for d in select id from public.dossiers
            where purged_at is null and statut not in ('Annulé', 'Clos') and acquis_at is null and statut not in ('Posé', 'Facturé', 'Payé')
              and pose_suspendue_at is null and pose_a_confirmer_at is null and date_intervention::date < auj and date_intervention::date >= auj - 14 loop
    update public.dossiers set pose_a_confirmer_at = now() where id = d.id;
    begin perform public.dossier_evenement(d.id, 'pose', null, 'Rendez-vous passé : la pose est-elle faite ? Cliquez « Pose terminée » ou « Pose suspendue »', false);
    exception when others then null; end;
  end loop;
  return n;
end $$;
revoke all on function public.etapes_auto() from public, anon, authenticated;

-- La tâche automatique ne ramène jamais en arrière un dossier déjà parti au CEE
create or replace function public.etapes_auto_garde() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if old.etape_bureau in ('dossier_cee','attente_paiement','cofrac','termine_paye')
     and new.etape_bureau in ('intervention_en_cours','intervention_terminee','attente_facturation')
     and current_query() ilike '%etapes_auto%' then
    new.etape_bureau := old.etape_bureau;
  end if;
  return new;
end $$;
revoke all on function public.etapes_auto_garde() from public, anon, authenticated;

-- Une pose compte aussi quand le bureau passe directement à une étape d'après la pose
create or replace function public.pose_detectee() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.acquis_at is null and new.merci_envoye_at is null and new.purged_at is null and new.statut is distinct from 'Annulé'
     and (new.tech_done_at is not null or new.statut in ('Posé', 'Facturé', 'Payé')
          or new.etape_bureau in ('intervention_terminee','attente_facturation','dossier_cee','attente_paiement','cofrac','termine_paye')) then
    new.acquis_at := now();
    new.merci_a_envoyer := true;
    begin
      perform public.dossier_evenement(new.id, 'pose', null, 'Pose terminée : pensez à envoyer le remerciement au client (bouton « Envoyer le remerciement »)', false);
    exception when others then null; end;
  end if;
  return new;
end $$;
