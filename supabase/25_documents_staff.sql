-- Étape 25 : documents réservés à l'interne (super administrateur + opérateur). Rejouable. À lancer après 21_audit_liens.sql.
--  * Le technicien ne lit plus, n'écrit plus aucun document du dossier (ni les lignes, ni les fichiers). Il garde une seule information,
--    sans contenu : quelles catégories existent déjà (fonction doc_kinds), pour que sa checklist sache ce qui est en place.
--  * L'interne dépose les documents reçus de RéseauGlass / GlassConnect (catégorie, source, nom, auteur, date).
--  * Une facture REÇUE (déposée, sans numéro) se supprime ; une facture ÉMISE par l'application (numérotée) reste intouchable.
--  * Le calibreur dépose et lit toujours son rapport de calibrage (fonctions dédiées, inchangé).
--  * L'attestation d'assurance photographiée (doc_attestation) devient invisible du technicien, comme le mémo client.

-- ===== Photos : l'attestation d'assurance rejoint le mémo parmi ce que le technicien ne voit pas =====
create or replace function public.photo_hidden_from_technician(step text) returns boolean language sql immutable as
$$ select step in ('cl_memo_assurance', 'doc_attestation') $$;

-- Les fichiers : la recherche « ce fichier appartient-il à une photo cachée ? » doit se faire hors des droits du technicien
-- (sinon la ligne cachée lui est invisible et le fichier paraît autorisé).
create or replace function public.photo_file_hidden(p_name text) returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.photos p
                   where p.dossier_id = ((storage.foldername(p_name))[1])::uuid and p_name in (p.path_original, p.path_stamped, p.path_calibreur)
                     and public.photo_hidden_from_technician(p.step_key)) $$;

drop policy if exists photos_files_select on storage.objects;
create policy photos_files_select on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (
    (public.can_access_dossier(((storage.foldername(name))[1])::uuid) and (public.is_staff() or not public.photo_file_hidden(name)))
    or public.calibreur_file_ok('photos', name)));

-- ===== Factures déposées : plusieurs possibles ; l'unicité ne vaut que pour la facture émise (numérotée) =====
drop index if exists public.ddocs_one_invoice;
create unique index if not exists ddocs_one_invoice on public.dossier_documents (dossier_id) where kind = 'facture' and numero is not null;

-- La recherche de « la » facture émise ignore les factures simplement déposées
create or replace function public.issue_invoice(p_dossier uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare d public.dossier_documents; yr text; n int; num text; did uuid;
begin
  if not public.is_admin() then raise exception 'Facturation réservée à l''administrateur'; end if;
  select * into d from public.dossier_documents where dossier_id = p_dossier and kind = 'facture' and numero is not null;
  if found then
    return jsonb_build_object('id', d.id, 'numero', d.numero, 'path', d.path, 'finalized', d.sha256 is not null);
  end if;
  yr := to_char(now(), 'YYYY');
  insert into public.doc_counters (name, last) values ('facture-' || yr, 1)
    on conflict (name) do update set last = public.doc_counters.last + 1 returning last into n;
  num := 'F-' || yr || '-' || lpad(n::text, 4, '0');
  did := gen_random_uuid();
  insert into public.dossier_documents (id, dossier_id, kind, label, path, numero)
    values (did, p_dossier, 'facture', 'Facture ' || num, p_dossier::text || '/' || did::text || '/facture.pdf', num);
  return jsonb_build_object('id', did, 'numero', num, 'path', p_dossier::text || '/' || did::text || '/facture.pdf', 'finalized', false);
end $$;

-- ===== Lignes de documents =====
drop policy if exists ddocs_select on public.dossier_documents;
create policy ddocs_select on public.dossier_documents for select to authenticated
  using (public.is_staff() and (kind <> 'facture' or numero is null or public.is_admin()));

drop policy if exists ddocs_insert on public.dossier_documents;
create policy ddocs_insert on public.dossier_documents for insert to authenticated with check (
  created_by = auth.uid() and numero is null
  and ((public.is_staff() and (kind <> 'rapport_calibrage' or public.is_admin()))
       or (kind = 'rapport_calibrage' and signed = false and public.can_calibrate(dossier_id))));

drop policy if exists ddocs_admin_delete on public.dossier_documents;
drop policy if exists ddocs_operateur_delete on public.dossier_documents;
drop policy if exists ddocs_staff_delete on public.dossier_documents;
create policy ddocs_staff_delete on public.dossier_documents for delete to authenticated
  using (public.is_staff() and (kind <> 'facture' or numero is null));

-- ===== Fichiers (stockage privé) =====
drop policy if exists ddocs_files_select on storage.objects;
create policy ddocs_files_select on storage.objects for select to authenticated
  using (bucket_id = 'dossier-docs' and (
    (public.is_staff() and (public.is_admin() or not exists (
        select 1 from public.dossier_documents x where x.path = name and x.kind = 'facture' and x.numero is not null)))
    or public.calibreur_file_ok('dossier-docs', name)));

drop policy if exists ddocs_files_insert on storage.objects;
create policy ddocs_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'dossier-docs'
              and (public.is_staff() or public.can_calibrate(((storage.foldername(name))[1])::uuid))
              and name ~ '^[0-9a-f-]{36}/([0-9a-f-]{36}\.[a-z0-9]{1,8}|[0-9a-f-]{36}/facture\.pdf)$');

-- ===== Ce que le technicien garde : la liste des catégories présentes, sans nom, ni fichier, ni auteur =====
create or replace function public.doc_kinds(p_dossier uuid) returns jsonb
language sql stable security definer set search_path = public as
$$ select coalesce(jsonb_agg(distinct jsonb_build_object('kind', x.kind, 'signed', x.signed)), '[]'::jsonb)
   from public.dossier_documents x
   where x.dossier_id = p_dossier and x.kind <> 'facture' and public.can_access_dossier(p_dossier) $$;

-- Dernière étape : droits d'exécution
revoke execute on function public.doc_kinds(uuid), public.photo_file_hidden(text) from public, anon;
grant execute on function public.doc_kinds(uuid), public.photo_file_hidden(text) to authenticated;
