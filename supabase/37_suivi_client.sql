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
