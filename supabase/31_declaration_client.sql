-- Déclaration client simplifiée : 5 éléments attendus (carte grise, attestation d'assurance, 3 photos du pare-brise). Le VIN n'est plus demandé.
-- À exécuter dans l'éditeur SQL Supabase (après 30_statuts_process.sql). Rejouable.
-- L'attestation d'assurance est déposée en PDF par le client (catégorie « attestation_client », visible de l'interne seulement).

alter table public.dossier_documents drop constraint if exists dossier_documents_kind_check;
alter table public.dossier_documents add constraint dossier_documents_kind_check check (kind in (
  'cession', 'ordre', 'devis', 'facture', 'attestation_garantie', 'accord', 'preuve_notif', 'rapport_calibrage', 'echange', 'autre',
  'ordre_reparation', 'signe_electroniquement', 'pv_livraison', 'attestation_client'));

create or replace function public.portal_register_doc(p_dossier uuid, p_id uuid, p_sha text, p_size bigint) returns void
language plpgsql security definer set search_path = public as
$$ begin
  if p_sha is null or p_sha !~ '^[0-9a-f]{64}$' then raise exception 'empreinte invalide'; end if;
  if not exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  if (select count(*) from public.dossier_documents where dossier_id = p_dossier and kind = 'attestation_client') >= 4 then raise exception 'Trop de documents pour cette pièce'; end if;
  insert into public.dossier_documents (id, dossier_id, kind, label, path, sha256, mime, size, created_by)
  values (p_id, p_dossier, 'attestation_client', 'Attestation d''assurance (client)', p_dossier::text || '/' || p_id::text || '.pdf', p_sha, 'application/pdf', p_size, null);
end $$;
revoke all on function public.portal_register_doc(uuid, uuid, text, bigint) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_register_doc(uuid, uuid, text, bigint) to service_role; end if; end $$;

create or replace function public.portal_completude(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare
  slots text[] := array['cl_carte_grise', 'cl_memo_assurance', 'cl_bris_1', 'cl_bris_2', 'cl_bris_3', 'cl_bris_4', 'cl_bris_5', 'cl_bris_6', 'cl_vin'];
  s text; n integer; lastp timestamptz; r public.client_photo_reviews; st text; msg text;
  out jsonb := '[]'::jsonb; recus integer := 0; d public.dossiers; formok boolean;
begin
  foreach s in array slots loop
    select count(*), max(p.server_time) into n, lastp from public.photos p where p.dossier_id = p_dossier and p.step_key = s and p.origine = 'client';
    if s = 'cl_memo_assurance' then   -- l'attestation d'assurance est un PDF (table des documents), pas une photo
      select n + count(*), greatest(lastp, max(dd.created_at)) into n, lastp from public.dossier_documents dd where dd.dossier_id = p_dossier and dd.kind = 'attestation_client';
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
  return jsonb_build_object('recus', recus, 'attendus', 5, 'form_ok', formok, 'slots', out);
end $$;
