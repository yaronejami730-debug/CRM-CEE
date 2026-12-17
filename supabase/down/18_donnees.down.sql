-- Retour arrière de 18_donnees.sql. À appliquer APRÈS les down 21, 20, 19. Rejouable.
-- Les valeurs des nouvelles colonnes sont perdues ; les catégories de documents nouvelles redeviennent « ordre » / « autre » (aucun document supprimé).

update public.dossier_documents set kind = 'ordre' where kind = 'ordre_reparation';
update public.dossier_documents set kind = 'autre' where kind in ('signe_electroniquement', 'pv_livraison');
alter table public.dossier_documents drop constraint if exists dossier_documents_kind_check;
alter table public.dossier_documents add constraint dossier_documents_kind_check check (kind in (
  'cession', 'ordre', 'devis', 'facture', 'attestation_garantie', 'accord', 'preuve_notif', 'rapport_calibrage', 'echange', 'autre'));
alter table public.dossier_documents drop constraint if exists dossier_documents_source_chk;
alter table public.dossier_documents drop column if exists source;

alter table public.checklist_items drop constraint if exists items_resultat_chk;
alter table public.checklist_items drop column if exists photo_id;
alter table public.checklist_items drop column if exists resultat;

-- Photos déposées par un client (sans auteur) : elles n'existent pas avant cette migration, elles sont retirées pour rétablir « auteur obligatoire »
delete from public.photos where user_id is null;
alter table public.photos drop constraint if exists photos_user_chk;
alter table public.photos alter column user_id set not null;
alter table public.photos drop constraint if exists photos_meta_limits_chk;
alter table public.photos drop constraint if exists photos_phase_chk;
alter table public.photos drop constraint if exists photos_origine_chk;
alter table public.photos drop column if exists checklist_item;
alter table public.photos drop column if exists phase;
alter table public.photos drop column if exists origine;
alter table public.photos drop column if exists gps_indisponible;
alter table public.photos drop column if exists user_agent;

alter table public.dossiers drop constraint if exists dossiers_nouveaux_champs_chk;
alter table public.dossiers drop constraint if exists dossiers_calibrage_statut_chk;
alter table public.dossiers drop column if exists calibrage_statut;
alter table public.dossiers drop column if exists contexte_sinistre;
alter table public.dossiers drop column if exists heure_intervention;
alter table public.dossiers drop column if exists client_prenom;
