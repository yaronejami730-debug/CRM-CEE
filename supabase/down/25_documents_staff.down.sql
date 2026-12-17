-- Retour arrière de 25_documents_staff.sql. À appliquer AVANT 21, 20, 19, 18. Rejouable.
-- Aucune ligne ni aucun fichier n'est supprimé : seules les règles d'accès reviennent à leur état précédent.

create or replace function public.photo_hidden_from_technician(step text) returns boolean language sql immutable as
$$ select step in ('cl_memo_assurance') $$;

-- Les factures simplement déposées (sans numéro) n'existent pas dans l'ancien modèle : on garde une seule facture par dossier,
-- les autres passent en « autre » (le libellé conserve l'information).
update public.dossier_documents x set kind = 'autre', label = left('Facture reçue — ' || x.label, 200)
 where x.kind = 'facture' and x.numero is null;
drop index if exists public.ddocs_one_invoice;
create unique index if not exists ddocs_one_invoice on public.dossier_documents (dossier_id) where kind = 'facture';

create or replace function public.issue_invoice(p_dossier uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare d public.dossier_documents; yr text; n int; num text; did uuid;
begin
  if not public.is_admin() then raise exception 'Facturation réservée à l''administrateur'; end if;
  select * into d from public.dossier_documents where dossier_id = p_dossier and kind = 'facture';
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

drop policy if exists ddocs_select on public.dossier_documents;
create policy ddocs_select on public.dossier_documents for select to authenticated
  using (public.can_access_dossier(dossier_id) and (kind <> 'facture' or public.is_admin()));

drop policy if exists ddocs_insert on public.dossier_documents;
create policy ddocs_insert on public.dossier_documents for insert to authenticated with check (
  created_by = auth.uid() and numero is null and kind <> 'facture'
  and ((public.can_access_dossier(dossier_id) and (kind <> 'rapport_calibrage' or public.is_admin()))
       or (kind = 'rapport_calibrage' and signed = false and public.can_calibrate(dossier_id))));

drop policy if exists ddocs_staff_delete on public.dossier_documents;
drop policy if exists ddocs_admin_delete on public.dossier_documents;
drop policy if exists ddocs_operateur_delete on public.dossier_documents;
create policy ddocs_admin_delete on public.dossier_documents for delete to authenticated using (public.is_admin() and kind <> 'facture');
create policy ddocs_operateur_delete on public.dossier_documents for delete to authenticated using (public.is_operateur() and kind <> 'facture');

drop policy if exists ddocs_files_select on storage.objects;
create policy ddocs_files_select on storage.objects for select to authenticated
  using (bucket_id = 'dossier-docs' and (public.can_access_dossier(((storage.foldername(name))[1])::uuid) or public.calibreur_file_ok('dossier-docs', name)));
drop policy if exists ddocs_files_insert on storage.objects;
create policy ddocs_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'dossier-docs'
              and (public.can_access_dossier(((storage.foldername(name))[1])::uuid) or public.can_calibrate(((storage.foldername(name))[1])::uuid))
              and name ~ '^[0-9a-f-]{36}/([0-9a-f-]{36}\.[a-z0-9]{1,8}|[0-9a-f-]{36}/facture\.pdf)$');

drop policy if exists photos_files_select on storage.objects;
create policy photos_files_select on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (
    (public.can_access_dossier(((storage.foldername(name))[1])::uuid)
      and (public.is_staff() or not exists (select 1 from public.photos p
            where p.dossier_id = ((storage.foldername(name))[1])::uuid and name in (p.path_original, p.path_stamped, p.path_calibreur)
              and public.photo_hidden_from_technician(p.step_key))))
    or public.calibreur_file_ok('photos', name)));
drop function if exists public.photo_file_hidden(text);
drop function if exists public.doc_kinds(uuid);
