-- Étape 94 (25/11/2026) : app du technicien, demandes du propriétaire.
--  1. Une 4e photo pour l'expert, prise en premier : le véhicule de face, plaque lisible, à environ 1 mètre (phase « plaque »).
--  2. Messagerie avec le technicien : le bureau l'ouvre d'un bouton (dossiers.tech_messagerie_at) ; le technicien voit alors la
--     conversation du dossier dans son app et y écrit. Ses messages sont posés par la fonction « technicien » (clé de service)
--     via tech_message : auteur imposé « <nom du technicien> », rôle « technicien_app ». Le bureau est prévenu comme pour tout
--     message (déclencheur de 91_notif_tout.sql).
-- Rejouable. Après 93_tech_redemande_temps_reel.sql.
alter table public.tech_photos drop constraint if exists tech_photos_phase_check;
alter table public.tech_photos add constraint tech_photos_phase_check check (phase in ('plaque', 'avant', 'pendant', 'apres'));

alter table public.dossiers add column if not exists tech_messagerie_at timestamptz;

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
  new.author_id := auth.uid(); new.audio := null; new.appel_id := null;
  select coalesce(nullif(btrim(p.nom), ''), 'Équipe'), p.role into new.author_nom, new.author_role from public.profiles p where p.id = auth.uid();
  return new;
end $$;

create or replace function public.tech_message(p_dossier uuid, p_body text, p_nom text) returns void
language plpgsql security definer set search_path = public as
$$ begin
  perform set_config('app.tech_message', '1', true);
  perform set_config('app.tech_nom', left(coalesce(p_nom, ''), 80), true);
  insert into public.dossier_messages (dossier_id, body) values (p_dossier, p_body);
  perform set_config('app.tech_message', '', true);
end $$;
revoke all on function public.tech_message(uuid, text, text) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.tech_message(uuid, text, text) to service_role;
end if; end $$;
