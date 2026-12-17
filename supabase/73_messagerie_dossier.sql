-- Étape 73 : messagerie interne du dossier (21/11/2026). Un fil de discussion par dossier entre le bureau (admin, opérateur),
-- le technicien affecté et le calibreur du dossier. Aucun message au client. Rejouable. Après 72.
--  · dossier_messages : messages (texte 1 à 2000 caractères), jamais modifiés ni supprimés à la main (traçabilité) ; effacés avec le dossier
--    et par la purge RGPD.
--  · Auteur figé à l'écriture (nom + rôle) : un calibreur ne lit pas la table des profils, il voit quand même qui a écrit.
--  · dossier_messages_lus : jusqu'où chacun a lu (pastilles « non lus »).
--  · push_recipients(…, 'message') : le technicien et le calibreur du dossier sont prévenus sur leur téléphone quand le bureau écrit.

create table if not exists public.dossier_messages (
  id bigint generated always as identity primary key,
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  author_id uuid not null default auth.uid(),
  author_nom text,
  author_role text,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists dossier_messages_dossier on public.dossier_messages (dossier_id, created_at);

-- Auteur imposé par la base (jamais celui envoyé par le navigateur)
create or replace function public.dossier_messages_auteur() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  new.author_id := auth.uid();
  new.body := btrim(new.body);
  new.created_at := now();
  select coalesce(nullif(btrim(p.nom), ''), 'Équipe'), p.role into new.author_nom, new.author_role from public.profiles p where p.id = auth.uid();
  return new;
end $$;
drop trigger if exists dossier_messages_auteur on public.dossier_messages;
create trigger dossier_messages_auteur before insert on public.dossier_messages for each row execute function public.dossier_messages_auteur();

-- Qui peut lire et écrire : le bureau, le technicien affecté (can_access_dossier), le calibreur du dossier (can_calibrate). Compte actif obligatoire.
alter table public.dossier_messages enable row level security;
drop policy if exists dossier_messages_select on public.dossier_messages;
drop policy if exists dossier_messages_insert on public.dossier_messages;
create policy dossier_messages_select on public.dossier_messages for select to authenticated
  using (public.is_active() and (public.can_access_dossier(dossier_id) or public.can_calibrate(dossier_id)));
create policy dossier_messages_insert on public.dossier_messages for insert to authenticated
  with check (public.is_active() and (public.can_access_dossier(dossier_id) or public.can_calibrate(dossier_id)));
revoke all on public.dossier_messages from public, anon, authenticated;
grant select, insert on public.dossier_messages to authenticated;

-- Lecture : une ligne par personne et par dossier, seulement la sienne
create table if not exists public.dossier_messages_lus (
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  user_id uuid not null default auth.uid(),
  lu_at timestamptz not null default now(),
  primary key (dossier_id, user_id)
);
alter table public.dossier_messages_lus enable row level security;
drop policy if exists messages_lus_own on public.dossier_messages_lus;
create policy messages_lus_own on public.dossier_messages_lus for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.dossier_messages_lus from public, anon, authenticated;
grant select, insert, update on public.dossier_messages_lus to authenticated;

-- Messages non lus de l'utilisateur connecté, par dossier (hors les siens). Les droits de lecture s'appliquent (security invoker).
create or replace function public.messages_non_lus() returns table (dossier_id uuid, n integer, dernier timestamptz)
language sql stable security invoker set search_path = public as
$$ select m.dossier_id, count(*)::int, max(m.created_at)
     from public.dossier_messages m
     left join public.dossier_messages_lus l on l.dossier_id = m.dossier_id and l.user_id = auth.uid()
    where m.author_id <> auth.uid() and (l.lu_at is null or m.created_at > l.lu_at)
    group by m.dossier_id $$;
revoke execute on function public.messages_non_lus() from public, anon;
grant execute on function public.messages_non_lus() to authenticated;

-- Purge RGPD : même fonction qu'à l'étape 36, plus les messages (texte libre, peut contenir des données personnelles),
-- et correction : le journal est anonymisé directement (voir plus bas).
create or replace function public.purge_dossier_rgpd(p_dossier uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare n_photos int; n_docs int; n_tok int; n_exp int;
begin
  if not exists (select 1 from public.dossiers where id = p_dossier and purged_at is null) then return jsonb_build_object('deja', true); end if;
  delete from public.client_photo_reviews where dossier_id = p_dossier;
  delete from public.client_tokens where dossier_id = p_dossier; get diagnostics n_tok = row_count;
  delete from public.photos where dossier_id = p_dossier; get diagnostics n_photos = row_count;
  delete from public.dossier_documents where dossier_id = p_dossier; get diagnostics n_docs = row_count;
  delete from public.dossier_exports where dossier_id = p_dossier; get diagnostics n_exp = row_count;
  delete from public.dossier_messages where dossier_id = p_dossier;
  delete from public.dossier_messages_lus where dossier_id = p_dossier;
  update public.dossiers set client_nom = null, client_prenom = null, client_email = null, client_telephone = null, client_adresse = null,
         plaque = null, vin = null, contexte_sinistre = null, n_contrat = null, n_sinistre = null, purged_at = now()
   where id = p_dossier;
  -- Journal anonymisé ici même (avant : appel à purge_audit, qui exige un dossier supprimé et un administrateur connecté :
  -- la purge automatique échouait donc sur chaque dossier, fichiers déjà effacés mais données personnelles restées en base).
  perform set_config('app.audit_purge', '1', true);
  update public.audit_log set details = jsonb_build_object('anonymise', true), lat = null, lng = null, accuracy = null, user_id = null, motif = null, user_agent = null
   where dossier_id = p_dossier;
  perform set_config('app.audit_purge', '', true);
  insert into public.audit_log (dossier_id, user_id, action, details)
  values (p_dossier, null, 'purge_rgpd', jsonb_build_object('photos', n_photos, 'documents', n_docs, 'liens', n_tok, 'exports', n_exp));
  return jsonb_build_object('photos', n_photos, 'documents', n_docs, 'liens', n_tok, 'exports', n_exp);
end $$;
revoke all on function public.purge_dossier_rgpd(uuid) from public, anon, authenticated;
do $g$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.purge_dossier_rgpd(uuid) to service_role; end if; end $g$;

-- Notification : même fonction qu'à l'étape 62, plus le type « message » (technicien affecté et calibreur, si le dossier leur a été envoyé).
create or replace function public.push_recipients(p_dossier uuid, p_kind text) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare d public.dossiers; pr public.rdv_propositions; uids uuid[];
begin
  if p_kind not in ('tech', 'calibreur', 'proposition', 'message') then raise exception 'type invalide'; end if;
  select * into d from public.dossiers where id = p_dossier;
  if not found then return null; end if;
  if p_kind = 'proposition' then
    select * into pr from public.rdv_propositions where dossier_id = p_dossier and statut = 'en_attente' order by created_at desc limit 1;
    if not found then return null; end if;
    select array_agg(id) into uids from public.profiles where id = pr.technicien_id and role = 'technicien' and active;
    return jsonb_build_object('plaque', d.plaque, 'marque', d.marque, 'modele', d.modele, 'date_intervention', pr.date_rdv,
      'heure_intervention', pr.heure_debut, 'creneau', null, 'commune', pr.commune, 'prix', pr.prix,
      'tokens', coalesce((select jsonb_agg(token) from public.push_tokens where user_id = any(coalesce(uids, array[]::uuid[]))), '[]'::jsonb));
  elsif p_kind = 'tech' then
    if d.sent_to_tech_at is null or d.technicien_id is null then return null; end if;
    select array_agg(id) into uids from public.profiles where id = d.technicien_id and role = 'technicien' and active;
  elsif p_kind = 'message' then
    select array_agg(id) into uids from public.profiles
     where active and ((role = 'technicien' and id = d.technicien_id and d.sent_to_tech_at is not null)
                    or (role = 'calibreur' and contact_id = d.calibreur_id and d.sent_to_calibreur_at is not null));
  else
    if d.sent_to_calibreur_at is null or d.calibreur_id is null then return null; end if;
    select array_agg(id) into uids from public.profiles where contact_id = d.calibreur_id and role = 'calibreur' and active;
  end if;
  return jsonb_build_object('plaque', d.plaque, 'marque', d.marque, 'modele', d.modele, 'date_intervention', d.date_intervention,
    'heure_intervention', d.heure_intervention, 'creneau', d.creneau,
    'tokens', coalesce((select jsonb_agg(token) from public.push_tokens where user_id = any(coalesce(uids, array[]::uuid[]))), '[]'::jsonb));
end $$;
revoke execute on function public.push_recipients(uuid, text) from public, anon, authenticated;
do $g$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.push_recipients(uuid, text) to service_role; end if; end $g$;
