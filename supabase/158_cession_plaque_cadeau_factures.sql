-- 158 (15/12/2026, demandes du propriétaire)
-- 1. Cession de créance : la réponse « signée ? » est commune au CRM et à la saisie (avant : gardée sur l'appareil).
-- 2. Alerte plaque : carte grise et attestation d'assurance ne portent pas la même plaque → signalé sur le dossier (jamais bloquant).
-- 3. Cadeau du client : réglé (chèque cadeau / virement payé) ou envoyé (cadeau physique), par qui ; usage interne seulement.
-- 4. Facture du technicien : lecture par l'IA (numéro, total), pour la référence du virement.
-- 5. Notification au technicien quand sa facture est payée : une seule fois par facture.

alter table public.dossiers add column if not exists cession_signee boolean;
alter table public.dossiers add column if not exists cession_signee_at timestamptz;
alter table public.dossiers add column if not exists cession_signee_par text;

alter table public.dossiers add column if not exists alerte_plaque text;
alter table public.dossiers add column if not exists alerte_plaque_at timestamptz;

-- cadeau_remis_at existe depuis la 134 (jamais utilisée) : elle devient « réglé / envoyé »
alter table public.dossiers add column if not exists cadeau_remis_par text;

alter table public.tech_factures add column if not exists lecture_ia jsonb;
alter table public.tech_factures add column if not exists lecture_ia_le timestamptz;
alter table public.tech_factures add column if not exists payee_prevenu_at timestamptz;

-- Les deux dossiers repérés au contrôle du 15/12/2026
update public.dossiers set alerte_plaque = 'Attestation d’assurance au nom d’un autre véhicule (GE-006-TN) : la carte grise porte CL-819-GN.', alerte_plaque_at = now()
  where numero = 'D-26-0053' and alerte_plaque is null;
update public.dossiers set alerte_plaque = 'Une attestation porte une autre plaque (FF-562-LB) et la carte grise est illisible : redemandez une carte grise lisible.', alerte_plaque_at = now()
  where numero = 'D-26-0087' and alerte_plaque is null;

-- 6. Onglet « Historique » du dossier (à côté de Marge) : les événements du dossier (boutons, technicien, calibrage, messages, appels…)
--    sont lisibles par le super administrateur, en lecture seule.
drop policy if exists dossier_changements_lecture_admin on public.dossier_changements;
create policy dossier_changements_lecture_admin on public.dossier_changements for select to authenticated using (public.is_admin());

-- 7. Cession de créance : chaque réponse (saisie ou CRM) part dans la cloche du bureau et dans l'Historique.
--    « Non, pas encore » : rappel de la faire signer AVANT de fixer le rendez-vous (pour ne pas être surpris au téléphone).
alter table public.dossier_changements drop constraint if exists dossier_changements_quoi_check;
alter table public.dossier_changements add constraint dossier_changements_quoi_check check (quoi in
  ('etape','statut','creation','rdv','technicien','declaration','photo','document','message','appel','lien_envoye','lien_ouvert',
   'whatsapp','rappel','creneaux','photo_tech','tech_envoye','calibrage','pose','cadeau','cession'));
create or replace function public.cession_noter() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.cession_signee is distinct from old.cession_signee then
    perform public.dossier_evenement(new.id, 'cession', coalesce(new.cession_signee_par, 'Bureau'),
      case when new.cession_signee then '✍️ Cession de créance signée : le rendez-vous peut être pris'
           when new.cession_signee = false then '⚠️ Cession de créance PAS signée : la faire signer au client avant de fixer le rendez-vous'
           else 'Cession de créance : réponse effacée' end);
  end if;
  return new;
end $$;
drop trigger if exists cession_noter on public.dossiers;
create trigger cession_noter after update of cession_signee on public.dossiers for each row execute function public.cession_noter();
