-- Étape 13 : protection des données sensibles, de bout en bout. Rejouable. À lancer après 12_modele_checklist.sql.

-- ===== 1. Plus aucun droit pour l'utilisateur non connecté (anon), plus de TRUNCATE (il contourne la sécurité par ligne) =====
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke truncate, references, trigger on all tables in schema public from authenticated;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke truncate, references, trigger on tables from authenticated;
-- Les futures fonctions ne seront plus exécutables par « tout le monde » (la forme « in schema » ne retire pas ce droit global : d'où la forme sans schéma)
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon;

-- ===== 2. Nouveaux comptes : INACTIFS jusqu'à activation par l'administrateur (inscription ouverte = aucun accès) =====
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  insert into public.profiles (id, nom, active) values (new.id, split_part(new.email, '@', 1), false) on conflict do nothing;
  return new;
end $$;

-- ===== 3. Double authentification : dès qu'un admin enregistre un 2e facteur (TOTP), ses droits exigent la session « aal2 » =====
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin' and p.active)
   and (coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
        or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified')) $$;

-- ===== 4. Réglages et modèles : illisibles par le calibreur =====
drop policy if exists settings_select on public.app_settings;
create policy settings_select on public.app_settings for select to authenticated using (not public.is_calibreur());
drop policy if exists tpl_select on public.checklist_templates;
create policy tpl_select on public.checklist_templates for select to authenticated using (not public.is_calibreur());

-- ===== 5. Calibreur : ne lit AUCUNE table directement. Il passe par des fonctions qui ne renvoient que le strict nécessaire =====
-- Une variante « calibreur » de chaque photo est fabriquée à l'envoi : sans GPS, sans EXIF, sans nom de technicien.
alter table public.photos add column if not exists path_calibreur text;

drop policy if exists photos_select on public.photos;
create policy photos_select on public.photos for select to authenticated using (public.can_access_dossier(dossier_id));
drop policy if exists ddocs_calibreur_select on public.dossier_documents;

create or replace function public.calibreur_photos(p_dossier uuid) returns jsonb
language sql stable security definer set search_path = public as
$$ select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'step_label', p.step_label, 'device_time', p.device_time, 'path', p.path_calibreur) order by p.device_time), '[]'::jsonb)
   from public.photos p
   where p.dossier_id = p_dossier and p.path_calibreur is not null and public.can_calibrate(p_dossier) and public.calibreur_photo_ok(p.step_key) $$;

create or replace function public.calibreur_rapports(p_dossier uuid) returns jsonb
language sql stable security definer set search_path = public as
$$ select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'label', x.label, 'path', x.path, 'created_at', x.created_at) order by x.created_at desc), '[]'::jsonb)
   from public.dossier_documents x
   where x.dossier_id = p_dossier and x.kind = 'rapport_calibrage' and public.can_calibrate(p_dossier) $$;

create or replace function public.calibreur_file_ok(p_bucket text, p_name text) returns boolean
language sql stable security definer set search_path = public as
$$ select case p_bucket
     when 'photos' then exists (select 1 from public.photos p where p.path_calibreur = p_name and public.can_calibrate(p.dossier_id) and public.calibreur_photo_ok(p.step_key))
     when 'dossier-docs' then exists (select 1 from public.dossier_documents d where d.path = p_name and d.kind = 'rapport_calibrage' and public.can_calibrate(d.dossier_id))
     else false end $$;

drop policy if exists photos_files_select on storage.objects;
create policy photos_files_select on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (public.can_access_dossier(((storage.foldername(name))[1])::uuid) or public.calibreur_file_ok('photos', name)));
drop policy if exists ddocs_files_select on storage.objects;
create policy ddocs_files_select on storage.objects for select to authenticated
  using (bucket_id = 'dossier-docs' and (public.can_access_dossier(((storage.foldername(name))[1])::uuid) or public.calibreur_file_ok('dossier-docs', name)));

-- ===== 6. Stockage : types et tailles autorisés (pas de HTML/SVG/exécutable déposé) =====
update storage.buckets set file_size_limit = 20971520, allowed_mime_types = array['image/jpeg'] where id = 'photos';
update storage.buckets set file_size_limit = 20971520, allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'image/webp'] where id = 'dossier-docs';
update storage.buckets set file_size_limit = 52428800, allowed_mime_types = array['application/zip'] where id = 'exports';
update storage.buckets set file_size_limit = 20971520, allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] where id = 'documents';

-- ===== Dernière étape : plus aucune fonction exécutable par « tout le monde » ni par anon (à garder EN DERNIER dans chaque migration) =====
revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.is_admin(), public.is_active(), public.is_calibreur(), public.can_access_dossier(uuid), public.can_calibrate(uuid),
  public.calibreur_photo_ok(text), public.calibreur_dossiers(), public.calibreur_photos(uuid), public.calibreur_rapports(uuid),
  public.calibreur_file_ok(text, text),
  public.advance_status(uuid, text, double precision, double precision, real),
  public.set_calibration(uuid, text, text, double precision, double precision, real),
  public.issue_invoice(uuid), public.finalize_invoice(uuid, text, bigint)
to authenticated;
