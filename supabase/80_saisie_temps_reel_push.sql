-- Étape 80 (23/11/2026) : la web app du lien /saisie (installée sur l'écran d'accueil) est prévenue des nouveaux messages.
--  1. Application ouverte : WebSocket Supabase Realtime. Un message posé sur un dossier est diffusé (broadcast) sur un canal
--     dont le nom est secret (saisie_reglage.canal, remis par la fonction saisie-dossier après le code d'accès). Le message ne contient QUE
--     l'identifiant du dossier : la web app relit ensuite les messages par la fonction (code d'accès obligatoire).
--  2. Application fermée : notification Web Push (VAPID). Les abonnements des téléphones sont dans saisie_push, lisibles et modifiables
--     par la clé de service seulement (fonctions saisie-dossier et push-notify).
-- Rejouable. Après 79_messages_lien_saisie.sql.

create table if not exists public.saisie_reglage (
  id boolean primary key default true check (id),
  canal text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
insert into public.saisie_reglage (id) values (true) on conflict (id) do nothing;
alter table public.saisie_reglage enable row level security;
revoke all on public.saisie_reglage from anon, authenticated;

create table if not exists public.saisie_push (
  endpoint text primary key check (endpoint ~ '^https://' and length(endpoint) <= 1000),
  p256dh text not null check (length(p256dh) between 40 and 200),
  auth text not null check (length(auth) between 10 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.saisie_push enable row level security;
revoke all on public.saisie_push from anon, authenticated;

-- Diffusion temps réel d'un nouveau message (tous les dossiers : le lien voit tous les clients). Une erreur de diffusion n'empêche jamais le message.
create or replace function public.saisie_message_diffuser() returns trigger
language plpgsql security definer set search_path = public as
$$ declare c text;
begin
  select canal into c from public.saisie_reglage where id;
  begin
    perform realtime.send(jsonb_build_object('dossier_id', new.dossier_id), 'message', 'saisie-' || c, false);
  exception when others then null;
  end;
  return new;
end $$;
revoke all on function public.saisie_message_diffuser() from public, anon, authenticated;
drop trigger if exists saisie_message_diffuser on public.dossier_messages;
create trigger saisie_message_diffuser after insert on public.dossier_messages for each row execute function public.saisie_message_diffuser();
