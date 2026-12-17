-- Retour arrière de 26_export_staff.sql : exports de nouveau réservés au super administrateur. Rejouable.
drop policy if exists exports_select on public.dossier_exports;
create policy exports_select on public.dossier_exports for select to authenticated using (public.is_admin());
drop policy if exists exports_insert on public.dossier_exports;
create policy exports_insert on public.dossier_exports for insert to authenticated
  with check (created_by = auth.uid() and public.is_admin());
drop policy if exists exports_files_select on storage.objects;
create policy exports_files_select on storage.objects for select to authenticated using (bucket_id = 'exports' and public.is_admin());
drop policy if exists exports_files_insert on storage.objects;
create policy exports_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'exports' and public.is_admin() and name ~ '^[0-9a-f-]{36}/[^/]+\.zip$' and name !~ '\.\.');
