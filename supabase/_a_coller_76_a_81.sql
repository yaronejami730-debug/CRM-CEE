-- À coller dans Supabase > SQL Editor > Run (23/11/2026) : 76 à 81

-- ===== 76_declaration_toujours_possible =====
-- Étape 76 : le client peut TOUJOURS terminer sa déclaration (22/11/2026), même s'il manque une pièce (photo du pare-brise, carte grise…).
-- Il voit le remerciement ; ce qui manque reste réclamé : relance automatique J+1 par e-mail (lien_relance_manquants ne dépend pas de
-- la déclaration) ou relance manuelle du bureau ; il peut l'ajouter plus tard avec le même lien. Seule la date du sinistre reste exigée.
-- Même fonction qu'à l'étape 70 sans le contrôle des pièces ; ce qui manquait est noté dans le journal. Rejouable. Après 75.
create or replace function public.portal_declare(p_dossier uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers; first boolean := false; c jsonb; manque text[] := array[]::text[]; s jsonb; k text;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found then raise exception 'dossier introuvable'; end if;
  if d.client_declared_at is null then
    if d.date_sinistre is null then raise exception 'Indiquez la date du sinistre.'; end if;
    c := public.portal_completude(p_dossier);
    foreach k in array array['cl_carte_grise', 'cl_memo_assurance', 'cl_bris_1'] loop
      select x into s from jsonb_array_elements(c -> 'slots') x where x ->> 'slot' = k;
      if s is null or (s ->> 'photos')::int = 0 or (s ->> 'statut') = 'a_refaire' then manque := array_append(manque, k); end if;
    end loop;
    if coalesce(btrim(d.assureur), '') = '' then manque := array_append(manque, 'assureur'); end if;
    update public.dossiers set client_declared_at = now() where id = p_dossier;
    insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, null, 'declaration_client', jsonb_build_object('manquait', to_jsonb(manque)));
    first := true;
  end if;
  return jsonb_build_object('premiere', first, 'declared_at', coalesce(d.client_declared_at, now()));
end $$;
revoke all on function public.portal_declare(uuid) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.portal_declare(uuid) to service_role; end if; end $$;

-- ===== 77_relances_j1_j2_j4_j7 =====
-- Étape 77 : relances automatiques J+1, J+2, J+4, J+7 (22/11/2026, choix du propriétaire) + historique des envois et relances pour le bureau.
-- E-mail à chaque relance (avec le MÊME lien, étape 75) ; SMS sans lien en plus à J+2 et J+7 (fonction relance-lien). On s'arrête dès que
-- le client a tout envoyé (lien_relance_manquants vide), si le dossier avance (statut ≥ 55) ou est clos. Comptées depuis le dernier envoi du
-- lien par le bureau ; une étape faite n'est jamais refaite. Rejouable. Après 76.

create or replace function public.lien_relances_dues(p_now timestamptz default now()) returns table (dossier_id uuid, etape int, ancre_token_id uuid, email text, prenom text, nom text, telephone text, numero text, plaque text, manquants text[])
language sql stable security definer set search_path = public as
$$ with ancre as (
     select distinct on (t.dossier_id) t.dossier_id, t.id as token_id, t.sent_at
       from public.client_tokens t
      where t.kind = 'portail' and t.sent_at is not null
        -- un lien émis PAR une relance (ancien fonctionnement) n'ouvre pas de nouvelle série ; le lien unique, lui, reste l'ancre de ses relances
        and not exists (select 1 from public.lien_relances r where r.token_id = t.id and r.ancre_token_id <> t.id)
      order by t.dossier_id, t.sent_at asc),   -- premier envoi : un renvoi ne relance pas
   suite as (
     select a.*,
            (select max(n) from generate_series(1, 4) n
              where p_now >= a.sent_at + (array[interval '1 day', interval '2 days', interval '4 days', interval '7 days'])[n])::int as echue,
            (select coalesce(max(r.etape), 0) from public.lien_relances r
              where r.ancre_token_id = a.token_id
                and not ((r.canaux = 'echec' or (r.canaux is null and r.tente_le < p_now - interval '30 minutes')) and r.tentatives < 3))::int as faite
       from ancre a
      where a.sent_at > p_now - interval '8 days')
   select d.id, s.echue, s.token_id, d.client_email, d.client_prenom, d.client_nom, d.client_telephone, d.numero, d.plaque,
          mq.m
     from suite s join public.dossiers d on d.id = s.dossier_id
     cross join lateral (select public.lien_relance_manquants(d.id) m) mq
    where s.echue is not null and s.echue > s.faite
      and coalesce(cardinality(mq.m), 0) > 0
      and not public.dossier_closed(d.id)
      and coalesce(public.statut_ordre(d.statut), 0) < 55
      and coalesce(btrim(d.client_email), '') <> ''
      and extract(hour from p_now at time zone 'Europe/Paris') between 8 and 20 $$;

