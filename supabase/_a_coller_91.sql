-- Étape 91 (24/11/2026) : une notification dans l'app des dossiers pour TOUT ce qui arrive sur un dossier (demande du propriétaire) :
--   création, étape, statut, rendez-vous, technicien, déclaration du client, photo, document (carte grise, attestation…), message
--   (bureau, technicien, lien /saisie), appel Ringover, lien envoyé, lien ouvert par le client, choix WhatsApp, rappel programmé.
-- Tout passe par la file dossier_changements (SQL 90) : la fonction « rappels » regroupe par dossier et notifie. Envoi immédiat, sauf
-- photos et documents : regroupés 20 secondes (une série de photos = une notification). Aucun déclencheur ne peut bloquer une écriture.
-- Rejouable. Après 90.

alter table public.dossier_changements drop constraint if exists dossier_changements_quoi_check;
alter table public.dossier_changements add constraint dossier_changements_quoi_check check (quoi in
  ('etape', 'statut', 'creation', 'rdv', 'technicien', 'declaration', 'photo', 'document', 'message', 'appel', 'lien_envoye', 'lien_ouvert', 'whatsapp', 'rappel'));

-- Ajoute un événement à la file ; `immediat` : prévient tout de suite la fonction (sinon la tâche de chaque minute s'en charge)
create or replace function public.dossier_evenement(p_dossier uuid, p_quoi text, p_avant text, p_apres text, p_immediat boolean default true) returns void
language plpgsql security definer set search_path = public as
$$ declare r public.rappels_reglage;
begin
  insert into public.dossier_changements (dossier_id, quoi, avant, apres) values (p_dossier, p_quoi, left(p_avant, 200), left(p_apres, 300));
  if p_immediat then
    begin
      select * into r from public.rappels_reglage where id;
      if r.url is not null then
        perform net.http_post(url := r.url, headers := jsonb_build_object('Content-Type', 'application/json', 'x-rappels-secret', r.secret),
          body := '{"action":"changements"}'::jsonb, timeout_milliseconds := 15000);
      end if;
    exception when others then null;
    end;
  end if;
exception when others then null;   -- jamais bloquant
end $$;
revoke all on function public.dossier_evenement(uuid, text, text, text, boolean) from public, anon, authenticated;

-- Dossier : création, étape, statut, rendez-vous, technicien, déclaration du client
create or replace function public.dossier_changement_noter() returns trigger
language plpgsql security definer set search_path = public as
$$ declare n boolean := false;
begin
  if tg_op = 'INSERT' then
    perform public.dossier_evenement(new.id, 'creation', null, new.numero::text);
    return new;
  end if;
  if new.etape_bureau is distinct from old.etape_bureau then perform public.dossier_evenement(new.id, 'etape', old.etape_bureau, new.etape_bureau, false); n := true; end if;
  if new.statut is distinct from old.statut then perform public.dossier_evenement(new.id, 'statut', old.statut::text, new.statut::text, false); n := true; end if;
  if new.date_intervention is distinct from old.date_intervention or new.heure_intervention is distinct from old.heure_intervention then
    perform public.dossier_evenement(new.id, 'rdv', null, case when new.date_intervention is null then 'annulé'
      else to_char(new.date_intervention, 'DD/MM/YYYY') || coalesce(' à ' || left(new.heure_intervention::text, 5), '') end, false);
    n := true;
  end if;
  if new.technicien_id is distinct from old.technicien_id then
    perform public.dossier_evenement(new.id, 'technicien', null, coalesce((select nullif(btrim(p.nom), '') from public.profiles p where p.id = new.technicien_id), case when new.technicien_id is null then 'aucun' else 'technicien' end), false);
    n := true;
  end if;
  if new.client_declared_at is not null and old.client_declared_at is null then perform public.dossier_evenement(new.id, 'declaration', null, null, false); n := true; end if;
  if n then perform public.dossier_evenement_reveil(); end if;   -- un seul appel pour tous les changements de cette mise à jour
  return new;
exception when others then return new;
end $$;

create or replace function public.dossier_evenement_reveil() returns void
language plpgsql security definer set search_path = public as
$$ declare r public.rappels_reglage;
begin
  select * into r from public.rappels_reglage where id;
  if r.url is not null then
    perform net.http_post(url := r.url, headers := jsonb_build_object('Content-Type', 'application/json', 'x-rappels-secret', r.secret),
      body := '{"action":"changements"}'::jsonb, timeout_milliseconds := 15000);
  end if;
exception when others then null;
end $$;
revoke all on function public.dossier_evenement_reveil(), public.dossier_changement_noter() from public, anon, authenticated;

drop trigger if exists dossier_changement on public.dossiers;
create trigger dossier_changement after update of etape_bureau, statut, date_intervention, heure_intervention, technicien_id, client_declared_at on public.dossiers
  for each row execute function public.dossier_changement_noter();
drop trigger if exists dossier_creation on public.dossiers;
create trigger dossier_creation after insert on public.dossiers for each row execute function public.dossier_changement_noter();

-- Photos et documents : regroupés (pas d'appel immédiat)
create or replace function public.evt_photo() returns trigger language plpgsql security definer set search_path = public as
$$ begin perform public.dossier_evenement(new.dossier_id, 'photo', new.origine::text, new.step_label::text, false); return new; end $$;
create or replace function public.evt_document() returns trigger language plpgsql security definer set search_path = public as
$$ begin perform public.dossier_evenement(new.dossier_id, 'document', null, new.kind::text, false); return new; end $$;
-- Messages (et appels Ringover rangés dans la messagerie)
create or replace function public.evt_message() returns trigger language plpgsql security definer set search_path = public as
$$ begin
  perform public.dossier_evenement(new.dossier_id, case when new.author_role = 'appel' then 'appel' else 'message' end, coalesce(new.author_nom, 'Équipe'), new.body);
  return new;
end $$;
-- Lien du client envoyé
create or replace function public.evt_lien() returns trigger language plpgsql security definer set search_path = public as
$$ begin
  if new.kind = 'portail' and new.sent_at is not null and new.sent_at is distinct from old.sent_at then
    perform public.dossier_evenement(new.dossier_id, 'lien_envoye', null, new.sent_channel::text);
  end if;
  return new;
end $$;
-- Le client ouvre son lien, choisit WhatsApp
create or replace function public.evt_portail() returns trigger language plpgsql security definer set search_path = public as
$$ begin
  if new.kind = 'ouverture' then perform public.dossier_evenement(new.dossier_id, 'lien_ouvert', null, null);
  elsif new.kind = 'whatsapp' then perform public.dossier_evenement(new.dossier_id, 'whatsapp', null, null); end if;
  return new;
end $$;
-- Rappel programmé
create or replace function public.evt_rappel() returns trigger language plpgsql security definer set search_path = public as
$$ begin
  perform public.dossier_evenement(new.dossier_id, 'rappel', new.cree_par_nom, to_char(new.quand at time zone 'Europe/Paris', 'DD/MM à HH24:MI'));
  return new;
end $$;
revoke all on function public.evt_photo(), public.evt_document(), public.evt_message(), public.evt_lien(), public.evt_portail(), public.evt_rappel() from public, anon, authenticated;

drop trigger if exists evt_photo on public.photos;
create trigger evt_photo after insert on public.photos for each row execute function public.evt_photo();
drop trigger if exists evt_document on public.dossier_documents;
create trigger evt_document after insert on public.dossier_documents for each row execute function public.evt_document();
drop trigger if exists evt_message on public.dossier_messages;
create trigger evt_message after insert on public.dossier_messages for each row execute function public.evt_message();
drop trigger if exists evt_lien on public.client_tokens;
create trigger evt_lien after update of sent_at on public.client_tokens for each row execute function public.evt_lien();
drop trigger if exists evt_portail on public.portal_events;
create trigger evt_portail after insert on public.portal_events for each row execute function public.evt_portail();
drop trigger if exists evt_rappel on public.rappels;
create trigger evt_rappel after insert on public.rappels for each row execute function public.evt_rappel();

-- Prise dans la file : photos et documents attendent 20 secondes (série regroupée) ; le reste part tout de suite
create or replace function public.dossier_changements_prendre(p_limit integer default 50) returns table (id bigint, dossier_id uuid, quoi text, avant text, apres text, created_at timestamptz)
language sql security definer set search_path = public as
$$ update public.dossier_changements c set traite_at = now()
    where c.id in (select x.id from public.dossier_changements x
                    where x.traite_at is null and x.created_at > now() - interval '1 day'
                      and (x.quoi not in ('photo', 'document') or x.created_at < now() - interval '20 seconds')
                    order by x.id limit greatest(1, least(p_limit, 200)) for update skip locked)
   returning c.id, c.dossier_id, c.quoi, c.avant, c.apres, c.created_at $$;
revoke all on function public.dossier_changements_prendre(integer) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.dossier_changements_prendre(integer) to service_role; end if; end $$;
