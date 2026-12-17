-- Étape 170 (CRM Éco CEE, 17/12/2026) : le portail client demande les pièces d'un dossier CEE au lieu de celles d'un sinistre vitrage.
--   Pièces obligatoires : avis d'impôt, taxe foncière, carte d'identité. Toutes chiffrées (bucket client-docs), photo ou PDF.
--   Clés internes conservées pour ne pas réécrire les 170 migrations : cl_carte_grise = avis d'impôt, cl_memo_assurance = taxe foncière.
--   Nouvelle clé : cl_identite (kind identite_client). Plus de date du sinistre ni d'assureur exigés, plus de photo du véhicule.
-- Remplace portal_register_doc (34), portal_completude (70), portal_declare (76), lien_relance_manquants (70). Rejouable. Après 169.
begin;

alter table public.dossier_documents drop constraint if exists dossier_documents_kind_check;
alter table public.dossier_documents add constraint dossier_documents_kind_check check (kind in (
  'cession', 'ordre', 'devis', 'facture', 'attestation_garantie', 'accord', 'preuve_notif', 'rapport_calibrage', 'echange', 'autre',
  'ordre_reparation', 'signe_electroniquement', 'pv_livraison', 'attestation_client', 'carte_grise_client',
  'devis_reseauglace', 'facture_fournisseur', 'attestation_avantage', 'identite_client'));

-- L'équipe peut marquer la carte d'identité « validée » ou « à refaire »
alter table public.client_photo_reviews drop constraint if exists client_photo_reviews_slot_check;
alter table public.client_photo_reviews add constraint client_photo_reviews_slot_check check (slot ~ '^cl_(vin|carte_grise|memo_assurance|identite|bris_[1-6])$');

-- slot client → kind du document chiffré
create or replace function public.cee_slot_kind(p_slot text) returns text
language sql immutable set search_path = public as
$$ select case p_slot when 'cl_carte_grise' then 'carte_grise_client' when 'cl_memo_assurance' then 'attestation_client'
                      when 'cl_identite' then 'identite_client' end $$;

create or replace function public.portal_register_doc(p_dossier uuid, p_id uuid, p_slot text, p_sha text, p_size bigint, p_mime text, p_enc text) returns void
language plpgsql security definer set search_path = public as
$$ declare k text; l text;
begin
  if p_slot not in ('cl_carte_grise', 'cl_memo_assurance', 'cl_identite') then raise exception 'Pièce inconnue'; end if;
  if p_sha is null or p_sha !~ '^[0-9a-f]{64}$' then raise exception 'empreinte invalide'; end if;
  if p_mime not in ('application/pdf', 'image/jpeg') then raise exception 'format invalide'; end if;
  if p_enc is distinct from 'aes-256-gcm-v1' then raise exception 'document non chiffré refusé'; end if;
  if not exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  k := public.cee_slot_kind(p_slot);
  l := case p_slot when 'cl_carte_grise' then 'Avis d''impôt (client)' when 'cl_memo_assurance' then 'Taxe foncière (client)' else 'Carte d''identité (client)' end;
  if (select count(*) from public.dossier_documents where dossier_id = p_dossier and kind = k) >= 6 then raise exception 'Trop de documents pour cette pièce'; end if;
  insert into public.dossier_documents (id, dossier_id, kind, label, path, sha256, mime, size, created_by, bucket, enc)
  values (p_id, p_dossier, k, l, p_dossier::text || '/' || p_id::text || '.bin', p_sha, p_mime, p_size, null, 'client-docs', p_enc);
end $$;
revoke all on function public.portal_register_doc(uuid, uuid, text, text, bigint, text, text) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_register_doc(uuid, uuid, text, text, bigint, text, text) to service_role; end if; end $$;

