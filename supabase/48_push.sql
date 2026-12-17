-- Étape 48 : notifications push de l'application mobile (techniciens et calibreurs).
--  1. push_tokens : un jeton Expo par téléphone ; chacun lit les siens, personne n'écrit directement (passage par les deux fonctions ci-dessous).
--  2. register_push_token / unregister_push_token : le téléphone enregistre / retire son jeton. Un jeton réattribué (autre compte sur le même
--     téléphone) passe au compte connecté ; 10 jetons au plus par personne (les plus anciens sont retirés).
--  3. push_recipients : destinataires d'une notification « dossier envoyé » (service_role uniquement, appelée par la fonction Edge push-notify) ;
--     seul un dossier réellement envoyé au technicien / au calibreur notifie, et seul son destinataire actif reçoit.
-- Rejouable. Après 46_photos_avant.sql. Retour arrière : supabase/down/48_push.down.sql.
-- Déploiement de la fonction : supabase functions deploy push-notify (secret facultatif EXPO_ACCESS_TOKEN : jeton d'accès Expo pour les notifications sécurisées).

create table if not exists public.push_tokens (
  token text primary key check (token ~ '^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]{8,}\]$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null check (platform in ('ios', 'android')),
  device text check (length(coalesce(device, '')) <= 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_tokens_user_idx on public.push_tokens (user_id);
alter table public.push_tokens enable row level security;
drop policy if exists push_tokens_own on public.push_tokens;
create policy push_tokens_own on public.push_tokens for select to authenticated using (user_id = auth.uid());
revoke insert, update, delete on public.push_tokens from authenticated, anon;

create or replace function public.register_push_token(p_token text, p_platform text, p_device text default null) returns void
language plpgsql security definer set search_path = public as
$$ begin
  if auth.uid() is null or not public.is_active() then raise exception 'accès refusé'; end if;
  insert into public.push_tokens (token, user_id, platform, device) values (p_token, auth.uid(), p_platform, left(p_device, 120))
    on conflict (token) do update set user_id = auth.uid(), platform = excluded.platform, device = excluded.device, updated_at = now();
  delete from public.push_tokens where user_id = auth.uid()
    and token not in (select token from public.push_tokens where user_id = auth.uid() order by updated_at desc limit 10);
end $$;

create or replace function public.unregister_push_token(p_token text) returns void
language plpgsql security definer set search_path = public as
$$ begin
  if auth.uid() is null then raise exception 'accès refusé'; end if;
  delete from public.push_tokens where token = p_token and user_id = auth.uid();
end $$;

-- Destinataires et contenu d'une notification. p_kind : 'tech' (technicien affecté) ou 'calibreur' (compte calibreur lié à la fiche du calibreur du dossier).
create or replace function public.push_recipients(p_dossier uuid, p_kind text) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare d public.dossiers; uids uuid[];
begin
  if p_kind not in ('tech', 'calibreur') then raise exception 'type invalide'; end if;
  select * into d from public.dossiers where id = p_dossier;
  if not found then return null; end if;
  if p_kind = 'tech' then
    if d.sent_to_tech_at is null or d.technicien_id is null then return null; end if;
    select array_agg(id) into uids from public.profiles where id = d.technicien_id and role = 'technicien' and active;
  else
    if d.sent_to_calibreur_at is null or d.calibreur_id is null then return null; end if;
    select array_agg(id) into uids from public.profiles where contact_id = d.calibreur_id and role = 'calibreur' and active;
  end if;
  return jsonb_build_object('plaque', d.plaque, 'marque', d.marque, 'modele', d.modele, 'date_intervention', d.date_intervention,
    'heure_intervention', d.heure_intervention, 'creneau', d.creneau,
    'tokens', coalesce((select jsonb_agg(token) from public.push_tokens where user_id = any(coalesce(uids, array[]::uuid[]))), '[]'::jsonb));
end $$;

revoke execute on function public.push_recipients(uuid, text) from public, anon, authenticated;
revoke execute on function public.register_push_token(text, text, text), public.unregister_push_token(text) from public, anon;
grant execute on function public.register_push_token(text, text, text), public.unregister_push_token(text) to authenticated;
do $g$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.push_recipients(uuid, text) to service_role;
    grant select, delete on public.push_tokens to service_role;   -- retrait des jetons que le service Expo déclare périmés
  end if;
end $g$;
