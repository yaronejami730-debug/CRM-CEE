-- Étape 0 + 1 : rôles, dossiers, journal d'audit. Rejouable sans risque.
-- À coller dans Supabase > SQL Editor > Run.

-- ========== PROFILS / RÔLES ==========
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'technicien' check (role in ('admin','technicien')),
  nom text,
  contact_id uuid references public.contacts(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') $$;

-- Nouveau compte = technicien par défaut
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  insert into public.profiles (id, nom) values (new.id, split_part(new.email,'@',1)) on conflict do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- Comptes déjà existants (avant ce script) = admin (seul toi te connectais)
insert into public.profiles (id, role, nom)
select id, 'admin', split_part(email,'@',1) from auth.users on conflict do nothing;

drop policy if exists profiles_select on public.profiles;
drop policy if exists profiles_admin_write on public.profiles;
create policy profiles_select on public.profiles for select to authenticated using (true);
create policy profiles_admin_write on public.profiles for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ========== CONTACTS / DOCUMENTS : admin seulement ==========
drop policy if exists contacts_select on public.contacts;
drop policy if exists contacts_insert on public.contacts;
drop policy if exists contacts_update on public.contacts;
drop policy if exists contacts_delete on public.contacts;
drop policy if exists contacts_admin on public.contacts;
create policy contacts_admin on public.contacts for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists documents_all on public.documents;
drop policy if exists documents_admin on public.documents;
create policy documents_admin on public.documents for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists documents_files_select on storage.objects;
drop policy if exists documents_files_insert on storage.objects;
drop policy if exists documents_files_delete on storage.objects;
create policy documents_files_select on storage.objects for select to authenticated using (bucket_id = 'documents' and public.is_admin());
create policy documents_files_insert on storage.objects for insert to authenticated with check (bucket_id = 'documents' and public.is_admin());
create policy documents_files_delete on storage.objects for delete to authenticated using (bucket_id = 'documents' and public.is_admin());

-- ========== DOSSIERS ==========
create sequence if not exists public.dossier_num_seq start 1;

create table if not exists public.dossiers (
  id uuid primary key default gen_random_uuid(),
  numero text not null unique default ('D-' || to_char(now(),'YY') || '-' || lpad(nextval('public.dossier_num_seq')::text, 4, '0')),
  statut text not null default 'Nouveau' check (statut in
    ('Nouveau','Garantie vérifiée','Accord assureur','Planifié','En cours','Posé','Facturé','Payé','Clos')),
  statut_change_at timestamptz not null default now(),
  technicien_id uuid references public.profiles(id),
  created_by uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- véhicule
  plaque text not null,
  vin text check (vin is null or vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  marque text, modele text, annee int, finition text,
  equipements jsonb not null default
    '{"camera_adas":"verifier","capteur_pluie":"verifier","chauffant":"verifier","hud":"verifier","acoustique":"verifier","athermique":"verifier"}',

  -- client
  client_nom text, client_telephone text, client_email text, client_adresse text,

  -- assurance
  assureur text, n_contrat text, n_sinistre text,
  date_sinistre date, date_declaration date, franchise numeric(10,2),

  -- intervention
  date_intervention date, creneau text,
  ref_pare_brise text, calibrage_requis boolean not null default false,
  calibreur_id uuid references public.contacts(id) on delete set null,

  -- montants (TTC)
  montant_pb_pose numeric(10,2), montant_calibrage numeric(10,2),
  franchise_offerte boolean not null default false, total_assureur numeric(10,2)
);
create index if not exists dossiers_plaque_idx on public.dossiers (plaque);
create index if not exists dossiers_statut_idx on public.dossiers (statut);
create index if not exists dossiers_tech_idx on public.dossiers (technicien_id);

create or replace function public.dossiers_touch() returns trigger language plpgsql as
$$ begin
  new.updated_at := now();
  if tg_op = 'UPDATE' and new.statut is distinct from old.statut then new.statut_change_at := now(); end if;
  return new;
end $$;
drop trigger if exists dossiers_touch on public.dossiers;
create trigger dossiers_touch before insert or update on public.dossiers for each row execute function public.dossiers_touch();

alter table public.dossiers enable row level security;
drop policy if exists dossiers_admin on public.dossiers;
drop policy if exists dossiers_tech_select on public.dossiers;
drop policy if exists dossiers_tech_insert on public.dossiers;
drop policy if exists dossiers_tech_update on public.dossiers;
create policy dossiers_admin on public.dossiers for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy dossiers_tech_select on public.dossiers for select to authenticated using (technicien_id = auth.uid());
create policy dossiers_tech_insert on public.dossiers for insert to authenticated with check (technicien_id = auth.uid());
create policy dossiers_tech_update on public.dossiers for update to authenticated using (technicien_id = auth.uid()) with check (technicien_id = auth.uid());
-- aucune policy DELETE pour technicien

-- ========== JOURNAL D'AUDIT (append-only) ==========
create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  dossier_id uuid references public.dossiers(id) on delete set null,
  user_id uuid default auth.uid(),
  action text not null,
  details jsonb,
  lat double precision, lng double precision, accuracy real,
  created_at timestamptz not null default now()
);
create index if not exists audit_dossier_idx on public.audit_log (dossier_id, created_at desc);
alter table public.audit_log enable row level security;
drop policy if exists audit_select on public.audit_log;
drop policy if exists audit_insert on public.audit_log;
create policy audit_select on public.audit_log for select to authenticated
  using (public.is_admin() or exists (select 1 from public.dossiers d where d.id = dossier_id and d.technicien_id = auth.uid()));
create policy audit_insert on public.audit_log for insert to authenticated
  with check (user_id = auth.uid() and (public.is_admin() or exists (select 1 from public.dossiers d where d.id = dossier_id and d.technicien_id = auth.uid())));

create or replace function public.audit_immutable() returns trigger language plpgsql as
$$ begin raise exception 'audit_log est en lecture seule'; end $$;
drop trigger if exists audit_no_change on public.audit_log;
create trigger audit_no_change before update or delete on public.audit_log for each row execute function public.audit_immutable();

-- Trace automatique création / changement de statut / modification
create or replace function public.dossiers_audit() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if tg_op = 'INSERT' then
    insert into audit_log (dossier_id, user_id, action, details) values (new.id, auth.uid(), 'creation', jsonb_build_object('numero', new.numero, 'plaque', new.plaque));
  elsif new.statut is distinct from old.statut then
    insert into audit_log (dossier_id, user_id, action, details) values (new.id, auth.uid(), 'statut', jsonb_build_object('de', old.statut, 'vers', new.statut));
  else
    insert into audit_log (dossier_id, user_id, action, details) values (new.id, auth.uid(), 'modification', null);
  end if;
  return new;
end $$;
drop trigger if exists dossiers_audit on public.dossiers;
create trigger dossiers_audit after insert or update on public.dossiers for each row execute function public.dossiers_audit();