-- Ancien fonctionnement (lien d'avant le 22/11, non gardé chiffré) : même fonction qu'à l'étape 69, étapes 1 à 4
create or replace function public.lien_relance_emettre(p_dossier uuid, p_ancre uuid, p_etape int, p_hash text, p_ttl_days int default 7) returns uuid
language plpgsql security definer set search_path = public as
$$ declare tid uuid; rid uuid; prev uuid;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then raise exception 'empreinte invalide'; end if;
  if p_etape is null or p_etape not between 1 and 4 then raise exception 'étape invalide'; end if;
  if exists (select 1 from public.dossiers where id = p_dossier and coalesce(public.statut_ordre(statut), 0) >= 55)
     or coalesce(cardinality(public.lien_relance_manquants(p_dossier)), 0) = 0
     or public.dossier_closed(p_dossier) then return null; end if;
  -- une étape plus avancée a déjà été prise (liste des échues périmée) : rien
  if exists (select 1 from public.lien_relances where ancre_token_id = p_ancre and etape > p_etape) then return null; end if;
  insert into public.lien_relances as r (dossier_id, ancre_token_id, etape) values (p_dossier, p_ancre, p_etape)
  on conflict (ancre_token_id, etape) do update set tentatives = r.tentatives + 1, canaux = null, token_id = null, precedent_token_id = null, tente_le = now()
    where (r.canaux = 'echec' or (r.canaux is null and r.tente_le < now() - interval '30 minutes')) and r.tentatives < 3
  returning id into rid;
  if rid is null then return null; end if;
  insert into public.lien_relances (dossier_id, ancre_token_id, etape, canaux)
    select p_dossier, p_ancre, n, 'saute' from generate_series(1, p_etape - 1) n
  on conflict (ancre_token_id, etape) do nothing;
  select id into prev from public.client_tokens where dossier_id = p_dossier and kind = 'portail' and revoked_at is null;
  update public.client_tokens set revoked_at = now() where dossier_id = p_dossier and kind = 'portail' and revoked_at is null;
  insert into public.client_tokens (dossier_id, token_hash, expires_at, kind) values (p_dossier, p_hash, now() + make_interval(days => greatest(coalesce(p_ttl_days, 7), 1)), 'portail') returning id into tid;
  update public.lien_relances set token_id = tid, precedent_token_id = prev where id = rid;
  return tid;
end $$;


-- Relance « même lien » (étape 75) : étapes 1 à 4 ; une étape dépassée sans avoir été faite (fonction arrêtée…) est marquée « sautée »
create or replace function public.lien_relance_reserver(p_dossier uuid, p_ancre uuid, p_etape int)
returns table (token_id uuid, token_chiffre text, expires_at timestamptz)
language plpgsql security definer set search_path = public as
$$ declare rid uuid; t public.client_tokens;
begin
  if p_etape is null or p_etape not between 1 and 4 then raise exception 'étape invalide'; end if;
  if exists (select 1 from public.dossiers where id = p_dossier and coalesce(public.statut_ordre(statut), 0) >= 55)
     or coalesce(cardinality(public.lien_relance_manquants(p_dossier)), 0) = 0
     or public.dossier_closed(p_dossier) then return; end if;
  select * into t from public.client_tokens x
   where x.dossier_id = p_dossier and x.kind = 'portail' and x.revoked_at is null and x.expires_at > now() and x.token_chiffre is not null
   order by x.created_at desc limit 1;
  if not found then return; end if;
  if exists (select 1 from public.lien_relances where ancre_token_id = p_ancre and etape > p_etape) then return; end if;
  insert into public.lien_relances as r (dossier_id, ancre_token_id, etape) values (p_dossier, p_ancre, p_etape)
  on conflict (ancre_token_id, etape) do update set tentatives = r.tentatives + 1, canaux = null, token_id = null, precedent_token_id = null, tente_le = now()
    where (r.canaux = 'echec' or (r.canaux is null and r.tente_le < now() - interval '30 minutes')) and r.tentatives < 3
  returning id into rid;
  if rid is null then return; end if;
  insert into public.lien_relances (dossier_id, ancre_token_id, etape, canaux)
    select p_dossier, p_ancre, n, 'saute' from generate_series(1, p_etape - 1) n
  on conflict (ancre_token_id, etape) do nothing;
  update public.lien_relances set token_id = t.id, precedent_token_id = null where id = rid;
  return query select t.id, t.token_chiffre, t.expires_at;
end $$;

-- Historique pour le bureau (bouton « Historique des relances ») : envois du lien par le bureau (journal) et relances automatiques.
create or replace function public.historique_lien(p_dossier uuid)
returns table (at timestamptz, quoi text, canal text, etape int)
language plpgsql stable security definer set search_path = public as
$$ begin
  if not public.is_staff() then raise exception 'accès refusé'; end if;
  return query
    select a.created_at, case a.action when 'lien_envoye' then 'envoi' else 'desactive' end, a.details ->> 'canal', null::int
      from public.audit_log a where a.dossier_id = p_dossier and a.action in ('lien_envoye', 'lien_revoque')
    union all
    select r.tente_le, 'relance', r.canaux, r.etape from public.lien_relances r where r.dossier_id = p_dossier
    order by 1 desc;
end $$;

revoke all on function public.lien_relances_dues(timestamptz), public.lien_relance_emettre(uuid, uuid, int, text, int), public.lien_relance_reserver(uuid, uuid, int) from public, anon, authenticated;
revoke all on function public.historique_lien(uuid) from public, anon;
grant execute on function public.historique_lien(uuid) to authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.lien_relances_dues(timestamptz), public.lien_relance_emettre(uuid, uuid, int, text, int), public.lien_relance_reserver(uuid, uuid, int) to service_role; end if; end $$;

-- ===== 78_elements_endommages =====
-- Étape 78 : éléments endommagés, mêmes libellés que Réseauglass (pare-brise, vitres, triangles, custodes, toit, phares, feux, rétroviseurs…).
-- Plusieurs éléments possibles par dossier ; la colonne vitrage reste le vitrage principal (parcours, calibrage). Rejouable. Après 77.
alter table public.dossiers add column if not exists elements_endommages text[];
alter table public.dossiers drop constraint if exists dossiers_elements_chk;
alter table public.dossiers add constraint dossiers_elements_chk check (elements_endommages is null or cardinality(elements_endommages) <= 20);

-- ===== 79_messages_lien_saisie =====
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

-- ===== 80_saisie_temps_reel_push =====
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

-- ===== 81_alertes_lien_saisie =====
-- Étape 81 (23/11/2026) : alertes de la web app du lien /saisie. Chaque événement d'un dossier est gardé ici, pour que rien
-- ne soit perdu même si la notification du téléphone n'arrive pas : la liste « À faire » de l'app les montre jusqu'à l'ouverture du dossier.
-- Chaque alerte part aussi en notification (Web Push) ET par e-mail à l'adresse saisie_reglage.alerte_email (réglée dans l'app).
--   message      : le bureau a écrit            piece   : le client a envoyé un document ou une photo
--   declaration  : le client a terminé          relance : relance automatique partie (il manque encore des pièces)
-- Écrit et lu par la clé de service seulement (fonctions Edge). Rejouable. Après 80.

