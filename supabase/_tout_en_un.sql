-- ===== 01_fondations_dossiers.sql =====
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

-- ===== 02_photos.sql =====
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

-- ===== 03_checklist.sql =====
-- Étape 3 : checklist pilotée par configuration. Rejouable.
create table if not exists public.checklist_templates (
  id bigint generated always as identity primary key,
  name text not null default 'Modèle',
  config jsonb not null,
  active boolean not null default false,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create unique index if not exists checklist_one_active on public.checklist_templates (active) where active;
alter table public.checklist_templates enable row level security;
drop policy if exists tpl_select on public.checklist_templates;
drop policy if exists tpl_admin on public.checklist_templates;
create policy tpl_select on public.checklist_templates for select to authenticated using (true);
create policy tpl_admin on public.checklist_templates for all to authenticated using (public.is_admin()) with check (public.is_admin());

create table if not exists public.checklist_items (
  id bigint generated always as identity primary key,
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  step_key text not null,
  step_label text not null,
  done boolean not null default false,
  value jsonb,
  note text,
  done_by uuid default auth.uid() references auth.users(id),
  done_at timestamptz not null default now(),
  lat double precision, lng double precision, accuracy real,
  unique (dossier_id, step_key)
);
alter table public.checklist_items enable row level security;
drop policy if exists items_select on public.checklist_items;
drop policy if exists items_insert on public.checklist_items;
drop policy if exists items_update on public.checklist_items;
create policy items_select on public.checklist_items for select to authenticated using (public.can_access_dossier(dossier_id));
create policy items_insert on public.checklist_items for insert to authenticated with check (done_by = auth.uid() and public.can_access_dossier(dossier_id));
create policy items_update on public.checklist_items for update to authenticated using (public.can_access_dossier(dossier_id)) with check (done_by = auth.uid() and public.can_access_dossier(dossier_id));
-- pas de DELETE (sauf cascade)

create or replace function public.items_audit() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
  values (new.dossier_id, new.done_by, case when new.done then 'etape_validee' else 'etape_annulee' end,
          jsonb_build_object('etape', new.step_label), new.lat, new.lng, new.accuracy);
  return new;
end $$;
drop trigger if exists items_audit on public.checklist_items;
create trigger items_audit after insert or update on public.checklist_items for each row execute function public.items_audit();

-- Modèle par défaut (généré depuis src/checklist/default.json)
insert into public.checklist_templates (name, config, active)
select 'Modèle par défaut', $cfg${"phases": [{"key": "p1", "title": "1 · Avant le rendez-vous", "steps": [{"key": "p1_garantie", "label": "Garantie bris de glace vérifiée (attestation jointe)", "type": "file", "required": true}, {"key": "p1_franchise", "label": "Franchise renseignée", "type": "input", "autoField": "franchise", "required": true}, {"key": "p1_declare", "label": "Sinistre déclaré à l'assureur", "type": "check", "autoField": "date_declaration", "required": true, "alert": "declaration_tardive"}, {"key": "p1_ref", "label": "Référence du pare-brise identifiée par le VIN", "type": "input", "autoField": "ref_pare_brise"}, {"key": "p1_commande", "label": "Pare-brise commandé", "type": "check"}, {"key": "p1_controle", "label": "Pare-brise contrôlé à réception (référence, aucun éclat, sérigraphie conforme)", "type": "check"}, {"key": "p1_calibrage_resa", "label": "Calibrage réservé chez le sous-traitant", "type": "check", "when": "camera"}, {"key": "p1_accord", "label": "Accord de prise en charge obtenu (fichier ou note)", "type": "file", "noteOk": true, "required": true}]}, {"key": "p2", "title": "2 · Arrivée chez le client", "steps": [{"key": "p2_cession", "label": "Cession de créance signée", "type": "sign", "required": true}, {"key": "p2_ordre", "label": "Ordre de réparation signé", "type": "sign", "required": true}, {"key": "p2_devis", "label": "Devis ventilé signé", "type": "sign", "required": true}, {"key": "p2_docs", "label": "Carte grise et attestation photographiées", "type": "photo", "photoKeys": ["doc_carte_grise", "doc_attestation"]}, {"key": "p2_photos_avant", "label": "Photos AVANT", "type": "photo", "photoGroup": "Avant", "required": true}, {"key": "p2_conditions", "label": "Conditions de pose vérifiées (température, pluie, abri)", "type": "check"}, {"key": "p2_housses", "label": "Housses de protection posées", "type": "check"}]}, {"key": "p3", "title": "3 · Pendant l'intervention", "steps": [{"key": "p3_accessoires", "label": "Accessoires déposés", "type": "check"}, {"key": "p3_depose", "label": "Ancien pare-brise découpé et déposé", "type": "check"}, {"key": "p3_feuillure", "label": "Photo feuillure à nu", "type": "photo", "photoKeys": ["pe_feuillure"], "required": true}, {"key": "p3_arasage", "label": "Ancien cordon arasé, rayures traitées au primaire", "type": "check"}, {"key": "p3_nettoyage", "label": "Nouveau pare-brise nettoyé, activé et primairisé", "type": "check"}, {"key": "p3_etiquette", "label": "Photo étiquette du nouveau pare-brise", "type": "photo", "photoKeys": ["pe_etiquette"], "required": true}, {"key": "p3_cordon", "label": "Photo cordon de colle", "type": "photo", "photoKeys": ["pe_cordon"], "required": true}, {"key": "p3_pose", "label": "Pare-brise posé et centré, accessoires remontés, ruban de maintien", "type": "check"}]}, {"key": "p4", "title": "4 · Après l'intervention", "steps": [{"key": "p4_photos_apres", "label": "Photos APRÈS", "type": "photo", "photoGroup": "Après", "required": true}, {"key": "p4_tests", "label": "Tests fonctionnels : essuie-glaces, lave-glace, capteurs, dégivrage", "type": "check"}, {"key": "p4_calibrage", "label": "Calibrage réalisé + rapport joint", "type": "file", "photoKeys": ["ap_calibrage"], "when": "camera", "required": true, "afterTech": true}, {"key": "p4_habitacle", "label": "Habitacle aspiré, consignes données au client (délai avant de rouler, pas de lavage haute pression, ruban à retirer)", "type": "check"}, {"key": "p4_recyclage", "label": "Ancien pare-brise récupéré pour recyclage", "type": "check"}]}, {"key": "p5", "title": "5 · Dossier et paiement", "steps": [{"key": "p5_notif", "label": "Cession de créance notifiée à l'assureur (preuve d'envoi jointe)", "type": "file", "required": true}, {"key": "p5_facture", "label": "Facture envoyée à l'assureur", "type": "check", "required": true}, {"key": "p5_transmis", "label": "Dossier complet transmis", "type": "check"}, {"key": "p5_relances", "label": "Relances automatiques à J+15 et J+30 sans paiement", "type": "info"}, {"key": "p5_paiement", "label": "Paiement reçu (montant, date)", "type": "input", "input": "payment", "required": true}]}], "statusRules": [{"statut": "Garantie vérifiée", "steps": ["p1_garantie"]}, {"statut": "Accord assureur", "steps": ["p1_garantie", "p1_accord"]}, {"statut": "Planifié", "steps": ["p1_accord"], "fields": ["date_intervention"]}, {"statut": "En cours", "phases": ["p1", "p2"]}, {"statut": "Posé", "phases": ["p3"], "steps": ["p4_photos_apres"]}, {"statut": "Facturé", "steps": ["p5_facture"]}, {"statut": "Payé", "steps": ["p5_paiement"]}, {"statut": "Clos", "steps": ["p5_paiement", "p5_transmis"]}]}$cfg$::jsonb, true
where not exists (select 1 from public.checklist_templates);

-- ===== 04_documents.sql =====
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

-- ===== 06_export.sql =====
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

-- ===== 07_securite.sql =====
-- Étape 7 : rôles, sécurité, journal d'audit durci, RGPD. Rejouable. À lancer après 06_export.sql.

-- ========== COMPTES : activation / désactivation ==========
alter table public.profiles add column if not exists active boolean not null default true;

create or replace function public.is_active() returns boolean
language sql stable security definer set search_path = public as
$$ select coalesce((select active from public.profiles where id = auth.uid()), false) $$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin' and active) $$;

create or replace function public.can_access_dossier(did uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select public.is_admin() or (public.is_active() and exists (select 1 from public.dossiers d where d.id = did and d.technicien_id = auth.uid())) $$;

-- Un technicien désactivé ne voit plus rien
drop policy if exists dossiers_tech_select on public.dossiers;
drop policy if exists dossiers_tech_insert on public.dossiers;
drop policy if exists dossiers_tech_update on public.dossiers;
create policy dossiers_tech_select on public.dossiers for select to authenticated using (technicien_id = auth.uid() and public.is_active());
create policy dossiers_tech_insert on public.dossiers for insert to authenticated with check (technicien_id = auth.uid() and public.is_active());
create policy dossiers_tech_update on public.dossiers for update to authenticated using (technicien_id = auth.uid() and public.is_active()) with check (technicien_id = auth.uid() and public.is_active());

-- On ne peut pas retirer le dernier admin actif
create or replace function public.profiles_keep_admin() returns trigger language plpgsql as
$$ begin
  if old.role = 'admin' and old.active and (tg_op = 'DELETE' or new.role <> 'admin' or not new.active)
     and not exists (select 1 from public.profiles where role = 'admin' and active and id <> old.id) then
    raise exception 'Impossible de retirer le dernier administrateur actif';
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists profiles_keep_admin on public.profiles;
create trigger profiles_keep_admin before update or delete on public.profiles for each row execute function public.profiles_keep_admin();

-- ========== DOSSIERS : garde-fous ==========
alter table public.dossiers add column if not exists geo_lat double precision;
alter table public.dossiers add column if not exists geo_lng double precision;
alter table public.dossiers add column if not exists geo_acc real;

create or replace function public.dossiers_guard() returns trigger language plpgsql as
$$ begin
  if new.numero is distinct from old.numero then raise exception 'Le numéro de dossier est immuable'; end if;
  if new.created_by is distinct from old.created_by then raise exception 'Créateur immuable'; end if;
  if new.statut is distinct from old.statut and not public.is_admin()
     and coalesce(current_setting('app.status_rpc', true), '') <> '1' then
    raise exception 'Changement de statut réservé à l''administrateur';
  end if;
  return new;
end $$;
drop trigger if exists dossiers_guard on public.dossiers;
create trigger dossiers_guard before update on public.dossiers for each row execute function public.dossiers_guard();

-- Avance automatique du statut (jamais en arrière). Le technicien ne dépasse pas « Posé ».
create or replace function public.advance_status(p_dossier uuid, p_target text, p_lat double precision default null, p_lng double precision default null, p_acc real default null)
returns text language plpgsql security definer set search_path = public as
$$ declare
  ord text[] := array['Nouveau','Garantie vérifiée','Accord assureur','Planifié','En cours','Posé','Facturé','Payé','Clos'];
  cur text; ci int; ti int;
begin
  if not public.can_access_dossier(p_dossier) then raise exception 'accès refusé'; end if;
  select statut into cur from public.dossiers where id = p_dossier;
  ci := array_position(ord, cur); ti := array_position(ord, p_target);
  if ti is null then raise exception 'statut inconnu'; end if;
  if ti <= ci then return cur; end if;
  if not public.is_admin() and ti > array_position(ord, 'Posé') then raise exception 'Statut réservé à l''administrateur'; end if;
  perform set_config('app.status_rpc', '1', true);
  update public.dossiers set statut = p_target, geo_lat = p_lat, geo_lng = p_lng, geo_acc = p_acc where id = p_dossier;
  return p_target;
end $$;

-- ========== AUDIT : durci, avec GPS, sans données personnelles ==========
-- Les lignes d'audit survivent à la suppression du dossier (pas de clé étrangère).
alter table public.audit_log drop constraint if exists audit_log_dossier_id_fkey;
drop policy if exists audit_insert on public.audit_log; -- l'écriture se fait uniquement par triggers
revoke update, delete, truncate on public.audit_log from authenticated, anon;

create or replace function public.audit_no_truncate() returns trigger language plpgsql as
$$ begin raise exception 'audit_log est en lecture seule'; end $$;
drop trigger if exists audit_no_truncate on public.audit_log;
create trigger audit_no_truncate before truncate on public.audit_log for each statement execute function public.audit_no_truncate();

create or replace function public.dossiers_audit() returns trigger
language plpgsql security definer set search_path = public as
$$ declare changed text[];
begin
  if tg_op = 'INSERT' then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'creation', jsonb_build_object('numero', new.numero), new.geo_lat, new.geo_lng, new.geo_acc);
    return new;
  elsif tg_op = 'DELETE' then
    insert into audit_log (dossier_id, user_id, action, details)
    values (old.id, auth.uid(), 'dossier_supprime', jsonb_build_object('numero', old.numero));
    return old;
  end if;
  if new.statut is distinct from old.statut then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'statut', jsonb_build_object('de', old.statut, 'vers', new.statut), new.geo_lat, new.geo_lng, new.geo_acc);
  else
    select array_agg(n.key order by n.key) into changed
      from jsonb_each(to_jsonb(new)) n join jsonb_each(to_jsonb(old)) o using (key)
     where n.value is distinct from o.value and n.key not in ('updated_at', 'statut_change_at', 'geo_lat', 'geo_lng', 'geo_acc');
    if changed is not null then
      insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
      values (new.id, auth.uid(), 'modification', jsonb_build_object('champs', to_jsonb(changed)), new.geo_lat, new.geo_lng, new.geo_acc);
    end if;
  end if;
  return new;
end $$;
drop trigger if exists dossiers_audit on public.dossiers;
create trigger dossiers_audit after insert or update or delete on public.dossiers for each row execute function public.dossiers_audit();

-- ========== DROITS D'EXÉCUTION : jamais pour anon ==========
revoke execute on function public.is_admin(), public.is_active(), public.can_access_dossier(uuid),
  public.advance_status(uuid, text, double precision, double precision, real),
  public.issue_invoice(uuid), public.finalize_invoice(uuid, text, bigint) from public, anon;
grant execute on function public.is_admin(), public.is_active(), public.can_access_dossier(uuid),
  public.advance_status(uuid, text, double precision, double precision, real),
  public.issue_invoice(uuid), public.finalize_invoice(uuid, text, bigint) to authenticated;

-- ===== 08_envoi.sql =====
-- Étape 8 bis : flux « envoyer au technicien » → « intervention terminée » → « envoyer au calibreur ». Rejouable.
-- À lancer après 07_securite.sql.
alter table public.dossiers add column if not exists sent_to_tech_at timestamptz;
alter table public.dossiers add column if not exists tech_seen_at timestamptz;
alter table public.dossiers add column if not exists tech_done_at timestamptz;
alter table public.dossiers add column if not exists sent_to_calibreur_at timestamptz;

alter table public.dossier_exports add column if not exists kind text not null default 'assureur';
alter table public.dossier_exports drop constraint if exists dossier_exports_kind_check;
alter table public.dossier_exports add constraint dossier_exports_kind_check check (kind in ('assureur', 'calibreur'));

-- Le dossier calibreur (partagé à un tiers) est réservé à l'admin
drop policy if exists exports_insert on public.dossier_exports;
create policy exports_insert on public.dossier_exports for insert to authenticated
  with check (created_by = auth.uid() and public.can_access_dossier(dossier_id) and (kind = 'assureur' or public.is_admin()));

-- Garde-fous : seul l'admin envoie (technicien / calibreur)
create or replace function public.dossiers_guard() returns trigger language plpgsql as
$$ begin
  if new.numero is distinct from old.numero then raise exception 'Le numéro de dossier est immuable'; end if;
  if new.created_by is distinct from old.created_by then raise exception 'Créateur immuable'; end if;
  if new.statut is distinct from old.statut and not public.is_admin()
     and coalesce(current_setting('app.status_rpc', true), '') <> '1' then
    raise exception 'Changement de statut réservé à l''administrateur';
  end if;
  if (new.sent_to_tech_at is distinct from old.sent_to_tech_at or new.sent_to_calibreur_at is distinct from old.sent_to_calibreur_at)
     and not public.is_admin() then
    raise exception 'Envoi réservé à l''administrateur';
  end if;
  return new;
end $$;

-- Audit : évènements du flux, sans bruit (l'ouverture par le technicien n'est plus une « modification »)
create or replace function public.dossiers_audit() returns trigger
language plpgsql security definer set search_path = public as
$$ declare changed text[];
begin
  if tg_op = 'INSERT' then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'creation', jsonb_build_object('numero', new.numero), new.geo_lat, new.geo_lng, new.geo_acc);
    return new;
  elsif tg_op = 'DELETE' then
    insert into audit_log (dossier_id, user_id, action, details)
    values (old.id, auth.uid(), 'dossier_supprime', jsonb_build_object('numero', old.numero));
    return old;
  end if;

  if new.statut is distinct from old.statut then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'statut', jsonb_build_object('de', old.statut, 'vers', new.statut), new.geo_lat, new.geo_lng, new.geo_acc);
  end if;

  select array_agg(n.key order by n.key) into changed
    from jsonb_each(to_jsonb(new)) n join jsonb_each(to_jsonb(old)) o using (key)
   where n.value is distinct from o.value
     and n.key not in ('updated_at', 'statut_change_at', 'geo_lat', 'geo_lng', 'geo_acc', 'statut',
                       'sent_to_tech_at', 'tech_seen_at', 'tech_done_at', 'sent_to_calibreur_at');
  if changed is not null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'modification', jsonb_build_object('champs', to_jsonb(changed)), new.geo_lat, new.geo_lng, new.geo_acc);
  end if;

  if new.sent_to_tech_at is distinct from old.sent_to_tech_at and new.sent_to_tech_at is not null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'envoi_technicien', jsonb_build_object('technicien', (select nom from public.profiles where id = new.technicien_id)), new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  if new.tech_seen_at is distinct from old.tech_seen_at and old.tech_seen_at is null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'ouverture_technicien', null, new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  if new.tech_done_at is distinct from old.tech_done_at then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), case when new.tech_done_at is not null then 'intervention_terminee' else 'intervention_rouverte' end, null, new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  if new.sent_to_calibreur_at is distinct from old.sent_to_calibreur_at and new.sent_to_calibreur_at is not null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'envoi_calibreur', null, new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  return new;
end $$;

-- ===== 09_calibreur.sql =====
-- Étape 8 ter : rôle « calibreur » (sous-traitant avec compte, accès limité). Rejouable. À lancer après 08_envoi.sql.
-- Le calibreur voit UNIQUEMENT les dossiers qui lui sont envoyés (dossiers.calibreur_id = son contact lié,
-- et envoi fait). Il ne lit jamais la table dossiers (montants, assurance) : il passe par calibreur_dossiers().

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('admin', 'technicien', 'calibreur'));

create or replace function public.can_calibrate(did uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select exists (
     select 1 from public.dossiers d join public.profiles p on p.id = auth.uid()
      where d.id = did and p.role = 'calibreur' and p.active
        and p.contact_id is not null and d.calibreur_id = p.contact_id and d.sent_to_calibreur_at is not null) $$;

-- Liste limitée : véhicule, équipements, pare-brise, intervention, contact sur place. Rien de financier ni d'assurance.
create or replace function public.calibreur_dossiers() returns jsonb
language sql stable security definer set search_path = public as
$$ select coalesce(jsonb_agg(jsonb_build_object(
     'id', d.id, 'numero', d.numero, 'plaque', d.plaque, 'vin', d.vin, 'marque', d.marque, 'modele', d.modele, 'annee', d.annee,
     'finition', d.finition, 'equipements', d.equipements, 'ref_pare_brise', d.ref_pare_brise,
     'date_intervention', d.date_intervention, 'creneau', d.creneau,
     'client_nom', d.client_nom, 'client_telephone', d.client_telephone, 'client_adresse', d.client_adresse,
     'sent_to_calibreur_at', d.sent_to_calibreur_at, 'tech_done_at', d.tech_done_at,
     'rapport_recu', exists (select 1 from public.dossier_documents x where x.dossier_id = d.id and x.kind = 'rapport_calibrage')
   ) order by d.sent_to_calibreur_at desc), '[]'::jsonb)
   from public.dossiers d where public.can_calibrate(d.id) $$;

-- Photos : lecture pour le calibreur du dossier
drop policy if exists photos_select on public.photos;
create policy photos_select on public.photos for select to authenticated
  using (public.can_access_dossier(dossier_id) or public.can_calibrate(dossier_id));
drop policy if exists photos_files_select on storage.objects;
create policy photos_files_select on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (public.can_access_dossier(((storage.foldername(name))[1])::uuid) or public.can_calibrate(((storage.foldername(name))[1])::uuid)));

-- Rapport de calibrage : dépôt et lecture de SES rapports seulement
drop policy if exists ddocs_calibreur_insert on public.dossier_documents;
drop policy if exists ddocs_calibreur_select on public.dossier_documents;
create policy ddocs_calibreur_insert on public.dossier_documents for insert to authenticated
  with check (created_by = auth.uid() and kind = 'rapport_calibrage' and public.can_calibrate(dossier_id));
create policy ddocs_calibreur_select on public.dossier_documents for select to authenticated
  using (kind = 'rapport_calibrage' and public.can_calibrate(dossier_id));
drop policy if exists ddocs_files_select on storage.objects;
drop policy if exists ddocs_files_insert on storage.objects;
-- Lecture stockage : le calibreur ne voit QUE les fichiers de rapports de calibrage (pas la cession, la facture, etc.)
create policy ddocs_files_select on storage.objects for select to authenticated
  using (bucket_id = 'dossier-docs' and (
    public.can_access_dossier(((storage.foldername(name))[1])::uuid)
    or (public.can_calibrate(((storage.foldername(name))[1])::uuid)
        and exists (select 1 from public.dossier_documents x where x.path = name and x.kind = 'rapport_calibrage'))));
create policy ddocs_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'dossier-docs' and (public.can_access_dossier(((storage.foldername(name))[1])::uuid) or public.can_calibrate(((storage.foldername(name))[1])::uuid)));
-- Dépôt : le fichier est envoyé avant sa ligne ; il reste illisible pour le calibreur tant que la ligne « rapport_calibrage » n'existe pas.

-- Le calibreur ne voit que son propre profil (pas les noms ni les rôles de l'équipe)
create or replace function public.is_calibreur() returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.profiles where id = auth.uid() and role = 'calibreur') $$;
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated using (not public.is_calibreur() or id = auth.uid());

revoke execute on function public.is_calibreur() from public, anon;
grant execute on function public.is_calibreur() to authenticated;
revoke execute on function public.can_calibrate(uuid), public.calibreur_dossiers() from public, anon;
grant execute on function public.can_calibrate(uuid), public.calibreur_dossiers() to authenticated;

-- ===== 10_droits.sql =====
-- Étape 10 : resserrage des droits après revue. Rejouable. À lancer après 09_calibreur.sql.

-- 1) La facture est un acte de l'administrateur (numérotation continue, pièce comptable)
create or replace function public.issue_invoice(p_dossier uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare d public.dossier_documents; yr text; n int; num text; did uuid;
begin
  if not public.is_admin() then raise exception 'Facturation réservée à l''administrateur'; end if;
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
    values (did, p_dossier, 'facture', 'Facture ' || num, p_dossier::text || '/' || did::text || '/facture.pdf', num);
  return jsonb_build_object('id', did, 'numero', num, 'path', p_dossier::text || '/' || did::text || '/facture.pdf', 'finalized', false);
end $$;

create or replace function public.finalize_invoice(p_id uuid, p_sha text, p_size bigint) returns void
language plpgsql security definer set search_path = public as
$$ begin
  if not public.is_admin() then raise exception 'Facturation réservée à l''administrateur'; end if;
  update public.dossier_documents set sha256 = p_sha, size = p_size where id = p_id and kind = 'facture' and sha256 is null;
end $$;

-- 2) Une facture émise ne se supprime pas (sinon trou dans la numérotation) : correction par avoir
drop policy if exists ddocs_admin_delete on public.dossier_documents;
create policy ddocs_admin_delete on public.dossier_documents for delete to authenticated
  using (public.is_admin() and kind <> 'facture');

-- 3) Le calibreur ne voit jamais les photos de documents personnels (carte grise, attestation d'assurance)
drop policy if exists photos_select on public.photos;
create policy photos_select on public.photos for select to authenticated
  using (public.can_access_dossier(dossier_id) or (public.can_calibrate(dossier_id) and step_key not like 'doc\_%'));

drop policy if exists photos_files_select on storage.objects;
create policy photos_files_select on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (
    public.can_access_dossier(((storage.foldername(name))[1])::uuid)
    or (public.can_calibrate(((storage.foldername(name))[1])::uuid)
        and exists (select 1 from public.photos p
                     where p.dossier_id = ((storage.foldername(name))[1])::uuid
                       and (p.path_original = name or p.path_stamped = name) and p.step_key not like 'doc\_%'))));

-- ===== 11_recentrage.sql =====
-- Étape 11 : recentrage produit. Rejouable. À lancer après 10_droits.sql.
--  * Le technicien ne modifie rien (ni infos, ni création de dossier) : il ajoute des photos, répond à la checklist, signe/joint des documents.
--  * Le calibreur ne connaît que le véhicule ; il répond « calibré » / « non calibré ».
--  * Devis et facturation : hors application (fonctions conservées mais réservées à l'admin, désactivées côté interface).

-- ===== Résultat du calibrage =====
alter table public.dossiers add column if not exists calibration_status text;
alter table public.dossiers add column if not exists calibration_note text;
alter table public.dossiers add column if not exists calibration_at timestamptz;
alter table public.dossiers add column if not exists calibration_by uuid references auth.users(id);
alter table public.dossiers drop constraint if exists dossiers_calibration_status_check;
alter table public.dossiers add constraint dossiers_calibration_status_check check (calibration_status is null or calibration_status in ('calibre', 'non_calibre'));

-- ===== Le technicien ne crée pas de dossier =====
drop policy if exists dossiers_tech_insert on public.dossiers;

-- ===== Garde-fou : colonnes modifiables par un non-admin =====
create or replace function public.dossiers_guard() returns trigger language plpgsql as
$$ declare changed text[];
begin
  if new.numero is distinct from old.numero then raise exception 'Le numéro de dossier est immuable'; end if;
  if new.created_by is distinct from old.created_by then raise exception 'Créateur immuable'; end if;
  if public.is_admin() then return new; end if;

  select array_agg(n.key) into changed
    from jsonb_each(to_jsonb(new)) n join jsonb_each(to_jsonb(old)) o using (key)
   where n.value is distinct from o.value;
  if changed is null then return new; end if;

  -- seules colonnes qu'un technicien peut toucher : accusé d'ouverture, fin d'intervention, position GPS de l'action, horodatages techniques
  changed := array(select c from unnest(changed) c
                    where c not in ('tech_seen_at', 'tech_done_at', 'geo_lat', 'geo_lng', 'geo_acc', 'updated_at', 'statut_change_at'));
  if 'statut' = any(changed) then
    if coalesce(current_setting('app.status_rpc', true), '') <> '1' then raise exception 'Changement de statut réservé à l''administrateur'; end if;
    changed := array_remove(changed, 'statut');
  end if;
  if array_length(changed, 1) is not null then
    if changed && array['calibration_status', 'calibration_note', 'calibration_at', 'calibration_by'] and coalesce(current_setting('app.cal_rpc', true), '') = '1' then
      changed := array(select c from unnest(changed) c where c not like 'calibration\_%');
    end if;
  end if;
  if array_length(changed, 1) is not null then
    raise exception 'Modification réservée à l''administrateur (champs : %)', array_to_string(changed, ', ');
  end if;
  return new;
end $$;

-- ===== Le calibreur répond « calibré » / « non calibré » =====
create or replace function public.set_calibration(p_dossier uuid, p_result text, p_note text default null,
  p_lat double precision default null, p_lng double precision default null, p_acc real default null)
returns void language plpgsql security definer set search_path = public as
$$ begin
  if not (public.can_calibrate(p_dossier) or public.is_admin()) then raise exception 'accès refusé'; end if;
  if p_result not in ('calibre', 'non_calibre') then raise exception 'résultat invalide'; end if;
  if p_result = 'non_calibre' and coalesce(btrim(p_note), '') = '' then raise exception 'Un motif est obligatoire quand le calibrage n''est pas réalisé'; end if;
  perform set_config('app.cal_rpc', '1', true);
  update public.dossiers set calibration_status = p_result, calibration_note = nullif(btrim(p_note), ''), calibration_at = now(), calibration_by = auth.uid(),
         geo_lat = p_lat, geo_lng = p_lng, geo_acc = p_acc where id = p_dossier;
end $$;

-- ===== Ce que voit le calibreur : le véhicule, rien d'autre (ni client, ni adresse, ni assurance, ni montants, ni dates) =====
create or replace function public.calibreur_dossiers() returns jsonb
language sql stable security definer set search_path = public as
$$ select coalesce(jsonb_agg(jsonb_build_object(
     'id', d.id, 'numero', d.numero, 'plaque', d.plaque, 'vin', d.vin, 'marque', d.marque, 'modele', d.modele, 'annee', d.annee,
     'finition', d.finition, 'equipements', d.equipements, 'ref_pare_brise', d.ref_pare_brise,
     'sent_to_calibreur_at', d.sent_to_calibreur_at, 'tech_done_at', d.tech_done_at,
     'calibration_status', d.calibration_status, 'calibration_note', d.calibration_note, 'calibration_at', d.calibration_at,
     'rapport_recu', exists (select 1 from public.dossier_documents x where x.dossier_id = d.id and x.kind = 'rapport_calibrage')
   ) order by d.sent_to_calibreur_at desc), '[]'::jsonb)
   from public.dossiers d where public.can_calibrate(d.id) $$;

-- ===== Photos visibles par le calibreur : uniquement celles utiles au calibrage =====
create or replace function public.calibreur_photo_ok(step text) returns boolean
language sql immutable as
$$ select step = any (array['av_vin', 'av_camera', 'pe_etiquette', 'ap_pose', 'ap_vin', 'ap_calibrage']) $$;

drop policy if exists photos_select on public.photos;
create policy photos_select on public.photos for select to authenticated
  using (public.can_access_dossier(dossier_id) or (public.can_calibrate(dossier_id) and public.calibreur_photo_ok(step_key)));

drop policy if exists photos_files_select on storage.objects;
create policy photos_files_select on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (
    public.can_access_dossier(((storage.foldername(name))[1])::uuid)
    or (public.can_calibrate(((storage.foldername(name))[1])::uuid)
        and exists (select 1 from public.photos p
                     where p.dossier_id = ((storage.foldername(name))[1])::uuid
                       and (p.path_original = name or p.path_stamped = name) and public.calibreur_photo_ok(p.step_key)))));

