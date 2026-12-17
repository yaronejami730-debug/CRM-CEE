-- Étape 4 : documents PDF, signatures, pièces jointes, réglages société. Rejouable.
alter table public.dossiers add column if not exists montant_vitrage numeric(10,2);
alter table public.dossiers add column if not exists montant_pose numeric(10,2);
alter table public.dossiers add column if not exists montant_accessoires numeric(10,2);

-- Réglages (mentions légales société, modèles de cession / ordre)
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
alter table public.app_settings enable row level security;
drop policy if exists settings_select on public.app_settings;
drop policy if exists settings_admin on public.app_settings;
create policy settings_select on public.app_settings for select to authenticated using (true);
create policy settings_admin on public.app_settings for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Compteurs (numérotation continue des factures, sans trou : verrou de ligne, pas de séquence)
create table if not exists public.doc_counters (name text primary key, last int not null default 0);
alter table public.doc_counters enable row level security; -- aucune policy : accès via fonction uniquement

create table if not exists public.dossier_documents (
  id uuid primary key default gen_random_uuid(),
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  kind text not null check (kind in ('cession','ordre','devis','facture','attestation_garantie','accord','preuve_notif','rapport_calibrage','echange','autre')),
  label text not null,
  path text not null,
  sha256 text,
  mime text not null default 'application/pdf',
  size bigint,
  signed boolean not null default false,
  signer_name text,
  signed_at timestamptz,
  numero text unique,
  lat double precision, lng double precision, accuracy real,
  created_by uuid default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists ddocs_dossier_idx on public.dossier_documents (dossier_id, created_at);
create unique index if not exists ddocs_one_invoice on public.dossier_documents (dossier_id) where kind = 'facture';
alter table public.dossier_documents enable row level security;
drop policy if exists ddocs_select on public.dossier_documents;
drop policy if exists ddocs_insert on public.dossier_documents;
drop policy if exists ddocs_admin_delete on public.dossier_documents;
create policy ddocs_select on public.dossier_documents for select to authenticated using (public.can_access_dossier(dossier_id));
create policy ddocs_insert on public.dossier_documents for insert to authenticated
  with check (created_by = auth.uid() and kind <> 'facture' and public.can_access_dossier(dossier_id));
create policy ddocs_admin_delete on public.dossier_documents for delete to authenticated using (public.is_admin());

create or replace function public.ddocs_audit() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if tg_op = 'INSERT' then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.dossier_id, new.created_by, case when new.signed then 'signature' else 'document' end,
            jsonb_build_object('type', new.kind, 'fichier', new.label, 'signataire', new.signer_name), new.lat, new.lng, new.accuracy);
  else
    insert into audit_log (dossier_id, user_id, action, details)
    values (old.dossier_id, auth.uid(), 'document_supprime', jsonb_build_object('type', old.kind, 'fichier', old.label));
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists ddocs_audit on public.dossier_documents;
create trigger ddocs_audit after insert or delete on public.dossier_documents for each row execute function public.ddocs_audit();

-- Facture : numéro unique et continu (F-AAAA-0001), idempotent par dossier
create or replace function public.issue_invoice(p_dossier uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare d public.dossier_documents; yr text; n int; num text; did uuid;
begin
  if not public.can_access_dossier(p_dossier) then raise exception 'accès refusé'; end if;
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
    values (did, p_dossier, 'facture', 'Facture ' || num, p_dossier::text || '/' || did::text || '.pdf', num);
  return jsonb_build_object('id', did, 'numero', num, 'path', p_dossier::text || '/' || did::text || '.pdf', 'finalized', false);
end $$;

create or replace function public.finalize_invoice(p_id uuid, p_sha text, p_size bigint) returns void
language plpgsql security definer set search_path = public as
$$ begin
  update public.dossier_documents set sha256 = p_sha, size = p_size
   where id = p_id and kind = 'facture' and sha256 is null and public.can_access_dossier(dossier_id);
end $$;

-- Storage privé
insert into storage.buckets (id, name, public) values ('dossier-docs', 'dossier-docs', false) on conflict (id) do nothing;
drop policy if exists ddocs_files_select on storage.objects;
drop policy if exists ddocs_files_insert on storage.objects;
drop policy if exists ddocs_files_delete on storage.objects;
create policy ddocs_files_select on storage.objects for select to authenticated
  using (bucket_id = 'dossier-docs' and public.can_access_dossier(((storage.foldername(name))[1])::uuid));
create policy ddocs_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'dossier-docs' and public.can_access_dossier(((storage.foldername(name))[1])::uuid));
create policy ddocs_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'dossier-docs' and public.is_admin());
