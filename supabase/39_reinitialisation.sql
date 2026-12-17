-- Étape 39 : « Réinitialiser le lien » (interne). Rejouable. Après 38_etat_declare.sql.
-- Remet le dossier à zéro côté client : photos et documents déposés, validations / demandes de reprise, déclaration, assureur,
-- véhicule (plaque, VIN, marque, modèle, année), contrat, adresse, contexte ; lien de suivi révoqué ; statut « Nouveau ».
-- Le lien de DÉPÔT reste le même et actif (prolongé à 7 jours au moins) : le client repart de zéro sur la page qu'il a déjà.
-- Identité et contact du client (nom, prénom, e-mail, téléphone) sont conservés : il faut l'e-mail pour renvoyer un lien.
-- Refusé si l'intervention est déjà planifiée ou commencée (au-delà de « Infos client reçues »). Les chemins des fichiers sont renvoyés
-- à la fonction Edge client-reset, qui les supprime du stockage (clé de service). Journal : « portail_reinitialise », compteurs seulement.
create or replace function public.portal_reset(p_dossier uuid, p_by uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare photo_paths text[]; doc_items jsonb; n_photos int; n_docs int;
begin
  if not exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  if coalesce((select public.statut_ordre(d.statut) from public.dossiers d where d.id = p_dossier), 0) > coalesce(public.statut_ordre('Infos client reçues'), 20) then
    raise exception 'Réinitialisation impossible : l''intervention est déjà planifiée ou commencée';
  end if;
  select coalesce(array_agg(x), array[]::text[]) into photo_paths
    from (select unnest(array[p.path_original, p.path_stamped]) as x from public.photos p where p.dossier_id = p_dossier and p.origine = 'client') s where x is not null;
  select coalesce(jsonb_agg(jsonb_build_object('bucket', bucket, 'path', path)), '[]'::jsonb) into doc_items
    from public.dossier_documents where dossier_id = p_dossier and kind in ('attestation_client', 'carte_grise_client');
  delete from public.client_photo_reviews where dossier_id = p_dossier;
  delete from public.photos where dossier_id = p_dossier and origine = 'client'; get diagnostics n_photos = row_count;
  delete from public.dossier_documents where dossier_id = p_dossier and kind in ('attestation_client', 'carte_grise_client'); get diagnostics n_docs = row_count;
  update public.client_tokens set revoked_at = now(), revoked_by = p_by where dossier_id = p_dossier and kind = 'suivi' and revoked_at is null;
  update public.client_tokens set expires_at = greatest(expires_at, now() + interval '7 days') where dossier_id = p_dossier and kind = 'portail' and revoked_at is null;
  update public.dossiers set client_declared_at = null, assureur = null, n_contrat = null, n_sinistre = null, plaque = null, vin = null, marque = null, modele = null,
         annee = null, client_adresse = null, contexte_sinistre = null, statut = 'Nouveau', statut_change_at = now()
   where id = p_dossier;
  insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, p_by, 'portail_reinitialise', jsonb_build_object('photos', n_photos, 'documents', n_docs));
  return jsonb_build_object('photos', n_photos, 'documents', n_docs, 'photo_paths', to_jsonb(photo_paths), 'docs', doc_items,
    'lien_actif', exists (select 1 from public.client_tokens where dossier_id = p_dossier and kind = 'portail' and revoked_at is null and expires_at > now()));
end $$;
revoke all on function public.portal_reset(uuid, uuid) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_reset(uuid, uuid) to service_role; end if; end $$;
