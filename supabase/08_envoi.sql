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
