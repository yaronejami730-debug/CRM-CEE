-- CRM Éco CEE · installation sur base NEUVE · partie 2/4 : 33_extraction_auto.sql → 58_adresse_carte_grise.sql
-- Supabase > SQL Editor > New query > coller > Run. Parties dans l'ordre.

-- ===== 33_extraction_auto.sql =====
-- Étape 33 : remplissage automatique du dossier à partir de la carte grise et de l'attestation (lecture par IA, côté serveur). Rejouable.
-- Règles : seuls les champs VIDES sont remplis (rien de saisi par l'équipe n'est écrasé) ; chaque valeur est revalidée ici ;
-- le journal garde les noms des champs remplis, jamais leurs valeurs (RGPD). Exécutable par la clé de service uniquement.
create or replace function public.portal_apply_extraction(p_dossier uuid, p_data jsonb) returns text[]
language plpgsql security definer set search_path = public as
$$ declare
  d public.dossiers;
  v_plaque text; v_vin text; v_marque text; v_modele text; v_annee int; v_nom text; v_prenom text; v_adr text; v_ass text; v_contrat text;
  champs text[] := array[]::text[];
  empty constant text := '';
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' then return champs; end if;
  select * into d from public.dossiers where id = p_dossier;
  if not found or public.dossier_closed(p_dossier) then return champs; end if;
  v_plaque := upper(regexp_replace(coalesce(p_data ->> 'plaque', ''), '[^A-Za-z0-9]', '', 'g'));
  v_plaque := case when v_plaque ~ '^[A-Z]{2}[0-9]{3}[A-Z]{2}$' then substr(v_plaque, 1, 2) || '-' || substr(v_plaque, 3, 3) || '-' || substr(v_plaque, 6, 2) else null end;
  v_vin := upper(regexp_replace(coalesce(p_data ->> 'vin', ''), '\s', '', 'g'));
  v_vin := case when v_vin ~ '^[A-HJ-NPR-Z0-9]{17}$' then v_vin else null end;
  v_marque := nullif(left(btrim(coalesce(p_data ->> 'marque', '')), 60), '');
  v_modele := nullif(left(btrim(coalesce(p_data ->> 'modele', '')), 80), '');
  v_annee := case when (p_data ->> 'annee') ~ '^[0-9]{4}$' and (p_data ->> 'annee')::int between 1950 and 2100 then (p_data ->> 'annee')::int else null end;
  v_nom := nullif(left(btrim(coalesce(p_data ->> 'nom', '')), 120), '');
  v_prenom := nullif(left(btrim(coalesce(p_data ->> 'prenom', '')), 120), '');
  v_adr := nullif(left(btrim(coalesce(p_data ->> 'adresse', '')), 300), '');
  v_ass := nullif(left(btrim(coalesce(p_data ->> 'assureur', '')), 120), '');
  v_contrat := nullif(left(btrim(coalesce(p_data ->> 'n_contrat', '')), 60), '');

  if v_plaque is not null and coalesce(btrim(d.plaque), empty) = empty then champs := array_append(champs, 'plaque'); else v_plaque := null; end if;
  if v_vin is not null and coalesce(btrim(d.vin), empty) = empty then champs := array_append(champs, 'vin'); else v_vin := null; end if;
  if v_marque is not null and coalesce(btrim(d.marque), empty) = empty then champs := array_append(champs, 'marque'); else v_marque := null; end if;
  if v_modele is not null and coalesce(btrim(d.modele), empty) = empty then champs := array_append(champs, 'modele'); else v_modele := null; end if;
  if v_annee is not null and d.annee is null then champs := array_append(champs, 'annee'); else v_annee := null; end if;
  if v_nom is not null and coalesce(btrim(d.client_nom), empty) = empty then champs := array_append(champs, 'nom'); else v_nom := null; end if;
  if v_prenom is not null and coalesce(btrim(d.client_prenom), empty) = empty then champs := array_append(champs, 'prenom'); else v_prenom := null; end if;
  if v_adr is not null and coalesce(btrim(d.client_adresse), empty) = empty then champs := array_append(champs, 'adresse'); else v_adr := null; end if;
  if v_ass is not null and coalesce(btrim(d.assureur), empty) = empty then champs := array_append(champs, 'assureur'); else v_ass := null; end if;
  if v_contrat is not null and coalesce(btrim(d.n_contrat), empty) = empty then champs := array_append(champs, 'n_contrat'); else v_contrat := null; end if;
  if array_length(champs, 1) is null then return champs; end if;

  update public.dossiers set plaque = coalesce(v_plaque, plaque), vin = coalesce(v_vin, vin), marque = coalesce(v_marque, marque), modele = coalesce(v_modele, modele),
         annee = coalesce(v_annee, annee), client_nom = coalesce(v_nom, client_nom), client_prenom = coalesce(v_prenom, client_prenom),
         client_adresse = coalesce(v_adr, client_adresse), assureur = coalesce(v_ass, assureur), n_contrat = coalesce(v_contrat, n_contrat)
   where id = p_dossier;
  insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, null, 'extraction_auto', jsonb_build_object('champs', to_jsonb(champs)));
  return champs;
end $$;
revoke all on function public.portal_apply_extraction(uuid, jsonb) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_apply_extraction(uuid, jsonb) to service_role; end if; end $$;


-- ===== 34_documents_chiffres.sql =====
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


-- ===== 35_conservation.sql =====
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


-- ===== 36_minimisation.sql =====
-- Étape 36 : suite de l'audit de sécurité. Rejouable. Après 35_conservation.sql.
--  * portal_state : le lien client ne renvoie plus la fiche complète (nom, e-mail, téléphone, adresse, VIN, n° de contrat…), seulement
--    ce que le portail affiche : l'assureur choisi et des indicateurs « renseigné / non ». Quiconque a le lien n'obtient rien de plus.
--  * purge RGPD : la plaque (donnée indirectement personnelle) est effacée aussi, et le journal est anonymisé (purge_audit).
create or replace function public.portal_state(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare d public.dossiers;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found then return null; end if;
  return jsonb_build_object(
    'form', jsonb_build_object('assureur', d.assureur),
    'renseigne', jsonb_build_object('nom', coalesce(btrim(d.client_nom), '') <> '', 'adresse', coalesce(btrim(d.client_adresse), '') <> '',
      'immatriculation', coalesce(d.plaque, '') <> '', 'n_contrat', coalesce(btrim(d.n_contrat), '') <> ''),
    'completude', public.portal_completude(p_dossier));
end $$;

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
         plaque = null, vin = null, contexte_sinistre = null, n_contrat = null, n_sinistre = null, purged_at = now()
   where id = p_dossier;
  begin perform public.purge_audit(p_dossier); exception when undefined_function then null; end;
  insert into public.audit_log (dossier_id, user_id, action, details)
  values (p_dossier, null, 'purge_rgpd', jsonb_build_object('photos', n_photos, 'documents', n_docs, 'liens', n_tok, 'exports', n_exp));
  return jsonb_build_object('photos', n_photos, 'documents', n_docs, 'liens', n_tok, 'exports', n_exp);
end $$;


-- ===== 37_suivi_client.sql =====
-- Étape 37 : déclaration du sinistre par le client et suivi du dossier. Rejouable. Après 36_minimisation.sql.
--  * Le client valide sa déclaration (« Enregistrer ma déclaration ») : client_declared_at, journal « declaration_client ».
--  * Il reçoit un e-mail de confirmation avec un lien de SUIVI : jeton distinct du lien de dépôt (kind = 'suivi'), lecture seule,
--    longue durée (13 mois), qui ne donne accès ni aux dépôts ni aux données : seulement 4 étapes (déclaration, intervention,
--    calibrage, clôture). L'accord de l'assureur, les montants et le détail du dossier ne sont jamais exposés.
alter table public.dossiers add column if not exists client_declared_at timestamptz;
alter table public.client_tokens add column if not exists kind text not null default 'portail';
alter table public.client_tokens drop constraint if exists client_tokens_kind_chk;
alter table public.client_tokens add constraint client_tokens_kind_chk check (kind in ('portail', 'suivi'));
drop index if exists public.client_tokens_one_active;
create unique index if not exists client_tokens_one_active on public.client_tokens (dossier_id, kind) where revoked_at is null;

-- Le lien de dépôt n'accepte que les jetons « portail » (un jeton de suivi n'ouvre jamais le dépôt)
create or replace function public.portal_open(p_hash text) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare t public.client_tokens;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into t from public.client_tokens where token_hash = p_hash and kind = 'portail' and revoked_at is null and expires_at > now();
  if not found then return null; end if;
  if public.dossier_closed(t.dossier_id) then return null; end if;
  if coalesce((select public.statut_ordre(d.statut) from public.dossiers d where d.id = t.dossier_id), 0) >= 55 then return null; end if;
  update public.client_tokens set last_used_at = now(), use_count = use_count + 1 where id = t.id;
  return jsonb_build_object('token_id', t.id, 'dossier_id', t.dossier_id, 'expires_at', t.expires_at);
end $$;

-- Un nouveau lien de dépôt ne révoque que l'ancien lien de dépôt, jamais le lien de suivi
create or replace function public.issue_client_token(p_dossier uuid, p_hash text, p_ttl_days integer default 7) returns uuid
language plpgsql security definer set search_path = public as
$$ declare tid uuid;
begin
  if not public.is_staff() then raise exception 'accès refusé'; end if;
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then raise exception 'empreinte invalide'; end if;
  if p_ttl_days is null or p_ttl_days not between 1 and 90 then raise exception 'Durée de validité : 1 à 90 jours'; end if;
  if not exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  update public.client_tokens set revoked_at = now(), revoked_by = auth.uid() where dossier_id = p_dossier and kind = 'portail' and revoked_at is null;
  insert into public.client_tokens (dossier_id, token_hash, expires_at, kind) values (p_dossier, p_hash, now() + make_interval(days => p_ttl_days), 'portail') returning id into tid;
  return tid;
end $$;

-- Déclaration validée par le client (idempotente : la première fois seulement est datée et journalisée)
create or replace function public.portal_declare(p_dossier uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers; first boolean := false;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found then raise exception 'dossier introuvable'; end if;
  if d.client_declared_at is null then
    update public.dossiers set client_declared_at = now() where id = p_dossier;
    insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, null, 'declaration_client', '{}'::jsonb);
    first := true;
  end if;
  return jsonb_build_object('premiere', first, 'declared_at', coalesce(d.client_declared_at, now()));
end $$;

-- Jeton de suivi (clé de service) : un seul actif par dossier, longue durée
create or replace function public.issue_suivi_token(p_dossier uuid, p_hash text, p_ttl_days integer default 400) returns uuid
language plpgsql security definer set search_path = public as
$$ declare tid uuid;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then raise exception 'empreinte invalide'; end if;
  if not exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'dossier introuvable'; end if;
  update public.client_tokens set revoked_at = now() where dossier_id = p_dossier and kind = 'suivi' and revoked_at is null;
  insert into public.client_tokens (dossier_id, token_hash, expires_at, kind, sent_at, sent_channel)
  values (p_dossier, p_hash, now() + make_interval(days => greatest(coalesce(p_ttl_days, 400), 1)), 'suivi', now(), 'email') returning id into tid;
  return tid;
end $$;

-- Suivi : 4 étapes, rien d'autre. Fonctionne même dossier clôturé ; plus rien après purge.
create or replace function public.portal_suivi(p_hash text) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare t public.client_tokens; d public.dossiers; ordre integer; adas boolean; planifie integer; avant integer; pose integer;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into t from public.client_tokens where token_hash = p_hash and kind = 'suivi' and revoked_at is null and expires_at > now();
  if not found then return null; end if;
  select * into d from public.dossiers where id = t.dossier_id;
  if not found or d.purged_at is not null then return null; end if;
  update public.client_tokens set last_used_at = now(), use_count = use_count + 1 where id = t.id;
  ordre := coalesce(public.statut_ordre(d.statut), 0);
  planifie := coalesce(public.statut_ordre('Planifié'), 30); avant := coalesce(public.statut_ordre('Avant pose'), 55); pose := coalesce(public.statut_ordre('Posé'), 80);
  adas := (d.equipements ->> 'camera_adas') = 'oui';
  return jsonb_build_object(
    'numero', d.numero, 'prenom', d.client_prenom, 'annule', d.statut = 'Annulé', 'expires_at', t.expires_at,
    'etapes', jsonb_build_array(
      jsonb_build_object('key', 'declaration', 'label', 'Déclaration du sinistre',
        'etat', case when d.client_declared_at is not null then 'fait' else 'en_cours' end, 'date', d.client_declared_at),
      jsonb_build_object('key', 'intervention', 'label', 'Programmation de l''intervention',
        'etat', case when d.statut = 'Clos' or ordre >= planifie or d.date_intervention is not null then 'fait' else 'a_venir' end,
        'date', d.date_intervention, 'creneau', d.creneau, 'realisee', d.statut = 'Clos' or ordre >= pose, 'en_cours', ordre >= avant and ordre < pose),
      jsonb_build_object('key', 'calibrage', 'label', 'Programmation du calibrage',
        'etat', case when not adas then 'non_requis' when d.calibration_at is not null or d.sent_to_calibreur_at is not null or d.statut = 'Clos' then 'fait' else 'a_venir' end,
        'date', coalesce(d.calibration_at, d.sent_to_calibreur_at), 'realisee', d.calibration_at is not null),
      jsonb_build_object('key', 'cloture', 'label', 'Clôture du dossier',
        'etat', case when d.statut = 'Clos' then 'fait' else 'a_venir' end, 'date', case when d.statut = 'Clos' then d.statut_change_at end)));
end $$;

revoke all on function public.portal_declare(uuid), public.issue_suivi_token(uuid, text, integer), public.portal_suivi(text) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_declare(uuid), public.issue_suivi_token(uuid, text, integer), public.portal_suivi(text) to service_role; end if; end $$;


