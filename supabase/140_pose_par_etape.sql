-- 140 (02/12/2026) : une pose compte aussi quand le bureau met l'étape « Intervention terminée » ou « Facturation »
-- (sans avoir appuyé sur « Pose terminée »). Cas réel : D-26-0031 Bod, en Facturation mais pas compté posé.
-- L'étape automatique ne va jamais en « terminée » sans pose (SQL 136) : ces étapes viennent donc d'une personne.
create or replace function public.pose_detectee() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.acquis_at is null and new.merci_envoye_at is null and new.purged_at is null and new.statut is distinct from 'Annulé'
     and (new.tech_done_at is not null or new.statut in ('Posé', 'Facturé', 'Payé')
          or new.etape_bureau in ('intervention_terminee', 'attente_facturation')) then
    new.acquis_at := now();
    new.merci_a_envoyer := true;
    begin
      perform public.dossier_evenement(new.id, 'pose', null, 'Pose terminée : pensez à envoyer le remerciement au client (bouton « Envoyer le remerciement »)', false);
    exception when others then null; end;
  end if;
  return new;
end $$;
revoke all on function public.pose_detectee() from public, anon, authenticated;
drop trigger if exists pose_detectee on public.dossiers;
create trigger pose_detectee before update of tech_done_at, statut, etape_bureau on public.dossiers for each row execute function public.pose_detectee();

-- rattrapage : dossiers déjà en « terminée » / « facturation » sans pose comptée (hors dossiers de test) ; date = jour de l'intervention
update public.dossiers d set acquis_at = coalesce((d.date_intervention::timestamp + coalesce(d.heure_intervention, '12:00'::time)) at time zone 'Europe/Paris', d.updated_at),
       merci_a_envoyer = d.merci_envoye_at is null
 where d.acquis_at is null and d.purged_at is null and d.statut is distinct from 'Annulé'
   and d.etape_bureau in ('intervention_terminee', 'attente_facturation')
   and not public.est_test(d.client_telephone, d.client_email, d.client_nom);

-- Bod (D-26-0031) : statut « Posé » (demande du propriétaire) ; si une règle de statut refuse, le reste est gardé
do $$ begin
  update public.dossiers set statut = 'Posé' where numero = 'D-26-0031' and statut not in ('Posé', 'Facturé', 'Payé', 'Annulé');
exception when others then raise notice 'statut Posé refusé pour D-26-0031 : %', sqlerrm;
end $$;

select numero, client_prenom || ' ' || client_nom client, statut, etape_bureau, acquis_at from public.dossiers where acquis_at is not null and purged_at is null order by acquis_at;
