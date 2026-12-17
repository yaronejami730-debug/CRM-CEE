-- ===== Rôles configurables : qui a accès à quoi =====
-- Chaque rôle = un « niveau d'accès aux données » (base : admin, technicien, calibreur, telepro — c'est lui que les règles de sécurité
-- de la base appliquent) + une liste d'écrans autorisés (permissions). Rejouable sans risque : ne réécrase jamais un réglage existant.

create table if not exists public.roles (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{1,30}$'),
  label text not null check (length(label) between 2 and 40),
  base text not null check (base in ('admin', 'technicien', 'calibreur', 'telepro')),
  permissions text[] not null default '{}',
  system boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.roles enable row level security;
drop policy if exists roles_select on public.roles;
drop policy if exists roles_admin_write on public.roles;
create policy roles_select on public.roles for select to authenticated using (true);
create policy roles_admin_write on public.roles for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Droits par défaut = ce que l'application accordait déjà à chaque rôle
insert into public.roles (key, label, base, permissions, system) values
  ('admin', 'Super administrateur', 'admin', array['dossiers','tableau_de_bord','prospection','appels','contacts','reglages','utilisateurs','modeles','rgpd'], true),
  ('technicien', 'Technicien', 'technicien', array['dossiers'], true),
  ('calibreur', 'Calibreur', 'calibreur', array['dossiers'], true),
  ('telepro', 'Téléprospecteur', 'telepro', array['appels'], true)
on conflict (key) do nothing;

-- Verrous : on ne supprime pas un rôle intégré, et le rôle Super administrateur ne peut être ni modifié ni déclassé via l'API (pas de blocage par erreur)
create or replace function public.roles_guard() returns trigger language plpgsql as
$$ begin
  if auth.uid() is null then return coalesce(new, old); end if;   -- migrations / console : libres
  if tg_op = 'DELETE' then
    if old.system then raise exception 'Un rôle intégré ne peut pas être supprimé'; end if;
    return old;
  end if;
  if tg_op = 'UPDATE' then
    if old.system and (new.key <> old.key or new.base <> old.base or new.system <> old.system) then raise exception 'Le niveau d''un rôle intégré ne peut pas changer'; end if;
    if old.key = 'admin' and (new.permissions <> old.permissions) then raise exception 'Les droits du Super administrateur ne peuvent pas être réduits'; end if;
  end if;
  if tg_op = 'INSERT' and new.system then raise exception 'Création de rôle intégré interdite'; end if;
  return new;
end $$;
drop trigger if exists roles_guard on public.roles;
create trigger roles_guard before insert or update or delete on public.roles for each row execute function public.roles_guard();

-- Journal : toute modification d'un rôle est tracée
create or replace function public.roles_audit() returns trigger language plpgsql security definer set search_path = public as
$$ begin
  insert into public.audit_log (dossier_id, user_id, action, details)
  values (null, auth.uid(), 'role', jsonb_build_object('op', tg_op, 'role', coalesce(new.key, old.key), 'base', coalesce(new.base, old.base),
          'droits', to_jsonb(coalesce(new.permissions, old.permissions))));
  return coalesce(new, old);
end $$;
drop trigger if exists roles_audit on public.roles;
create trigger roles_audit after insert or update or delete on public.roles for each row execute function public.roles_audit();

-- Profils : role_key = rôle affiché/configuré ; role = niveau d'accès (toujours celui du rôle, jamais saisi à part)
alter table public.profiles add column if not exists role_key text references public.roles(key) on update cascade;
update public.profiles set role_key = role where role_key is null;

create or replace function public.profiles_sync_role() returns trigger language plpgsql as
$$ declare b text;
begin
  if tg_op = 'INSERT' then
    if new.role_key is null then new.role_key := new.role; end if;
  elsif new.role is distinct from old.role and new.role_key is not distinct from old.role_key then
    new.role_key := new.role;   -- changement direct du niveau : on s'aligne sur le rôle intégré correspondant
  end if;
  select base into b from public.roles where key = new.role_key;
  if b is null then raise exception 'Rôle inconnu'; end if;
  new.role := b;
  return new;
end $$;
-- Nom en « a_ » : s'exécute AVANT profiles_keep_admin (ordre alphabétique), qui voit alors le niveau final
drop trigger if exists profiles_a_sync_role on public.profiles;
create trigger profiles_a_sync_role before insert or update on public.profiles for each row execute function public.profiles_sync_role();

create or replace function public.profiles_audit() returns trigger
language plpgsql security definer set search_path = public as
$$ declare changed text[];
begin
  select array_agg(n.key order by n.key) into changed from jsonb_each(to_jsonb(new)) n join jsonb_each(to_jsonb(old)) o using (key)
   where n.value is distinct from o.value and n.key in ('role', 'role_key', 'active', 'contact_id', 'nom');
  if changed is not null then
    insert into public.audit_log (dossier_id, user_id, action, details)
    values (null, auth.uid(), 'profil', jsonb_build_object('cible', new.id, 'champs', to_jsonb(changed), 'role', new.role, 'role_key', new.role_key, 'actif', new.active));
  end if;
  return new;
end $$;

grant select on public.roles to authenticated;