-- ===== 38_etat_declare.sql =====
-- Étape 38 : l'état du portail porte la date de déclaration (la confirmation s'affiche sur n'importe quel appareil, pas seulement celui du clic). Rejouable.
create or replace function public.portal_state(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare d public.dossiers;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found then return null; end if;
  return jsonb_build_object(
    'form', jsonb_build_object('assureur', d.assureur),
    'renseigne', jsonb_build_object('nom', coalesce(btrim(d.client_nom), '') <> '', 'adresse', coalesce(btrim(d.client_adresse), '') <> '',
      'immatriculation', coalesce(d.plaque, '') <> '', 'n_contrat', coalesce(btrim(d.n_contrat), '') <> ''),
    'declared_at', d.client_declared_at,
    'completude', public.portal_completude(p_dossier));
end $$;


-- ===== 39_reinitialisation.sql =====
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


-- ===== 40_relance_lead.sql =====
-- Étape 40 : landing page, assureur du prospect et relance « préparation de votre dossier ». Rejouable. Après 39_reinitialisation.sql.
-- 1. leads.assureur : choisi dans la liste de la landing page (même liste que le portail + « Je ne sais pas ») ; repris dans le dossier créé
--    depuis le lead (conversion manuelle, lead_to_dossier) quand il désigne un assureur précis.
-- 2. E-mail 2 « préparation de votre dossier » : la fonction Edge landing-lead pose prep_mail_due_at (45 min après la demande, ou 08:00 heure de Paris
--    si la demande ou l'échéance tombe entre minuit et 08:00 ; voir supabase/functions/_shared/lead-followup.ts). La fonction Edge lead-followup,
--    appelée toutes les 5 minutes par pg_cron (pg_net), réserve les leads échus (lead_followup_claim, atomique : for update skip locked),
--    envoie l'e-mail par Brevo et enregistre le résultat (lead_followup_result). Idempotent : un lead reçoit l'e-mail au plus une fois ;
--    un échec est réessayé au passage suivant (10 min de recul), 5 essais au plus. L'e-mail ne crée rien (ni dossier ni lien) et ne change pas
--    le statut du lead : le conseiller appelle, puis envoie le lien personnel depuis le dossier.
--    Pas d'envoi si, à l'échéance : lead déjà converti en dossier, statut « RDV pris » / « Gagné » / « Perdu » / « Injoignable », opposition,
--    pas d'e-mail, ou lead qui n'est pas un particulier (kind ≠ client).
alter table public.leads add column if not exists assureur text;
alter table public.leads add column if not exists prep_mail_due_at timestamptz;
alter table public.leads add column if not exists prep_mail_sent_at timestamptz;
alter table public.leads add column if not exists prep_mail_attempts int not null default 0;
alter table public.leads add column if not exists prep_mail_last_try_at timestamptz;
alter table public.leads add column if not exists prep_mail_error text;
alter table public.leads drop constraint if exists leads_assureur_chk;
alter table public.leads add constraint leads_assureur_chk check (length(coalesce(assureur, '')) <= 60 and length(coalesce(prep_mail_error, '')) <= 300);
create index if not exists leads_prep_mail_idx on public.leads (prep_mail_due_at) where prep_mail_due_at is not null and prep_mail_sent_at is null;

-- ===== Lead → dossier (conversion manuelle, fiche du lead) : super administrateur, mêmes règles qu'à l'étape 29, assureur repris =====
create or replace function public.lead_to_dossier(p_lead uuid) returns uuid
language plpgsql security definer set search_path = public as
$$ declare l public.leads; prenom text; nom text; did uuid;
begin
  if not public.is_admin() then raise exception 'accès refusé'; end if;
  select * into l from public.leads where id = p_lead for update;
  if not found then raise exception 'lead introuvable'; end if;
  if l.kind <> 'client' then raise exception 'Seul un lead client devient un dossier'; end if;
  if l.do_not_contact then raise exception 'Personne opposée au contact'; end if;
  if l.dossier_id is not null and exists (select 1 from public.dossiers where id = l.dossier_id) then return l.dossier_id; end if;
  prenom := nullif(split_part(btrim(coalesce(l.contact_nom, '')), ' ', 1), '');
  nom := nullif(btrim(substr(btrim(coalesce(l.contact_nom, '')), length(coalesce(prenom, '')) + 1)), '');
  if nom is null then nom := prenom; prenom := null; end if;
  insert into public.dossiers (plaque, client_nom, client_prenom, client_email, client_telephone, client_adresse, assureur)
    values (null, coalesce(nom, l.societe), prenom, l.email, l.telephone, l.ville,
            case when coalesce(btrim(l.assureur), '') in ('', 'Autre', 'Je ne sais pas') then null else btrim(l.assureur) end) returning id into did;
  update public.leads set dossier_id = did, statut = case when statut in ('Nouveau', 'À rappeler', 'Contacté', 'Injoignable') then 'Intéressé' else statut end where id = p_lead;
  return did;
end $$;

-- ===== Relance =====
-- Le lead attend-il encore l'e-mail 2 ? (hors échéance et compteur d'essais)
create or replace function public.lead_prep_mail_wanted(l public.leads) returns boolean language sql stable as
$$ select l.kind = 'client' and l.prep_mail_due_at is not null and l.prep_mail_sent_at is null
      and coalesce(btrim(l.email), '') <> '' and not l.do_not_contact
      and l.statut not in ('RDV pris', 'Gagné', 'Perdu', 'Injoignable')
      and l.dossier_id is null $$;

-- Leads échus, prêts à être envoyés (lecture seule : ?dry=1 de la fonction Edge)
create or replace function public.lead_followup_pending(p_max_attempts int default 5) returns setof uuid
language sql stable security definer set search_path = public as
$$ select id from public.leads l
    where public.lead_prep_mail_wanted(l) and l.prep_mail_due_at <= now()
      and l.prep_mail_attempts < greatest(coalesce(p_max_attempts, 5), 1)
      and (l.prep_mail_last_try_at is null or l.prep_mail_last_try_at < now() - interval '10 minutes')
    order by l.prep_mail_due_at $$;

-- Réservation atomique : incrémente le compteur d'essais, date la tentative et renvoie ce qu'il faut pour écrire l'e-mail.
-- Deux passages simultanés ne réservent jamais le même lead (for update skip locked) ; un passage interrompu après réservation
-- est rattrapé au bout de 10 minutes (jusqu'au plafond d'essais).
create or replace function public.lead_followup_claim(p_limit int default 50, p_max_attempts int default 5)
returns table (id uuid, email text, prenom text, assureur text)
language plpgsql security definer set search_path = public as
$$ begin
  return query
    with due as (
      select x.id from public.leads x
       where public.lead_prep_mail_wanted(x) and x.prep_mail_due_at <= now()
         and x.prep_mail_attempts < greatest(coalesce(p_max_attempts, 5), 1)
         and (x.prep_mail_last_try_at is null or x.prep_mail_last_try_at < now() - interval '10 minutes')
       order by x.prep_mail_due_at limit greatest(least(coalesce(p_limit, 50), 200), 1) for update skip locked
    ), upd as (
      update public.leads l set prep_mail_attempts = l.prep_mail_attempts + 1, prep_mail_last_try_at = now(), prep_mail_error = null
        from due where l.id = due.id
        returning l.id, l.email, l.contact_nom, l.assureur, l.prep_mail_due_at
    )
    select u.id, u.email, nullif(split_part(btrim(coalesce(u.contact_nom, '')), ' ', 1), ''), u.assureur from upd u order by u.prep_mail_due_at;
end $$;

-- Résultat de l'envoi : succès → prep_mail_sent_at (définitif) ; échec → message conservé (sans donnée personnelle), nouvel essai plus tard.
create or replace function public.lead_followup_result(p_lead uuid, p_ok boolean, p_error text default null) returns void
language plpgsql security definer set search_path = public as
$$ begin
  if p_ok then
    update public.leads set prep_mail_sent_at = coalesce(prep_mail_sent_at, now()), prep_mail_error = null where id = p_lead;
  else
    update public.leads set prep_mail_error = left(coalesce(p_error, 'erreur'), 300) where id = p_lead and prep_mail_sent_at is null;
  end if;
end $$;

-- Planification : pg_cron appelle la fonction Edge lead-followup toutes les 5 minutes via pg_net, avec l'en-tête x-followup-secret.
-- Le secret n'est pas dans le dépôt : l'installer une fois depuis le SQL Editor (rôle postgres) :
--   select public.schedule_lead_followup('https://<ref>.supabase.co/functions/v1/lead-followup', '<LEAD_FOLLOWUP_SECRET>');
-- Arrêt : select public.unschedule_lead_followup();
do $$ begin
  create extension if not exists pg_cron; create extension if not exists pg_net;
exception when others then raise notice 'pg_cron / pg_net indisponibles ici (%): planifier la relance autrement', sqlerrm; end $$;

create or replace function public.schedule_lead_followup(p_url text, p_secret text) returns text
language plpgsql security definer set search_path = public as
$$ declare cmd text;
begin
  if p_url !~ '^https://[a-z0-9.-]+/functions/v1/lead-followup$' then raise exception 'URL de la fonction lead-followup invalide'; end if;
  if length(coalesce(p_secret, '')) < 16 then raise exception 'Secret trop court (16 caractères au moins)'; end if;
  cmd := format('select net.http_post(url := %L, headers := %L::jsonb, body := ''{}''::jsonb, timeout_milliseconds := 20000)',
                p_url, jsonb_build_object('Content-Type', 'application/json', 'x-followup-secret', p_secret)::text);
  perform public.unschedule_lead_followup();
  perform cron.schedule('relance-leads', '*/5 * * * *', cmd);
  return 'relance-leads : toutes les 5 minutes';
exception when undefined_table or undefined_function or invalid_schema_name then
  raise exception 'pg_cron / pg_net indisponibles : impossible de planifier (%)', sqlerrm;
end $$;

create or replace function public.unschedule_lead_followup() returns void
language plpgsql security definer set search_path = public as
$$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'relance-leads';
exception when undefined_table or invalid_schema_name then null;
end $$;

revoke all on function public.lead_prep_mail_wanted(public.leads), public.lead_followup_pending(int), public.lead_followup_claim(int, int),
  public.lead_followup_result(uuid, boolean, text), public.schedule_lead_followup(text, text), public.unschedule_lead_followup()
  from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.lead_followup_pending(int), public.lead_followup_claim(int, int), public.lead_followup_result(uuid, boolean, text) to service_role; end if; end $$;
revoke all on function public.lead_to_dossier(uuid) from public, anon;
grant execute on function public.lead_to_dossier(uuid) to authenticated;


-- ===== 41_portail_etapes.sql =====
-- Étape 41 : portail client en parcours guidé (date du sinistre → carte grise → assurance → 3 photos → déclaration). Rejouable. Après 40_relance_lead.sql.
-- 1. dossiers.vitrage : vitrage endommagé, renseigné par l'OPÉRATEUR (défaut pare-brise), jamais par le client ; le portail l'affiche pour adapter
--    ses consignes photo. dossiers.circonstance_tags : mots-clés de circonstance choisis par l'opérateur (statistiques), facultatif.
-- 2. portal_state : expose date_sinistre et vitrage ; portal_save_form accepte date_sinistre (ISO, pas dans le futur à Paris, ≤ 2 ans) et n'accepte
--    plus contexte_sinistre (rédigé par l'opérateur) ; vitrage y est ignoré.
-- 3. portal_completude : date_ok ; portal_auto_advance (« Infos client reçues ») et portal_declare exigent la date, les 5 pièces et aucune pièce
--    « à refaire » (contrôle serveur, plus seulement le bouton).
-- 4. portal_reset efface aussi la date (le vitrage, saisie opérateur, est conservé).
-- 5. photos.qualite : contrôles qualité faits sur le téléphone (netteté, lumière, alertes, « envoyée quand même »), transmis à l'envoi ; l'équipe voit un ⚠.
--    portal_register_photo gagne p_meta (nouvelle signature) et relabellise les 3 photos (gros plan / plan large / intérieur).
-- 6. dossiers_tech expose vitrage (le technicien sait quel vitrage il pose) ; portal_suivi : calibrage « non requis » si vitrage ≠ pare-brise.
alter table public.dossiers add column if not exists vitrage text not null default 'pare_brise';
alter table public.dossiers drop constraint if exists dossiers_vitrage_chk;
alter table public.dossiers add constraint dossiers_vitrage_chk check (vitrage in ('pare_brise', 'vitre_avant_gauche', 'vitre_avant_droite', 'vitre_arriere_gauche', 'vitre_arriere_droite', 'lunette_arriere'));
alter table public.dossiers add column if not exists circonstance_tags text[];
alter table public.dossiers drop constraint if exists dossiers_circonstance_tags_chk;
alter table public.dossiers add constraint dossiers_circonstance_tags_chk check (circonstance_tags is null or (coalesce(array_length(circonstance_tags, 1), 0) <= 20 and length(array_to_string(circonstance_tags, ',')) <= 400));

alter table public.photos add column if not exists qualite jsonb;
alter table public.photos drop constraint if exists photos_qualite_chk;
alter table public.photos add constraint photos_qualite_chk check (qualite is null or (jsonb_typeof(qualite) = 'object' and pg_column_size(qualite) <= 2048));

-- ===== État du portail : assureur, date du sinistre, vitrage (lecture seule), indicateurs, déclaration, complétude =====
create or replace function public.portal_state(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare d public.dossiers;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found then return null; end if;
  return jsonb_build_object(
    'form', jsonb_build_object('assureur', d.assureur, 'date_sinistre', d.date_sinistre, 'vitrage', d.vitrage),
    'renseigne', jsonb_build_object('nom', coalesce(btrim(d.client_nom), '') <> '', 'adresse', coalesce(btrim(d.client_adresse), '') <> '',
      'immatriculation', coalesce(d.plaque, '') <> '', 'n_contrat', coalesce(btrim(d.n_contrat), '') <> ''),
    'declared_at', d.client_declared_at,
    'completude', public.portal_completude(p_dossier));
end $$;

-- ===== Saisie du client : liste blanche (+ date_sinistre, − contexte_sinistre) ; une valeur vide n'efface jamais une donnée =====
create or replace function public.portal_save_form(p_dossier uuid, p_form jsonb) returns void
language plpgsql security definer set search_path = public as
$$ declare
  v_nom text; v_prenom text; v_email text; v_tel text; v_adr text; v_plaque text; v_vin text; v_ass text; v_contrat text; v_date_txt text; v_date date;
  champs text[] := array[]::text[];
  g constant text := 'Valeur invalide : ';
  today date := timezone('Europe/Paris', now())::date;
begin
  if p_form is null or jsonb_typeof(p_form) <> 'object' then raise exception 'Formulaire invalide'; end if;
  if not exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  v_nom := nullif(btrim(p_form ->> 'nom'), ''); v_prenom := nullif(btrim(p_form ->> 'prenom'), '');
  v_email := lower(nullif(btrim(p_form ->> 'email'), '')); v_tel := nullif(btrim(p_form ->> 'telephone'), '');
  v_adr := nullif(btrim(p_form ->> 'adresse'), ''); v_plaque := upper(nullif(btrim(p_form ->> 'immatriculation'), ''));
  v_vin := upper(nullif(btrim(p_form ->> 'vin'), '')); v_ass := nullif(btrim(p_form ->> 'assureur'), '');
  v_contrat := nullif(btrim(p_form ->> 'n_contrat'), ''); v_date_txt := nullif(btrim(p_form ->> 'date_sinistre'), '');
  if v_nom is not null and length(v_nom) > 120 then raise exception '%nom', g; end if;
  if v_prenom is not null and length(v_prenom) > 120 then raise exception '%prénom', g; end if;
  if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$') then raise exception '%e-mail', g; end if;
  if v_tel is not null and (length(v_tel) > 30 or v_tel !~ '^[0-9+ .()-]{6,30}$') then raise exception '%téléphone', g; end if;
  if v_adr is not null and length(v_adr) > 300 then raise exception '%adresse', g; end if;
  if v_plaque is not null and v_plaque !~ '^[A-Z]{2}-[0-9]{3}-[A-Z]{2}$' then raise exception '%immatriculation (format AA-123-AA)', g; end if;
  if v_vin is not null and v_vin !~ '^[A-HJ-NPR-Z0-9]{17}$' then raise exception '%VIN (17 caractères, sans I, O ni Q)', g; end if;
  if v_ass is not null and length(v_ass) > 120 then raise exception '%assureur', g; end if;
  if v_contrat is not null and length(v_contrat) > 60 then raise exception '%numéro de contrat', g; end if;
  if v_date_txt is not null then
    if v_date_txt !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Entrez une date valide.'; end if;
    begin v_date := v_date_txt::date; exception when others then raise exception 'Entrez une date valide.'; end;
    if v_date > today then raise exception 'La date ne peut pas être dans le futur.'; end if;
    if v_date < today - interval '2 years' then raise exception 'Vérifiez la date.'; end if;
  end if;

  if v_nom is not null then champs := array_append(champs, 'nom'); end if;
  if v_prenom is not null then champs := array_append(champs, 'prenom'); end if;
  if v_email is not null then champs := array_append(champs, 'email'); end if;
  if v_tel is not null then champs := array_append(champs, 'telephone'); end if;
  if v_adr is not null then champs := array_append(champs, 'adresse'); end if;
  if v_plaque is not null then champs := array_append(champs, 'immatriculation'); end if;
  if v_vin is not null then champs := array_append(champs, 'vin'); end if;
  if v_ass is not null then champs := array_append(champs, 'assureur'); end if;
  if v_contrat is not null then champs := array_append(champs, 'n_contrat'); end if;
  if v_date is not null then champs := array_append(champs, 'date_sinistre'); end if;
  if array_length(champs, 1) is null then return; end if;

  update public.dossiers set client_nom = coalesce(v_nom, client_nom), client_prenom = coalesce(v_prenom, client_prenom),
         client_email = coalesce(v_email, client_email), client_telephone = coalesce(v_tel, client_telephone),
         client_adresse = coalesce(v_adr, client_adresse), plaque = coalesce(v_plaque, plaque), vin = coalesce(v_vin, vin),
         assureur = coalesce(v_ass, assureur), n_contrat = coalesce(v_contrat, n_contrat), date_sinistre = coalesce(v_date, date_sinistre)
   where id = p_dossier;
  insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, null, 'saisie_client', jsonb_build_object('champs', to_jsonb(champs)));
end $$;

-- ===== Complétude : 5 pièces (carte grise, attestation, 3 photos) + date_ok =====
create or replace function public.portal_completude(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare
  slots text[] := array['cl_carte_grise', 'cl_memo_assurance', 'cl_bris_1', 'cl_bris_2', 'cl_bris_3', 'cl_bris_4', 'cl_bris_5', 'cl_bris_6', 'cl_vin'];
  s text; n integer; lastp timestamptz; r public.client_photo_reviews; st text; msg text;
  out jsonb := '[]'::jsonb; recus integer := 0; d public.dossiers; formok boolean;
begin
  foreach s in array slots loop
    select count(*), max(p.server_time) into n, lastp from public.photos p where p.dossier_id = p_dossier and p.step_key = s and p.origine = 'client';
    if s in ('cl_memo_assurance', 'cl_carte_grise') then
      select n + count(*), greatest(lastp, max(dd.created_at)) into n, lastp from public.dossier_documents dd
       where dd.dossier_id = p_dossier and dd.kind = case s when 'cl_memo_assurance' then 'attestation_client' else 'carte_grise_client' end;
    end if;
    select * into r from public.client_photo_reviews x where x.dossier_id = p_dossier and x.slot = s order by x.created_at desc limit 1;
    st := case when n = 0 then 'manquante' else 'recue' end; msg := null;
    if found and (lastp is null or r.created_at >= lastp) then
      if r.decision = 'a_refaire' then st := 'a_refaire'; msg := r.message; elsif n > 0 then st := 'validee'; end if;
    end if;
    if array_position(slots, s) <= 5 and n > 0 and st <> 'a_refaire' then recus := recus + 1; end if;
    out := out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('slot', s, 'photos', n, 'statut', st, 'message', msg)));
  end loop;
  select * into d from public.dossiers where id = p_dossier;
  formok := coalesce(btrim(d.client_nom), '') <> '' and coalesce(btrim(d.client_prenom), '') <> '' and coalesce(btrim(d.client_email), '') <> ''
        and coalesce(btrim(d.client_telephone), '') <> '' and coalesce(btrim(d.client_adresse), '') <> '' and coalesce(d.plaque, '') <> ''
        and coalesce(btrim(d.assureur), '') <> '' and coalesce(btrim(d.n_contrat), '') <> '';
  return jsonb_build_object('recus', recus, 'attendus', 5, 'form_ok', formok, 'date_ok', d.date_sinistre is not null, 'slots', out);
end $$;

-- ===== « Infos client reçues » : formulaire, 5 pièces ET date du sinistre =====
create or replace function public.portal_auto_advance(p_dossier uuid) returns text
language plpgsql security definer set search_path = public as
$$ declare c jsonb; cur text;
begin
  select statut into cur from public.dossiers where id = p_dossier;
  if cur is distinct from 'Nouveau' then return cur; end if;
  c := public.portal_completude(p_dossier);
  if (c ->> 'recus')::int >= (c ->> 'attendus')::int and (c ->> 'form_ok')::boolean and (c ->> 'date_ok')::boolean then
    update public.dossiers set statut = 'Infos client reçues' where id = p_dossier;
    return 'Infos client reçues';
  end if;
  return cur;
end $$;

-- ===== Déclaration : contrôle serveur (date, 5 pièces, rien « à refaire ») ; idempotente une fois datée =====
create or replace function public.portal_declare(p_dossier uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers; first boolean := false; c jsonb; manque text[] := array[]::text[]; s jsonb; k text;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found then raise exception 'dossier introuvable'; end if;
  if d.client_declared_at is null then
    if d.date_sinistre is null then raise exception 'Indiquez la date du sinistre.'; end if;
    c := public.portal_completude(p_dossier);
    -- dans l'ordre du parcours : carte grise, attestation, gros plan (cl_bris_2), plan large (cl_bris_1), intérieur (cl_bris_3)
    foreach k in array array['cl_carte_grise', 'cl_memo_assurance', 'cl_bris_2', 'cl_bris_1', 'cl_bris_3'] loop
      select x into s from jsonb_array_elements(c -> 'slots') x where x ->> 'slot' = k;
      if s is null or (s ->> 'photos')::int = 0 or (s ->> 'statut') = 'a_refaire' then
        manque := array_append(manque, case k when 'cl_carte_grise' then 'la carte grise' when 'cl_memo_assurance' then 'l''attestation d''assurance'
          when 'cl_bris_2' then 'la photo gros plan' when 'cl_bris_1' then 'la photo plan large' else 'la photo intérieur' end);
      end if;
    end loop;
    if coalesce(btrim(d.assureur), '') = '' then manque := array_append(manque, 'votre compagnie d''assurance'); end if;
    if array_length(manque, 1) is not null then raise exception 'Il manque : %.', array_to_string(manque, ', '); end if;
    update public.dossiers set client_declared_at = now() where id = p_dossier;
    insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, null, 'declaration_client', '{}'::jsonb);
    first := true;
  end if;
  return jsonb_build_object('premiere', first, 'declared_at', coalesce(d.client_declared_at, now()));
end $$;

-- ===== Réinitialisation (interne) : la date du sinistre repart aussi ; le vitrage (saisie opérateur) reste =====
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
         annee = null, client_adresse = null, contexte_sinistre = null, date_sinistre = null, statut = 'Nouveau', statut_change_at = now()
   where id = p_dossier;
  insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, p_by, 'portail_reinitialise', jsonb_build_object('photos', n_photos, 'documents', n_docs));
  return jsonb_build_object('photos', n_photos, 'documents', n_docs, 'photo_paths', to_jsonb(photo_paths), 'docs', doc_items,
    'lien_actif', exists (select 1 from public.client_tokens where dossier_id = p_dossier and kind = 'portail' and revoked_at is null and expires_at > now()));
end $$;