-- ===== Audit : ajoute le résultat du calibrage =====
create or replace function public.dossiers_audit() returns trigger
language plpgsql security definer set search_path = public as
$$ declare changed text[];
begin
  if tg_op = 'INSERT' then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'creation', jsonb_build_object('numero', new.numero), new.geo_lat, new.geo_lng, new.geo_acc);
    return new;
  elsif tg_op = 'DELETE' then
    insert into audit_log (dossier_id, user_id, action, details)
    values (old.id, auth.uid(), 'dossier_supprime', jsonb_build_object('numero', old.numero));
    return old;
  end if;

  if new.statut is distinct from old.statut then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'statut', jsonb_build_object('de', old.statut, 'vers', new.statut), new.geo_lat, new.geo_lng, new.geo_acc);
  end if;

  select array_agg(n.key order by n.key) into changed
    from jsonb_each(to_jsonb(new)) n join jsonb_each(to_jsonb(old)) o using (key)
   where n.value is distinct from o.value
     and n.key not in ('updated_at', 'statut_change_at', 'geo_lat', 'geo_lng', 'geo_acc', 'statut',
                       'sent_to_tech_at', 'tech_seen_at', 'tech_done_at', 'sent_to_calibreur_at',
                       'calibration_status', 'calibration_note', 'calibration_at', 'calibration_by');
  if changed is not null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'modification', jsonb_build_object('champs', to_jsonb(changed)), new.geo_lat, new.geo_lng, new.geo_acc);
  end if;

  if new.sent_to_tech_at is distinct from old.sent_to_tech_at and new.sent_to_tech_at is not null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'envoi_technicien', jsonb_build_object('technicien', (select nom from public.profiles where id = new.technicien_id)), new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  if new.tech_seen_at is distinct from old.tech_seen_at and old.tech_seen_at is null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'ouverture_technicien', null, new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  if new.tech_done_at is distinct from old.tech_done_at then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), case when new.tech_done_at is not null then 'intervention_terminee' else 'intervention_rouverte' end, null, new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  if new.sent_to_calibreur_at is distinct from old.sent_to_calibreur_at and new.sent_to_calibreur_at is not null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'envoi_calibreur', null, new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  if new.calibration_status is distinct from old.calibration_status and new.calibration_status is not null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'calibrage', jsonb_build_object('resultat', new.calibration_status), new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  return new;
end $$;

revoke execute on function public.set_calibration(uuid, text, text, double precision, double precision, real), public.calibreur_photo_ok(text) from public, anon;
grant execute on function public.set_calibration(uuid, text, text, double precision, double precision, real), public.calibreur_photo_ok(text) to authenticated;

-- ===== 12_modele_checklist.sql =====
-- Étape 12 : nouveau modèle de checklist (sans devis ni facturation, calibrage = réponse du calibreur). Rejouable.
-- L'ancien modèle est conservé (désactivé) : rien n'est perdu.
do $m$
declare nouveau jsonb := $cfg${"phases": [{"key": "p1", "title": "1 · Avant le rendez-vous", "steps": [{"key": "p1_garantie", "label": "Garantie bris de glace vérifiée (attestation jointe)", "type": "file", "required": true}, {"key": "p1_franchise", "label": "Franchise renseignée", "type": "input", "autoField": "franchise", "required": true}, {"key": "p1_declare", "label": "Sinistre déclaré à l'assureur", "type": "check", "autoField": "date_declaration", "required": true, "alert": "declaration_tardive"}, {"key": "p1_ref", "label": "Référence du pare-brise identifiée par le VIN", "type": "input", "autoField": "ref_pare_brise"}, {"key": "p1_commande", "label": "Pare-brise commandé", "type": "check"}, {"key": "p1_controle", "label": "Pare-brise contrôlé à réception (référence, aucun éclat, sérigraphie conforme)", "type": "check"}, {"key": "p1_calibrage_resa", "label": "Calibrage réservé chez le sous-traitant", "type": "check", "when": "camera"}, {"key": "p1_accord", "label": "Accord de prise en charge obtenu (fichier ou note)", "type": "file", "noteOk": true, "required": true}]}, {"key": "p2", "title": "2 · Arrivée chez le client", "steps": [{"key": "p2_cession", "label": "Cession de créance signée", "type": "sign", "required": true}, {"key": "p2_ordre", "label": "Ordre de réparation signé", "type": "sign", "required": true}, {"key": "p2_docs", "label": "Carte grise et attestation photographiées", "type": "photo", "photoKeys": ["doc_carte_grise", "doc_attestation"]}, {"key": "p2_photos_avant", "label": "Photos AVANT", "type": "photo", "photoGroup": "Avant", "required": true}, {"key": "p2_conditions", "label": "Conditions de pose vérifiées (température, pluie, abri)", "type": "check"}, {"key": "p2_housses", "label": "Housses de protection posées", "type": "check"}]}, {"key": "p3", "title": "3 · Pendant l'intervention", "steps": [{"key": "p3_accessoires", "label": "Accessoires déposés", "type": "check"}, {"key": "p3_depose", "label": "Ancien pare-brise découpé et déposé", "type": "check"}, {"key": "p3_feuillure", "label": "Photo feuillure à nu", "type": "photo", "photoKeys": ["pe_feuillure"], "required": true}, {"key": "p3_arasage", "label": "Ancien cordon arasé, rayures traitées au primaire", "type": "check"}, {"key": "p3_nettoyage", "label": "Nouveau pare-brise nettoyé, activé et primairisé", "type": "check"}, {"key": "p3_etiquette", "label": "Photo étiquette du nouveau pare-brise", "type": "photo", "photoKeys": ["pe_etiquette"], "required": true}, {"key": "p3_cordon", "label": "Photo cordon de colle", "type": "photo", "photoKeys": ["pe_cordon"], "required": true}, {"key": "p3_pose", "label": "Pare-brise posé et centré, accessoires remontés, ruban de maintien", "type": "check"}]}, {"key": "p4", "title": "4 · Après l'intervention", "steps": [{"key": "p4_photos_apres", "label": "Photos APRÈS", "type": "photo", "photoGroup": "Après", "required": true}, {"key": "p4_tests", "label": "Tests fonctionnels : essuie-glaces, lave-glace, capteurs, dégivrage", "type": "check"}, {"key": "p4_calibrage", "label": "Calibrage réalisé (réponse du calibreur)", "type": "check", "when": "camera", "required": true, "afterTech": true}, {"key": "p4_habitacle", "label": "Habitacle aspiré, consignes données au client (délai avant de rouler, pas de lavage haute pression, ruban à retirer)", "type": "check"}, {"key": "p4_recyclage", "label": "Ancien pare-brise récupéré pour recyclage", "type": "check"}]}, {"key": "p5", "title": "5 · Transmission du dossier", "steps": [{"key": "p5_notif", "label": "Cession de créance notifiée à l'assureur (preuve d'envoi jointe)", "type": "file", "required": true}, {"key": "p5_transmis", "label": "Dossier complet transmis", "type": "check"}]}], "statusRules": [{"statut": "Garantie vérifiée", "steps": ["p1_garantie"]}, {"statut": "Accord assureur", "steps": ["p1_garantie", "p1_accord"]}, {"statut": "Planifié", "steps": ["p1_accord"], "fields": ["date_intervention"]}, {"statut": "En cours", "phases": ["p1", "p2"]}, {"statut": "Posé", "steps": ["p4_photos_apres"]}, {"statut": "Clos", "steps": ["p5_notif", "p5_transmis"]}]}$cfg$::jsonb;
begin
  if not exists (select 1 from public.checklist_templates where active and config = nouveau) then
    update public.checklist_templates set active = false where active;
    insert into public.checklist_templates (name, config, active) values ('Modèle sans facturation', nouveau, true);
  end if;
end $m$;

-- ===== 13_donnees_sensibles.sql =====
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

-- ===== 14_durcissement.sql =====
-- Étape 14 : durcissement après audit sécurité (13 agents). Rejouable. À lancer après 13_donnees_sensibles.sql.
-- Principes : le serveur ne croit rien de ce que dit le client ; le technicien n'a AUCUN accès direct à la table dossiers
-- (il lit une vue sans assurance ni montants et agit par fonctions) ; chaque écriture est bornée, tracée et horodatée par le serveur.

-- ===== 0. Utilitaires =====
-- « utilisateur final » = appel venant de l'API (rôle authenticated/anon), y compris dans une fonction SECURITY DEFINER
create or replace function public.is_end_user() returns boolean language sql stable as
$$ select coalesce(nullif(current_setting('role', true), 'none'), session_user) in ('authenticated', 'anon') $$;

create or replace function public.valid_gps(p_lat double precision, p_lng double precision) returns boolean language sql immutable as
$$ select (p_lat is null and p_lng is null) or (p_lat between -90 and 90 and p_lng between -180 and 180) $$;

-- Preuves minimales côté serveur : photos obligatoires présentes (avant / après)
create or replace function public.tech_has_photos(p_dossier uuid, p_phase text) returns boolean
language sql stable security definer set search_path = public as
$$ select not exists (
     select unnest(case p_phase
        when 'avant' then array['av_face', 'av_vin', 'av_dommage_large', 'av_dommage_zoom', 'av_carrosserie']
                          || case when (select equipements ->> 'camera_adas' from public.dossiers where id = p_dossier) = 'oui' then array['av_camera'] else array[]::text[] end
        else array['pe_feuillure', 'pe_etiquette', 'pe_cordon', 'ap_pose', 'ap_vin', 'ap_moulures'] end)
     except select step_key from public.photos where dossier_id = p_dossier) $$;

create or replace function public.dossier_closed(p_dossier uuid) returns boolean language sql stable security definer set search_path = public as
$$ select coalesce((select statut in ('Clos', 'Payé', 'Facturé') from public.dossiers where id = p_dossier), false) $$;

-- ===== 1. Garde de la table dossiers : seuls l'admin et les fonctions internes écrivent (plus de drapeaux de session falsifiables) =====
create or replace function public.dossiers_guard() returns trigger language plpgsql as
$$ begin
  if new.numero is distinct from old.numero then raise exception 'Le numéro de dossier est immuable'; end if;
  if new.created_by is distinct from old.created_by then raise exception 'Créateur immuable'; end if;
  if current_user not in ('authenticated', 'anon') then return new; end if; -- appel interne (fonctions de l'application)
  if not public.is_admin() then raise exception 'Modification réservée à l''administrateur'; end if;
  return new;
end $$;

-- ===== 2. Le technicien n'a plus aucun accès direct à la table dossiers =====
drop policy if exists dossiers_tech_select on public.dossiers;
drop policy if exists dossiers_tech_update on public.dossiers;
drop policy if exists dossiers_tech_insert on public.dossiers;

-- Vue du technicien : ses dossiers, SANS assurance, franchise, montants, email, dates de sinistre.
-- Deux indicateurs masqués (0 / date fictive) pour que sa checklist sache seulement « renseigné ou non ».
drop view if exists public.dossiers_tech;
create view public.dossiers_tech with (security_barrier = true) as
select d.id, d.numero, d.statut, d.statut_change_at, d.technicien_id, d.created_at, d.updated_at,
       d.plaque, d.vin, d.marque, d.modele, d.annee, d.finition, d.equipements,
       d.client_nom, d.client_telephone, d.client_adresse,
       d.ref_pare_brise, d.date_intervention, d.creneau, d.calibrage_requis,
       d.calibration_status, d.calibration_note, d.calibration_at,
       d.sent_to_tech_at, d.tech_seen_at, d.tech_done_at, d.sent_to_calibreur_at,
       case when d.franchise is not null then 0::numeric end as franchise,
       case when d.date_declaration is not null then date '1970-01-01' end as date_declaration
  from public.dossiers d
 where d.technicien_id = auth.uid() and public.is_active();
revoke all on public.dossiers_tech from public, anon, authenticated;
grant select on public.dossiers_tech to authenticated;

-- Le technicien « ouvre » et « termine » par fonction (preuves minimales vérifiées côté serveur, heure du serveur)
create or replace function public.tech_mark(p_dossier uuid, p_seen boolean default false, p_done boolean default null,
  p_lat double precision default null, p_lng double precision default null, p_acc real default null)
returns void language plpgsql security definer set search_path = public as
$$ declare d public.dossiers;
begin
  if not public.can_access_dossier(p_dossier) or public.is_calibreur() then raise exception 'accès refusé'; end if;
  if not public.valid_gps(p_lat, p_lng) then raise exception 'position invalide'; end if;
  select * into d from public.dossiers where id = p_dossier;
  if d.statut in ('Clos', 'Payé', 'Facturé') and not public.is_admin() then raise exception 'Dossier clôturé'; end if;
  if p_seen and d.tech_seen_at is null then
    update public.dossiers set tech_seen_at = now(), geo_lat = p_lat, geo_lng = p_lng, geo_acc = p_acc where id = p_dossier;
  end if;
  if p_done is true and d.tech_done_at is null then
    if not public.is_admin() and not (public.tech_has_photos(p_dossier, 'avant') and public.tech_has_photos(p_dossier, 'apres')) then
      raise exception 'Photos obligatoires manquantes';
    end if;
    update public.dossiers set tech_done_at = now(), geo_lat = p_lat, geo_lng = p_lng, geo_acc = p_acc where id = p_dossier;
  elsif p_done is false and d.tech_done_at is not null then
    if not public.is_admin() and (d.sent_to_calibreur_at is not null or d.calibration_status is not null) then raise exception 'Dossier déjà transmis'; end if;
    update public.dossiers set tech_done_at = null, geo_lat = p_lat, geo_lng = p_lng, geo_acc = p_acc where id = p_dossier;
  end if;
end $$;

-- ===== 3. Avance de statut : preuves minimales, uniquement En cours / Posé pour un technicien =====
create or replace function public.advance_status(p_dossier uuid, p_target text, p_lat double precision default null, p_lng double precision default null, p_acc real default null)
returns text language plpgsql security definer set search_path = public as
$$ declare
  ord text[] := array['Nouveau','Garantie vérifiée','Accord assureur','Planifié','En cours','Posé','Facturé','Payé','Clos'];
  d public.dossiers; ci int; ti int;
begin
  if not public.can_access_dossier(p_dossier) then raise exception 'accès refusé'; end if;
  if not public.valid_gps(p_lat, p_lng) then raise exception 'position invalide'; end if;
  select * into d from public.dossiers where id = p_dossier;
  ci := array_position(ord, d.statut); ti := array_position(ord, p_target);
  if ti is null then raise exception 'statut inconnu'; end if;
  if ti <= ci then return d.statut; end if;
  if not public.is_admin() then
    if d.sent_to_tech_at is null then raise exception 'Dossier non envoyé'; end if;
    if p_target = 'En cours' then
      if not public.tech_has_photos(p_dossier, 'avant')
         or not exists (select 1 from public.dossier_documents x where x.dossier_id = p_dossier and x.kind = 'cession' and x.signed)
         or not exists (select 1 from public.dossier_documents x where x.dossier_id = p_dossier and x.kind = 'ordre' and x.signed) then
        raise exception 'Étapes obligatoires manquantes';
      end if;
    elsif p_target = 'Posé' then
      if not public.tech_has_photos(p_dossier, 'apres') then raise exception 'Étapes obligatoires manquantes'; end if;
    else raise exception 'Statut réservé à l''administrateur'; end if;
  end if;
  update public.dossiers set statut = p_target, geo_lat = p_lat, geo_lng = p_lng, geo_acc = p_acc where id = p_dossier;
  return p_target;
end $$;

-- ===== 4. Calibrage : bornes, cadence, traçabilité de chaque réponse =====
create or replace function public.set_calibration(p_dossier uuid, p_result text, p_note text default null,
  p_lat double precision default null, p_lng double precision default null, p_acc real default null)
returns void language plpgsql security definer set search_path = public as
$$ declare d public.dossiers;
begin
  if not (public.can_calibrate(p_dossier) or public.is_admin()) then raise exception 'accès refusé'; end if;
  if p_result not in ('calibre', 'non_calibre') then raise exception 'résultat invalide'; end if;
  if p_result = 'non_calibre' and coalesce(btrim(p_note), '') = '' then raise exception 'Un motif est obligatoire quand le calibrage n''est pas réalisé'; end if;
  if length(coalesce(p_note, '')) > 1000 then raise exception 'Motif trop long'; end if;
  if not public.valid_gps(p_lat, p_lng) then raise exception 'position invalide'; end if;
  select * into d from public.dossiers where id = p_dossier;
  if not public.is_admin() then
    if d.statut in ('Clos', 'Payé', 'Facturé') then raise exception 'Dossier clôturé'; end if;
    if not (d.calibrage_requis or d.equipements ->> 'camera_adas' = 'oui') then raise exception 'Aucun calibrage prévu sur ce dossier'; end if;
    if d.calibration_at is not null and d.calibration_at > now() - interval '5 seconds' then raise exception 'Trop rapide, réessaie dans un instant'; end if;
  end if;
  update public.dossiers set calibration_status = p_result, calibration_note = nullif(btrim(p_note), ''), calibration_at = now(), calibration_by = auth.uid(),
         geo_lat = p_lat, geo_lng = p_lng, geo_acc = p_acc where id = p_dossier;
end $$;

-- Calibreur : plus de numéro de dossier ni de dates internes dans ce qu'il reçoit
create or replace function public.calibreur_dossiers() returns jsonb
language sql stable security definer set search_path = public as
$$ select coalesce(jsonb_agg(jsonb_build_object(
     'id', d.id, 'plaque', d.plaque, 'vin', d.vin, 'marque', d.marque, 'modele', d.modele, 'annee', d.annee,
     'finition', d.finition, 'equipements', d.equipements, 'ref_pare_brise', d.ref_pare_brise,
     'sent_to_calibreur_at', d.sent_to_calibreur_at,
     'calibration_status', d.calibration_status, 'calibration_note', d.calibration_note, 'calibration_at', d.calibration_at,
     'rapport_recu', exists (select 1 from public.dossier_documents x where x.dossier_id = d.id and x.kind = 'rapport_calibrage')
   ) order by d.sent_to_calibreur_at desc), '[]'::jsonb)
   from public.dossiers d where public.can_calibrate(d.id) $$;

create or replace function public.calibreur_photos(p_dossier uuid) returns jsonb
language sql stable security definer set search_path = public as
$$ select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'step_label', p.step_label, 'path', p.path_calibreur) order by p.step_key), '[]'::jsonb)
   from public.photos p
   where p.dossier_id = p_dossier and p.path_calibreur is not null and public.can_calibrate(p_dossier) and public.calibreur_photo_ok(p.step_key) $$;

create or replace function public.calibreur_file_ok(p_bucket text, p_name text) returns boolean
language sql stable security definer set search_path = public as
$$ select case p_bucket
     when 'photos' then exists (select 1 from public.photos p where p.path_calibreur = p_name and split_part(p_name, '/', 1) = p.dossier_id::text
                                  and public.can_calibrate(p.dossier_id) and public.calibreur_photo_ok(p.step_key))
     when 'dossier-docs' then exists (select 1 from public.dossier_documents d where d.path = p_name and d.kind = 'rapport_calibrage' and split_part(p_name, '/', 1) = d.dossier_id::text
                                  and public.can_calibrate(d.dossier_id))
     else false end $$;

-- ===== 5. Photos : le serveur impose heure, plaque, numéro, auteur et chemins =====
alter table public.photos drop constraint if exists photos_gps_chk;
alter table public.photos add constraint photos_gps_chk check (public.valid_gps(lat, lng) and length(step_label) <= 200);

create or replace function public.photos_check() returns trigger
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers;
begin
  if not public.is_end_user() then return new; end if;
  select * into d from public.dossiers where id = new.dossier_id;
  if not found then raise exception 'dossier introuvable'; end if;
  if d.statut in ('Clos', 'Payé', 'Facturé') and not public.is_admin() then raise exception 'Dossier clôturé'; end if;
  new.user_id := auth.uid(); new.plaque := d.plaque; new.numero := d.numero; new.server_time := now();
  if new.device_time > now() + interval '5 minutes' then raise exception 'Heure de capture invalide'; end if;
  if new.path_original <> new.dossier_id::text || '/' || new.id::text || '/original.jpg'
     or new.path_stamped <> new.dossier_id::text || '/' || new.id::text || '/stamped.jpg'
     or (new.path_calibreur is not null and new.path_calibreur <> new.dossier_id::text || '/' || new.id::text || '/calibreur.jpg') then
    raise exception 'Chemin de fichier invalide';
  end if;
  return new;
end $$;
drop trigger if exists photos_check on public.photos;
create trigger photos_check before insert on public.photos for each row execute function public.photos_check();

-- ===== 6. Checklist : bornes, horodatage serveur, pas de réécriture de la validation d'un autre =====
alter table public.checklist_items add column if not exists synced_at timestamptz;
alter table public.checklist_items drop constraint if exists items_limits_chk;
alter table public.checklist_items add constraint items_limits_chk check (
  public.valid_gps(lat, lng) and length(step_key) <= 80 and length(step_label) <= 200 and length(coalesce(note, '')) <= 2000
  and octet_length(coalesce(value::text, '')) <= 4096);

create or replace function public.items_check() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if not public.is_end_user() then return new; end if;
  if public.dossier_closed(new.dossier_id) and not public.is_admin() then raise exception 'Dossier clôturé'; end if;
  if new.step_key = 'p4_calibrage' and not public.is_admin() then raise exception 'Étape réservée au calibreur'; end if;
  if new.done_at > now() + interval '5 minutes' then new.done_at := now(); end if;
  new.synced_at := now();
  return new;
end $$;
drop trigger if exists items_check on public.checklist_items;
create trigger items_check before insert or update on public.checklist_items for each row execute function public.items_check();

drop policy if exists items_update on public.checklist_items;
create policy items_update on public.checklist_items for update to authenticated
  using (public.can_access_dossier(dossier_id) and (done_by = auth.uid() or public.is_admin()))
  with check (done_by = auth.uid() and public.can_access_dossier(dossier_id));

-- ===== 7. Documents : un seul chemin d'insertion, borné ; le calibreur ne peut déposer qu'un rapport dans SON dossier =====
alter table public.dossier_documents drop constraint if exists ddocs_limits_chk;
alter table public.dossier_documents add constraint ddocs_limits_chk check (
  public.valid_gps(lat, lng) and length(label) <= 200 and length(coalesce(signer_name, '')) <= 120
  and (sha256 is null or sha256 ~ '^[0-9a-f]{64}$') and (size is null or size between 0 and 104857600));

drop policy if exists ddocs_insert on public.dossier_documents;
drop policy if exists ddocs_calibreur_insert on public.dossier_documents;
create policy ddocs_insert on public.dossier_documents for insert to authenticated with check (
  created_by = auth.uid() and numero is null and kind <> 'facture'
  and ((public.can_access_dossier(dossier_id) and (kind <> 'rapport_calibrage' or public.is_admin()))
       or (kind = 'rapport_calibrage' and signed = false and public.can_calibrate(dossier_id))));

create or replace function public.ddocs_check() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if not public.is_end_user() then return new; end if;
  if public.dossier_closed(new.dossier_id) and not public.is_admin() then raise exception 'Dossier clôturé'; end if;
  if split_part(new.path, '/', 1) <> new.dossier_id::text or new.path ~ '\.\.' then raise exception 'Chemin de fichier invalide'; end if;
  if new.signed and (new.sha256 is null or new.signer_name is null or new.signed_at is null) then raise exception 'Signature incomplète'; end if;
  if new.signed_at is not null and new.signed_at > now() + interval '5 minutes' then raise exception 'Heure de signature invalide'; end if;
  new.created_by := auth.uid();
  return new;
end $$;
drop trigger if exists ddocs_check on public.dossier_documents;
create trigger ddocs_check before insert on public.dossier_documents for each row execute function public.ddocs_check();

-- ===== 8. Exports : administrateur seulement, bornés =====
alter table public.dossier_exports drop constraint if exists exports_limits_chk;
alter table public.dossier_exports add constraint exports_limits_chk check (
  public.valid_gps(lat, lng) and length(filename) <= 200 and (sha256 is null or sha256 ~ '^[0-9a-f]{64}$') and (size is null or size between 0 and 5368709120));
drop policy if exists exports_insert on public.dossier_exports;
create policy exports_insert on public.dossier_exports for insert to authenticated
  with check (created_by = auth.uid() and public.is_admin());
drop policy if exists exports_files_insert on storage.objects;
create policy exports_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'exports' and public.is_admin() and name ~ '^[0-9a-f-]{36}/[^/]+\.zip$' and name !~ '\.\.');

-- ===== 9. Stockage : noms de fichiers stricts (pas de fichier parasite, pas de « .. ») =====
drop policy if exists photos_files_insert on storage.objects;
create policy photos_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and public.can_access_dossier(((storage.foldername(name))[1])::uuid)
              and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/(original|stamped|calibreur)\.jpg$');
drop policy if exists ddocs_files_insert on storage.objects;
create policy ddocs_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'dossier-docs'
              and (public.can_access_dossier(((storage.foldername(name))[1])::uuid) or public.can_calibrate(((storage.foldername(name))[1])::uuid))
              and name ~ '^[0-9a-f-]{36}/([0-9a-f-]{36}\.[a-z0-9]{1,8}|[0-9a-f-]{36}/facture\.pdf)$');

-- ===== 10. Comptes, réglages et modèles : rien pour un compte inactif ; nouveaux comptes inactifs par défaut =====
alter table public.profiles alter column active set default false;
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or (public.is_active() and not public.is_calibreur()));
drop policy if exists settings_select on public.app_settings;
create policy settings_select on public.app_settings for select to authenticated using (public.is_active() and not public.is_calibreur());
drop policy if exists tpl_select on public.checklist_templates;
create policy tpl_select on public.checklist_templates for select to authenticated using (public.is_active() and not public.is_calibreur());

-- ===== 11. Journal d'audit : changements de rôle tracés ; plus de nom de signataire ni de fichier ; anonymisation RGPD contrôlée =====
create or replace function public.profiles_audit() returns trigger
language plpgsql security definer set search_path = public as
$$ declare changed text[];
begin
  select array_agg(n.key order by n.key) into changed from jsonb_each(to_jsonb(new)) n join jsonb_each(to_jsonb(old)) o using (key)
   where n.value is distinct from o.value and n.key in ('role', 'active', 'contact_id', 'nom');
  if changed is not null then
    insert into public.audit_log (dossier_id, user_id, action, details)
    values (null, auth.uid(), 'profil', jsonb_build_object('cible', new.id, 'champs', to_jsonb(changed), 'role', new.role, 'actif', new.active));
  end if;
  return new;
end $$;
drop trigger if exists profiles_audit on public.profiles;
create trigger profiles_audit after update on public.profiles for each row execute function public.profiles_audit();

create or replace function public.ddocs_audit() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if tg_op = 'INSERT' then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.dossier_id, new.created_by, case when new.signed then 'signature' else 'document' end,
            jsonb_build_object('type', new.kind, 'sha256', new.sha256), new.lat, new.lng, new.accuracy);
  else
    insert into audit_log (dossier_id, user_id, action, details)
    values (old.dossier_id, auth.uid(), 'document_supprime', jsonb_build_object('type', old.kind));
  end if;
  return coalesce(new, old);
end $$;

create or replace function public.exports_audit() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if tg_op = 'INSERT' then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.dossier_id, new.created_by, 'export', jsonb_build_object('type', new.kind, 'sha256', new.sha256), new.lat, new.lng, new.accuracy);
  else
    insert into audit_log (dossier_id, user_id, action, details)
    values (old.dossier_id, auth.uid(), 'export_supprime', jsonb_build_object('type', old.kind));
  end if;
  return coalesce(new, old);
end $$;

