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
