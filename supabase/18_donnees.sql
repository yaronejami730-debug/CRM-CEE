-- Étape 18 (lot 0) : nouvelles colonnes de données. Uniquement additif, rejouable. À lancer après 17_roles.sql.
-- Retour arrière : down/18_donnees.down.sql
--  * dossier : prénom du client, heure d'intervention, contexte du sinistre, statut du calibrage
--  * photos : navigateur, « GPS non disponible », origine, phase, élément de checklist lié ; auteur facultatif (photo déposée par le client)
--  * checklist : résultat OK / KO / N.A. et photo liée (le commentaire reste la colonne « note »)
--  * documents : nouvelles catégories et source (RéseauGlass / GlassConnect)

-- ===== Dossier =====
alter table public.dossiers add column if not exists client_prenom text;
alter table public.dossiers add column if not exists heure_intervention time;
alter table public.dossiers add column if not exists contexte_sinistre text;
alter table public.dossiers add column if not exists calibrage_statut text;
alter table public.dossiers drop constraint if exists dossiers_calibrage_statut_chk;
alter table public.dossiers add constraint dossiers_calibrage_statut_chk
  check (calibrage_statut is null or calibrage_statut in ('non_requis', 'realise', 'sous_traite', 'a_planifier'));
alter table public.dossiers drop constraint if exists dossiers_nouveaux_champs_chk;
alter table public.dossiers add constraint dossiers_nouveaux_champs_chk
  check (length(coalesce(client_prenom, '')) <= 120 and length(coalesce(contexte_sinistre, '')) <= 4000);

-- ===== Photos : métadonnées de preuve =====
alter table public.photos add column if not exists user_agent text;                                   -- navigateur / appareil
alter table public.photos add column if not exists gps_indisponible boolean not null default false;   -- GPS refusé ou absent
alter table public.photos add column if not exists origine text not null default 'technicien';
alter table public.photos add column if not exists phase text;                                         -- avant / pendant / apres / client / documents / calibrage
alter table public.photos add column if not exists checklist_item text;                                -- step_key de l'élément de checklist lié
alter table public.photos drop constraint if exists photos_origine_chk;
alter table public.photos add constraint photos_origine_chk check (origine in ('technicien', 'client', 'admin', 'calibreur'));
alter table public.photos drop constraint if exists photos_phase_chk;
alter table public.photos add constraint photos_phase_chk check (phase is null or phase in ('avant', 'pendant', 'apres', 'client', 'documents', 'calibrage'));
alter table public.photos drop constraint if exists photos_meta_limits_chk;
alter table public.photos add constraint photos_meta_limits_chk check (length(coalesce(user_agent, '')) <= 300 and length(coalesce(checklist_item, '')) <= 80);
-- Une photo déposée par le client n'a pas d'auteur connecté
alter table public.photos alter column user_id drop not null;
alter table public.photos drop constraint if exists photos_user_chk;
alter table public.photos add constraint photos_user_chk check (user_id is not null or origine = 'client');

-- Photos existantes : on complète phase et « GPS non disponible » (les photos sont non modifiables : le déclencheur est suspendu le temps du calcul)
do $m$ begin
  alter table public.photos disable trigger photos_no_update;
  update public.photos set gps_indisponible = true where lat is null or lng is null;
  update public.photos set phase = case
      when step_key like 'av\_%' then 'avant' when step_key like 'pe\_%' then 'pendant' when step_key like 'ap\_%' then 'apres'
      when step_key like 'cal\_%' then 'calibrage' when step_key like 'doc\_%' then 'documents' end
    where phase is null;
  alter table public.photos enable trigger photos_no_update;
end $m$;

-- ===== Checklist : résultat par élément =====
alter table public.checklist_items add column if not exists resultat text;
alter table public.checklist_items add column if not exists photo_id uuid references public.photos(id) on delete set null;
alter table public.checklist_items drop constraint if exists items_resultat_chk;
alter table public.checklist_items add constraint items_resultat_chk check (resultat is null or resultat in ('ok', 'ko', 'na'));
-- resultat null + done = true : élément validé avant cette migration (équivaut à « ok »)

-- ===== Documents : catégories et source =====
alter table public.dossier_documents add column if not exists source text;
alter table public.dossier_documents drop constraint if exists dossier_documents_source_chk;
alter table public.dossier_documents add constraint dossier_documents_source_chk check (source is null or source in ('reseauglass', 'glassconnect', 'autre'));
alter table public.dossier_documents drop constraint if exists dossier_documents_kind_check;
alter table public.dossier_documents add constraint dossier_documents_kind_check check (kind in (
  'cession', 'ordre', 'devis', 'facture', 'attestation_garantie', 'accord', 'preuve_notif', 'rapport_calibrage', 'echange', 'autre',
  'ordre_reparation', 'signe_electroniquement', 'pv_livraison'));