create or replace function public.dossiers_audit() returns trigger
language plpgsql security definer set search_path = public as
$$ declare changed text[];
begin
  if tg_op = 'INSERT' then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'creation', jsonb_build_object('numero', new.numero), new.geo_lat, new.geo_lng, new.geo_acc);
    return new;
  elsif tg_op = 'DELETE' then
    insert into audit_log (dossier_id, user_id, action, details)
    values (old.id, auth.uid(), 'dossier_supprime', jsonb_build_object('numero', old.numero));
    return old;
  end if;
  if new.statut is distinct from old.statut then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'statut', jsonb_build_object('de', old.statut, 'vers', new.statut), new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  select array_agg(n.key order by n.key) into changed
    from jsonb_each(to_jsonb(new)) n join jsonb_each(to_jsonb(old)) o using (key)
   where n.value is distinct from o.value
     and n.key not in ('updated_at', 'statut_change_at', 'geo_lat', 'geo_lng', 'geo_acc', 'statut',
                       'sent_to_tech_at', 'tech_seen_at', 'tech_done_at', 'sent_to_calibreur_at',
                       'calibration_status', 'calibration_note', 'calibration_at', 'calibration_by');
  if changed is not null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'modification', jsonb_build_object('champs', to_jsonb(changed)), new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  if new.sent_to_tech_at is distinct from old.sent_to_tech_at and new.sent_to_tech_at is not null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'envoi_technicien', null, new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  if new.tech_seen_at is distinct from old.tech_seen_at and old.tech_seen_at is null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'ouverture_technicien', null, new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  if new.tech_done_at is distinct from old.tech_done_at then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), case when new.tech_done_at is not null then 'intervention_terminee' else 'intervention_rouverte' end, null, new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  if new.sent_to_calibreur_at is distinct from old.sent_to_calibreur_at and new.sent_to_calibreur_at is not null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'envoi_calibreur', null, new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  -- chaque réponse du calibreur est tracée (même résultat identique, même motif modifié)
  if new.calibration_at is distinct from old.calibration_at and new.calibration_at is not null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'calibrage', jsonb_build_object('resultat', new.calibration_status), new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  return new;
end $$;

-- Anonymisation RGPD des lignes d'audit d'un dossier SUPPRIMÉ : on garde l'évènement (type, date), on retire position et détails
create or replace function public.audit_immutable() returns trigger language plpgsql as
$$ begin
  if tg_op = 'UPDATE' and current_user not in ('authenticated', 'anon') and coalesce(current_setting('app.audit_purge', true), '') = '1'
     and new.id = old.id and new.action = old.action and new.created_at = old.created_at and new.dossier_id is not distinct from old.dossier_id then
    return new;
  end if;
  raise exception 'audit_log est en lecture seule';
end $$;

create or replace function public.purge_audit(p_dossier uuid) returns integer
language plpgsql security definer set search_path = public as
$$ declare n integer;
begin
  if not public.is_admin() then raise exception 'accès refusé'; end if;
  if exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'Le dossier existe encore : supprime-le d''abord'; end if;
  perform set_config('app.audit_purge', '1', true);
  update public.audit_log set details = jsonb_build_object('anonymise', true), lat = null, lng = null, accuracy = null, user_id = null where dossier_id = p_dossier;
  get diagnostics n = row_count;
  perform set_config('app.audit_purge', '', true);
  return n;
end $$;

-- ===== 12. Numéros de dossier : plus de séquence exposée =====
create or replace function public.next_dossier_numero() returns text
language plpgsql security definer set search_path = public as
$$ begin
  if public.is_end_user() and not public.is_admin() then raise exception 'accès refusé'; end if;
  return 'D-' || to_char(now(), 'YY') || '-' || lpad(nextval('public.dossier_num_seq')::text, 4, '0');
end $$;
alter table public.dossiers alter column numero set default public.next_dossier_numero();
revoke all on sequence public.dossier_num_seq from authenticated, anon;

-- ===== 13. Facture : empreinte et taille validées =====
create or replace function public.finalize_invoice(p_id uuid, p_sha text, p_size bigint) returns void
language plpgsql security definer set search_path = public as
$$ begin
  if not public.is_admin() then raise exception 'Facturation réservée à l''administrateur'; end if;
  if p_sha !~ '^[0-9a-f]{64}$' or p_size is null or p_size <= 0 then raise exception 'empreinte ou taille invalide'; end if;
  update public.dossier_documents set sha256 = p_sha, size = p_size where id = p_id and kind = 'facture' and sha256 is null;
end $$;

-- ===== 14. Moindre privilège (suite) : journal, exports, factures, réglages =====
-- Journal d'audit : réservé à l'administrateur (le technicien n'en a pas besoin)
drop policy if exists audit_select on public.audit_log;
create policy audit_select on public.audit_log for select to authenticated using (public.is_admin());
-- Exports : l'administrateur seul les voit (lignes et fichiers)
drop policy if exists exports_select on public.dossier_exports;
create policy exports_select on public.dossier_exports for select to authenticated using (public.is_admin());
drop policy if exists exports_files_select on storage.objects;
create policy exports_files_select on storage.objects for select to authenticated using (bucket_id = 'exports' and public.is_admin());
-- Les lignes de facture ne sont visibles que de l'administrateur
drop policy if exists ddocs_select on public.dossier_documents;
create policy ddocs_select on public.dossier_documents for select to authenticated
  using (public.can_access_dossier(dossier_id) and (kind <> 'facture' or public.is_admin()));
-- Réglages : un non-admin ne lit que ce dont il a besoin pour signer (société, modèles de cession et d'ordre)
drop policy if exists settings_select on public.app_settings;
create policy settings_select on public.app_settings for select to authenticated
  using (public.is_admin() or (public.is_active() and not public.is_calibreur() and key in ('societe', 'tpl_cession', 'tpl_ordre')));
drop policy if exists tpl_select on public.checklist_templates;
create policy tpl_select on public.checklist_templates for select to authenticated
  using (public.is_admin() or (active and public.is_active() and not public.is_calibreur()));

-- ===== 15. Quotas par dossier (contre le remplissage abusif) =====
create or replace function public.quota_check(p_table text, p_dossier uuid) returns void
language plpgsql security definer set search_path = public as
$$ declare n int; lim int;
begin
  if p_table = 'photos' then select count(*) into n from public.photos where dossier_id = p_dossier; lim := 80;
  elsif p_table = 'items' then select count(*) into n from public.checklist_items where dossier_id = p_dossier; lim := 150;
  else select count(*) into n from public.dossier_documents where dossier_id = p_dossier; lim := 60; end if;
  if n >= lim then raise exception 'Limite atteinte pour ce dossier (%)', p_table; end if;
end $$;

create or replace function public.photos_quota() returns trigger language plpgsql as
$$ begin if public.is_end_user() then perform public.quota_check('photos', new.dossier_id); end if; return new; end $$;
drop trigger if exists photos_quota on public.photos;
create trigger photos_quota before insert on public.photos for each row execute function public.photos_quota();

create or replace function public.items_quota() returns trigger language plpgsql as
$$ begin if public.is_end_user() then perform public.quota_check('items', new.dossier_id); end if; return new; end $$;
drop trigger if exists items_quota on public.checklist_items;
create trigger items_quota before insert on public.checklist_items for each row execute function public.items_quota();

create or replace function public.ddocs_quota() returns trigger language plpgsql as
$$ begin if public.is_end_user() then perform public.quota_check('docs', new.dossier_id); end if; return new; end $$;
drop trigger if exists ddocs_quota on public.dossier_documents;
create trigger ddocs_quota before insert on public.dossier_documents for each row execute function public.ddocs_quota();

-- ===== Dernière étape (à garder EN DERNIER) : droits d'exécution =====
revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.is_admin(), public.is_active(), public.is_calibreur(), public.can_access_dossier(uuid), public.can_calibrate(uuid),
  public.calibreur_photo_ok(text), public.calibreur_dossiers(), public.calibreur_photos(uuid), public.calibreur_rapports(uuid),
  public.calibreur_file_ok(text, text),
  public.advance_status(uuid, text, double precision, double precision, real),
  public.set_calibration(uuid, text, text, double precision, double precision, real),
  public.tech_mark(uuid, boolean, boolean, double precision, double precision, real),
  public.purge_audit(uuid), public.next_dossier_numero(),
  public.issue_invoice(uuid), public.finalize_invoice(uuid, text, bigint)
to authenticated;

-- ===== 15_calibreur_photos.sql =====
-- Étape 15 : le calibreur prend SES photos (avant / pendant / après / rapport de calibrage) et atteste la conformité constructeur. Rejouable.
-- À lancer après 14_durcissement.sql.

alter table public.dossiers add column if not exists calibration_conforme boolean;

-- Photos du calibreur : types « cal_* » uniquement, sur SON dossier ; le technicien n'en prend pas
drop policy if exists photos_insert on public.photos;
create policy photos_insert on public.photos for insert to authenticated with check (
  user_id = auth.uid() and (
    (step_key not like 'cal\_%' and public.can_access_dossier(dossier_id))
    or (step_key like 'cal\_%' and (public.is_admin() or public.can_calibrate(dossier_id)))));

drop policy if exists photos_files_insert on storage.objects;
create policy photos_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'photos'
              and (public.can_access_dossier(((storage.foldername(name))[1])::uuid) or public.can_calibrate(((storage.foldername(name))[1])::uuid))
              and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/(original|stamped|calibreur)\.jpg$');

-- Le calibreur voit les photos utiles du technicien ET les siennes
create or replace function public.calibreur_photo_ok(step text) returns boolean language sql immutable as
$$ select step = any (array['av_vin', 'av_camera', 'pe_etiquette', 'ap_pose', 'ap_vin', 'ap_calibrage']) or step like 'cal\_%' $$;

create or replace function public.calibreur_photos(p_dossier uuid) returns jsonb
language sql stable security definer set search_path = public as
$$ select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'step_key', p.step_key, 'step_label', p.step_label, 'path', p.path_calibreur) order by p.step_key), '[]'::jsonb)
   from public.photos p
   where p.dossier_id = p_dossier and p.path_calibreur is not null and public.can_calibrate(p_dossier) and public.calibreur_photo_ok(p.step_key) $$;

-- Réponse « calibré » : exige la photo du rapport de calibrage ET l'attestation de conformité constructeur
drop function if exists public.set_calibration(uuid, text, text, double precision, double precision, real);
create or replace function public.set_calibration(p_dossier uuid, p_result text, p_note text default null,
  p_lat double precision default null, p_lng double precision default null, p_acc real default null, p_conforme boolean default false)
returns void language plpgsql security definer set search_path = public as
$$ declare d public.dossiers;
begin
  if not (public.can_calibrate(p_dossier) or public.is_admin()) then raise exception 'accès refusé'; end if;
  if p_result not in ('calibre', 'non_calibre') then raise exception 'résultat invalide'; end if;
  if p_result = 'non_calibre' and coalesce(btrim(p_note), '') = '' then raise exception 'Un motif est obligatoire quand le calibrage n''est pas réalisé'; end if;
  if length(coalesce(p_note, '')) > 1000 then raise exception 'Motif trop long'; end if;
  if not public.valid_gps(p_lat, p_lng) then raise exception 'position invalide'; end if;
  select * into d from public.dossiers where id = p_dossier;
  if not public.is_admin() then
    if d.statut in ('Clos', 'Payé', 'Facturé') then raise exception 'Dossier clôturé'; end if;
    if not (d.calibrage_requis or d.equipements ->> 'camera_adas' = 'oui') then raise exception 'Aucun calibrage prévu sur ce dossier'; end if;
    if d.calibration_at is not null and d.calibration_at > now() - interval '5 seconds' then raise exception 'Trop rapide, réessaie dans un instant'; end if;
    if p_result = 'calibre' then
      if not coalesce(p_conforme, false) then raise exception 'Confirme que le calibrage respecte les préconisations du constructeur'; end if;
      if not exists (select 1 from public.photos where dossier_id = p_dossier and step_key = 'cal_rapport') then raise exception 'Photo du rapport de calibrage obligatoire'; end if;
    end if;
  end if;
  update public.dossiers set calibration_status = p_result, calibration_note = nullif(btrim(p_note), ''), calibration_at = now(), calibration_by = auth.uid(),
         calibration_conforme = case when p_result = 'calibre' then coalesce(p_conforme, false) else null end,
         geo_lat = p_lat, geo_lng = p_lng, geo_acc = p_acc where id = p_dossier;
end $$;

create or replace function public.calibreur_dossiers() returns jsonb
language sql stable security definer set search_path = public as
$$ select coalesce(jsonb_agg(jsonb_build_object(
     'id', d.id, 'plaque', d.plaque, 'vin', d.vin, 'marque', d.marque, 'modele', d.modele, 'annee', d.annee,
     'finition', d.finition, 'equipements', d.equipements, 'ref_pare_brise', d.ref_pare_brise,
     'sent_to_calibreur_at', d.sent_to_calibreur_at,
     'calibration_status', d.calibration_status, 'calibration_note', d.calibration_note, 'calibration_at', d.calibration_at, 'calibration_conforme', d.calibration_conforme,
     'rapport_recu', exists (select 1 from public.dossier_documents x where x.dossier_id = d.id and x.kind = 'rapport_calibrage')
   ) order by d.sent_to_calibreur_at desc), '[]'::jsonb)
   from public.dossiers d where public.can_calibrate(d.id) $$;

-- La vue du technicien voit aussi le résultat (information d'avancement)
drop view if exists public.dossiers_tech;
create view public.dossiers_tech with (security_barrier = true) as
select d.id, d.numero, d.statut, d.statut_change_at, d.technicien_id, d.created_at, d.updated_at,
       d.plaque, d.vin, d.marque, d.modele, d.annee, d.finition, d.equipements,
       d.client_nom, d.client_telephone, d.client_adresse,
       d.ref_pare_brise, d.date_intervention, d.creneau, d.calibrage_requis,
       d.calibration_status, d.calibration_note, d.calibration_at,
       d.sent_to_tech_at, d.tech_seen_at, d.tech_done_at, d.sent_to_calibreur_at,
       case when d.franchise is not null then 0::numeric end as franchise,
       case when d.date_declaration is not null then date '1970-01-01' end as date_declaration,
       d.calibration_conforme
  from public.dossiers d
 where d.technicien_id = auth.uid() and public.is_active();
revoke all on public.dossiers_tech from public, anon, authenticated;
grant select on public.dossiers_tech to authenticated;

-- Audit : la conformité est tracée avec la réponse
create or replace function public.dossiers_audit() returns trigger
language plpgsql security definer set search_path = public as
$$ declare changed text[];
begin
  if tg_op = 'INSERT' then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'creation', jsonb_build_object('numero', new.numero), new.geo_lat, new.geo_lng, new.geo_acc);
    return new;
  elsif tg_op = 'DELETE' then
    insert into audit_log (dossier_id, user_id, action, details)
    values (old.id, auth.uid(), 'dossier_supprime', jsonb_build_object('numero', old.numero));
    return old;
  end if;
  if new.statut is distinct from old.statut then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'statut', jsonb_build_object('de', old.statut, 'vers', new.statut), new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  select array_agg(n.key order by n.key) into changed
    from jsonb_each(to_jsonb(new)) n join jsonb_each(to_jsonb(old)) o using (key)
   where n.value is distinct from o.value
     and n.key not in ('updated_at', 'statut_change_at', 'geo_lat', 'geo_lng', 'geo_acc', 'statut',
                       'sent_to_tech_at', 'tech_seen_at', 'tech_done_at', 'sent_to_calibreur_at',
                       'calibration_status', 'calibration_note', 'calibration_at', 'calibration_by', 'calibration_conforme');
  if changed is not null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'modification', jsonb_build_object('champs', to_jsonb(changed)), new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  if new.sent_to_tech_at is distinct from old.sent_to_tech_at and new.sent_to_tech_at is not null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'envoi_technicien', null, new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  if new.tech_seen_at is distinct from old.tech_seen_at and old.tech_seen_at is null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'ouverture_technicien', null, new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  if new.tech_done_at is distinct from old.tech_done_at then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), case when new.tech_done_at is not null then 'intervention_terminee' else 'intervention_rouverte' end, null, new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  if new.sent_to_calibreur_at is distinct from old.sent_to_calibreur_at and new.sent_to_calibreur_at is not null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'envoi_calibreur', null, new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  if new.calibration_at is distinct from old.calibration_at and new.calibration_at is not null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'calibrage', jsonb_build_object('resultat', new.calibration_status, 'conforme_constructeur', new.calibration_conforme), new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  return new;
end $$;

-- Dernière étape : droits d'exécution (signature de set_calibration modifiée)
revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.is_admin(), public.is_active(), public.is_calibreur(), public.can_access_dossier(uuid), public.can_calibrate(uuid),
  public.calibreur_photo_ok(text), public.calibreur_dossiers(), public.calibreur_photos(uuid), public.calibreur_rapports(uuid),
  public.calibreur_file_ok(text, text),
  public.advance_status(uuid, text, double precision, double precision, real),
  public.set_calibration(uuid, text, text, double precision, double precision, real, boolean),
  public.tech_mark(uuid, boolean, boolean, double precision, double precision, real),
  public.purge_audit(uuid), public.next_dossier_numero(),
  public.issue_invoice(uuid), public.finalize_invoice(uuid, text, bigint)
to authenticated;

-- ===== 16_leads.sql =====
-- Étape 16 : prospection. Leads « partenaires » (professionnels) et « clients » (particuliers), file d'appel des télépros.
-- Rejouable. À lancer après 15_calibreur_photos.sql.
-- Sécurité : le télépro ne voit QUE les leads qui lui sont affectés, n'écrit rien directement (tout passe par des fonctions
-- qui appliquent les règles), ne voit aucun dossier ; l'opposition d'une personne est conservée (empreinte du numéro) même après purge.

-- ===== Rôle « télépro » =====
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('admin', 'technicien', 'calibreur', 'telepro'));

create or replace function public.is_telepro() returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.profiles where id = auth.uid() and role = 'telepro' and active) $$;
-- « externe » = ne voit ni équipe, ni réglages, ni modèles (calibreur, télépro)
create or replace function public.is_external() returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.profiles where id = auth.uid() and role in ('calibreur', 'telepro')) $$;

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated using (id = auth.uid() or (public.is_active() and not public.is_external()));
drop policy if exists settings_select on public.app_settings;
create policy settings_select on public.app_settings for select to authenticated
  using (public.is_admin() or (public.is_active() and not public.is_external() and key in ('societe', 'tpl_cession', 'tpl_ordre')));
drop policy if exists tpl_select on public.checklist_templates;
create policy tpl_select on public.checklist_templates for select to authenticated using (public.is_admin() or (active and public.is_active() and not public.is_external()));

-- ===== Leads =====
create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'partenaire' check (kind in ('partenaire', 'client')),
  societe text, contact_nom text, fonction text,
  telephone text not null check (length(telephone) between 6 and 30),
  phone_norm text not null,
  email text, ville text, source text,
  -- provenance publicitaire (campagnes Meta : Facebook / Instagram)
  campagne text, ensemble_pub text, annonce text, formulaire text, plateforme text,
  external_id text unique,
  statut text not null default 'Nouveau' check (statut in ('Nouveau', 'À rappeler', 'Contacté', 'Intéressé', 'RDV pris', 'Gagné', 'Perdu', 'Injoignable')),
  assigned_to uuid references public.profiles(id) on delete set null,
  next_callback_at timestamptz, last_call_at timestamptz, call_count int not null default 0,
  do_not_contact boolean not null default false, dnc_reason text, dnc_at timestamptz,
  consent_at timestamptz, consent_proof text,
  notes text,
  locked_by uuid references public.profiles(id) on delete set null, locked_until timestamptz,
  converted_contact_id uuid references public.contacts(id) on delete set null,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  constraint leads_limits_chk check (length(coalesce(societe, '')) <= 200 and length(coalesce(contact_nom, '')) <= 200 and length(coalesce(fonction, '')) <= 120
    and length(coalesce(email, '')) <= 200 and length(coalesce(ville, '')) <= 120 and length(coalesce(source, '')) <= 200
    and length(coalesce(campagne, '')) <= 300 and length(coalesce(ensemble_pub, '')) <= 300 and length(coalesce(annonce, '')) <= 300 and length(coalesce(formulaire, '')) <= 300 and length(coalesce(plateforme, '')) <= 40 and length(coalesce(external_id, '')) <= 100
    and length(coalesce(notes, '')) <= 4000 and length(coalesce(consent_proof, '')) <= 1000 and length(coalesce(dnc_reason, '')) <= 500)
);
create unique index if not exists leads_phone_uq on public.leads (kind, phone_norm);
create index if not exists leads_queue_idx on public.leads (assigned_to, statut, next_callback_at);
create index if not exists leads_campagne_idx on public.leads (campagne);