alter table public.saisie_reglage add column if not exists alerte_email text check (alerte_email is null or (length(alerte_email) <= 254 and alerte_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]{2,}$'));

create table if not exists public.saisie_alertes (
  id bigint generated always as identity primary key,
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  type text not null check (type in ('message', 'piece', 'declaration', 'relance')),
  texte text not null check (length(texte) between 1 and 300),
  created_at timestamptz not null default now(),
  vu_at timestamptz
);
create index if not exists saisie_alertes_a_voir on public.saisie_alertes (created_at desc) where vu_at is null;
alter table public.saisie_alertes enable row level security;
revoke all on public.saisie_alertes from anon, authenticated;

-- État du jour : dossiers en attente du client (lien envoyé, pièces manquantes), les plus anciens d'abord. Lu par relance-lien une fois par jour.
create or replace function public.saisie_etat_du_jour() returns table (dossier_id uuid, numero text, client text, telephone text, jours int, manquants text[])
language sql stable security definer set search_path = public as
$$ select d.id, d.numero, nullif(btrim(coalesce(d.client_prenom, '') || ' ' || coalesce(d.client_nom, '')), ''), d.client_telephone,
          floor(extract(epoch from now() - t.sent_at) / 86400)::int, public.lien_relance_manquants(d.id)
     from public.dossiers d
     join lateral (select min(k.sent_at) as sent_at from public.client_tokens k where k.dossier_id = d.id and k.kind = 'portail' and k.sent_at is not null) t on t.sent_at is not null
    where d.purged_at is null and d.statut in ('Nouveau', 'Infos client reçues') and cardinality(public.lien_relance_manquants(d.id)) > 0
    order by t.sent_at $$;
revoke all on function public.saisie_etat_du_jour() from public, anon, authenticated;
grant execute on function public.saisie_etat_du_jour() to service_role;
