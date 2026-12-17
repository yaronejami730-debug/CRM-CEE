-- 155 · Messagerie du dossier : parler au technicien OU au calibreur, et messages programmés (10/12/2026). Rejouable. Après 112 et 151.
-- Demande du propriétaire (10/12/2026) : « dans la messagerie, pouvoir parler soit au calibreur, soit au technicien » et « programmer » :
-- écrire maintenant et choisir quand le message part (jour + heure de Paris), par ex. un rappel au technicien la veille ; annulable avant l'envoi.
--
--  1. dossier_messages.envoyer_at : quand le message doit partir (vide = tout de suite). envoye_at : quand il est parti.
--     annule_at / annule_par : annulé avant l'envoi. Un message programmé reste dans le fil du bureau (« ⏰ programmé pour… »),
--     mais le technicien et le calibreur ne le voient qu'une fois parti. À l'envoi, sa date (created_at) devient l'heure d'envoi :
--     il se range à sa place dans le fil, et compte comme « non lu » à ce moment-là.
--  2. Seule l'équipe (bureau : admin, opérateur ; lien de saisie) programme. Pas de vocal programmé. 90 jours au plus.
--  3. L'envoi : messages_programmes_envoyer(), appelée chaque minute par la fonction « technicien » (tâche planifiée de la fonction
--     « rappels »), qui prévient ensuite le destinataire (notification + e-mail ; jamais de SMS, jamais le client).
--  4. Le calibreur écrit depuis son app (/calibreur) : calibreur_message (clé de service), rôle « calibreur_app ».
--  5. Lecture (comptes connectés) : le bureau voit tout ; un technicien ou un calibreur connecté ne voit que ses messages et ceux de l'équipe
--     qui lui sont adressés ET partis. Jamais l'un l'autre. (Les apps /tech et /calibreur filtrent pareil côté serveur.)

alter table public.dossier_messages add column if not exists envoyer_at timestamptz;
alter table public.dossier_messages add column if not exists envoye_at timestamptz;
alter table public.dossier_messages add column if not exists annule_at timestamptz;
alter table public.dossier_messages add column if not exists annule_par text;
create index if not exists dossier_messages_a_envoyer on public.dossier_messages (envoyer_at) where envoyer_at is not null and envoye_at is null and annule_at is null;

-- Auteur imposé par la base : même fonction qu'en 110, plus le calibreur de l'app /calibreur (clé de service, rôle « calibreur_app »)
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
    new.author_role := 'technicien_app'; new.audio := null; new.appel_id := null; new.pour := null;
    return new;
  end if;
  if auth.uid() is null and current_setting('app.calibreur_message', true) = '1' then
    new.author_id := null; new.author_nom := coalesce(nullif(current_setting('app.calibreur_nom', true), ''), 'Calibreur');
    new.author_role := 'calibreur_app'; new.audio := null; new.appel_id := null; new.pour := null;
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

-- Programmation contrôlée par la base (déclencheur nommé pour passer APRÈS dossier_messages_auteur : ordre alphabétique)
create or replace function public.dossier_messages_programme() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  new.envoye_at := null; new.annule_at := null; new.annule_par := null;
  if new.envoyer_at is null then return new; end if;
  -- seule l'équipe programme ; pas de vocal programmé ; moins d'une minute d'avance = tout de suite
  if coalesce(new.author_role, '') not in ('admin', 'operateur', 'saisie') or new.vocal is not null or new.envoyer_at <= now() + interval '1 minute' then
    new.envoyer_at := null; return new;
  end if;
  if new.envoyer_at > now() + interval '90 days' then raise exception 'Date d’envoi trop lointaine (90 jours au plus).'; end if;
  return new;
end $$;
revoke all on function public.dossier_messages_programme() from public, anon, authenticated;
drop trigger if exists dossier_messages_programme on public.dossier_messages;
create trigger dossier_messages_programme before insert on public.dossier_messages for each row execute function public.dossier_messages_programme();

-- Lien de saisie : même fonction, avec l'heure d'envoi (vide = tout de suite). L'ancienne (3 paramètres) reste pour les anciens appels.
create or replace function public.saisie_message(p_dossier uuid, p_body text, p_pour text, p_envoyer_at timestamptz) returns bigint
language plpgsql security definer set search_path = public as
$$ declare v bigint;
begin
  perform set_config('app.saisie_message', '1', true);
  insert into public.dossier_messages (dossier_id, body, pour, envoyer_at)
  values (p_dossier, p_body, case when p_pour in ('equipe', 'technicien', 'calibreur', 'tous') then p_pour end, p_envoyer_at)
  returning id into v;
  perform set_config('app.saisie_message', '', true);
  return v;
end $$;
revoke all on function public.saisie_message(uuid, text, text, timestamptz) from public, anon, authenticated;
do $g$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.saisie_message(uuid, text, text, timestamptz) to service_role; end if; end $g$;

-- Le calibreur écrit depuis son app (fonction « technicien », clé de service) : auteur imposé
create or replace function public.calibreur_message(p_dossier uuid, p_body text, p_nom text) returns void
language plpgsql security definer set search_path = public as
$$ begin
  perform set_config('app.calibreur_message', '1', true);
  perform set_config('app.calibreur_nom', left(coalesce(p_nom, ''), 80), true);
  insert into public.dossier_messages (dossier_id, body) values (p_dossier, p_body);
  perform set_config('app.calibreur_message', '', true);
end $$;
revoke all on function public.calibreur_message(uuid, text, text) from public, anon, authenticated;
do $g$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.calibreur_message(uuid, text, text) to service_role; end if; end $g$;

