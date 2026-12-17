-- 152 (10/12/2026, demande du propriétaire) : onglet Documents du CRM, deux rubriques claires + lecture par l'IA.
--   « Devis / Facture — Ordre de réparation (Réseau Glace) »          → kind 'devis_reseauglace'
--   « Facture / Bon de livraison fournisseur (VSF, Distri Pare-Brise) » → kind 'facture_fournisseur'
-- Plusieurs fichiers par rubrique. Au clic « Lire avec l'IA » (fonction document-lecture, CRM seulement), la lecture structurée (lignes,
-- montants HT, véhicule de chaque ligne, lignes de CE dossier / des autres dossiers) est rangée dans lecture_ia, pour l'onglet Marge.
-- L'IA lit, l'humain contrôle : la correction d'un rattachement et « J'ai contrôlé » passent par la même fonction.
-- À exécuter dans l'éditeur SQL Supabase. Rejouable.

alter table public.dossier_documents drop constraint if exists dossier_documents_kind_check;
alter table public.dossier_documents add constraint dossier_documents_kind_check check (kind in (
  'cession', 'ordre', 'devis', 'facture', 'attestation_garantie', 'accord', 'preuve_notif', 'rapport_calibrage', 'echange', 'autre',
  'ordre_reparation', 'signe_electroniquement', 'pv_livraison', 'attestation_client', 'carte_grise_client',
  'devis_reseauglace', 'facture_fournisseur'));

alter table public.dossier_documents add column if not exists lecture_ia jsonb;
alter table public.dossier_documents add column if not exists lecture_ia_le timestamptz;
alter table public.dossier_documents drop constraint if exists dossier_documents_lecture_ia_chk;
alter table public.dossier_documents add constraint dossier_documents_lecture_ia_chk
  check (lecture_ia is null or (jsonb_typeof(lecture_ia) = 'object' and pg_column_size(lecture_ia) <= 262144));

-- Écriture de la lecture (pas de droit UPDATE direct sur dossier_documents : seule cette colonne change, par l'équipe interne)
create or replace function public.document_lecture_enregistrer(p_doc uuid, p_lecture jsonb) returns void
language plpgsql security definer set search_path = public as
$$ declare d public.dossier_documents;
begin
  if not public.is_staff() then raise exception 'Accès refusé'; end if;
  select * into d from public.dossier_documents where id = p_doc;
  if not found then raise exception 'Document introuvable'; end if;
  if d.kind not in ('devis_reseauglace', 'facture_fournisseur', 'devis', 'facture') then raise exception 'Ce document ne se lit pas automatiquement'; end if;
  if d.kind = 'facture' and d.numero is not null and not public.is_admin() then raise exception 'Accès refusé'; end if;
  if p_lecture is not null and (jsonb_typeof(p_lecture) <> 'object' or (p_lecture->>'v') is distinct from '1'
      or (p_lecture->>'type') not in ('reseauglace', 'fournisseur') or jsonb_typeof(p_lecture->'lignes') <> 'array') then
    raise exception 'Lecture invalide';
  end if;
  update public.dossier_documents set lecture_ia = p_lecture, lecture_ia_le = case when p_lecture is null then null else now() end where id = p_doc;
  insert into public.audit_log (dossier_id, user_id, action, details)
  values (d.dossier_id, auth.uid(), 'document_lecture',
          jsonb_build_object('document', d.id, 'kind', d.kind, 'verifie', p_lecture ? 'verifie' and jsonb_typeof(p_lecture->'verifie') = 'object'));
end $$;
revoke execute on function public.document_lecture_enregistrer(uuid, jsonb) from public, anon;
grant execute on function public.document_lecture_enregistrer(uuid, jsonb) to authenticated;
