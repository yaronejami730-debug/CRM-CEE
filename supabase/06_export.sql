-- Étape 6 : export du dossier assureur (ZIP stocké en privé, partagé par lien signé à durée limitée). Rejouable.
create table if not exists public.dossier_exports (
  id uuid primary key default gen_random_uuid(),
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  path text not null,
  filename text not null,
  size bigint,
  sha256 text,
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  lat double precision, lng double precision, accuracy real
);
create index if not exists exports_dossier_idx on public.dossier_exports (dossier_id, created_at desc);
alter table public.dossier_exports enable row level security;
drop policy if exists exports_select on public.dossier_exports;
drop policy if exists exports_insert on public.dossier_exports;
drop policy if exists exports_admin_delete on public.dossier_exports;
create policy exports_select on public.dossier_exports for select to authenticated using (public.can_access_dossier(dossier_id));
create policy exports_insert on public.dossier_exports for insert to authenticated with check (created_by = auth.uid() and public.can_access_dossier(dossier_id));
create policy exports_admin_delete on public.dossier_exports for delete to authenticated using (public.is_admin());

create or replace function public.exports_audit() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if tg_op = 'INSERT' then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.dossier_id, new.created_by, 'export', jsonb_build_object('fichier', new.filename, 'sha256', new.sha256), new.lat, new.lng, new.accuracy);
  else
    insert into audit_log (dossier_id, user_id, action, details)
    values (old.dossier_id, auth.uid(), 'export_supprime', jsonb_build_object('fichier', old.filename));
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists exports_audit on public.dossier_exports;
create trigger exports_audit after insert or delete on public.dossier_exports for each row execute function public.exports_audit();

insert into storage.buckets (id, name, public) values ('exports', 'exports', false) on conflict (id) do nothing;
drop policy if exists exports_files_select on storage.objects;
drop policy if exists exports_files_insert on storage.objects;
drop policy if exists exports_files_delete on storage.objects;
create policy exports_files_select on storage.objects for select to authenticated
  using (bucket_id = 'exports' and public.can_access_dossier(((storage.foldername(name))[1])::uuid));
create policy exports_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'exports' and public.can_access_dossier(((storage.foldername(name))[1])::uuid));
create policy exports_files_delete on storage.objects for delete to authenticated using (bucket_id = 'exports' and public.is_admin());
-- Révoquer un lien = supprimer l'export (admin) : le fichier disparaît, le lien signé ne fonctionne plus.
