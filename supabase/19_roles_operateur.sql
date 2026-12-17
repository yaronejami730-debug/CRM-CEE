-- Étape 19 (lot 0) : niveau « opérateur » et fonctions de rôle. Rejouable. À lancer après 18_donnees.sql.
-- Retour arrière : down/19_roles_operateur.down.sql
-- Super administrateur = niveau « admin » (inchangé : tous ses droits). Opérateur : crée et modifie les dossiers, saisit les infos,
-- envoie les liens client, gère les documents. Il ne force PAS les statuts, ne gère PAS les utilisateurs, ne lit PAS le journal.

alter table public.roles drop constraint if exists roles_base_check;
alter table public.roles add constraint roles_base_check check (base in ('admin', 'technicien', 'calibreur', 'telepro', 'operateur'));
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('admin', 'technicien', 'calibreur', 'telepro', 'operateur'));

insert into public.roles (key, label, base, permissions, system)
values ('operateur', 'Opérateur', 'operateur', array['dossiers'], true)
on conflict (key) do nothing;
update public.roles set label = 'Super administrateur' where key = 'admin' and label <> 'Super administrateur';

-- ===== Fonctions de rôle =====
create or replace function public.is_super_admin() returns boolean
language sql stable security definer set search_path = public as
$$ select public.is_admin() $$;   -- même règle que is_admin() : actif + double authentification validée si activée

create or replace function public.is_operateur() returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.profiles where id = auth.uid() and role = 'operateur' and active) $$;

-- « interne » = super administrateur ou opérateur
create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as
$$ select public.is_admin() or public.is_operateur() $$;

create or replace function public.can_access_dossier(did uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select public.is_admin() or public.is_operateur()
       or (public.is_active() and exists (select 1 from public.dossiers d where d.id = did and d.technicien_id = auth.uid())) $$;

create or replace function public.next_dossier_numero() returns text
language plpgsql security definer set search_path = public as
$$ begin
  if public.is_end_user() and not public.is_staff() then raise exception 'accès refusé'; end if;
  return 'D-' || to_char(now(), 'YY') || '-' || lpad(nextval('public.dossier_num_seq')::text, 4, '0');
end $$;

-- ===== Droits de l'opérateur sur les dossiers (jamais de suppression) =====
drop policy if exists dossiers_operateur_select on public.dossiers;
drop policy if exists dossiers_operateur_insert on public.dossiers;
drop policy if exists dossiers_operateur_update on public.dossiers;
create policy dossiers_operateur_select on public.dossiers for select to authenticated using (public.is_operateur());
create policy dossiers_operateur_insert on public.dossiers for insert to authenticated with check (public.is_operateur());
create policy dossiers_operateur_update on public.dossiers for update to authenticated using (public.is_operateur()) with check (public.is_operateur());

-- Documents : l'opérateur peut supprimer (hors facture, comme le super administrateur)
drop policy if exists ddocs_operateur_delete on public.dossier_documents;
create policy ddocs_operateur_delete on public.dossier_documents for delete to authenticated using (public.is_operateur() and kind <> 'facture');
drop policy if exists ddocs_files_operateur_delete on storage.objects;
create policy ddocs_files_operateur_delete on storage.objects for delete to authenticated using (bucket_id = 'dossier-docs' and public.is_operateur());

revoke execute on function public.is_super_admin(), public.is_operateur(), public.is_staff() from public, anon;
grant execute on function public.is_super_admin(), public.is_operateur(), public.is_staff() to authenticated;
