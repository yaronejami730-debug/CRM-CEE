-- Étape 43 : lien calibreur sans compte. Le mail ne contient aucune donnée ; tout est derrière le lien.
--  1. L'administrateur « envoie au calibreur » : un lien à jeton (seule l'empreinte est en base) est créé pour le calibreur affecté au dossier.
--     Il expire 48 h après la date et l'heure prévues de l'intervention (heure du créneau si elle est lisible, sinon fin de journée, heure de Paris).
--  2. Le calibreur ouvre le lien, demande un code : SMS à 4 chiffres vers le numéro ENREGISTRÉ de sa fiche contact (jamais un numéro saisi sur la page).
--  3. Le bon code ouvre une session de 5 h d'inactivité ; passé ce délai sans activité, un nouveau SMS est demandé. Le lien reste valable jusqu'à l'expiration.
--  4. Après l'expiration (ou si l'administrateur renvoie un lien), plus rien n'est lisible.
-- Tout passe par l'Edge Function calibreur-lien (clé de service) : ces fonctions ne sont exécutables que par service_role, sauf cal_issue_link (administrateur connecté).
-- Rejouable. Après 42_suivi_depuis_portail.sql. Retour arrière : supabase/down/43_calibreur_lien.down.sql.

create table if not exists public.cal_links (
  id uuid primary key default gen_random_uuid(),
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  sent_at timestamptz,
  last_open_at timestamptz,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists cal_links_dossier_idx on public.cal_links (dossier_id);

create table if not exists public.cal_codes (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.cal_links(id) on delete cascade,
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  attempts integer not null default 0,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists cal_codes_link_idx on public.cal_codes (link_id, created_at desc);

create table if not exists public.cal_sessions (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.cal_links(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists cal_sessions_link_idx on public.cal_sessions (link_id);

-- Aucune lecture ni écriture directe : fonctions seulement
alter table public.cal_links enable row level security;
alter table public.cal_codes enable row level security;
alter table public.cal_sessions enable row level security;
revoke all on public.cal_links, public.cal_codes, public.cal_sessions from public, anon, authenticated;

-- ===== Création du lien (administrateur connecté) =====
-- Renvoie ce qu'il faut pour écrire le mail ; le jeton, lui, n'existe en clair que dans la fonction qui l'envoie.
create or replace function public.cal_issue_link(p_dossier uuid, p_hash text) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers; c public.contacts; lid uuid; hm text[]; fin timestamptz;
begin
  if not public.is_admin() then raise exception 'Accès refusé' using errcode = '42501'; end if;
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then raise exception 'Jeton invalide.' using errcode = 'P0001'; end if;
  select * into d from public.dossiers where id = p_dossier;
  if not found then raise exception 'Dossier introuvable.' using errcode = 'P0001'; end if;
  if d.calibreur_id is null then raise exception 'Affecte d''abord un calibreur au dossier.' using errcode = 'P0001'; end if;
  if d.date_intervention is null then raise exception 'Renseigne la date d''intervention : le lien expire 48 h après.' using errcode = 'P0001'; end if;
  select * into c from public.contacts where id = d.calibreur_id;
  if not found then raise exception 'Calibreur introuvable.' using errcode = 'P0001'; end if;
  if coalesce(btrim(c.email), '') = '' then raise exception 'Le calibreur n''a pas d''e-mail enregistré dans ses contacts.' using errcode = 'P0001'; end if;
  if coalesce(btrim(c.telephone), '') = '' then raise exception 'Le calibreur n''a pas de numéro de téléphone enregistré dans ses contacts.' using errcode = 'P0001'; end if;
  -- heure du créneau (« 18h », « 18:30 », « 9h30-11h ») : la première heure lisible ; sinon fin de journée
  hm := regexp_match(coalesce(d.creneau, ''), '([01]?[0-9]|2[0-3])\s*[hH:]\s*([0-5][0-9])?');
  fin := ((d.date_intervention::timestamp + case when hm is null then time '23:59' else make_time(hm[1]::int, coalesce(hm[2], '0')::int, 0) end) at time zone 'Europe/Paris') + interval '48 hours';
  update public.cal_links set revoked_at = now() where dossier_id = p_dossier and revoked_at is null;
  insert into public.cal_links (dossier_id, contact_id, token_hash, expires_at) values (p_dossier, c.id, p_hash, fin) returning id into lid;
  insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, auth.uid(), 'lien_calibreur_cree', jsonb_build_object('expire', fin));
  return jsonb_build_object('link_id', lid, 'email', c.email, 'prenom', c.prenom, 'expires_at', fin,
    'date_intervention', d.date_intervention, 'creneau', d.creneau, 'adresse', d.client_adresse);
end $$;

create or replace function public.cal_mark_sent(p_link uuid) returns void
language plpgsql security definer set search_path = public as
$$ begin
  if not public.is_admin() then raise exception 'Accès refusé' using errcode = '42501'; end if;
  update public.cal_links set sent_at = now() where id = p_link;
end $$;

create or replace function public.cal_revoke(p_link uuid) returns void
language plpgsql security definer set search_path = public as
$$ begin
  if not public.is_admin() then raise exception 'Accès refusé' using errcode = '42501'; end if;
  update public.cal_links set revoked_at = now() where id = p_link and revoked_at is null;
end $$;

-- ===== Côté calibreur (Edge Function, clé de service) =====
create or replace function public.cal_open(p_hash text) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare l public.cal_links;
begin
  select * into l from public.cal_links x where x.token_hash = p_hash and x.revoked_at is null and x.expires_at > now()
    and exists (select 1 from public.dossiers d where d.id = x.dossier_id and d.purged_at is null);
  if not found then return null; end if;
  update public.cal_links set last_open_at = now() where id = l.id;
  return jsonb_build_object('link_id', l.id, 'dossier_id', l.dossier_id, 'expires_at', l.expires_at);
end $$;

-- Numéro et e-mail ENREGISTRÉS du calibreur du lien (jamais envoyés au navigateur en entier)
create or replace function public.cal_contact(p_link uuid) returns jsonb
language sql stable security definer set search_path = public as
$$ select jsonb_build_object('telephone', c.telephone, 'prenom', c.prenom)
   from public.cal_links l join public.contacts c on c.id = l.contact_id where l.id = p_link $$;

-- Nouveau code à 4 chiffres : 3 demandes par heure au plus ; un code valable 10 min ; l'ancien est annulé
create or replace function public.cal_new_code(p_link uuid, p_hash text, p_ttl_s integer default 600) returns boolean
language plpgsql security definer set search_path = public as
$$ begin
  if (select count(*) from public.cal_codes where link_id = p_link and created_at > now() - interval '1 hour') >= 3 then return false; end if;
  update public.cal_codes set used_at = now() where link_id = p_link and used_at is null;
  insert into public.cal_codes (link_id, code_hash, expires_at) values (p_link, p_hash, now() + make_interval(secs => least(greatest(p_ttl_s, 60), 900)));
  return true;
end $$;

-- Vérifie le code : 5 essais au plus par code, usage unique
create or replace function public.cal_check_code(p_link uuid, p_hash text) returns boolean
language plpgsql security definer set search_path = public as
$$ declare c public.cal_codes;
begin
  select * into c from public.cal_codes where link_id = p_link and used_at is null and expires_at > now() order by created_at desc limit 1 for update;
  if not found then return false; end if;
  if c.code_hash = p_hash then update public.cal_codes set used_at = now() where id = c.id; return true; end if;
  update public.cal_codes set attempts = attempts + 1, used_at = case when attempts + 1 >= 5 then now() else null end where id = c.id;
  return false;
end $$;

create or replace function public.cal_new_session(p_link uuid, p_hash text) returns void
language plpgsql security definer set search_path = public as
$$ begin
  delete from public.cal_sessions where last_seen_at < now() - interval '1 day';
  insert into public.cal_sessions (link_id, token_hash) values (p_link, p_hash);
end $$;

-- Session valable 5 h d'INACTIVITÉ : chaque appel la prolonge ; au-delà, nouveau SMS
create or replace function public.cal_session_ok(p_link uuid, p_hash text) returns boolean
language plpgsql security definer set search_path = public as
$$ declare n integer;
begin
  update public.cal_sessions s set last_seen_at = now()
   where s.link_id = p_link and s.token_hash = p_hash and s.last_seen_at > now() - interval '5 hours'
     and exists (select 1 from public.cal_links l where l.id = s.link_id and l.revoked_at is null and l.expires_at > now());
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- La fiche : tout ce que voit le calibreur, rien de financier ni d'assurance
create or replace function public.cal_fiche(p_link uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare l public.cal_links; d public.dossiers;
begin
  select * into l from public.cal_links where id = p_link;
  select * into d from public.dossiers where id = l.dossier_id;
  if not found then return null; end if;
  return jsonb_build_object(
    'numero', d.numero, 'plaque', d.plaque, 'vin', d.vin, 'marque', d.marque, 'modele', d.modele, 'annee', d.annee, 'finition', d.finition,
    'equipements', d.equipements, 'ref_pare_brise', d.ref_pare_brise, 'date_intervention', d.date_intervention, 'creneau', d.creneau,
    'client_nom', concat_ws(' ', d.client_prenom, d.client_nom), 'client_telephone', d.client_telephone, 'client_adresse', d.client_adresse,
    'technicien', (select p.nom from public.profiles p where p.id = d.technicien_id),
    'expires_at', l.expires_at,
    'controles', coalesce((select jsonb_agg(jsonb_build_object('label', i.step_label, 'resultat', i.resultat, 'note', i.note) order by i.id)
                             from public.checklist_items i where i.dossier_id = d.id and i.resultat is not null), '[]'::jsonb),
    'photos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'label', p.step_label, 'path', p.path_calibreur) order by p.step_key, p.server_time)
                          from public.photos p where p.dossier_id = d.id and p.path_calibreur is not null and public.calibreur_photo_ok(p.step_key)), '[]'::jsonb),
    'rapports', coalesce((select jsonb_agg(jsonb_build_object('label', x.label, 'created_at', x.created_at) order by x.created_at)
                            from public.dossier_documents x where x.dossier_id = d.id and x.kind = 'rapport_calibrage'), '[]'::jsonb));
end $$;

-- Dépôt du rapport par le calibreur (le fichier est déjà en stockage) : 5 rapports par lien au plus
create or replace function public.cal_register_report(p_link uuid, p_id uuid, p_path text, p_sha text, p_size bigint, p_mime text) returns void
language plpgsql security definer set search_path = public as
$$ declare l public.cal_links;
begin
  select * into l from public.cal_links where id = p_link and revoked_at is null and expires_at > now();
  if not found then raise exception 'Ce lien n''est plus valable.' using errcode = 'P0001'; end if;
  if (select count(*) from public.dossier_documents where dossier_id = l.dossier_id and kind = 'rapport_calibrage' and created_by is null) >= 5 then
    raise exception 'Nombre maximum de rapports atteint.' using errcode = 'P0001'; end if;
  insert into public.dossier_documents (id, dossier_id, kind, label, path, sha256, mime, size, created_by)
    values (p_id, l.dossier_id, 'rapport_calibrage', 'Rapport de calibrage (déposé par le calibreur)', p_path, p_sha, p_mime, p_size, null);
  insert into public.audit_log (dossier_id, user_id, action, details) values (l.dossier_id, null, 'rapport_calibrage_depose', jsonb_build_object('mime', p_mime, 'taille', p_size));
end $$;

-- Expiration : les sessions et codes des liens échus ne servent plus ; nettoyage à chaque purge (appelable par cron)
create or replace function public.cal_purge() returns integer
language plpgsql security definer set search_path = public as
$$ declare n integer;
begin
  delete from public.cal_links where expires_at < now() - interval '30 days';
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.cal_issue_link(uuid, text), public.cal_mark_sent(uuid), public.cal_revoke(uuid), public.cal_open(text), public.cal_contact(uuid),
  public.cal_new_code(uuid, text, integer), public.cal_check_code(uuid, text), public.cal_new_session(uuid, text), public.cal_session_ok(uuid, text),
  public.cal_fiche(uuid), public.cal_register_report(uuid, uuid, text, text, bigint, text), public.cal_purge() from public, anon, authenticated;
grant execute on function public.cal_issue_link(uuid, text), public.cal_mark_sent(uuid), public.cal_revoke(uuid) to authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.cal_open(text), public.cal_contact(uuid), public.cal_new_code(uuid, text, integer), public.cal_check_code(uuid, text),
    public.cal_new_session(uuid, text), public.cal_session_ok(uuid, text), public.cal_fiche(uuid), public.cal_register_report(uuid, uuid, text, text, bigint, text),
    public.cal_purge() to service_role; end if; end $$;
