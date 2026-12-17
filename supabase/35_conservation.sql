-- Étape 35 : durée de conservation (RGPD). Rejouable. Après 34_documents_chiffres.sql.
-- Un dossier clôturé (ou annulé) est conservé 12 mois, puis purgé : fichiers (photos, documents, pièces chiffrées, exports) supprimés
-- par la fonction Edge retention-cleanup (API Storage), lignes supprimées et données personnelles du dossier effacées ici.
-- Le dossier lui-même reste (numéro, dates, statut, montants) pour la comptabilité ; il est marqué purged_at.
alter table public.dossiers add column if not exists purged_at timestamptz;

-- Dossiers dont la conservation est échue (clôture datée de statut_change_at)
create or replace function public.dossiers_a_purger(p_months integer default 12) returns setof uuid
language sql stable security definer set search_path = public as
$$ select id from public.dossiers
    where purged_at is null and statut in ('Clos', 'Annulé', 'Payé', 'Facturé')
      and statut_change_at < now() - make_interval(months => greatest(coalesce(p_months, 12), 1)) $$;

-- Purge des données d'un dossier (après suppression des fichiers par la fonction Edge). Idempotente.
create or replace function public.purge_dossier_rgpd(p_dossier uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare n_photos int; n_docs int; n_tok int; n_exp int;
begin
  if not exists (select 1 from public.dossiers where id = p_dossier and purged_at is null) then return jsonb_build_object('deja', true); end if;
  delete from public.client_photo_reviews where dossier_id = p_dossier;
  delete from public.client_tokens where dossier_id = p_dossier; get diagnostics n_tok = row_count;
  delete from public.photos where dossier_id = p_dossier; get diagnostics n_photos = row_count;
  delete from public.dossier_documents where dossier_id = p_dossier; get diagnostics n_docs = row_count;
  delete from public.dossier_exports where dossier_id = p_dossier; get diagnostics n_exp = row_count;
  update public.dossiers set client_nom = null, client_prenom = null, client_email = null, client_telephone = null, client_adresse = null,
         vin = null, contexte_sinistre = null, n_contrat = null, n_sinistre = null, purged_at = now()
   where id = p_dossier;
  -- Le journal ne garde que le fait de la purge, sans aucune donnée personnelle
  insert into public.audit_log (dossier_id, user_id, action, details)
  values (p_dossier, null, 'purge_rgpd', jsonb_build_object('photos', n_photos, 'documents', n_docs, 'liens', n_tok, 'exports', n_exp));
  return jsonb_build_object('photos', n_photos, 'documents', n_docs, 'liens', n_tok, 'exports', n_exp);
end $$;
revoke all on function public.dossiers_a_purger(integer), public.purge_dossier_rgpd(uuid) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.dossiers_a_purger(integer), public.purge_dossier_rgpd(uuid) to service_role; end if; end $$;

-- Planification quotidienne (03:15) : pg_cron appelle la fonction Edge via pg_net. Le secret d'appel est posé hors dépôt
-- (voir SECURITE.md, « Conservation ») ; cette migration n'installe que les extensions.
do $$ begin
  create extension if not exists pg_cron; create extension if not exists pg_net;
exception when others then raise notice 'pg_cron / pg_net indisponibles ici (%): planifier la purge autrement', sqlerrm; end $$;
