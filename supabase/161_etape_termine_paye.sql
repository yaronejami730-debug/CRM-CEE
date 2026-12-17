-- 161 (16/12/2026, propriétaire) : dernière étape « Terminé · payé » = l'assurance nous a payés (encaissé).
-- Le paiement du technicien et du calibreur se suit à part (facturation technicien) : cette étape ne les touche pas.
-- Miroir de supabase/functions/_shared/etapes.ts.
alter table public.dossiers drop constraint if exists dossiers_etape_bureau_check;
alter table public.dossiers add constraint dossiers_etape_bureau_check check (etape_bureau in
  ('nouveau','attente_documents','attente_verif_rg','chez_rg','complement','acceptation','signature','intervention',
   'intervention_planifiee','intervention_en_cours','intervention_terminee','attente_facturation','termine_paye'));

-- Étapes automatiques (SQL 136) : un dossier « Terminé · payé » n'est jamais ramené en arrière
create or replace function public.etapes_auto_garde() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if old.etape_bureau = 'termine_paye' and new.etape_bureau in ('intervention_en_cours', 'intervention_terminee', 'attente_facturation')
     and current_query() ilike '%etapes_auto%' then   -- seulement la tâche automatique ; un changement à la main (CRM, saisie) passe
    new.etape_bureau := old.etape_bureau;
  end if;
  return new;
end $$;
revoke all on function public.etapes_auto_garde() from public, anon, authenticated;
drop trigger if exists etapes_auto_garde on public.dossiers;
create trigger etapes_auto_garde before update of etape_bureau on public.dossiers for each row execute function public.etapes_auto_garde();

-- Une pose compte aussi quand le bureau met directement « Terminé · payé » (SQL 140)
create or replace function public.pose_detectee() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.acquis_at is null and new.merci_envoye_at is null and new.purged_at is null and new.statut is distinct from 'Annulé'
     and (new.tech_done_at is not null or new.statut in ('Posé', 'Facturé', 'Payé')
          or new.etape_bureau in ('intervention_terminee', 'attente_facturation', 'termine_paye')) then
    new.acquis_at := now();
    new.merci_a_envoyer := true;
    begin
      perform public.dossier_evenement(new.id, 'pose', null, 'Pose terminée : pensez à envoyer le remerciement au client (bouton « Envoyer le remerciement »)', false);
    exception when others then null; end;
  end if;
  return new;
end $$;
