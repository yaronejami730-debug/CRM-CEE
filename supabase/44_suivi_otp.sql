-- Étape 44 : vérification par code (SMS ou e-mail) avant d'afficher la page de suivi. Rejouable. Après 43_calibreur_lien.sql.
--  * Le client ouvre son lien de suivi, choisit SMS ou e-mail, reçoit un code à 6 chiffres (10 min, 5 essais) puis saisit le code.
--  * Seule l'empreinte du code est stockée. Un code = un envoi par minute, 5 par heure et par lien. Après saisie juste, une session
--    de 12 h est ouverte pour cet appareil (empreinte seulement, comme les jetons).
--  * Tout passe par la clé de service (fonction Edge client-portal) : aucune table ni fonction n'est accessible depuis le navigateur.
create table if not exists public.suivi_otp (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  channel text not null check (channel in ('sms', 'email')),
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  attempts integer not null default 0,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists suivi_otp_token_idx on public.suivi_otp (token_hash, created_at desc);

create table if not exists public.suivi_session (
  session_hash text primary key check (session_hash ~ '^[0-9a-f]{64}$'),
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists suivi_session_token_idx on public.suivi_session (token_hash);

alter table public.suivi_otp enable row level security;
alter table public.suivi_session enable row level security;
revoke all on public.suivi_otp, public.suivi_session from public, anon, authenticated;

-- Dossier d'un lien actif (jeton de suivi OU de portail, non révoqué, non expiré, dossier non purgé) ; null sinon
create or replace function public.suivi_token_dossier(p_hash text) returns uuid
language plpgsql stable security definer set search_path = public as
$$ declare d uuid;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  select t.dossier_id into d from public.client_tokens t join public.dossiers x on x.id = t.dossier_id
   where t.token_hash = p_hash and t.kind in ('suivi', 'portail') and t.revoked_at is null and t.expires_at > now() and x.purged_at is null;
  return d;
end $$;

-- Coordonnées du client pour l'envoi du code (clé de service seulement ; le serveur les masque avant de les montrer)
create or replace function public.suivi_otp_target(p_hash text) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare d uuid; r public.dossiers;
begin
  d := public.suivi_token_dossier(p_hash);
  if d is null then return null; end if;
  select * into r from public.dossiers where id = d;
  return jsonb_build_object('dossier_id', d, 'prenom', r.client_prenom, 'telephone', nullif(btrim(r.client_telephone), ''), 'email', nullif(btrim(r.client_email), ''));
end $$;

-- Enregistre un nouveau code (l'empreinte, jamais le code). Annule les codes précédents. 1 par minute, 5 par heure et par lien.
create or replace function public.suivi_otp_issue(p_hash text, p_channel text, p_code_hash text, p_ttl_s integer default 600) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare d uuid; exp timestamptz;
begin
  if p_channel not in ('sms', 'email') then raise exception 'Moyen d''envoi inconnu.'; end if;
  if p_code_hash is null or p_code_hash !~ '^[0-9a-f]{64}$' then raise exception 'Code invalide.'; end if;
  d := public.suivi_token_dossier(p_hash);
  if d is null then raise exception 'Ce lien n''est plus valable.'; end if;
  if exists (select 1 from public.suivi_otp where token_hash = p_hash and created_at > now() - interval '60 seconds') then
    raise exception 'Patientez une minute avant de demander un nouveau code.'; end if;
  if (select count(*) from public.suivi_otp where token_hash = p_hash and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'Trop de demandes de code. Réessayez dans une heure.'; end if;
  delete from public.suivi_otp where created_at < now() - interval '2 days';
  delete from public.suivi_session where expires_at < now();
  update public.suivi_otp set consumed_at = now() where token_hash = p_hash and consumed_at is null;
  exp := now() + make_interval(secs => least(greatest(coalesce(p_ttl_s, 600), 60), 1800));
  insert into public.suivi_otp (token_hash, dossier_id, channel, code_hash, expires_at) values (p_hash, d, p_channel, p_code_hash, exp);
  return jsonb_build_object('expires_at', exp);
end $$;

-- Vérifie un code. 5 essais par code. Renvoie { ok } ou { ok:false, restants } ou { ok:false, verrouille:true } (jamais d'exception : l'essai doit être compté).
create or replace function public.suivi_otp_check(p_hash text, p_code_hash text) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare o public.suivi_otp;
begin
  if public.suivi_token_dossier(p_hash) is null then return jsonb_build_object('ok', false, 'verrouille', true); end if;
  select * into o from public.suivi_otp where token_hash = p_hash and consumed_at is null and expires_at > now() order by created_at desc limit 1 for update;
  if not found then return jsonb_build_object('ok', false, 'verrouille', true); end if;
  if o.attempts >= 5 then update public.suivi_otp set consumed_at = now() where id = o.id; return jsonb_build_object('ok', false, 'verrouille', true); end if;
  if p_code_hash is not null and o.code_hash = p_code_hash then
    update public.suivi_otp set consumed_at = now(), attempts = attempts + 1 where id = o.id;
    return jsonb_build_object('ok', true);
  end if;
  update public.suivi_otp set attempts = attempts + 1, consumed_at = case when attempts + 1 >= 5 then now() end where id = o.id;
  return jsonb_build_object('ok', false, 'restants', greatest(5 - (o.attempts + 1), 0), 'verrouille', o.attempts + 1 >= 5);
end $$;

-- Session de l'appareil après un code juste (empreinte seulement). 20 sessions au plus par lien.
create or replace function public.suivi_session_issue(p_hash text, p_session_hash text, p_ttl_hours integer default 12) returns timestamptz
language plpgsql security definer set search_path = public as
$$ declare d uuid; exp timestamptz;
begin
  if p_session_hash is null or p_session_hash !~ '^[0-9a-f]{64}$' then raise exception 'Session invalide.'; end if;
  d := public.suivi_token_dossier(p_hash);
  if d is null then raise exception 'Ce lien n''est plus valable.'; end if;
  exp := now() + make_interval(hours => least(greatest(coalesce(p_ttl_hours, 12), 1), 72));
  delete from public.suivi_session where token_hash = p_hash and session_hash in
    (select session_hash from public.suivi_session where token_hash = p_hash order by created_at desc offset 19);
  insert into public.suivi_session (session_hash, token_hash, dossier_id, expires_at) values (p_session_hash, p_hash, d, exp);
  return exp;
end $$;

create or replace function public.suivi_session_ok(p_hash text, p_session_hash text) returns boolean
language plpgsql stable security definer set search_path = public as
$$ begin
  if p_session_hash is null or p_session_hash !~ '^[0-9a-f]{64}$' or public.suivi_token_dossier(p_hash) is null then return false; end if;
  return exists (select 1 from public.suivi_session where session_hash = p_session_hash and token_hash = p_hash and expires_at > now());
end $$;

revoke all on function public.suivi_token_dossier(text), public.suivi_otp_target(text), public.suivi_otp_issue(text, text, text, integer), public.suivi_otp_check(text, text),
  public.suivi_session_issue(text, text, integer), public.suivi_session_ok(text, text) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.suivi_token_dossier(text), public.suivi_otp_target(text), public.suivi_otp_issue(text, text, text, integer), public.suivi_otp_check(text, text),
    public.suivi_session_issue(text, text, integer), public.suivi_session_ok(text, text) to service_role; end if; end $$;
