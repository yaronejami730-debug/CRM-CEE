-- Étape 71 : le technicien voit le lieu réel du rendez-vous (adresse d'intervention, commune) et le parking couvert choisi
-- quand il pleut, pour que « Itinéraire » / Waze l'y mènent (avant : toujours l'adresse du client). Rejouable. Après 70.
-- Même vue qu'à l'étape 50, trois colonnes ajoutées en fin de liste : « create or replace » garde les droits existants.
create or replace view public.dossiers_tech with (security_barrier = true) as
select d.id, d.numero, s.technicien as statut_technicien, d.statut_change_at, d.technicien_id, d.created_at, d.updated_at,
       d.plaque, d.vin, d.marque, d.modele, d.annee, d.finition, d.equipements,
       d.client_nom, d.client_prenom, d.client_telephone, d.client_adresse,
       d.ref_pare_brise, d.date_intervention, d.heure_intervention, d.creneau, d.calibrage_requis, d.calibrage_statut,
       d.calibration_status, d.calibration_note, d.calibration_at,
       d.sent_to_tech_at, d.tech_seen_at, d.tech_done_at, d.sent_to_calibreur_at,
       case when d.franchise is not null then 0::numeric end as franchise,
       case when d.date_declaration is not null then date '1970-01-01' end as date_declaration,
       d.calibration_conforme,
       d.vitrage,
       d.client_email,
       d.rdv_adresse, d.rdv_commune, d.rdv_parking_nom
  from public.dossiers d
  left join public.statuts s on s.key = d.statut
 where d.technicien_id = auth.uid() and public.is_active();
revoke all on public.dossiers_tech from public, anon, authenticated;
grant select on public.dossiers_tech to authenticated;
