-- 26/11/2026 : les e-mails de Réseau Glace (boîte contact@expressparebrise.io, webhook Hostinger) entrent dans la messagerie du dossier,
-- signés « 🤖 Réseau Glace · <agent> ». Fonction Edge « reseauglace-mail ». Seuls les e-mails venant de @reseauglass.fr sont gardés.

-- Messagerie : auteur « Réseau Glace » quand le message vient du serveur (même principe que Ringover et le technicien)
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
  if auth.uid() is null and current_setting('app.tech_message', true) = '1' then
    new.author_id := null; new.author_nom := coalesce(nullif(current_setting('app.tech_nom', true), ''), 'Technicien');
    new.author_role := 'technicien_app'; new.audio := null; new.appel_id := null;
    return new;
  end if;
  if auth.uid() is null and current_setting('app.reseauglace_message', true) = '1' then
    new.author_id := null; new.author_nom := coalesce(nullif(current_setting('app.reseauglace_nom', true), ''), '🤖 Réseau Glace');
    new.author_role := 'reseauglace'; new.audio := null; new.appel_id := null;
    return new;
  end if;
  new.author_id := auth.uid(); new.audio := null; new.appel_id := null;
  select coalesce(nullif(btrim(p.nom), ''), 'Équipe'), p.role into new.author_nom, new.author_role from public.profiles p where p.id = auth.uid();
  return new;
end $$;

create or replace function public.reseauglace_message(p_dossier uuid, p_body text, p_nom text) returns void
language plpgsql security definer set search_path = public as
$$ begin
  perform set_config('app.reseauglace_message', '1', true);
  perform set_config('app.reseauglace_nom', left(coalesce(p_nom, ''), 80), true);
  insert into public.dossier_messages (dossier_id, body) values (p_dossier, left(p_body, 2000));
  perform set_config('app.reseauglace_message', '', true);
end $$;
revoke all on function public.reseauglace_message(uuid, text, text) from public, anon, authenticated;
grant execute on function public.reseauglace_message(uuid, text, text) to service_role;

-- Journal des e-mails Réseau Glace reçus (un e-mail = une ligne, jamais deux fois)
create table if not exists public.reseauglace_mails (
  id bigint generated always as identity primary key,
  message_id text not null unique,
  recu_at timestamptz not null default now(),
  sujet text, rg_dossier text, client text, plaque text, texte text,
  dossier_id uuid references public.dossiers(id) on delete set null,
  resultat text not null default 'recu'      -- 'poste' (dans la messagerie), 'sans_dossier', 'ignore'
);
alter table public.reseauglace_mails enable row level security;
revoke all on public.reseauglace_mails from anon, authenticated;
drop policy if exists reseauglace_mails_staff on public.reseauglace_mails;
create policy reseauglace_mails_staff on public.reseauglace_mails for select to authenticated using (public.is_staff());
grant select on public.reseauglace_mails to authenticated;
-- n° de dossier Réseau Glace retenu sur le dossier (les e-mails suivants retrouvent le dossier tout de suite)
alter table public.dossiers add column if not exists rg_dossier text;
