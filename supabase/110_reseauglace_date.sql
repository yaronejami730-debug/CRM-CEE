-- 26/11/2026 : messages Réseau Glace avec leur VRAIE date (import des commentaires déjà écrits, dans l'ordre chronologique)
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
    new.created_at := coalesce(nullif(current_setting('app.reseauglace_le', true), '')::timestamptz, now());
    return new;
  end if;
  new.author_id := auth.uid(); new.audio := null; new.appel_id := null;
  select coalesce(nullif(btrim(p.nom), ''), 'Équipe'), p.role into new.author_nom, new.author_role from public.profiles p where p.id = auth.uid();
  return new;
end $$;

create or replace function public.reseauglace_message(p_dossier uuid, p_body text, p_nom text, p_le timestamptz default null) returns void
language plpgsql security definer set search_path = public as
$$ begin
  perform set_config('app.reseauglace_message', '1', true);
  perform set_config('app.reseauglace_nom', left(coalesce(p_nom, ''), 80), true);
  perform set_config('app.reseauglace_le', coalesce(p_le::text, ''), true);
  insert into public.dossier_messages (dossier_id, body) values (p_dossier, left(p_body, 2000));
  perform set_config('app.reseauglace_message', '', true);
  perform set_config('app.reseauglace_le', '', true);
end $$;
drop function if exists public.reseauglace_message(uuid, text, text);
revoke all on function public.reseauglace_message(uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.reseauglace_message(uuid, text, text, timestamptz) to service_role;