create or replace function public.portal_completude(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare
  slots text[] := array['cl_carte_grise', 'cl_memo_assurance', 'cl_identite', 'cl_bris_4', 'cl_bris_5', 'cl_bris_6'];
  s text; n integer; lastp timestamptz; r public.client_photo_reviews; st text; msg text;
  out jsonb := '[]'::jsonb; recus integer := 0; d public.dossiers; formok boolean;
begin
  foreach s in array slots loop
    select count(*), max(p.server_time) into n, lastp from public.photos p where p.dossier_id = p_dossier and p.step_key = s and p.origine = 'client';
    if public.cee_slot_kind(s) is not null then
      select n + count(*), greatest(lastp, max(dd.created_at)) into n, lastp from public.dossier_documents dd
       where dd.dossier_id = p_dossier and dd.kind = public.cee_slot_kind(s);
    end if;
    select * into r from public.client_photo_reviews x where x.dossier_id = p_dossier and x.slot = s order by x.created_at desc limit 1;
    st := case when n = 0 then 'manquante' else 'recue' end; msg := null;
    if found and (lastp is null or r.created_at >= lastp) then
      if r.decision = 'a_refaire' then st := 'a_refaire'; msg := r.message; elsif n > 0 then st := 'validee'; end if;
    end if;
    if public.cee_slot_kind(s) is not null and n > 0 and st <> 'a_refaire' then recus := recus + 1; end if;   -- 3 pièces obligatoires
    out := out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('slot', s, 'photos', n, 'statut', st, 'message', msg)));
  end loop;
  select * into d from public.dossiers where id = p_dossier;
  formok := coalesce(btrim(d.client_nom), '') <> '' and coalesce(btrim(d.client_prenom), '') <> '' and coalesce(btrim(d.client_email), '') <> ''
        and coalesce(btrim(d.client_telephone), '') <> '' and coalesce(btrim(d.client_adresse), '') <> '';
  return jsonb_build_object('recus', recus, 'attendus', 3, 'form_ok', formok, 'date_ok', true, 'slots', out);
end $$;

-- Le client peut toujours terminer (comme l'étape 76) ; ce qui manque est noté au journal et relancé.
create or replace function public.portal_declare(p_dossier uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers; first boolean := false; c jsonb; manque text[] := array[]::text[]; s jsonb; k text;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found then raise exception 'dossier introuvable'; end if;
  if d.client_declared_at is null then
    c := public.portal_completude(p_dossier);
    foreach k in array array['cl_carte_grise', 'cl_memo_assurance', 'cl_identite'] loop
      select x into s from jsonb_array_elements(c -> 'slots') x where x ->> 'slot' = k;
      if s is null or (s ->> 'photos')::int = 0 or (s ->> 'statut') = 'a_refaire' then manque := array_append(manque, k); end if;
    end loop;
    update public.dossiers set client_declared_at = now() where id = p_dossier;
    insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, null, 'declaration_client', jsonb_build_object('manquait', to_jsonb(manque)));
    first := true;
  end if;
  return jsonb_build_object('premiere', first, 'declared_at', coalesce(d.client_declared_at, now()));
end $$;
revoke all on function public.portal_declare(uuid) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.portal_declare(uuid) to service_role; end if; end $$;

-- Codes de relance : carte_grise = avis d'impôt, attestation = taxe foncière, identite = carte d'identité (libellés dans relance-lien/lib.ts)
create or replace function public.lien_relance_manquants(p_dossier uuid) returns text[]
language plpgsql stable security definer set search_path = public as
$$ declare c jsonb; out text[]; decl timestamptz;
begin
  select client_declared_at into decl from public.dossiers where id = p_dossier;
  if not found then return null; end if;
  c := public.portal_completude(p_dossier);
  select coalesce(array_agg(case when x.st = 'a_refaire' then m.code || ':refaire' else m.code end order by m.ord), '{}') into out
    from (values (1, 'cl_carte_grise', 'carte_grise'), (2, 'cl_memo_assurance', 'attestation'), (3, 'cl_identite', 'identite')) m(ord, slot, code)
    left join lateral (select e ->> 'statut' st from jsonb_array_elements(c -> 'slots') e where e ->> 'slot' = m.slot limit 1) x on true
   where coalesce(x.st, 'manquante') in ('manquante', 'a_refaire');
  if decl is null then out := out || 'declaration'::text; end if;
  return out;
end $$;

commit;
