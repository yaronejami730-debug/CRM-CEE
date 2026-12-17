-- Étape 86 (24/11/2026), demandes du propriétaire :
--  1. RAPPELS : depuis le CRM ou le lien /saisie, un jour et une heure en deux touches ; le client reçoit tout de suite un e-mail de
--     confirmation, puis un e-mail 15 minutes avant ; le bureau est prévenu au même moment dans la web app des dossiers.
--     Une tâche planifiée (pg_cron + pg_net, chaque minute) appelle la fonction Edge « rappels ».
--  2. APPELS DANS LA MESSAGERIE : chaque appel Ringover terminé avec le numéro d'un client arrive dans la messagerie de son dossier,
--     avec l'enregistrement à écouter (colonne audio). Écrit par la fonction « ringover » (clé de service), jamais par un navigateur.
--  3. RELANCES : carte grise et attestation reçues, seules les photos manquent → le client n'est plus relancé ; le bureau est prévenu
--     (canal « bureau » dans l'historique des relances, alerte « photos » dans la web app).
-- Rejouable. Après 84_ringover.sql et 85_date_declaration_portail.sql.

-- ===== Alertes de la web app : nouveaux types =====
alter table public.saisie_alertes drop constraint if exists saisie_alertes_type_check;
alter table public.saisie_alertes add constraint saisie_alertes_type_check check (type in ('message', 'piece', 'declaration', 'relance', 'rappel', 'photos', 'appel', 'etape'));

-- ===== Relances : le canal « bureau » (client non relancé, bureau prévenu) =====
create or replace function public.lien_relance_resultat(p_token uuid, p_ok boolean, p_canaux text default null) returns void
language plpgsql security definer set search_path = public as
$$ declare r public.lien_relances;
begin
  select * into r from public.lien_relances where token_id = p_token order by tente_le desc limit 1;
  if p_ok then
    update public.lien_relances set canaux = case when p_canaux in ('email+sms', 'bureau') then p_canaux else 'email' end where id = r.id;
    if r.precedent_token_id is not null and p_canaux is distinct from 'bureau' then
      update public.client_tokens set sent_at = now(), sent_channel = case when p_canaux = 'email+sms' then 'email+sms' else 'email' end where id = p_token;
    end if;
  else
    update public.lien_relances set canaux = 'echec' where id = r.id;
    if r.precedent_token_id is not null then
      update public.client_tokens set revoked_at = now() where id = p_token and revoked_at is null;
      update public.client_tokens t set revoked_at = null
       where t.id = r.precedent_token_id and t.revoked_at = r.tente_le and t.revoked_by is null and t.expires_at > now()
         and not exists (select 1 from public.client_tokens x where x.dossier_id = t.dossier_id and x.kind = 'portail' and x.revoked_at is null);
    end if;
  end if;
end $$;
revoke all on function public.lien_relance_resultat(uuid, boolean, text) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.lien_relance_resultat(uuid, boolean, text) to service_role; end if; end $$;

-- ===== Messagerie : appels Ringover =====
alter table public.dossier_messages add column if not exists audio text check (audio is null or audio ~ '^https://cdn(-eu|-us)?\.ringover\.com/');
alter table public.dossier_messages add column if not exists appel_id text;
create unique index if not exists dossier_messages_appel on public.dossier_messages (appel_id) where appel_id is not null;

create or replace function public.dossier_messages_auteur() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  new.body := btrim(new.body);
  new.created_at := now();
  if auth.uid() is null and current_setting('app.saisie_message', true) = '1' then
    new.author_id := null; new.author_nom := 'Lien de saisie'; new.author_role := 'saisie'; new.audio := null; new.appel_id := null;
    return new;
  end if;
  if auth.uid() is null and current_setting('app.ringover_message', true) = '1' then
    new.author_id := null; new.author_nom := 'Ringover'; new.author_role := 'appel';
    new.created_at := coalesce(nullif(current_setting('app.ringover_le', true), '')::timestamptz, now());
    return new;
  end if;
  new.author_id := auth.uid(); new.audio := null; new.appel_id := null;
  select coalesce(nullif(btrim(p.nom), ''), 'Équipe'), p.role into new.author_nom, new.author_role from public.profiles p where p.id = auth.uid();
  return new;
end $$;

-- Un appel → un message (créé une fois, puis complété quand l'enregistrement arrive). Renvoie true si le message est nouveau.
create or replace function public.ringover_appel_message(p_dossier uuid, p_appel text, p_le timestamptz, p_body text, p_audio text) returns boolean
language plpgsql security definer set search_path = public as
$$ declare n integer;
begin
  if p_appel is null or length(p_appel) > 80 then raise exception 'appel invalide'; end if;
  if p_audio is not null and p_audio !~ '^https://cdn(-eu|-us)?\.ringover\.com/' then p_audio := null; end if;
  update public.dossier_messages set body = left(p_body, 2000), audio = coalesce(p_audio, audio) where appel_id = p_appel;
  get diagnostics n = row_count;
  if n > 0 then return false; end if;
  perform set_config('app.ringover_message', '1', true);
  perform set_config('app.ringover_le', coalesce(p_le, now())::text, true);
  insert into public.dossier_messages (dossier_id, body, audio, appel_id) values (p_dossier, left(p_body, 2000), p_audio, p_appel)
  on conflict (appel_id) where appel_id is not null do nothing;
  get diagnostics n = row_count;
  perform set_config('app.ringover_message', '', true);
  return n > 0;
end $$;
revoke all on function public.ringover_appel_message(uuid, text, timestamptz, text, text) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.ringover_appel_message(uuid, text, timestamptz, text, text) to service_role; end if; end $$;

-- Numéro au format Ringover (33612345678) : chiffres seuls, 0X… → 33X…, 00… → …
create or replace function public.tel_e164(p text) returns text language sql immutable as
$$ select case when d ~ '^0[1-9]\d{8}$' then '33' || substr(d, 2) when d ~ '^00' then substr(d, 3) else d end
     from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x $$;
create index if not exists dossiers_tel_e164 on public.dossiers (public.tel_e164(client_telephone)) where purged_at is null;

-- Le dossier le plus récent de chaque numéro appelé (les appels arrivent dans ce dossier)
create or replace function public.ringover_dossiers_par_numeros(p_numeros text[]) returns table (numero text, dossier_id uuid)
language sql stable security definer set search_path = public as
$$ select distinct on (public.tel_e164(d.client_telephone)) public.tel_e164(d.client_telephone), d.id
     from public.dossiers d
    where d.purged_at is null and public.tel_e164(d.client_telephone) = any (p_numeros)
    order by public.tel_e164(d.client_telephone), d.created_at desc $$;
revoke all on function public.ringover_dossiers_par_numeros(text[]) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.ringover_dossiers_par_numeros(text[]) to service_role; end if; end $$;

-- ===== Rappels =====
create table if not exists public.rappels (
  id uuid primary key default gen_random_uuid(),
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  quand timestamptz not null,
  source text not null check (source in ('crm', 'saisie')),
  cree_par uuid,
  cree_par_nom text check (cree_par_nom is null or length(cree_par_nom) <= 120),
  confirmation_envoyee_at timestamptz,
  confirmation_canal text check (confirmation_canal is null or confirmation_canal in ('email', 'echec')),
  rappel_envoye_at timestamptz,
  bureau_prevenu_at timestamptz,
  annule_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists rappels_dossier on public.rappels (dossier_id, quand desc);
create index if not exists rappels_a_venir on public.rappels (quand) where annule_at is null and (rappel_envoye_at is null or bureau_prevenu_at is null);
alter table public.rappels enable row level security;
revoke all on public.rappels from anon, authenticated;
grant select on public.rappels to authenticated;
drop policy if exists rappels_select on public.rappels;
create policy rappels_select on public.rappels for select to authenticated using (public.is_staff());

-- À traiter maintenant : 15 minutes avant (et jusqu'à 30 minutes après, si la tâche a pris du retard)
create or replace function public.rappels_dus() returns table (id uuid, dossier_id uuid, quand timestamptz, client_du boolean, bureau_du boolean,
  prenom text, email text, telephone text, numero text)
language sql stable security definer set search_path = public as
$$ select r.id, r.dossier_id, r.quand, r.rappel_envoye_at is null, r.bureau_prevenu_at is null,
          d.client_prenom::text, d.client_email::text, d.client_telephone::text, d.numero::text
     from public.rappels r join public.dossiers d on d.id = r.dossier_id
    where r.annule_at is null and (r.rappel_envoye_at is null or r.bureau_prevenu_at is null)
      and r.quand <= now() + interval '15 minutes' and r.quand > now() - interval '30 minutes' and d.purged_at is null
    order by r.quand limit 50 $$;
revoke all on function public.rappels_dus() from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.rappels_dus() to service_role; end if; end $$;

-- Prochain rappel à venir de chaque dossier (liste des dossiers du CRM)
create or replace function public.rappels_a_venir() returns table (dossier_id uuid, quand timestamptz)
language sql stable security invoker set search_path = public as
$$ select distinct on (r.dossier_id) r.dossier_id, r.quand from public.rappels r
    where r.annule_at is null and r.quand > now() - interval '30 minutes' order by r.dossier_id, r.quand $$;
grant execute on function public.rappels_a_venir() to authenticated;

-- Secret de la tâche planifiée (lu par la clé de service seulement)
create table if not exists public.rappels_reglage (
  id boolean primary key default true check (id),
  secret text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
insert into public.rappels_reglage (id) values (true) on conflict (id) do nothing;
alter table public.rappels_reglage enable row level security;
revoke all on public.rappels_reglage from anon, authenticated;

do $$ begin
  create extension if not exists pg_cron; create extension if not exists pg_net;
exception when others then raise notice 'pg_cron / pg_net indisponibles ici (%)', sqlerrm; end $$;

create or replace function public.unschedule_rappels() returns void
language plpgsql security definer set search_path = public as
$$ begin perform cron.unschedule(jobid) from cron.job where jobname = 'rappels-clients';
exception when undefined_table or invalid_schema_name then null; end $$;

create or replace function public.schedule_rappels(p_url text) returns text
language plpgsql security definer set search_path = public as
$$ declare cmd text;
begin
  if p_url !~ '^https://[a-z0-9.-]+/functions/v1/rappels$' then raise exception 'URL de la fonction rappels invalide'; end if;
  cmd := format('select net.http_post(url := %L, headers := jsonb_build_object(''Content-Type'', ''application/json'', ''x-rappels-secret'', (select secret from public.rappels_reglage where id)), body := ''{"action":"tick"}''::jsonb, timeout_milliseconds := 30000)', p_url);
  perform public.unschedule_rappels();
  perform cron.schedule('rappels-clients', '* * * * *', cmd);
  return 'rappels-clients : chaque minute';
exception when undefined_table or undefined_function or invalid_schema_name then
  raise exception 'pg_cron / pg_net indisponibles : impossible de planifier (%)', sqlerrm;
end $$;
revoke all on function public.schedule_rappels(text), public.unschedule_rappels() from public, anon, authenticated;
