-- Étape 79 (23/11/2026) : la personne du lien /saisie écrit des messages sur ses dossiers, comme sur WhatsApp ; le bureau les lit et
-- répond dans l'onglet Messages du dossier (CRM). Ses messages n'ont pas de compte : auteur vide, rôle « saisie ».
-- Écriture uniquement par la fonction saisie-dossier (clé de service), via saisie_message ; jamais par un navigateur.
-- Rejouable.

alter table public.dossier_messages alter column author_id drop not null;

-- Auteur imposé par la base ; exception : un message posé par saisie_message (pas de compte connecté)
create or replace function public.dossier_messages_auteur() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  new.body := btrim(new.body);
  new.created_at := now();
  if auth.uid() is null and current_setting('app.saisie_message', true) = '1' then
    new.author_id := null; new.author_nom := 'Lien de saisie'; new.author_role := 'saisie';
    return new;
  end if;
  new.author_id := auth.uid();
  select coalesce(nullif(btrim(p.nom), ''), 'Équipe'), p.role into new.author_nom, new.author_role from public.profiles p where p.id = auth.uid();
  return new;
end $$;

create or replace function public.saisie_message(p_dossier uuid, p_body text) returns void
language plpgsql security definer set search_path = public as
$$ begin
  perform set_config('app.saisie_message', '1', true);
  insert into public.dossier_messages (dossier_id, body) values (p_dossier, p_body);
  perform set_config('app.saisie_message', '', true);
end $$;
revoke all on function public.saisie_message(uuid, text) from public, anon, authenticated;
grant execute on function public.saisie_message(uuid, text) to service_role;

-- Non lus : les messages sans auteur (lien de saisie) comptent aussi
create or replace function public.messages_non_lus() returns table (dossier_id uuid, n integer, dernier timestamptz)
language sql stable security invoker set search_path = public as
$$ select m.dossier_id, count(*)::int, max(m.created_at)
     from public.dossier_messages m
     left join public.dossier_messages_lus l on l.dossier_id = m.dossier_id and l.user_id = auth.uid()
    where m.author_id is distinct from auth.uid() and (l.lu_at is null or m.created_at > l.lu_at)
    group by m.dossier_id $$;
revoke execute on function public.messages_non_lus() from public, anon;
grant execute on function public.messages_non_lus() to authenticated;
