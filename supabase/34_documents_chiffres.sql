-- Étape 34 : carte grise et attestation d'assurance du client chiffrées (AES-256-GCM) avant stockage. Rejouable. Après 33_extraction_auto.sql.
--  * Nouveau bucket privé « client-docs » : uniquement des fichiers chiffrés (application/octet-stream), accessible à la clé de service seulement.
--    Aucune politique pour « authenticated » : l'interne passe par la fonction Edge secure-docs, qui vérifie ses droits puis déchiffre.
--  * dossier_documents : colonnes bucket (où est le fichier) et enc (algorithme, null = en clair).
--  * portal_register_doc : enregistre le document chiffré (photo ou PDF) déposé par le client.
insert into storage.buckets (id, name, public) values ('client-docs', 'client-docs', false) on conflict (id) do nothing;
update storage.buckets set file_size_limit = 20971520, allowed_mime_types = array['application/octet-stream'] where id = 'client-docs';
drop policy if exists client_docs_files_select on storage.objects;   -- jamais de lecture directe : fichiers chiffrés, servis par secure-docs

alter table public.dossier_documents add column if not exists bucket text not null default 'dossier-docs';
alter table public.dossier_documents add column if not exists enc text;
alter table public.dossier_documents drop constraint if exists dossier_documents_bucket_chk;
alter table public.dossier_documents add constraint dossier_documents_bucket_chk check (bucket in ('dossier-docs', 'client-docs'));
alter table public.dossier_documents drop constraint if exists dossier_documents_enc_chk;
alter table public.dossier_documents add constraint dossier_documents_enc_chk check (enc is null or enc in ('aes-256-gcm-v1'));

drop function if exists public.portal_register_doc(uuid, uuid, text, text, bigint);
create or replace function public.portal_register_doc(p_dossier uuid, p_id uuid, p_slot text, p_sha text, p_size bigint, p_mime text, p_enc text) returns void
language plpgsql security definer set search_path = public as
$$ declare k text; l text;
begin
  if p_slot not in ('cl_memo_assurance', 'cl_carte_grise') then raise exception 'Pièce inconnue'; end if;
  if p_sha is null or p_sha !~ '^[0-9a-f]{64}$' then raise exception 'empreinte invalide'; end if;
  if p_mime not in ('application/pdf', 'image/jpeg') then raise exception 'format invalide'; end if;
  if p_enc is distinct from 'aes-256-gcm-v1' then raise exception 'document non chiffré refusé'; end if;
  if not exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  k := case p_slot when 'cl_memo_assurance' then 'attestation_client' else 'carte_grise_client' end;
  l := case p_slot when 'cl_memo_assurance' then 'Attestation d''assurance (client)' else 'Carte grise (client)' end;
  if (select count(*) from public.dossier_documents where dossier_id = p_dossier and kind = k) >= 4 then raise exception 'Trop de documents pour cette pièce'; end if;
  -- sha256 = empreinte du document EN CLAIR (vérifiable après déchiffrement) ; le fichier stocké est le chiffré
  insert into public.dossier_documents (id, dossier_id, kind, label, path, sha256, mime, size, created_by, bucket, enc)
  values (p_id, p_dossier, k, l, p_dossier::text || '/' || p_id::text || '.bin', p_sha, p_mime, p_size, null, 'client-docs', p_enc);
end $$;
revoke all on function public.portal_register_doc(uuid, uuid, text, text, bigint, text, text) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_register_doc(uuid, uuid, text, text, bigint, text, text) to service_role; end if; end $$;

-- Les photos « carte grise » encore dans le bucket photos (avant cette étape) restent lisibles : le compteur de complétude
-- (portal_completude, étape 32) additionne déjà photos et dossier_documents pour ces deux pièces.
