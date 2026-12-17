-- Étape 26 (lot E) : l'opérateur peut exporter le dossier (PDF assureur + ZIP). Rejouable. À lancer après 21_audit_liens.sql.
-- Retour arrière : down/26_export_staff.down.sql
-- Avant : exports lisibles / créables par le super administrateur seul. Maintenant : super administrateur et opérateur (« staff »).
-- Inchangé : le dossier « calibreur » reste réservé au super administrateur, la suppression d'un export (révocation du lien) aussi.

drop policy if exists exports_select on public.dossier_exports;
create policy exports_select on public.dossier_exports for select to authenticated using (public.is_staff());

drop policy if exists exports_insert on public.dossier_exports;
create policy exports_insert on public.dossier_exports for insert to authenticated
  with check (created_by = auth.uid() and public.is_staff() and (kind = 'assureur' or public.is_admin()));

drop policy if exists exports_files_select on storage.objects;
create policy exports_files_select on storage.objects for select to authenticated using (bucket_id = 'exports' and public.is_staff());

drop policy if exists exports_files_insert on storage.objects;
create policy exports_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'exports' and public.is_staff() and name ~ '^[0-9a-f-]{36}/[^/]+\.zip$' and name !~ '\.\.');