create table if not exists public.lead_optouts (phone_hash text primary key, created_at timestamptz not null default now());
create table if not exists public.lead_calls (
  id bigint generated always as identity primary key,
  lead_id uuid not null references public.leads(id) on delete cascade,
  user_id uuid default auth.uid() references auth.users(id),
  outcome text not null check (outcome in ('Pas de réponse', 'Messagerie', 'Rappel demandé', 'Intéressé', 'RDV pris', 'Pas intéressé', 'Faux numéro', 'Ne plus appeler')),
  note text check (length(coalesce(note, '')) <= 1000),
  duration_s int check (duration_s is null or duration_s between 0 and 7200),
  callback_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists lead_calls_lead_idx on public.lead_calls (lead_id, created_at desc);

alter table public.leads enable row level security;
alter table public.lead_optouts enable row level security;
alter table public.lead_calls enable row level security;

drop policy if exists leads_select on public.leads; drop policy if exists leads_admin_write on public.leads;
create policy leads_select on public.leads for select to authenticated using (public.is_admin() or (public.is_telepro() and assigned_to = auth.uid()));
create policy leads_admin_write on public.leads for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists lead_calls_select on public.lead_calls;
create policy lead_calls_select on public.lead_calls for select to authenticated
  using (public.is_admin() or (public.is_telepro() and exists (select 1 from public.leads l where l.id = lead_id and l.assigned_to = auth.uid())));
drop policy if exists optouts_admin on public.lead_optouts;
create policy optouts_admin on public.lead_optouts for select to authenticated using (public.is_admin());
-- aucune écriture directe dans lead_calls / lead_optouts : fonctions et déclencheurs uniquement

-- Journal des appels : non modifiable
create or replace function public.lead_calls_immutable() returns trigger language plpgsql as
$$ begin
  if tg_op = 'DELETE' and current_user not in ('authenticated', 'anon') and coalesce(current_setting('app.lead_purge', true), '') = '1' then return old; end if;
  raise exception 'Le journal des appels est en lecture seule';
end $$;
drop trigger if exists lead_calls_ro on public.lead_calls;
create trigger lead_calls_ro before update or delete on public.lead_calls for each row execute function public.lead_calls_immutable();

-- Numéro normalisé (06 12 34 56 78 = +33 6 12 34 56 78 = 0033612345678) ; opposition persistante
create or replace function public.phone_digits(p text) returns text language sql immutable as
$$ select case
     when d like '00%' then substr(d, 3)
     when d like '0%' and length(d) = 10 then '33' || substr(d, 2)
     else d end
   from (select regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') as d) x $$;
create or replace function public.phone_hash(p text) returns text language sql immutable as
$$ select encode(sha256(convert_to('express-pb:' || public.phone_digits(p), 'utf8')), 'hex') $$;

create or replace function public.leads_prepare() returns trigger language plpgsql security definer set search_path = public as
$$ begin
  new.phone_norm := public.phone_digits(new.telephone);
  if length(new.phone_norm) < 6 then raise exception 'Numéro de téléphone invalide'; end if;
  new.updated_at := now();
  if tg_op = 'INSERT' then
    if exists (select 1 from public.lead_optouts where phone_hash = public.phone_hash(new.phone_norm)) then
      new.do_not_contact := true; new.dnc_reason := 'Opposition déjà enregistrée'; new.dnc_at := now(); new.statut := 'Perdu';
    end if;
  else
    if new.do_not_contact and not old.do_not_contact then
      new.dnc_at := now(); new.locked_by := null; new.locked_until := null;
      insert into public.lead_optouts (phone_hash) values (public.phone_hash(new.phone_norm)) on conflict do nothing;
    elsif not new.do_not_contact and old.do_not_contact then
      -- levée d'une opposition : réservée à l'admin, avec motif (la personne a de nouveau consenti)
      if coalesce(btrim(new.dnc_reason), '') = '' or new.dnc_reason is not distinct from old.dnc_reason then raise exception 'Motif obligatoire pour lever une opposition'; end if;
      delete from public.lead_optouts where phone_hash = public.phone_hash(new.phone_norm);
      new.dnc_at := null;
    end if;
  end if;
  if new.do_not_contact then new.locked_by := null; new.locked_until := null; end if;
  return new;
end $$;
drop trigger if exists leads_prepare on public.leads;
create trigger leads_prepare before insert or update on public.leads for each row execute function public.leads_prepare();

-- ===== Fenêtres d'appel et règles =====
-- Particuliers : jours ouvrables (hors jours fériés non gérés), 10h-13h et 14h-20h, heure de Paris. Partenaires : 9h-19h, désactivable (réglage).
create or replace function public.call_window_ok(p_kind text, p_at timestamptz default now()) returns boolean language sql stable security definer set search_path = public as
$$ select case
    when p_kind <> 'client' and coalesce((select value #>> '{}' from public.app_settings where key = 'call_window_b2b'), 'on') = 'off' then true
    when extract(isodow from p_at at time zone 'Europe/Paris') > 5 then false
    when p_kind = 'client' then extract(hour from p_at at time zone 'Europe/Paris') in (10, 11, 12, 14, 15, 16, 17, 18, 19)
    else extract(hour from p_at at time zone 'Europe/Paris') between 9 and 18 end $$;

create or replace function public.lead_callable(l public.leads) returns boolean language sql stable security definer set search_path = public as
$$ select not l.do_not_contact
   and l.statut not in ('Gagné', 'Perdu', 'Injoignable', 'RDV pris')
   and (l.kind <> 'client' or (l.consent_at is not null and l.consent_at > now() - interval '1 year' and coalesce(btrim(l.consent_proof), '') <> ''))
   and (l.kind <> 'client' or (select count(*) from public.lead_calls c where c.lead_id = l.id and c.created_at > now() - interval '30 days') < 4)
   and public.call_window_ok(l.kind) $$;

-- ===== File d'appel =====
create or replace function public.claim_next_lead(p_kind text default null) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare me uuid := auth.uid(); l public.leads;
begin
  if not (public.is_telepro() or public.is_admin()) then raise exception 'accès refusé'; end if;
  select * into l from public.leads x
   where (p_kind is null or x.kind = p_kind)
     and (x.assigned_to is null or x.assigned_to = me)
     and (x.locked_by is null or x.locked_until < now() or x.locked_by = me)
     and (x.next_callback_at is null or x.next_callback_at <= now())
     and public.lead_callable(x)
   order by (x.next_callback_at is not null) desc, x.next_callback_at asc nulls last, x.created_at asc
   limit 1 for update skip locked;
  if not found then return null; end if;
  update public.leads set assigned_to = coalesce(assigned_to, me), locked_by = me, locked_until = now() + interval '15 minutes' where id = l.id returning * into l;
  return to_jsonb(l);
end $$;

create or replace function public.lock_lead(p_lead uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare me uuid := auth.uid(); l public.leads;
begin
  select * into l from public.leads where id = p_lead for update;
  if not found then raise exception 'lead introuvable'; end if;
  if not (public.is_admin() or (public.is_telepro() and l.assigned_to = me)) then raise exception 'accès refusé'; end if;
  if l.locked_by is not null and l.locked_by <> me and l.locked_until > now() then raise exception 'Ce contact est en cours d''appel par quelqu''un d''autre'; end if;
  update public.leads set locked_by = me, locked_until = now() + interval '15 minutes' where id = p_lead returning * into l;
  return to_jsonb(l);
end $$;

create or replace function public.release_lead(p_lead uuid) returns void
language plpgsql security definer set search_path = public as
$$ begin
  update public.leads set locked_by = null, locked_until = null where id = p_lead and locked_by = auth.uid();
end $$;

-- Enregistrer un appel : applique TOUTES les règles (affectation, opposition, consentement, fenêtre horaire, plafond de tentatives)
create or replace function public.log_call(p_lead uuid, p_outcome text, p_note text default null, p_callback timestamptz default null, p_duration int default null) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare me uuid := auth.uid(); l public.leads; st text; cb timestamptz; dnc boolean := false; n int;
begin
  select * into l from public.leads where id = p_lead for update;
  if not found then raise exception 'lead introuvable'; end if;
  if not (public.is_admin() or (public.is_telepro() and l.assigned_to = me)) then raise exception 'accès refusé'; end if;
  if l.do_not_contact then raise exception 'Cette personne ne doit pas être contactée'; end if;
  if l.locked_by is not null and l.locked_by <> me and l.locked_until > now() and not public.is_admin() then raise exception 'Ce contact est en cours d''appel par quelqu''un d''autre'; end if;
  if p_outcome not in ('Pas de réponse', 'Messagerie', 'Rappel demandé', 'Intéressé', 'RDV pris', 'Pas intéressé', 'Faux numéro', 'Ne plus appeler') then raise exception 'résultat invalide'; end if;
  if length(coalesce(p_note, '')) > 1000 then raise exception 'Note trop longue'; end if;
  if p_outcome = 'Rappel demandé' and (p_callback is null or p_callback < now() - interval '5 minutes' or p_callback > now() + interval '1 year') then raise exception 'Date de rappel invalide'; end if;
  if p_callback is not null and p_callback > now() + interval '1 year' then raise exception 'Date de rappel invalide'; end if;

  insert into public.lead_calls (lead_id, user_id, outcome, note, duration_s, callback_at) values (p_lead, me, p_outcome, nullif(btrim(p_note), ''), p_duration, p_callback);
  select count(*) into n from public.lead_calls where lead_id = p_lead;
  cb := null;
  st := case p_outcome
    when 'Pas de réponse' then 'À rappeler' when 'Messagerie' then 'À rappeler' when 'Rappel demandé' then 'À rappeler'
    when 'Intéressé' then 'Intéressé' when 'RDV pris' then 'RDV pris' when 'Pas intéressé' then 'Perdu' when 'Faux numéro' then 'Perdu'
    else 'Perdu' end;
  if p_outcome in ('Pas de réponse', 'Messagerie') then
    cb := coalesce(p_callback, now() + interval '1 day');
    if n >= 4 then st := 'Injoignable'; cb := null; end if;
  elsif p_outcome = 'Rappel demandé' then cb := p_callback;
  elsif p_outcome = 'Intéressé' then cb := coalesce(p_callback, now() + interval '2 days'); -- relance automatique : un lead intéressé ne reste pas sans suite
  end if;
  dnc := (p_outcome = 'Ne plus appeler');
  update public.leads set statut = st, last_call_at = now(), call_count = n, next_callback_at = cb, locked_by = null, locked_until = null,
         do_not_contact = do_not_contact or dnc, dnc_reason = case when dnc then 'Demande de la personne' else dnc_reason end,
         notes = case when nullif(btrim(p_note), '') is null then notes else left(coalesce(notes || E'\n', '') || to_char(now() at time zone 'Europe/Paris', 'DD/MM HH24:MI') || ' — ' || btrim(p_note), 4000) end
   where id = p_lead returning * into l;
  return to_jsonb(l);
end $$;

-- Suppression des leads anciens et clos (RGPD) : l'opposition reste mémorisée (empreinte), le journal des appels part avec le lead
create or replace function public.purge_leads(p_months int) returns integer
language plpgsql security definer set search_path = public as
$$ declare n integer;
begin
  if not public.is_admin() then raise exception 'accès refusé'; end if;
  if p_months < 1 then raise exception 'durée invalide'; end if;
  perform set_config('app.lead_purge', '1', true);
  delete from public.leads where statut in ('Perdu', 'Injoignable', 'Gagné') and coalesce(last_call_at, created_at) < now() - make_interval(months => p_months);
  get diagnostics n = row_count;
  perform set_config('app.lead_purge', '', true);
  return n;
end $$;

-- Dernière étape : droits (les fonctions de ce fichier s'ajoutent à la liste)
revoke all on all tables in schema public from anon;
revoke truncate, references, trigger on all tables in schema public from authenticated;
revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.is_admin(), public.is_active(), public.is_calibreur(), public.is_telepro(), public.is_external(), public.can_access_dossier(uuid), public.can_calibrate(uuid),
  public.calibreur_photo_ok(text), public.calibreur_dossiers(), public.calibreur_photos(uuid), public.calibreur_rapports(uuid), public.calibreur_file_ok(text, text),
  public.advance_status(uuid, text, double precision, double precision, real),
  public.set_calibration(uuid, text, text, double precision, double precision, real, boolean),
  public.tech_mark(uuid, boolean, boolean, double precision, double precision, real),
  public.purge_audit(uuid), public.next_dossier_numero(), public.issue_invoice(uuid), public.finalize_invoice(uuid, text, bigint),
  public.claim_next_lead(text), public.lock_lead(uuid), public.release_lead(uuid), public.log_call(uuid, text, text, timestamptz, int), public.purge_leads(int)
to authenticated;


-- ===== 17_roles.sql =====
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
-- ===== 18_donnees.sql =====
-- Étape 18 (lot 0) : nouvelles colonnes de données. Uniquement additif, rejouable. À lancer après 17_roles.sql.
-- Retour arrière : down/18_donnees.down.sql
--  * dossier : prénom du client, heure d'intervention, contexte du sinistre, statut du calibrage
--  * photos : navigateur, « GPS non disponible », origine, phase, élément de checklist lié ; auteur facultatif (photo déposée par le client)
--  * checklist : résultat OK / KO / N.A. et photo liée (le commentaire reste la colonne « note »)
--  * documents : nouvelles catégories et source (RéseauGlass / GlassConnect)

-- ===== Dossier =====
alter table public.dossiers add column if not exists client_prenom text;
alter table public.dossiers add column if not exists heure_intervention time;
alter table public.dossiers add column if not exists contexte_sinistre text;
alter table public.dossiers add column if not exists calibrage_statut text;
alter table public.dossiers drop constraint if exists dossiers_calibrage_statut_chk;
alter table public.dossiers add constraint dossiers_calibrage_statut_chk
  check (calibrage_statut is null or calibrage_statut in ('non_requis', 'realise', 'sous_traite', 'a_planifier'));
alter table public.dossiers drop constraint if exists dossiers_nouveaux_champs_chk;
alter table public.dossiers add constraint dossiers_nouveaux_champs_chk
  check (length(coalesce(client_prenom, '')) <= 120 and length(coalesce(contexte_sinistre, '')) <= 4000);

-- ===== Photos : métadonnées de preuve =====
alter table public.photos add column if not exists user_agent text;                                   -- navigateur / appareil
alter table public.photos add column if not exists gps_indisponible boolean not null default false;   -- GPS refusé ou absent
alter table public.photos add column if not exists origine text not null default 'technicien';
alter table public.photos add column if not exists phase text;                                         -- avant / pendant / apres / client / documents / calibrage
alter table public.photos add column if not exists checklist_item text;                                -- step_key de l'élément de checklist lié
alter table public.photos drop constraint if exists photos_origine_chk;
alter table public.photos add constraint photos_origine_chk check (origine in ('technicien', 'client', 'admin', 'calibreur'));
alter table public.photos drop constraint if exists photos_phase_chk;
alter table public.photos add constraint photos_phase_chk check (phase is null or phase in ('avant', 'pendant', 'apres', 'client', 'documents', 'calibrage'));
alter table public.photos drop constraint if exists photos_meta_limits_chk;
alter table public.photos add constraint photos_meta_limits_chk check (length(coalesce(user_agent, '')) <= 300 and length(coalesce(checklist_item, '')) <= 80);
-- Une photo déposée par le client n'a pas d'auteur connecté
alter table public.photos alter column user_id drop not null;
alter table public.photos drop constraint if exists photos_user_chk;
alter table public.photos add constraint photos_user_chk check (user_id is not null or origine = 'client');

-- Photos existantes : on complète phase et « GPS non disponible » (les photos sont non modifiables : le déclencheur est suspendu le temps du calcul)
do $m$ begin
  alter table public.photos disable trigger photos_no_update;
  update public.photos set gps_indisponible = true where lat is null or lng is null;
  update public.photos set phase = case
      when step_key like 'av\_%' then 'avant' when step_key like 'pe\_%' then 'pendant' when step_key like 'ap\_%' then 'apres'
      when step_key like 'cal\_%' then 'calibrage' when step_key like 'doc\_%' then 'documents' end
    where phase is null;
  alter table public.photos enable trigger photos_no_update;
end $m$;

-- ===== Checklist : résultat par élément =====
alter table public.checklist_items add column if not exists resultat text;
alter table public.checklist_items add column if not exists photo_id uuid references public.photos(id) on delete set null;
alter table public.checklist_items drop constraint if exists items_resultat_chk;
alter table public.checklist_items add constraint items_resultat_chk check (resultat is null or resultat in ('ok', 'ko', 'na'));
-- resultat null + done = true : élément validé avant cette migration (équivaut à « ok »)

-- ===== Documents : catégories et source =====
alter table public.dossier_documents add column if not exists source text;
alter table public.dossier_documents drop constraint if exists dossier_documents_source_chk;
alter table public.dossier_documents add constraint dossier_documents_source_chk check (source is null or source in ('reseauglass', 'glassconnect', 'autre'));
alter table public.dossier_documents drop constraint if exists dossier_documents_kind_check;
alter table public.dossier_documents add constraint dossier_documents_kind_check check (kind in (
  'cession', 'ordre', 'devis', 'facture', 'attestation_garantie', 'accord', 'preuve_notif', 'rapport_calibrage', 'echange', 'autre',
  'ordre_reparation', 'signe_electroniquement', 'pv_livraison'));
-- ===== 19_roles_operateur.sql =====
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
-- ===== 20_statuts.sql =====
-- Étape 20 (lot 0) : statuts (une seule source), vue simplifiée du technicien, forçage tracé. Rejouable. À lancer après 19_roles_operateur.sql.
-- Retour arrière : down/20_statuts.down.sql
--  * table `statuts` : liste, ordre et libellé technicien de chaque statut (remplace la contrainte CHECK et le tableau codé en dur)
--  * « En cours » (ancien) devient « Avant pose » ; la valeur « En cours » reste acceptée (obsolète)
--  * le statut ne change que par advance_status (automatique) ou force_status (super administrateur, motif obligatoire)
--  * le technicien ne reçoit plus le statut brut : sa vue expose `statut_technicien`

create table if not exists public.statuts (
  key text primary key,
  ordre integer,                                    -- rang dans le parcours ; null = hors parcours (Annulé)
  technicien text not null check (technicien in ('Ouvert', 'Avant pose', 'Pendant pose', 'Après pose', 'Posé', 'Clos')),
  legacy boolean not null default false             -- obsolète : accepté en base, jamais proposé
);
alter table public.statuts enable row level security;
drop policy if exists statuts_select on public.statuts;
create policy statuts_select on public.statuts for select to authenticated using (true);   -- aucune écriture par l'API
revoke all on public.statuts from anon;
revoke insert, update, delete on public.statuts from authenticated;

insert into public.statuts (key, ordre, technicien, legacy) values
  ('Nouveau', 10, 'Ouvert', false),
  ('Infos client reçues', 20, 'Ouvert', false),
  ('Garantie vérifiée', 30, 'Ouvert', false),
  ('Accord assureur', 40, 'Ouvert', false),
  ('Planifié', 50, 'Ouvert', false),
  ('En cours', 55, 'Avant pose', true),
  ('Avant pose', 60, 'Avant pose', false),
  ('Pendant pose', 70, 'Pendant pose', false),
  ('Après pose', 80, 'Après pose', false),
  ('Posé', 90, 'Posé', false),
  ('Facturé', 100, 'Posé', false),
  ('Payé', 110, 'Posé', false),
  ('Clos', 120, 'Clos', false),
  ('Annulé', null, 'Clos', false)
on conflict (key) do update set ordre = excluded.ordre, technicien = excluded.technicien, legacy = excluded.legacy;

-- La contrainte CHECK est remplacée par une clé étrangère vers la table de référence
alter table public.dossiers drop constraint if exists dossiers_statut_check;
alter table public.dossiers drop constraint if exists dossiers_statut_fk;
alter table public.dossiers add constraint dossiers_statut_fk foreign key (statut) references public.statuts(key) on update cascade;

-- Dossiers existants « En cours » → « Avant pose » (tracé dans le journal par le déclencheur habituel)
update public.dossiers set statut = 'Avant pose' where statut = 'En cours';

-- Plaque facultative à l'ouverture (saisie minimale), exigée à partir de « Planifié »
alter table public.dossiers alter column plaque drop not null;
alter table public.dossiers drop constraint if exists dossiers_plaque_requise_chk;
alter table public.dossiers add constraint dossiers_plaque_requise_chk
  check (plaque is not null or statut in ('Nouveau', 'Infos client reçues', 'Garantie vérifiée', 'Accord assureur', 'Annulé'));

create or replace function public.statut_ordre(p_statut text) returns integer
language sql stable as $$ select ordre from public.statuts where key = p_statut $$;

create or replace function public.dossier_closed(p_dossier uuid) returns boolean language sql stable security definer set search_path = public as
$$ select coalesce((select statut in ('Clos', 'Payé', 'Facturé', 'Annulé') from public.dossiers where id = p_dossier), false) $$;

-- Preuves minimales côté serveur. Phases : avant, pendant (photos pe_*), apres (pe_* + ap_*, comme avant le lot 0)
create or replace function public.tech_has_photos(p_dossier uuid, p_phase text) returns boolean
language sql stable security definer set search_path = public as
$$ select not exists (
     select unnest(case p_phase
        when 'avant' then array['av_face', 'av_vin', 'av_dommage_large', 'av_dommage_zoom', 'av_carrosserie']
                          || case when (select equipements ->> 'camera_adas' from public.dossiers where id = p_dossier) = 'oui' then array['av_camera'] else array[]::text[] end
        when 'pendant' then array['pe_feuillure', 'pe_etiquette', 'pe_cordon']
        else array['pe_feuillure', 'pe_etiquette', 'pe_cordon', 'ap_pose', 'ap_vin', 'ap_moulures'] end)
     except select step_key from public.photos where dossier_id = p_dossier) $$;

-- ===== Garde de la table dossiers =====
--  * le statut ne se modifie jamais par UPDATE direct (même super administrateur) : uniquement advance_status / force_status
--  * super administrateur et opérateur modifient le reste ; les autres rôles n'ont aucun accès en écriture
create or replace function public.dossiers_guard() returns trigger language plpgsql as
$$ begin
  if new.numero is distinct from old.numero then raise exception 'Le numéro de dossier est immuable'; end if;
  if new.created_by is distinct from old.created_by then raise exception 'Créateur immuable'; end if;
  if current_user not in ('authenticated', 'anon') then return new; end if; -- appel interne (fonctions de l'application)
  if new.statut is distinct from old.statut then raise exception 'Le statut ne se modifie que par les fonctions dédiées (avancer ou forcer)'; end if;
  if not public.is_staff() then raise exception 'Modification réservée à l''administrateur'; end if;
  return new;
end $$;

-- À la création, le statut est « Nouveau » (un autre statut passe par advance_status / force_status)
create or replace function public.dossiers_guard_insert() returns trigger language plpgsql as
$$ begin
  if current_user in ('authenticated', 'anon') and new.statut <> 'Nouveau' then raise exception 'Un dossier démarre au statut « Nouveau »'; end if;
  return new;
end $$;
drop trigger if exists dossiers_guard_insert on public.dossiers;
create trigger dossiers_guard_insert before insert on public.dossiers for each row execute function public.dossiers_guard_insert();

-- ===== Avance automatique (jamais en arrière) =====
--  super administrateur : toute étape du parcours. Opérateur : étapes de gestion. Technicien : Avant pose / Pendant pose / Après pose / Posé avec preuves.
--  « Annulé » et les statuts obsolètes ne s'obtiennent pas par cette fonction.
create or replace function public.advance_status(p_dossier uuid, p_target text, p_lat double precision default null, p_lng double precision default null, p_acc real default null)
returns text language plpgsql security definer set search_path = public as
$$ declare
  d public.dossiers; ci int; ti int; leg boolean;
begin
  if not public.can_access_dossier(p_dossier) then raise exception 'accès refusé'; end if;
  if not public.valid_gps(p_lat, p_lng) then raise exception 'position invalide'; end if;
  select * into d from public.dossiers where id = p_dossier;
  select ordre, legacy into ti, leg from public.statuts where key = p_target;
  if not found then raise exception 'statut inconnu'; end if;
  if leg then raise exception 'Statut obsolète'; end if;
  if ti is null then raise exception 'Statut réservé à l''administrateur'; end if;
  ci := public.statut_ordre(d.statut);
  if ci is null then return d.statut; end if;        -- dossier annulé : il n'avance plus
  if ti <= ci then return d.statut; end if;
  if ti >= 50 and d.plaque is null then raise exception 'Plaque d''immatriculation requise'; end if;
  if public.is_admin() then null;
  elsif public.is_operateur() then
    if p_target <> all (array['Infos client reçues', 'Garantie vérifiée', 'Accord assureur', 'Planifié', 'Facturé', 'Payé', 'Clos']) then
      raise exception 'Statut réservé au technicien ou à l''administrateur';
    end if;
  else
    if d.sent_to_tech_at is null then raise exception 'Dossier non envoyé'; end if;
    if p_target = 'Avant pose' then null;
    elsif p_target = 'Pendant pose' then
      if not public.tech_has_photos(p_dossier, 'avant') then raise exception 'Étapes obligatoires manquantes'; end if;
    elsif p_target = 'Après pose' then
      if not public.tech_has_photos(p_dossier, 'pendant') then raise exception 'Étapes obligatoires manquantes'; end if;
    elsif p_target = 'Posé' then
      if not public.tech_has_photos(p_dossier, 'apres') then raise exception 'Étapes obligatoires manquantes'; end if;
    else raise exception 'Statut réservé à l''administrateur'; end if;
  end if;
  perform set_config('app.status_action', 'avance', true);   -- (n'autorise rien : sert seulement à étiqueter le journal)
  perform set_config('app.status_motif', '', true);
  update public.dossiers set statut = p_target, geo_lat = p_lat, geo_lng = p_lng, geo_acc = p_acc where id = p_dossier;
  perform set_config('app.status_action', '', true);
  return p_target;
end $$;

-- ===== Forçage : super administrateur uniquement, motif obligatoire, tracé (action « statut_force ») =====
create or replace function public.force_status(p_dossier uuid, p_statut text, p_motif text,
  p_lat double precision default null, p_lng double precision default null, p_acc real default null)
returns text language plpgsql security definer set search_path = public as
$$ declare d public.dossiers; m text := btrim(coalesce(p_motif, ''));
begin
  if not public.is_super_admin() then raise exception 'Forcer un statut est réservé au super administrateur'; end if;
  if length(m) < 3 then raise exception 'Un motif est obligatoire pour forcer un statut'; end if;
  if length(m) > 500 then raise exception 'Motif trop long'; end if;
  if not public.valid_gps(p_lat, p_lng) then raise exception 'position invalide'; end if;
  if not exists (select 1 from public.statuts where key = p_statut and not legacy) then raise exception 'Statut inconnu ou obsolète'; end if;
  select * into d from public.dossiers where id = p_dossier for update;
  if not found then raise exception 'dossier introuvable'; end if;
  if d.statut = p_statut then raise exception 'Le dossier est déjà à ce statut'; end if;
  if coalesce(public.statut_ordre(p_statut), 0) >= 50 and d.plaque is null then raise exception 'Plaque d''immatriculation requise'; end if;
  perform set_config('app.status_action', 'force', true);
  perform set_config('app.status_motif', m, true);
  update public.dossiers set statut = p_statut, geo_lat = p_lat, geo_lng = p_lng, geo_acc = p_acc where id = p_dossier;
  perform set_config('app.status_action', '', true);
  perform set_config('app.status_motif', '', true);
  return p_statut;
end $$;

-- ===== Vue du technicien : statut simplifié, jamais le statut brut (Facturé, Payé…) =====
drop view if exists public.dossiers_tech;
create view public.dossiers_tech with (security_barrier = true) as
select d.id, d.numero, s.technicien as statut_technicien, d.statut_change_at, d.technicien_id, d.created_at, d.updated_at,
       d.plaque, d.vin, d.marque, d.modele, d.annee, d.finition, d.equipements,
       d.client_nom, d.client_prenom, d.client_telephone, d.client_adresse,
       d.ref_pare_brise, d.date_intervention, d.heure_intervention, d.creneau, d.calibrage_requis, d.calibrage_statut,
       d.calibration_status, d.calibration_note, d.calibration_at,
       d.sent_to_tech_at, d.tech_seen_at, d.tech_done_at, d.sent_to_calibreur_at,
       case when d.franchise is not null then 0::numeric end as franchise,
       case when d.date_declaration is not null then date '1970-01-01' end as date_declaration,
       d.calibration_conforme
  from public.dossiers d
  left join public.statuts s on s.key = d.statut
 where d.technicien_id = auth.uid() and public.is_active();
revoke all on public.dossiers_tech from public, anon, authenticated;
grant select on public.dossiers_tech to authenticated;

revoke execute on function public.statut_ordre(text), public.force_status(uuid, text, text, double precision, double precision, real),
  public.dossiers_guard_insert() from public, anon;
grant execute on function public.statut_ordre(text), public.force_status(uuid, text, text, double precision, double precision, real) to authenticated;
-- ===== 21_audit_liens.sql =====
-- Étape 21 (lot 0) : journal d'audit enrichi, preuves photo/checklist côté serveur, liens client à jeton. Rejouable. À lancer après 20_statuts.sql.
-- Retour arrière : down/21_audit_liens.down.sql
-- Le journal reste immuable (aucune écriture par l'API, aucune modification, aucun effacement) ; ses nouvelles colonnes sont remplies par les déclencheurs.

-- ===== Journal : motif, statut avant/après, navigateur =====
alter table public.audit_log add column if not exists motif text;
alter table public.audit_log add column if not exists statut_avant text;
alter table public.audit_log add column if not exists statut_apres text;
alter table public.audit_log add column if not exists user_agent text;
alter table public.audit_log drop constraint if exists audit_limits_chk;
alter table public.audit_log add constraint audit_limits_chk check (length(coalesce(motif, '')) <= 500 and length(coalesce(user_agent, '')) <= 300);

-- Navigateur de l'appelant, lu dans l'en-tête de la requête (jamais fourni par le client dans le corps)
create or replace function public.request_user_agent() returns text language plpgsql stable as
$$ declare ua text;
begin
  begin ua := nullif(current_setting('request.headers', true), '')::json ->> 'user-agent';
  exception when others then ua := null; end;
  return left(ua, 300);
end $$;

create or replace function public.audit_log_ua() returns trigger language plpgsql as
$$ begin new.user_agent := coalesce(new.user_agent, public.request_user_agent()); return new; end $$;
drop trigger if exists audit_set_ua on public.audit_log;
create trigger audit_set_ua before insert on public.audit_log for each row execute function public.audit_log_ua();

-- Action « statut_force » (avec motif) pour un forçage ; « statut » pour une avance automatique
create or replace function public.dossiers_audit() returns trigger
language plpgsql security definer set search_path = public as
$$ declare changed text[];
begin
  if tg_op = 'INSERT' then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'creation', jsonb_build_object('numero', new.numero), new.geo_lat, new.geo_lng, new.geo_acc);
    return new;
  elsif tg_op = 'DELETE' then
    insert into audit_log (dossier_id, user_id, action, details)
    values (old.id, auth.uid(), 'dossier_supprime', jsonb_build_object('numero', old.numero));
    return old;
  end if;
  if new.statut is distinct from old.statut then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy, motif, statut_avant, statut_apres)
    values (new.id, auth.uid(), case when current_setting('app.status_action', true) = 'force' then 'statut_force' else 'statut' end,
            jsonb_build_object('de', old.statut, 'vers', new.statut), new.geo_lat, new.geo_lng, new.geo_acc,
            nullif(current_setting('app.status_motif', true), ''), old.statut, new.statut);
  end if;
  select array_agg(n.key order by n.key) into changed
    from jsonb_each(to_jsonb(new)) n join jsonb_each(to_jsonb(old)) o using (key)
   where n.value is distinct from o.value
     and n.key not in ('updated_at', 'statut_change_at', 'geo_lat', 'geo_lng', 'geo_acc', 'statut',
                       'sent_to_tech_at', 'tech_seen_at', 'tech_done_at', 'sent_to_calibreur_at',
                       'calibration_status', 'calibration_note', 'calibration_at', 'calibration_by', 'calibration_conforme');
  if changed is not null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'modification', jsonb_build_object('champs', to_jsonb(changed)), new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  if new.sent_to_tech_at is distinct from old.sent_to_tech_at and new.sent_to_tech_at is not null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'envoi_technicien', null, new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  if new.tech_seen_at is distinct from old.tech_seen_at and old.tech_seen_at is null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'ouverture_technicien', null, new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  if new.tech_done_at is distinct from old.tech_done_at then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), case when new.tech_done_at is not null then 'intervention_terminee' else 'intervention_rouverte' end, null, new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  if new.sent_to_calibreur_at is distinct from old.sent_to_calibreur_at and new.sent_to_calibreur_at is not null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'envoi_calibreur', null, new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  if new.calibration_at is distinct from old.calibration_at and new.calibration_at is not null then
    insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
    values (new.id, auth.uid(), 'calibrage', jsonb_build_object('resultat', new.calibration_status, 'conforme_constructeur', new.calibration_conforme), new.geo_lat, new.geo_lng, new.geo_acc);
  end if;
  return new;
end $$;

-- RGPD : l'anonymisation d'un dossier supprimé efface aussi le motif et le navigateur
create or replace function public.purge_audit(p_dossier uuid) returns integer
language plpgsql security definer set search_path = public as
$$ declare n integer;
begin
  if not public.is_admin() then raise exception 'accès refusé'; end if;
  if exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'Le dossier existe encore : supprime-le d''abord'; end if;
  perform set_config('app.audit_purge', '1', true);
  update public.audit_log set details = jsonb_build_object('anonymise', true), lat = null, lng = null, accuracy = null, user_id = null, motif = null, user_agent = null where dossier_id = p_dossier;
  get diagnostics n = row_count;
  perform set_config('app.audit_purge', '', true);
  return n;
end $$;

-- ===== Checklist : un défaut (KO) exige une photo de ce dossier =====
create or replace function public.items_check() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if not public.is_end_user() then return new; end if;
  if public.dossier_closed(new.dossier_id) and not public.is_admin() then raise exception 'Dossier clôturé'; end if;
  if new.step_key = 'p4_calibrage' and not public.is_admin() then raise exception 'Étape réservée au calibreur'; end if;
  if new.resultat = 'ko' and new.photo_id is null then raise exception 'Une photo est obligatoire pour signaler un défaut (KO)'; end if;
  if new.photo_id is not null and not exists (select 1 from public.photos p where p.id = new.photo_id and p.dossier_id = new.dossier_id) then
    raise exception 'Photo invalide pour cet élément';
  end if;
  if new.done_at > now() + interval '5 minutes' then new.done_at := now(); end if;
  new.synced_at := now();
  return new;
end $$;

create or replace function public.items_audit() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  insert into audit_log (dossier_id, user_id, action, details, lat, lng, accuracy)
  values (new.dossier_id, new.done_by, case when new.done then 'etape_validee' else 'etape_annulee' end,
          jsonb_strip_nulls(jsonb_build_object('etape', new.step_label, 'resultat', new.resultat)), new.lat, new.lng, new.accuracy);
  return new;
end $$;

-- ===== Photos : le serveur complète et impose les métadonnées de preuve =====
create or replace function public.photo_hidden_from_technician(step text) returns boolean language sql immutable as
$$ select step in ('cl_memo_assurance') $$;   -- mémo / carte verte du client : jamais visible du technicien

create or replace function public.photos_check() returns trigger
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers;
begin
  select * into d from public.dossiers where id = new.dossier_id;
  if not found then raise exception 'dossier introuvable'; end if;
  new.gps_indisponible := (new.lat is null or new.lng is null);
  new.phase := coalesce(new.phase, case
      when new.step_key like 'av\_%' then 'avant' when new.step_key like 'pe\_%' then 'pendant' when new.step_key like 'ap\_%' then 'apres'
      when new.step_key like 'cal\_%' then 'calibrage' when new.step_key like 'doc\_%' then 'documents' when new.step_key like 'cl\_%' then 'client' end);
  if not public.is_end_user() then
    new.plaque := coalesce(new.plaque, d.plaque, 'SANS PLAQUE'); new.numero := coalesce(new.numero, d.numero);
    return new;
  end if;
  if d.statut in ('Clos', 'Payé', 'Facturé', 'Annulé') and not public.is_admin() then raise exception 'Dossier clôturé'; end if;
  new.user_id := auth.uid(); new.plaque := coalesce(d.plaque, 'SANS PLAQUE'); new.numero := d.numero; new.server_time := now();
  new.origine := case when public.is_staff() then 'admin' when public.is_calibreur() then 'calibreur' else 'technicien' end;
  new.user_agent := left(coalesce(nullif(new.user_agent, ''), public.request_user_agent()), 300);
  if new.device_time > now() + interval '5 minutes' then raise exception 'Heure de capture invalide'; end if;
  if new.path_original <> new.dossier_id::text || '/' || new.id::text || '/original.jpg'
     or new.path_stamped <> new.dossier_id::text || '/' || new.id::text || '/stamped.jpg'
     or (new.path_calibreur is not null and new.path_calibreur <> new.dossier_id::text || '/' || new.id::text || '/calibreur.jpg') then
    raise exception 'Chemin de fichier invalide';
  end if;
  return new;
end $$;

-- Lecture : le mémo d'assurance du client est caché au technicien (interne : tout)
drop policy if exists photos_select on public.photos;
create policy photos_select on public.photos for select to authenticated
  using (public.can_access_dossier(dossier_id) and (public.is_staff() or not public.photo_hidden_from_technician(step_key)));
drop policy if exists photos_files_select on storage.objects;
create policy photos_files_select on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (
    (public.can_access_dossier(((storage.foldername(name))[1])::uuid)
      and (public.is_staff() or not exists (select 1 from public.photos p
            where p.dossier_id = ((storage.foldername(name))[1])::uuid and name in (p.path_original, p.path_stamped, p.path_calibreur)
              and public.photo_hidden_from_technician(p.step_key))))
    or public.calibreur_file_ok('photos', name)));
-- Écriture : les photos « client » (cl_*) ne sont ajoutées que par l'interne (ou par le portail, hors API utilisateur)
drop policy if exists photos_insert on public.photos;
create policy photos_insert on public.photos for insert to authenticated with check (
  user_id = auth.uid() and (
    (step_key not like 'cal\_%' and step_key not like 'cl\_%' and public.can_access_dossier(dossier_id))
    or (step_key like 'cl\_%' and public.is_staff())
    or (step_key like 'cal\_%' and (public.is_admin() or public.can_calibrate(dossier_id)))));

-- ===== Liens client à jeton (le jeton en clair n'est jamais stocké : empreinte SHA-256 seulement) =====
create table if not exists public.client_tokens (
  id uuid primary key default gen_random_uuid(),
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days'),
  sent_at timestamptz,
  sent_channel text check (sent_channel is null or sent_channel in ('email', 'sms', 'email+sms', 'manuel')),
  revoked_at timestamptz,
  revoked_by uuid references auth.users(id) on delete set null,
  last_used_at timestamptz,
  use_count integer not null default 0,
  check (expires_at > created_at)
);
create index if not exists client_tokens_dossier_idx on public.client_tokens (dossier_id, created_at desc);
create unique index if not exists client_tokens_one_active on public.client_tokens (dossier_id) where revoked_at is null;
alter table public.client_tokens enable row level security;
drop policy if exists client_tokens_select on public.client_tokens;
create policy client_tokens_select on public.client_tokens for select to authenticated using (public.is_staff());
revoke all on public.client_tokens from anon;
revoke insert, update, delete on public.client_tokens from authenticated;   -- tout passe par les fonctions ci-dessous (ou par le portail, avec la clé de service)

create or replace function public.client_tokens_guard() returns trigger language plpgsql as
$$ begin
  if new.token_hash is distinct from old.token_hash or new.dossier_id is distinct from old.dossier_id then raise exception 'Jeton immuable'; end if;
  return new;
end $$;
drop trigger if exists client_tokens_guard on public.client_tokens;
create trigger client_tokens_guard before update on public.client_tokens for each row execute function public.client_tokens_guard();

create or replace function public.client_tokens_audit() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.sent_at is distinct from old.sent_at and new.sent_at is not null then
    insert into audit_log (dossier_id, user_id, action, details) values (new.dossier_id, auth.uid(), 'lien_envoye',
      jsonb_strip_nulls(jsonb_build_object('canal', new.sent_channel, 'expire_le', new.expires_at)));
  end if;
  if new.revoked_at is distinct from old.revoked_at and new.revoked_at is not null then
    insert into audit_log (dossier_id, user_id, action, details) values (new.dossier_id, auth.uid(), 'lien_revoque', null);
  end if;
  return new;
end $$;
drop trigger if exists client_tokens_audit on public.client_tokens;
create trigger client_tokens_audit after update on public.client_tokens for each row execute function public.client_tokens_audit();

-- Émet un nouveau lien (empreinte calculée par l'appelant) ; les liens précédents du dossier sont révoqués
create or replace function public.issue_client_token(p_dossier uuid, p_hash text, p_ttl_days integer default 7) returns uuid
language plpgsql security definer set search_path = public as
$$ declare tid uuid;
begin
  if not public.is_staff() then raise exception 'accès refusé'; end if;
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then raise exception 'empreinte invalide'; end if;
  if p_ttl_days is null or p_ttl_days not between 1 and 90 then raise exception 'Durée de validité : 1 à 90 jours'; end if;
  if not exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  update public.client_tokens set revoked_at = now(), revoked_by = auth.uid() where dossier_id = p_dossier and revoked_at is null;
  insert into public.client_tokens (dossier_id, token_hash, expires_at) values (p_dossier, p_hash, now() + make_interval(days => p_ttl_days)) returning id into tid;
  return tid;
end $$;

create or replace function public.revoke_client_token(p_id uuid) returns void
language plpgsql security definer set search_path = public as
$$ begin
  if not public.is_staff() then raise exception 'accès refusé'; end if;
  update public.client_tokens set revoked_at = now(), revoked_by = auth.uid() where id = p_id and revoked_at is null;
end $$;

create or replace function public.mark_client_token_sent(p_id uuid, p_channel text) returns void
language plpgsql security definer set search_path = public as
$$ begin
  if not public.is_staff() then raise exception 'accès refusé'; end if;
  if p_channel not in ('email', 'sms', 'email+sms', 'manuel') then raise exception 'canal invalide'; end if;
  update public.client_tokens set sent_at = now(), sent_channel = p_channel where id = p_id and revoked_at is null and expires_at > now();
  if not found then raise exception 'Lien introuvable, révoqué ou expiré'; end if;
end $$;

revoke execute on function public.request_user_agent(), public.photo_hidden_from_technician(text),
  public.issue_client_token(uuid, text, integer), public.revoke_client_token(uuid), public.mark_client_token_sent(uuid, text),
  public.audit_log_ua(), public.client_tokens_guard(), public.client_tokens_audit() from public, anon;
grant execute on function public.request_user_agent(), public.photo_hidden_from_technician(text),
  public.issue_client_token(uuid, text, integer), public.revoke_client_token(uuid), public.mark_client_token_sent(uuid, text) to authenticated;


-- ===== 22_portail.sql =====
-- Étape 22 : portail client (lien à jeton, sans compte). Rejouable. À lancer après 21_audit_liens.sql.
-- Le portail est une Edge Function (supabase/functions/client-portal) qui utilise la clé de service : ces fonctions ne sont exécutables
-- que par `service_role`. Le client n'a AUCUN accès direct à la base ; il ne voit que les champs du formulaire, l'état de ses photos et leur complétude.
--  * portal_hit            : limitation de fréquence (compteurs par fenêtre, sans adresse IP en clair : l'appelant envoie une empreinte)
--  * portal_open           : jeton (empreinte) → dossier, si le lien est actif et le dossier non clôturé
--  * portal_state          : formulaire, complétude, état de chaque photo (jamais statut, montants, documents, RéseauGlass / GlassConnect)
--  * portal_save_form      : enregistre les champs du formulaire client (liste blanche, validés)
--  * portal_register_photo : enregistre une photo déposée par le client (origine « client », quotas)
--  * review_client_photo   : pré-diagnostic interne (valider / demander une autre photo)
--  * client_completude     : « x/6 éléments reçus » pour l'écran interne

-- ===== Limitation de fréquence =====
create table if not exists public.portal_rate (
  bucket text not null check (length(bucket) <= 100),
  window_start timestamptz not null,
  hits integer not null default 0,
  primary key (bucket, window_start)
);
alter table public.portal_rate enable row level security;   -- aucune policy : fonctions uniquement
revoke all on public.portal_rate from public, anon, authenticated;

create or replace function public.portal_hit(p_bucket text, p_limit integer, p_window_s integer) returns boolean
language plpgsql security definer set search_path = public as
$$ declare w timestamptz; n integer;
begin
  if p_bucket is null or length(p_bucket) > 100 or p_limit is null or p_limit < 1 or p_window_s is null or p_window_s not between 1 and 86400 then
    raise exception 'paramètres invalides';
  end if;
  w := to_timestamp(floor(extract(epoch from now()) / p_window_s) * p_window_s);
  insert into public.portal_rate (bucket, window_start, hits) values (p_bucket, w, 1)
    on conflict (bucket, window_start) do update set hits = public.portal_rate.hits + 1 returning hits into n;
  if random() < 0.02 then delete from public.portal_rate where window_start < now() - interval '2 days'; end if;
  return n <= p_limit;
end $$;

-- ===== Pré-diagnostic : décisions de l'interne sur les photos du client =====
create table if not exists public.client_photo_reviews (
  id uuid primary key default gen_random_uuid(),
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  slot text not null check (slot ~ '^cl_(vin|carte_grise|memo_assurance|bris_[1-6])$'),
  decision text not null check (decision in ('valide', 'a_refaire')),
  message text check (message is null or length(message) between 3 and 300),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  check (decision = 'valide' or message is not null)
);
create index if not exists client_photo_reviews_idx on public.client_photo_reviews (dossier_id, slot, created_at desc);
alter table public.client_photo_reviews enable row level security;
drop policy if exists client_photo_reviews_select on public.client_photo_reviews;
create policy client_photo_reviews_select on public.client_photo_reviews for select to authenticated using (public.is_staff());
revoke all on public.client_photo_reviews from anon;
revoke insert, update, delete on public.client_photo_reviews from authenticated;   -- écriture par review_client_photo uniquement

-- Une décision est un fait : non modifiable
create or replace function public.client_photo_reviews_immutable() returns trigger language plpgsql as
$$ begin raise exception 'décision non modifiable'; end $$;
drop trigger if exists client_photo_reviews_no_change on public.client_photo_reviews;
create trigger client_photo_reviews_no_change before update on public.client_photo_reviews for each row execute function public.client_photo_reviews_immutable();

-- ===== Complétude : 6 éléments attendus (VIN, carte grise, mémo d'assurance, 3 angles du bris de glace) =====
-- statut d'une pièce : manquante · recue · validee · a_refaire (message de l'interne, tant que le client n'a pas redéposé)
create or replace function public.portal_completude(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare
  slots text[] := array['cl_vin', 'cl_carte_grise', 'cl_memo_assurance', 'cl_bris_1', 'cl_bris_2', 'cl_bris_3', 'cl_bris_4', 'cl_bris_5', 'cl_bris_6'];
  s text; n integer; lastp timestamptz; r public.client_photo_reviews; st text; msg text;
  out jsonb := '[]'::jsonb; recus integer := 0; d public.dossiers; formok boolean;
begin
  foreach s in array slots loop
    select count(*), max(p.server_time) into n, lastp from public.photos p where p.dossier_id = p_dossier and p.step_key = s and p.origine = 'client';
    select * into r from public.client_photo_reviews x where x.dossier_id = p_dossier and x.slot = s order by x.created_at desc limit 1;
    st := case when n = 0 then 'manquante' else 'recue' end; msg := null;
    if found and (lastp is null or r.created_at >= lastp) then
      if r.decision = 'a_refaire' then st := 'a_refaire'; msg := r.message; elsif n > 0 then st := 'validee'; end if;
    end if;
    if array_position(slots, s) <= 6 and n > 0 and st <> 'a_refaire' then recus := recus + 1; end if;
    out := out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('slot', s, 'photos', n, 'statut', st, 'message', msg)));
  end loop;
  select * into d from public.dossiers where id = p_dossier;
  formok := coalesce(btrim(d.client_nom), '') <> '' and coalesce(btrim(d.client_prenom), '') <> '' and coalesce(btrim(d.client_email), '') <> ''
        and coalesce(btrim(d.client_telephone), '') <> '' and coalesce(btrim(d.client_adresse), '') <> '' and coalesce(d.plaque, '') <> ''
        and coalesce(btrim(d.assureur), '') <> '' and coalesce(btrim(d.n_contrat), '') <> '';
  return jsonb_build_object('recus', recus, 'attendus', 6, 'form_ok', formok, 'slots', out);
end $$;

create or replace function public.client_completude(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ begin
  if not public.is_staff() then raise exception 'accès refusé'; end if;
  return public.portal_completude(p_dossier);
end $$;

-- ===== Portail =====
create or replace function public.portal_open(p_hash text) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare t public.client_tokens;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into t from public.client_tokens where token_hash = p_hash and revoked_at is null and expires_at > now();
  if not found then return null; end if;
  if public.dossier_closed(t.dossier_id) then return null; end if;
  update public.client_tokens set last_used_at = now(), use_count = use_count + 1 where id = t.id;
  return jsonb_build_object('token_id', t.id, 'dossier_id', t.dossier_id, 'expires_at', t.expires_at);
end $$;

create or replace function public.portal_state(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare d public.dossiers;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found then return null; end if;
  return jsonb_build_object(
    'form', jsonb_build_object('nom', d.client_nom, 'prenom', d.client_prenom, 'email', d.client_email, 'telephone', d.client_telephone,
      'adresse', d.client_adresse, 'immatriculation', d.plaque, 'vin', d.vin, 'assureur', d.assureur, 'n_contrat', d.n_contrat,
      'contexte_sinistre', d.contexte_sinistre),
    'completude', public.portal_completude(p_dossier));
end $$;

-- Liste blanche des champs ; une valeur vide n'efface jamais une donnée existante
create or replace function public.portal_save_form(p_dossier uuid, p_form jsonb) returns void
language plpgsql security definer set search_path = public as
$$ declare
  v_nom text; v_prenom text; v_email text; v_tel text; v_adr text; v_plaque text; v_vin text; v_ass text; v_contrat text; v_ctx text;
  champs text[] := array[]::text[];
  g constant text := 'Valeur invalide : ';
begin
  if p_form is null or jsonb_typeof(p_form) <> 'object' then raise exception 'Formulaire invalide'; end if;
  if not exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  v_nom := nullif(btrim(p_form ->> 'nom'), ''); v_prenom := nullif(btrim(p_form ->> 'prenom'), '');
  v_email := lower(nullif(btrim(p_form ->> 'email'), '')); v_tel := nullif(btrim(p_form ->> 'telephone'), '');
  v_adr := nullif(btrim(p_form ->> 'adresse'), ''); v_plaque := upper(nullif(btrim(p_form ->> 'immatriculation'), ''));
  v_vin := upper(nullif(btrim(p_form ->> 'vin'), '')); v_ass := nullif(btrim(p_form ->> 'assureur'), '');
  v_contrat := nullif(btrim(p_form ->> 'n_contrat'), ''); v_ctx := nullif(btrim(p_form ->> 'contexte_sinistre'), '');
  if v_nom is not null and length(v_nom) > 120 then raise exception '%nom', g; end if;
  if v_prenom is not null and length(v_prenom) > 120 then raise exception '%prénom', g; end if;
  if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$') then raise exception '%e-mail', g; end if;
  if v_tel is not null and (length(v_tel) > 30 or v_tel !~ '^[0-9+ .()-]{6,30}$') then raise exception '%téléphone', g; end if;
  if v_adr is not null and length(v_adr) > 300 then raise exception '%adresse', g; end if;
  if v_plaque is not null and v_plaque !~ '^[A-Z]{2}-[0-9]{3}-[A-Z]{2}$' then raise exception '%immatriculation (format AA-123-AA)', g; end if;
  if v_vin is not null and v_vin !~ '^[A-HJ-NPR-Z0-9]{17}$' then raise exception '%VIN (17 caractères, sans I, O ni Q)', g; end if;
  if v_ass is not null and length(v_ass) > 120 then raise exception '%assureur', g; end if;
  if v_contrat is not null and length(v_contrat) > 60 then raise exception '%numéro de contrat', g; end if;
  if v_ctx is not null and length(v_ctx) > 4000 then raise exception '%contexte du sinistre', g; end if;

  if v_nom is not null then champs := array_append(champs, 'nom'); end if;
  if v_prenom is not null then champs := array_append(champs, 'prenom'); end if;
  if v_email is not null then champs := array_append(champs, 'email'); end if;
  if v_tel is not null then champs := array_append(champs, 'telephone'); end if;
  if v_adr is not null then champs := array_append(champs, 'adresse'); end if;
  if v_plaque is not null then champs := array_append(champs, 'immatriculation'); end if;
  if v_vin is not null then champs := array_append(champs, 'vin'); end if;
  if v_ass is not null then champs := array_append(champs, 'assureur'); end if;
  if v_contrat is not null then champs := array_append(champs, 'n_contrat'); end if;
  if v_ctx is not null then champs := array_append(champs, 'contexte_sinistre'); end if;
  if array_length(champs, 1) is null then return; end if;

  update public.dossiers set client_nom = coalesce(v_nom, client_nom), client_prenom = coalesce(v_prenom, client_prenom),
         client_email = coalesce(v_email, client_email), client_telephone = coalesce(v_tel, client_telephone),
         client_adresse = coalesce(v_adr, client_adresse), plaque = coalesce(v_plaque, plaque), vin = coalesce(v_vin, vin),
         assureur = coalesce(v_ass, assureur), n_contrat = coalesce(v_contrat, n_contrat), contexte_sinistre = coalesce(v_ctx, contexte_sinistre)
   where id = p_dossier;
  -- Pas de valeur dans le journal (RGPD) : seulement les champs renseignés. user_id null = le client, via son lien.
  insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, null, 'saisie_client', jsonb_build_object('champs', to_jsonb(champs)));
end $$;

create or replace function public.portal_register_photo(p_dossier uuid, p_id uuid, p_slot text, p_sha text, p_ua text default null) returns void
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers; label text;
begin
  if p_slot is null or p_slot !~ '^cl_(vin|carte_grise|memo_assurance|bris_[1-6])$' then raise exception 'Pièce inconnue'; end if;
  if p_sha is null or p_sha !~ '^[0-9a-f]{64}$' then raise exception 'empreinte invalide'; end if;
  select * into d from public.dossiers where id = p_dossier;
  if not found then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  if (select count(*) from public.photos where dossier_id = p_dossier and origine = 'client') >= 24 then raise exception 'Limite de photos atteinte pour ce dossier'; end if;
  if (select count(*) from public.photos where dossier_id = p_dossier and step_key = p_slot and origine = 'client') >= 4 then raise exception 'Trop de photos pour cette pièce'; end if;
  label := case p_slot when 'cl_vin' then 'VIN (client)' when 'cl_carte_grise' then 'Carte grise (client)' when 'cl_memo_assurance' then 'Mémo d''assurance (client)'
    else 'Bris de glace (client) ' || right(p_slot, 1) end;
  -- Le fichier est unique (pas de version incrustée) : les deux chemins pointent vers lui. Le navigateur du client est celui de la requête.
  insert into public.photos (id, dossier_id, step_key, step_label, user_id, plaque, numero, path_original, path_stamped, sha256, device_time, origine, phase, user_agent)
  values (p_id, p_dossier, p_slot, label, null, coalesce(d.plaque, 'SANS PLAQUE'), d.numero,
          p_dossier::text || '/' || p_id::text || '/original.jpg', p_dossier::text || '/' || p_id::text || '/original.jpg', p_sha, now(), 'client', 'client', left(p_ua, 300));
end $$;

-- ===== Pré-diagnostic (interne) =====
create or replace function public.review_client_photo(p_dossier uuid, p_slot text, p_decision text, p_message text default null) returns void
language plpgsql security definer set search_path = public as
$$ begin
  if not public.is_staff() then raise exception 'accès refusé'; end if;
  if p_decision not in ('valide', 'a_refaire') then raise exception 'décision invalide'; end if;
  if p_decision = 'a_refaire' and length(btrim(coalesce(p_message, ''))) < 3 then raise exception 'Explique au client ce qu''il doit refaire (3 caractères minimum)'; end if;
  if not exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  insert into public.client_photo_reviews (dossier_id, slot, decision, message)
    values (p_dossier, p_slot, p_decision, case when p_decision = 'a_refaire' then left(btrim(p_message), 300) end);
  insert into public.audit_log (dossier_id, user_id, action, details)
    values (p_dossier, auth.uid(), 'diagnostic_photo', jsonb_build_object('piece', p_slot, 'decision', p_decision));
end $$;

-- ===== Droits d'exécution : le portail ne passe que par la clé de service ; l'interne par ses deux fonctions =====
revoke execute on function public.portal_hit(text, integer, integer), public.portal_open(text), public.portal_state(uuid),
  public.portal_save_form(uuid, jsonb), public.portal_register_photo(uuid, uuid, text, text, text), public.portal_completude(uuid),
  public.client_completude(uuid), public.review_client_photo(uuid, text, text, text), public.client_photo_reviews_immutable()
  from public, anon, authenticated;
do $g$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.portal_hit(text, integer, integer), public.portal_open(text), public.portal_state(uuid),
      public.portal_save_form(uuid, jsonb), public.portal_register_photo(uuid, uuid, text, text, text), public.portal_completude(uuid) to service_role;
  end if;
end $g$;
grant execute on function public.client_completude(uuid), public.review_client_photo(uuid, text, text, text) to authenticated;

-- ===== 23_checklist_tech.sql =====
-- Étape 23 (lot B) : checklist technicien AVANT / PENDANT / APRÈS, preuves photo alignées, métadonnées de capture. Additif, rejouable.
-- À lancer après 21_audit_liens.sql. Retour arrière : down/23_checklist_tech.down.sql
--  * photos : origine du GPS (navigateur / EXIF) et mode de capture (appareil photo / galerie)
--  * tech_has_photos : MIROIR de PHOTO_STEPS (src/dossiers/photoSteps.ts, source de vérité) ; le test src/sql/checklistTech.test.ts les compare
--  * modèle de checklist technicien (src/checklist/tech.json, copié ici) : actif ; l'ancien modèle est conservé (désactivé)
--  * contrôle ultrason : photo de l'écran OU attestation (case + nom), heure du serveur ajoutée
--  * calibrage ADAS : la réponse du technicien met à jour dossiers.calibrage_statut

-- ===== Photos : origine du GPS et mode de capture =====
alter table public.photos add column if not exists gps_source text;       -- navigateur | exif (null = GPS non disponible)
alter table public.photos add column if not exists capture_mode text;     -- camera | galerie
alter table public.photos drop constraint if exists photos_gps_source_chk;
alter table public.photos add constraint photos_gps_source_chk check (gps_source is null or gps_source in ('navigateur', 'exif'));
alter table public.photos drop constraint if exists photos_capture_mode_chk;
alter table public.photos add constraint photos_capture_mode_chk check (capture_mode is null or capture_mode in ('camera', 'galerie'));

-- ===== Preuves minimales : photos obligatoires par phase =====
-- avant   : 4 faces du véhicule, pare-brise endommagé (large + gros plan), tableau de bord (+ caméra si ADAS)
-- pendant : baie vide, 4 coins + bords haut / bas de la feuillure, ancien pare-brise, état de la feuillure, cordon, référence du nouveau
-- apres   : pendant + 4 coins, bords haut / bas, photo finale (+ fenêtre de la caméra si ADAS)
create or replace function public.tech_has_photos(p_dossier uuid, p_phase text) returns boolean
language sql stable security definer set search_path = public as
$$ select not exists (
     select unnest(
       case when p_phase = 'avant' then
          array['av_face', 'av_arriere', 'av_cote_g', 'av_cote_d', 'av_dommage_large', 'av_dommage_zoom', 'av_tableau']
          || case when (select equipements ->> 'camera_adas' from public.dossiers where id = p_dossier) = 'oui' then array['av_camera'] else array[]::text[] end
        else
          array['pe_baie', 'pe_coin_hg', 'pe_coin_hd', 'pe_coin_bg', 'pe_coin_bd', 'pe_bord_haut', 'pe_bord_bas', 'pe_ancien', 'pe_feuillure', 'pe_cordon', 'pe_etiquette']
          || case when p_phase = 'pendant' then array[]::text[]
                  else array['ap_coin_hg', 'ap_coin_hd', 'ap_coin_bg', 'ap_coin_bd', 'ap_bord_haut', 'ap_bord_bas', 'ap_finale']
                       || case when (select equipements ->> 'camera_adas' from public.dossiers where id = p_dossier) = 'oui' then array['ap_camera_fenetre'] else array[]::text[] end
             end
        end)
     except select step_key from public.photos where dossier_id = p_dossier) $$;

-- ===== Contrôle ultrason : photo de l'écran OU attestation (case cochée + nom) ; l'heure de l'attestation est celle du serveur =====
create or replace function public.items_tech_check() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if not public.is_end_user() then return new; end if;
  if new.step_key = 'ap_ultrason' and new.done then
    if not (coalesce(new.value ->> 'attestation', '') = 'true' and length(btrim(coalesce(new.value ->> 'nom', ''))) >= 2)
       and not exists (select 1 from public.photos p where p.dossier_id = new.dossier_id and p.step_key = 'ap_ultrason') then
      raise exception 'Contrôle ultrason : photo de l''écran de mesure ou attestation (case cochée et nom) requise';
    end if;
    if new.value is not null then new.value := new.value || jsonb_build_object('horodatage_serveur', now()); end if;
  end if;
  if new.step_key = 'ap_calibrage_adas' and new.done
     and coalesce(new.value ->> 'statut', '') not in ('non_requis', 'realise', 'sous_traite', 'a_planifier') then
    raise exception 'Calibrage ADAS : choix invalide';
  end if;
  return new;
end $$;
drop trigger if exists items_tech_check on public.checklist_items;
create trigger items_tech_check before insert or update on public.checklist_items for each row execute function public.items_tech_check();

-- ===== Calibrage ADAS : la réponse du technicien met à jour le dossier (le technicien n'a aucun droit d'écriture direct sur dossiers) =====
create or replace function public.items_sync_calibrage() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.step_key = 'ap_calibrage_adas' and new.done and new.value ->> 'statut' is not null then
    update public.dossiers set calibrage_statut = new.value ->> 'statut' where id = new.dossier_id and calibrage_statut is distinct from new.value ->> 'statut';
  end if;
  return new;
end $$;
drop trigger if exists items_sync_calibrage on public.checklist_items;
create trigger items_sync_calibrage after insert or update on public.checklist_items for each row execute function public.items_sync_calibrage();

-- ===== Modèle de checklist technicien : actif ; l'ancien modèle est conservé (désactivé), rien n'est perdu =====
do $m$
declare nouveau jsonb := $cfg${"version": 2, "mode": "technicien", "options": {"galerie": "facultatives"}, "phases": [{"key": "av", "title": "AVANT · Contrôle avant dépose", "steps": [{"key": "av_photos", "label": "Photos AVANT", "type": "photo", "photoGroup": "Avant", "required": true}, {"key": "av_adas", "label": "Caméra ADAS (aide au maintien de voie, freinage d'urgence) : présente, voyants au tableau de bord", "type": "ctl", "required": true}, {"key": "av_pluie", "label": "Capteur de pluie et de luminosité", "type": "ctl", "required": true}, {"key": "av_essuie", "label": "Essuie-glaces (toutes vitesses, intermittent, auto)", "type": "ctl", "required": true}, {"key": "av_lave", "label": "Lave-glace et gicleurs", "type": "ctl", "required": true}, {"key": "av_chauffant", "label": "Pare-brise chauffant / résistances de dégivrage", "type": "ctl", "required": true}, {"key": "av_hud", "label": "Affichage tête haute (HUD)", "type": "ctl", "required": true}, {"key": "av_retro", "label": "Rétroviseur intérieur (fixation, électrochrome, caméra / dashcam intégrée)", "type": "ctl", "required": true}, {"key": "av_capteurs", "label": "Capteur d'humidité / de buée, antenne intégrée au vitrage, zone télépéage, vignette Crit'Air, badges", "type": "ctl", "required": true}, {"key": "av_habitacle", "label": "Plafonnier, pare-soleil, garnitures de montants A, airbags rideaux (état visuel)", "type": "ctl", "required": true}, {"key": "av_joints", "label": "Joints, enjoliveurs, baguettes, grille d'auvent (torpédo)", "type": "ctl", "required": true}, {"key": "av_carrosserie_ctl", "label": "Carrosserie autour du pare-brise (rayures, rouille de la feuillure visible)", "type": "ctl", "required": true}, {"key": "av_tableau_ctl", "label": "Tableau de bord : état et voyants allumés avant intervention", "type": "ctl", "required": true}]}, {"key": "pe", "title": "PENDANT · Pare-brise déposé", "steps": [{"key": "pe_photos", "label": "Photos PENDANT (pare-brise déposé)", "type": "photo", "photoGroup": "Pendant", "required": true}, {"key": "pe_etat_feuillure", "label": "État de la feuillure (rouille, ancienne colle retirée)", "type": "ctl", "required": true}, {"key": "pe_primaire", "label": "Primaire appliqué avant la colle", "type": "ctl", "required": true}]}, {"key": "ap", "title": "APRÈS · Contrôle après repose", "steps": [{"key": "ap_photos", "label": "Photos APRÈS", "type": "photo", "photoGroup": "Après", "required": true}, {"key": "ap_colle", "label": "Colle bien répartie, aucun débordement, scellement uniforme", "type": "ctl", "required": true}, {"key": "ap_camera_ctl", "label": "Caméra : fenêtre du vitrage alignée avec l'objectif, aucune obstruction du champ (colle, film, saleté)", "type": "ctl", "required": true, "when": "camera"}, {"key": "ap_ultrason", "label": "Contrôle ultrason", "type": "ultrason", "required": true}, {"key": "ap_etancheite", "label": "Test d'étanchéité", "type": "ctl", "required": true}, {"key": "ap_retest_essuie", "label": "Re-test : essuie-glaces", "type": "ctl", "required": true}, {"key": "ap_retest_lave", "label": "Re-test : lave-glace", "type": "ctl", "required": true}, {"key": "ap_retest_capteurs", "label": "Re-test : capteurs (pluie, luminosité, humidité)", "type": "ctl", "required": true}, {"key": "ap_retest_degivrage", "label": "Re-test : dégivrage / pare-brise chauffant", "type": "ctl", "required": true}, {"key": "ap_retest_hud", "label": "Re-test : affichage tête haute (HUD)", "type": "ctl", "required": true}, {"key": "ap_calibrage_adas", "label": "Calibrage ADAS", "type": "calibrage", "required": true}, {"key": "ap_immobilisation", "label": "Temps d'immobilisation communiqué au client", "type": "check", "required": true}, {"key": "ap_nettoyage", "label": "Nettoyage effectué", "type": "check", "required": true}]}], "statusRules": [{"statut": "Pendant pose", "phases": ["av"]}, {"statut": "Après pose", "phases": ["pe"]}, {"statut": "Posé", "phases": ["ap"]}]}$cfg$;
begin
  if not exists (select 1 from public.checklist_templates where active and config = nouveau) then
    update public.checklist_templates set active = false where active;
    if exists (select 1 from public.checklist_templates where config = nouveau) then
      update public.checklist_templates set active = true where id = (select min(id) from public.checklist_templates where config = nouveau);
    else
      insert into public.checklist_templates (name, config, active) values ('Modèle technicien (avant / pendant / après)', nouveau, true);
    end if;
  end if;
end $m$;

-- ===== 24_statuts_suite.sql =====
-- Étape 24 : un dossier « Annulé » est clôturé pour tech_mark et set_calibration (comme Clos / Payé / Facturé). Rejouable. À lancer après 21.
-- Retour arrière : down/24_statuts_suite.down.sql
create or replace function public.tech_mark(p_dossier uuid, p_seen boolean default false, p_done boolean default null,
  p_lat double precision default null, p_lng double precision default null, p_acc real default null)
returns void language plpgsql security definer set search_path = public as
$$ declare d public.dossiers;
begin
  if not public.can_access_dossier(p_dossier) or public.is_calibreur() then raise exception 'accès refusé'; end if;
  if not public.valid_gps(p_lat, p_lng) then raise exception 'position invalide'; end if;
  select * into d from public.dossiers where id = p_dossier;
  if d.statut in ('Clos', 'Payé', 'Facturé', 'Annulé') and not public.is_admin() then raise exception 'Dossier clôturé'; end if;
  if p_seen and d.tech_seen_at is null then
    update public.dossiers set tech_seen_at = now(), geo_lat = p_lat, geo_lng = p_lng, geo_acc = p_acc where id = p_dossier;
  end if;
  if p_done is true and d.tech_done_at is null then
    if not public.is_admin() and not (public.tech_has_photos(p_dossier, 'avant') and public.tech_has_photos(p_dossier, 'apres')) then
      raise exception 'Photos obligatoires manquantes';
    end if;
    update public.dossiers set tech_done_at = now(), geo_lat = p_lat, geo_lng = p_lng, geo_acc = p_acc where id = p_dossier;
  elsif p_done is false and d.tech_done_at is not null then
    if not public.is_admin() and (d.sent_to_calibreur_at is not null or d.calibration_status is not null) then raise exception 'Dossier déjà transmis'; end if;
    update public.dossiers set tech_done_at = null, geo_lat = p_lat, geo_lng = p_lng, geo_acc = p_acc where id = p_dossier;
  end if;
end $$;

create or replace function public.set_calibration(p_dossier uuid, p_result text, p_note text default null,
  p_lat double precision default null, p_lng double precision default null, p_acc real default null, p_conforme boolean default false)
returns void language plpgsql security definer set search_path = public as
$$ declare d public.dossiers;
begin
  if not (public.can_calibrate(p_dossier) or public.is_admin()) then raise exception 'accès refusé'; end if;
  if p_result not in ('calibre', 'non_calibre') then raise exception 'résultat invalide'; end if;
  if p_result = 'non_calibre' and coalesce(btrim(p_note), '') = '' then raise exception 'Un motif est obligatoire quand le calibrage n''est pas réalisé'; end if;
  if length(coalesce(p_note, '')) > 1000 then raise exception 'Motif trop long'; end if;
  if not public.valid_gps(p_lat, p_lng) then raise exception 'position invalide'; end if;
  select * into d from public.dossiers where id = p_dossier;
  if not public.is_admin() then
    if d.statut in ('Clos', 'Payé', 'Facturé', 'Annulé') then raise exception 'Dossier clôturé'; end if;
    if not (d.calibrage_requis or d.equipements ->> 'camera_adas' = 'oui') then raise exception 'Aucun calibrage prévu sur ce dossier'; end if;
    if d.calibration_at is not null and d.calibration_at > now() - interval '5 seconds' then raise exception 'Trop rapide, réessaie dans un instant'; end if;
    if p_result = 'calibre' then
      if not coalesce(p_conforme, false) then raise exception 'Confirme que le calibrage respecte les préconisations du constructeur'; end if;
      if not exists (select 1 from public.photos where dossier_id = p_dossier and step_key = 'cal_rapport') then raise exception 'Photo du rapport de calibrage obligatoire'; end if;
    end if;
  end if;
  update public.dossiers set calibration_status = p_result, calibration_note = nullif(btrim(p_note), ''), calibration_at = now(), calibration_by = auth.uid(),
         calibration_conforme = case when p_result = 'calibre' then coalesce(p_conforme, false) else null end,
         geo_lat = p_lat, geo_lng = p_lng, geo_acc = p_acc where id = p_dossier;
end $$;

-- L'opérateur lit les contacts de type « Calibreur » (liste des sous-traitants du formulaire de dossier et de l'envoi). Lecture seule, rien d'autre.
drop policy if exists contacts_operateur_select on public.contacts;
create policy contacts_operateur_select on public.contacts for select to authenticated using (public.is_operateur() and type = 'Calibreur');

-- ===== 25_documents_staff.sql =====
-- Étape 25 : documents réservés à l'interne (super administrateur + opérateur). Rejouable. À lancer après 21_audit_liens.sql.
--  * Le technicien ne lit plus, n'écrit plus aucun document du dossier (ni les lignes, ni les fichiers). Il garde une seule information,
--    sans contenu : quelles catégories existent déjà (fonction doc_kinds), pour que sa checklist sache ce qui est en place.
--  * L'interne dépose les documents reçus de RéseauGlass / GlassConnect (catégorie, source, nom, auteur, date).
--  * Une facture REÇUE (déposée, sans numéro) se supprime ; une facture ÉMISE par l'application (numérotée) reste intouchable.
--  * Le calibreur dépose et lit toujours son rapport de calibrage (fonctions dédiées, inchangé).
--  * L'attestation d'assurance photographiée (doc_attestation) devient invisible du technicien, comme le mémo client.

-- ===== Photos : l'attestation d'assurance rejoint le mémo parmi ce que le technicien ne voit pas =====
create or replace function public.photo_hidden_from_technician(step text) returns boolean language sql immutable as
$$ select step in ('cl_memo_assurance', 'doc_attestation') $$;

-- Les fichiers : la recherche « ce fichier appartient-il à une photo cachée ? » doit se faire hors des droits du technicien
-- (sinon la ligne cachée lui est invisible et le fichier paraît autorisé).
create or replace function public.photo_file_hidden(p_name text) returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.photos p
                   where p.dossier_id = ((storage.foldername(p_name))[1])::uuid and p_name in (p.path_original, p.path_stamped, p.path_calibreur)
                     and public.photo_hidden_from_technician(p.step_key)) $$;

drop policy if exists photos_files_select on storage.objects;
create policy photos_files_select on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (
    (public.can_access_dossier(((storage.foldername(name))[1])::uuid) and (public.is_staff() or not public.photo_file_hidden(name)))
    or public.calibreur_file_ok('photos', name)));

-- ===== Factures déposées : plusieurs possibles ; l'unicité ne vaut que pour la facture émise (numérotée) =====
drop index if exists public.ddocs_one_invoice;
create unique index if not exists ddocs_one_invoice on public.dossier_documents (dossier_id) where kind = 'facture' and numero is not null;

-- La recherche de « la » facture émise ignore les factures simplement déposées
create or replace function public.issue_invoice(p_dossier uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare d public.dossier_documents; yr text; n int; num text; did uuid;
begin
  if not public.is_admin() then raise exception 'Facturation réservée à l''administrateur'; end if;
  select * into d from public.dossier_documents where dossier_id = p_dossier and kind = 'facture' and numero is not null;
  if found then
    return jsonb_build_object('id', d.id, 'numero', d.numero, 'path', d.path, 'finalized', d.sha256 is not null);
  end if;
  yr := to_char(now(), 'YYYY');
  insert into public.doc_counters (name, last) values ('facture-' || yr, 1)
    on conflict (name) do update set last = public.doc_counters.last + 1 returning last into n;
  num := 'F-' || yr || '-' || lpad(n::text, 4, '0');
  did := gen_random_uuid();
  insert into public.dossier_documents (id, dossier_id, kind, label, path, numero)
    values (did, p_dossier, 'facture', 'Facture ' || num, p_dossier::text || '/' || did::text || '/facture.pdf', num);
  return jsonb_build_object('id', did, 'numero', num, 'path', p_dossier::text || '/' || did::text || '/facture.pdf', 'finalized', false);
end $$;

-- ===== Lignes de documents =====
drop policy if exists ddocs_select on public.dossier_documents;
create policy ddocs_select on public.dossier_documents for select to authenticated
  using (public.is_staff() and (kind <> 'facture' or numero is null or public.is_admin()));

drop policy if exists ddocs_insert on public.dossier_documents;
create policy ddocs_insert on public.dossier_documents for insert to authenticated with check (
  created_by = auth.uid() and numero is null
  and ((public.is_staff() and (kind <> 'rapport_calibrage' or public.is_admin()))
       or (kind = 'rapport_calibrage' and signed = false and public.can_calibrate(dossier_id))));

drop policy if exists ddocs_admin_delete on public.dossier_documents;
drop policy if exists ddocs_operateur_delete on public.dossier_documents;
drop policy if exists ddocs_staff_delete on public.dossier_documents;
create policy ddocs_staff_delete on public.dossier_documents for delete to authenticated
  using (public.is_staff() and (kind <> 'facture' or numero is null));

-- ===== Fichiers (stockage privé) =====
drop policy if exists ddocs_files_select on storage.objects;
create policy ddocs_files_select on storage.objects for select to authenticated
  using (bucket_id = 'dossier-docs' and (
    (public.is_staff() and (public.is_admin() or not exists (
        select 1 from public.dossier_documents x where x.path = name and x.kind = 'facture' and x.numero is not null)))
    or public.calibreur_file_ok('dossier-docs', name)));

drop policy if exists ddocs_files_insert on storage.objects;
create policy ddocs_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'dossier-docs'
              and (public.is_staff() or public.can_calibrate(((storage.foldername(name))[1])::uuid))
              and name ~ '^[0-9a-f-]{36}/([0-9a-f-]{36}\.[a-z0-9]{1,8}|[0-9a-f-]{36}/facture\.pdf)$');

-- ===== Ce que le technicien garde : la liste des catégories présentes, sans nom, ni fichier, ni auteur =====
create or replace function public.doc_kinds(p_dossier uuid) returns jsonb
language sql stable security definer set search_path = public as
$$ select coalesce(jsonb_agg(distinct jsonb_build_object('kind', x.kind, 'signed', x.signed)), '[]'::jsonb)
   from public.dossier_documents x
   where x.dossier_id = p_dossier and x.kind <> 'facture' and public.can_access_dossier(p_dossier) $$;

-- Dernière étape : droits d'exécution
revoke execute on function public.doc_kinds(uuid), public.photo_file_hidden(text) from public, anon;
grant execute on function public.doc_kinds(uuid), public.photo_file_hidden(text) to authenticated;

-- ===== 26_export_staff.sql =====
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

-- ===== 27_portail_fermeture.sql =====
-- Étape 27 (QA) : le lien client se ferme dès que l'intervention démarre (statut « Avant pose » ou au-delà, y compris l'ancien « En cours »).
-- Avant ce correctif, un lien encore valable permettait de modifier l'adresse, la plaque, le VIN ou l'assureur pendant et après la pose,
-- et de déposer des photos sur un dossier « Posé ». Toutes les actions du portail passent par portal_open : la fermeture se règle ici. Rejouable.
create or replace function public.portal_open(p_hash text) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare t public.client_tokens;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into t from public.client_tokens where token_hash = p_hash and revoked_at is null and expires_at > now();
  if not found then return null; end if;
  if public.dossier_closed(t.dossier_id) then return null; end if;
  if coalesce((select public.statut_ordre(d.statut) from public.dossiers d where d.id = t.dossier_id), 0) >= 55 then return null; end if;
  update public.client_tokens set last_used_at = now(), use_count = use_count + 1 where id = t.id;
  return jsonb_build_object('token_id', t.id, 'dossier_id', t.dossier_id, 'expires_at', t.expires_at);
end $$;
-- create or replace conserve les droits d'exécution de l'étape 22 (service_role seulement).

-- ===== 28_portail_avance.sql =====
-- Étape 28 : le portail fait passer le dossier à « Infos client reçues » quand le formulaire et les 6 photos sont complets. Rejouable.
-- À lancer après 27_portail_fermeture.sql. Fonction réservée à la clé de service (Edge Function client-portal).
create or replace function public.portal_auto_advance(p_dossier uuid) returns text
language plpgsql security definer set search_path = public as
$$ declare c jsonb; cur text;
begin
  select statut into cur from public.dossiers where id = p_dossier;
  if cur is distinct from 'Nouveau' then return cur; end if;
  c := public.portal_completude(p_dossier);
  if (c ->> 'recus')::int >= (c ->> 'attendus')::int and (c ->> 'form_ok')::boolean then
    update public.dossiers set statut = 'Infos client reçues' where id = p_dossier;
    return 'Infos client reçues';
  end if;
  return cur;
end $$;
revoke all on function public.portal_auto_advance(uuid) from public, anon, authenticated;
do $g$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.portal_auto_advance(uuid) to service_role;
  end if;
end $g$;

-- ===== 29_leads_dossier.sql =====
-- Étape 29 : un lead « client » devient un dossier en un clic (nom, prénom, email, téléphone repris). Rejouable.
-- À lancer après 28_portail_avance.sql. Réservé au super administrateur (comme toute la prospection).
alter table public.leads add column if not exists dossier_id uuid references public.dossiers(id) on delete set null;

create or replace function public.lead_to_dossier(p_lead uuid) returns uuid
language plpgsql security definer set search_path = public as
$$ declare l public.leads; prenom text; nom text; did uuid;
begin
  if not public.is_admin() then raise exception 'accès refusé'; end if;
  select * into l from public.leads where id = p_lead for update;
  if not found then raise exception 'lead introuvable'; end if;
  if l.kind <> 'client' then raise exception 'Seul un lead client devient un dossier'; end if;
  if l.do_not_contact then raise exception 'Personne opposée au contact'; end if;
  if l.dossier_id is not null and exists (select 1 from public.dossiers where id = l.dossier_id) then return l.dossier_id; end if;
  prenom := nullif(split_part(btrim(coalesce(l.contact_nom, '')), ' ', 1), '');
  nom := nullif(btrim(substr(btrim(coalesce(l.contact_nom, '')), length(coalesce(prenom, '')) + 1)), '');
  if nom is null then nom := prenom; prenom := null; end if;
  insert into public.dossiers (plaque, client_nom, client_prenom, client_email, client_telephone, client_adresse)
    values (null, coalesce(nom, l.societe), prenom, l.email, l.telephone, l.ville) returning id into did;
  update public.leads set dossier_id = did, statut = case when statut in ('Nouveau', 'À rappeler', 'Contacté', 'Injoignable') then 'Intéressé' else statut end where id = p_lead;
  return did;
end $$;
revoke all on function public.lead_to_dossier(uuid) from public, anon;
grant execute on function public.lead_to_dossier(uuid) to authenticated;

-- ===== 30_statuts_process.sql =====
-- Étape 30 : CRM de process. Garantie vérifiée, Accord assureur, Facturé et Payé ne font plus partie du parcours.
-- Ils restent acceptés en base (aucun dossier existant n'est modifié) mais ne sont plus proposés ni atteignables. Rejouable.
update public.statuts set legacy = true where key in ('Garantie vérifiée', 'Accord assureur', 'Facturé', 'Payé');


-- ===== 31_declaration_client.sql =====
-- Déclaration client simplifiée : 5 éléments attendus (carte grise, attestation d'assurance, 3 photos du pare-brise). Le VIN n'est plus demandé.
-- À exécuter dans l'éditeur SQL Supabase (après 30_statuts_process.sql). Rejouable.
-- L'attestation d'assurance est déposée en PDF par le client (catégorie « attestation_client », visible de l'interne seulement).

alter table public.dossier_documents drop constraint if exists dossier_documents_kind_check;
alter table public.dossier_documents add constraint dossier_documents_kind_check check (kind in (
  'cession', 'ordre', 'devis', 'facture', 'attestation_garantie', 'accord', 'preuve_notif', 'rapport_calibrage', 'echange', 'autre',
  'ordre_reparation', 'signe_electroniquement', 'pv_livraison', 'attestation_client'));

create or replace function public.portal_register_doc(p_dossier uuid, p_id uuid, p_sha text, p_size bigint) returns void
language plpgsql security definer set search_path = public as
$$ begin
  if p_sha is null or p_sha !~ '^[0-9a-f]{64}$' then raise exception 'empreinte invalide'; end if;
  if not exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  if (select count(*) from public.dossier_documents where dossier_id = p_dossier and kind = 'attestation_client') >= 4 then raise exception 'Trop de documents pour cette pièce'; end if;
  insert into public.dossier_documents (id, dossier_id, kind, label, path, sha256, mime, size, created_by)
  values (p_id, p_dossier, 'attestation_client', 'Attestation d''assurance (client)', p_dossier::text || '/' || p_id::text || '.pdf', p_sha, 'application/pdf', p_size, null);
end $$;
revoke all on function public.portal_register_doc(uuid, uuid, text, bigint) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_register_doc(uuid, uuid, text, bigint) to service_role; end if; end $$;

create or replace function public.portal_completude(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare
  slots text[] := array['cl_carte_grise', 'cl_memo_assurance', 'cl_bris_1', 'cl_bris_2', 'cl_bris_3', 'cl_bris_4', 'cl_bris_5', 'cl_bris_6', 'cl_vin'];
  s text; n integer; lastp timestamptz; r public.client_photo_reviews; st text; msg text;
  out jsonb := '[]'::jsonb; recus integer := 0; d public.dossiers; formok boolean;
begin
  foreach s in array slots loop
    select count(*), max(p.server_time) into n, lastp from public.photos p where p.dossier_id = p_dossier and p.step_key = s and p.origine = 'client';
    if s = 'cl_memo_assurance' then   -- l'attestation d'assurance est un PDF (table des documents), pas une photo
      select n + count(*), greatest(lastp, max(dd.created_at)) into n, lastp from public.dossier_documents dd where dd.dossier_id = p_dossier and dd.kind = 'attestation_client';
    end if;
    select * into r from public.client_photo_reviews x where x.dossier_id = p_dossier and x.slot = s order by x.created_at desc limit 1;
    st := case when n = 0 then 'manquante' else 'recue' end; msg := null;
    if found and (lastp is null or r.created_at >= lastp) then
      if r.decision = 'a_refaire' then st := 'a_refaire'; msg := r.message; elsif n > 0 then st := 'validee'; end if;
    end if;
    if array_position(slots, s) <= 5 and n > 0 and st <> 'a_refaire' then recus := recus + 1; end if;
    out := out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('slot', s, 'photos', n, 'statut', st, 'message', msg)));
  end loop;
  select * into d from public.dossiers where id = p_dossier;
  formok := coalesce(btrim(d.client_nom), '') <> '' and coalesce(btrim(d.client_prenom), '') <> '' and coalesce(btrim(d.client_email), '') <> ''
        and coalesce(btrim(d.client_telephone), '') <> '' and coalesce(btrim(d.client_adresse), '') <> '' and coalesce(d.plaque, '') <> ''
        and coalesce(btrim(d.assureur), '') <> '' and coalesce(btrim(d.n_contrat), '') <> '';
  return jsonb_build_object('recus', recus, 'attendus', 5, 'form_ok', formok, 'slots', out);
end $$;


-- ===== 32_pdf_ou_photo.sql =====
-- Étape 32 : carte grise et attestation d'assurance déposables en photo OU en PDF. Rejouable. À lancer après 31_declaration_client.sql.
alter table public.dossier_documents drop constraint if exists dossier_documents_kind_check;
alter table public.dossier_documents add constraint dossier_documents_kind_check check (kind in (
  'cession', 'ordre', 'devis', 'facture', 'attestation_garantie', 'accord', 'preuve_notif', 'rapport_calibrage', 'echange', 'autre',
  'ordre_reparation', 'signe_electroniquement', 'pv_livraison', 'attestation_client', 'carte_grise_client'));

drop function if exists public.portal_register_doc(uuid, uuid, text, bigint);
create or replace function public.portal_register_doc(p_dossier uuid, p_id uuid, p_slot text, p_sha text, p_size bigint) returns void
language plpgsql security definer set search_path = public as
$$ declare k text; l text;
begin
  if p_slot not in ('cl_memo_assurance', 'cl_carte_grise') then raise exception 'Pièce inconnue'; end if;
  if p_sha is null or p_sha !~ '^[0-9a-f]{64}$' then raise exception 'empreinte invalide'; end if;
  if not exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  k := case p_slot when 'cl_memo_assurance' then 'attestation_client' else 'carte_grise_client' end;
  l := case p_slot when 'cl_memo_assurance' then 'Attestation d''assurance (client)' else 'Carte grise (client)' end;
  if (select count(*) from public.dossier_documents where dossier_id = p_dossier and kind = k) >= 4 then raise exception 'Trop de documents pour cette pièce'; end if;
  insert into public.dossier_documents (id, dossier_id, kind, label, path, sha256, mime, size, created_by)
  values (p_id, p_dossier, k, l, p_dossier::text || '/' || p_id::text || '.pdf', p_sha, 'application/pdf', p_size, null);
end $$;
revoke all on function public.portal_register_doc(uuid, uuid, text, text, bigint) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_register_doc(uuid, uuid, text, text, bigint) to service_role; end if; end $$;

create or replace function public.portal_completude(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare
  slots text[] := array['cl_carte_grise', 'cl_memo_assurance', 'cl_bris_1', 'cl_bris_2', 'cl_bris_3', 'cl_bris_4', 'cl_bris_5', 'cl_bris_6', 'cl_vin'];
  s text; n integer; lastp timestamptz; r public.client_photo_reviews; st text; msg text;
  out jsonb := '[]'::jsonb; recus integer := 0; d public.dossiers; formok boolean;
begin
  foreach s in array slots loop
    select count(*), max(p.server_time) into n, lastp from public.photos p where p.dossier_id = p_dossier and p.step_key = s and p.origine = 'client';
    if s in ('cl_memo_assurance', 'cl_carte_grise') then   -- ces deux pièces peuvent aussi être un PDF (table des documents)
      select n + count(*), greatest(lastp, max(dd.created_at)) into n, lastp from public.dossier_documents dd
       where dd.dossier_id = p_dossier and dd.kind = case s when 'cl_memo_assurance' then 'attestation_client' else 'carte_grise_client' end;
    end if;
    select * into r from public.client_photo_reviews x where x.dossier_id = p_dossier and x.slot = s order by x.created_at desc limit 1;
    st := case when n = 0 then 'manquante' else 'recue' end; msg := null;
    if found and (lastp is null or r.created_at >= lastp) then
      if r.decision = 'a_refaire' then st := 'a_refaire'; msg := r.message; elsif n > 0 then st := 'validee'; end if;
    end if;
    if array_position(slots, s) <= 5 and n > 0 and st <> 'a_refaire' then recus := recus + 1; end if;
    out := out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('slot', s, 'photos', n, 'statut', st, 'message', msg)));
  end loop;
  select * into d from public.dossiers where id = p_dossier;
  formok := coalesce(btrim(d.client_nom), '') <> '' and coalesce(btrim(d.client_prenom), '') <> '' and coalesce(btrim(d.client_email), '') <> ''
        and coalesce(btrim(d.client_telephone), '') <> '' and coalesce(btrim(d.client_adresse), '') <> '' and coalesce(d.plaque, '') <> ''
        and coalesce(btrim(d.assureur), '') <> '' and coalesce(btrim(d.n_contrat), '') <> '';
  return jsonb_build_object('recus', recus, 'attendus', 5, 'form_ok', formok, 'slots', out);
end $$;


-- ===== 33_extraction_auto.sql =====
-- Étape 33 : remplissage automatique du dossier à partir de la carte grise et de l'attestation (lecture par IA, côté serveur). Rejouable.
-- Règles : seuls les champs VIDES sont remplis (rien de saisi par l'équipe n'est écrasé) ; chaque valeur est revalidée ici ;
-- le journal garde les noms des champs remplis, jamais leurs valeurs (RGPD). Exécutable par la clé de service uniquement.
create or replace function public.portal_apply_extraction(p_dossier uuid, p_data jsonb) returns text[]
language plpgsql security definer set search_path = public as
$$ declare
  d public.dossiers;
  v_plaque text; v_vin text; v_marque text; v_modele text; v_annee int; v_nom text; v_prenom text; v_adr text; v_ass text; v_contrat text;
  champs text[] := array[]::text[];
  empty constant text := '';
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' then return champs; end if;
  select * into d from public.dossiers where id = p_dossier;
  if not found or public.dossier_closed(p_dossier) then return champs; end if;
  v_plaque := upper(regexp_replace(coalesce(p_data ->> 'plaque', ''), '[^A-Za-z0-9]', '', 'g'));
  v_plaque := case when v_plaque ~ '^[A-Z]{2}[0-9]{3}[A-Z]{2}$' then substr(v_plaque, 1, 2) || '-' || substr(v_plaque, 3, 3) || '-' || substr(v_plaque, 6, 2) else null end;
  v_vin := upper(regexp_replace(coalesce(p_data ->> 'vin', ''), '\s', '', 'g'));
  v_vin := case when v_vin ~ '^[A-HJ-NPR-Z0-9]{17}$' then v_vin else null end;
  v_marque := nullif(left(btrim(coalesce(p_data ->> 'marque', '')), 60), '');
  v_modele := nullif(left(btrim(coalesce(p_data ->> 'modele', '')), 80), '');
  v_annee := case when (p_data ->> 'annee') ~ '^[0-9]{4}$' and (p_data ->> 'annee')::int between 1950 and 2100 then (p_data ->> 'annee')::int else null end;
  v_nom := nullif(left(btrim(coalesce(p_data ->> 'nom', '')), 120), '');
  v_prenom := nullif(left(btrim(coalesce(p_data ->> 'prenom', '')), 120), '');
  v_adr := nullif(left(btrim(coalesce(p_data ->> 'adresse', '')), 300), '');
  v_ass := nullif(left(btrim(coalesce(p_data ->> 'assureur', '')), 120), '');
  v_contrat := nullif(left(btrim(coalesce(p_data ->> 'n_contrat', '')), 60), '');

  if v_plaque is not null and coalesce(btrim(d.plaque), empty) = empty then champs := array_append(champs, 'plaque'); else v_plaque := null; end if;
  if v_vin is not null and coalesce(btrim(d.vin), empty) = empty then champs := array_append(champs, 'vin'); else v_vin := null; end if;
  if v_marque is not null and coalesce(btrim(d.marque), empty) = empty then champs := array_append(champs, 'marque'); else v_marque := null; end if;
  if v_modele is not null and coalesce(btrim(d.modele), empty) = empty then champs := array_append(champs, 'modele'); else v_modele := null; end if;
  if v_annee is not null and d.annee is null then champs := array_append(champs, 'annee'); else v_annee := null; end if;
  if v_nom is not null and coalesce(btrim(d.client_nom), empty) = empty then champs := array_append(champs, 'nom'); else v_nom := null; end if;
  if v_prenom is not null and coalesce(btrim(d.client_prenom), empty) = empty then champs := array_append(champs, 'prenom'); else v_prenom := null; end if;
  if v_adr is not null and coalesce(btrim(d.client_adresse), empty) = empty then champs := array_append(champs, 'adresse'); else v_adr := null; end if;
  if v_ass is not null and coalesce(btrim(d.assureur), empty) = empty then champs := array_append(champs, 'assureur'); else v_ass := null; end if;
  if v_contrat is not null and coalesce(btrim(d.n_contrat), empty) = empty then champs := array_append(champs, 'n_contrat'); else v_contrat := null; end if;
  if array_length(champs, 1) is null then return champs; end if;

  update public.dossiers set plaque = coalesce(v_plaque, plaque), vin = coalesce(v_vin, vin), marque = coalesce(v_marque, marque), modele = coalesce(v_modele, modele),
         annee = coalesce(v_annee, annee), client_nom = coalesce(v_nom, client_nom), client_prenom = coalesce(v_prenom, client_prenom),
         client_adresse = coalesce(v_adr, client_adresse), assureur = coalesce(v_ass, assureur), n_contrat = coalesce(v_contrat, n_contrat)
   where id = p_dossier;
  insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, null, 'extraction_auto', jsonb_build_object('champs', to_jsonb(champs)));
  return champs;
end $$;
revoke all on function public.portal_apply_extraction(uuid, jsonb) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_apply_extraction(uuid, jsonb) to service_role; end if; end $$;


-- ===== 34_documents_chiffres.sql =====
-- Étape 34 : carte grise et attestation d'assurance du client chiffrées (AES-256-GCM) avant stockage. Rejouable. Après 33_extraction_auto.sql.
--  * Nouveau bucket privé « client-docs » : uniquement des fichiers chiffrés (application/octet-stream), accessible à la clé de service seulement.
--    Aucune politique pour « authenticated » : l'interne passe par la fonction Edge secure-docs, qui vérifie ses droits puis déchiffre.
--  * dossier_documents : colonnes bucket (où est le fichier) et enc (algorithme, null = en clair).
--  * portal_register_doc : enregistre le document chiffré (photo ou PDF) déposé par le client.
insert into storage.buckets (id, name, public) values ('client-docs', 'client-docs', false) on conflict (id) do nothing;
update storage.buckets set file_size_limit = 20971520, allowed_mime_types = array['application/octet-stream'] where id = 'client-docs';
drop policy if exists client_docs_files_select on storage.objects;   -- jamais de lecture directe : fichiers chiffrés, servis par secure-docs

alter table public.dossier_documents add column if not exists bucket text not null default 'dossier-docs';
alter table public.dossier_documents add column if not exists enc text;
alter table public.dossier_documents drop constraint if exists dossier_documents_bucket_chk;
alter table public.dossier_documents add constraint dossier_documents_bucket_chk check (bucket in ('dossier-docs', 'client-docs'));
alter table public.dossier_documents drop constraint if exists dossier_documents_enc_chk;
alter table public.dossier_documents add constraint dossier_documents_enc_chk check (enc is null or enc in ('aes-256-gcm-v1'));

drop function if exists public.portal_register_doc(uuid, uuid, text, text, bigint);
create or replace function public.portal_register_doc(p_dossier uuid, p_id uuid, p_slot text, p_sha text, p_size bigint, p_mime text, p_enc text) returns void
language plpgsql security definer set search_path = public as
$$ declare k text; l text;
begin
  if p_slot not in ('cl_memo_assurance', 'cl_carte_grise') then raise exception 'Pièce inconnue'; end if;
  if p_sha is null or p_sha !~ '^[0-9a-f]{64}$' then raise exception 'empreinte invalide'; end if;
  if p_mime not in ('application/pdf', 'image/jpeg') then raise exception 'format invalide'; end if;
  if p_enc is distinct from 'aes-256-gcm-v1' then raise exception 'document non chiffré refusé'; end if;
  if not exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  k := case p_slot when 'cl_memo_assurance' then 'attestation_client' else 'carte_grise_client' end;
  l := case p_slot when 'cl_memo_assurance' then 'Attestation d''assurance (client)' else 'Carte grise (client)' end;
  if (select count(*) from public.dossier_documents where dossier_id = p_dossier and kind = k) >= 4 then raise exception 'Trop de documents pour cette pièce'; end if;
  -- sha256 = empreinte du document EN CLAIR (vérifiable après déchiffrement) ; le fichier stocké est le chiffré
  insert into public.dossier_documents (id, dossier_id, kind, label, path, sha256, mime, size, created_by, bucket, enc)
  values (p_id, p_dossier, k, l, p_dossier::text || '/' || p_id::text || '.bin', p_sha, p_mime, p_size, null, 'client-docs', p_enc);
end $$;
revoke all on function public.portal_register_doc(uuid, uuid, text, text, bigint, text, text) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_register_doc(uuid, uuid, text, text, bigint, text, text) to service_role; end if; end $$;

-- Les photos « carte grise » encore dans le bucket photos (avant cette étape) restent lisibles : le compteur de complétude
-- (portal_completude, étape 32) additionne déjà photos et dossier_documents pour ces deux pièces.


-- ===== 35_conservation.sql =====
-- Étape 35 : durée de conservation (RGPD). Rejouable. Après 34_documents_chiffres.sql.
-- Un dossier clôturé (ou annulé) est conservé 12 mois, puis purgé : fichiers (photos, documents, pièces chiffrées, exports) supprimés
-- par la fonction Edge retention-cleanup (API Storage), lignes supprimées et données personnelles du dossier effacées ici.
-- Le dossier lui-même reste (numéro, dates, statut, montants) pour la comptabilité ; il est marqué purged_at.
alter table public.dossiers add column if not exists purged_at timestamptz;

-- Dossiers dont la conservation est échue (clôture datée de statut_change_at)
create or replace function public.dossiers_a_purger(p_months integer default 12) returns setof uuid
language sql stable security definer set search_path = public as
$$ select id from public.dossiers
    where purged_at is null and statut in ('Clos', 'Annulé', 'Payé', 'Facturé')
      and statut_change_at < now() - make_interval(months => greatest(coalesce(p_months, 12), 1)) $$;

-- Purge des données d'un dossier (après suppression des fichiers par la fonction Edge). Idempotente.
create or replace function public.purge_dossier_rgpd(p_dossier uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare n_photos int; n_docs int; n_tok int; n_exp int;
begin
  if not exists (select 1 from public.dossiers where id = p_dossier and purged_at is null) then return jsonb_build_object('deja', true); end if;
  delete from public.client_photo_reviews where dossier_id = p_dossier;
  delete from public.client_tokens where dossier_id = p_dossier; get diagnostics n_tok = row_count;
  delete from public.photos where dossier_id = p_dossier; get diagnostics n_photos = row_count;
  delete from public.dossier_documents where dossier_id = p_dossier; get diagnostics n_docs = row_count;
  delete from public.dossier_exports where dossier_id = p_dossier; get diagnostics n_exp = row_count;
  update public.dossiers set client_nom = null, client_prenom = null, client_email = null, client_telephone = null, client_adresse = null,
         vin = null, contexte_sinistre = null, n_contrat = null, n_sinistre = null, purged_at = now()
   where id = p_dossier;
  -- Le journal ne garde que le fait de la purge, sans aucune donnée personnelle
  insert into public.audit_log (dossier_id, user_id, action, details)
  values (p_dossier, null, 'purge_rgpd', jsonb_build_object('photos', n_photos, 'documents', n_docs, 'liens', n_tok, 'exports', n_exp));
  return jsonb_build_object('photos', n_photos, 'documents', n_docs, 'liens', n_tok, 'exports', n_exp);
end $$;
revoke all on function public.dossiers_a_purger(integer), public.purge_dossier_rgpd(uuid) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.dossiers_a_purger(integer), public.purge_dossier_rgpd(uuid) to service_role; end if; end $$;

-- Planification quotidienne (03:15) : pg_cron appelle la fonction Edge via pg_net. Le secret d'appel est posé hors dépôt
-- (voir SECURITE.md, « Conservation ») ; cette migration n'installe que les extensions.
do $$ begin
  create extension if not exists pg_cron; create extension if not exists pg_net;
exception when others then raise notice 'pg_cron / pg_net indisponibles ici (%): planifier la purge autrement', sqlerrm; end $$;


-- ===== 36_minimisation.sql =====
-- Étape 36 : suite de l'audit de sécurité. Rejouable. Après 35_conservation.sql.
--  * portal_state : le lien client ne renvoie plus la fiche complète (nom, e-mail, téléphone, adresse, VIN, n° de contrat…), seulement
--    ce que le portail affiche : l'assureur choisi et des indicateurs « renseigné / non ». Quiconque a le lien n'obtient rien de plus.
--  * purge RGPD : la plaque (donnée indirectement personnelle) est effacée aussi, et le journal est anonymisé (purge_audit).
create or replace function public.portal_state(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare d public.dossiers;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found then return null; end if;
  return jsonb_build_object(
    'form', jsonb_build_object('assureur', d.assureur),
    'renseigne', jsonb_build_object('nom', coalesce(btrim(d.client_nom), '') <> '', 'adresse', coalesce(btrim(d.client_adresse), '') <> '',
      'immatriculation', coalesce(d.plaque, '') <> '', 'n_contrat', coalesce(btrim(d.n_contrat), '') <> ''),
    'completude', public.portal_completude(p_dossier));
end $$;

create or replace function public.purge_dossier_rgpd(p_dossier uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare n_photos int; n_docs int; n_tok int; n_exp int;
begin
  if not exists (select 1 from public.dossiers where id = p_dossier and purged_at is null) then return jsonb_build_object('deja', true); end if;
  delete from public.client_photo_reviews where dossier_id = p_dossier;
  delete from public.client_tokens where dossier_id = p_dossier; get diagnostics n_tok = row_count;
  delete from public.photos where dossier_id = p_dossier; get diagnostics n_photos = row_count;
  delete from public.dossier_documents where dossier_id = p_dossier; get diagnostics n_docs = row_count;
  delete from public.dossier_exports where dossier_id = p_dossier; get diagnostics n_exp = row_count;
  update public.dossiers set client_nom = null, client_prenom = null, client_email = null, client_telephone = null, client_adresse = null,
         plaque = null, vin = null, contexte_sinistre = null, n_contrat = null, n_sinistre = null, purged_at = now()
   where id = p_dossier;
  begin perform public.purge_audit(p_dossier); exception when undefined_function then null; end;
  insert into public.audit_log (dossier_id, user_id, action, details)
  values (p_dossier, null, 'purge_rgpd', jsonb_build_object('photos', n_photos, 'documents', n_docs, 'liens', n_tok, 'exports', n_exp));
  return jsonb_build_object('photos', n_photos, 'documents', n_docs, 'liens', n_tok, 'exports', n_exp);
end $$;


-- ===== 37_suivi_client.sql =====
-- Étape 37 : déclaration du sinistre par le client et suivi du dossier. Rejouable. Après 36_minimisation.sql.
--  * Le client valide sa déclaration (« Enregistrer ma déclaration ») : client_declared_at, journal « declaration_client ».
--  * Il reçoit un e-mail de confirmation avec un lien de SUIVI : jeton distinct du lien de dépôt (kind = 'suivi'), lecture seule,
--    longue durée (13 mois), qui ne donne accès ni aux dépôts ni aux données : seulement 4 étapes (déclaration, intervention,
--    calibrage, clôture). L'accord de l'assureur, les montants et le détail du dossier ne sont jamais exposés.
alter table public.dossiers add column if not exists client_declared_at timestamptz;
alter table public.client_tokens add column if not exists kind text not null default 'portail';
alter table public.client_tokens drop constraint if exists client_tokens_kind_chk;
alter table public.client_tokens add constraint client_tokens_kind_chk check (kind in ('portail', 'suivi'));
drop index if exists public.client_tokens_one_active;
create unique index if not exists client_tokens_one_active on public.client_tokens (dossier_id, kind) where revoked_at is null;

-- Le lien de dépôt n'accepte que les jetons « portail » (un jeton de suivi n'ouvre jamais le dépôt)
create or replace function public.portal_open(p_hash text) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare t public.client_tokens;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into t from public.client_tokens where token_hash = p_hash and kind = 'portail' and revoked_at is null and expires_at > now();
  if not found then return null; end if;
  if public.dossier_closed(t.dossier_id) then return null; end if;
  if coalesce((select public.statut_ordre(d.statut) from public.dossiers d where d.id = t.dossier_id), 0) >= 55 then return null; end if;
  update public.client_tokens set last_used_at = now(), use_count = use_count + 1 where id = t.id;
  return jsonb_build_object('token_id', t.id, 'dossier_id', t.dossier_id, 'expires_at', t.expires_at);
end $$;

-- Un nouveau lien de dépôt ne révoque que l'ancien lien de dépôt, jamais le lien de suivi
create or replace function public.issue_client_token(p_dossier uuid, p_hash text, p_ttl_days integer default 7) returns uuid
language plpgsql security definer set search_path = public as
$$ declare tid uuid;
begin
  if not public.is_staff() then raise exception 'accès refusé'; end if;
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then raise exception 'empreinte invalide'; end if;
  if p_ttl_days is null or p_ttl_days not between 1 and 90 then raise exception 'Durée de validité : 1 à 90 jours'; end if;
  if not exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  update public.client_tokens set revoked_at = now(), revoked_by = auth.uid() where dossier_id = p_dossier and kind = 'portail' and revoked_at is null;
  insert into public.client_tokens (dossier_id, token_hash, expires_at, kind) values (p_dossier, p_hash, now() + make_interval(days => p_ttl_days), 'portail') returning id into tid;
  return tid;
end $$;

-- Déclaration validée par le client (idempotente : la première fois seulement est datée et journalisée)
create or replace function public.portal_declare(p_dossier uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers; first boolean := false;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found then raise exception 'dossier introuvable'; end if;
  if d.client_declared_at is null then
    update public.dossiers set client_declared_at = now() where id = p_dossier;
    insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, null, 'declaration_client', '{}'::jsonb);
    first := true;
  end if;
  return jsonb_build_object('premiere', first, 'declared_at', coalesce(d.client_declared_at, now()));
end $$;

-- Jeton de suivi (clé de service) : un seul actif par dossier, longue durée
create or replace function public.issue_suivi_token(p_dossier uuid, p_hash text, p_ttl_days integer default 400) returns uuid
language plpgsql security definer set search_path = public as
$$ declare tid uuid;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then raise exception 'empreinte invalide'; end if;
  if not exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'dossier introuvable'; end if;
  update public.client_tokens set revoked_at = now() where dossier_id = p_dossier and kind = 'suivi' and revoked_at is null;
  insert into public.client_tokens (dossier_id, token_hash, expires_at, kind, sent_at, sent_channel)
  values (p_dossier, p_hash, now() + make_interval(days => greatest(coalesce(p_ttl_days, 400), 1)), 'suivi', now(), 'email') returning id into tid;
  return tid;
end $$;

-- Suivi : 4 étapes, rien d'autre. Fonctionne même dossier clôturé ; plus rien après purge.
create or replace function public.portal_suivi(p_hash text) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare t public.client_tokens; d public.dossiers; ordre integer; adas boolean; planifie integer; avant integer; pose integer;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into t from public.client_tokens where token_hash = p_hash and kind = 'suivi' and revoked_at is null and expires_at > now();
  if not found then return null; end if;
  select * into d from public.dossiers where id = t.dossier_id;
  if not found or d.purged_at is not null then return null; end if;
  update public.client_tokens set last_used_at = now(), use_count = use_count + 1 where id = t.id;
  ordre := coalesce(public.statut_ordre(d.statut), 0);
  planifie := coalesce(public.statut_ordre('Planifié'), 30); avant := coalesce(public.statut_ordre('Avant pose'), 55); pose := coalesce(public.statut_ordre('Posé'), 80);
  adas := (d.equipements ->> 'camera_adas') = 'oui';
  return jsonb_build_object(
    'numero', d.numero, 'prenom', d.client_prenom, 'annule', d.statut = 'Annulé', 'expires_at', t.expires_at,
    'etapes', jsonb_build_array(
      jsonb_build_object('key', 'declaration', 'label', 'Déclaration du sinistre',
        'etat', case when d.client_declared_at is not null then 'fait' else 'en_cours' end, 'date', d.client_declared_at),
      jsonb_build_object('key', 'intervention', 'label', 'Programmation de l''intervention',
        'etat', case when d.statut = 'Clos' or ordre >= planifie or d.date_intervention is not null then 'fait' else 'a_venir' end,
        'date', d.date_intervention, 'creneau', d.creneau, 'realisee', d.statut = 'Clos' or ordre >= pose, 'en_cours', ordre >= avant and ordre < pose),
      jsonb_build_object('key', 'calibrage', 'label', 'Programmation du calibrage',
        'etat', case when not adas then 'non_requis' when d.calibration_at is not null or d.sent_to_calibreur_at is not null or d.statut = 'Clos' then 'fait' else 'a_venir' end,
        'date', coalesce(d.calibration_at, d.sent_to_calibreur_at), 'realisee', d.calibration_at is not null),
      jsonb_build_object('key', 'cloture', 'label', 'Clôture du dossier',
        'etat', case when d.statut = 'Clos' then 'fait' else 'a_venir' end, 'date', case when d.statut = 'Clos' then d.statut_change_at end)));
end $$;

revoke all on function public.portal_declare(uuid), public.issue_suivi_token(uuid, text, integer), public.portal_suivi(text) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_declare(uuid), public.issue_suivi_token(uuid, text, integer), public.portal_suivi(text) to service_role; end if; end $$;


-- ===== 38_etat_declare.sql =====
-- Étape 38 : l'état du portail porte la date de déclaration (la confirmation s'affiche sur n'importe quel appareil, pas seulement celui du clic). Rejouable.
create or replace function public.portal_state(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare d public.dossiers;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found then return null; end if;
  return jsonb_build_object(
    'form', jsonb_build_object('assureur', d.assureur),
    'renseigne', jsonb_build_object('nom', coalesce(btrim(d.client_nom), '') <> '', 'adresse', coalesce(btrim(d.client_adresse), '') <> '',
      'immatriculation', coalesce(d.plaque, '') <> '', 'n_contrat', coalesce(btrim(d.n_contrat), '') <> ''),
    'declared_at', d.client_declared_at,
    'completude', public.portal_completude(p_dossier));
end $$;


-- ===== 39_reinitialisation.sql =====
-- Étape 39 : « Réinitialiser le lien » (interne). Rejouable. Après 38_etat_declare.sql.
-- Remet le dossier à zéro côté client : photos et documents déposés, validations / demandes de reprise, déclaration, assureur,
-- véhicule (plaque, VIN, marque, modèle, année), contrat, adresse, contexte ; lien de suivi révoqué ; statut « Nouveau ».
-- Le lien de DÉPÔT reste le même et actif (prolongé à 7 jours au moins) : le client repart de zéro sur la page qu'il a déjà.
-- Identité et contact du client (nom, prénom, e-mail, téléphone) sont conservés : il faut l'e-mail pour renvoyer un lien.
-- Refusé si l'intervention est déjà planifiée ou commencée (au-delà de « Infos client reçues »). Les chemins des fichiers sont renvoyés
-- à la fonction Edge client-reset, qui les supprime du stockage (clé de service). Journal : « portail_reinitialise », compteurs seulement.
create or replace function public.portal_reset(p_dossier uuid, p_by uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare photo_paths text[]; doc_items jsonb; n_photos int; n_docs int;
begin
  if not exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  if coalesce((select public.statut_ordre(d.statut) from public.dossiers d where d.id = p_dossier), 0) > coalesce(public.statut_ordre('Infos client reçues'), 20) then
    raise exception 'Réinitialisation impossible : l''intervention est déjà planifiée ou commencée';
  end if;
  select coalesce(array_agg(x), array[]::text[]) into photo_paths
    from (select unnest(array[p.path_original, p.path_stamped]) as x from public.photos p where p.dossier_id = p_dossier and p.origine = 'client') s where x is not null;
  select coalesce(jsonb_agg(jsonb_build_object('bucket', bucket, 'path', path)), '[]'::jsonb) into doc_items
    from public.dossier_documents where dossier_id = p_dossier and kind in ('attestation_client', 'carte_grise_client');
  delete from public.client_photo_reviews where dossier_id = p_dossier;
  delete from public.photos where dossier_id = p_dossier and origine = 'client'; get diagnostics n_photos = row_count;
  delete from public.dossier_documents where dossier_id = p_dossier and kind in ('attestation_client', 'carte_grise_client'); get diagnostics n_docs = row_count;
  update public.client_tokens set revoked_at = now(), revoked_by = p_by where dossier_id = p_dossier and kind = 'suivi' and revoked_at is null;
  update public.client_tokens set expires_at = greatest(expires_at, now() + interval '7 days') where dossier_id = p_dossier and kind = 'portail' and revoked_at is null;
  update public.dossiers set client_declared_at = null, assureur = null, n_contrat = null, n_sinistre = null, plaque = null, vin = null, marque = null, modele = null,
         annee = null, client_adresse = null, contexte_sinistre = null, statut = 'Nouveau', statut_change_at = now()
   where id = p_dossier;
  insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, p_by, 'portail_reinitialise', jsonb_build_object('photos', n_photos, 'documents', n_docs));
  return jsonb_build_object('photos', n_photos, 'documents', n_docs, 'photo_paths', to_jsonb(photo_paths), 'docs', doc_items,
    'lien_actif', exists (select 1 from public.client_tokens where dossier_id = p_dossier and kind = 'portail' and revoked_at is null and expires_at > now()));
end $$;
revoke all on function public.portal_reset(uuid, uuid) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_reset(uuid, uuid) to service_role; end if; end $$;


-- ===== 40_relance_lead.sql =====
-- Étape 40 : landing page, assureur du prospect et relance « préparation de votre dossier ». Rejouable. Après 39_reinitialisation.sql.
-- 1. leads.assureur : choisi dans la liste de la landing page (même liste que le portail + « Je ne sais pas ») ; repris dans le dossier créé
--    depuis le lead (conversion manuelle, lead_to_dossier) quand il désigne un assureur précis.
-- 2. E-mail 2 « préparation de votre dossier » : la fonction Edge landing-lead pose prep_mail_due_at (45 min après la demande, ou 08:00 heure de Paris
--    si la demande ou l'échéance tombe entre minuit et 08:00 ; voir supabase/functions/_shared/lead-followup.ts). La fonction Edge lead-followup,
--    appelée toutes les 5 minutes par pg_cron (pg_net), réserve les leads échus (lead_followup_claim, atomique : for update skip locked),
--    envoie l'e-mail par Brevo et enregistre le résultat (lead_followup_result). Idempotent : un lead reçoit l'e-mail au plus une fois ;
--    un échec est réessayé au passage suivant (10 min de recul), 5 essais au plus. L'e-mail ne crée rien (ni dossier ni lien) et ne change pas
--    le statut du lead : le conseiller appelle, puis envoie le lien personnel depuis le dossier.
--    Pas d'envoi si, à l'échéance : lead déjà converti en dossier, statut « RDV pris » / « Gagné » / « Perdu » / « Injoignable », opposition,
--    pas d'e-mail, ou lead qui n'est pas un particulier (kind ≠ client).
alter table public.leads add column if not exists assureur text;
alter table public.leads add column if not exists prep_mail_due_at timestamptz;
alter table public.leads add column if not exists prep_mail_sent_at timestamptz;
alter table public.leads add column if not exists prep_mail_attempts int not null default 0;
alter table public.leads add column if not exists prep_mail_last_try_at timestamptz;
alter table public.leads add column if not exists prep_mail_error text;
alter table public.leads drop constraint if exists leads_assureur_chk;
alter table public.leads add constraint leads_assureur_chk check (length(coalesce(assureur, '')) <= 60 and length(coalesce(prep_mail_error, '')) <= 300);
create index if not exists leads_prep_mail_idx on public.leads (prep_mail_due_at) where prep_mail_due_at is not null and prep_mail_sent_at is null;

-- ===== Lead → dossier (conversion manuelle, fiche du lead) : super administrateur, mêmes règles qu'à l'étape 29, assureur repris =====
create or replace function public.lead_to_dossier(p_lead uuid) returns uuid
language plpgsql security definer set search_path = public as
$$ declare l public.leads; prenom text; nom text; did uuid;
begin
  if not public.is_admin() then raise exception 'accès refusé'; end if;
  select * into l from public.leads where id = p_lead for update;
  if not found then raise exception 'lead introuvable'; end if;
  if l.kind <> 'client' then raise exception 'Seul un lead client devient un dossier'; end if;
  if l.do_not_contact then raise exception 'Personne opposée au contact'; end if;
  if l.dossier_id is not null and exists (select 1 from public.dossiers where id = l.dossier_id) then return l.dossier_id; end if;
  prenom := nullif(split_part(btrim(coalesce(l.contact_nom, '')), ' ', 1), '');
  nom := nullif(btrim(substr(btrim(coalesce(l.contact_nom, '')), length(coalesce(prenom, '')) + 1)), '');
  if nom is null then nom := prenom; prenom := null; end if;
  insert into public.dossiers (plaque, client_nom, client_prenom, client_email, client_telephone, client_adresse, assureur)
    values (null, coalesce(nom, l.societe), prenom, l.email, l.telephone, l.ville,
            case when coalesce(btrim(l.assureur), '') in ('', 'Autre', 'Je ne sais pas') then null else btrim(l.assureur) end) returning id into did;
  update public.leads set dossier_id = did, statut = case when statut in ('Nouveau', 'À rappeler', 'Contacté', 'Injoignable') then 'Intéressé' else statut end where id = p_lead;
  return did;
end $$;

-- ===== Relance =====
-- Le lead attend-il encore l'e-mail 2 ? (hors échéance et compteur d'essais)
create or replace function public.lead_prep_mail_wanted(l public.leads) returns boolean language sql stable as
$$ select l.kind = 'client' and l.prep_mail_due_at is not null and l.prep_mail_sent_at is null
      and coalesce(btrim(l.email), '') <> '' and not l.do_not_contact
      and l.statut not in ('RDV pris', 'Gagné', 'Perdu', 'Injoignable')
      and l.dossier_id is null $$;

-- Leads échus, prêts à être envoyés (lecture seule : ?dry=1 de la fonction Edge)
create or replace function public.lead_followup_pending(p_max_attempts int default 5) returns setof uuid
language sql stable security definer set search_path = public as
$$ select id from public.leads l
    where public.lead_prep_mail_wanted(l) and l.prep_mail_due_at <= now()
      and l.prep_mail_attempts < greatest(coalesce(p_max_attempts, 5), 1)
      and (l.prep_mail_last_try_at is null or l.prep_mail_last_try_at < now() - interval '10 minutes')
    order by l.prep_mail_due_at $$;

-- Réservation atomique : incrémente le compteur d'essais, date la tentative et renvoie ce qu'il faut pour écrire l'e-mail.
-- Deux passages simultanés ne réservent jamais le même lead (for update skip locked) ; un passage interrompu après réservation
-- est rattrapé au bout de 10 minutes (jusqu'au plafond d'essais).
create or replace function public.lead_followup_claim(p_limit int default 50, p_max_attempts int default 5)
returns table (id uuid, email text, prenom text, assureur text)
language plpgsql security definer set search_path = public as
$$ begin
  return query
    with due as (
      select x.id from public.leads x
       where public.lead_prep_mail_wanted(x) and x.prep_mail_due_at <= now()
         and x.prep_mail_attempts < greatest(coalesce(p_max_attempts, 5), 1)
         and (x.prep_mail_last_try_at is null or x.prep_mail_last_try_at < now() - interval '10 minutes')
       order by x.prep_mail_due_at limit greatest(least(coalesce(p_limit, 50), 200), 1) for update skip locked
    ), upd as (
      update public.leads l set prep_mail_attempts = l.prep_mail_attempts + 1, prep_mail_last_try_at = now(), prep_mail_error = null
        from due where l.id = due.id
        returning l.id, l.email, l.contact_nom, l.assureur, l.prep_mail_due_at
    )
    select u.id, u.email, nullif(split_part(btrim(coalesce(u.contact_nom, '')), ' ', 1), ''), u.assureur from upd u order by u.prep_mail_due_at;
end $$;

-- Résultat de l'envoi : succès → prep_mail_sent_at (définitif) ; échec → message conservé (sans donnée personnelle), nouvel essai plus tard.
create or replace function public.lead_followup_result(p_lead uuid, p_ok boolean, p_error text default null) returns void
language plpgsql security definer set search_path = public as
$$ begin
  if p_ok then
    update public.leads set prep_mail_sent_at = coalesce(prep_mail_sent_at, now()), prep_mail_error = null where id = p_lead;
  else
    update public.leads set prep_mail_error = left(coalesce(p_error, 'erreur'), 300) where id = p_lead and prep_mail_sent_at is null;
  end if;
end $$;

-- Planification : pg_cron appelle la fonction Edge lead-followup toutes les 5 minutes via pg_net, avec l'en-tête x-followup-secret.
-- Le secret n'est pas dans le dépôt : l'installer une fois depuis le SQL Editor (rôle postgres) :
--   select public.schedule_lead_followup('https://<ref>.supabase.co/functions/v1/lead-followup', '<LEAD_FOLLOWUP_SECRET>');
-- Arrêt : select public.unschedule_lead_followup();
do $$ begin
  create extension if not exists pg_cron; create extension if not exists pg_net;
exception when others then raise notice 'pg_cron / pg_net indisponibles ici (%): planifier la relance autrement', sqlerrm; end $$;

create or replace function public.schedule_lead_followup(p_url text, p_secret text) returns text
language plpgsql security definer set search_path = public as
$$ declare cmd text;
begin
  if p_url !~ '^https://[a-z0-9.-]+/functions/v1/lead-followup$' then raise exception 'URL de la fonction lead-followup invalide'; end if;
  if length(coalesce(p_secret, '')) < 16 then raise exception 'Secret trop court (16 caractères au moins)'; end if;
  cmd := format('select net.http_post(url := %L, headers := %L::jsonb, body := ''{}''::jsonb, timeout_milliseconds := 20000)',
                p_url, jsonb_build_object('Content-Type', 'application/json', 'x-followup-secret', p_secret)::text);
  perform public.unschedule_lead_followup();
  perform cron.schedule('relance-leads', '*/5 * * * *', cmd);
  return 'relance-leads : toutes les 5 minutes';
exception when undefined_table or undefined_function or invalid_schema_name then
  raise exception 'pg_cron / pg_net indisponibles : impossible de planifier (%)', sqlerrm;
end $$;

create or replace function public.unschedule_lead_followup() returns void
language plpgsql security definer set search_path = public as
$$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'relance-leads';
exception when undefined_table or invalid_schema_name then null;
end $$;

revoke all on function public.lead_prep_mail_wanted(public.leads), public.lead_followup_pending(int), public.lead_followup_claim(int, int),
  public.lead_followup_result(uuid, boolean, text), public.schedule_lead_followup(text, text), public.unschedule_lead_followup()
  from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.lead_followup_pending(int), public.lead_followup_claim(int, int), public.lead_followup_result(uuid, boolean, text) to service_role; end if; end $$;
revoke all on function public.lead_to_dossier(uuid) from public, anon;
grant execute on function public.lead_to_dossier(uuid) to authenticated;


-- ===== 41_portail_etapes.sql =====
-- Étape 41 : portail client en parcours guidé (date du sinistre → carte grise → assurance → 3 photos → déclaration). Rejouable. Après 40_relance_lead.sql.
-- 1. dossiers.vitrage : vitrage endommagé, renseigné par l'OPÉRATEUR (défaut pare-brise), jamais par le client ; le portail l'affiche pour adapter
--    ses consignes photo. dossiers.circonstance_tags : mots-clés de circonstance choisis par l'opérateur (statistiques), facultatif.
-- 2. portal_state : expose date_sinistre et vitrage ; portal_save_form accepte date_sinistre (ISO, pas dans le futur à Paris, ≤ 2 ans) et n'accepte
--    plus contexte_sinistre (rédigé par l'opérateur) ; vitrage y est ignoré.
-- 3. portal_completude : date_ok ; portal_auto_advance (« Infos client reçues ») et portal_declare exigent la date, les 5 pièces et aucune pièce
--    « à refaire » (contrôle serveur, plus seulement le bouton).
-- 4. portal_reset efface aussi la date (le vitrage, saisie opérateur, est conservé).
-- 5. photos.qualite : contrôles qualité faits sur le téléphone (netteté, lumière, alertes, « envoyée quand même »), transmis à l'envoi ; l'équipe voit un ⚠.
--    portal_register_photo gagne p_meta (nouvelle signature) et relabellise les 3 photos (gros plan / plan large / intérieur).
-- 6. dossiers_tech expose vitrage (le technicien sait quel vitrage il pose) ; portal_suivi : calibrage « non requis » si vitrage ≠ pare-brise.
alter table public.dossiers add column if not exists vitrage text not null default 'pare_brise';
alter table public.dossiers drop constraint if exists dossiers_vitrage_chk;
alter table public.dossiers add constraint dossiers_vitrage_chk check (vitrage in ('pare_brise', 'vitre_avant_gauche', 'vitre_avant_droite', 'vitre_arriere_gauche', 'vitre_arriere_droite', 'lunette_arriere'));
alter table public.dossiers add column if not exists circonstance_tags text[];
alter table public.dossiers drop constraint if exists dossiers_circonstance_tags_chk;
alter table public.dossiers add constraint dossiers_circonstance_tags_chk check (circonstance_tags is null or (coalesce(array_length(circonstance_tags, 1), 0) <= 20 and length(array_to_string(circonstance_tags, ',')) <= 400));

alter table public.photos add column if not exists qualite jsonb;
alter table public.photos drop constraint if exists photos_qualite_chk;
alter table public.photos add constraint photos_qualite_chk check (qualite is null or (jsonb_typeof(qualite) = 'object' and pg_column_size(qualite) <= 2048));

-- ===== État du portail : assureur, date du sinistre, vitrage (lecture seule), indicateurs, déclaration, complétude =====
create or replace function public.portal_state(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare d public.dossiers;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found then return null; end if;
  return jsonb_build_object(
    'form', jsonb_build_object('assureur', d.assureur, 'date_sinistre', d.date_sinistre, 'vitrage', d.vitrage),
    'renseigne', jsonb_build_object('nom', coalesce(btrim(d.client_nom), '') <> '', 'adresse', coalesce(btrim(d.client_adresse), '') <> '',
      'immatriculation', coalesce(d.plaque, '') <> '', 'n_contrat', coalesce(btrim(d.n_contrat), '') <> ''),
    'declared_at', d.client_declared_at,
    'completude', public.portal_completude(p_dossier));
end $$;

-- ===== Saisie du client : liste blanche (+ date_sinistre, − contexte_sinistre) ; une valeur vide n'efface jamais une donnée =====
create or replace function public.portal_save_form(p_dossier uuid, p_form jsonb) returns void
language plpgsql security definer set search_path = public as
$$ declare
  v_nom text; v_prenom text; v_email text; v_tel text; v_adr text; v_plaque text; v_vin text; v_ass text; v_contrat text; v_date_txt text; v_date date;
  champs text[] := array[]::text[];
  g constant text := 'Valeur invalide : ';
  today date := timezone('Europe/Paris', now())::date;
begin
  if p_form is null or jsonb_typeof(p_form) <> 'object' then raise exception 'Formulaire invalide'; end if;
  if not exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  v_nom := nullif(btrim(p_form ->> 'nom'), ''); v_prenom := nullif(btrim(p_form ->> 'prenom'), '');
  v_email := lower(nullif(btrim(p_form ->> 'email'), '')); v_tel := nullif(btrim(p_form ->> 'telephone'), '');
  v_adr := nullif(btrim(p_form ->> 'adresse'), ''); v_plaque := upper(nullif(btrim(p_form ->> 'immatriculation'), ''));
  v_vin := upper(nullif(btrim(p_form ->> 'vin'), '')); v_ass := nullif(btrim(p_form ->> 'assureur'), '');
  v_contrat := nullif(btrim(p_form ->> 'n_contrat'), ''); v_date_txt := nullif(btrim(p_form ->> 'date_sinistre'), '');
  if v_nom is not null and length(v_nom) > 120 then raise exception '%nom', g; end if;
  if v_prenom is not null and length(v_prenom) > 120 then raise exception '%prénom', g; end if;
  if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$') then raise exception '%e-mail', g; end if;
  if v_tel is not null and (length(v_tel) > 30 or v_tel !~ '^[0-9+ .()-]{6,30}$') then raise exception '%téléphone', g; end if;
  if v_adr is not null and length(v_adr) > 300 then raise exception '%adresse', g; end if;
  if v_plaque is not null and v_plaque !~ '^[A-Z]{2}-[0-9]{3}-[A-Z]{2}$' then raise exception '%immatriculation (format AA-123-AA)', g; end if;
  if v_vin is not null and v_vin !~ '^[A-HJ-NPR-Z0-9]{17}$' then raise exception '%VIN (17 caractères, sans I, O ni Q)', g; end if;
  if v_ass is not null and length(v_ass) > 120 then raise exception '%assureur', g; end if;
  if v_contrat is not null and length(v_contrat) > 60 then raise exception '%numéro de contrat', g; end if;
  if v_date_txt is not null then
    if v_date_txt !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Entrez une date valide.'; end if;
    begin v_date := v_date_txt::date; exception when others then raise exception 'Entrez une date valide.'; end;
    if v_date > today then raise exception 'La date ne peut pas être dans le futur.'; end if;
    if v_date < today - interval '2 years' then raise exception 'Vérifiez la date.'; end if;
  end if;

  if v_nom is not null then champs := array_append(champs, 'nom'); end if;
  if v_prenom is not null then champs := array_append(champs, 'prenom'); end if;
  if v_email is not null then champs := array_append(champs, 'email'); end if;
  if v_tel is not null then champs := array_append(champs, 'telephone'); end if;
  if v_adr is not null then champs := array_append(champs, 'adresse'); end if;
  if v_plaque is not null then champs := array_append(champs, 'immatriculation'); end if;
  if v_vin is not null then champs := array_append(champs, 'vin'); end if;
  if v_ass is not null then champs := array_append(champs, 'assureur'); end if;
  if v_contrat is not null then champs := array_append(champs, 'n_contrat'); end if;
  if v_date is not null then champs := array_append(champs, 'date_sinistre'); end if;
  if array_length(champs, 1) is null then return; end if;

  update public.dossiers set client_nom = coalesce(v_nom, client_nom), client_prenom = coalesce(v_prenom, client_prenom),
         client_email = coalesce(v_email, client_email), client_telephone = coalesce(v_tel, client_telephone),
         client_adresse = coalesce(v_adr, client_adresse), plaque = coalesce(v_plaque, plaque), vin = coalesce(v_vin, vin),
         assureur = coalesce(v_ass, assureur), n_contrat = coalesce(v_contrat, n_contrat), date_sinistre = coalesce(v_date, date_sinistre)
   where id = p_dossier;
  insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, null, 'saisie_client', jsonb_build_object('champs', to_jsonb(champs)));
end $$;

-- ===== Complétude : 5 pièces (carte grise, attestation, 3 photos) + date_ok =====
create or replace function public.portal_completude(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare
  slots text[] := array['cl_carte_grise', 'cl_memo_assurance', 'cl_bris_1', 'cl_bris_2', 'cl_bris_3', 'cl_bris_4', 'cl_bris_5', 'cl_bris_6', 'cl_vin'];
  s text; n integer; lastp timestamptz; r public.client_photo_reviews; st text; msg text;
  out jsonb := '[]'::jsonb; recus integer := 0; d public.dossiers; formok boolean;
begin
  foreach s in array slots loop
    select count(*), max(p.server_time) into n, lastp from public.photos p where p.dossier_id = p_dossier and p.step_key = s and p.origine = 'client';
    if s in ('cl_memo_assurance', 'cl_carte_grise') then
      select n + count(*), greatest(lastp, max(dd.created_at)) into n, lastp from public.dossier_documents dd
       where dd.dossier_id = p_dossier and dd.kind = case s when 'cl_memo_assurance' then 'attestation_client' else 'carte_grise_client' end;
    end if;
    select * into r from public.client_photo_reviews x where x.dossier_id = p_dossier and x.slot = s order by x.created_at desc limit 1;
    st := case when n = 0 then 'manquante' else 'recue' end; msg := null;
    if found and (lastp is null or r.created_at >= lastp) then
      if r.decision = 'a_refaire' then st := 'a_refaire'; msg := r.message; elsif n > 0 then st := 'validee'; end if;
    end if;
    if array_position(slots, s) <= 5 and n > 0 and st <> 'a_refaire' then recus := recus + 1; end if;
    out := out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('slot', s, 'photos', n, 'statut', st, 'message', msg)));
  end loop;
  select * into d from public.dossiers where id = p_dossier;
  formok := coalesce(btrim(d.client_nom), '') <> '' and coalesce(btrim(d.client_prenom), '') <> '' and coalesce(btrim(d.client_email), '') <> ''
        and coalesce(btrim(d.client_telephone), '') <> '' and coalesce(btrim(d.client_adresse), '') <> '' and coalesce(d.plaque, '') <> ''
        and coalesce(btrim(d.assureur), '') <> '' and coalesce(btrim(d.n_contrat), '') <> '';
  return jsonb_build_object('recus', recus, 'attendus', 5, 'form_ok', formok, 'date_ok', d.date_sinistre is not null, 'slots', out);
end $$;

-- ===== « Infos client reçues » : formulaire, 5 pièces ET date du sinistre =====
create or replace function public.portal_auto_advance(p_dossier uuid) returns text
language plpgsql security definer set search_path = public as
$$ declare c jsonb; cur text;
begin
  select statut into cur from public.dossiers where id = p_dossier;
  if cur is distinct from 'Nouveau' then return cur; end if;
  c := public.portal_completude(p_dossier);
  if (c ->> 'recus')::int >= (c ->> 'attendus')::int and (c ->> 'form_ok')::boolean and (c ->> 'date_ok')::boolean then
    update public.dossiers set statut = 'Infos client reçues' where id = p_dossier;
    return 'Infos client reçues';
  end if;
  return cur;
end $$;

-- ===== Déclaration : contrôle serveur (date, 5 pièces, rien « à refaire ») ; idempotente une fois datée =====
create or replace function public.portal_declare(p_dossier uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers; first boolean := false; c jsonb; manque text[] := array[]::text[]; s jsonb; k text;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found then raise exception 'dossier introuvable'; end if;
  if d.client_declared_at is null then
    if d.date_sinistre is null then raise exception 'Indiquez la date du sinistre.'; end if;
    c := public.portal_completude(p_dossier);
    -- dans l'ordre du parcours : carte grise, attestation, gros plan (cl_bris_2), plan large (cl_bris_1), intérieur (cl_bris_3)
    foreach k in array array['cl_carte_grise', 'cl_memo_assurance', 'cl_bris_2', 'cl_bris_1', 'cl_bris_3'] loop
      select x into s from jsonb_array_elements(c -> 'slots') x where x ->> 'slot' = k;
      if s is null or (s ->> 'photos')::int = 0 or (s ->> 'statut') = 'a_refaire' then
        manque := array_append(manque, case k when 'cl_carte_grise' then 'la carte grise' when 'cl_memo_assurance' then 'l''attestation d''assurance'
          when 'cl_bris_2' then 'la photo gros plan' when 'cl_bris_1' then 'la photo plan large' else 'la photo intérieur' end);
      end if;
    end loop;
    if coalesce(btrim(d.assureur), '') = '' then manque := array_append(manque, 'votre compagnie d''assurance'); end if;
    if array_length(manque, 1) is not null then raise exception 'Il manque : %.', array_to_string(manque, ', '); end if;
    update public.dossiers set client_declared_at = now() where id = p_dossier;
    insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, null, 'declaration_client', '{}'::jsonb);
    first := true;
  end if;
  return jsonb_build_object('premiere', first, 'declared_at', coalesce(d.client_declared_at, now()));
end $$;

-- ===== Réinitialisation (interne) : la date du sinistre repart aussi ; le vitrage (saisie opérateur) reste =====
create or replace function public.portal_reset(p_dossier uuid, p_by uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare photo_paths text[]; doc_items jsonb; n_photos int; n_docs int;
begin
  if not exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  if coalesce((select public.statut_ordre(d.statut) from public.dossiers d where d.id = p_dossier), 0) > coalesce(public.statut_ordre('Infos client reçues'), 20) then
    raise exception 'Réinitialisation impossible : l''intervention est déjà planifiée ou commencée';
  end if;
  select coalesce(array_agg(x), array[]::text[]) into photo_paths
    from (select unnest(array[p.path_original, p.path_stamped]) as x from public.photos p where p.dossier_id = p_dossier and p.origine = 'client') s where x is not null;
  select coalesce(jsonb_agg(jsonb_build_object('bucket', bucket, 'path', path)), '[]'::jsonb) into doc_items
    from public.dossier_documents where dossier_id = p_dossier and kind in ('attestation_client', 'carte_grise_client');
  delete from public.client_photo_reviews where dossier_id = p_dossier;
  delete from public.photos where dossier_id = p_dossier and origine = 'client'; get diagnostics n_photos = row_count;
  delete from public.dossier_documents where dossier_id = p_dossier and kind in ('attestation_client', 'carte_grise_client'); get diagnostics n_docs = row_count;
  update public.client_tokens set revoked_at = now(), revoked_by = p_by where dossier_id = p_dossier and kind = 'suivi' and revoked_at is null;
  update public.client_tokens set expires_at = greatest(expires_at, now() + interval '7 days') where dossier_id = p_dossier and kind = 'portail' and revoked_at is null;
  update public.dossiers set client_declared_at = null, assureur = null, n_contrat = null, n_sinistre = null, plaque = null, vin = null, marque = null, modele = null,
         annee = null, client_adresse = null, contexte_sinistre = null, date_sinistre = null, statut = 'Nouveau', statut_change_at = now()
   where id = p_dossier;
  insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, p_by, 'portail_reinitialise', jsonb_build_object('photos', n_photos, 'documents', n_docs));
  return jsonb_build_object('photos', n_photos, 'documents', n_docs, 'photo_paths', to_jsonb(photo_paths), 'docs', doc_items,
    'lien_actif', exists (select 1 from public.client_tokens where dossier_id = p_dossier and kind = 'portail' and revoked_at is null and expires_at > now()));
end $$;

-- ===== Photo du client : + métadonnées de qualité (clés en liste blanche, nombres bornés) ; nouveaux libellés des 3 photos =====
drop function if exists public.portal_register_photo(uuid, uuid, text, text, text);
create or replace function public.portal_register_photo(p_dossier uuid, p_id uuid, p_slot text, p_sha text, p_ua text default null, p_meta jsonb default null) returns void
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers; label text; q jsonb := null; w int := null; h int := null; mode text := null; a jsonb; alertes jsonb := '[]'::jsonb;
begin
  if p_slot is null or p_slot !~ '^cl_(vin|carte_grise|memo_assurance|bris_[1-6])$' then raise exception 'Pièce inconnue'; end if;
  if p_sha is null or p_sha !~ '^[0-9a-f]{64}$' then raise exception 'empreinte invalide'; end if;
  select * into d from public.dossiers where id = p_dossier;
  if not found then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  if (select count(*) from public.photos where dossier_id = p_dossier and origine = 'client') >= 30 then raise exception 'Limite de photos atteinte pour ce dossier'; end if;
  if (select count(*) from public.photos where dossier_id = p_dossier and step_key = p_slot and origine = 'client') >= 4 then raise exception 'Trop de photos pour cette pièce'; end if;
  label := case p_slot when 'cl_vin' then 'VIN (client)' when 'cl_carte_grise' then 'Carte grise (client)' when 'cl_memo_assurance' then 'Attestation d''assurance (client)'
    when 'cl_bris_2' then 'Gros plan de l''impact (client)' when 'cl_bris_1' then 'Plan large (client)' when 'cl_bris_3' then 'Intérieur (client)'
    else 'Photo supplémentaire (client) ' || (right(p_slot, 1)::int - 3)::text end;
  if p_meta is not null and jsonb_typeof(p_meta) = 'object' and pg_column_size(p_meta) <= 2048 then
    if jsonb_typeof(p_meta -> 'w') = 'number' and (p_meta ->> 'w')::numeric between 1 and 20000 then w := (p_meta ->> 'w')::numeric::int; end if;
    if jsonb_typeof(p_meta -> 'h') = 'number' and (p_meta ->> 'h')::numeric between 1 and 20000 then h := (p_meta ->> 'h')::numeric::int; end if;
    if p_meta ->> 'mode' in ('camera', 'galerie') then mode := p_meta ->> 'mode'; end if;
    if jsonb_typeof(p_meta -> 'alertes') = 'array' then
      for a in select * from jsonb_array_elements(p_meta -> 'alertes') limit 8 loop
        if jsonb_typeof(a) = 'string' and (a #>> '{}') in ('flou', 'sombre', 'reflets', 'petite') then alertes := alertes || a; end if;
      end loop;
    end if;
    q := jsonb_strip_nulls(jsonb_build_object(
      'nettete', case when jsonb_typeof(p_meta -> 'nettete') = 'number' then least(greatest((p_meta ->> 'nettete')::numeric, 0), 10) end,
      'lumi', case when jsonb_typeof(p_meta -> 'lumi') = 'number' then least(greatest((p_meta ->> 'lumi')::numeric, 0), 255) end,
      'crames', case when jsonb_typeof(p_meta -> 'crames') = 'number' then least(greatest((p_meta ->> 'crames')::numeric, 0), 1) end,
      'alertes', case when jsonb_array_length(alertes) > 0 then alertes end,
      'quand_meme', case when jsonb_typeof(p_meta -> 'quand_meme') = 'boolean' then (p_meta -> 'quand_meme')::boolean end,
      'source_px', case when jsonb_typeof(p_meta -> 'source_px') = 'array' and jsonb_array_length(p_meta -> 'source_px') = 2
        and jsonb_typeof(p_meta -> 'source_px' -> 0) = 'number' and jsonb_typeof(p_meta -> 'source_px' -> 1) = 'number'
        then jsonb_build_array(least(greatest((p_meta -> 'source_px' ->> 0)::numeric, 0), 100000)::int, least(greatest((p_meta -> 'source_px' ->> 1)::numeric, 0), 100000)::int) end,
      'vitrage', d.vitrage));
    if q = '{}'::jsonb then q := null; end if;
  end if;
  insert into public.photos (id, dossier_id, step_key, step_label, user_id, plaque, numero, path_original, path_stamped, sha256, device_time, origine, phase, user_agent, width, height, capture_mode, qualite)
  values (p_id, p_dossier, p_slot, label, null, coalesce(d.plaque, 'SANS PLAQUE'), d.numero,
          p_dossier::text || '/' || p_id::text || '/original.jpg', p_dossier::text || '/' || p_id::text || '/original.jpg', p_sha, now(), 'client', 'client', left(p_ua, 300), w, h, mode, q);
end $$;

-- ===== Vue du technicien : + vitrage (en fin de liste) =====
drop view if exists public.dossiers_tech;
create view public.dossiers_tech with (security_barrier = true) as
select d.id, d.numero, s.technicien as statut_technicien, d.statut_change_at, d.technicien_id, d.created_at, d.updated_at,
       d.plaque, d.vin, d.marque, d.modele, d.annee, d.finition, d.equipements,
       d.client_nom, d.client_prenom, d.client_telephone, d.client_adresse,
       d.ref_pare_brise, d.date_intervention, d.heure_intervention, d.creneau, d.calibrage_requis, d.calibrage_statut,
       d.calibration_status, d.calibration_note, d.calibration_at,
       d.sent_to_tech_at, d.tech_seen_at, d.tech_done_at, d.sent_to_calibreur_at,
       case when d.franchise is not null then 0::numeric end as franchise,
       case when d.date_declaration is not null then date '1970-01-01' end as date_declaration,
       d.calibration_conforme,
       d.vitrage
  from public.dossiers d
  left join public.statuts s on s.key = d.statut
 where d.technicien_id = auth.uid() and public.is_active();
revoke all on public.dossiers_tech from public, anon, authenticated;
grant select on public.dossiers_tech to authenticated;

-- ===== Suivi : calibrage « non requis » quand le vitrage n'est pas le pare-brise =====
create or replace function public.portal_suivi(p_hash text) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare t public.client_tokens; d public.dossiers; ordre integer; adas boolean; planifie integer; avant integer; pose integer;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into t from public.client_tokens where token_hash = p_hash and kind = 'suivi' and revoked_at is null and expires_at > now();
  if not found then return null; end if;
  select * into d from public.dossiers where id = t.dossier_id;
  if not found or d.purged_at is not null then return null; end if;
  update public.client_tokens set last_used_at = now(), use_count = use_count + 1 where id = t.id;
  ordre := coalesce(public.statut_ordre(d.statut), 0);
  planifie := coalesce(public.statut_ordre('Planifié'), 30); avant := coalesce(public.statut_ordre('Avant pose'), 55); pose := coalesce(public.statut_ordre('Posé'), 80);
  adas := d.vitrage = 'pare_brise' and ((d.equipements ->> 'camera_adas') = 'oui' or coalesce(d.calibrage_requis, false));
  return jsonb_build_object(
    'numero', d.numero, 'prenom', d.client_prenom, 'annule', d.statut = 'Annulé', 'expires_at', t.expires_at,
    'etapes', jsonb_build_array(
      jsonb_build_object('key', 'declaration', 'label', 'Déclaration du sinistre',
        'etat', case when d.client_declared_at is not null then 'fait' else 'en_cours' end, 'date', d.client_declared_at),
      jsonb_build_object('key', 'intervention', 'label', 'Programmation de l''intervention',
        'etat', case when d.statut = 'Clos' or ordre >= planifie or d.date_intervention is not null then 'fait' else 'a_venir' end,
        'date', d.date_intervention, 'creneau', d.creneau, 'realisee', d.statut = 'Clos' or ordre >= pose, 'en_cours', ordre >= avant and ordre < pose),
      jsonb_build_object('key', 'calibrage', 'label', 'Programmation du calibrage',
        'etat', case when not adas then 'non_requis' when d.calibration_at is not null or d.sent_to_calibreur_at is not null or d.statut = 'Clos' then 'fait' else 'a_venir' end,
        'date', coalesce(d.calibration_at, d.sent_to_calibreur_at), 'realisee', d.calibration_at is not null),
      jsonb_build_object('key', 'cloture', 'label', 'Clôture du dossier',
        'etat', case when d.statut = 'Clos' then 'fait' else 'a_venir' end, 'date', case when d.statut = 'Clos' then d.statut_change_at end)));
end $$;

-- ===== Droits : portail par la clé de service seulement =====
revoke all on function public.portal_state(uuid), public.portal_save_form(uuid, jsonb), public.portal_completude(uuid), public.portal_auto_advance(uuid),
  public.portal_declare(uuid), public.portal_reset(uuid, uuid), public.portal_register_photo(uuid, uuid, text, text, text, jsonb), public.portal_suivi(text)
  from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_state(uuid), public.portal_save_form(uuid, jsonb), public.portal_completude(uuid), public.portal_auto_advance(uuid),
    public.portal_declare(uuid), public.portal_reset(uuid, uuid), public.portal_register_photo(uuid, uuid, text, text, text, jsonb), public.portal_suivi(text) to service_role; end if; end $$;

-- ===== 42_suivi_depuis_portail.sql =====
-- Étape 42 : le bouton « Suivre mon sinistre » de la page de confirmation marche à tout moment, pas seulement juste après « Enregistrer ma déclaration ».
-- Le lien de suivi (jeton à part, envoyé par e-mail) n'est connu qu'au moment de la déclaration (seule son empreinte est en base). Le portail peut donc aussi
-- ouvrir la page de suivi avec son propre lien : même contenu (4 étapes, rien d'autre), pas de nouveau jeton, le lien de l'e-mail reste valable.
-- Rejouable. Retour arrière : remettre portal_suivi de 41_portail_etapes.sql et supprimer portal_suivi_portail / portal_suivi_dossier.

-- Contenu de la page de suivi (extrait de portal_suivi de l'étape 41, inchangé)
create or replace function public.portal_suivi_dossier(p_dossier uuid, p_expires timestamptz) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers; ordre integer; adas boolean; planifie integer; avant integer; pose integer;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found or d.purged_at is not null then return null; end if;
  ordre := coalesce(public.statut_ordre(d.statut), 0);
  planifie := coalesce(public.statut_ordre('Planifié'), 30); avant := coalesce(public.statut_ordre('Avant pose'), 55); pose := coalesce(public.statut_ordre('Posé'), 80);
  adas := d.vitrage = 'pare_brise' and ((d.equipements ->> 'camera_adas') = 'oui' or coalesce(d.calibrage_requis, false));
  return jsonb_build_object(
    'numero', d.numero, 'prenom', d.client_prenom, 'annule', d.statut = 'Annulé', 'expires_at', p_expires,
    'etapes', jsonb_build_array(
      jsonb_build_object('key', 'declaration', 'label', 'Déclaration du sinistre',
        'etat', case when d.client_declared_at is not null then 'fait' else 'en_cours' end, 'date', d.client_declared_at),
      jsonb_build_object('key', 'intervention', 'label', 'Programmation de l''intervention',
        'etat', case when d.statut = 'Clos' or ordre >= planifie or d.date_intervention is not null then 'fait' else 'a_venir' end,
        'date', d.date_intervention, 'creneau', d.creneau, 'realisee', d.statut = 'Clos' or ordre >= pose, 'en_cours', ordre >= avant and ordre < pose),
      jsonb_build_object('key', 'calibrage', 'label', 'Programmation du calibrage',
        'etat', case when not adas then 'non_requis' when d.calibration_at is not null or d.sent_to_calibreur_at is not null or d.statut = 'Clos' then 'fait' else 'a_venir' end,
        'date', coalesce(d.calibration_at, d.sent_to_calibreur_at), 'realisee', d.calibration_at is not null),
      jsonb_build_object('key', 'cloture', 'label', 'Clôture du dossier',
        'etat', case when d.statut = 'Clos' then 'fait' else 'a_venir' end, 'date', case when d.statut = 'Clos' then d.statut_change_at end)));
end $$;

-- Lien de suivi (jeton « suivi »)
create or replace function public.portal_suivi(p_hash text) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare t public.client_tokens; r jsonb;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into t from public.client_tokens where token_hash = p_hash and kind = 'suivi' and revoked_at is null and expires_at > now();
  if not found then return null; end if;
  r := public.portal_suivi_dossier(t.dossier_id, t.expires_at);
  if r is null then return null; end if;
  update public.client_tokens set last_used_at = now(), use_count = use_count + 1 where id = t.id;
  return r;
end $$;

-- Lien du portail (jeton « portail ») : lecture seule, sans compter une visite
create or replace function public.portal_suivi_portail(p_hash text) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare t public.client_tokens;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into t from public.client_tokens where token_hash = p_hash and kind = 'portail' and revoked_at is null and expires_at > now();
  if not found then return null; end if;
  return public.portal_suivi_dossier(t.dossier_id, t.expires_at);
end $$;

revoke all on function public.portal_suivi_dossier(uuid, timestamptz), public.portal_suivi(text), public.portal_suivi_portail(text) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_suivi_dossier(uuid, timestamptz), public.portal_suivi(text), public.portal_suivi_portail(text) to service_role; end if; end $$;
