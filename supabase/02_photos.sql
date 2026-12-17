-- Étape 2 : photos horodatées. Rejouable. À lancer après 01_fondations_dossiers.sql.

create or replace function public.can_access_dossier(did uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select public.is_admin() or exists (select 1 from public.dossiers d where d.id = did and d.technicien_id = auth.uid()) $$;

create table if not exists public.photos (
  id uuid primary key,
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  step_key text not null,
  step_label text not null,
  user_id uuid not null default auth.uid() references auth.users(id),
  plaque text not null,
  numero text not null,
  path_original text not null,
  path_stamped text not null,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  mime text not null default 'image/jpeg',
  width int, height int,
  device_time timestamptz not null,           -- heure de l'appareil à la capture
  server_time timestamptz not null default now(), -- heure serveur à la synchro
  lat double precision, lng double precision, accuracy real,
  has_exif boolean not null default false,
  tsa_token text                                -- extension RFC 3161 / eIDAS (désactivée)
);
create index if not exists photos_dossier_idx on public.photos (dossier_id, step_key);
alter table public.photos enable row level security;
drop policy if exists photos_select on public.photos;
drop policy if exists photos_insert on public.photos;
drop policy if exists photos_admin_delete on public.photos;
create policy photos_select on public.photos for select to authenticated using (public.can_access_dossier(dossier_id));
create policy photos_insert on public.photos for insert to authenticated with check (user_id = auth.uid() and public.can_access_dossier(dossier_id));
create policy photos_admin_delete on public.photos for delete to authenticated using (public.is_admin());
-- aucune policy UPDATE => photos non modifiables ; trigger en ceinture
create or replace function public.photos_immutable() returns trigger language plpgsql as
$$ begin raise exception 'photos non modifiables'; end $$;
drop trigger if exists photos_no_update on public.photos;
create trigger photos_no_update before update on public.photos for each row execute function public.photos_immutable();

-- Audit
create or replace function public.photos_audit() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if tg_op = 'INSERT' then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.dossier_id, new.user_id, 'photo', jsonb_build_object('etape', new.step_label, 'sha256', new.sha256), new.lat, new.lng, new.accuracy);
  else
    insert into audit_log (dossier_id, user_id, action, details)
    values (old.dossier_id, auth.uid(), 'photo_supprimee', jsonb_build_object('etape', old.step_label, 'sha256', old.sha256));
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists photos_audit on public.photos;
create trigger photos_audit after insert or delete on public.photos for each row execute function public.photos_audit();

-- Storage privé : <dossier_id>/<photo_id>/{original,stamped}.jpg
insert into storage.buckets (id, name, public) values ('photos', 'photos', false) on conflict (id) do nothing;
drop policy if exists photos_files_select on storage.objects;
drop policy if exists photos_files_insert on storage.objects;
drop policy if exists photos_files_delete on storage.objects;
create policy photos_files_select on storage.objects for select to authenticated
  using (bucket_id = 'photos' and public.can_access_dossier(((storage.foldername(name))[1])::uuid));
create policy photos_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and public.can_access_dossier(((storage.foldername(name))[1])::uuid));
create policy photos_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and public.is_admin());
-- pas de policy UPDATE storage => fichiers non écrasables
