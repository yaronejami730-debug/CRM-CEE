-- Retour arrière de 19_roles_operateur.sql. À appliquer APRÈS les down 21 et 20. Rejouable.
-- Les comptes « opérateur » redeviennent « technicien » (niveau inférieur : aucune élévation de droits).

drop policy if exists ddocs_files_operateur_delete on storage.objects;
drop policy if exists ddocs_operateur_delete on public.dossier_documents;
drop policy if exists dossiers_operateur_update on public.dossiers;
drop policy if exists dossiers_operateur_insert on public.dossiers;
drop policy if exists dossiers_operateur_select on public.dossiers;

create or replace function public.can_access_dossier(did uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select public.is_admin() or (public.is_active() and exists (select 1 from public.dossiers d where d.id = did and d.technicien_id = auth.uid())) $$;

create or replace function public.next_dossier_numero() returns text
language plpgsql security definer set search_path = public as
$$ begin
  if public.is_end_user() and not public.is_admin() then raise exception 'accès refusé'; end if;
  return 'D-' || to_char(now(), 'YY') || '-' || lpad(nextval('public.dossier_num_seq')::text, 4, '0');
end $$;

drop function if exists public.is_staff();
drop function if exists public.is_operateur();
drop function if exists public.is_super_admin();

update public.profiles set role_key = 'technicien' where role = 'operateur' or role_key = 'operateur';
delete from public.roles where key = 'operateur';
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('admin', 'technicien', 'calibreur', 'telepro'));
alter table public.roles drop constraint if exists roles_base_check;
alter table public.roles add constraint roles_base_check check (base in ('admin', 'technicien', 'calibreur', 'telepro'));