-- Annuler un message programmé avant son envoi : le bureau (n'importe lequel)…
create or replace function public.annuler_message_programme(p_id bigint) returns boolean
language plpgsql security definer set search_path = public as
$$ declare n int;
begin
  if not (public.is_active() and public.is_staff()) then raise exception 'Réservé au bureau.'; end if;
  update public.dossier_messages
     set annule_at = now(), annule_par = coalesce((select nullif(btrim(nom), '') from public.profiles where id = auth.uid()), 'Bureau')
   where id = p_id and envoyer_at is not null and envoye_at is null and annule_at is null;
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke all on function public.annuler_message_programme(bigint) from public, anon;
grant execute on function public.annuler_message_programme(bigint) to authenticated;

-- … et le lien de saisie (clé de service), pour un message de CE dossier
create or replace function public.saisie_annuler_message(p_dossier uuid, p_id bigint) returns boolean
language plpgsql security definer set search_path = public as
$$ declare n int;
begin
  update public.dossier_messages set annule_at = now(), annule_par = 'Saisie'
   where id = p_id and dossier_id = p_dossier and envoyer_at is not null and envoye_at is null and annule_at is null;
  get diagnostics n = row_count;
  return n > 0;
end $$;
revoke all on function public.saisie_annuler_message(uuid, bigint) from public, anon, authenticated;
do $g$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.saisie_annuler_message(uuid, bigint) to service_role; end if; end $g$;

-- Envoi des messages arrivés à l'heure (chaque minute, fonction « technicien ») : une seule fois chacun (verrou, skip locked).
-- La date du message devient l'heure d'envoi. Retourne ce qu'il faut pour prévenir le destinataire.
create or replace function public.messages_programmes_envoyer(p_limit integer default 50) returns table (id bigint, dossier_id uuid, pour text, created_at timestamptz)
language sql security definer set search_path = public as
$$ update public.dossier_messages m set envoye_at = now(), created_at = now()
    where m.id in (select x.id from public.dossier_messages x
                    where x.envoyer_at is not null and x.envoyer_at <= now() and x.envoye_at is null and x.annule_at is null
                    order by x.envoyer_at limit greatest(1, least(coalesce(p_limit, 50), 200)) for update skip locked)
   returning m.id, m.dossier_id, m.pour, m.created_at $$;
revoke all on function public.messages_programmes_envoyer(integer) from public, anon, authenticated;
do $g$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.messages_programmes_envoyer(integer) to service_role; end if; end $g$;

-- Notification du bureau (91) : un message programmé ne compte qu'à son envoi (pas à l'écriture)
create or replace function public.evt_message() returns trigger language plpgsql security definer set search_path = public as
$$ begin
  if new.envoyer_at is not null and new.envoye_at is null then return new; end if;
  perform public.dossier_evenement(new.dossier_id, case when new.author_role = 'appel' then 'appel' else 'message' end, coalesce(new.author_nom, 'Équipe'), new.body);
  return new;
end $$;
revoke all on function public.evt_message() from public, anon, authenticated;

-- À l'envoi d'un message programmé : notification du bureau (comme un message neuf) et la web app /saisie relit le fil (temps réel, 80)
create or replace function public.dossier_messages_envoye() returns trigger language plpgsql security definer set search_path = public as
$$ declare c text;
begin
  if old.envoye_at is null and new.envoye_at is not null and new.annule_at is null then
    perform public.dossier_evenement(new.dossier_id, 'message', coalesce(new.author_nom, 'Équipe'), '⏰ ' || new.body);
    select canal into c from public.saisie_reglage where id;
    begin perform realtime.send(jsonb_build_object('dossier_id', new.dossier_id), 'message', 'saisie-' || c, false); exception when others then null; end;
  end if;
  return new;
end $$;
revoke all on function public.dossier_messages_envoye() from public, anon, authenticated;
drop trigger if exists dossier_messages_envoye on public.dossier_messages;
create trigger dossier_messages_envoye after update of envoye_at on public.dossier_messages for each row execute function public.dossier_messages_envoye();

-- Non lus (79) : un message programmé pas encore parti, ou annulé, ne compte pas
create or replace function public.messages_non_lus() returns table (dossier_id uuid, n integer, dernier timestamptz)
language sql stable security invoker set search_path = public as
$$ select m.dossier_id, count(*)::int, max(m.created_at)
     from public.dossier_messages m
     left join public.dossier_messages_lus l on l.dossier_id = m.dossier_id and l.user_id = auth.uid()
    where m.author_id is distinct from auth.uid() and (l.lu_at is null or m.created_at > l.lu_at)
      and m.annule_at is null and (m.envoyer_at is null or m.envoye_at is not null)
    group by m.dossier_id $$;
revoke execute on function public.messages_non_lus() from public, anon;
grant execute on function public.messages_non_lus() to authenticated;

-- Rôle de la personne connectée (lecture des messages par un technicien ou un calibreur connecté)
create or replace function public.mon_role() returns text
language sql stable security definer set search_path = public as
$$ select role::text from public.profiles where id = auth.uid() $$;
revoke all on function public.mon_role() from public, anon;
grant execute on function public.mon_role() to authenticated;

-- Lecture (73) resserrée : le bureau voit tout ; technicien / calibreur connectés : leurs messages + ceux de l'équipe qui leur sont adressés et partis
drop policy if exists dossier_messages_select on public.dossier_messages;
create policy dossier_messages_select on public.dossier_messages for select to authenticated
  using (public.is_active() and (public.can_access_dossier(dossier_id) or public.can_calibrate(dossier_id))
         and (public.is_staff()
              or author_id = auth.uid()
              or (author_role in ('admin', 'operateur', 'saisie') and annule_at is null and (envoyer_at is null or envoye_at is not null)
                  and (pour = 'tous' or pour = case public.mon_role() when 'technicien' then 'technicien' when 'calibreur' then 'calibreur' end))));