-- ===== Photo du client : + métadonnées de qualité (clés en liste blanche, nombres bornés) ; nouveaux libellés des 3 photos =====
drop function if exists public.portal_register_photo(uuid, uuid, text, text, text);
create or replace function public.portal_register_photo(p_dossier uuid, p_id uuid, p_slot text, p_sha text, p_ua text default null, p_meta jsonb default null) returns void
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers; label text; q jsonb := null; w int := null; h int := null; mode text := null; a jsonb; alertes jsonb := '[]'::jsonb;
begin
  if p_slot is null or p_slot !~ '^cl_(vin|carte_grise|memo_assurance|bris_[1-6])$' then raise exception 'Pièce inconnue'; end if;
  if p_sha is null or p_sha !~ '^[0-9a-f]{64}$' then raise exception 'empreinte invalide'; end if;
  select * into d from public.dossiers where id = p_dossier;
  if not found then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  if (select count(*) from public.photos where dossier_id = p_dossier and origine = 'client') >= 30 then raise exception 'Limite de photos atteinte pour ce dossier'; end if;
  if (select count(*) from public.photos where dossier_id = p_dossier and step_key = p_slot and origine = 'client') >= 4 then raise exception 'Trop de photos pour cette pièce'; end if;
  label := case p_slot when 'cl_vin' then 'VIN (client)' when 'cl_carte_grise' then 'Carte grise (client)' when 'cl_memo_assurance' then 'Attestation d''assurance (client)'
    when 'cl_bris_2' then 'Gros plan de l''impact (client)' when 'cl_bris_1' then 'Plan large (client)' when 'cl_bris_3' then 'Intérieur (client)'
    else 'Photo supplémentaire (client) ' || (right(p_slot, 1)::int - 3)::text end;
  if p_meta is not null and jsonb_typeof(p_meta) = 'object' and pg_column_size(p_meta) <= 2048 then
    if jsonb_typeof(p_meta -> 'w') = 'number' and (p_meta ->> 'w')::numeric between 1 and 20000 then w := (p_meta ->> 'w')::numeric::int; end if;
    if jsonb_typeof(p_meta -> 'h') = 'number' and (p_meta ->> 'h')::numeric between 1 and 20000 then h := (p_meta ->> 'h')::numeric::int; end if;
    if p_meta ->> 'mode' in ('camera', 'galerie') then mode := p_meta ->> 'mode'; end if;
    if jsonb_typeof(p_meta -> 'alertes') = 'array' then
      for a in select * from jsonb_array_elements(p_meta -> 'alertes') limit 8 loop
        if jsonb_typeof(a) = 'string' and (a #>> '{}') in ('flou', 'sombre', 'reflets', 'petite') then alertes := alertes || a; end if;
      end loop;
    end if;
    q := jsonb_strip_nulls(jsonb_build_object(
      'nettete', case when jsonb_typeof(p_meta -> 'nettete') = 'number' then least(greatest((p_meta ->> 'nettete')::numeric, 0), 10) end,
      'lumi', case when jsonb_typeof(p_meta -> 'lumi') = 'number' then least(greatest((p_meta ->> 'lumi')::numeric, 0), 255) end,
      'crames', case when jsonb_typeof(p_meta -> 'crames') = 'number' then least(greatest((p_meta ->> 'crames')::numeric, 0), 1) end,
      'alertes', case when jsonb_array_length(alertes) > 0 then alertes end,
      'quand_meme', case when jsonb_typeof(p_meta -> 'quand_meme') = 'boolean' then (p_meta -> 'quand_meme')::boolean end,
      'source_px', case when jsonb_typeof(p_meta -> 'source_px') = 'array' and jsonb_array_length(p_meta -> 'source_px') = 2
        and jsonb_typeof(p_meta -> 'source_px' -> 0) = 'number' and jsonb_typeof(p_meta -> 'source_px' -> 1) = 'number'
        then jsonb_build_array(least(greatest((p_meta -> 'source_px' ->> 0)::numeric, 0), 100000)::int, least(greatest((p_meta -> 'source_px' ->> 1)::numeric, 0), 100000)::int) end,
      'vitrage', d.vitrage));
    if q = '{}'::jsonb then q := null; end if;
  end if;
  insert into public.photos (id, dossier_id, step_key, step_label, user_id, plaque, numero, path_original, path_stamped, sha256, device_time, origine, phase, user_agent, width, height, capture_mode, qualite)
  values (p_id, p_dossier, p_slot, label, null, coalesce(d.plaque, 'SANS PLAQUE'), d.numero,
          p_dossier::text || '/' || p_id::text || '/original.jpg', p_dossier::text || '/' || p_id::text || '/original.jpg', p_sha, now(), 'client', 'client', left(p_ua, 300), w, h, mode, q);
end $$;

-- ===== Vue du technicien : + vitrage (en fin de liste) =====
drop view if exists public.dossiers_tech;
create view public.dossiers_tech with (security_barrier = true) as
select d.id, d.numero, s.technicien as statut_technicien, d.statut_change_at, d.technicien_id, d.created_at, d.updated_at,
       d.plaque, d.vin, d.marque, d.modele, d.annee, d.finition, d.equipements,
       d.client_nom, d.client_prenom, d.client_telephone, d.client_adresse,
       d.ref_pare_brise, d.date_intervention, d.heure_intervention, d.creneau, d.calibrage_requis, d.calibrage_statut,
       d.calibration_status, d.calibration_note, d.calibration_at,
       d.sent_to_tech_at, d.tech_seen_at, d.tech_done_at, d.sent_to_calibreur_at,
       case when d.franchise is not null then 0::numeric end as franchise,
       case when d.date_declaration is not null then date '1970-01-01' end as date_declaration,
       d.calibration_conforme,
       d.vitrage
  from public.dossiers d
  left join public.statuts s on s.key = d.statut
 where d.technicien_id = auth.uid() and public.is_active();
revoke all on public.dossiers_tech from public, anon, authenticated;
grant select on public.dossiers_tech to authenticated;

-- ===== Suivi : calibrage « non requis » quand le vitrage n'est pas le pare-brise =====
create or replace function public.portal_suivi(p_hash text) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare t public.client_tokens; d public.dossiers; ordre integer; adas boolean; planifie integer; avant integer; pose integer;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into t from public.client_tokens where token_hash = p_hash and kind = 'suivi' and revoked_at is null and expires_at > now();
  if not found then return null; end if;
  select * into d from public.dossiers where id = t.dossier_id;
  if not found or d.purged_at is not null then return null; end if;
  update public.client_tokens set last_used_at = now(), use_count = use_count + 1 where id = t.id;
  ordre := coalesce(public.statut_ordre(d.statut), 0);
  planifie := coalesce(public.statut_ordre('Planifié'), 30); avant := coalesce(public.statut_ordre('Avant pose'), 55); pose := coalesce(public.statut_ordre('Posé'), 80);
  adas := d.vitrage = 'pare_brise' and ((d.equipements ->> 'camera_adas') = 'oui' or coalesce(d.calibrage_requis, false));
  return jsonb_build_object(
    'numero', d.numero, 'prenom', d.client_prenom, 'annule', d.statut = 'Annulé', 'expires_at', t.expires_at,
    'etapes', jsonb_build_array(
      jsonb_build_object('key', 'declaration', 'label', 'Déclaration du sinistre',
        'etat', case when d.client_declared_at is not null then 'fait' else 'en_cours' end, 'date', d.client_declared_at),
      jsonb_build_object('key', 'intervention', 'label', 'Programmation de l''intervention',
        'etat', case when d.statut = 'Clos' or ordre >= planifie or d.date_intervention is not null then 'fait' else 'a_venir' end,
        'date', d.date_intervention, 'creneau', d.creneau, 'realisee', d.statut = 'Clos' or ordre >= pose, 'en_cours', ordre >= avant and ordre < pose),
      jsonb_build_object('key', 'calibrage', 'label', 'Programmation du calibrage',
        'etat', case when not adas then 'non_requis' when d.calibration_at is not null or d.sent_to_calibreur_at is not null or d.statut = 'Clos' then 'fait' else 'a_venir' end,
        'date', coalesce(d.calibration_at, d.sent_to_calibreur_at), 'realisee', d.calibration_at is not null),
      jsonb_build_object('key', 'cloture', 'label', 'Clôture du dossier',
        'etat', case when d.statut = 'Clos' then 'fait' else 'a_venir' end, 'date', case when d.statut = 'Clos' then d.statut_change_at end)));
end $$;

-- ===== Droits : portail par la clé de service seulement =====
revoke all on function public.portal_state(uuid), public.portal_save_form(uuid, jsonb), public.portal_completude(uuid), public.portal_auto_advance(uuid),
  public.portal_declare(uuid), public.portal_reset(uuid, uuid), public.portal_register_photo(uuid, uuid, text, text, text, jsonb), public.portal_suivi(text)
  from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_state(uuid), public.portal_save_form(uuid, jsonb), public.portal_completude(uuid), public.portal_auto_advance(uuid),
    public.portal_declare(uuid), public.portal_reset(uuid, uuid), public.portal_register_photo(uuid, uuid, text, text, text, jsonb), public.portal_suivi(text) to service_role; end if; end $$;


-- ===== 42_suivi_depuis_portail.sql =====
-- Étape 42 : le bouton « Suivre mon sinistre » de la page de confirmation marche à tout moment, pas seulement juste après « Enregistrer ma déclaration ».
-- Le lien de suivi (jeton à part, envoyé par e-mail) n'est connu qu'au moment de la déclaration (seule son empreinte est en base). Le portail peut donc aussi
-- ouvrir la page de suivi avec son propre lien : même contenu (4 étapes, rien d'autre), pas de nouveau jeton, le lien de l'e-mail reste valable.
-- Rejouable. Retour arrière : remettre portal_suivi de 41_portail_etapes.sql et supprimer portal_suivi_portail / portal_suivi_dossier.

-- Contenu de la page de suivi (extrait de portal_suivi de l'étape 41, inchangé)
create or replace function public.portal_suivi_dossier(p_dossier uuid, p_expires timestamptz) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers; ordre integer; adas boolean; planifie integer; avant integer; pose integer;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found or d.purged_at is not null then return null; end if;
  ordre := coalesce(public.statut_ordre(d.statut), 0);
  planifie := coalesce(public.statut_ordre('Planifié'), 30); avant := coalesce(public.statut_ordre('Avant pose'), 55); pose := coalesce(public.statut_ordre('Posé'), 80);
  adas := d.vitrage = 'pare_brise' and ((d.equipements ->> 'camera_adas') = 'oui' or coalesce(d.calibrage_requis, false));
  return jsonb_build_object(
    'numero', d.numero, 'prenom', d.client_prenom, 'annule', d.statut = 'Annulé', 'expires_at', p_expires,
    'etapes', jsonb_build_array(
      jsonb_build_object('key', 'declaration', 'label', 'Déclaration du sinistre',
        'etat', case when d.client_declared_at is not null then 'fait' else 'en_cours' end, 'date', d.client_declared_at),
      jsonb_build_object('key', 'intervention', 'label', 'Programmation de l''intervention',
        'etat', case when d.statut = 'Clos' or ordre >= planifie or d.date_intervention is not null then 'fait' else 'a_venir' end,
        'date', d.date_intervention, 'creneau', d.creneau, 'realisee', d.statut = 'Clos' or ordre >= pose, 'en_cours', ordre >= avant and ordre < pose),
      jsonb_build_object('key', 'calibrage', 'label', 'Programmation du calibrage',
        'etat', case when not adas then 'non_requis' when d.calibration_at is not null or d.sent_to_calibreur_at is not null or d.statut = 'Clos' then 'fait' else 'a_venir' end,
        'date', coalesce(d.calibration_at, d.sent_to_calibreur_at), 'realisee', d.calibration_at is not null),
      jsonb_build_object('key', 'cloture', 'label', 'Clôture du dossier',
        'etat', case when d.statut = 'Clos' then 'fait' else 'a_venir' end, 'date', case when d.statut = 'Clos' then d.statut_change_at end)));
end $$;

-- Lien de suivi (jeton « suivi »)
create or replace function public.portal_suivi(p_hash text) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare t public.client_tokens; r jsonb;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into t from public.client_tokens where token_hash = p_hash and kind = 'suivi' and revoked_at is null and expires_at > now();
  if not found then return null; end if;
  r := public.portal_suivi_dossier(t.dossier_id, t.expires_at);
  if r is null then return null; end if;
  update public.client_tokens set last_used_at = now(), use_count = use_count + 1 where id = t.id;
  return r;
end $$;

-- Lien du portail (jeton « portail ») : lecture seule, sans compter une visite
create or replace function public.portal_suivi_portail(p_hash text) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare t public.client_tokens;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into t from public.client_tokens where token_hash = p_hash and kind = 'portail' and revoked_at is null and expires_at > now();
  if not found then return null; end if;
  return public.portal_suivi_dossier(t.dossier_id, t.expires_at);
end $$;

revoke all on function public.portal_suivi_dossier(uuid, timestamptz), public.portal_suivi(text), public.portal_suivi_portail(text) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_suivi_dossier(uuid, timestamptz), public.portal_suivi(text), public.portal_suivi_portail(text) to service_role; end if; end $$;


-- ===== 43_calibreur_lien.sql =====
-- Étape 43 : lien calibreur sans compte. Le mail ne contient aucune donnée ; tout est derrière le lien.
--  1. L'administrateur « envoie au calibreur » : un lien à jeton (seule l'empreinte est en base) est créé pour le calibreur affecté au dossier.
--     Il expire 48 h après la date et l'heure prévues de l'intervention (heure du créneau si elle est lisible, sinon fin de journée, heure de Paris).
--  2. Le calibreur ouvre le lien, demande un code : SMS à 4 chiffres vers le numéro ENREGISTRÉ de sa fiche contact (jamais un numéro saisi sur la page).
--  3. Le bon code ouvre une session de 5 h d'inactivité ; passé ce délai sans activité, un nouveau SMS est demandé. Le lien reste valable jusqu'à l'expiration.
--  4. Après l'expiration (ou si l'administrateur renvoie un lien), plus rien n'est lisible.
-- Tout passe par l'Edge Function calibreur-lien (clé de service) : ces fonctions ne sont exécutables que par service_role, sauf cal_issue_link (administrateur connecté).
-- Rejouable. Après 42_suivi_depuis_portail.sql. Retour arrière : supabase/down/43_calibreur_lien.down.sql.

create table if not exists public.cal_links (
  id uuid primary key default gen_random_uuid(),
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  sent_at timestamptz,
  last_open_at timestamptz,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists cal_links_dossier_idx on public.cal_links (dossier_id);

create table if not exists public.cal_codes (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.cal_links(id) on delete cascade,
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  attempts integer not null default 0,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists cal_codes_link_idx on public.cal_codes (link_id, created_at desc);

create table if not exists public.cal_sessions (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.cal_links(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists cal_sessions_link_idx on public.cal_sessions (link_id);

-- Aucune lecture ni écriture directe : fonctions seulement
alter table public.cal_links enable row level security;
alter table public.cal_codes enable row level security;
alter table public.cal_sessions enable row level security;
revoke all on public.cal_links, public.cal_codes, public.cal_sessions from public, anon, authenticated;

-- ===== Création du lien (administrateur connecté) =====
-- Renvoie ce qu'il faut pour écrire le mail ; le jeton, lui, n'existe en clair que dans la fonction qui l'envoie.
create or replace function public.cal_issue_link(p_dossier uuid, p_hash text) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers; c public.contacts; lid uuid; hm text[]; fin timestamptz;
begin
  if not public.is_admin() then raise exception 'Accès refusé' using errcode = '42501'; end if;
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then raise exception 'Jeton invalide.' using errcode = 'P0001'; end if;
  select * into d from public.dossiers where id = p_dossier;
  if not found then raise exception 'Dossier introuvable.' using errcode = 'P0001'; end if;
  if d.calibreur_id is null then raise exception 'Affecte d''abord un calibreur au dossier.' using errcode = 'P0001'; end if;
  if d.date_intervention is null then raise exception 'Renseigne la date d''intervention : le lien expire 48 h après.' using errcode = 'P0001'; end if;
  select * into c from public.contacts where id = d.calibreur_id;
  if not found then raise exception 'Calibreur introuvable.' using errcode = 'P0001'; end if;
  if coalesce(btrim(c.email), '') = '' then raise exception 'Le calibreur n''a pas d''e-mail enregistré dans ses contacts.' using errcode = 'P0001'; end if;
  if coalesce(btrim(c.telephone), '') = '' then raise exception 'Le calibreur n''a pas de numéro de téléphone enregistré dans ses contacts.' using errcode = 'P0001'; end if;
  -- heure du créneau (« 18h », « 18:30 », « 9h30-11h ») : la première heure lisible ; sinon fin de journée
  hm := regexp_match(coalesce(d.creneau, ''), '([01]?[0-9]|2[0-3])\s*[hH:]\s*([0-5][0-9])?');
  fin := ((d.date_intervention::timestamp + case when hm is null then time '23:59' else make_time(hm[1]::int, coalesce(hm[2], '0')::int, 0) end) at time zone 'Europe/Paris') + interval '48 hours';
  update public.cal_links set revoked_at = now() where dossier_id = p_dossier and revoked_at is null;
  insert into public.cal_links (dossier_id, contact_id, token_hash, expires_at) values (p_dossier, c.id, p_hash, fin) returning id into lid;
  insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, auth.uid(), 'lien_calibreur_cree', jsonb_build_object('expire', fin));
  return jsonb_build_object('link_id', lid, 'email', c.email, 'prenom', c.prenom, 'expires_at', fin,
    'date_intervention', d.date_intervention, 'creneau', d.creneau, 'adresse', d.client_adresse);
end $$;

create or replace function public.cal_mark_sent(p_link uuid) returns void
language plpgsql security definer set search_path = public as
$$ begin
  if not public.is_admin() then raise exception 'Accès refusé' using errcode = '42501'; end if;
  update public.cal_links set sent_at = now() where id = p_link;
end $$;

create or replace function public.cal_revoke(p_link uuid) returns void
language plpgsql security definer set search_path = public as
$$ begin
  if not public.is_admin() then raise exception 'Accès refusé' using errcode = '42501'; end if;
  update public.cal_links set revoked_at = now() where id = p_link and revoked_at is null;
end $$;

-- ===== Côté calibreur (Edge Function, clé de service) =====
create or replace function public.cal_open(p_hash text) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare l public.cal_links;
begin
  select * into l from public.cal_links x where x.token_hash = p_hash and x.revoked_at is null and x.expires_at > now()
    and exists (select 1 from public.dossiers d where d.id = x.dossier_id and d.purged_at is null);
  if not found then return null; end if;
  update public.cal_links set last_open_at = now() where id = l.id;
  return jsonb_build_object('link_id', l.id, 'dossier_id', l.dossier_id, 'expires_at', l.expires_at);
end $$;

-- Numéro et e-mail ENREGISTRÉS du calibreur du lien (jamais envoyés au navigateur en entier)
create or replace function public.cal_contact(p_link uuid) returns jsonb
language sql stable security definer set search_path = public as
$$ select jsonb_build_object('telephone', c.telephone, 'prenom', c.prenom)
   from public.cal_links l join public.contacts c on c.id = l.contact_id where l.id = p_link $$;

-- Nouveau code à 4 chiffres : 3 demandes par heure au plus ; un code valable 10 min ; l'ancien est annulé
create or replace function public.cal_new_code(p_link uuid, p_hash text, p_ttl_s integer default 600) returns boolean
language plpgsql security definer set search_path = public as
$$ begin
  if (select count(*) from public.cal_codes where link_id = p_link and created_at > now() - interval '1 hour') >= 3 then return false; end if;
  update public.cal_codes set used_at = now() where link_id = p_link and used_at is null;
  insert into public.cal_codes (link_id, code_hash, expires_at) values (p_link, p_hash, now() + make_interval(secs => least(greatest(p_ttl_s, 60), 900)));
  return true;
end $$;

-- Vérifie le code : 5 essais au plus par code, usage unique
create or replace function public.cal_check_code(p_link uuid, p_hash text) returns boolean
language plpgsql security definer set search_path = public as
$$ declare c public.cal_codes;
begin
  select * into c from public.cal_codes where link_id = p_link and used_at is null and expires_at > now() order by created_at desc limit 1 for update;
  if not found then return false; end if;
  if c.code_hash = p_hash then update public.cal_codes set used_at = now() where id = c.id; return true; end if;
  update public.cal_codes set attempts = attempts + 1, used_at = case when attempts + 1 >= 5 then now() else null end where id = c.id;
  return false;
end $$;

create or replace function public.cal_new_session(p_link uuid, p_hash text) returns void
language plpgsql security definer set search_path = public as
$$ begin
  delete from public.cal_sessions where last_seen_at < now() - interval '1 day';
  insert into public.cal_sessions (link_id, token_hash) values (p_link, p_hash);
end $$;

-- Session valable 5 h d'INACTIVITÉ : chaque appel la prolonge ; au-delà, nouveau SMS
create or replace function public.cal_session_ok(p_link uuid, p_hash text) returns boolean
language plpgsql security definer set search_path = public as
$$ declare n integer;
begin
  update public.cal_sessions s set last_seen_at = now()
   where s.link_id = p_link and s.token_hash = p_hash and s.last_seen_at > now() - interval '5 hours'
     and exists (select 1 from public.cal_links l where l.id = s.link_id and l.revoked_at is null and l.expires_at > now());
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- La fiche : tout ce que voit le calibreur, rien de financier ni d'assurance
create or replace function public.cal_fiche(p_link uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare l public.cal_links; d public.dossiers;
begin
  select * into l from public.cal_links where id = p_link;
  select * into d from public.dossiers where id = l.dossier_id;
  if not found then return null; end if;
  return jsonb_build_object(
    'numero', d.numero, 'plaque', d.plaque, 'vin', d.vin, 'marque', d.marque, 'modele', d.modele, 'annee', d.annee, 'finition', d.finition,
    'equipements', d.equipements, 'ref_pare_brise', d.ref_pare_brise, 'date_intervention', d.date_intervention, 'creneau', d.creneau,
    'client_nom', concat_ws(' ', d.client_prenom, d.client_nom), 'client_telephone', d.client_telephone, 'client_adresse', d.client_adresse,
    'technicien', (select p.nom from public.profiles p where p.id = d.technicien_id),
    'expires_at', l.expires_at,
    'controles', coalesce((select jsonb_agg(jsonb_build_object('label', i.step_label, 'resultat', i.resultat, 'note', i.note) order by i.id)
                             from public.checklist_items i where i.dossier_id = d.id and i.resultat is not null), '[]'::jsonb),
    'photos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'label', p.step_label, 'path', p.path_calibreur) order by p.step_key, p.server_time)
                          from public.photos p where p.dossier_id = d.id and p.path_calibreur is not null and public.calibreur_photo_ok(p.step_key)), '[]'::jsonb),
    'rapports', coalesce((select jsonb_agg(jsonb_build_object('label', x.label, 'created_at', x.created_at) order by x.created_at)
                            from public.dossier_documents x where x.dossier_id = d.id and x.kind = 'rapport_calibrage'), '[]'::jsonb));
end $$;

-- Dépôt du rapport par le calibreur (le fichier est déjà en stockage) : 5 rapports par lien au plus
create or replace function public.cal_register_report(p_link uuid, p_id uuid, p_path text, p_sha text, p_size bigint, p_mime text) returns void
language plpgsql security definer set search_path = public as
$$ declare l public.cal_links;
begin
  select * into l from public.cal_links where id = p_link and revoked_at is null and expires_at > now();
  if not found then raise exception 'Ce lien n''est plus valable.' using errcode = 'P0001'; end if;
  if (select count(*) from public.dossier_documents where dossier_id = l.dossier_id and kind = 'rapport_calibrage' and created_by is null) >= 5 then
    raise exception 'Nombre maximum de rapports atteint.' using errcode = 'P0001'; end if;
  insert into public.dossier_documents (id, dossier_id, kind, label, path, sha256, mime, size, created_by)
    values (p_id, l.dossier_id, 'rapport_calibrage', 'Rapport de calibrage (déposé par le calibreur)', p_path, p_sha, p_mime, p_size, null);
  insert into public.audit_log (dossier_id, user_id, action, details) values (l.dossier_id, null, 'rapport_calibrage_depose', jsonb_build_object('mime', p_mime, 'taille', p_size));
end $$;

-- Expiration : les sessions et codes des liens échus ne servent plus ; nettoyage à chaque purge (appelable par cron)
create or replace function public.cal_purge() returns integer
language plpgsql security definer set search_path = public as
$$ declare n integer;
begin
  delete from public.cal_links where expires_at < now() - interval '30 days';
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.cal_issue_link(uuid, text), public.cal_mark_sent(uuid), public.cal_revoke(uuid), public.cal_open(text), public.cal_contact(uuid),
  public.cal_new_code(uuid, text, integer), public.cal_check_code(uuid, text), public.cal_new_session(uuid, text), public.cal_session_ok(uuid, text),
  public.cal_fiche(uuid), public.cal_register_report(uuid, uuid, text, text, bigint, text), public.cal_purge() from public, anon, authenticated;
grant execute on function public.cal_issue_link(uuid, text), public.cal_mark_sent(uuid), public.cal_revoke(uuid) to authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.cal_open(text), public.cal_contact(uuid), public.cal_new_code(uuid, text, integer), public.cal_check_code(uuid, text),
    public.cal_new_session(uuid, text), public.cal_session_ok(uuid, text), public.cal_fiche(uuid), public.cal_register_report(uuid, uuid, text, text, bigint, text),
    public.cal_purge() to service_role; end if; end $$;


-- ===== 44_suivi_otp.sql =====
-- Étape 44 : vérification par code (SMS ou e-mail) avant d'afficher la page de suivi. Rejouable. Après 43_calibreur_lien.sql.
--  * Le client ouvre son lien de suivi, choisit SMS ou e-mail, reçoit un code à 6 chiffres (10 min, 5 essais) puis saisit le code.
--  * Seule l'empreinte du code est stockée. Un code = un envoi par minute, 5 par heure et par lien. Après saisie juste, une session
--    de 12 h est ouverte pour cet appareil (empreinte seulement, comme les jetons).
--  * Tout passe par la clé de service (fonction Edge client-portal) : aucune table ni fonction n'est accessible depuis le navigateur.
create table if not exists public.suivi_otp (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  channel text not null check (channel in ('sms', 'email')),
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  attempts integer not null default 0,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists suivi_otp_token_idx on public.suivi_otp (token_hash, created_at desc);

create table if not exists public.suivi_session (
  session_hash text primary key check (session_hash ~ '^[0-9a-f]{64}$'),
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists suivi_session_token_idx on public.suivi_session (token_hash);

alter table public.suivi_otp enable row level security;
alter table public.suivi_session enable row level security;
revoke all on public.suivi_otp, public.suivi_session from public, anon, authenticated;

-- Dossier d'un lien actif (jeton de suivi OU de portail, non révoqué, non expiré, dossier non purgé) ; null sinon
create or replace function public.suivi_token_dossier(p_hash text) returns uuid
language plpgsql stable security definer set search_path = public as
$$ declare d uuid;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  select t.dossier_id into d from public.client_tokens t join public.dossiers x on x.id = t.dossier_id
   where t.token_hash = p_hash and t.kind in ('suivi', 'portail') and t.revoked_at is null and t.expires_at > now() and x.purged_at is null;
  return d;
end $$;

-- Coordonnées du client pour l'envoi du code (clé de service seulement ; le serveur les masque avant de les montrer)
create or replace function public.suivi_otp_target(p_hash text) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare d uuid; r public.dossiers;
begin
  d := public.suivi_token_dossier(p_hash);
  if d is null then return null; end if;
  select * into r from public.dossiers where id = d;
  return jsonb_build_object('dossier_id', d, 'prenom', r.client_prenom, 'telephone', nullif(btrim(r.client_telephone), ''), 'email', nullif(btrim(r.client_email), ''));
end $$;

-- Enregistre un nouveau code (l'empreinte, jamais le code). Annule les codes précédents. 1 par minute, 5 par heure et par lien.
create or replace function public.suivi_otp_issue(p_hash text, p_channel text, p_code_hash text, p_ttl_s integer default 600) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare d uuid; exp timestamptz;
begin
  if p_channel not in ('sms', 'email') then raise exception 'Moyen d''envoi inconnu.'; end if;
  if p_code_hash is null or p_code_hash !~ '^[0-9a-f]{64}$' then raise exception 'Code invalide.'; end if;
  d := public.suivi_token_dossier(p_hash);
  if d is null then raise exception 'Ce lien n''est plus valable.'; end if;
  if exists (select 1 from public.suivi_otp where token_hash = p_hash and created_at > now() - interval '60 seconds') then
    raise exception 'Patientez une minute avant de demander un nouveau code.'; end if;
  if (select count(*) from public.suivi_otp where token_hash = p_hash and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'Trop de demandes de code. Réessayez dans une heure.'; end if;
  delete from public.suivi_otp where created_at < now() - interval '2 days';
  delete from public.suivi_session where expires_at < now();
  update public.suivi_otp set consumed_at = now() where token_hash = p_hash and consumed_at is null;
  exp := now() + make_interval(secs => least(greatest(coalesce(p_ttl_s, 600), 60), 1800));
  insert into public.suivi_otp (token_hash, dossier_id, channel, code_hash, expires_at) values (p_hash, d, p_channel, p_code_hash, exp);
  return jsonb_build_object('expires_at', exp);
end $$;

-- Vérifie un code. 5 essais par code. Renvoie { ok } ou { ok:false, restants } ou { ok:false, verrouille:true } (jamais d'exception : l'essai doit être compté).
create or replace function public.suivi_otp_check(p_hash text, p_code_hash text) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare o public.suivi_otp;
begin
  if public.suivi_token_dossier(p_hash) is null then return jsonb_build_object('ok', false, 'verrouille', true); end if;
  select * into o from public.suivi_otp where token_hash = p_hash and consumed_at is null and expires_at > now() order by created_at desc limit 1 for update;
  if not found then return jsonb_build_object('ok', false, 'verrouille', true); end if;
  if o.attempts >= 5 then update public.suivi_otp set consumed_at = now() where id = o.id; return jsonb_build_object('ok', false, 'verrouille', true); end if;
  if p_code_hash is not null and o.code_hash = p_code_hash then
    update public.suivi_otp set consumed_at = now(), attempts = attempts + 1 where id = o.id;
    return jsonb_build_object('ok', true);
  end if;
  update public.suivi_otp set attempts = attempts + 1, consumed_at = case when attempts + 1 >= 5 then now() end where id = o.id;
  return jsonb_build_object('ok', false, 'restants', greatest(5 - (o.attempts + 1), 0), 'verrouille', o.attempts + 1 >= 5);
end $$;

-- Session de l'appareil après un code juste (empreinte seulement). 20 sessions au plus par lien.
create or replace function public.suivi_session_issue(p_hash text, p_session_hash text, p_ttl_hours integer default 12) returns timestamptz
language plpgsql security definer set search_path = public as
$$ declare d uuid; exp timestamptz;
begin
  if p_session_hash is null or p_session_hash !~ '^[0-9a-f]{64}$' then raise exception 'Session invalide.'; end if;
  d := public.suivi_token_dossier(p_hash);
  if d is null then raise exception 'Ce lien n''est plus valable.'; end if;
  exp := now() + make_interval(hours => least(greatest(coalesce(p_ttl_hours, 12), 1), 72));
  delete from public.suivi_session where token_hash = p_hash and session_hash in
    (select session_hash from public.suivi_session where token_hash = p_hash order by created_at desc offset 19);
  insert into public.suivi_session (session_hash, token_hash, dossier_id, expires_at) values (p_session_hash, p_hash, d, exp);
  return exp;
end $$;

create or replace function public.suivi_session_ok(p_hash text, p_session_hash text) returns boolean
language plpgsql stable security definer set search_path = public as
$$ begin
  if p_session_hash is null or p_session_hash !~ '^[0-9a-f]{64}$' or public.suivi_token_dossier(p_hash) is null then return false; end if;
  return exists (select 1 from public.suivi_session where session_hash = p_session_hash and token_hash = p_hash and expires_at > now());
end $$;

revoke all on function public.suivi_token_dossier(text), public.suivi_otp_target(text), public.suivi_otp_issue(text, text, text, integer), public.suivi_otp_check(text, text),
  public.suivi_session_issue(text, text, integer), public.suivi_session_ok(text, text) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.suivi_token_dossier(text), public.suivi_otp_target(text), public.suivi_otp_issue(text, text, text, integer), public.suivi_otp_check(text, text),
    public.suivi_session_issue(text, text, integer), public.suivi_session_ok(text, text) to service_role; end if; end $$;


-- ===== 45_equipe_et_leads.sql =====
-- Étape 45 : leads (prénom, code postal, SIRET), contacts internes (techniciens, partenaires techniciens, calibreurs), SMS « documents vérifiés ».
--  1. leads : contact_prenom (contact_nom reste le nom de famille), code_postal, siret (14 chiffres, professionnels).
--  2. contacts.type : « Technicien » (nos employés), « Partenaire technicien » (société sous-traitante), « Calibreur ».
--     Les anciens « Partenaire » deviennent « Partenaire technicien ». « Support / Fournisseur » et « À contacter » ne sont plus proposés
--     mais les fiches existantes restent valides.
--  3. dossiers.docs_verified_sms_at : horodatage de l'envoi du SMS « Vos documents ont bien été vérifiés » (un seul envoi par dossier).
-- Rejouable. Après 44_suivi_otp.sql.

alter table public.leads add column if not exists contact_prenom text;
alter table public.leads add column if not exists code_postal text;
alter table public.leads add column if not exists siret text;
alter table public.leads drop constraint if exists leads_identite_chk;
alter table public.leads add constraint leads_identite_chk check (
  length(coalesce(contact_prenom, '')) <= 120
  and (code_postal is null or code_postal ~ '^[0-9]{5}$')
  and (siret is null or siret ~ '^[0-9]{14}$'));

alter table public.contacts drop constraint if exists contacts_type_check;
update public.contacts set type = 'Partenaire technicien' where type = 'Partenaire';
alter table public.contacts add constraint contacts_type_check
  check (type in ('Technicien', 'Partenaire technicien', 'Calibreur', 'Partenaire', 'Support / Fournisseur', 'À contacter'));

alter table public.dossiers add column if not exists docs_verified_sms_at timestamptz;


-- ===== 46_photos_avant.sql =====
-- Étape 46 : photos AVANT allégées. Le pare-brise ne concerne que l'avant : face avant, côtés gauche et droit, dommage (large + gros plan)
-- et tableau de bord. La photo de l'arrière devient facultative. Miroir de PHOTO_STEPS (src/dossiers/photoSteps.ts). Rejouable. Après 45.
create or replace function public.tech_has_photos(p_dossier uuid, p_phase text) returns boolean
language sql stable security definer set search_path = public as
$$ select not exists (
     select unnest(
       case when p_phase = 'avant' then
          array['av_face', 'av_cote_g', 'av_cote_d', 'av_dommage_large', 'av_dommage_zoom', 'av_tableau']
          || case when (select equipements ->> 'camera_adas' from public.dossiers where id = p_dossier) = 'oui' then array['av_camera'] else array[]::text[] end
        else
          array['pe_baie', 'pe_coin_hg', 'pe_coin_hd', 'pe_coin_bg', 'pe_coin_bd', 'pe_bord_haut', 'pe_bord_bas', 'pe_ancien', 'pe_feuillure', 'pe_cordon', 'pe_etiquette']
          || case when p_phase = 'pendant' then array[]::text[]
                  else array['ap_coin_hg', 'ap_coin_hd', 'ap_coin_bg', 'ap_coin_bd', 'ap_bord_haut', 'ap_bord_bas', 'ap_finale']
                       || case when (select equipements ->> 'camera_adas' from public.dossiers where id = p_dossier) = 'oui' then array['ap_camera_fenetre'] else array[]::text[] end
             end
        end)
     except select step_key from public.photos where dossier_id = p_dossier) $$;


-- ===== 47_tarifs_meteo_parkings.sql =====
-- Étape 47 : tarif du technicien partenaire par commune, météo du rendez-vous, parkings couverts. Rejouable. Après 45_equipe_et_leads.sql.
--  1. Réglages par défaut (app_settings) : « tarifs » (gazole, créneau, base de calcul, simulations, palier) et « meteo » (seuils pluie / froid).
--  2. partenaires_tarif : fiche du partenaire (point de départ géocodé, prix min / max, tournées, consommation, hauteur du véhicule) et sa grille
--     de prix par commune (jsonb, calculée par le navigateur avec src/vendor/tarif-technicien.js ; grille_params garde les réglages du calcul
--     pour savoir quand elle est périmée).
--  3. dossiers : adresse géocodée du rendez-vous, heure de fin, parking choisi, prix partenaire FIGÉ (prix_fige_at posé par le serveur ; seul
--     le super administrateur peut le modifier), dernier verdict météo, SMS du lieu (préparé la veille, envoyé après validation de l'équipe).
--  4. parkings (+ retours du technicien) : statuts confirme / officiel / osm / a_verifier / terrain / ko. Retour terrain par parking_retour :
--     un « non » (parking inutilisable ou hauteur insuffisante) le passe en ko, deux « oui » le passent en terrain.
--  5. meteo_checks : historique de chaque vérification météo (probabilité max, mm, température, verdict, alerte).
--  6. partner_billing : ligne « à facturer par le partenaire » créée quand l'intervention est terminée (prix figé) + partner_recap (mois).
--  7. Planification : schedule_meteo_recheck (pg_cron + pg_net, appel horaire de la fonction Edge meteo-recheck qui agit à 7 h et 18 h, heure de Paris).
-- Retour arrière : supabase/down/47_tarifs_meteo_parkings.down.sql. Les 490 parkings de départ : 47_parkings_donnees.sql.

-- ===== 1. Réglages par défaut =====
insert into public.app_settings (key, value) values
  ('tarifs', '{"gazole": 1.75, "creneau": "journee", "base": "temps", "simulations": 500, "pas": 1}'::jsonb),
  ('meteo', '{"seuilProba": 40, "seuilMm": 0.3, "tempMin": 5}'::jsonb)
on conflict (key) do nothing;

-- ===== 2. Partenaires =====
create table if not exists public.partenaires_tarif (
  contact_id uuid primary key references public.contacts(id) on delete cascade,
  raison_sociale text, siret text,
  adresse_depart text, depart_lat double precision, depart_lon double precision,
  prix_min numeric(7,2) not null default 70, prix_max numeric(7,2) not null default 85,
  interventions_min smallint not null default 1, interventions_max smallint not null default 3,
  conso numeric(4,1) not null default 9, hauteur_m numeric(3,2) not null default 2.00,
  grille jsonb, grille_params jsonb, grille_calculee_at timestamptz,
  updated_at timestamptz not null default now(), updated_by uuid default auth.uid(),
  constraint partenaires_tarif_chk check (
    prix_min >= 0 and prix_max >= prix_min and prix_max <= 1000
    and interventions_min between 1 and 5 and interventions_max between interventions_min and 5
    and conso between 1 and 40 and hauteur_m between 1.2 and 4.5
    and (siret is null or siret ~ '^[0-9]{14}$')
    and (depart_lat is null or depart_lat between 40 and 52) and (depart_lon is null or depart_lon between -6 and 10)
    and length(coalesce(raison_sociale, '')) <= 200 and length(coalesce(adresse_depart, '')) <= 300)
);
alter table public.partenaires_tarif enable row level security;
drop policy if exists partenaires_tarif_staff on public.partenaires_tarif;
create policy partenaires_tarif_staff on public.partenaires_tarif for all to authenticated using (public.is_staff()) with check (public.is_staff());

create or replace function public.partenaires_tarif_touch() returns trigger language plpgsql as
$$ begin new.updated_at := now(); return new; end $$;
drop trigger if exists partenaires_tarif_touch on public.partenaires_tarif;
create trigger partenaires_tarif_touch before update on public.partenaires_tarif for each row execute function public.partenaires_tarif_touch();

-- ===== 4. Parkings (avant dossiers : le rendez-vous y fait référence) =====
create table if not exists public.parkings (
  id uuid primary key default gen_random_uuid(),
  nom text not null check (length(btrim(nom)) between 1 and 200),
  commune text, dep text, adresse text,
  lat double precision not null check (lat between 40 and 52), lon double precision not null check (lon between -6 and 10),
  type text not null default 'Souterrain' check (type in ('Souterrain', 'À étages', 'Couvert')),
  hauteur_cm integer check (hauteur_cm is null or hauteur_cm between 100 and 600), places integer check (places is null or places between 0 and 20000),
  sources text[] not null default '{}',
  statut text not null default 'a_verifier' check (statut in ('confirme', 'officiel', 'osm', 'a_verifier', 'terrain', 'ko')),
  verifie_le date, verif_source text, remarque text,
  created_at timestamptz not null default now(), created_by uuid default auth.uid(), updated_at timestamptz not null default now(),
  constraint parkings_limits_chk check (length(coalesce(commune, '')) <= 120 and length(coalesce(adresse, '')) <= 300 and length(coalesce(verif_source, '')) <= 500 and length(coalesce(remarque, '')) <= 1000)
);
create unique index if not exists parkings_uq on public.parkings (nom, commune, lat, lon);
create index if not exists parkings_statut_idx on public.parkings (statut);
alter table public.parkings enable row level security;
drop policy if exists parkings_staff on public.parkings;
create policy parkings_staff on public.parkings for all to authenticated using (public.is_staff()) with check (public.is_staff());

create or replace function public.parkings_touch() returns trigger language plpgsql as
$$ begin new.updated_at := now(); return new; end $$;
drop trigger if exists parkings_touch on public.parkings;
create trigger parkings_touch before update on public.parkings for each row execute function public.parkings_touch();

create table if not exists public.parking_retours (
  id bigint generated always as identity primary key,
  parking_id uuid not null references public.parkings(id) on delete cascade,
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  user_id uuid default auth.uid(),
  viable boolean not null, hauteur_ok boolean not null,
  created_at timestamptz not null default now(),
  unique (dossier_id, parking_id)
);
alter table public.parking_retours enable row level security;
drop policy if exists parking_retours_staff on public.parking_retours;
create policy parking_retours_staff on public.parking_retours for select to authenticated using (public.is_staff());
revoke insert, update, delete on public.parking_retours from authenticated;   -- écriture par parking_retour uniquement

-- ===== 3. Dossiers : rendez-vous, prix figé, météo, SMS du lieu =====
alter table public.dossiers add column if not exists rdv_adresse text;
alter table public.dossiers add column if not exists rdv_lat double precision;
alter table public.dossiers add column if not exists rdv_lon double precision;
alter table public.dossiers add column if not exists rdv_code_insee text;
alter table public.dossiers add column if not exists rdv_commune text;
alter table public.dossiers add column if not exists heure_fin_intervention time;
alter table public.dossiers add column if not exists rdv_parking_id uuid references public.parkings(id) on delete set null;
alter table public.dossiers add column if not exists rdv_parking_nom text;
alter table public.dossiers add column if not exists prix_partenaire numeric(7,2);
alter table public.dossiers add column if not exists prix_detail jsonb;
alter table public.dossiers add column if not exists prix_fige_at timestamptz;
alter table public.dossiers add column if not exists prix_partner_id uuid references public.contacts(id) on delete set null;
alter table public.dossiers add column if not exists meteo_verdict text;
alter table public.dossiers add column if not exists meteo_checked_at timestamptz;
alter table public.dossiers add column if not exists sms_lieu_texte text;
alter table public.dossiers add column if not exists sms_lieu_prepare_at timestamptz;
alter table public.dossiers add column if not exists sms_lieu_envoye_at timestamptz;
alter table public.dossiers drop constraint if exists dossiers_rdv_chk;
alter table public.dossiers add constraint dossiers_rdv_chk check (
  (rdv_lat is null or rdv_lat between 40 and 52) and (rdv_lon is null or rdv_lon between -6 and 10)
  and (prix_partenaire is null or prix_partenaire between 0 and 1000)
  and (meteo_verdict is null or meteo_verdict in ('favorable', 'pluie', 'trop_tot'))
  and length(coalesce(rdv_adresse, '')) <= 300 and length(coalesce(rdv_commune, '')) <= 120 and length(coalesce(rdv_parking_nom, '')) <= 200
  and length(coalesce(sms_lieu_texte, '')) <= 700);

-- Prix figé : la date est posée par le serveur à la première validation ; ensuite seul le super administrateur peut le changer ou le dégeler
create or replace function public.dossiers_prix_fige() returns trigger language plpgsql as
$$ begin
  if old.prix_fige_at is null then
    if new.prix_partenaire is not null then
      if new.prix_partner_id is null then raise exception 'Prix partenaire : partenaire manquant'; end if;
      new.prix_fige_at := now();
    else new.prix_fige_at := null; new.prix_detail := null; new.prix_partner_id := null;
    end if;
  elsif current_user in ('authenticated', 'anon') and not public.is_admin()
        and (new.prix_partenaire is distinct from old.prix_partenaire or new.prix_detail is distinct from old.prix_detail
             or new.prix_partner_id is distinct from old.prix_partner_id or new.prix_fige_at is distinct from old.prix_fige_at) then
    raise exception 'Prix figé : seul le super administrateur peut le modifier';
  elsif new.prix_partenaire is null then new.prix_fige_at := null; new.prix_detail := null; new.prix_partner_id := null;   -- dégel (super administrateur)
  elsif new.prix_fige_at is distinct from old.prix_fige_at then new.prix_fige_at := now();
  end if;
  return new;
end $$;
drop trigger if exists dossiers_prix_fige on public.dossiers;
create trigger dossiers_prix_fige before update on public.dossiers for each row execute function public.dossiers_prix_fige();

-- ===== 5. Historique météo =====
create table if not exists public.meteo_checks (
  id bigint generated always as identity primary key,
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  checked_at timestamptz not null default now(),
  kind text not null default 'manuel' check (kind in ('manuel', 'quotidien', 'j3', 'j1', 'j0')),
  proba_max integer check (proba_max is null or proba_max between 0 and 100), pluie_mm numeric(6,1), temp_min numeric(4,1),
  verdict text not null check (verdict in ('favorable', 'pluie', 'trop_tot')),
  precedent text check (precedent is null or precedent in ('favorable', 'pluie', 'trop_tot')),
  alerte boolean not null default false, acquitte_at timestamptz,
  details jsonb
);
create index if not exists meteo_checks_dossier_idx on public.meteo_checks (dossier_id, checked_at desc);
create index if not exists meteo_checks_alerte_idx on public.meteo_checks (checked_at desc) where alerte and acquitte_at is null;
alter table public.meteo_checks enable row level security;
drop policy if exists meteo_checks_staff_select on public.meteo_checks;
drop policy if exists meteo_checks_staff_insert on public.meteo_checks;
drop policy if exists meteo_checks_staff_update on public.meteo_checks;
create policy meteo_checks_staff_select on public.meteo_checks for select to authenticated using (public.is_staff());
create policy meteo_checks_staff_insert on public.meteo_checks for insert to authenticated with check (public.is_staff() and alerte = false);
create policy meteo_checks_staff_update on public.meteo_checks for update to authenticated using (public.is_staff()) with check (public.is_staff());
-- seul l'acquittement d'une alerte se modifie ; le reste de l'historique est figé
revoke update on public.meteo_checks from authenticated;
grant update (acquitte_at) on public.meteo_checks to authenticated;

-- ===== 6. Facturation du partenaire =====
create table if not exists public.partner_billing (
  id uuid primary key default gen_random_uuid(),
  dossier_id uuid not null unique references public.dossiers(id) on delete cascade,
  partner_id uuid not null references public.contacts(id) on delete restrict,
  numero text, date_intervention date, client_nom text, commune text,
  prix numeric(7,2) not null check (prix between 0 and 1000),
  km numeric(6,1), litres numeric(6,2), essence numeric(7,2),
  statut text not null default 'a_facturer' check (statut in ('a_facturer', 'facture_recue', 'rapprochee')),
  note text check (length(coalesce(note, '')) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists partner_billing_idx on public.partner_billing (partner_id, date_intervention);
alter table public.partner_billing enable row level security;
drop policy if exists partner_billing_staff_select on public.partner_billing;
drop policy if exists partner_billing_staff_update on public.partner_billing;
create policy partner_billing_staff_select on public.partner_billing for select to authenticated using (public.is_staff());
create policy partner_billing_staff_update on public.partner_billing for update to authenticated using (public.is_staff()) with check (public.is_staff());
revoke insert, delete, update on public.partner_billing from authenticated;
grant update (statut, note) on public.partner_billing to authenticated;   -- le reste vient du prix figé du rendez-vous

-- Intervention terminée (technicien) → ligne « à facturer ». Réouverture de l'intervention → la ligne disparaît tant qu'elle n'est pas rapprochée.
create or replace function public.dossiers_partner_billing() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.tech_done_at is not null and old.tech_done_at is null and new.prix_partenaire is not null and new.prix_partner_id is not null then
    insert into public.partner_billing (dossier_id, partner_id, numero, date_intervention, client_nom, commune, prix, km, litres, essence)
    values (new.id, new.prix_partner_id, new.numero, coalesce(new.date_intervention, (new.tech_done_at at time zone 'Europe/Paris')::date),
            nullif(btrim(coalesce(new.client_prenom, '') || ' ' || coalesce(new.client_nom, '')), ''), new.rdv_commune, new.prix_partenaire,
            nullif(new.prix_detail ->> 'km', '')::numeric, nullif(new.prix_detail ->> 'litres', '')::numeric, nullif(new.prix_detail ->> 'essence', '')::numeric)
    on conflict (dossier_id) do nothing;
  elsif new.tech_done_at is null and old.tech_done_at is not null then
    delete from public.partner_billing where dossier_id = new.id and statut = 'a_facturer';
  end if;
  return new;
end $$;
drop trigger if exists dossiers_partner_billing on public.dossiers;
create trigger dossiers_partner_billing after update of tech_done_at on public.dossiers for each row execute function public.dossiers_partner_billing();

-- Récapitulatif mensuel par partenaire (interne) : sert à rapprocher la facture reçue
create or replace function public.partner_recap(p_mois date) returns table (partner_id uuid, interventions integer, total numeric, km numeric, litres numeric, essence numeric)
language sql stable security definer set search_path = public as
$$ select b.partner_id, count(*)::int, coalesce(sum(b.prix), 0), coalesce(sum(b.km), 0), coalesce(sum(b.litres), 0), coalesce(sum(b.essence), 0)
     from public.partner_billing b
    where public.is_staff() and b.date_intervention >= date_trunc('month', p_mois)::date and b.date_intervention < (date_trunc('month', p_mois) + interval '1 month')::date
    group by b.partner_id $$;

-- ===== 4 (suite). Retour terrain du technicien =====
-- Parking choisi pour le rendez-vous, vu du technicien du dossier (nom et position seulement)
create or replace function public.parking_du_dossier(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare d public.dossiers; p public.parkings;
begin
  if not public.can_access_dossier(p_dossier) or public.is_calibreur() then raise exception 'accès refusé'; end if;
  select * into d from public.dossiers where id = p_dossier;
  if d.rdv_parking_id is null then return null; end if;
  select * into p from public.parkings where id = d.rdv_parking_id;
  if not found then return null; end if;
  return jsonb_build_object('id', p.id, 'nom', p.nom, 'commune', p.commune, 'lat', p.lat, 'lon', p.lon,
    'retour_fait', exists (select 1 from public.parking_retours r where r.dossier_id = p_dossier and r.parking_id = p.id));
end $$;

-- « Parking viable ? » et « Hauteur OK ? » : un non → ko ; deux oui → terrain (sans rouvrir un parking déjà classé ko)
create or replace function public.parking_retour(p_dossier uuid, p_viable boolean, p_hauteur_ok boolean) returns text
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers; res text;
begin
  if not public.can_access_dossier(p_dossier) or public.is_calibreur() then raise exception 'accès refusé'; end if;
  if p_viable is null or p_hauteur_ok is null then raise exception 'Réponds aux deux questions'; end if;
  select * into d from public.dossiers where id = p_dossier;
  if d.rdv_parking_id is null then raise exception 'Aucun parking pour ce rendez-vous'; end if;
  insert into public.parking_retours (parking_id, dossier_id, viable, hauteur_ok) values (d.rdv_parking_id, p_dossier, p_viable, p_hauteur_ok)
    on conflict (dossier_id, parking_id) do update set viable = excluded.viable, hauteur_ok = excluded.hauteur_ok, user_id = auth.uid(), created_at = now();
  if not (p_viable and p_hauteur_ok) then
    update public.parkings set statut = 'ko', verifie_le = current_date, verif_source = 'Retour terrain du technicien',
      remarque = left(coalesce(remarque || E'\n', '') || case when p_viable then 'Hauteur insuffisante' else 'Parking non viable' end || ' (' || to_char(current_date, 'DD/MM/YYYY') || ')', 1000)
      where id = d.rdv_parking_id;
    res := 'ko';
  else
    update public.parkings set statut = 'terrain', verifie_le = current_date, verif_source = 'Retour terrain du technicien' where id = d.rdv_parking_id and statut <> 'ko';
    select statut into res from public.parkings where id = d.rdv_parking_id;
  end if;
  insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, auth.uid(), 'retour_parking', jsonb_build_object('viable', p_viable, 'hauteur_ok', p_hauteur_ok, 'statut', res));
  return res;
end $$;

revoke execute on function public.parking_du_dossier(uuid), public.parking_retour(uuid, boolean, boolean), public.partner_recap(date),
  public.dossiers_partner_billing(), public.dossiers_prix_fige() from public, anon;
grant execute on function public.parking_du_dossier(uuid), public.parking_retour(uuid, boolean, boolean), public.partner_recap(date) to authenticated;

-- ===== 7. Planification de la vérification météo =====
-- pg_cron appelle la fonction Edge meteo-recheck CHAQUE HEURE (pg_net, en-tête x-meteo-secret). C'est la fonction qui décide : à 7 h (heure de Paris)
-- vérification de tous les rendez-vous des 15 prochains jours + J-3 / J-0 renforcées ; à 18 h, J-3 et J-1 renforcées, et préparation du SMS du lieu pour demain.
-- Le secret n'est pas dans le dépôt. Installation, une fois, depuis le SQL Editor (rôle postgres) :
--   select public.schedule_meteo_recheck('https://<ref>.supabase.co/functions/v1/meteo-recheck', '<METEO_RECHECK_SECRET>');
-- Arrêt : select public.unschedule_meteo_recheck();
do $$ begin
  create extension if not exists pg_cron; create extension if not exists pg_net;
exception when others then raise notice 'pg_cron / pg_net indisponibles ici (%): planifier la vérification météo autrement', sqlerrm; end $$;

create or replace function public.schedule_meteo_recheck(p_url text, p_secret text) returns text
language plpgsql security definer set search_path = public as
$$ declare cmd text;
begin
  if p_url !~ '^https://[a-z0-9.-]+/functions/v1/meteo-recheck$' then raise exception 'URL de la fonction meteo-recheck invalide'; end if;
  if length(coalesce(p_secret, '')) < 16 then raise exception 'Secret trop court (16 caractères au moins)'; end if;
  cmd := format('select net.http_post(url := %L, headers := %L::jsonb, body := ''{}''::jsonb, timeout_milliseconds := 55000)',
                p_url, jsonb_build_object('Content-Type', 'application/json', 'x-meteo-secret', p_secret)::text);
  perform public.unschedule_meteo_recheck();
  perform cron.schedule('meteo-recheck', '0 * * * *', cmd);
  return 'meteo-recheck : toutes les heures (la fonction agit à 7 h et 18 h, heure de Paris)';
exception when undefined_table or undefined_function or invalid_schema_name then
  raise exception 'pg_cron / pg_net indisponibles : impossible de planifier (%)', sqlerrm;
end $$;

create or replace function public.unschedule_meteo_recheck() returns void
language plpgsql security definer set search_path = public as
$$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'meteo-recheck';
exception when undefined_table or invalid_schema_name then null;
end $$;
revoke all on function public.schedule_meteo_recheck(text, text), public.unschedule_meteo_recheck() from public, anon, authenticated;


-- ===== 47_parkings_donnees.sql =====
-- Parkings couverts d'Île-de-France (490), généré par scripts/parkings-vers-sql.mjs. Rejouable.
insert into public.parkings (nom, commune, dep, lat, lon, type, hauteur_cm, places, sources, statut, verifie_le, verif_source, remarque) values
('Roosevelt', 'Suresnes', '92', 48.8719, 2.2222, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Jules Ferry', 'Suresnes', '92', 48.8696, 2.225, 'Souterrain', null, 181, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking des Aubépines', 'Bois-Colombes', '92', 48.9146, 2.2706, 'Souterrain', null, 330, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Saint-Rémy - République', 'Vanves', '92', 48.8216, 2.2878, 'Couvert', 190, 90, array['OpenStreetMap', 'Base nationale']::text[], 'confirme', null::date, null, null),
('Hotel de Ville', 'Paris 4e', '75', 48.8566, 2.3496, 'Souterrain', 180, 505, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Saint Michel', 'Paris 6e', '75', 48.8529, 2.3433, 'Souterrain', 190, 426, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Quai Branly - Tour Eiffel', 'Paris 7e', '75', 48.8619, 2.2987, 'Couvert', 190, 543, array['OpenStreetMap', 'Base nationale']::text[], 'confirme', null::date, null, null),
('Sevres Babylone', 'Paris 6e', '75', 48.8516, 2.325, 'Souterrain', 190, 891, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Bastille', 'Paris 4e', '75', 48.8495, 2.3682, 'Souterrain', 190, 459, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Parking Gaité-Montparnasse', 'Paris 14e', '75', 48.8377, 2.3202, 'Souterrain', 190, 100, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Rennes Montparnasse', 'Paris 6e', '75', 48.845, 2.3253, 'Souterrain', 185, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Lyon Diderot', 'Paris 4e', '75', 48.8437, 2.3713, 'Souterrain', 190, 1183, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Parc Beaubourg', 'Paris 3e', '75', 48.8617, 2.3535, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Saint Germain des Pres', 'Paris 6e', '75', 48.8542, 2.3311, 'Souterrain', 190, 342, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Marché Notre-Dame', 'Versailles', '78', 48.8066, 2.1319, 'Souterrain', 190, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Hôtel de Ville', 'Enghien-les-Bains', '95', 48.9696, 2.3077, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking du Centre Commercial', 'Paris 20e', '75', 48.8553, 2.4159, 'Souterrain', null, 1350, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Interparking', 'Fontainebleau', '77', 48.4037, 2.6997, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Terrasse', 'Bagnolet', '93', 48.8655, 2.4144, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Hôtel de ville', 'Saint-Maur-des-Fossés', '94', 48.8028, 2.4857, 'Souterrain', 190, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Monoprix', 'Issy-les-Moulineaux', '92', 48.8239, 2.2742, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking François Ory', 'Montrouge', '92', 48.8179, 2.3299, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Léo Ferré', 'Bagneux', '92', 48.797, 2.3201, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Madeleine Tronchet', 'Paris 9e', '75', 48.8709, 2.3244, 'Souterrain', 190, 975, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Garage Mansart', 'Paris 9e', '75', 48.882, 2.333, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Mediterranee Gare de Lyon', 'Paris 11e', '75', 48.845, 2.3758, 'Souterrain', 190, 1622, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Bords de Seine Freyssinet', 'Paris 13e', '75', 48.8352, 2.373, 'Souterrain', 190, 392, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Bourse', 'Paris 2e', '75', 48.8696, 2.3408, 'Souterrain', 190, 904, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Citroen Cevennes', 'Paris 15e', '75', 48.8387, 2.2763, 'Souterrain', 190, 572, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Charlety Coubertin', 'Gentilly', '94', 48.8173, 2.3443, 'Souterrain', 185, 445, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Orly P2', 'Paray-Vieille-Poste', '91', 48.7299, 2.3616, 'Souterrain', 190, 2083, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Saint-Exupéry', 'Franconville', '95', 48.9864, 2.2313, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Marché – Franconville', 'Franconville', '95', 48.9845, 2.2286, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking du marché', 'Buc', '78', 48.7759, 2.1296, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Jacques Cartier', 'La Garenne-Colombes', '92', 48.897, 2.2388, 'Souterrain', 195, 300, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Adamville', 'Saint-Maur-des-Fossés', '94', 48.7975, 2.4869, 'Souterrain', 185, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Marcel Cerdan', 'Levallois-Perret', '92', 48.8964, 2.278, 'Souterrain', null, 356, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Mail', 'Levallois-Perret', '92', 48.8984, 2.2832, 'Souterrain', null, 489, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking du Théâtre', 'Brunoy', '91', 48.6974, 2.5063, 'Souterrain', null, 650, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Cathédrale', 'Versailles', '78', 48.7994, 2.125, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Hector Malot', 'Paris 11e', '75', 48.8469, 2.3763, 'Souterrain', null, 484, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Q-Park Cinéma', 'Lagny-sur-Marne', '77', 48.8794, 2.7069, 'À étages', null, 380, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Q-Park Tanneurs', 'Lagny-sur-Marne', '77', 48.8796, 2.7039, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Simply Market', 'Rueil-Malmaison', '92', 48.8759, 2.1694, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking de la Fonderie', 'Conflans-Sainte-Honorine', '78', 48.9983, 2.0996, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Charras', 'Courbevoie', '92', 48.8951, 2.2541, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Marché – Victor Hugo', 'Arpajon', '91', 48.5889, 2.2515, 'Souterrain', 180, 100, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Centre Commercial Val Fontenay', 'Fontenay-sous-Bois', '94', 48.8537, 2.4849, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Q-Park Opéra Bastille', 'Paris 4e', '75', 48.8493, 2.3715, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Indigo – Nogent-sur-Marne', 'Nogent-sur-Marne', '94', 48.8384, 2.4864, 'Souterrain', null, 265, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Charles Digeon', 'Saint-Mandé', '94', 48.8433, 2.418, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parc de Stationnement des 2 Avenues', 'Le Perreux-sur-Marne', '94', 48.8412, 2.5059, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Reuilly Diderot', 'Paris 11e', '75', 48.8466, 2.3873, 'Souterrain', 185, 147, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Parking Indigo Forum', 'Saint-Gratien', '95', 48.968, 2.285, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Croix des Petits Champs', 'Paris 1er', '75', 48.8631, 2.3396, 'Souterrain', 190, 430, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Réaumur Saint-Denis', 'Paris 2e', '75', 48.867, 2.3496, 'Souterrain', null, 338, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Les Lumières', 'Nanterre', '92', 48.8923, 2.1955, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Lobau', 'Paris 4e', '75', 48.8565, 2.3554, 'Souterrain', 190, 814, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Parking Brossolette', 'Créteil', '94', 48.792, 2.4621, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Central Parc', 'Évry-Courcouronnes', '91', 48.6278, 2.432, 'À étages', 185, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Saint Placide', 'Paris 6e', '75', 48.8486, 2.3257, 'Souterrain', 190, 207, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Q-Park Daumesnil - Gare de Lyon', 'Paris 11e', '75', 48.8444, 2.382, 'Souterrain', 190, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Belle Feuille', 'Boulogne-Billancourt', '92', 48.8374, 2.2431, 'Couvert', 190, 287, array['OpenStreetMap', 'Base nationale']::text[], 'confirme', null::date, null, null),
('Concorde', 'Paris 1er', '75', 48.8662, 2.32, 'Souterrain', 190, 836, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Malesherbes Anjou', 'Paris 8e', '75', 48.8725, 2.3217, 'Souterrain', 190, 925, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Franz Liszt', 'Paris 10e', '75', 48.8776, 2.3527, 'Souterrain', 190, 287, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Haussmann Berri', 'Paris 8e', '75', 48.8749, 2.3086, 'Souterrain', 185, 2182, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('George V', 'Paris 8e', '75', 48.8689, 2.3013, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Alma Georges V', 'Paris 8e', '75', 48.8667, 2.3011, 'Souterrain', 190, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Marceau Etoile', 'Paris 8e', '75', 48.8715, 2.2969, 'Souterrain', 190, 503, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Etoile Friedland', 'Paris 8e', '75', 48.8745, 2.3012, 'Souterrain', 190, 576, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Hoche', 'Paris 8e', '75', 48.8768, 2.3022, 'Souterrain', 190, 951, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Ternes', 'Paris 8e', '75', 48.8782, 2.2969, 'Souterrain', 185, 1068, array['OpenStreetMap', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Parking Cité des Sciences de la Villette', 'Paris 19e', '75', 48.8973, 2.3883, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Darty', 'Boulogne-Billancourt', '92', 48.8309, 2.2321, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Heyrault', 'Boulogne-Billancourt', '92', 48.831, 2.2401, 'Couvert', 190, 211, array['OpenStreetMap', 'Base nationale']::text[], 'confirme', null::date, null, null),
('Interparking – Levallois-Perret', 'Levallois-Perret', '92', 48.8837, 2.2879, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Porte de Saint Cloud', 'Boulogne-Billancourt', '92', 48.8388, 2.2537, 'Souterrain', 190, 1224, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Parking Semna', 'Nanterre', '92', 48.8886, 2.2199, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Antonin Raynaud', 'Levallois-Perret', '92', 48.8943, 2.2846, 'Souterrain', null, 727, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Hôtel de Ville', 'Nanterre', '92', 48.8919, 2.2081, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Wilson Planchette', 'Levallois-Perret', '92', 48.8944, 2.2883, 'Souterrain', null, 392, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Brossolette', 'Levallois-Perret', '92', 48.8952, 2.2917, 'Souterrain', null, 450, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Montgolfier', 'Joinville-le-Pont', '94', 48.8149, 2.4592, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('La Tour Maubourg Orsay', 'Paris 7e', '75', 48.8624, 2.3098, 'Souterrain', 190, 434, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Invalides', 'Paris 7e', '75', 48.8593, 2.3147, 'Souterrain', 190, 1006, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Meyerbeer (Opera)', 'Paris 2e', '75', 48.8713, 2.3341, 'Souterrain', 190, 554, array['OpenStreetMap', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Parking Public du Marché', 'Aulnay-sous-Bois', '93', 48.9312, 2.4941, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Salvador-Allende', 'Nanterre', '92', 48.8947, 2.2241, 'Souterrain', null, 321, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Du Mail', 'Les Lilas', '93', 48.8793, 2.4139, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Gare du Nord', 'Paris 10e', '75', 48.8801, 2.3537, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking de l''Hôtel de Ville', 'Puteaux', '92', 48.884, 2.2392, 'Souterrain', null, 343, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Faubourg Saint Antoine', 'Paris 11e', '75', 48.8508, 2.3756, 'Souterrain', 190, 373, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Parking Médiathèque', 'Rueil-Malmaison', '92', 48.8777, 2.1801, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Massena', 'Rueil-Malmaison', '92', 48.8736, 2.1808, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Bois Préau', 'Rueil-Malmaison', '92', 48.8747, 2.178, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Leroy Merlin', 'Ivry-sur-Seine', '94', 48.8241, 2.3871, 'À étages', null, 843, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Picpus Nation', 'Saint-Mandé', '94', 48.8471, 2.3991, 'Souterrain', 190, 909, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Gaultier', 'Courbevoie', '92', 48.8991, 2.2446, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Coupole-Regnault', 'Courbevoie', '92', 48.8938, 2.2418, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Porte de Paris', 'Melun', '77', 48.5392, 2.6575, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Pont Marie', 'Paris 4e', '75', 48.8543, 2.3562, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Porte d''Orleans', 'Montrouge', '92', 48.8205, 2.3258, 'Souterrain', 185, 674, array['OpenStreetMap', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Parking Orsay Centre', 'Orsay', '91', 48.6979, 2.1841, 'Souterrain', null, 472, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('La Varenne', 'Saint-Maur-des-Fossés', '94', 48.7957, 2.5147, 'À étages', 180, 346, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Turbigo - Saint-Denis', 'Paris 2e', '75', 48.8648, 2.3502, 'Souterrain', 195, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking couvert – Saint-Ouen-sur-Seine', 'Saint-Ouen-sur-Seine', '93', 48.912, 2.3359, 'Souterrain', null, 770, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking du Marché', 'Puteaux', '92', 48.8818, 2.2381, 'Souterrain', null, 132, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Vinci', 'Le Pecq', '78', 48.8978, 2.0881, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Forum des Halles', 'Paris 2e', '75', 48.8632, 2.3478, 'Souterrain', null, 950, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Cyrano', 'Sannois', '95', 48.9716, 2.2564, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Super U', 'Fontenay-sous-Bois', '94', 48.8605, 2.4655, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Alhambra', 'Paris 3e', '75', 48.8672, 2.3668, 'Souterrain', 180, 235, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Tour Montparnasse', 'Paris 6e', '75', 48.8429, 2.3236, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Leclerc', 'Croissy-sur-Seine', '78', 48.8777, 2.1454, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking de la Fontaine du Roy', 'Ville-d''Avray', '92', 48.8276, 2.1888, 'Couvert', 190, 69, array['OpenStreetMap', 'Base nationale']::text[], 'confirme', null::date, null, null),
('Parking du Centre', 'Villiers-sur-Marne', '94', 48.8257, 2.5415, 'Souterrain', 200, 149, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking couvert – Le Kremlin-Bicêtre', 'Le Kremlin-Bicêtre', '94', 48.811, 2.3532, 'Souterrain', null, 800, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking J.P. Timbaud', 'Courbevoie', '92', 48.8989, 2.253, 'Souterrain', 190, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Cœur de Ville', 'Vincennes', '94', 48.8486, 2.4398, 'Souterrain', 230, 275, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Soufflot', 'Paris 6e', '75', 48.8471, 2.3424, 'Souterrain', 190, 669, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Général Leclerc', 'Levallois-Perret', '92', 48.892, 2.2848, 'Souterrain', null, 250, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking du Marché', 'Sèvres', '92', 48.8236, 2.2096, 'Couvert', 190, 369, array['OpenStreetMap', 'Base nationale']::text[], 'confirme', null::date, null, null),
('Parking des Cent Gardes', 'Sèvres', '92', 48.826, 2.2186, 'Couvert', 190, 118, array['OpenStreetMap', 'Base nationale']::text[], 'confirme', null::date, null, null),
('Wagram Courcelles', 'Paris 17e', '75', 48.8819, 2.3013, 'Souterrain', 190, 563, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Parking de l''Atrium', 'Chaville', '92', 48.8126, 2.1921, 'Couvert', 190, 131, array['OpenStreetMap', 'Base nationale']::text[], 'confirme', null::date, null, null),
('Parking Hénouille', 'Cachan', '94', 48.795, 2.3369, 'À étages', 190, 100, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Porte de Champerret', 'Levallois-Perret', '92', 48.8863, 2.2879, 'Souterrain', 190, 1467, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Marigny Chateau', 'Vincennes', '94', 48.8454, 2.4395, 'Souterrain', 190, 598, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Parking Georges-Pompidou', 'Vincennes', '94', 48.8485, 2.435, 'Souterrain', null, 180, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Les Terrasses', 'Nanterre', '92', 48.8963, 2.2232, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Ville de Thiais', 'Thiais', '94', 48.7647, 2.3905, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parc Libération', 'Enghien-les-Bains', '95', 48.9723, 2.3056, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking de la Mairie', 'Choisy-le-Roi', '94', 48.764, 2.41, 'Souterrain', 190, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Chatou Gare', 'Chatou', '78', 48.886, 2.1549, 'Couvert', 190, 405, array['OpenStreetMap', 'Base nationale']::text[], 'confirme', null::date, null, null),
('Parking couvert – Bonneuil-sur-Marne', 'Bonneuil-sur-Marne', '94', 48.7651, 2.491, 'À étages', null, 180, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Centre Commercial Naturale', 'Garches', '92', 48.8474, 2.1966, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Bercy Relais Mercure', 'Paris 13e', '75', 48.8382, 2.3815, 'Souterrain', 190, 157, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Parking du Marché', 'Verrières-le-Buisson', '91', 48.7462, 2.2672, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Indigo Haussmann C&A', 'Paris 9e', '75', 48.8732, 2.3291, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking des Chenevreux', 'Nanterre', '92', 48.8858, 2.2092, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Marat', 'Ivry-sur-Seine', '94', 48.8106, 2.3851, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Kinetik', 'Boulogne-Billancourt', '92', 48.8262, 2.2386, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Zenpark Alexandre Dumas', 'Paris 20e', '75', 48.855, 2.4013, 'Souterrain', null, 100, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Didot', 'Paris 14e', '75', 48.834, 2.3216, 'Souterrain', 190, 287, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Parking Zenpark Grands Boulevards', 'Paris 2e', '75', 48.8704, 2.3464, 'Souterrain', null, 100, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Zenpark Daumesnil', 'Saint-Mandé', '94', 48.8383, 2.3968, 'Souterrain', null, 100, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Harlay (Pont Neuf)', 'Paris 1er', '75', 48.8557, 2.3428, 'Souterrain', 190, 773, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Parking Point du Jour', 'Issy-les-Moulineaux', '92', 48.8338, 2.2575, 'Couvert', 190, 525, array['OpenStreetMap', 'Base nationale']::text[], 'confirme', null::date, null, null),
('Bibliotheque F. Mitterrand', 'Paris 13e', '75', 48.8323, 2.3773, 'Souterrain', 190, 1018, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Parking Zenpark Aéroport Roissy CDG', 'Roissy-en-France', '95', 48.998, 2.5164, 'Souterrain', null, 100, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Rond Point des Champs Elysees', 'Paris 8e', '75', 48.8693, 2.311, 'Souterrain', 190, 579, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Parking Marché Gaillardon', 'Melun', '77', 48.5389, 2.6649, 'À étages', null, 380, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Central Park I Évry', 'Évry-Courcouronnes', '91', 48.6299, 2.4312, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Effia', 'Sceaux', '92', 48.7794, 2.2819, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Q-Park Meaux - Cité Administrative', 'Meaux', '77', 48.9562, 2.8869, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Temple', 'Paris 3e', '75', 48.8635, 2.3585, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Odeon', 'Paris 6e', '75', 48.851, 2.3411, 'Souterrain', 190, 303, array['OpenStreetMap', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Mairie du 17 Eme', 'Paris 9e', '75', 48.8847, 2.3215, 'Souterrain', 185, 387, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Hôpital Sainte Anne', 'Paris 10e', '75', 48.8734, 2.37, 'Couvert', 175, 430, array['OpenStreetMap', 'Base nationale']::text[], 'confirme', null::date, null, null),
('Parking du Théâtre', 'Puteaux', '92', 48.8802, 2.2398, 'Souterrain', null, 117, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Valmy-Liberté', 'Charenton-le-Pont', '94', 48.826, 2.4065, 'Souterrain', null, 360, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Recollets', 'Paris 10e', '75', 48.8742, 2.3591, 'Souterrain', null, 98, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Firmin Gemier', 'Paris 18e', '75', 48.8948, 2.3301, 'Souterrain', 195, 129, array['OpenStreetMap', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Parking couvert – Guernes', 'Guernes', '78', 48.9999, 1.6382, 'Souterrain', null, 70, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Maine Montparnasse', 'Paris 6e', '75', 48.8404, 2.3211, 'Souterrain', 210, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking du port', 'Nogent-sur-Marne', '94', 48.8334, 2.4905, 'Souterrain', null, 150, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Belvédère', 'Puteaux', '92', 48.8773, 2.2287, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Indigo Gambetta', 'Melun', '77', 48.5378, 2.661, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Q-Park Bastille Saint Antoine', 'Paris 11e', '75', 48.8524, 2.3724, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Centre-ville - Cathédrale', 'Meaux', '77', 48.9581, 2.881, 'À étages', null, 294, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Jouffroy', 'Paris 17e', '75', 48.8857, 2.3084, 'Souterrain', null, 209, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking M.E.A.', 'Paris 20e', '75', 48.8716, 2.4017, 'Souterrain', 190, 350, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Q-Park Edouard VII - Haussmann', 'Paris 9e', '75', 48.8715, 2.3283, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Lamartine', 'Sartrouville', '78', 48.9382, 2.1577, 'Souterrain', 190, 430, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parc de la gare', 'Le Perreux-sur-Marne', '94', 48.8389, 2.4937, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Dumotel', 'Cachan', '94', 48.7927, 2.3351, 'Souterrain', null, 185, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Marceau', 'La Garenne-Colombes', '92', 48.9011, 2.244, 'Souterrain', null, 148, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Hôpital Saint-Joseph', 'Paris 14e', '75', 48.8302, 2.3112, 'À étages', 190, 308, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking de l’Opéra', 'Massy', '91', 48.7328, 2.2895, 'Souterrain', null, 360, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking souterrain', 'Bures-sur-Yvette', '91', 48.6915, 2.1721, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking des Bas Longchamps', 'Bagneux', '92', 48.7898, 2.3125, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Corentin Celton', 'Vanves', '92', 48.8266, 2.2774, 'Couvert', 190, 187, array['OpenStreetMap', 'Base nationale']::text[], 'confirme', null::date, null, null),
('Parking Centre-Ville', 'Chaville', '92', 48.8092, 2.1888, 'Couvert', 190, 82, array['OpenStreetMap', 'Base nationale']::text[], 'confirme', null::date, null, null),
('Parking Interparking', 'Fontainebleau', '77', 48.4061, 2.7016, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Indigo Anne Frank', 'Bondy', '93', 48.9037, 2.4799, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Massy Palais des Congrès', 'Massy', '91', 48.7244, 2.2625, 'Souterrain', null, 500, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Opéra - Galeries Lafayette', 'Paris 2e', '75', 48.8713, 2.3383, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking du Centre-Ville', 'Malakoff', '92', 48.822, 2.3012, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Jean Bouin', 'Boulogne-Billancourt', '92', 48.8443, 2.2521, 'Souterrain', 190, 483, array['OpenStreetMap', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Parking Indigo Rennes-Montparnasse', 'Paris 6e', '75', 48.8454, 2.3279, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking de l''Hôtel de Ville', 'Élancourt', '78', 48.768, 1.9484, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Étoile Wagram', 'Paris 8e', '75', 48.8762, 2.2971, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('8 mai 1945', 'Saint-Denis', '93', 48.9397, 2.3559, 'Souterrain', null, 300, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Godefroy', 'Puteaux', '92', 48.8809, 2.2437, 'Souterrain', null, 390, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parc Relais', 'Limeil-Brévannes', '94', 48.7523, 2.5053, 'À étages', 190, 501, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Docteur Pierre', 'Nanterre', '92', 48.8978, 2.1991, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Les Provinces Françaises', 'Nanterre', '92', 48.9018, 2.2169, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking La Croix', 'Nanterre', '92', 48.887, 2.1949, 'Souterrain', null, 138, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Hôtel de Ville', 'Nanterre', '92', 48.8922, 2.206, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Paris Porte de Versailles', 'Paris 15e', '75', 48.834, 2.2875, 'Souterrain', 190, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Place Louis Bayeurte', 'Fontenay-sous-Bois', '94', 48.8495, 2.4749, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Indigo Parking les Coches', 'Le Pecq', '78', 48.8962, 2.0937, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Boieldieu', 'Puteaux', '92', 48.8891, 2.2411, 'À étages', 190, 2526, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Saint-Exupéry', 'Vélizy-Villacoublay', '78', 48.7829, 2.178, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Porte d''Auteuil', 'Paris 16e', '75', 48.8466, 2.2562, 'Souterrain', 185, 1128, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Vendome', 'Paris 1er', '75', 48.8678, 2.33, 'Souterrain', 190, 1113, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Parking 1 – Éragny-sur-Oise', 'Éragny-sur-Oise', '95', 49.0197, 2.1066, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking du centre', 'Montgeron', '91', 48.7048, 2.4587, 'Souterrain', null, 99, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking de la médiathèque', 'Montgeron', '91', 48.7073, 2.4535, 'Souterrain', null, 250, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Cite de la Mode Austerlitz', 'Paris 13e', '75', 48.8394, 2.3711, 'Souterrain', 190, 345, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Parking Paris gare Saint-Lazare EFFIA', 'Paris 9e', '75', 48.8774, 2.3279, 'Souterrain', 185, 300, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Marché Liberté', 'La Garenne-Colombes', '92', 48.91, 2.2466, 'Souterrain', null, 340, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Porte d''Italie', 'Le Kremlin-Bicêtre', '94', 48.8168, 2.3597, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Indigo – Bourg-la-Reine', 'Bourg-la-Reine', '92', 48.7814, 2.3138, 'Souterrain', null, 500, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking public Danton', 'Le Pré-Saint-Gervais', '93', 48.8843, 2.404, 'Souterrain', null, 90, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Fremicourt', 'Paris 15e', '75', 48.8473, 2.2974, 'Souterrain', 190, 206, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Parc de stationnement régional', 'Houilles', '78', 48.9191, 2.1869, 'Souterrain', 190, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking couvert – Le Plessis-Trévise', 'Le Plessis-Trévise', '94', 48.809, 2.5737, 'Souterrain', null, 250, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Charlety Thomire', 'Gentilly', '94', 48.8198, 2.3481, 'Souterrain', 190, 907, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Alsace', 'Levallois-Perret', '92', 48.8921, 2.2972, 'Souterrain', null, 510, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Gagarine', 'Levallois-Perret', '92', 48.8935, 2.2972, 'Souterrain', null, 188, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Trébois', 'Levallois-Perret', '92', 48.8895, 2.2909, 'Souterrain', null, 116, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Louise Michel', 'Levallois-Perret', '92', 48.8872, 2.2845, 'Souterrain', null, 337, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Voltaire', 'Levallois-Perret', '92', 48.8912, 2.2822, 'Souterrain', null, 238, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Wilson-Barbusse', 'Levallois-Perret', '92', 48.8916, 2.2907, 'Souterrain', null, 250, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('André Citroën', 'Levallois-Perret', '92', 48.8971, 2.2761, 'Souterrain', null, 447, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Jules Guesde', 'Levallois-Perret', '92', 48.8975, 2.2891, 'Souterrain', null, 179, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Q-Park Cardinet', 'Paris 17e', '75', 48.8887, 2.3152, 'Souterrain', 190, 199, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking couvert – Vélizy-Villacoublay', 'Vélizy-Villacoublay', '78', 48.7811, 2.2009, 'Souterrain', null, 75, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Mairie de Clamart', 'Fontenay-aux-Roses', '92', 48.7926, 2.2722, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Centre-ville – Viroflay', 'Viroflay', '78', 48.8046, 2.174, 'Souterrain', null, 80, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Bibliothèque', 'Viroflay', '78', 48.8045, 2.1765, 'Souterrain', null, 118, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking de la Place Centrale', 'Meudon', '92', 48.7874, 2.2287, 'Couvert', 190, 106, array['OpenStreetMap', 'Base nationale']::text[], 'confirme', null::date, null, null),
('Riquet', 'Paris 19e', '75', 48.8879, 2.376, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking du Théâtre', 'Saint-Maur-des-Fossés', '94', 48.7996, 2.4919, 'Souterrain', null, 130, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('La Gare', 'Levallois-Perret', '92', 48.8963, 2.2986, 'Souterrain', null, 341, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking public de la Pointe de Trivaux', 'Vélizy-Villacoublay', '78', 48.7831, 2.2259, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Mowat', 'Vincennes', '94', 48.8488, 2.4466, 'Souterrain', null, 360, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Paris 13', 'Paris 5e', '75', 48.8351, 2.3555, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Saint-Jean-Baptiste', 'Neuilly-sur-Seine', '92', 48.8839, 2.2645, 'À étages', 190, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Université', 'Neuville-sur-Oise', '95', 49.0171, 2.075, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Mairie du 19Eme', 'Paris 19e', '75', 48.8834, 2.3817, 'Souterrain', 190, 250, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Indigo – Serris', 'Serris', '77', 48.8562, 2.7735, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Ledru Rollin', 'Paris 11e', '75', 48.854, 2.3771, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Indigo – Enghien-les-Bains', 'Enghien-les-Bains', '95', 48.9737, 2.3116, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Hôtel de Ville', 'Issy-les-Moulineaux', '92', 48.8248, 2.2741, 'Couvert', 190, 270, array['OpenStreetMap', 'Base nationale']::text[], 'confirme', null::date, null, null),
('Poliveau', 'Paris 5e', '75', 48.8398, 2.3576, 'Souterrain', 190, 57, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Chevrillon', 'Saint-Cloud', '92', 48.8464, 2.2197, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking l''Avant Seine', 'Boulogne-Billancourt', '92', 48.8199, 2.2386, 'Couvert', 190, 60, array['OpenStreetMap', 'Base nationale']::text[], 'confirme', null::date, null, null),
('Parking Arsenal', 'Suresnes', '92', 48.8732, 2.1995, 'Souterrain', null, 300, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking A - Parly 2', 'Le Chesnay-Rocquencourt', '78', 48.8275, 2.1145, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Hallette', 'Cergy', '95', 49.0478, 2.033, 'Souterrain', 190, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Jardin des Facultés', 'Saint-Maur-des-Fossés', '94', 48.7998, 2.5152, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Indigo – Rosny-sous-Bois', 'Rosny-sous-Bois', '93', 48.8717, 2.4831, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('André Malraux', 'Rueil-Malmaison', '92', 48.8797, 2.1849, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Patriarches', 'Paris 5e', '75', 48.8403, 2.3509, 'Souterrain', 190, 334, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Parking P6 (Paris Expo)', 'Vanves', '92', 48.828, 2.2917, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking relais', 'Yerres', '91', 48.7066, 2.4819, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Parc des Princes - Porte de Saint-Cloud', 'Boulogne-Billancourt', '92', 48.8387, 2.2576, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking du Dôme', 'Champigny-sur-Marne', '94', 48.8118, 2.5088, 'Souterrain', 190, 168, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking couvert – Montigny-le-Bretonneux', 'Montigny-le-Bretonneux', '78', 48.7893, 2.0451, 'Souterrain', null, 200, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Joly', 'Créteil', '94', 48.7909, 2.4641, 'Souterrain', 200, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Saint-Denis', 'Colombes', '92', 48.9243, 2.249, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Théâtre - Europe', 'Sèvres', '92', 48.8235, 2.2124, 'Couvert', 190, 369, array['OpenStreetMap', 'Base nationale']::text[], 'confirme', null::date, null, null),
('Indigo – Le Raincy', 'Le Raincy', '93', 48.8919, 2.5127, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Rambouillet Hôtel de Ville', 'Rambouillet', '78', 48.6457, 1.8206, 'Souterrain', 200, 136, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Rambouillet Séquoia', 'Rambouillet', '78', 48.6435, 1.8309, 'Souterrain', 190, 385, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Rambouillet Vignes', 'Rambouillet', '78', 48.6439, 1.8264, 'Souterrain', 200, 148, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Q-Park Village', 'Colombes', '92', 48.9231, 2.2559, 'Souterrain', 190, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Grand Frais', 'Champigny-sur-Marne', '94', 48.8143, 2.5089, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking de la Gare', 'Issy-les-Moulineaux', '92', 48.813, 2.2734, 'À étages', 200, 209, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Avon Fontainebleau', 'Avon', '77', 48.4163, 2.727, 'À étages', 190, 550, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Orly P4b', 'Paray-Vieille-Poste', '91', 48.73, 2.3689, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Paris Redele', 'Paris 9e', '75', 48.8853, 2.3288, 'À étages', null, 500, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parc relais de Torcy', 'Torcy', '77', 48.839, 2.6563, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Gare de Massy-TGV', 'Massy', '91', 48.7266, 2.2624, 'À étages', null, 720, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Forum du Pont de Sèvres', 'Boulogne-Billancourt', '92', 48.8301, 2.2353, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Pont de Sèvres', 'Boulogne-Billancourt', '92', 48.8309, 2.2291, 'Couvert', 190, 600, array['OpenStreetMap', 'Base nationale']::text[], 'confirme', null::date, null, null),
('Parking Charles de Gaulle', 'Neuilly-sur-Seine', '92', 48.883, 2.2664, 'Souterrain', null, 442, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Place Henri Dunant', 'Mantes-la-Ville', '78', 48.9883, 1.7116, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking de la Gare de Mantes-la-Jolie', 'Mantes-la-Jolie', '78', 48.9907, 1.7027, 'À étages', null, 706, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking hôtel de ville', 'Mantes-la-Ville', '78', 48.9902, 1.7146, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Effia – Ermont', 'Ermont', '95', 48.9808, 2.2685, 'À étages', null, 500, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Le Pré Clos', 'Guyancourt', '78', 48.763, 2.0851, 'À étages', null, 799, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Indigo Disney Village', 'Chessy', '77', 48.867, 2.7821, 'À étages', null, 1051, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Orly P5', 'Paray-Vieille-Poste', '91', 48.7314, 2.3631, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking République', 'Saint-Denis', '93', 48.9373, 2.3531, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking de la Piscine', 'Le Chesnay-Rocquencourt', '78', 48.8252, 2.1249, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking du Pont de l''Europe', 'Paris 9e', '75', 48.8813, 2.3222, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking de la Trinité', 'Paris 9e', '75', 48.8785, 2.3331, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Montesquieu', 'Argenteuil', '95', 48.9489, 2.232, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Schœlcher', 'Massy', '91', 48.7311, 2.2723, 'À étages', null, 140, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parc Desprez', 'Clamart', '92', 48.8023, 2.2635, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Chaville-Vélizy', 'Viroflay', '78', 48.7996, 2.1824, 'À étages', 185, 235, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking de la Brèche', 'Créteil', '94', 48.7841, 2.4537, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Indigo', 'Bondy', '93', 48.8947, 2.477, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parc du Lac', 'Triel-sur-Seine', '78', 48.9803, 1.9857, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parc de la Gare', 'Villiers-sur-Marne', '94', 48.8224, 2.5433, 'Souterrain', null, 520, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('PIR Gare', 'Carrières-sous-Poissy', '78', 48.9346, 2.0408, 'À étages', null, 904, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking P5', 'Évry-Courcouronnes', '91', 48.6271, 2.4264, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking de la Gare', 'Villennes-sur-Seine', '78', 48.9375, 1.9998, 'À étages', null, 233, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Pontoise Canrobert', 'Pontoise', '95', 49.0464, 2.0932, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Gare de Brétigny-sur-Orge', 'Brétigny-sur-Orge', '91', 48.6078, 2.3031, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Indigo – Meaux', 'Meaux', '77', 48.9571, 2.8749, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Vinci – Melun', 'Melun', '77', 48.5264, 2.6557, 'À étages', null, 664, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Relais Gare', 'Montigny-le-Bretonneux', '78', 48.7872, 2.0429, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Q-Park Bièvre', 'Montigny-le-Bretonneux', '78', 48.7845, 2.0405, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Sud Canal', 'Montigny-le-Bretonneux', '78', 48.7813, 2.0429, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Aqueduc', 'Montigny-le-Bretonneux', '78', 48.7852, 2.0426, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parc Relais', 'La Ferté-sous-Jouarre', '77', 48.95, 3.1222, 'À étages', null, 600, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parc relais Vaires-Torcy', 'Vaires-sur-Marne', '77', 48.8758, 2.6402, 'À étages', null, 250, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Hôtel d''Agglomération', 'Évry-Courcouronnes', '91', 48.6221, 2.4244, 'À étages', null, 645, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Visiteurs Avancée', 'Guyancourt', '78', 48.7641, 2.0808, 'À étages', null, 348, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Saint-Cloud', 'Versailles', '78', 48.8051, 2.1326, 'Souterrain', 190, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Ikea', 'Villabé', '91', 48.595, 2.4402, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Rive Droite', 'Versailles', '78', 48.8088, 2.1347, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parc Relais Gare de Nangis', 'Nangis', '77', 48.562, 3.0113, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('PSR Mantes-la-Ville', 'Mantes-la-Jolie', '78', 48.9888, 1.7026, 'À étages', null, 706, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Relais Vilmorin', 'Massy', '91', 48.7254, 2.2566, 'À étages', null, 425, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Effia – Bonneuil-sur-Marne', 'Bonneuil-sur-Marne', '94', 48.7711, 2.5067, 'À étages', null, 404, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Val D''Europe - Parc Relais', 'Serris', '77', 48.8538, 2.7689, 'Couvert', 190, 722, array['OpenStreetMap', 'Base nationale']::text[], 'confirme', null::date, null, null),
('Parc relais Villejuif Louis Aragon', 'Villejuif', '94', 48.7876, 2.3675, 'À étages', 190, 472, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking de la Gare', 'Chelles', '77', 48.8737, 2.5843, 'À étages', null, 530, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Paul Bert', 'Nogent-sur-Marne', '94', 48.8381, 2.4829, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking relais Onepark', 'Herblay-sur-Seine', '95', 48.9916, 2.1599, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking du Centre', 'Montigny-le-Bretonneux', '78', 48.7839, 2.0434, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking de la gare', 'Chanteloup-les-Vignes', '78', 48.9709, 2.0277, 'À étages', null, 100, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking du Centre-Ville', 'Yerres', '91', 48.7169, 2.49, 'À étages', null, 142, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Saint-Paul', 'Massy', '91', 48.7343, 2.2894, 'À étages', null, 220, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking René Pion', 'Triel-sur-Seine', '78', 48.9802, 2.0046, 'À étages', null, 112, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parc de stationnement des Hauts de Rueil', 'Rueil-Malmaison', '92', 48.8618, 2.1947, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking couvert – Saint-Mammès', 'Saint-Mammès', '77', 48.3777, 2.8023, 'À étages', null, 250, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking du Jeu de Paume', 'Arpajon', '91', 48.5885, 2.2467, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Parc Relais Achères', 'Achères', '78', 48.9711, 2.0784, 'À étages', null, 600, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking de la Halle', 'Saint-Ouen-sur-Seine', '93', 48.9125, 2.3282, 'À étages', null, 734, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking intercommunal de Persan-Beaumont', 'Persan', '95', 49.148, 2.2804, 'À étages', null, 487, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Place de la liberté', 'Bures-sur-Yvette', '91', 48.6828, 2.1688, 'Souterrain', null, 120, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Qwartz', 'L''Île-Saint-Denis', '93', 48.9255, 2.3289, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Vinci Hôpital Mignot', 'Le Chesnay-Rocquencourt', '78', 48.8303, 2.1264, 'À étages', null, 745, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Hôpital Henri Mondor', 'Maisons-Alfort', '94', 48.7987, 2.4518, 'Couvert', 190, 596, array['OpenStreetMap', 'Base nationale']::text[], 'confirme', null::date, null, null),
('Parking de l''Hôpital Simone Veil', 'Eaubonne', '95', 49.0001, 2.2701, 'À étages', null, 360, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Intermarché', 'Cormeilles-en-Parisis', '95', 48.9576, 2.1975, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Indigo – Clichy', 'Clichy', '92', 48.9027, 2.3045, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Tour d''Asnières', 'Clichy', '92', 48.9169, 2.3095, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Centre - Grande Arche', 'Puteaux', '92', 48.8909, 2.2412, 'Souterrain', null, 751, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Mairie – Asnières-sur-Seine', 'Asnières-sur-Seine', '92', 48.9104, 2.2888, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Les Saisons', 'Courbevoie', '92', 48.8895, 2.2528, 'À étages', 190, 956, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Centrale de mobilité', 'L''Île-Saint-Denis', '93', 48.9231, 2.3309, 'À étages', null, 219, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Porte de Paris', 'Saint-Denis', '93', 48.9295, 2.3572, 'Souterrain', null, 300, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Rue de Sèvres - Stade Le Gallo', 'Boulogne-Billancourt', '92', 48.8376, 2.2279, 'Couvert', 190, 225, array['OpenStreetMap', 'Base nationale']::text[], 'confirme', null::date, null, null),
('Parking couvert – Marly-le-Roi', 'Marly-le-Roi', '78', 48.8718, 2.0988, 'Souterrain', null, 96, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking couvert – Saint-Aubin', 'Saint-Aubin', '91', 48.7126, 2.1628, 'À étages', null, 317, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Carré Sénart', 'Lieusaint', '77', 48.6157, 2.5481, 'À étages', 200, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Le Porrois', 'Trappes', '78', 48.7823, 1.9893, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Gare Bercy Seine', 'Paris 13e', '75', 48.8351, 2.3808, 'Souterrain', null, 284, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Les Miroirs', 'Courbevoie', '92', 48.8903, 2.2504, 'À étages', 180, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parc Relais de la Gare', 'Cormeilles-en-Parisis', '95', 48.969, 2.1917, 'À étages', 190, 304, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Lidl', 'Saint-Cyr-l''École', '78', 48.809, 2.0555, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Sncf', 'Étampes', '91', 48.4384, 2.1594, 'À étages', 200, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Lidl', 'Saint-Cyr-l''École', '78', 48.7953, 2.0534, 'À étages', null, 77, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking relais de Longueville', 'Longueville', '77', 48.5142, 3.2491, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Effia – Esbly', 'Esbly', '77', 48.9027, 2.8076, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Relais La Verrière', 'La Verrière', '78', 48.7562, 1.9461, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking couvert – Saint-Jean-de-Beauregard', 'Saint-Jean-de-Beauregard', '91', 48.6775, 2.1744, 'Souterrain', null, 150, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Centrale de mobilités', 'L''Île-Saint-Denis', '93', 48.926, 2.3342, 'À étages', null, 380, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Indigo', 'Bussy-Saint-Georges', '77', 48.8364, 2.7076, 'À étages', null, 398, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Cœur de Ville', 'Le Plessis-Robinson', '92', 48.7813, 2.263, 'Souterrain', null, 212, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Magenta Gare de L Est', 'Paris 10e', '75', 48.8757, 2.3553, 'Souterrain', 185, 706, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Pa3', 'Chevilly-Larue', '94', 48.7597, 2.3498, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking du Centre-Ville', 'Antony', '92', 48.7529, 2.3035, 'Souterrain', null, 360, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Mairie de Drancy', 'Drancy', '93', 48.9221, 2.4487, 'Souterrain', null, 230, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Indigo – Viroflay', 'Viroflay', '78', 48.8041, 2.1571, 'Souterrain', null, 90, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Effia – Émerainville', 'Émerainville', '77', 48.8042, 2.6227, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Lidl', 'Domont', '95', 49.0316, 2.3351, 'Souterrain', null, 80, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking souterrain du Prisme', 'Bobigny', '93', 48.9132, 2.4213, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking du commerce', 'Montfermeil', '93', 48.901, 2.5678, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Vallée Sud Mobilités', 'Antony', '92', 48.7617, 2.2904, 'Souterrain', null, 280, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking de la Louvière', 'Saint-Maur-des-Fossés', '94', 48.8051, 2.4867, 'Souterrain', null, 225, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Baltard', 'Nogent-sur-Marne', '94', 48.8341, 2.4728, 'Souterrain', null, 291, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Créteil Soleil', 'Créteil', '94', 48.78, 2.4577, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Parking Sabatier - Gare SNCF', 'Évry-Courcouronnes', '91', 48.6257, 2.4329, 'À étages', null, 863, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Centre Commercial Les Arcades', 'Noisy-le-Grand', '93', 48.8402, 2.5448, 'À étages', null, 1800, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Gouraud', 'Paris 7e', '75', 48.8575, 2.2991, 'Souterrain', 190, 339, array['OpenStreetMap', 'Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Parking Joffre', 'Paris 7e', '75', 48.8531, 2.3031, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Victor Hugo', 'Montrouge', '92', 48.8163, 2.3205, 'Souterrain', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Genottes intérieur', 'Cergy', '95', 49.0491, 2.0362, 'À étages', null, null, array['OpenStreetMap']::text[], 'osm', null::date, null, null),
('Louvre Samaritaine', 'Paris 1er', '75', 48.8595, 2.3405, 'Souterrain', 190, 569, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Sebastopol', 'Paris 3e', '75', 48.861, 2.3495, 'Souterrain', 190, 488, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Saint Martin', 'Paris 3e', '75', 48.8659, 2.3536, 'Souterrain', 190, 545, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Lutece', 'Paris 4e', '75', 48.8554, 2.3461, 'Souterrain', 190, 322, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Saint Sulpice', 'Paris 6e', '75', 48.8512, 2.3336, 'Souterrain', 190, 559, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Saints Peres', 'Paris 1er', '75', 48.856, 2.3324, 'Souterrain', 190, 460, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Bac Montalembert', 'Paris 1er', '75', 48.8566, 2.327, 'Souterrain', 190, 417, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Joffre', 'Paris 7e', '75', 48.8542, 2.3052, 'Souterrain', 190, 938, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Suffren', 'Paris 7e', '75', 48.852, 2.3019, 'Souterrain', 190, 162, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('George V', 'Paris 8e', '75', 48.8721, 2.2995, 'Souterrain', 190, 1117, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Francois 1Er', 'Paris 8e', '75', 48.8674, 2.3056, 'Souterrain', 190, 551, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Champs Elysees', 'Paris 8e', '75', 48.8707, 2.3054, 'Souterrain', 190, 832, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Alma George V', 'Paris 8e', '75', 48.8653, 2.3016, 'Souterrain', 190, 502, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Montholon', 'Paris 9e', '75', 48.8769, 2.346, 'Souterrain', 190, 429, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Euronord Lariboisiere', 'Paris 10e', '75', 48.882, 2.3522, 'Souterrain', 190, 498, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Universite Diderot', 'Paris 13e', '75', 48.8294, 2.3789, 'Souterrain', 190, 499, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Watt', 'Paris 13e', '75', 48.8265, 2.3787, 'Souterrain', 190, 604, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Montparnasse', 'Paris 6e', '75', 48.8415, 2.3308, 'Souterrain', 190, 764, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Maine Basch Alesia', 'Paris 14e', '75', 48.8303, 2.3257, 'Souterrain', 185, 481, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Porte de Versailles', 'Paris 15e', '75', 48.8336, 2.2854, 'Souterrain', 190, 474, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Foch', 'Paris 8e', '75', 48.8736, 2.292, 'Souterrain', 190, 2175, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Eylau', 'Paris 8e', '75', 48.8638, 2.2861, 'Souterrain', 190, 174, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Passy', 'Paris 16e', '75', 48.8582, 2.2753, 'Souterrain', 190, 351, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Place Victor Hugo', 'Paris 8e', '75', 48.8694, 2.2845, 'Souterrain', 190, 538, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Victor Hugo Pompe', 'Paris 16e', '75', 48.8678, 2.2807, 'Souterrain', 190, 485, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Versailles Reynaud', 'Boulogne-Billancourt', '92', 48.8397, 2.2626, 'Souterrain', 190, 263, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Ampere', 'Paris 17e', '75', 48.8853, 2.2986, 'Souterrain', 190, 204, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Villiers', 'Paris 17e', '75', 48.8819, 2.3143, 'Souterrain', 190, 402, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Carnot', 'Paris 8e', '75', 48.876, 2.2933, 'Souterrain', 190, 413, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Ternes', 'Paris 8e', '75', 48.879, 2.2933, 'Couvert', 185, 1120, array['Base nationale']::text[], 'officiel', null::date, null, null),
('Porte de Saint Ouen', 'Saint-Ouen-sur-Seine', '93', 48.9001, 2.3294, 'Couvert', 190, 535, array['Base nationale']::text[], 'officiel', null::date, null, null),
('Porte Maillot', 'Neuilly-sur-Seine', '92', 48.8787, 2.2823, 'Souterrain', 190, 1445, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Prony', 'Paris 17e', '75', 48.8816, 2.3058, 'Souterrain', 190, 172, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Jouffroy', 'Paris 17e', '75', 48.8872, 2.3132, 'Souterrain', 190, 209, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Porte d''Asnieres', 'Paris 17e', '75', 48.8904, 2.3037, 'Souterrain', 190, 310, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Porte de Clignancourt', 'Paris 18e', '75', 48.8996, 2.3445, 'Souterrain', 190, 522, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Parking Les Passages', 'Boulogne-Billancourt', '92', 48.8369, 2.238, 'Couvert', 205, 600, array['Base nationale']::text[], 'officiel', null::date, null, null),
('Parking Cours de l''Île Seguin', 'Boulogne-Billancourt', '92', 48.8264, 2.2327, 'Couvert', 190, 602, array['Base nationale']::text[], 'officiel', null::date, null, null),
('Parking Rives de Seine', 'Boulogne-Billancourt', '92', 48.8247, 2.2368, 'Couvert', 190, 595, array['Base nationale']::text[], 'officiel', null::date, null, null),
('Parking Hôtel de Ville', 'Boulogne-Billancourt', '92', 48.8356, 2.2411, 'Couvert', 190, 584, array['Base nationale']::text[], 'officiel', null::date, null, null),
('Parking Parchamp', 'Boulogne-Billancourt', '92', 48.8465, 2.2364, 'Couvert', 290, 300, array['Base nationale']::text[], 'officiel', null::date, null, null),
('Parking Camille Desmoulins', 'Issy-les-Moulineaux', '92', 48.8307, 2.2651, 'Couvert', 190, 176, array['Base nationale']::text[], 'officiel', null::date, null, null),
('Parking Île Saint Germain', 'Issy-les-Moulineaux', '92', 48.8252, 2.2588, 'Couvert', 190, 220, array['Base nationale']::text[], 'officiel', null::date, null, null),
('Parking Val de Seine', 'Issy-les-Moulineaux', '92', 48.8295, 2.2627, 'Couvert', 190, 290, array['Base nationale']::text[], 'officiel', null::date, null, null),
('Parking Gallardon', 'Sèvres', '92', 48.8217, 2.2061, 'Couvert', 190, 58, array['Base nationale']::text[], 'officiel', null::date, null, null),
('Les Halles St Eustache', 'Paris 2e', '75', 48.8607, 2.346, 'Souterrain', 185, 375, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Pyramides', 'Paris 1er', '75', 48.8651, 2.3332, 'Souterrain', 190, 659, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Rivoli Sebastopol', 'Paris 4e', '75', 48.8586, 2.3495, 'Souterrain', 185, 267, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Monge', 'Paris 5e', '75', 48.8425, 2.3514, 'Souterrain', 190, 371, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Polytechnique', 'Paris 5e', '75', 48.847, 2.351, 'Souterrain', 190, 259, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Gay Lussac', 'Paris 5e', '75', 48.8419, 2.3433, 'Souterrain', 195, 105, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Lagrange Maubert', 'Paris 4e', '75', 48.8505, 2.3486, 'Souterrain', 185, 447, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Maubert College des Bernardins', 'Paris 4e', '75', 48.8495, 2.3509, 'Souterrain', 185, 655, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Marche Saint Germain', 'Paris 6e', '75', 48.8518, 2.3367, 'Souterrain', 190, 111, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Saint Augustin - Bergson', 'Paris 8e', '75', 48.8757, 2.3203, 'Souterrain', 190, 910, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Milton', 'Paris 9e', '75', 48.8791, 2.342, 'Souterrain', 185, 688, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Colonel Fabien', 'Paris 10e', '75', 48.8788, 2.3691, 'Couvert', 190, 96, array['Base nationale']::text[], 'officiel', null::date, null, null),
('Rene Boulanger', 'Paris 3e', '75', 48.8684, 2.3617, 'Couvert', 180, 191, array['Base nationale']::text[], 'officiel', null::date, null, null),
('Roquette', 'Paris 11e', '75', 48.8599, 2.3837, 'Souterrain', 190, 292, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Bercy Seine', 'Paris 13e', '75', 48.8339, 2.3823, 'Couvert', 190, 310, array['Base nationale']::text[], 'officiel', null::date, null, null),
('Mairie du 14 Eme', 'Paris 14e', '75', 48.8331, 2.3274, 'Souterrain', 190, 164, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('General Beuret', 'Paris 15e', '75', 48.8403, 2.3023, 'Souterrain', 185, 170, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Mairie du 15 Eme Lecourbe', 'Paris 15e', '75', 48.8416, 2.2996, 'Souterrain', 180, 314, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Mozart', 'Paris 16e', '75', 48.8537, 2.2687, 'Souterrain', 190, 267, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Gros Boulainvilliers', 'Paris 16e', '75', 48.8525, 2.276, 'Souterrain', 190, 404, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Jean Bouin', 'Boulogne-Billancourt', '92', 48.8453, 2.2536, 'Couvert', 185, 487, array['Base nationale']::text[], 'officiel', null::date, null, null),
('Sainte Perine', 'Paris 16e', '75', 48.8453, 2.267, 'Couvert', 185, 170, array['Base nationale']::text[], 'officiel', null::date, null, null),
('Delessert', 'Paris 7e', '75', 48.8586, 2.287, 'Souterrain', 195, 255, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Pereire', 'Paris 17e', '75', 48.8838, 2.2954, 'Couvert', 210, 298, array['Base nationale']::text[], 'officiel', null::date, null, null),
('Champagny', 'Paris 7e', '75', 48.8581, 2.3194, 'Souterrain', 190, 112, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Marcadet', 'Paris 18e', '75', 48.8913, 2.339, 'Souterrain', null, 145, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Carpeaux', 'Paris 9e', '75', 48.8903, 2.3297, 'Souterrain', 190, 102, array['Base nationale', 'Ville de Paris']::text[], 'confirme', null::date, null, null),
('Claude Bernard', 'Paris 19e', '75', 48.8996, 2.3782, 'Couvert', 190, 494, array['Base nationale']::text[], 'officiel', null::date, null, null),
('Hôpital Robert Debre', 'Le Pré-Saint-Gervais', '93', 48.8793, 2.4018, 'Couvert', 190, 180, array['Base nationale']::text[], 'officiel', null::date, null, null),
('Vaires Torcy', 'Vaires-sur-Marne', '77', 48.8759, 2.6431, 'Couvert', 190, 241, array['Base nationale']::text[], 'officiel', null::date, null, null),
('Andre Honnorat', 'Paris 6e', '75', 48.8442, 2.338, 'Souterrain', 190, 329, array['Ville de Paris']::text[], 'officiel', null::date, null, null),
('Cardinet', 'Paris 17e', '75', 48.8901, 2.3169, 'Souterrain', 195, 588, array['Ville de Paris']::text[], 'officiel', null::date, null, null),
('Anvers', 'Paris 9e', '75', 48.8827, 2.344, 'Souterrain', 190, 486, array['Ville de Paris']::text[], 'officiel', null::date, null, null),
('Pereire', 'Paris 17e', '75', 48.881, 2.2902, 'Souterrain', 200, 275, array['Ville de Paris']::text[], 'officiel', null::date, null, null),
('Damremont', 'Paris 18e', '75', 48.8929, 2.3357, 'Souterrain', 220, 134, array['Ville de Paris']::text[], 'officiel', null::date, null, null),
('Italie Deux', 'Paris 13e', '75', 48.8306, 2.3555, 'Souterrain', null, null, array['Liste Claude']::text[], 'a_verifier', null::date, null, null),
('Beaugrenelle', 'Paris 15e', '75', 48.8486, 2.2823, 'Souterrain', null, null, array['Liste Claude']::text[], 'a_verifier', null::date, null, null),
('Qwartz', 'Villeneuve-la-Garenne', '92', 48.9325, 2.333, 'À étages', null, null, array['Liste Claude']::text[], 'a_verifier', null::date, null, null),
('Rosny 2', 'Rosny-sous-Bois', '93', 48.8805, 2.48, 'À étages', null, null, array['Liste Claude']::text[], 'a_verifier', null::date, null, null),
('Domus', 'Rosny-sous-Bois', '93', 48.877, 2.4735, 'Souterrain', null, null, array['Liste Claude']::text[], 'a_verifier', null::date, null, null),
('Bel Est', 'Bagnolet', '93', 48.869, 2.417, 'À étages', null, null, array['Liste Claude']::text[], 'a_verifier', null::date, null, null),
('Le Millénaire', 'Aubervilliers', '93', 48.9035, 2.38, 'À étages', null, null, array['Liste Claude']::text[], 'a_verifier', null::date, null, null),
('Basilique – centre-ville', 'Saint-Denis', '93', 48.9355, 2.359, 'Souterrain', null, null, array['Liste Claude']::text[], 'a_verifier', null::date, null, null),
('O''Parinor', 'Aulnay-sous-Bois', '93', 48.953, 2.494, 'À étages', null, null, array['Liste Claude']::text[], 'a_verifier', null::date, null, null),
('Aéroville', 'Tremblay-en-France', '93', 49.009, 2.5205, 'À étages', null, null, array['Liste Claude']::text[], 'a_verifier', null::date, null, null),
('Belle Épine', 'Thiais', '94', 48.757, 2.365, 'À étages', null, null, array['Liste Claude']::text[], 'a_verifier', null::date, null, null),
('Bercy 2', 'Charenton-le-Pont', '94', 48.8255, 2.3995, 'À étages', null, null, array['Liste Claude']::text[], 'a_verifier', null::date, null, null),
('Quais d''Ivry', 'Ivry-sur-Seine', '94', 48.8195, 2.395, 'À étages', null, null, array['Liste Claude']::text[], 'a_verifier', null::date, null, null),
('La Vache Noire', 'Arcueil', '94', 48.8105, 2.3365, 'Souterrain', null, null, array['Liste Claude']::text[], 'a_verifier', null::date, null, null),
('Les Trois Fontaines', 'Cergy', '95', 49.0385, 2.0765, 'À étages', null, null, array['Liste Claude']::text[], 'a_verifier', null::date, null, null),
('Côté Seine', 'Argenteuil', '95', 48.945, 2.247, 'Souterrain', null, null, array['Liste Claude']::text[], 'a_verifier', null::date, null, null),
('Les Flanades', 'Sarcelles', '95', 48.993, 2.38, 'À étages', null, null, array['Liste Claude']::text[], 'a_verifier', null::date, null, null),
('Aéroport Roissy-CDG – parkings', 'Roissy-en-France', '95', 49.004, 2.571, 'À étages', null, null, array['Liste Claude']::text[], 'a_verifier', null::date, null, null),
('Westfield Vélizy 2', 'Vélizy-Villacoublay', '78', 48.782, 2.22, 'À étages', null, null, array['Liste Claude']::text[], 'a_verifier', null::date, null, null),
('Gare des Chantiers', 'Versailles', '78', 48.7955, 2.1355, 'À étages', null, null, array['Liste Claude']::text[], 'a_verifier', null::date, null, null),
('Les Terrasses de Poissy', 'Poissy', '78', 48.93, 2.043, 'Souterrain', null, null, array['Liste Claude']::text[], 'a_verifier', null::date, null, null),
('Gare Marne-la-Vallée – Chessy', 'Chessy', '77', 48.871, 2.783, 'À étages', null, null, array['Liste Claude']::text[], 'a_verifier', null::date, null, null),
('Chelles 2', 'Chelles', '77', 48.879, 2.592, 'À étages', null, null, array['Liste Claude']::text[], 'a_verifier', null::date, null, null)
on conflict (nom, commune, lat, lon) do update set
  statut = excluded.statut, hauteur_cm = coalesce(public.parkings.hauteur_cm, excluded.hauteur_cm), places = coalesce(public.parkings.places, excluded.places),
  sources = (select array(select distinct unnest(public.parkings.sources || excluded.sources))),
  verifie_le = excluded.verifie_le, verif_source = excluded.verif_source, remarque = coalesce(excluded.remarque, public.parkings.remarque)
  where public.parkings.statut not in ('terrain', 'ko');


-- ===== 48_push.sql =====
-- Étape 48 : notifications push de l'application mobile (techniciens et calibreurs).
--  1. push_tokens : un jeton Expo par téléphone ; chacun lit les siens, personne n'écrit directement (passage par les deux fonctions ci-dessous).
--  2. register_push_token / unregister_push_token : le téléphone enregistre / retire son jeton. Un jeton réattribué (autre compte sur le même
--     téléphone) passe au compte connecté ; 10 jetons au plus par personne (les plus anciens sont retirés).
--  3. push_recipients : destinataires d'une notification « dossier envoyé » (service_role uniquement, appelée par la fonction Edge push-notify) ;
--     seul un dossier réellement envoyé au technicien / au calibreur notifie, et seul son destinataire actif reçoit.
-- Rejouable. Après 46_photos_avant.sql. Retour arrière : supabase/down/48_push.down.sql.
-- Déploiement de la fonction : supabase functions deploy push-notify (secret facultatif EXPO_ACCESS_TOKEN : jeton d'accès Expo pour les notifications sécurisées).

create table if not exists public.push_tokens (
  token text primary key check (token ~ '^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]{8,}\]$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null check (platform in ('ios', 'android')),
  device text check (length(coalesce(device, '')) <= 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_tokens_user_idx on public.push_tokens (user_id);
alter table public.push_tokens enable row level security;
drop policy if exists push_tokens_own on public.push_tokens;
create policy push_tokens_own on public.push_tokens for select to authenticated using (user_id = auth.uid());
revoke insert, update, delete on public.push_tokens from authenticated, anon;

create or replace function public.register_push_token(p_token text, p_platform text, p_device text default null) returns void
language plpgsql security definer set search_path = public as
$$ begin
  if auth.uid() is null or not public.is_active() then raise exception 'accès refusé'; end if;
  insert into public.push_tokens (token, user_id, platform, device) values (p_token, auth.uid(), p_platform, left(p_device, 120))
    on conflict (token) do update set user_id = auth.uid(), platform = excluded.platform, device = excluded.device, updated_at = now();
  delete from public.push_tokens where user_id = auth.uid()
    and token not in (select token from public.push_tokens where user_id = auth.uid() order by updated_at desc limit 10);
end $$;

create or replace function public.unregister_push_token(p_token text) returns void
language plpgsql security definer set search_path = public as
$$ begin
  if auth.uid() is null then raise exception 'accès refusé'; end if;
  delete from public.push_tokens where token = p_token and user_id = auth.uid();
end $$;

-- Destinataires et contenu d'une notification. p_kind : 'tech' (technicien affecté) ou 'calibreur' (compte calibreur lié à la fiche du calibreur du dossier).
create or replace function public.push_recipients(p_dossier uuid, p_kind text) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare d public.dossiers; uids uuid[];
begin
  if p_kind not in ('tech', 'calibreur') then raise exception 'type invalide'; end if;
  select * into d from public.dossiers where id = p_dossier;
  if not found then return null; end if;
  if p_kind = 'tech' then
    if d.sent_to_tech_at is null or d.technicien_id is null then return null; end if;
    select array_agg(id) into uids from public.profiles where id = d.technicien_id and role = 'technicien' and active;
  else
    if d.sent_to_calibreur_at is null or d.calibreur_id is null then return null; end if;
    select array_agg(id) into uids from public.profiles where contact_id = d.calibreur_id and role = 'calibreur' and active;
  end if;
  return jsonb_build_object('plaque', d.plaque, 'marque', d.marque, 'modele', d.modele, 'date_intervention', d.date_intervention,
    'heure_intervention', d.heure_intervention, 'creneau', d.creneau,
    'tokens', coalesce((select jsonb_agg(token) from public.push_tokens where user_id = any(coalesce(uids, array[]::uuid[]))), '[]'::jsonb));
end $$;

revoke execute on function public.push_recipients(uuid, text) from public, anon, authenticated;
revoke execute on function public.register_push_token(text, text, text), public.unregister_push_token(text) from public, anon;
grant execute on function public.register_push_token(text, text, text), public.unregister_push_token(text) to authenticated;
do $g$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.push_recipients(uuid, text) to service_role;
    grant select, delete on public.push_tokens to service_role;   -- retrait des jetons que le service Expo déclare périmés
  end if;
end $g$;


-- ===== 49_photos_essentielles.sql =====
-- Étape 49 : photos obligatoires ESSENTIELLES. Le technicien ne passe pas son temps à photographier :
--   avant   : face avant, dommage en gros plan, tableau de bord (+ caméra et capteurs si ADAS)
--   pendant : baie vide, primaire et cordon de colle
--   apres   : pendant + avant du véhicule et tableau de bord (comme au début) (+ fenêtre de la caméra si ADAS)
-- Toutes les autres prises de vue restent possibles, facultatives. Miroir de PHOTO_STEPS (src/dossiers/photoSteps.ts). Rejouable. Après 46.
create or replace function public.tech_has_photos(p_dossier uuid, p_phase text) returns boolean
language sql stable security definer set search_path = public as
$$ select not exists (
     select unnest(
       case when p_phase = 'avant' then
          array['av_face', 'av_dommage_zoom', 'av_tableau']
          || case when (select equipements ->> 'camera_adas' from public.dossiers where id = p_dossier) = 'oui' then array['av_camera'] else array[]::text[] end
        else
          array['pe_baie', 'pe_cordon']
          || case when p_phase = 'pendant' then array[]::text[]
                  else array['ap_finale', 'ap_tableau']
                       || case when (select equipements ->> 'camera_adas' from public.dossiers where id = p_dossier) = 'oui' then array['ap_camera_fenetre'] else array[]::text[] end
             end
        end)
     except select step_key from public.photos where dossier_id = p_dossier) $$;


-- ===== 50_leads_champs_landing.sql =====
-- Étape 50 : les champs du formulaire de la landing (véhicule, dommage, assuré bris de glace, plaque) ont leurs propres colonnes
-- dans le lead, et passent dans le dossier à la conversion (plaque, véhicule). Rejouable. À lancer après 45_equipe_et_leads.sql.
alter table public.leads add column if not exists vehicule text, add column if not exists dommage text,
  add column if not exists assure_bris_glace text, add column if not exists plaque text;

create or replace function public.lead_to_dossier(p_lead uuid) returns uuid
language plpgsql security definer set search_path = public as
$$ declare l public.leads; prenom text; nom text; did uuid; pl text;
begin
  if not public.is_admin() then raise exception 'accès refusé'; end if;
  select * into l from public.leads where id = p_lead for update;
  if not found then raise exception 'lead introuvable'; end if;
  if l.kind <> 'client' then raise exception 'Seul un lead client devient un dossier'; end if;
  if l.do_not_contact then raise exception 'Personne opposée au contact'; end if;
  if l.dossier_id is not null and exists (select 1 from public.dossiers where id = l.dossier_id) then return l.dossier_id; end if;
  prenom := nullif(split_part(btrim(coalesce(l.contact_nom, '')), ' ', 1), '');
  nom := nullif(btrim(substr(btrim(coalesce(l.contact_nom, '')), length(coalesce(prenom, '')) + 1)), '');
  if nom is null then nom := prenom; prenom := null; end if;
  -- plaque reprise seulement si elle a le format SIV (AA-123-AA) ; sinon elle reste lisible sur le lead
  pl := upper(regexp_replace(coalesce(l.plaque, ''), '[^A-Za-z0-9]', '', 'g'));
  pl := case when pl ~ '^[A-Z]{2}[0-9]{3}[A-Z]{2}$' then substr(pl, 1, 2) || '-' || substr(pl, 3, 3) || '-' || substr(pl, 6, 2) else null end;
  insert into public.dossiers (plaque, marque, client_nom, client_prenom, client_email, client_telephone, client_adresse, assureur)
    values (pl, nullif(btrim(coalesce(l.vehicule, '')), ''), coalesce(nom, l.societe), prenom, l.email, l.telephone, l.ville,
            case when coalesce(btrim(l.assureur), '') in ('', 'Autre', 'Je ne sais pas') then null else btrim(l.assureur) end) returning id into did;
  update public.leads set dossier_id = did, statut = case when statut in ('Nouveau', 'À rappeler', 'Contacté', 'Injoignable') then 'Intéressé' else statut end where id = p_lead;
  return did;
end $$;
revoke all on function public.lead_to_dossier(uuid) from public, anon;
grant execute on function public.lead_to_dossier(uuid) to authenticated;


-- ===== 50_vue_technicien_email.sql =====
-- Étape 50 : le technicien voit l'adresse e-mail du client dans la fiche « Dossier » de l'application (vue limitée dossiers_tech : + client_email).
-- Même vue qu'à l'étape 41, avec une colonne de plus en fin de liste. Ni assurance, ni montants, ni n° de contrat. Rejouable. Après 49.
drop view if exists public.dossiers_tech;
create view public.dossiers_tech with (security_barrier = true) as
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
       d.client_email
  from public.dossiers d
  left join public.statuts s on s.key = d.statut
 where d.technicien_id = auth.uid() and public.is_active();
revoke all on public.dossiers_tech from public, anon, authenticated;
grant select on public.dossiers_tech to authenticated;


-- ===== 51_leads_entrants_presence.sql =====
-- Étape 51 : boîte « Leads » du super administrateur et visiteurs en direct de la landing. Rejouable.
-- À lancer après 50_leads_champs_landing.sql.
-- 1. Un lead de la landing arrive au stade « lead » (boîte de réception du super administrateur) ; un bouton le passe au stade « client »,
--    où il rejoint la prospection et peut être confié à un téléprospecteur. Les leads existants restent « client ».
alter table public.leads add column if not exists stade text not null default 'client';
alter table public.leads drop constraint if exists leads_stade_chk;
alter table public.leads add constraint leads_stade_chk check (stade in ('lead', 'client'));
create index if not exists leads_stade_idx on public.leads (stade, created_at desc);

-- 2. Visiteurs en direct : chaque page ouverte envoie un signal toutes les 20 s (identifiant aléatoire créé à l'ouverture, jamais stocké
--    dans le navigateur, aucune adresse IP, aucun cookie, aucune donnée personnelle). « En ligne » = signal de moins de 45 s.
create table if not exists public.landing_presence (
  id uuid primary key, first_seen timestamptz not null default now(), last_seen timestamptz not null default now(), appareil text, page text);
alter table public.landing_presence enable row level security;   -- aucune règle : l'accès se fait uniquement par les fonctions ci-dessous
create index if not exists landing_presence_seen_idx on public.landing_presence (last_seen);

create or replace function public.landing_ping(p_id uuid, p_appareil text default null, p_page text default null) returns void
language plpgsql security definer set search_path = public as
$$ begin
  insert into public.landing_presence (id, appareil, page) values (p_id, left(p_appareil, 12), left(p_page, 60))
    on conflict (id) do update set last_seen = now(), page = excluded.page;
  if random() < 0.02 then delete from public.landing_presence where last_seen < now() - interval '1 day'; end if;
end $$;
revoke all on function public.landing_ping(uuid, text, text) from public;
grant execute on function public.landing_ping(uuid, text, text) to anon, authenticated;

create or replace function public.landing_online() returns table (en_ligne int, mobiles int, ordinateurs int, aujourdhui int)
language plpgsql stable security definer set search_path = public as
$$ begin
  if not public.is_admin() then raise exception 'accès refusé'; end if;
  return query select
    count(*) filter (where last_seen > now() - interval '45 seconds')::int,
    count(*) filter (where last_seen > now() - interval '45 seconds' and appareil = 'mobile')::int,
    count(*) filter (where last_seen > now() - interval '45 seconds' and appareil = 'ordinateur')::int,
    count(*) filter (where first_seen >= date_trunc('day', now()))::int
  from public.landing_presence;
end $$;
revoke all on function public.landing_online() from public, anon;
grant execute on function public.landing_online() to authenticated;


-- ===== 51_modele_technicien_allege.sql =====
-- Étape 51 : modèle de checklist du technicien allégé. APRÈS : plus de re-tests ni de calibrage ADAS (fait par le calibreur) ;
-- les contrôles de la pose (colle, caméra, ultrason, étanchéité, essuie-glaces…) forment UNE liste « éléments à tester » : OK ou KO sur chaque ligne ;
-- les photos d'après reprennent le chemin du début (avant du véhicule, tableau de bord). Le modèle précédent est conservé, désactivé.
-- Le contrôle ultrason n'exige plus photo ni attestation : la réponse Oui suffit. Rejouable. Après 50.
create or replace function public.items_tech_check() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if not public.is_end_user() then return new; end if;
  if new.step_key = 'ap_calibrage_adas' and new.done
     and coalesce(new.value ->> 'statut', '') not in ('non_requis', 'realise', 'sous_traite', 'a_planifier') then
    raise exception 'Calibrage ADAS : choix invalide';
  end if;
  return new;
end $$;

do $m$
declare nouveau jsonb := $cfg${"version": 2, "mode": "technicien", "options": {"galerie": "facultatives"}, "phases": [{"key": "av", "title": "AVANT · Contrôle avant dépose", "steps": [{"key": "av_photos", "label": "Photos AVANT", "type": "photo", "photoGroup": "Avant", "required": true}, {"key": "av_adas", "label": "Caméra ADAS (aide au maintien de voie, freinage d'urgence) : présente, voyants au tableau de bord", "type": "ctl", "required": true}, {"key": "av_pluie", "label": "Capteur de pluie et de luminosité", "type": "ctl", "required": true}, {"key": "av_essuie", "label": "Essuie-glaces (toutes vitesses, intermittent, auto)", "type": "ctl", "required": true}, {"key": "av_lave", "label": "Lave-glace et gicleurs", "type": "ctl", "required": true}, {"key": "av_chauffant", "label": "Pare-brise chauffant / résistances de dégivrage", "type": "ctl", "required": true}, {"key": "av_hud", "label": "Affichage tête haute (HUD)", "type": "ctl", "required": true}, {"key": "av_retro", "label": "Rétroviseur intérieur (fixation, électrochrome, caméra / dashcam intégrée)", "type": "ctl", "required": true}, {"key": "av_capteurs", "label": "Capteur d'humidité / de buée, antenne intégrée au vitrage, zone télépéage, vignette Crit'Air, badges", "type": "ctl", "required": true}, {"key": "av_habitacle", "label": "Plafonnier, pare-soleil, garnitures de montants A, airbags rideaux (état visuel)", "type": "ctl", "required": true}, {"key": "av_joints", "label": "Joints, enjoliveurs, baguettes, grille d'auvent (torpédo)", "type": "ctl", "required": true}, {"key": "av_carrosserie_ctl", "label": "Carrosserie autour du pare-brise (rayures, rouille de la feuillure visible)", "type": "ctl", "required": true}, {"key": "av_tableau_ctl", "label": "Tableau de bord : état et voyants allumés avant intervention", "type": "ctl", "required": true}]}, {"key": "pe", "title": "PENDANT · Pare-brise déposé", "steps": [{"key": "pe_photos", "label": "Photos PENDANT (pare-brise déposé)", "type": "photo", "photoGroup": "Pendant", "required": true}, {"key": "pe_etat_feuillure", "label": "Feuillure saine (sans rouille)", "type": "ctl", "required": true, "answers": "okko", "compact": true}, {"key": "pe_primaire", "label": "Primaire appliqué partout", "type": "ctl", "required": true, "answers": "okko", "compact": true}]}, {"key": "ap", "title": "APRÈS · Contrôle après repose", "steps": [{"key": "ap_photos", "label": "Photos APRÈS", "type": "photo", "photoGroup": "Après", "required": true}, {"key": "ap_colle", "label": "Colle bien répartie", "type": "ctl", "required": true, "answers": "okko", "compact": true}, {"key": "ap_camera_ctl", "label": "Fenêtre de la caméra dégagée", "type": "ctl", "required": true, "answers": "okko", "compact": true, "when": "camera"}, {"key": "ap_ultrason", "label": "Contrôle ultrason : pare-brise bien posé", "type": "ctl", "required": true, "answers": "okko", "compact": true}, {"key": "ap_etancheite", "label": "Étanchéité : aucune fuite", "type": "ctl", "required": true, "answers": "okko", "compact": true}, {"key": "ap_retest_essuie", "label": "Essuie-glaces", "type": "ctl", "required": true, "answers": "okko", "compact": true}, {"key": "ap_retest_lave", "label": "Lave-glace", "type": "ctl", "required": true, "answers": "okko", "compact": true}, {"key": "ap_retest_capteurs", "label": "Capteurs (pluie, luminosité)", "type": "ctl", "required": true, "answers": "okko", "compact": true}, {"key": "ap_retest_degivrage", "label": "Dégivrage / pare-brise chauffant", "type": "ctl", "required": true, "answers": "okko", "compact": true}, {"key": "ap_retest_hud", "label": "Affichage tête haute", "type": "ctl", "required": true, "answers": "okko", "compact": true}, {"key": "ap_immobilisation", "label": "Temps d'immobilisation communiqué au client", "type": "check", "required": true}, {"key": "ap_nettoyage", "label": "Nettoyage effectué", "type": "check", "required": true}]}], "statusRules": [{"statut": "Pendant pose", "phases": ["av"]}, {"statut": "Après pose", "phases": ["pe"]}, {"statut": "Posé", "phases": ["ap"]}]}$cfg$::jsonb;
begin
  if not exists (select 1 from public.checklist_templates where active and config = nouveau) then
    update public.checklist_templates set active = false where active;
    if exists (select 1 from public.checklist_templates where config = nouveau) then
      update public.checklist_templates set active = true where id = (select min(id) from public.checklist_templates where config = nouveau);
    else
      insert into public.checklist_templates (name, config, active) values ('Modèle technicien allégé (avant / pendant / après)', nouveau, true);
    end if;
  end if;
end $m$;


-- ===== 52_leads_temps_reel.sql =====
-- Étape 52 : les nouveaux leads arrivent en temps réel dans l'écran « Leads » du super administrateur (Supabase Realtime, soumis aux règles RLS). Rejouable.
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'leads') then
    alter publication supabase_realtime add table public.leads;
  end if;
end $$;


-- ===== 53_leads_demande_repetee.sql =====
-- Étape 53 : un numéro déjà connu qui refait une demande sur la landing remonte dans la boîte « Leads » au lieu d'être ignoré. Rejouable.
-- demande_at = date de la dernière demande (création, ou nouvelle demande du même numéro) : c'est elle qu'affiche « il y a X minutes ».
alter table public.leads add column if not exists demande_at timestamptz;
update public.leads set demande_at = created_at where demande_at is null;
alter table public.leads alter column demande_at set default now();
alter table public.leads alter column demande_at set not null;

create or replace function public.landing_lead_repeat(p_telephone text, p_note text, p_vehicule text, p_dommage text, p_assure text, p_plaque text,
  p_source text, p_campagne text) returns text
language plpgsql security definer set search_path = public as
$$ declare l public.leads;
begin
  select * into l from public.leads where kind = 'client' and phone_norm = public.phone_digits(p_telephone) for update;
  if not found then return 'inconnu'; end if;
  if l.do_not_contact then return 'opposition'; end if;
  update public.leads set
    demande_at = now(),
    -- remonte dans la boîte « Leads » seulement si personne ne s'en occupe déjà (ni télépro, ni dossier)
    stade = case when l.assigned_to is null and l.dossier_id is null and l.statut in ('Nouveau', 'À rappeler', 'Injoignable') then 'lead' else l.stade end,
    vehicule = coalesce(nullif(p_vehicule, ''), vehicule), dommage = coalesce(nullif(p_dommage, ''), dommage),
    assure_bris_glace = coalesce(nullif(p_assure, ''), assure_bris_glace), plaque = coalesce(nullif(p_plaque, ''), plaque),
    notes = left(concat_ws(E'\n', notes, 'Nouvelle demande le ' || to_char(now() at time zone 'Europe/Paris', 'DD/MM/YYYY HH24:MI') || ' (' || p_campagne || ')' || coalesce(' : ' || nullif(p_note, ''), '')), 4000)
    where id = l.id;
  return case when l.assigned_to is null and l.dossier_id is null and l.statut in ('Nouveau', 'À rappeler', 'Injoignable') then 'remonte' else 'suivi' end;
end $$;
revoke all on function public.landing_lead_repeat(text, text, text, text, text, text, text, text) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.landing_lead_repeat(text, text, text, text, text, text, text, text) to service_role; end if; end $$;


-- ===== 54_visiteurs_par_landing.sql =====
-- Étape 54 : visiteurs en direct par landing page (adresse), pour l'écran « Leads » du super administrateur. Rejouable.
-- « En ligne » = signal de moins de 45 s ; « aujourd'hui » = visiteurs arrivés depuis minuit (heure de Paris).
create or replace function public.landing_online_pages() returns table (page text, en_ligne int, mobiles int, ordinateurs int, aujourdhui int)
language plpgsql stable security definer set search_path = public as
$$ begin
  if not public.is_admin() then raise exception 'accès refusé'; end if;
  return query select
    coalesce(nullif(regexp_replace(p.page, '/+$', ''), ''), '/'),
    (count(*) filter (where p.last_seen > now() - interval '45 seconds'))::int,
    (count(*) filter (where p.last_seen > now() - interval '45 seconds' and p.appareil = 'mobile'))::int,
    (count(*) filter (where p.last_seen > now() - interval '45 seconds' and p.appareil = 'ordinateur'))::int,
    (count(*) filter (where p.first_seen >= date_trunc('day', now() at time zone 'Europe/Paris') at time zone 'Europe/Paris'))::int
  from public.landing_presence p
  group by 1;
end $$;
revoke all on function public.landing_online_pages() from public, anon;
grant execute on function public.landing_online_pages() to authenticated;


-- ===== 55_partenaires_zones.sql =====
-- Zones exclues par partenaire (départements non desservis). Rejouable.
alter table public.partenaires_tarif add column if not exists deps_exclus text[] not null default '{}';


-- ===== 56_propositions_rdv.sql =====
-- Étape 56 : propositions de rendez-vous aux techniciens partenaires (acceptés ou refusés depuis l'application mobile),
-- congés / absences, jours travaillés. Rejouable. NON appliquée en production (test sur la branche partenaires-app-expo).
-- Retour arrière : supabase/down/56_propositions_rdv.down.sql

-- ===== 1. Propositions =====
create table if not exists public.rdv_propositions (
  id uuid primary key default gen_random_uuid(),
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  technicien_id uuid not null references public.profiles(id) on delete cascade,
  date_rdv date not null,
  heure_debut time not null,
  duree_min smallint not null default 105 check (duree_min between 15 and 480),
  adresse text check (adresse is null or length(adresse) <= 300),
  commune text check (commune is null or length(commune) <= 120),
  prix numeric(7,2) check (prix is null or (prix >= 0 and prix <= 1000)),
  statut text not null default 'en_attente' check (statut in ('en_attente', 'accepte', 'refuse', 'annule')),
  motif_refus text check (motif_refus is null or length(motif_refus) <= 300),
  repondu_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index if not exists rdv_propositions_tech_idx on public.rdv_propositions (technicien_id, statut, date_rdv);
create index if not exists rdv_propositions_dossier_idx on public.rdv_propositions (dossier_id);
-- une seule proposition en attente par dossier : le bureau annule l'ancienne avant d'en envoyer une autre
create unique index if not exists rdv_propositions_une_attente on public.rdv_propositions (dossier_id) where statut = 'en_attente';
alter table public.rdv_propositions enable row level security;
drop policy if exists rdv_propositions_staff on public.rdv_propositions;
create policy rdv_propositions_staff on public.rdv_propositions for all to authenticated using (public.is_staff()) with check (public.is_staff());
drop policy if exists rdv_propositions_tech_lit on public.rdv_propositions;
create policy rdv_propositions_tech_lit on public.rdv_propositions for select to authenticated using (technicien_id = auth.uid());
-- le technicien ne modifie jamais la table directement : il répond par la fonction rdv_repondre

-- ===== 2. Réponse du technicien =====
create or replace function public.rdv_repondre(p_id uuid, p_accepte boolean, p_motif text default null) returns text
language plpgsql security definer set search_path = public as
$$
declare r public.rdv_propositions%rowtype;
begin
  select * into r from public.rdv_propositions where id = p_id for update;
  if not found or r.technicien_id is distinct from auth.uid() then return 'introuvable'; end if;
  if r.statut <> 'en_attente' then return 'deja_repondu'; end if;
  if (r.date_rdv + r.heure_debut) < (now() at time zone 'Europe/Paris') then return 'expire'; end if;
  if p_accepte then
    -- jour non travaillé (par défaut du lundi au samedi)
    if not (extract(dow from r.date_rdv)::smallint = any (coalesce((select jours_ouvres from public.partenaire_dispo where technicien_id = r.technicien_id), '{1,2,3,4,5,6}'::smallint[]))) then return 'jour_non_travaille'; end if;
    -- dossier déjà confié à un autre technicien
    if exists (select 1 from public.dossiers d where d.id = r.dossier_id and d.technicien_id is not null and d.technicien_id <> r.technicien_id) then return 'deja_affecte'; end if;
    -- deux rendez-vous qui se chevauchent le même jour
    if exists (select 1 from public.rdv_propositions o where o.technicien_id = r.technicien_id and o.statut = 'accepte' and o.id <> r.id and o.date_rdv = r.date_rdv
               and o.heure_debut < r.heure_debut + make_interval(mins => r.duree_min) and r.heure_debut < o.heure_debut + make_interval(mins => o.duree_min)) then return 'conflit'; end if;
  end if;
  if p_accepte and exists (select 1 from public.partenaire_indispos i where i.technicien_id = r.technicien_id and r.date_rdv between i.du and i.au) then return 'indisponible'; end if;
  update public.rdv_propositions set statut = case when p_accepte then 'accepte' else 'refuse' end, repondu_at = now(),
    motif_refus = case when p_accepte then null else left(nullif(btrim(coalesce(p_motif, '')), ''), 300) end where id = p_id;
  if p_accepte then
    update public.dossiers set technicien_id = r.technicien_id, date_intervention = r.date_rdv, heure_intervention = r.heure_debut, sent_to_tech_at = coalesce(sent_to_tech_at, now()) where id = r.dossier_id;
  end if;
  return 'ok';
end $$;
revoke all on function public.rdv_repondre(uuid, boolean, text) from public, anon;
grant execute on function public.rdv_repondre(uuid, boolean, text) to authenticated;

-- ===== 3. Congés et absences =====
create table if not exists public.partenaire_indispos (
  id uuid primary key default gen_random_uuid(),
  technicien_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  du date not null, au date not null,
  motif text check (motif is null or length(motif) <= 200),
  created_at timestamptz not null default now(),
  constraint partenaire_indispos_dates check (au >= du and au - du <= 366)
);
create index if not exists partenaire_indispos_idx on public.partenaire_indispos (technicien_id, du, au);
alter table public.partenaire_indispos enable row level security;
drop policy if exists partenaire_indispos_own on public.partenaire_indispos;
create policy partenaire_indispos_own on public.partenaire_indispos for all to authenticated using (technicien_id = auth.uid()) with check (technicien_id = auth.uid());
drop policy if exists partenaire_indispos_staff on public.partenaire_indispos;
create policy partenaire_indispos_staff on public.partenaire_indispos for select to authenticated using (public.is_staff());

-- ===== 4. Jours travaillés (0 = dimanche … 6 = samedi) =====
create table if not exists public.partenaire_dispo (
  technicien_id uuid primary key default auth.uid() references public.profiles(id) on delete cascade,
  jours_ouvres smallint[] not null default '{1,2,3,4,5,6}' check (jours_ouvres <@ array[0,1,2,3,4,5,6]::smallint[]),
  updated_at timestamptz not null default now()
);
alter table public.partenaire_dispo enable row level security;
drop policy if exists partenaire_dispo_own on public.partenaire_dispo;
create policy partenaire_dispo_own on public.partenaire_dispo for all to authenticated using (technicien_id = auth.uid()) with check (technicien_id = auth.uid());
drop policy if exists partenaire_dispo_staff on public.partenaire_dispo;
create policy partenaire_dispo_staff on public.partenaire_dispo for select to authenticated using (public.is_staff());


-- ===== 57_checklist_3_photos.sql =====
-- Étape 57 : checklist du technicien réduite à l'essentiel : 3 photos obligatoires (1 avant, 1 pendant, 1 après) et 3 questions (1 par phase, OK / KO).
--   avant   : dommage en gros plan
--   pendant : baie vide
--   apres   : pendant + avant du véhicule, pare-brise posé
-- Toutes les autres prises de vue restent possibles, facultatives. Miroir de PHOTO_STEPS (src/dossiers/photoSteps.ts) et de tech.json. Rejouable. Après 51.
-- Retour arrière : supabase/down/57_checklist_3_photos.down.sql (réactive le modèle précédent et la liste de l'étape 49).
create or replace function public.tech_has_photos(p_dossier uuid, p_phase text) returns boolean
language sql stable security definer set search_path = public as
$$ select not exists (
     select unnest(
       case when p_phase = 'avant' then array['av_dommage_zoom']
            when p_phase = 'pendant' then array['pe_baie']
            else array['pe_baie', 'ap_finale']
       end)
     except select step_key from public.photos where dossier_id = p_dossier) $$;

-- Le calibreur voit les photos du technicien utiles au calibrage : les 3 essentielles (copies sans position ni EXIF) + celles d'avant, s'il en existe
create or replace function public.calibreur_photo_ok(step text) returns boolean language sql immutable as
$$ select step = any (array['av_dommage_zoom', 'pe_baie', 'ap_finale', 'av_vin', 'av_camera', 'pe_etiquette', 'ap_pose', 'ap_vin', 'ap_calibrage']) or step like 'cal\_%' $$;

do $m$
declare nouveau jsonb := $cfg${"version": 2, "mode": "technicien", "options": {"galerie": "facultatives"}, "phases": [{"key": "av", "title": "AVANT · Contrôle avant dépose", "steps": [{"key": "av_photos", "label": "Photo AVANT", "type": "photo", "photoGroup": "Avant", "required": true}, {"key": "av_fonctionne", "label": "Tout fonctionne avant l’intervention (caméra, capteurs, essuie-glaces, chauffant, voyants)", "type": "ctl", "required": true, "answers": "okko", "compact": true}]}, {"key": "pe", "title": "PENDANT · Pare-brise déposé", "steps": [{"key": "pe_photos", "label": "Photo PENDANT (pare-brise déposé)", "type": "photo", "photoGroup": "Pendant", "required": true}, {"key": "pe_feuillure", "label": "Feuillure saine et primaire appliqué partout", "type": "ctl", "required": true, "answers": "okko", "compact": true}]}, {"key": "ap", "title": "APRÈS · Contrôle après repose", "steps": [{"key": "ap_photos", "label": "Photo APRÈS", "type": "photo", "photoGroup": "Après", "required": true}, {"key": "ap_tout_ok", "label": "Pose conforme : colle bien répartie, étanche, tout refonctionne (essuie-glaces, capteurs, caméra)", "type": "ctl", "required": true, "answers": "okko", "compact": true}]}], "statusRules": [{"statut": "Pendant pose", "phases": ["av"]}, {"statut": "Après pose", "phases": ["pe"]}, {"statut": "Posé", "phases": ["ap"]}]}$cfg$::jsonb;
begin
  if not exists (select 1 from public.checklist_templates where active and config = nouveau) then
    update public.checklist_templates set active = false where active;
    if exists (select 1 from public.checklist_templates where config = nouveau) then
      update public.checklist_templates set active = true where id = (select min(id) from public.checklist_templates where config = nouveau);
    else
      insert into public.checklist_templates (name, config, active) values ('Modèle technicien 3 photos (avant / pendant / après)', nouveau, true);
    end if;
  end if;
end $m$;


-- ===== 58_adresse_carte_grise.sql =====
-- Étape 58 : deux adresses distinctes. client_adresse = ADRESSE D'INTERVENTION (saisie par le client dans son lien, ou par l'équipe) ;
-- adresse_carte_grise = adresse lue sur la carte grise (information, jamais utilisée pour planifier). La lecture IA ne touche plus client_adresse. Rejouable.
-- Retour arrière : supabase/down/58_adresse_carte_grise.down.sql
alter table public.dossiers add column if not exists adresse_carte_grise text check (adresse_carte_grise is null or length(adresse_carte_grise) <= 300);

create or replace function public.portal_apply_extraction(p_dossier uuid, p_data jsonb) returns text[]
language plpgsql security definer set search_path = public as
$$ declare
  d public.dossiers;
  v_plaque text; v_vin text; v_marque text; v_modele text; v_annee int; v_nom text; v_prenom text; v_adr text; v_ass text; v_contrat text;
  champs text[] := array[]::text[];
  empty constant text := '';
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' then return champs; end if;
  select * into d from public.dossiers where id = p_dossier;
  if not found or public.dossier_closed(p_dossier) then return champs; end if;
  v_plaque := upper(regexp_replace(coalesce(p_data ->> 'plaque', ''), '[^A-Za-z0-9]', '', 'g'));
  v_plaque := case when v_plaque ~ '^[A-Z]{2}[0-9]{3}[A-Z]{2}$' then substr(v_plaque, 1, 2) || '-' || substr(v_plaque, 3, 3) || '-' || substr(v_plaque, 6, 2) else null end;
  v_vin := upper(regexp_replace(coalesce(p_data ->> 'vin', ''), '\s', '', 'g'));
  v_vin := case when v_vin ~ '^[A-HJ-NPR-Z0-9]{17}$' then v_vin else null end;
  v_marque := nullif(left(btrim(coalesce(p_data ->> 'marque', '')), 60), '');
  v_modele := nullif(left(btrim(coalesce(p_data ->> 'modele', '')), 80), '');
  v_annee := case when (p_data ->> 'annee') ~ '^[0-9]{4}$' and (p_data ->> 'annee')::int between 1950 and 2100 then (p_data ->> 'annee')::int else null end;
  v_nom := nullif(left(btrim(coalesce(p_data ->> 'nom', '')), 120), '');
  v_prenom := nullif(left(btrim(coalesce(p_data ->> 'prenom', '')), 120), '');
  v_adr := nullif(left(btrim(coalesce(p_data ->> 'adresse_carte_grise', '')), 300), '');
  v_ass := nullif(left(btrim(coalesce(p_data ->> 'assureur', '')), 120), '');
  v_contrat := nullif(left(btrim(coalesce(p_data ->> 'n_contrat', '')), 60), '');

  if v_plaque is not null and coalesce(btrim(d.plaque), empty) = empty then champs := array_append(champs, 'plaque'); else v_plaque := null; end if;
  if v_vin is not null and coalesce(btrim(d.vin), empty) = empty then champs := array_append(champs, 'vin'); else v_vin := null; end if;
  if v_marque is not null and coalesce(btrim(d.marque), empty) = empty then champs := array_append(champs, 'marque'); else v_marque := null; end if;
  if v_modele is not null and coalesce(btrim(d.modele), empty) = empty then champs := array_append(champs, 'modele'); else v_modele := null; end if;
  if v_annee is not null and d.annee is null then champs := array_append(champs, 'annee'); else v_annee := null; end if;
  if v_nom is not null and coalesce(btrim(d.client_nom), empty) = empty then champs := array_append(champs, 'nom'); else v_nom := null; end if;
  if v_prenom is not null and coalesce(btrim(d.client_prenom), empty) = empty then champs := array_append(champs, 'prenom'); else v_prenom := null; end if;
  if v_adr is not null and coalesce(btrim(d.adresse_carte_grise), empty) = empty then champs := array_append(champs, 'adresse_carte_grise'); else v_adr := null; end if;
  if v_ass is not null and coalesce(btrim(d.assureur), empty) = empty then champs := array_append(champs, 'assureur'); else v_ass := null; end if;
  if v_contrat is not null and coalesce(btrim(d.n_contrat), empty) = empty then champs := array_append(champs, 'n_contrat'); else v_contrat := null; end if;
  if array_length(champs, 1) is null then return champs; end if;

  update public.dossiers set plaque = coalesce(v_plaque, plaque), vin = coalesce(v_vin, vin), marque = coalesce(v_marque, marque), modele = coalesce(v_modele, modele),
         annee = coalesce(v_annee, annee), client_nom = coalesce(v_nom, client_nom), client_prenom = coalesce(v_prenom, client_prenom),
         adresse_carte_grise = coalesce(v_adr, adresse_carte_grise), assureur = coalesce(v_ass, assureur), n_contrat = coalesce(v_contrat, n_contrat)
   where id = p_dossier;
  insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, null, 'extraction_auto', jsonb_build_object('champs', to_jsonb(champs)));
  return champs;
end $$;
revoke all on function public.portal_apply_extraction(uuid, jsonb) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_apply_extraction(uuid, jsonb) to service_role; end if; end $$;

