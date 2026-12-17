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
