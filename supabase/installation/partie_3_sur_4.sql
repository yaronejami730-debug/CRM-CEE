-- CRM Éco CEE · installation sur base NEUVE · partie 3/4 : 59_landing_stats.sql → 124_leads_etat.sql
-- Supabase > SQL Editor > New query > coller > Run. Parties dans l'ordre.

-- ===== 59_landing_stats.sql =====
-- Étape 59 : statistiques de fréquentation des landing pages pour l'écran « Leads » du super administrateur (lecture seule, aucune landing modifiée). Rejouable.
-- Source : landing_presence (un signal toutes les 20 s par visiteur : première et dernière vue). Durée = dernière vue - première vue (un visiteur qui part vite compte quelques secondes).
-- Les clics sur les boutons ne sont pas enregistrés par les landing pages : ils ne sont pas dans ces chiffres.
create or replace function public.landing_stats() returns table (page text, derniere_heure int, aujourdhui int, duree_moyenne_s int, duree_mediane_s int, plus_de_30s int, plus_de_2min int)
language plpgsql stable security definer set search_path = public as
$$ declare debut timestamptz := date_trunc('day', now() at time zone 'Europe/Paris') at time zone 'Europe/Paris';
begin
  if not public.is_admin() then raise exception 'accès refusé'; end if;
  return query
  with v as (select coalesce(nullif(regexp_replace(p.page, '/+$', ''), ''), '/') as pg, p.first_seen, extract(epoch from (p.last_seen - p.first_seen)) as dur
             from public.landing_presence p where p.first_seen >= least(debut, now() - interval '1 hour'))
  select pg,
    (count(*) filter (where first_seen >= now() - interval '1 hour'))::int,
    (count(*) filter (where first_seen >= debut))::int,
    coalesce(round(avg(dur) filter (where first_seen >= debut)), 0)::int,
    coalesce(round((percentile_cont(0.5) within group (order by dur) filter (where first_seen >= debut))::numeric), 0)::int,
    (count(*) filter (where first_seen >= debut and dur >= 30))::int,
    (count(*) filter (where first_seen >= debut and dur >= 120))::int
  from v group by pg;
end $$;
revoke all on function public.landing_stats() from public, anon;
grant execute on function public.landing_stats() to authenticated;


-- ===== 60_ads_stats.sql =====
-- Étape 60 : coûts publicitaires saisis chaque jour (Google Ads…) pour calculer le coût par lead et le coût d'acquisition dans l'écran « Leads ». Rejouable.
-- Une ligne par jour et par plateforme (et par campagne si renseignée). Réservé au super administrateur. Rien dans les landing pages ni dans les leads n'est modifié.
-- Retour arrière : supabase/down/60_ads_stats.down.sql
create table if not exists public.ads_stats (
  id uuid primary key default gen_random_uuid(),
  jour date not null,
  plateforme text not null default 'google' check (plateforme in ('google', 'facebook', 'autre')),
  campagne text check (campagne is null or length(campagne) <= 80),
  cout numeric(10,2) not null default 0 check (cout >= 0 and cout <= 1000000),
  clics integer not null default 0 check (clics >= 0 and clics <= 10000000),
  impressions integer not null default 0 check (impressions >= 0 and impressions <= 1000000000),
  note text check (note is null or length(note) <= 300),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists ads_stats_uq on public.ads_stats (jour, plateforme, coalesce(campagne, ''));
create index if not exists ads_stats_jour_idx on public.ads_stats (jour desc);
alter table public.ads_stats enable row level security;
drop policy if exists ads_stats_admin on public.ads_stats;
create policy ads_stats_admin on public.ads_stats for all to authenticated using (public.is_admin()) with check (public.is_admin());
create or replace function public.ads_stats_touch() returns trigger language plpgsql as $$ begin new.updated_at := now(); return new; end $$;
drop trigger if exists ads_stats_touch on public.ads_stats;
create trigger ads_stats_touch before update on public.ads_stats for each row execute function public.ads_stats_touch();


-- ===== 61_reglages_par_technicien.sql =====
-- Étape 61 : réglages PAR TECHNICIEN (carburant, circulation, montée du prix, horaires, jours travaillés, durées). Rejouable.
-- `reglages` ne contient que ce qui diffère des réglages généraux : {"tarifs": {"carburant": "e10", "gazole": 1.82, "creneau": "pointe", "courbe": "max"},
-- "planning": {"debutJour": 480, "finJour": 1080, "joursOuvres": [1,2,3,4,5], "dureeMin": 60, "dureeMaxMin": 105, "maxParJour": 4}}. Vide = réglages généraux.
-- Retour arrière : supabase/down/61_reglages_par_technicien.down.sql
alter table public.partenaires_tarif add column if not exists reglages jsonb not null default '{}'::jsonb
  check (jsonb_typeof(reglages) = 'object' and pg_column_size(reglages) < 4000);


-- ===== 62_push_propositions.sql =====
-- Étape 62 : notification push d'une PROPOSITION de rendez-vous au technicien (avant qu'il ait accepté, le dossier ne lui est pas encore « envoyé »). Rejouable. Après 48_push.sql et 56.
-- push_recipients(p_dossier, 'proposition') : destinataire = le technicien de la dernière proposition en attente de ce dossier ; contenu = date, heure, commune, prix.
-- Retour arrière : supabase/down/62_push_propositions.down.sql (remet la version de l'étape 48).
create or replace function public.push_recipients(p_dossier uuid, p_kind text) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare d public.dossiers; pr public.rdv_propositions; uids uuid[];
begin
  if p_kind not in ('tech', 'calibreur', 'proposition') then raise exception 'type invalide'; end if;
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


-- ===== 63_relances_lien.sql =====
-- Étape 63 : relances automatiques du lien sécurisé (portail client). Rejouable. Après 62.
-- Règle : le conseiller envoie le lien (e-mail, éventuellement SMS). Tant que le portail du client n'est pas complet — les 5 pièces attendues
-- (carte grise, attestation, 3 photos ; « à refaire » compte comme manquante, d'après portal_completude), la date du sinistre ET la déclaration
-- enregistrée (dossiers.client_declared_at) —, on relance par e-mail ET SMS (le SMS ne contient jamais de lien) en listant ce qui manque,
-- 2 h, 6 h, 12 h, 24 h puis 48 h après cet envoi (mesuré depuis l'envoi du lien par le conseiller). 5 relances au plus par envoi.
-- Les relances ne partent qu'entre 08:00 et 21:00 (heure de Paris) ; hors de cette plage elles attendent la plage suivante.
-- Chaque relance émet un NOUVEAU lien (la base ne garde que l'empreinte, l'ancien lien ne peut pas être renvoyé) : l'ancien lien cesse de fonctionner.
-- Le message dit ce qui manque (carte grise, attestation d'assurance) d'après les pièces déjà déposées ; le bureau reçoit à chaque relance un e-mail avec
-- les coordonnées du client pour pouvoir l'appeler.
-- Rien ici ne touche aux leads ni à la landing page. Appelé uniquement par la fonction Edge relance-lien (clé de service, pg_cron + pg_net).
create table if not exists public.lien_relances (
  id uuid primary key default gen_random_uuid(),
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  ancre_token_id uuid not null,          -- l'envoi du conseiller qui a déclenché la série
  etape int not null check (etape between 1 and 5),
  token_id uuid references public.client_tokens(id) on delete set null,   -- le lien émis pour cette relance
  precedent_token_id uuid,               -- le lien actif révoqué par cette relance (rétabli si l'envoi échoue)
  canaux text,                           -- null = envoi en cours | 'email' | 'email+sms' | 'echec' | 'saute' (étape dépassée, non envoyée)
  tentatives int not null default 1,     -- 3 tentatives au plus par étape, puis l'étape est abandonnée
  tente_le timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (ancre_token_id, etape)
);
create index if not exists lien_relances_token_idx on public.lien_relances (token_id);
alter table public.lien_relances enable row level security;
revoke insert, update, delete on public.lien_relances from anon, authenticated;
drop policy if exists lien_relances_staff on public.lien_relances;
create policy lien_relances_staff on public.lien_relances for select to authenticated using (public.is_staff());

-- Ce qui manque au portail, en codes stables, dans l'ordre du parcours (vide = dossier complet côté client) :
-- carte_grise, attestation, photo_gros_plan (cl_bris_2), photo_plan_large (cl_bris_1), photo_interieur (cl_bris_3), date_sinistre, declaration ;
-- une pièce refusée par l'équipe porte le suffixe « :refaire » (ex. photo_gros_plan:refaire).
create or replace function public.lien_relance_manquants(p_dossier uuid) returns text[]
language plpgsql stable security definer set search_path = public as
$$ declare c jsonb; out text[]; decl timestamptz;
begin
  select client_declared_at into decl from public.dossiers where id = p_dossier;
  if not found then return null; end if;
  c := public.portal_completude(p_dossier);
  select coalesce(array_agg(case when x.st = 'a_refaire' then m.code || ':refaire' else m.code end order by m.ord), '{}') into out
    from (values (1, 'cl_carte_grise', 'carte_grise'), (2, 'cl_memo_assurance', 'attestation'), (3, 'cl_bris_2', 'photo_gros_plan'),
                 (4, 'cl_bris_1', 'photo_plan_large'), (5, 'cl_bris_3', 'photo_interieur')) m(ord, slot, code)
    left join lateral (select e ->> 'statut' st from jsonb_array_elements(c -> 'slots') e where e ->> 'slot' = m.slot limit 1) x on true
   where coalesce(x.st, 'manquante') in ('manquante', 'a_refaire');
  if not coalesce((c ->> 'date_ok')::boolean, false) then out := out || 'date_sinistre'::text; end if;
  if decl is null then out := out || 'declaration'::text; end if;
  return out;
end $$;

drop function if exists public.lien_relances_dues(timestamptz);
-- Relances échues : une ligne par dossier au plus, fenêtre d'envoi respectée.
-- Ancre = dernier lien « portail » envoyé qui n'est pas lui-même une relance (un nouvel envoi du conseiller relance donc la série).
-- Étape = la plus avancée déjà échue (si plusieurs sont échues, par exemple après une nuit ou une panne, on ne rattrape pas les précédentes :
-- elles sont marquées « saute » au moment de l'émission). Étape en échec : retentée au passage suivant, 3 tentatives au plus.
-- Les envois de plus de 5 jours sont ignorés (la série est finie à 48 h ; évite d'arroser les anciens dossiers à la mise en service).
-- Rien si le portail refuserait le lien (dossier clôturé ou statut >= 55).
create or replace function public.lien_relances_dues(p_now timestamptz default now()) returns table (dossier_id uuid, etape int, ancre_token_id uuid, email text, prenom text, nom text, telephone text, numero text, plaque text, manquants text[])
language sql stable security definer set search_path = public as
$$ with ancre as (
     select distinct on (t.dossier_id) t.dossier_id, t.id as token_id, t.sent_at
       from public.client_tokens t
      where t.kind = 'portail' and t.sent_at is not null
        and not exists (select 1 from public.lien_relances r where r.token_id = t.id)
      order by t.dossier_id, t.sent_at desc),
   suite as (
     select a.*,
            (select max(n) from generate_series(1, 5) n
              where p_now >= a.sent_at + (array[interval '2 hours', interval '6 hours', interval '12 hours', interval '24 hours', interval '48 hours'])[n])::int as echue,
            (select coalesce(max(r.etape), 0) from public.lien_relances r
              where r.ancre_token_id = a.token_id
                and not ((r.canaux = 'echec' or (r.canaux is null and r.tente_le < p_now - interval '30 minutes')) and r.tentatives < 3))::int as faite
       from ancre a
      where a.sent_at > p_now - interval '5 days')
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

-- Réserve la relance (atomique grâce à l'unicité ancre + étape) et émet le nouveau lien ; renvoie l'id du lien, ou null si déjà prise / plus d'actualité.
-- Une étape en échec (ou restée « en cours » plus de 30 min) peut être reprise, 3 tentatives au plus. Les étapes précédentes non faites sont marquées « saute ».
create or replace function public.lien_relance_emettre(p_dossier uuid, p_ancre uuid, p_etape int, p_hash text, p_ttl_days int default 7) returns uuid
language plpgsql security definer set search_path = public as
$$ declare tid uuid; rid uuid; prev uuid;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then raise exception 'empreinte invalide'; end if;
  if p_etape is null or p_etape not between 1 and 5 then raise exception 'étape invalide'; end if;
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

-- Résultat : succès (canaux) ; échec : le lien de la relance est révoqué, le lien précédent du client est rétabli s'il est encore valable
-- (sinon un échec d'envoi laisserait le client sans aucun lien), et l'étape sera retentée au passage suivant (3 tentatives au plus).
create or replace function public.lien_relance_resultat(p_token uuid, p_ok boolean, p_canaux text default null) returns void
language plpgsql security definer set search_path = public as
$$ declare r public.lien_relances;
begin
  if p_ok then
    update public.client_tokens set sent_at = now(), sent_channel = case when p_canaux = 'email+sms' then 'email+sms' else 'email' end where id = p_token;
    update public.lien_relances set canaux = case when p_canaux = 'email+sms' then 'email+sms' else 'email' end where token_id = p_token;
  else
    update public.client_tokens set revoked_at = now() where id = p_token and revoked_at is null;
    update public.lien_relances set canaux = 'echec' where token_id = p_token returning * into r;
    if r.precedent_token_id is not null then
      update public.client_tokens t set revoked_at = null
       where t.id = r.precedent_token_id and t.revoked_at = r.tente_le and t.revoked_by is null and t.expires_at > now()
         and not exists (select 1 from public.client_tokens x where x.dossier_id = t.dossier_id and x.kind = 'portail' and x.revoked_at is null);
    end if;
  end if;
end $$;

revoke all on function public.lien_relance_manquants(uuid), public.lien_relances_dues(timestamptz), public.lien_relance_emettre(uuid, uuid, int, text, int), public.lien_relance_resultat(uuid, boolean, text) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.lien_relance_manquants(uuid), public.lien_relances_dues(timestamptz), public.lien_relance_emettre(uuid, uuid, int, text, int), public.lien_relance_resultat(uuid, boolean, text) to service_role; end if; end $$;

-- Planification : toutes les 10 minutes (pg_cron + pg_net), même principe que relance-leads.
--   select public.schedule_relance_lien('https://<ref>.supabase.co/functions/v1/relance-lien', '<RELANCE_LIEN_SECRET>');
-- Arrêt : select public.unschedule_relance_lien();
create or replace function public.schedule_relance_lien(p_url text, p_secret text) returns text
language plpgsql security definer set search_path = public as
$$ declare cmd text;
begin
  if p_url !~ '^https://[a-z0-9.-]+/functions/v1/relance-lien$' then raise exception 'URL de la fonction relance-lien invalide'; end if;
  if length(coalesce(p_secret, '')) < 16 then raise exception 'Secret trop court (16 caractères au moins)'; end if;
  cmd := format('select net.http_post(url := %L, headers := %L::jsonb, body := ''{}''::jsonb, timeout_milliseconds := 25000)',
                p_url, jsonb_build_object('Content-Type', 'application/json', 'x-relance-secret', p_secret)::text);
  perform public.unschedule_relance_lien();
  perform cron.schedule('relance-lien', '*/10 * * * *', cmd);
  return 'relance-lien : toutes les 10 minutes';
exception when undefined_table or undefined_function or invalid_schema_name then
  raise exception 'pg_cron / pg_net indisponibles : impossible de planifier (%)', sqlerrm;
end $$;
create or replace function public.unschedule_relance_lien() returns void
language plpgsql security definer set search_path = public as
$$ begin perform cron.unschedule(jobid) from cron.job where jobname = 'relance-lien';
exception when undefined_table or invalid_schema_name then null; end $$;
revoke all on function public.schedule_relance_lien(text, text), public.unschedule_relance_lien() from public, anon, authenticated;


-- ===== 64_apporteur_affaires.sql =====
-- Étape 64 : lien d'apporteur d'affaires d'un technicien.
--  1. contacts.apporteur_token : jeton du lien public /apporteur/<jeton> (43 caractères base64url, un par fiche, créé depuis Réglages › Tarifs).
--     Le lien ouvre un formulaire minimal (prénom, nom, téléphone, e-mail, photo de la carte grise, photo de l'assurance) qui crée
--     directement un dossier client (fonction Edge apporteur-lead, clé de service : aucune politique RLS supplémentaire).
--  2. dossiers.apporteur_contact_id : le technicien qui a amené ce client (base de la commission « client ramené »).
-- Rejouable. Après 63_relances_lien.sql.

alter table public.contacts add column if not exists apporteur_token text;
alter table public.contacts drop constraint if exists contacts_apporteur_token_chk;
alter table public.contacts add constraint contacts_apporteur_token_chk check (apporteur_token is null or apporteur_token ~ '^[A-Za-z0-9_-]{43}$');
create unique index if not exists contacts_apporteur_token_key on public.contacts (apporteur_token) where apporteur_token is not null;

alter table public.dossiers add column if not exists apporteur_contact_id uuid references public.contacts (id) on delete set null;
create index if not exists dossiers_apporteur_idx on public.dossiers (apporteur_contact_id) where apporteur_contact_id is not null;


-- ===== 65_suppression_dossier.sql =====
-- Suppression d'un dossier par le super administrateur (bouton « Supprimer le dossier » dans la fiche).
-- La fonction vérifie le droit, trace la suppression dans le journal (qui survit au dossier), efface le dossier (les tables liées suivent
-- par cascade : photos, documents, checklist, jetons client, exports, rendez-vous, météo, facturation partenaire ; le lead est seulement détaché)
-- et renvoie, par bucket, les fichiers que l'application retire ensuite du stockage.
create or replace function public.supprimer_dossier(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v public.dossiers%rowtype;
  fichiers jsonb;
begin
  if not public.is_admin() then
    raise exception 'Suppression réservée au super administrateur.' using errcode = '42501';
  end if;
  select * into v from public.dossiers where id = p_id;
  if not found then
    raise exception 'Dossier introuvable.' using errcode = 'P0002';
  end if;

  select jsonb_build_object(
    'photos', coalesce((select jsonb_agg(p) from (
        select unnest(array[path_original, path_stamped, path_calibreur]) as p from public.photos where dossier_id = p_id) x where p is not null), '[]'::jsonb),
    'dossier-docs', coalesce((select jsonb_agg(path) from public.dossier_documents where dossier_id = p_id and coalesce(bucket, 'dossier-docs') = 'dossier-docs'), '[]'::jsonb),
    'client-docs', coalesce((select jsonb_agg(path) from public.dossier_documents where dossier_id = p_id and bucket = 'client-docs'), '[]'::jsonb),
    'exports', coalesce((select jsonb_agg(path) from public.dossier_exports where dossier_id = p_id), '[]'::jsonb)
  ) into fichiers;

  insert into public.audit_log (dossier_id, user_id, action, details)
  values (p_id, auth.uid(), 'dossier_supprime', jsonb_build_object(
    'numero', v.numero, 'plaque', v.plaque, 'statut', v.statut,
    'client', trim(coalesce(v.client_prenom, '') || ' ' || coalesce(v.client_nom, '')),
    'fichiers', fichiers));

  delete from public.dossiers where id = p_id;
  return fichiers;
end $$;

revoke all on function public.supprimer_dossier(uuid) from public;
grant execute on function public.supprimer_dossier(uuid) to authenticated;


-- ===== 66_mes_apports.sql =====
-- Étape 66 : « Mes apports d'affaires ». Rejouable. Après 65.
-- Un technicien (ou tout compte rattaché à une fiche contact) voit la liste des dossiers qu'il a apportés par son lien d'apporteur d'affaires
-- (dossiers.apporteur_contact_id = sa fiche contact), même quand le dossier n'est pas affecté à lui comme technicien.
-- Lecture seule, colonnes limitées (pas de données d'assurance), SECURITY DEFINER : ne dépend pas des politiques de la table dossiers.
-- Retour arrière : supabase/down/66_mes_apports.down.sql
create or replace function public.mes_apports()
returns table (id uuid, numero text, client_prenom text, client_nom text, client_telephone text, client_adresse text, statut text,
               created_at timestamptz, date_intervention date, heure_intervention time, technicien_id uuid, cloture boolean)
language sql stable security definer set search_path = public as
$$ select d.id, d.numero, d.client_prenom, d.client_nom, d.client_telephone, d.client_adresse, d.statut, d.created_at, d.date_intervention, d.heure_intervention, d.technicien_id,
          public.dossier_closed(d.id)
     from public.dossiers d
    where public.is_active()
      and d.apporteur_contact_id is not null
      and d.apporteur_contact_id = (select p.contact_id from public.profiles p where p.id = auth.uid())
    order by d.created_at desc
    limit 500 $$;
revoke all on function public.mes_apports() from public, anon;
grant execute on function public.mes_apports() to authenticated;


-- ===== 67_apporteur_contact.sql =====
-- Étape 67 : type de contact « Apporteur d'affaires » (quelqu'un qui ramène des clients sans être technicien : lien d'apporteur + commission).
-- Sa commission est rangée comme celle des techniciens : partenaires_tarif.reglages.commission
--   { mode: 'bons' | 'fixe' | 'pourcentage', client_ramene: montant € (fixe), taux: % (pourcentage), base: 'facture' | 'pose' }.
-- Rejouable. Retour arrière : supabase/down/67_apporteur_contact.down.sql
alter table public.contacts drop constraint if exists contacts_type_check;
alter table public.contacts add constraint contacts_type_check
  check (type = any (array['Technicien', 'Partenaire technicien', 'Calibreur', 'Partenaire', 'Support / Fournisseur', 'À contacter', 'Apporteur d''affaires']));


-- ===== 69_relance_unique.sql =====
-- Étape 69 : UNE seule relance du lien portail, à J+1, par e-mail seulement (pas de SMS), au lieu de +2 h/+6 h/+12 h/+24 h/+48 h. Demande du 21/11/2026 (« on relance pas autant »).
-- La relance se compte depuis le PREMIER envoi du lien au client : renvoyer le lien, demander une pièce en plus ou à refaire ne relance plus la série.
-- Remplace lien_relances_dues et lien_relance_emettre de 63 ; table inchangée. Envoi entre 08:00 et 21:00 (Paris), seulement si le dossier
-- n'est pas complet. Rejouable. Retour arrière : rejouer 63.
begin;
-- (pas de drop : create or replace garde la signature et les droits de 63)
-- Relances échues : une ligne par dossier au plus, fenêtre d'envoi respectée.
-- Ancre = PREMIER lien « portail » envoyé qui n'est pas lui-même une relance (un renvoi du conseiller ne relance donc pas).
-- Étape = la plus avancée déjà échue (si plusieurs sont échues, par exemple après une nuit ou une panne, on ne rattrape pas les précédentes :
-- elles sont marquées « saute » au moment de l'émission). Étape en échec : retentée au passage suivant, 3 tentatives au plus.
-- Les envois de plus de 3 jours sont ignorés (la relance est à J+1 ; évite d'arroser les anciens dossiers).
-- Rien si le portail refuserait le lien (dossier clôturé ou statut >= 55).
create or replace function public.lien_relances_dues(p_now timestamptz default now()) returns table (dossier_id uuid, etape int, ancre_token_id uuid, email text, prenom text, nom text, telephone text, numero text, plaque text, manquants text[])
language sql stable security definer set search_path = public as
$$ with ancre as (
     select distinct on (t.dossier_id) t.dossier_id, t.id as token_id, t.sent_at
       from public.client_tokens t
      where t.kind = 'portail' and t.sent_at is not null
        and not exists (select 1 from public.lien_relances r where r.token_id = t.id)
      order by t.dossier_id, t.sent_at asc),   -- premier envoi : un renvoi ne relance pas
   suite as (
     select a.*,
            (select max(n) from generate_series(1, 1) n
              where p_now >= a.sent_at + (array[interval '1 day'])[n])::int as echue,
            (select coalesce(max(r.etape), 0) from public.lien_relances r
              where r.ancre_token_id = a.token_id
                and not ((r.canaux = 'echec' or (r.canaux is null and r.tente_le < p_now - interval '30 minutes')) and r.tentatives < 3))::int as faite
       from ancre a
      where a.sent_at > p_now - interval '3 days')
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

-- Réserve la relance (atomique grâce à l'unicité ancre + étape) et émet le nouveau lien ; renvoie l'id du lien, ou null si déjà prise / plus d'actualité.
-- Une étape en échec (ou restée « en cours » plus de 30 min) peut être reprise, 3 tentatives au plus. Les étapes précédentes non faites sont marquées « saute ».
create or replace function public.lien_relance_emettre(p_dossier uuid, p_ancre uuid, p_etape int, p_hash text, p_ttl_days int default 7) returns uuid
language plpgsql security definer set search_path = public as
$$ declare tid uuid; rid uuid; prev uuid;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then raise exception 'empreinte invalide'; end if;
  if p_etape is null or p_etape <> 1 then raise exception 'étape invalide'; end if;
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

-- Droits : réservées à la clé de service (comme 63) ; jamais appelables par un compte connecté (security definer : contournent RLS).
revoke all on function public.lien_relances_dues(timestamptz), public.lien_relance_emettre(uuid, uuid, int, text, int) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.lien_relances_dues(timestamptz), public.lien_relance_emettre(uuid, uuid, int, text, int) to service_role; end if; end $$;
commit;


-- ===== 70_une_photo_obligatoire.sql =====
-- Étape 70 : portail client avec UNE seule photo obligatoire, le pare-brise en entier (cl_bris_1). Demande du 21/11/2026.
-- Le gros plan de l'impact (cl_bris_2) et l'intérieur (cl_bris_3) deviennent facultatifs (bouton « Passer » dans le portail).
-- Pièces obligatoires : carte grise, attestation d'assurance, pare-brise en entier (3 au lieu de 5).
-- Remplace portal_completude et portal_declare (41) et lien_relance_manquants (63). create or replace : signatures et droits inchangés.
-- Une photo facultative n'est réclamée (relance) que si l'équipe l'a marquée « à refaire ». Rejouable. Retour arrière : rejouer 41 puis 63.
begin;

create or replace function public.portal_completude(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare
  slots text[] := array['cl_carte_grise', 'cl_memo_assurance', 'cl_bris_1', 'cl_bris_2', 'cl_bris_3', 'cl_bris_4', 'cl_bris_5', 'cl_bris_6', 'cl_vin'];
  s text; n integer; lastp timestamptz; r public.client_photo_reviews; st text; msg text;
  out jsonb := '[]'::jsonb; recus integer := 0; d public.dossiers; formok boolean;
begin
  foreach s in array slots loop
    select count(*), max(p.server_time) into n, lastp from public.photos p where p.dossier_id = p_dossier and p.step_key = s and p.origine = 'client';
    if s in ('cl_memo_assurance', 'cl_carte_grise') then
      select n + count(*), greatest(lastp, max(dd.created_at)) into n, lastp from public.dossier_documents dd
       where dd.dossier_id = p_dossier and dd.kind = case s when 'cl_memo_assurance' then 'attestation_client' else 'carte_grise_client' end;
    end if;
    select * into r from public.client_photo_reviews x where x.dossier_id = p_dossier and x.slot = s order by x.created_at desc limit 1;
    st := case when n = 0 then 'manquante' else 'recue' end; msg := null;
    if found and (lastp is null or r.created_at >= lastp) then
      if r.decision = 'a_refaire' then st := 'a_refaire'; msg := r.message; elsif n > 0 then st := 'validee'; end if;
    end if;
    if s in ('cl_carte_grise', 'cl_memo_assurance', 'cl_bris_1') and n > 0 and st <> 'a_refaire' then recus := recus + 1; end if;   -- 3 pièces obligatoires
    out := out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('slot', s, 'photos', n, 'statut', st, 'message', msg)));
  end loop;
  select * into d from public.dossiers where id = p_dossier;
  formok := coalesce(btrim(d.client_nom), '') <> '' and coalesce(btrim(d.client_prenom), '') <> '' and coalesce(btrim(d.client_email), '') <> ''
        and coalesce(btrim(d.client_telephone), '') <> '' and coalesce(btrim(d.client_adresse), '') <> '' and coalesce(d.plaque, '') <> ''
        and coalesce(btrim(d.assureur), '') <> '' and coalesce(btrim(d.n_contrat), '') <> '';
  return jsonb_build_object('recus', recus, 'attendus', 3, 'form_ok', formok, 'date_ok', d.date_sinistre is not null, 'slots', out);
end $$;

create or replace function public.portal_declare(p_dossier uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers; first boolean := false; c jsonb; manque text[] := array[]::text[]; s jsonb; k text;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found then raise exception 'dossier introuvable'; end if;
  if d.client_declared_at is null then
    if d.date_sinistre is null then raise exception 'Indiquez la date du sinistre.'; end if;
    c := public.portal_completude(p_dossier);
    -- obligatoires : carte grise, attestation, pare-brise en entier (cl_bris_1) ; gros plan et intérieur facultatifs
    foreach k in array array['cl_carte_grise', 'cl_memo_assurance', 'cl_bris_1'] loop
      select x into s from jsonb_array_elements(c -> 'slots') x where x ->> 'slot' = k;
      if s is null or (s ->> 'photos')::int = 0 or (s ->> 'statut') = 'a_refaire' then
        manque := array_append(manque, case k when 'cl_carte_grise' then 'la carte grise' when 'cl_memo_assurance' then 'l''attestation d''assurance'
          else 'la photo du pare-brise en entier' end);
      end if;
    end loop;
    if coalesce(btrim(d.assureur), '') = '' then manque := array_append(manque, 'votre compagnie d''assurance'); end if;
    if array_length(manque, 1) is not null then raise exception 'Il manque : %.', array_to_string(manque, ', '); end if;
    update public.dossiers set client_declared_at = now() where id = p_dossier;
    insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, null, 'declaration_client', '{}'::jsonb);
    first := true;
  end if;
  return jsonb_build_object('premiere', first, 'declared_at', coalesce(d.client_declared_at, now()));
end $$;

create or replace function public.lien_relance_manquants(p_dossier uuid) returns text[]
language plpgsql stable security definer set search_path = public as
$$ declare c jsonb; out text[]; decl timestamptz;
begin
  select client_declared_at into decl from public.dossiers where id = p_dossier;
  if not found then return null; end if;
  c := public.portal_completude(p_dossier);
  select coalesce(array_agg(case when x.st = 'a_refaire' then m.code || ':refaire' else m.code end order by m.ord), '{}') into out
    from (values (1, 'cl_carte_grise', 'carte_grise', true), (2, 'cl_memo_assurance', 'attestation', true), (3, 'cl_bris_1', 'photo_plan_large', true),
                 (4, 'cl_bris_2', 'photo_gros_plan', false), (5, 'cl_bris_3', 'photo_interieur', false)) m(ord, slot, code, obligatoire)
    left join lateral (select e ->> 'statut' st from jsonb_array_elements(c -> 'slots') e where e ->> 'slot' = m.slot limit 1) x on true
   where (m.obligatoire and coalesce(x.st, 'manquante') in ('manquante', 'a_refaire')) or x.st = 'a_refaire';   -- facultative : relancée seulement si « à refaire »
  if not coalesce((c ->> 'date_ok')::boolean, false) then out := out || 'date_sinistre'::text; end if;
  if decl is null then out := out || 'declaration'::text; end if;
  return out;
end $$;

commit;


-- ===== 71_vue_technicien_lieu.sql =====
-- Étape 71 : le technicien voit le lieu réel du rendez-vous (adresse d'intervention, commune) et le parking couvert choisi
-- quand il pleut, pour que « Itinéraire » / Waze l'y mènent (avant : toujours l'adresse du client). Rejouable. Après 70.
-- Même vue qu'à l'étape 50, trois colonnes ajoutées en fin de liste : « create or replace » garde les droits existants.
create or replace view public.dossiers_tech with (security_barrier = true) as
select d.id, d.numero, s.technicien as statut_technicien, d.statut_change_at, d.technicien_id, d.created_at, d.updated_at,
       d.plaque, d.vin, d.marque, d.modele, d.annee, d.finition, d.equipements,
       d.client_nom, d.client_prenom, d.client_telephone, d.client_adresse,
       d.ref_pare_brise, d.date_intervention, d.heure_intervention, d.creneau, d.calibrage_requis, d.calibrage_statut,
       d.calibration_status, d.calibration_note, d.calibration_at,
       d.sent_to_tech_at, d.tech_seen_at, d.tech_done_at, d.sent_to_calibreur_at,
       case when d.franchise is not null then 0::numeric end as franchise,
       case when d.date_declaration is not null then date '1970-01-01' end as date_declaration,
       d.calibration_conforme,
       d.vitrage,
       d.client_email,
       d.rdv_adresse, d.rdv_commune, d.rdv_parking_nom
  from public.dossiers d
  left join public.statuts s on s.key = d.statut
 where d.technicien_id = auth.uid() and public.is_active();
revoke all on public.dossiers_tech from public, anon, authenticated;
grant select on public.dossiers_tech to authenticated;


-- ===== 72_retrait_appels_prospection.sql =====
-- Étape 72 : les écrans « Appels » et « Prospection » sont supprimés du CRM (21/11/2026, plus de leads ni de landing).
-- On retire leurs droits des rôles pour que Réglages › Rôles n'affiche plus de cases mortes. Rejouable. Après 71.
-- Les données (leads, lead_calls, oppositions) ne sont PAS touchées ; le rôle « telepro » reste (vide) tant que des comptes peuvent y être rattachés.
-- Lancé depuis l'éditeur SQL (auth.uid() nul) : le verrou roles_guard laisse passer, y compris pour le Super administrateur.
update public.roles
   set permissions = array_remove(array_remove(permissions, 'appels'), 'prospection')
 where permissions && array['appels', 'prospection'];


-- ===== 73_messagerie_dossier.sql =====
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


-- ===== 74_suivi_lien.sql =====
-- Étape 74 : suivi détaillé du lien client (22/11/2026). Chaque action du client sur son portail est notée : ouverture, étape vue,
-- étape passée (« plus tard »), photo ou document envoyé, champs saisis, choix d'envoyer par WhatsApp, déclaration validée.
-- Lu par le bureau (bouton « Suivi du lien » de la fiche) avec les envois et les relances. Aucune donnée personnelle dans `detail`
-- (noms d'étapes, de pièces, de champs). Écrit uniquement par la fonction client-portal (clé de service). Rejouable. Après 73.

create table if not exists public.portal_events (
  id bigint generated always as identity primary key,
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  token_id uuid references public.client_tokens(id) on delete set null,
  kind text not null check (kind in ('ouverture', 'etape', 'passe', 'photo', 'saisie', 'whatsapp', 'declaration')),
  detail text check (detail is null or char_length(detail) <= 200),
  created_at timestamptz not null default now()
);
create index if not exists portal_events_dossier on public.portal_events (dossier_id, created_at);
alter table public.portal_events enable row level security;
drop policy if exists portal_events_staff on public.portal_events;
create policy portal_events_staff on public.portal_events for select to authenticated using (public.is_staff());
revoke all on public.portal_events from public, anon, authenticated;
grant select on public.portal_events to authenticated;

create or replace function public.portal_log_event(p_dossier uuid, p_token uuid, p_kind text, p_detail text) returns void
language sql security definer set search_path = public as
$$ insert into public.portal_events (dossier_id, token_id, kind, detail) values (p_dossier, p_token, p_kind, left(p_detail, 200)) $$;

-- État du portail : même fonction qu'à l'étape 41, plus le numéro du dossier (message WhatsApp prérempli : le bureau retrouve le dossier)
create or replace function public.portal_state(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare d public.dossiers;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found then return null; end if;
  return jsonb_build_object(
    'form', jsonb_build_object('assureur', d.assureur, 'date_sinistre', d.date_sinistre, 'vitrage', d.vitrage),
    'renseigne', jsonb_build_object('nom', coalesce(btrim(d.client_nom), '') <> '', 'adresse', coalesce(btrim(d.client_adresse), '') <> '',
      'immatriculation', coalesce(d.plaque, '') <> '', 'n_contrat', coalesce(btrim(d.n_contrat), '') <> ''),
    'numero', d.numero,
    'declared_at', d.client_declared_at,
    'completude', public.portal_completude(p_dossier));
end $$;

revoke all on function public.portal_log_event(uuid, uuid, text, text), public.portal_state(uuid) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_log_event(uuid, uuid, text, text), public.portal_state(uuid) to service_role; end if; end $$;


-- ===== 75_lien_unique.sql =====
-- Étape 75 : un seul lien par dossier, du début à la fin (22/11/2026). Rejouable. Après 74.
-- Le lien est créé au premier envoi puis toujours renvoyé tel quel (renvoi du bureau, relance J+1). On en régénère un nouveau
-- seulement à la demande du bureau (« Régénérer le lien », client perdu). Pour pouvoir le renvoyer et l'afficher au bureau,
-- le jeton est gardé CHIFFRÉ (AES-256-GCM, clé DOC_ENCRYPTION_KEYS connue des seules fonctions serveur) dans client_tokens.token_chiffre.
-- La base n'a jamais le jeton en clair ; l'empreinte (token_hash) sert toujours à ouvrir le portail.

alter table public.client_tokens add column if not exists token_chiffre text;

-- Relance : réserve l'étape (mêmes règles qu'à l'étape 69) et renvoie le lien ACTUEL du client (aucun nouveau lien, rien de révoqué).
-- Renvoie null si la relance n'est plus d'actualité, déjà prise, ou s'il n'y a pas de lien valable gardé chiffré (ancien lien d'avant le 22/11).
create or replace function public.lien_relance_reserver(p_dossier uuid, p_ancre uuid, p_etape int)
returns table (token_id uuid, token_chiffre text, expires_at timestamptz)
language plpgsql security definer set search_path = public as
$$ declare rid uuid; t public.client_tokens;
begin
  if p_etape is null or p_etape <> 1 then raise exception 'étape invalide'; end if;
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
  update public.lien_relances set token_id = t.id, precedent_token_id = null where id = rid;
  return query select t.id, t.token_chiffre, t.expires_at;
end $$;

-- Résultat d'une relance : même fonction qu'à l'étape 63, sauf qu'un échec ne révoque plus le lien quand c'est le lien actuel du client
-- (relance « même lien », precedent_token_id nul) : le client garde son lien quoi qu'il arrive.
create or replace function public.lien_relance_resultat(p_token uuid, p_ok boolean, p_canaux text default null) returns void
language plpgsql security definer set search_path = public as
$$ declare r public.lien_relances;
begin
  select * into r from public.lien_relances where token_id = p_token order by tente_le desc limit 1;
  if p_ok then
    update public.lien_relances set canaux = case when p_canaux = 'email+sms' then 'email+sms' else 'email' end where id = r.id;
    -- ancien fonctionnement (nouveau lien émis par la relance) : ce lien devient le lien envoyé
    if r.precedent_token_id is not null then
      update public.client_tokens set sent_at = now(), sent_channel = case when p_canaux = 'email+sms' then 'email+sms' else 'email' end where id = p_token;
    end if;
  else
    update public.lien_relances set canaux = 'echec' where id = r.id;
    if r.precedent_token_id is not null then
      update public.client_tokens set revoked_at = now() where id = p_token and revoked_at is null;
      update public.client_tokens t set revoked_at = null
       where t.id = r.precedent_token_id and t.revoked_at = r.tente_le and t.revoked_by is null and t.expires_at > now()
         and not exists (select 1 from public.client_tokens x where x.dossier_id = t.dossier_id and x.kind = 'portail' and x.revoked_at is null);
    end if;
  end if;
end $$;

revoke all on function public.lien_relance_reserver(uuid, uuid, int), public.lien_relance_resultat(uuid, boolean, text) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.lien_relance_reserver(uuid, uuid, int), public.lien_relance_resultat(uuid, boolean, text) to service_role; end if; end $$;


-- ===== 76_declaration_toujours_possible.sql =====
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


-- ===== 77_relances_j1_j2_j4_j7.sql =====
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


-- ===== 78_elements_endommages.sql =====
-- Étape 78 : éléments endommagés, mêmes libellés que Réseauglass (pare-brise, vitres, triangles, custodes, toit, phares, feux, rétroviseurs…).
-- Plusieurs éléments possibles par dossier ; la colonne vitrage reste le vitrage principal (parcours, calibrage). Rejouable. Après 77.
alter table public.dossiers add column if not exists elements_endommages text[];
alter table public.dossiers drop constraint if exists dossiers_elements_chk;
alter table public.dossiers add constraint dossiers_elements_chk check (elements_endommages is null or cardinality(elements_endommages) <= 20);


-- ===== 79_messages_lien_saisie.sql =====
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


-- ===== 80_saisie_temps_reel_push.sql =====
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


-- ===== 81_alertes_lien_saisie.sql =====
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


-- ===== 82_etape_bureau.sql =====
-- Étape 82 (23/11/2026) : suivi du bureau. Où en est le dossier avant l'intervention, changé à la main depuis le lien /saisie ou le CRM :
-- Nouveau → Attente documents → Attente vérif → Attente vérif Réseauglass → Acceptation assurance → Faire signer les documents → Organiser l'intervention.
-- Indépendant du statut du parcours (dossiers.statut), qui n'est pas touché. Miroir : supabase/functions/_shared/etapes.ts. Rejouable.
alter table public.dossiers add column if not exists etape_bureau text not null default 'nouveau';
alter table public.dossiers drop constraint if exists dossiers_etape_bureau_check;
alter table public.dossiers add constraint dossiers_etape_bureau_check
  check (etape_bureau in ('nouveau', 'attente_documents', 'attente_verif', 'attente_verif_rg', 'acceptation', 'signature', 'intervention'));


-- ===== 83_etape_bureau_auto.sql =====
-- Étape 83 (23/11/2026) : le suivi du bureau avance seul sur ses deux premières étapes (demande du propriétaire) :
--   Nouveau            → Attente documents : dès que le lien du client est envoyé ;
--   Nouveau / Attente documents → Attente vérif : dès que les 3 pièces obligatoires sont là (carte grise, attestation, photo du vitrage en entier),
--                                                 envoyées par le client OU ajoutées par le bureau.
-- Les étapes suivantes restent manuelles et ne sont jamais touchées ; rien ne revient en arrière. Une erreur ici ne bloque jamais un envoi
-- de lien ni un dépôt de pièce. Rejouable. Après 82_etape_bureau.sql.
create or replace function public.etape_bureau_auto(p_dossier uuid) returns void
language plpgsql security definer set search_path = public as
$$ declare e text; c jsonb;
begin
  select etape_bureau into e from public.dossiers where id = p_dossier;
  if e is null or e not in ('nouveau', 'attente_documents') then return; end if;
  c := public.portal_completude(p_dossier);
  if (c ->> 'recus')::int >= (c ->> 'attendus')::int then
    update public.dossiers set etape_bureau = 'attente_verif' where id = p_dossier;
  elsif e = 'nouveau' and exists (select 1 from public.client_tokens t where t.dossier_id = p_dossier and t.kind = 'portail' and t.sent_at is not null) then
    update public.dossiers set etape_bureau = 'attente_documents' where id = p_dossier;
  end if;
end $$;
revoke all on function public.etape_bureau_auto(uuid) from public, anon, authenticated;

create or replace function public.etape_bureau_declencher() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  begin perform public.etape_bureau_auto(new.dossier_id); exception when others then null; end;
  return new;
end $$;
revoke all on function public.etape_bureau_declencher() from public, anon, authenticated;

drop trigger if exists etape_bureau_lien on public.client_tokens;
create trigger etape_bureau_lien after insert or update of sent_at on public.client_tokens for each row execute function public.etape_bureau_declencher();
drop trigger if exists etape_bureau_photo on public.photos;
create trigger etape_bureau_photo after insert on public.photos for each row execute function public.etape_bureau_declencher();
drop trigger if exists etape_bureau_document on public.dossier_documents;
create trigger etape_bureau_document after insert on public.dossier_documents for each row execute function public.etape_bureau_declencher();

-- Rattrapage des dossiers existants encore à « Nouveau » (lien déjà envoyé, pièces déjà reçues)
select public.etape_bureau_auto(id) from public.dossiers where etape_bureau = 'nouveau' and purged_at is null;


-- ===== 84_ringover.sql =====
-- Étape 84 (24/11/2026) : Ringover (téléphonie) relié au CRM (demande du propriétaire).
--  1. Chaque dossier qui a un numéro de téléphone devient un CONTACT Ringover (prénom, nom, numéro, numéro du dossier), d'où qu'il vienne
--     (CRM, lien /saisie, portail, apporteur, Meta…) : quand le client rappelle, son nom s'affiche. Une tâche planifiée (pg_cron + pg_net,
--     chaque minute) appelle la fonction Edge « ringover », qui traite les dossiers pas encore synchronisés. Aucun trigger sur dossiers :
--     une panne de Ringover ne peut donc jamais gêner la création d'un dossier.
--  2. Les appels et leurs enregistrements sont lus à la demande par la même fonction (personnel connecté), rien n'est copié en base.
-- La clé Ringover est le secret RINGOVER_API_KEY de la fonction ; elle n'est jamais en base. Le secret de la tâche planifiée est créé ici,
-- au hasard, et lisible par la clé de service seulement. Rejouable. Après 83_etape_bureau_auto.sql.

create table if not exists public.ringover_reglage (
  id boolean primary key default true check (id),
  secret text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
insert into public.ringover_reglage (id) values (true) on conflict (id) do nothing;
alter table public.ringover_reglage enable row level security;
revoke all on public.ringover_reglage from anon, authenticated;

-- Un contact Ringover par dossier : contact_id vide tant que ce n'est pas fait ; numero = le téléphone (chiffres seuls) au moment de l'envoi
create table if not exists public.ringover_contacts (
  dossier_id uuid primary key references public.dossiers (id) on delete cascade,
  contact_id bigint,
  numero text,
  essais integer not null default 0,
  erreur text,
  updated_at timestamptz not null default now()
);
alter table public.ringover_contacts enable row level security;
revoke all on public.ringover_contacts from anon, authenticated;

-- Dossiers à envoyer chez Ringover : jamais envoyés, échec à retenter (5 essais, 10 minutes d'écart), ou téléphone modifié depuis
create or replace function public.ringover_a_synchroniser(p_limit integer default 20)
returns table (id uuid, numero text, client_prenom text, client_nom text, client_telephone text)
language sql stable security definer set search_path = public as
$$ select d.id, d.numero::text, d.client_prenom::text, d.client_nom::text, d.client_telephone::text
     from public.dossiers d
     left join public.ringover_contacts r on r.dossier_id = d.id
    where d.purged_at is null and coalesce(btrim(d.client_telephone), '') <> ''
      and (r.dossier_id is null
        or (r.contact_id is null and r.essais < 5 and r.updated_at < now() - interval '10 minutes')
        or r.numero is distinct from regexp_replace(d.client_telephone, '\D', '', 'g'))
    order by d.created_at desc
    limit greatest(1, least(coalesce(p_limit, 20), 50)) $$;
revoke all on function public.ringover_a_synchroniser(integer) from public, anon, authenticated;
grant execute on function public.ringover_a_synchroniser(integer) to service_role;

-- Résultat d'un envoi : contact créé ou retrouvé (p_contact), ou échec (p_erreur). p_definitif : inutile de retenter (numéro inutilisable).
create or replace function public.ringover_noter(p_dossier uuid, p_contact bigint, p_telephone text, p_erreur text default null, p_definitif boolean default false)
returns void language sql security definer set search_path = public as
$$ insert into public.ringover_contacts (dossier_id, contact_id, numero, essais, erreur, updated_at)
   values (p_dossier, p_contact, regexp_replace(coalesce(p_telephone, ''), '\D', '', 'g'), case when p_contact is not null then 0 when p_definitif then 99 else 1 end, left(p_erreur, 200), now())
   on conflict (dossier_id) do update set
     contact_id = excluded.contact_id,
     -- téléphone changé : on repart de zéro ; sinon un échec de plus
     essais = case when excluded.contact_id is not null then 0 when p_definitif then 99
                   when public.ringover_contacts.numero is distinct from excluded.numero then 1 else public.ringover_contacts.essais + 1 end,
     numero = excluded.numero, erreur = excluded.erreur, updated_at = now() $$;
revoke all on function public.ringover_noter(uuid, bigint, text, text, boolean) from public, anon, authenticated;
grant execute on function public.ringover_noter(uuid, bigint, text, text, boolean) to service_role;

-- Planification : chaque minute. Le secret est lu dans ringover_reglage au moment de l'appel (il n'apparaît dans aucune commande).
--   select public.schedule_ringover('https://<ref>.supabase.co/functions/v1/ringover');
-- Arrêt : select public.unschedule_ringover();
do $$ begin
  create extension if not exists pg_cron; create extension if not exists pg_net;
exception when others then raise notice 'pg_cron / pg_net indisponibles ici (%)', sqlerrm; end $$;

create or replace function public.unschedule_ringover() returns void
language plpgsql security definer set search_path = public as
$$ begin perform cron.unschedule(jobid) from cron.job where jobname = 'ringover-contacts';
exception when undefined_table or invalid_schema_name then null; end $$;

create or replace function public.schedule_ringover(p_url text) returns text
language plpgsql security definer set search_path = public as
$$ declare cmd text;
begin
  if p_url !~ '^https://[a-z0-9.-]+/functions/v1/ringover$' then raise exception 'URL de la fonction ringover invalide'; end if;
  cmd := format('select net.http_post(url := %L, headers := jsonb_build_object(''Content-Type'', ''application/json'', ''x-ringover-secret'', (select secret from public.ringover_reglage where id)), body := ''{"action":"sync"}''::jsonb, timeout_milliseconds := 30000)', p_url);
  perform public.unschedule_ringover();
  perform cron.schedule('ringover-contacts', '* * * * *', cmd);
  return 'ringover-contacts : chaque minute';
exception when undefined_table or undefined_function or invalid_schema_name then
  raise exception 'pg_cron / pg_net indisponibles : impossible de planifier (%)', sqlerrm;
end $$;
revoke all on function public.schedule_ringover(text), public.unschedule_ringover() from public, anon, authenticated;


-- ===== 85_date_declaration_portail.sql =====
-- Étape 85 (24/11/2026) : juste après la date du sinistre, le portail demande « Avez-vous déjà déclaré le sinistre à votre assurance ? ».
--   Oui → le client donne la date ; Non → date du jour (on est censé déclarer le jour même). Même question dans /saisie et le CRM.
-- portal_save_form accepte date_declaration (ISO, pas dans le futur à Paris, jamais avant le sinistre) ; portal_state la renvoie.
-- Rejouable. Après 74_suivi_lien.sql. Droits inchangés (clé de service seulement).

create or replace function public.portal_save_form(p_dossier uuid, p_form jsonb) returns void
language plpgsql security definer set search_path = public as
$$ declare
  v_nom text; v_prenom text; v_email text; v_tel text; v_adr text; v_plaque text; v_vin text; v_ass text; v_contrat text; v_date_txt text; v_date date; v_decl_txt text; v_decl date; v_sin date;
  champs text[] := array[]::text[];
  g constant text := 'Valeur invalide : ';
  today date := timezone('Europe/Paris', now())::date;
begin
  if p_form is null or jsonb_typeof(p_form) <> 'object' then raise exception 'Formulaire invalide'; end if;
  if not exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  v_nom := nullif(btrim(p_form ->> 'nom'), ''); v_prenom := nullif(btrim(p_form ->> 'prenom'), '');
  v_email := lower(nullif(btrim(p_form ->> 'email'), '')); v_tel := nullif(btrim(p_form ->> 'telephone'), '');
  v_adr := nullif(btrim(p_form ->> 'adresse'), ''); v_plaque := upper(nullif(btrim(p_form ->> 'immatriculation'), ''));
  v_vin := upper(nullif(btrim(p_form ->> 'vin'), '')); v_ass := nullif(btrim(p_form ->> 'assureur'), '');
  v_contrat := nullif(btrim(p_form ->> 'n_contrat'), ''); v_date_txt := nullif(btrim(p_form ->> 'date_sinistre'), '');
  v_decl_txt := nullif(btrim(p_form ->> 'date_declaration'), '');
  if v_nom is not null and length(v_nom) > 120 then raise exception '%nom', g; end if;
  if v_prenom is not null and length(v_prenom) > 120 then raise exception '%prénom', g; end if;
  if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$') then raise exception '%e-mail', g; end if;
  if v_tel is not null and (length(v_tel) > 30 or v_tel !~ '^[0-9+ .()-]{6,30}$') then raise exception '%téléphone', g; end if;
  if v_adr is not null and length(v_adr) > 300 then raise exception '%adresse', g; end if;
  if v_plaque is not null and v_plaque !~ '^[A-Z]{2}-[0-9]{3}-[A-Z]{2}$' then raise exception '%immatriculation (format AA-123-AA)', g; end if;
  if v_vin is not null and v_vin !~ '^[A-HJ-NPR-Z0-9]{17}$' then raise exception '%VIN (17 caractères, sans I, O ni Q)', g; end if;
  if v_ass is not null and length(v_ass) > 120 then raise exception '%assureur', g; end if;
  if v_contrat is not null and length(v_contrat) > 60 then raise exception '%numéro de contrat', g; end if;
  if v_date_txt is not null then
    if v_date_txt !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Entrez une date valide.'; end if;
    begin v_date := v_date_txt::date; exception when others then raise exception 'Entrez une date valide.'; end;
    if v_date > today then raise exception 'La date ne peut pas être dans le futur.'; end if;
    if v_date < today - interval '2 years' then raise exception 'Vérifiez la date.'; end if;
  end if;
  -- Étape 85 : « Avez-vous déjà déclaré le sinistre à votre assurance ? » ; oui → date donnée ; non → le jour même (envoyé par le portail)
  if v_decl_txt is not null then
    if v_decl_txt !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Entrez une date de déclaration valide.'; end if;
    begin v_decl := v_decl_txt::date; exception when others then raise exception 'Entrez une date de déclaration valide.'; end;
    if v_decl > today then raise exception 'La date de déclaration ne peut pas être dans le futur.'; end if;
    select coalesce(v_date, d.date_sinistre) into v_sin from public.dossiers d where d.id = p_dossier;
    if v_sin is not null and v_decl < v_sin then raise exception 'La déclaration ne peut pas précéder le sinistre.'; end if;
    if v_decl < today - interval '2 years' then raise exception 'Vérifiez la date de déclaration.'; end if;
  end if;

  if v_nom is not null then champs := array_append(champs, 'nom'); end if;
  if v_prenom is not null then champs := array_append(champs, 'prenom'); end if;
  if v_email is not null then champs := array_append(champs, 'email'); end if;
  if v_tel is not null then champs := array_append(champs, 'telephone'); end if;
  if v_adr is not null then champs := array_append(champs, 'adresse'); end if;
  if v_plaque is not null then champs := array_append(champs, 'immatriculation'); end if;
  if v_vin is not null then champs := array_append(champs, 'vin'); end if;
  if v_ass is not null then champs := array_append(champs, 'assureur'); end if;
  if v_contrat is not null then champs := array_append(champs, 'n_contrat'); end if;
  if v_date is not null then champs := array_append(champs, 'date_sinistre'); end if;
  if v_decl is not null then champs := array_append(champs, 'date_declaration'); end if;
  if array_length(champs, 1) is null then return; end if;

  update public.dossiers set client_nom = coalesce(v_nom, client_nom), client_prenom = coalesce(v_prenom, client_prenom),
         client_email = coalesce(v_email, client_email), client_telephone = coalesce(v_tel, client_telephone),
         client_adresse = coalesce(v_adr, client_adresse), plaque = coalesce(v_plaque, plaque), vin = coalesce(v_vin, vin),
         assureur = coalesce(v_ass, assureur), n_contrat = coalesce(v_contrat, n_contrat), date_sinistre = coalesce(v_date, date_sinistre),
         date_declaration = coalesce(v_decl, date_declaration)
   where id = p_dossier;
  insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, null, 'saisie_client', jsonb_build_object('champs', to_jsonb(champs)));
end $$;

create or replace function public.portal_state(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare d public.dossiers;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found then return null; end if;
  return jsonb_build_object(
    'form', jsonb_build_object('assureur', d.assureur, 'date_sinistre', d.date_sinistre, 'date_declaration', d.date_declaration, 'vitrage', d.vitrage),
    'renseigne', jsonb_build_object('nom', coalesce(btrim(d.client_nom), '') <> '', 'adresse', coalesce(btrim(d.client_adresse), '') <> '',
      'immatriculation', coalesce(d.plaque, '') <> '', 'n_contrat', coalesce(btrim(d.n_contrat), '') <> ''),
    'numero', d.numero,
    'declared_at', d.client_declared_at,
    'completude', public.portal_completude(p_dossier));
end $$;

revoke all on function public.portal_save_form(uuid, jsonb), public.portal_state(uuid) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_save_form(uuid, jsonb), public.portal_state(uuid) to service_role; end if; end $$;


-- ===== 86_rappels_appels_messagerie.sql =====
-- Étape 86 (24/11/2026), demandes du propriétaire :
--  1. RAPPELS : depuis le CRM ou le lien /saisie, un jour et une heure en deux touches ; le client reçoit tout de suite un e-mail de
--     confirmation, puis un e-mail 15 minutes avant ; le bureau est prévenu au même moment dans la web app des dossiers.
--     Une tâche planifiée (pg_cron + pg_net, chaque minute) appelle la fonction Edge « rappels ».
--  2. APPELS DANS LA MESSAGERIE : chaque appel Ringover terminé avec le numéro d'un client arrive dans la messagerie de son dossier,
--     avec l'enregistrement à écouter (colonne audio). Écrit par la fonction « ringover » (clé de service), jamais par un navigateur.
--  3. RELANCES : carte grise et attestation reçues, seules les photos manquent → le client n'est plus relancé ; le bureau est prévenu
--     (canal « bureau » dans l'historique des relances, alerte « photos » dans la web app).
-- Rejouable. Après 84_ringover.sql et 85_date_declaration_portail.sql.

-- ===== Alertes de la web app : nouveaux types =====
alter table public.saisie_alertes drop constraint if exists saisie_alertes_type_check;
alter table public.saisie_alertes add constraint saisie_alertes_type_check check (type in ('message', 'piece', 'declaration', 'relance', 'rappel', 'photos', 'appel', 'etape'));

-- ===== Relances : le canal « bureau » (client non relancé, bureau prévenu) =====
create or replace function public.lien_relance_resultat(p_token uuid, p_ok boolean, p_canaux text default null) returns void
language plpgsql security definer set search_path = public as
$$ declare r public.lien_relances;
begin
  select * into r from public.lien_relances where token_id = p_token order by tente_le desc limit 1;
  if p_ok then
    update public.lien_relances set canaux = case when p_canaux in ('email+sms', 'bureau') then p_canaux else 'email' end where id = r.id;
    if r.precedent_token_id is not null and p_canaux is distinct from 'bureau' then
      update public.client_tokens set sent_at = now(), sent_channel = case when p_canaux = 'email+sms' then 'email+sms' else 'email' end where id = p_token;
    end if;
  else
    update public.lien_relances set canaux = 'echec' where id = r.id;
    if r.precedent_token_id is not null then
      update public.client_tokens set revoked_at = now() where id = p_token and revoked_at is null;
      update public.client_tokens t set revoked_at = null
       where t.id = r.precedent_token_id and t.revoked_at = r.tente_le and t.revoked_by is null and t.expires_at > now()
         and not exists (select 1 from public.client_tokens x where x.dossier_id = t.dossier_id and x.kind = 'portail' and x.revoked_at is null);
    end if;
  end if;
end $$;
revoke all on function public.lien_relance_resultat(uuid, boolean, text) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.lien_relance_resultat(uuid, boolean, text) to service_role; end if; end $$;

-- ===== Messagerie : appels Ringover =====
alter table public.dossier_messages add column if not exists audio text check (audio is null or audio ~ '^https://cdn(-eu|-us)?\.ringover\.com/');
alter table public.dossier_messages add column if not exists appel_id text;
create unique index if not exists dossier_messages_appel on public.dossier_messages (appel_id) where appel_id is not null;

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
  new.author_id := auth.uid(); new.audio := null; new.appel_id := null;
  select coalesce(nullif(btrim(p.nom), ''), 'Équipe'), p.role into new.author_nom, new.author_role from public.profiles p where p.id = auth.uid();
  return new;
end $$;

-- Un appel → un message (créé une fois, puis complété quand l'enregistrement arrive). Renvoie true si le message est nouveau.
create or replace function public.ringover_appel_message(p_dossier uuid, p_appel text, p_le timestamptz, p_body text, p_audio text) returns boolean
language plpgsql security definer set search_path = public as
$$ declare n integer;
begin
  if p_appel is null or length(p_appel) > 80 then raise exception 'appel invalide'; end if;
  if p_audio is not null and p_audio !~ '^https://cdn(-eu|-us)?\.ringover\.com/' then p_audio := null; end if;
  update public.dossier_messages set body = left(p_body, 2000), audio = coalesce(p_audio, audio) where appel_id = p_appel;
  get diagnostics n = row_count;
  if n > 0 then return false; end if;
  perform set_config('app.ringover_message', '1', true);
  perform set_config('app.ringover_le', coalesce(p_le, now())::text, true);
  insert into public.dossier_messages (dossier_id, body, audio, appel_id) values (p_dossier, left(p_body, 2000), p_audio, p_appel)
  on conflict (appel_id) where appel_id is not null do nothing;
  get diagnostics n = row_count;
  perform set_config('app.ringover_message', '', true);
  return n > 0;
end $$;
revoke all on function public.ringover_appel_message(uuid, text, timestamptz, text, text) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.ringover_appel_message(uuid, text, timestamptz, text, text) to service_role; end if; end $$;

-- Numéro au format Ringover (33612345678) : chiffres seuls, 0X… → 33X…, 00… → …
create or replace function public.tel_e164(p text) returns text language sql immutable as
$$ select case when d ~ '^0[1-9]\d{8}$' then '33' || substr(d, 2) when d ~ '^00' then substr(d, 3) else d end
     from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x $$;
create index if not exists dossiers_tel_e164 on public.dossiers (public.tel_e164(client_telephone)) where purged_at is null;

-- Le dossier le plus récent de chaque numéro appelé (les appels arrivent dans ce dossier)
create or replace function public.ringover_dossiers_par_numeros(p_numeros text[]) returns table (numero text, dossier_id uuid)
language sql stable security definer set search_path = public as
$$ select distinct on (public.tel_e164(d.client_telephone)) public.tel_e164(d.client_telephone), d.id
     from public.dossiers d
    where d.purged_at is null and public.tel_e164(d.client_telephone) = any (p_numeros)
    order by public.tel_e164(d.client_telephone), d.created_at desc $$;
revoke all on function public.ringover_dossiers_par_numeros(text[]) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.ringover_dossiers_par_numeros(text[]) to service_role; end if; end $$;

-- ===== Rappels =====
create table if not exists public.rappels (
  id uuid primary key default gen_random_uuid(),
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  quand timestamptz not null,
  source text not null check (source in ('crm', 'saisie')),
  cree_par uuid,
  cree_par_nom text check (cree_par_nom is null or length(cree_par_nom) <= 120),
  confirmation_envoyee_at timestamptz,
  confirmation_canal text check (confirmation_canal is null or confirmation_canal in ('email', 'echec')),
  rappel_envoye_at timestamptz,
  bureau_prevenu_at timestamptz,
  annule_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists rappels_dossier on public.rappels (dossier_id, quand desc);
create index if not exists rappels_a_venir on public.rappels (quand) where annule_at is null and (rappel_envoye_at is null or bureau_prevenu_at is null);
alter table public.rappels enable row level security;
revoke all on public.rappels from anon, authenticated;
grant select on public.rappels to authenticated;
drop policy if exists rappels_select on public.rappels;
create policy rappels_select on public.rappels for select to authenticated using (public.is_staff());

-- À traiter maintenant : 15 minutes avant (et jusqu'à 30 minutes après, si la tâche a pris du retard)
create or replace function public.rappels_dus() returns table (id uuid, dossier_id uuid, quand timestamptz, client_du boolean, bureau_du boolean,
  prenom text, email text, telephone text, numero text)
language sql stable security definer set search_path = public as
$$ select r.id, r.dossier_id, r.quand, r.rappel_envoye_at is null, r.bureau_prevenu_at is null,
          d.client_prenom::text, d.client_email::text, d.client_telephone::text, d.numero::text
     from public.rappels r join public.dossiers d on d.id = r.dossier_id
    where r.annule_at is null and (r.rappel_envoye_at is null or r.bureau_prevenu_at is null)
      and r.quand <= now() + interval '15 minutes' and r.quand > now() - interval '30 minutes' and d.purged_at is null
    order by r.quand limit 50 $$;
revoke all on function public.rappels_dus() from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.rappels_dus() to service_role; end if; end $$;

-- Prochain rappel à venir de chaque dossier (liste des dossiers du CRM)
create or replace function public.rappels_a_venir() returns table (dossier_id uuid, quand timestamptz)
language sql stable security invoker set search_path = public as
$$ select distinct on (r.dossier_id) r.dossier_id, r.quand from public.rappels r
    where r.annule_at is null and r.quand > now() - interval '30 minutes' order by r.dossier_id, r.quand $$;
grant execute on function public.rappels_a_venir() to authenticated;

-- Secret de la tâche planifiée (lu par la clé de service seulement)
create table if not exists public.rappels_reglage (
  id boolean primary key default true check (id),
  secret text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
insert into public.rappels_reglage (id) values (true) on conflict (id) do nothing;
alter table public.rappels_reglage enable row level security;
revoke all on public.rappels_reglage from anon, authenticated;

do $$ begin
  create extension if not exists pg_cron; create extension if not exists pg_net;
exception when others then raise notice 'pg_cron / pg_net indisponibles ici (%)', sqlerrm; end $$;

create or replace function public.unschedule_rappels() returns void
language plpgsql security definer set search_path = public as
$$ begin perform cron.unschedule(jobid) from cron.job where jobname = 'rappels-clients';
exception when undefined_table or invalid_schema_name then null; end $$;

create or replace function public.schedule_rappels(p_url text) returns text
language plpgsql security definer set search_path = public as
$$ declare cmd text;
begin
  if p_url !~ '^https://[a-z0-9.-]+/functions/v1/rappels$' then raise exception 'URL de la fonction rappels invalide'; end if;
  cmd := format('select net.http_post(url := %L, headers := jsonb_build_object(''Content-Type'', ''application/json'', ''x-rappels-secret'', (select secret from public.rappels_reglage where id)), body := ''{"action":"tick"}''::jsonb, timeout_milliseconds := 30000)', p_url);
  perform public.unschedule_rappels();
  perform cron.schedule('rappels-clients', '* * * * *', cmd);
  return 'rappels-clients : chaque minute';
exception when undefined_table or undefined_function or invalid_schema_name then
  raise exception 'pg_cron / pg_net indisponibles : impossible de planifier (%)', sqlerrm;
end $$;
revoke all on function public.schedule_rappels(text), public.unschedule_rappels() from public, anon, authenticated;


-- ===== 87_ringover_leads_contacts.sql =====
-- Étape 87 (24/11/2026) : tout le carnet du CRM chez Ringover (demande du propriétaire), pas seulement les clients des dossiers :
--   • les prospects (leads) qui ont un téléphone et pas encore de dossier (ceux qui ont un dossier sont déjà envoyés par l'étape 84) ;
--   • la table contacts (techniciens, calibreurs, partenaires, apporteurs d'affaires).
-- Même fonction Edge « ringover », même tâche planifiée : après les dossiers, il traite ces fiches dans la limite du lot par minute.
-- Rejouable. Après 84_ringover.sql.

create table if not exists public.ringover_contacts_crm (
  source text not null check (source in ('lead', 'contact')),
  ref_id uuid not null,
  contact_id bigint,
  numero text,
  essais integer not null default 0,
  erreur text,
  updated_at timestamptz not null default now(),
  primary key (source, ref_id)
);
alter table public.ringover_contacts_crm enable row level security;
revoke all on public.ringover_contacts_crm from anon, authenticated;

create or replace function public.ringover_crm_a_synchroniser(p_limit integer default 8)
returns table (source text, id uuid, prenom text, nom text, societe text, telephone text)
language sql stable security definer set search_path = public as
$$ with fiches as (
     select 'lead'::text as source, l.id, l.contact_prenom::text as prenom, l.contact_nom::text as nom,
            ('Prospect' || coalesce(' · ' || nullif(btrim(l.societe), ''), ''))::text as societe, l.telephone::text as telephone, l.created_at
       from public.leads l
      where l.dossier_id is null and coalesce(btrim(l.telephone), '') <> ''
     union all
     select 'contact', c.id, c.prenom::text, c.nom::text,
            (coalesce(c.type, 'Contact') || coalesce(' · ' || nullif(btrim(c.entreprise), ''), ''))::text, c.telephone::text, c.created_at
       from public.contacts c
      where coalesce(btrim(c.telephone), '') <> '')
   select f.source, f.id, f.prenom, f.nom, f.societe, f.telephone
     from fiches f
     left join public.ringover_contacts_crm r on r.source = f.source and r.ref_id = f.id
    where r.ref_id is null
       or (r.contact_id is null and r.essais < 5 and r.updated_at < now() - interval '10 minutes')
       or r.numero is distinct from regexp_replace(f.telephone, '\D', '', 'g')
    order by f.created_at desc
    limit greatest(1, least(coalesce(p_limit, 8), 50)) $$;

create or replace function public.ringover_crm_noter(p_source text, p_id uuid, p_contact bigint, p_telephone text, p_erreur text default null, p_definitif boolean default false)
returns void language sql security definer set search_path = public as
$$ insert into public.ringover_contacts_crm (source, ref_id, contact_id, numero, essais, erreur, updated_at)
   values (p_source, p_id, p_contact, regexp_replace(coalesce(p_telephone, ''), '\D', '', 'g'), case when p_contact is not null then 0 when p_definitif then 99 else 1 end, left(p_erreur, 200), now())
   on conflict (source, ref_id) do update set
     contact_id = excluded.contact_id,
     essais = case when excluded.contact_id is not null then 0 when p_definitif then 99
                   when public.ringover_contacts_crm.numero is distinct from excluded.numero then 1 else public.ringover_contacts_crm.essais + 1 end,
     numero = excluded.numero, erreur = excluded.erreur, updated_at = now() $$;

revoke all on function public.ringover_crm_a_synchroniser(integer), public.ringover_crm_noter(text, uuid, bigint, text, text, boolean) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.ringover_crm_a_synchroniser(integer), public.ringover_crm_noter(text, uuid, bigint, text, text, boolean) to service_role; end if; end $$;


-- ===== 88_lieu_sinistre.sql =====
-- Étape 88 (24/11/2026) : lieu du sinistre (ville ou code postal, autocomplétion des communes), demandé dans l'app des dossiers (/saisie)
-- juste après la déclaration à l'assurance, et modifiable dans le CRM. Rejouable.
alter table public.dossiers add column if not exists lieu_sinistre text check (lieu_sinistre is null or length(lieu_sinistre) <= 120);
alter table public.dossiers add column if not exists lieu_sinistre_insee text check (lieu_sinistre_insee is null or lieu_sinistre_insee ~ '^\d[\dAB]\d{3}$');


-- ===== 89_etape_bureau_pieces.sql =====
-- Étape 89 (24/11/2026) : nouvelle règle du suivi du bureau (demande du propriétaire), automatique jusqu'à « Attente vérif » seulement :
--   • rien reçu (ni pièce ni photo)                       → Nouveau
--   • quelque chose, mais pas carte grise ET attestation   → Attente documents (« manque doc »)
--   • carte grise ET attestation d'assurance reçues        → Attente vérif (vérification par le propriétaire), photos ou non
-- Après « Attente vérif » (Réseauglass, acceptation, signature, intervention) : à la main uniquement, jamais touché ici.
-- L'envoi du lien ne fait plus passer à « Attente documents ». Pièces du client OU ajoutées par le bureau. Rejouable. Après 83.

create or replace function public.etape_bureau_calculee(p_dossier uuid) returns text
language sql stable security definer set search_path = public as
$$ with p as (
     select
       exists (select 1 from public.photos x where x.dossier_id = p_dossier and x.origine = 'client' and x.step_key = 'cl_carte_grise')
         or exists (select 1 from public.dossier_documents x where x.dossier_id = p_dossier and x.kind = 'carte_grise_client') as cg,
       exists (select 1 from public.photos x where x.dossier_id = p_dossier and x.origine = 'client' and x.step_key = 'cl_memo_assurance')
         or exists (select 1 from public.dossier_documents x where x.dossier_id = p_dossier and x.kind = 'attestation_client') as att,
       exists (select 1 from public.photos x where x.dossier_id = p_dossier and x.origine = 'client')
         or exists (select 1 from public.dossier_documents x where x.dossier_id = p_dossier and x.kind in ('carte_grise_client', 'attestation_client')) as quelque_chose)
   select case when cg and att then 'attente_verif' when quelque_chose then 'attente_documents' else 'nouveau' end from p $$;
revoke all on function public.etape_bureau_calculee(uuid) from public, anon, authenticated;

-- Appelée à chaque pièce ou photo reçue : n'agit que sur Nouveau et Attente documents, et ne fait jamais reculer.
create or replace function public.etape_bureau_auto(p_dossier uuid) returns void
language plpgsql security definer set search_path = public as
$$ declare e text; cible text;
begin
  select etape_bureau into e from public.dossiers where id = p_dossier;
  if e is null or e not in ('nouveau', 'attente_documents') then return; end if;
  cible := public.etape_bureau_calculee(p_dossier);
  if cible = 'attente_verif' or (cible = 'attente_documents' and e = 'nouveau') then
    update public.dossiers set etape_bureau = cible where id = p_dossier;
  end if;
end $$;
revoke all on function public.etape_bureau_auto(uuid) from public, anon, authenticated;

-- L'envoi du lien ne compte plus
drop trigger if exists etape_bureau_lien on public.client_tokens;

-- Rattrapage, une fois, avec la nouvelle règle (Nouveau et Attente documents seulement ; un « Attente documents » sans aucune pièce redevient Nouveau)
update public.dossiers d set etape_bureau = public.etape_bureau_calculee(d.id)
 where d.purged_at is null and d.etape_bureau in ('nouveau', 'attente_documents')
   and d.etape_bureau is distinct from public.etape_bureau_calculee(d.id);


-- ===== 90_notif_changement_etape.sql =====
-- Étape 90 (24/11/2026) : notification dans l'app des dossiers (/saisie) à CHAQUE changement d'étape du bureau ou de statut d'un dossier
-- (demande du propriétaire). Un déclencheur garde le changement dans une file et prévient tout de suite la fonction « rappels »
-- (pg_net, sans attendre) ; la tâche planifiée de chaque minute rattrape ce qui n'aurait pas pu partir. Rejouable. Après 86 et 89.

alter table public.saisie_alertes drop constraint if exists saisie_alertes_type_check;
alter table public.saisie_alertes add constraint saisie_alertes_type_check check (type in ('message', 'piece', 'declaration', 'relance', 'rappel', 'photos', 'appel', 'etape'));

create table if not exists public.dossier_changements (
  id bigint generated always as identity primary key,
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  quoi text not null check (quoi in ('etape', 'statut')),
  avant text,
  apres text,
  created_at timestamptz not null default now(),
  traite_at timestamptz
);
create index if not exists dossier_changements_a_traiter on public.dossier_changements (id) where traite_at is null;
alter table public.dossier_changements enable row level security;
revoke all on public.dossier_changements from anon, authenticated;

-- Adresse de la fonction « rappels », gardée par schedule_rappels (déjà planifiée : complétée ci-dessous)
alter table public.rappels_reglage add column if not exists url text;
update public.rappels_reglage set url = 'https://gbzzhhdoxynjwwpxzvff.supabase.co/functions/v1/rappels' where id and url is null
  and exists (select 1 from pg_roles where rolname = 'service_role');

create or replace function public.dossier_changement_noter() returns trigger
language plpgsql security definer set search_path = public as
$$ declare r public.rappels_reglage; n integer := 0;
begin
  if new.etape_bureau is distinct from old.etape_bureau then
    insert into public.dossier_changements (dossier_id, quoi, avant, apres) values (new.id, 'etape', old.etape_bureau, new.etape_bureau); n := n + 1;
  end if;
  if new.statut is distinct from old.statut then
    insert into public.dossier_changements (dossier_id, quoi, avant, apres) values (new.id, 'statut', old.statut, new.statut); n := n + 1;
  end if;
  if n > 0 then
    begin
      select * into r from public.rappels_reglage where id;
      if r.url is not null then
        perform net.http_post(url := r.url, headers := jsonb_build_object('Content-Type', 'application/json', 'x-rappels-secret', r.secret),
          body := '{"action":"changements"}'::jsonb, timeout_milliseconds := 15000);
      end if;
    exception when others then null;   -- jamais bloquant : la tâche de chaque minute rattrape
    end;
  end if;
  return new;
end $$;
revoke all on function public.dossier_changement_noter() from public, anon, authenticated;
drop trigger if exists dossier_changement on public.dossiers;
create trigger dossier_changement after update of etape_bureau, statut on public.dossiers for each row execute function public.dossier_changement_noter();

-- Prend (une seule fois) les changements à notifier : jamais deux notifications pour le même changement
create or replace function public.dossier_changements_prendre(p_limit integer default 50) returns table (id bigint, dossier_id uuid, quoi text, avant text, apres text, created_at timestamptz)
language sql security definer set search_path = public as
$$ update public.dossier_changements c set traite_at = now()
    where c.id in (select x.id from public.dossier_changements x where x.traite_at is null and x.created_at > now() - interval '1 day' order by x.id limit greatest(1, least(p_limit, 200)) for update skip locked)
   returning c.id, c.dossier_id, c.quoi, c.avant, c.apres, c.created_at $$;
revoke all on function public.dossier_changements_prendre(integer) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.dossier_changements_prendre(integer) to service_role; end if; end $$;

-- schedule_rappels garde aussi l'adresse (pour le déclencheur)
create or replace function public.schedule_rappels(p_url text) returns text
language plpgsql security definer set search_path = public as
$$ declare cmd text;
begin
  if p_url !~ '^https://[a-z0-9.-]+/functions/v1/rappels$' then raise exception 'URL de la fonction rappels invalide'; end if;
  update public.rappels_reglage set url = p_url where id;
  cmd := format('select net.http_post(url := %L, headers := jsonb_build_object(''Content-Type'', ''application/json'', ''x-rappels-secret'', (select secret from public.rappels_reglage where id)), body := ''{"action":"tick"}''::jsonb, timeout_milliseconds := 30000)', p_url);
  perform public.unschedule_rappels();
  perform cron.schedule('rappels-clients', '* * * * *', cmd);
  return 'rappels-clients : chaque minute';
exception when undefined_table or undefined_function or invalid_schema_name then
  raise exception 'pg_cron / pg_net indisponibles : impossible de planifier (%)', sqlerrm;
end $$;
revoke all on function public.schedule_rappels(text) from public, anon, authenticated;


-- ===== 91_notif_tout.sql =====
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


-- ===== 92_app_technicien.sql =====
-- Étape 92 (25/11/2026) : web app du TECHNICIEN, demande du propriétaire.
--  Un lien par technicien (contacts « Technicien » ou « Partenaire technicien ») : le technicien et sa secrétaire ouvrent le même lien,
--  entrent un code à 4 chiffres, et voient les interventions que le bureau leur a envoyées.
--   1. Le bureau envoie le client au technicien depuis le CRM → notification « Nouvelle intervention ».
--   2. Le technicien (ou sa secrétaire) propose AU MOINS 3 créneaux → le bureau est prévenu dans l'app des dossiers.
--   3. Le bureau valide un créneau avec le client → date et heure d'intervention posées, statut « Planifié », technicien prévenu.
--   4. Le jour J : 3 photos pour l'expert de l'assurance (avant, pendant pare-brise déposé, après). Le statut avance tout seul :
--      Avant pose → Pendant pose → Posé.
-- Tout passe par la fonction Edge « technicien » (clé de service) ; le CRM lit créneaux et photos (personnel seulement).
-- Rejouable. Après 91_notif_tout.sql.

-- ===== Accès : un lien (jeton) et un code par technicien ; seules les empreintes sont gardées =====
create table if not exists public.tech_acces (
  contact_id uuid primary key references public.contacts(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  token_chiffre text,            -- le lien, chiffré (clés DOC_ENCRYPTION_KEYS) : pour le remettre dans les notifications
  cree_at timestamptz not null default now(),
  envoye_at timestamptz,
  ouvert_at timestamptz
);
alter table public.tech_acces enable row level security;
revoke all on public.tech_acces from anon, authenticated;

-- ===== Le dossier envoyé à un technicien par son lien =====
alter table public.dossiers add column if not exists tech_contact_id uuid references public.contacts(id) on delete set null;
alter table public.dossiers add column if not exists tech_envoye_at timestamptz;
create index if not exists dossiers_tech_contact on public.dossiers (tech_contact_id) where tech_contact_id is not null;

-- ===== Créneaux proposés par le technicien =====
create table if not exists public.tech_creneaux (
  id uuid primary key default gen_random_uuid(),
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  debut timestamptz not null,
  propose_at timestamptz not null default now(),
  choisi_at timestamptz,
  annule_at timestamptz
);
create index if not exists tech_creneaux_dossier on public.tech_creneaux (dossier_id, debut);
alter table public.tech_creneaux enable row level security;
revoke all on public.tech_creneaux from anon, authenticated;
grant select on public.tech_creneaux to authenticated;
drop policy if exists tech_creneaux_select on public.tech_creneaux;
create policy tech_creneaux_select on public.tech_creneaux for select to authenticated using (public.is_staff());

-- ===== Photos du technicien pour l'expert (bucket « photos », chemin <dossier>/tech/<id>.jpg) =====
create table if not exists public.tech_photos (
  id uuid primary key default gen_random_uuid(),
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  phase text not null check (phase in ('avant', 'pendant', 'apres')),
  path text not null,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  taille integer not null check (taille > 0),
  created_at timestamptz not null default now()
);
create index if not exists tech_photos_dossier on public.tech_photos (dossier_id, phase, created_at desc);
alter table public.tech_photos enable row level security;
revoke all on public.tech_photos from anon, authenticated;
grant select on public.tech_photos to authenticated;
drop policy if exists tech_photos_select on public.tech_photos;
create policy tech_photos_select on public.tech_photos for select to authenticated using (public.is_staff());

-- ===== Notifications des téléphones des techniciens =====
create table if not exists public.tech_push (
  endpoint text primary key check (length(endpoint) <= 1000),
  contact_id uuid not null references public.contacts(id) on delete cascade,
  p256dh text not null, auth text not null,
  created_at timestamptz not null default now()
);
create index if not exists tech_push_contact on public.tech_push (contact_id);
alter table public.tech_push enable row level security;
revoke all on public.tech_push from anon, authenticated;

-- ===== Statut qui avance tout seul (jamais en arrière ; « Planifié » et au-delà exigent la plaque, sinon rien ne bouge) =====
create or replace function public.tech_avancer(p_dossier uuid, p_statut text) returns text
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers; ci int; ti int;
begin
  select * into d from public.dossiers where id = p_dossier for update;
  if not found then return null; end if;
  ci := public.statut_ordre(d.statut); ti := public.statut_ordre(p_statut);
  if ci is null or ti is null or ti <= ci then return d.statut; end if;
  if ti >= 50 and d.plaque is null then return d.statut; end if;
  perform set_config('app.status_action', 'avance', true);
  perform set_config('app.status_motif', '', true);
  update public.dossiers set statut = p_statut where id = p_dossier;
  perform set_config('app.status_action', '', true);
  return p_statut;
end $$;
revoke all on function public.tech_avancer(uuid, text) from public, anon, authenticated;

-- ===== Le bureau valide un créneau : date et heure d'intervention (heure de Paris), autres créneaux écartés, statut « Planifié » =====
create or replace function public.tech_creneau_valider(p_creneau uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare c public.tech_creneaux; loc timestamp; st text;
begin
  select * into c from public.tech_creneaux where id = p_creneau and annule_at is null for update;
  if not found then raise exception 'Créneau introuvable'; end if;
  update public.tech_creneaux set choisi_at = case when id = c.id then now() else null end,
                                  annule_at = case when id = c.id then null else coalesce(annule_at, now()) end
   where dossier_id = c.dossier_id and (annule_at is null or id = c.id);
  loc := c.debut at time zone 'Europe/Paris';
  update public.dossiers set date_intervention = loc::date, heure_intervention = loc::time where id = c.dossier_id;
  st := public.tech_avancer(c.dossier_id, 'Planifié');
  insert into public.audit_log (dossier_id, user_id, action, details)
  values (c.dossier_id, auth.uid(), 'tech_creneau_valide', jsonb_build_object('debut', c.debut));
  return jsonb_build_object('dossier', c.dossier_id, 'contact', c.contact_id, 'debut', c.debut, 'statut', st);
end $$;
revoke all on function public.tech_creneau_valider(uuid) from public, anon, authenticated;

-- ===== Événements pour l'app des dossiers : créneaux proposés, créneau validé, photos du technicien =====
alter table public.dossier_changements drop constraint if exists dossier_changements_quoi_check;
alter table public.dossier_changements add constraint dossier_changements_quoi_check check (quoi in
  ('etape', 'statut', 'creation', 'rdv', 'technicien', 'declaration', 'photo', 'document', 'message', 'appel', 'lien_envoye', 'lien_ouvert', 'whatsapp', 'rappel',
   'creneaux', 'photo_tech', 'tech_envoye'));
alter table public.saisie_alertes drop constraint if exists saisie_alertes_type_check;
alter table public.saisie_alertes add constraint saisie_alertes_type_check check (type in ('message', 'piece', 'declaration', 'relance', 'rappel', 'photos', 'appel', 'etape', 'technicien'));

do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.tech_avancer(uuid, text) to service_role;
  grant execute on function public.tech_creneau_valider(uuid) to service_role;
end if; end $$;


-- ===== 93_tech_redemande_temps_reel.sql =====
-- Étape 93 (25/11/2026) : app du technicien, suite.
--  1. Le bureau peut redemander d'autres dates quand aucune ne convient au client : ses dates sont écartées, le technicien est
--     prévenu (notification, sinon SMS) et voit le message du bureau (dossiers.tech_demande, effacé dès qu'il propose de nouvelles dates).
--  2. Temps réel : le tableau de bord et la fiche du dossier se mettent à jour seuls quand le technicien propose des dates ou envoie une photo.
-- Rejouable. Après 92_app_technicien.sql.
alter table public.dossiers add column if not exists tech_demande text check (tech_demande is null or length(tech_demande) <= 300);

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'tech_creneaux') then
    alter publication supabase_realtime add table public.tech_creneaux;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'tech_photos') then
    alter publication supabase_realtime add table public.tech_photos;
  end if;
end $$;


-- ===== 94_tech_plaque_messagerie.sql =====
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


-- ===== 95_app_calibreur.sql =====
-- Étape 95 (25/11/2026) : app du CALIBREUR, sur le modèle de l'app du technicien (même lien + code, mêmes notifications :
-- tech_acces et tech_push servent pour tout contact de l'équipe terrain).
--  • Un lien par ENTREPRISE de calibrage (contact « Calibreur ») : tous ses employés ouvrent le même lien.
--  • Le bureau envoie un dossier à l'entreprise → tous ses téléphones sont prévenus (notification + e-mail de l'entreprise).
--  • Le premier qui touche « Je la prends » l'a (son prénom, demandé une fois sur son téléphone) ; les autres voient « Prise par … ».
--  • Il dépose le rapport de calibrage (PDF) → rangé dans les documents du dossier (rapport_calibrage).
--  • 15 min après l'heure prévue sans rapport : e-mail « répondez en joignant le PDF » ; 2 h sans preneur : alerte au bureau.
-- Rejouable. Après 94_tech_plaque_messagerie.sql.
create table if not exists public.cal_missions (
  id uuid primary key default gen_random_uuid(),
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  contact_id uuid not null references public.contacts(id) on delete cascade,
  envoye_at timestamptz not null default now(),
  prevu_at timestamptz,                -- date et heure prévues (celles de l'intervention, au moment de l'envoi)
  pris_par text check (pris_par is null or length(pris_par) <= 60),
  pris_at timestamptz,
  rapport_doc_id uuid references public.dossier_documents(id) on delete set null,
  rapport_at timestamptz,
  rappel_at timestamptz,               -- e-mail « rapport de calibrage » envoyé
  alerte_at timestamptz,               -- alerte « personne ne l'a prise » envoyée au bureau
  annule_at timestamptz
);
create unique index if not exists cal_missions_active on public.cal_missions (dossier_id) where annule_at is null;
create index if not exists cal_missions_contact on public.cal_missions (contact_id) where annule_at is null;
alter table public.cal_missions enable row level security;
revoke all on public.cal_missions from anon, authenticated;
grant select on public.cal_missions to authenticated;
drop policy if exists cal_missions_select on public.cal_missions;
create policy cal_missions_select on public.cal_missions for select to authenticated using (public.is_staff());

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'cal_missions') then
    alter publication supabase_realtime add table public.cal_missions;
  end if;
end $$;

-- Événements pour le bureau : calibrage pris / rendu
alter table public.dossier_changements drop constraint if exists dossier_changements_quoi_check;
alter table public.dossier_changements add constraint dossier_changements_quoi_check check (quoi in
  ('etape', 'statut', 'creation', 'rdv', 'technicien', 'declaration', 'photo', 'document', 'message', 'appel', 'lien_envoye', 'lien_ouvert', 'whatsapp', 'rappel',
   'creneaux', 'photo_tech', 'tech_envoye', 'calibrage'));


-- ===== 96_dossiers_a_completer_ia.sql =====
-- Étape 96 (25/11/2026) : tableau de bord, bloc « Dossiers à compléter » (remplace « À surveiller ») + analyse IA interne.
--  • dossiers_a_completer() : dossiers en cours où il manque quelque chose (carte grise et attestation d'abord), pour le personnel.
--  • dossier_analyses : dernière analyse IA d'un dossier (fonction « analyse-dossier », OpenAI gpt-5-mini), gardée pour ne pas
--    repayer tant que rien n'a changé. Rien n'est jamais envoyé au client.
-- Rejouable. Après 95_app_calibreur.sql.
create or replace function public.dossiers_a_completer() returns table (
  dossier_id uuid, numero text, client text, telephone text, statut text, etape_bureau text, manquants text[], lien_envoye boolean, jours int, created_at timestamptz)
language plpgsql stable security definer set search_path = public as
$$ begin
  if not public.is_staff() then raise exception 'Accès refusé'; end if;
  return query
  select d.id, d.numero, nullif(btrim(coalesce(d.client_prenom, '') || ' ' || coalesce(d.client_nom, '')), ''), d.client_telephone, d.statut, d.etape_bureau,
         public.lien_relance_manquants(d.id),
         exists (select 1 from public.client_tokens k where k.dossier_id = d.id and k.kind = 'portail' and k.sent_at is not null),
         floor(extract(epoch from now() - d.created_at) / 86400)::int, d.created_at
    from public.dossiers d
   where d.purged_at is null and d.statut in ('Nouveau', 'Infos client reçues', 'Planifié')
     and (cardinality(public.lien_relance_manquants(d.id)) > 0
          or not exists (select 1 from public.client_tokens k where k.dossier_id = d.id and k.kind = 'portail' and k.sent_at is not null))
   order by d.created_at desc
   limit 200;
end $$;
revoke all on function public.dossiers_a_completer() from public, anon;
grant execute on function public.dossiers_a_completer() to authenticated;

create table if not exists public.dossier_analyses (
  dossier_id uuid primary key references public.dossiers(id) on delete cascade,
  empreinte text not null,
  resultat jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.dossier_analyses enable row level security;
revoke all on public.dossier_analyses from anon, authenticated;
grant select on public.dossier_analyses to authenticated;
drop policy if exists dossier_analyses_select on public.dossier_analyses;
create policy dossier_analyses_select on public.dossier_analyses for select to authenticated using (public.is_staff());


-- ===== 97_marge_stats.sql =====
-- Étape 97 (25/11/2026) : calculateur de marge DANS chaque dossier (onglet « Marge ») + page « Stats ».
--  • dossier_marges : ce que le dossier rapporte (chiffre d'affaires HT), ce qu'il coûte (lignes cochées : pare-brise, franchise,
--    cadeau, technicien, calibrage, Réseau Glace, pub, frais en plus) et le bénéfice. Administrateur seulement.
--  • stats_marges() et stats_delais() : chiffres de la page Stats. Un dossier est « complet » quand la carte grise ET
--    l'attestation d'assurance sont reçues ; délai compté depuis le premier envoi du lien (sinon la création du dossier).
-- Rejouable. Après 96_dossiers_a_completer_ia.sql.
create table if not exists public.dossier_marges (
  dossier_id uuid primary key references public.dossiers(id) on delete cascade,
  ca numeric(10,2) not null default 0 check (ca >= 0 and ca < 1000000),
  lignes jsonb not null default '[]'::jsonb check (jsonb_typeof(lignes) = 'array' and jsonb_array_length(lignes) <= 30),
  couts numeric(10,2) not null default 0,
  benefice numeric(10,2) not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
alter table public.dossier_marges enable row level security;
revoke all on public.dossier_marges from anon, authenticated;
grant select, insert, update on public.dossier_marges to authenticated;
drop policy if exists dossier_marges_admin on public.dossier_marges;
create policy dossier_marges_admin on public.dossier_marges for all to authenticated using (public.is_admin()) with check (public.is_admin());

create or replace function public.stats_marges() returns table (dossiers int, ca numeric, couts numeric, benefice numeric, benefice_moyen numeric, mois jsonb)
language plpgsql stable security definer set search_path = public as
$$ begin
  if not public.is_admin() then raise exception 'Accès refusé'; end if;
  return query
  select count(*)::int, coalesce(sum(m.ca), 0), coalesce(sum(m.couts), 0), coalesce(sum(m.benefice), 0),
         coalesce(round(avg(m.benefice), 2), 0),
         coalesce((select jsonb_agg(x order by x->>'mois') from (
            select jsonb_build_object('mois', to_char(date_trunc('month', d2.created_at), 'YYYY-MM'), 'ca', sum(m2.ca), 'benefice', sum(m2.benefice), 'n', count(*)) x
              from public.dossier_marges m2 join public.dossiers d2 on d2.id = m2.dossier_id
             where d2.purged_at is null and d2.created_at > now() - interval '12 months'
             group by date_trunc('month', d2.created_at)) t), '[]'::jsonb)
    from public.dossier_marges m join public.dossiers d on d.id = m.dossier_id
   where d.purged_at is null and d.statut <> 'Annulé';
end $$;
revoke all on function public.stats_marges() from public, anon;
grant execute on function public.stats_marges() to authenticated;

create or replace function public.stats_delais() returns table (complets int, incomplets int, heures_moyenne numeric, heures_mediane numeric)
language plpgsql stable security definer set search_path = public as
$$ begin
  if not public.is_admin() then raise exception 'Accès refusé'; end if;
  return query
  with base as (
    select d.id,
           coalesce((select min(k.sent_at) from public.client_tokens k where k.dossier_id = d.id and k.kind = 'portail' and k.sent_at is not null), d.created_at) as debut,
           least((select min(p.server_time) from public.photos p where p.dossier_id = d.id and p.origine = 'client' and p.step_key = 'cl_carte_grise'),
                 (select min(x.created_at) from public.dossier_documents x where x.dossier_id = d.id and x.kind = 'carte_grise_client')) as cg,
           least((select min(p.server_time) from public.photos p where p.dossier_id = d.id and p.origine = 'client' and p.step_key = 'cl_memo_assurance'),
                 (select min(x.created_at) from public.dossier_documents x where x.dossier_id = d.id and x.kind = 'attestation_client')) as att
      from public.dossiers d
     where d.purged_at is null and d.statut <> 'Annulé' and d.created_at > now() - interval '12 months'),
  c as (select id, extract(epoch from (greatest(cg, att) - debut)) / 3600 as h from base where cg is not null and att is not null)
  select (select count(*)::int from c), (select count(*)::int from base) - (select count(*)::int from c),
         (select round(avg(greatest(h, 0))::numeric, 1) from c),
         (select round((percentile_cont(0.5) within group (order by greatest(h, 0)))::numeric, 1) from c);
end $$;
revoke all on function public.stats_delais() from public, anon;
grant execute on function public.stats_delais() to authenticated;


-- ===== 98_messages_vocaux.sql =====
-- Étape 98 (25/11/2026) : messages vocaux dans la messagerie du dossier (CRM). L'enregistrement est déposé dans le bucket
-- « dossier-docs » (<dossier>/<id>.webm|m4a|mp4|ogg, mêmes droits que les documents, supprimé avec le dossier par la purge) ;
-- dossier_messages.vocal garde ce chemin. Le texte du message vaut « 🎤 Message vocal » (notifications, app du technicien).
-- Rejouable. Après 97_marge_stats.sql.
alter table public.dossier_messages add column if not exists vocal text;
alter table public.dossier_messages drop constraint if exists dossier_messages_vocal_check;
alter table public.dossier_messages add constraint dossier_messages_vocal_check
  check (vocal is null or (vocal ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(webm|m4a|mp4|ogg)$' and split_part(vocal, '/', 1) = dossier_id::text));


-- ===== 99_etapes_dossier.sql =====
-- Étape 99 (25/11/2026) : les étapes du dossier, dans l'ordre du propriétaire, et ce qui avance tout seul.
--   1 Nouveau                       (dossier créé)
--   2 Attente documents             AUTO dès que le lien est envoyé au client (ou qu'une pièce arrive)
--   3 Documents reçus · à vérifier  AUTO quand carte grise ET attestation sont reçues (le bureau vérifie, rappelle le client)
--   4 Instruction Réseau Glace      à la main
--   5 Acceptation assurance         à la main
--   6 Faire signer les documents    à la main
--   7 Organiser l'intervention      à la main
--   8 Intervention en cours         AUTO le jour de l'intervention
--   9 Intervention terminée         AUTO quand le technicien a fini (4 photos) ou la pose est faite
--  10 Attente facturation assurance AUTO le lendemain de l'intervention
-- Tâche « etapes-auto » toutes les 10 minutes. Rejouable. Après 98_messages_vocaux.sql.
alter table public.dossiers drop constraint if exists dossiers_etape_bureau_check;
alter table public.dossiers add constraint dossiers_etape_bureau_check
  check (etape_bureau in ('nouveau', 'attente_documents', 'attente_verif', 'attente_verif_rg', 'acceptation', 'signature', 'intervention',
                          'intervention_en_cours', 'intervention_terminee', 'attente_facturation'));

-- Pièces : rien → reste là où il est ; lien envoyé ou une pièce → Attente documents ; carte grise + attestation → à vérifier
create or replace function public.etape_bureau_auto(p_dossier uuid) returns void
language plpgsql security definer set search_path = public as
$$ declare e text; cible text; lien boolean;
begin
  select etape_bureau into e from public.dossiers where id = p_dossier;
  if e is null or e not in ('nouveau', 'attente_documents') then return; end if;
  cible := public.etape_bureau_calculee(p_dossier);
  lien := exists (select 1 from public.client_tokens k where k.dossier_id = p_dossier and k.kind = 'portail' and k.sent_at is not null);
  if cible = 'nouveau' and lien then cible := 'attente_documents'; end if;
  if cible = 'attente_verif' or (cible = 'attente_documents' and e = 'nouveau') then
    update public.dossiers set etape_bureau = cible where id = p_dossier;
  end if;
end $$;
revoke all on function public.etape_bureau_auto(uuid) from public, anon, authenticated;

create or replace function public.etape_bureau_declencher() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  begin perform public.etape_bureau_auto(new.dossier_id); exception when others then null; end;
  return new;
end $$;
revoke all on function public.etape_bureau_declencher() from public, anon, authenticated;
drop trigger if exists etape_bureau_lien on public.client_tokens;
create trigger etape_bureau_lien after insert or update of sent_at on public.client_tokens for each row execute function public.etape_bureau_declencher();
-- (25/11/2026) ces deux déclencheurs avaient disparu de la base : une pièce reçue ne faisait plus avancer l'étape
drop trigger if exists etape_bureau_photo on public.photos;
create trigger etape_bureau_photo after insert on public.photos for each row execute function public.etape_bureau_declencher();
drop trigger if exists etape_bureau_document on public.dossier_documents;
create trigger etape_bureau_document after insert on public.dossier_documents for each row execute function public.etape_bureau_declencher();

-- Jour de l'intervention, fin, lendemain
create or replace function public.etapes_auto() returns int
language plpgsql security definer set search_path = public as
$$ declare auj date := (now() at time zone 'Europe/Paris')::date; n int := 0; k int;
begin
  update public.dossiers set etape_bureau = 'intervention_en_cours'
   where purged_at is null and statut not in ('Annulé', 'Clos') and date_intervention::date = auj
     and etape_bureau not in ('intervention_en_cours', 'intervention_terminee', 'attente_facturation');
  get diagnostics k = row_count; n := n + k;
  update public.dossiers set etape_bureau = 'intervention_terminee'
   where purged_at is null and etape_bureau = 'intervention_en_cours'
     and (tech_done_at is not null or statut in ('Posé', 'Clos') or date_intervention::date < auj);
  get diagnostics k = row_count; n := n + k;
  update public.dossiers set etape_bureau = 'attente_facturation'
   where purged_at is null and etape_bureau = 'intervention_terminee' and date_intervention::date < auj;
  get diagnostics k = row_count; n := n + k;
  return n;
end $$;
revoke all on function public.etapes_auto() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from cron.job where jobname = 'etapes-auto') then perform cron.unschedule('etapes-auto'); end if;
  perform cron.schedule('etapes-auto', '*/10 * * * *', 'select public.etapes_auto()');
end $$;

-- Rattrapage : dossiers dont le lien est parti mais restés en « Nouveau »
update public.dossiers d set etape_bureau = 'attente_documents'
 where d.purged_at is null and d.etape_bureau = 'nouveau'
   and exists (select 1 from public.client_tokens k where k.dossier_id = d.id and k.kind = 'portail' and k.sent_at is not null);
do $$ declare r record; begin
  for r in select id from public.dossiers where purged_at is null and etape_bureau in ('nouveau', 'attente_documents') loop
    perform public.etape_bureau_auto(r.id);
  end loop;
end $$;
select public.etapes_auto();


-- ===== 100_statut_nrp.sql =====
-- Étape 100 (25/11/2026) : colonne « Statut » de la liste des dossiers = où en est le contact avec le client, à côté de l'étape.
-- Vide par défaut ; NRP 1, NRP 2, NRP 3… quand le client ne répond pas. Remis à vide quand on l'a joint, ou quand le dossier
-- change d'étape. Bouton du CRM (dossier_nrp) et Ringover : appel sortant non décroché → +1, appel décroché → vide.
-- Rejouable. Après 99_etapes_dossier.sql.
alter table public.dossiers add column if not exists nrp integer not null default 0 check (nrp between 0 and 99);
alter table public.dossiers add column if not exists nrp_at timestamptz;

create or replace function public.dossier_nrp(p_dossier uuid, p_action text) returns integer
language plpgsql security definer set search_path = public as
$$ declare n integer;
begin
  if auth.uid() is not null and not public.is_staff() then raise exception 'Accès refusé'; end if;
  if p_action = 'plus' then
    update public.dossiers set nrp = least(nrp + 1, 99), nrp_at = now() where id = p_dossier returning nrp into n;
  elsif p_action = 'joint' then
    update public.dossiers set nrp = 0, nrp_at = now() where id = p_dossier returning nrp into n;
  else raise exception 'action inconnue'; end if;
  return n;
end $$;
revoke all on function public.dossier_nrp(uuid, text) from public, anon;
grant execute on function public.dossier_nrp(uuid, text) to authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.dossier_nrp(uuid, text) to service_role; end if; end $$;

-- nouvelle étape : on repart de zéro
create or replace function public.nrp_etape() returns trigger language plpgsql as
$$ begin
  if new.etape_bureau is distinct from old.etape_bureau and new.nrp > 0 then new.nrp := 0; end if;
  return new;
end $$;
drop trigger if exists nrp_etape on public.dossiers;
create trigger nrp_etape before update of etape_bureau on public.dossiers for each row execute function public.nrp_etape();


-- ===== 101_tech_rdv_notifie.sql =====
-- Étape 101 (25/11/2026) : quand un dossier a un technicien de l'app, une date ET une heure (posées par le bureau ou validées depuis
-- ses créneaux), le technicien reçoit « Intervention confirmée » (notification + e-mail, SMS sans notification). Une fois par
-- date/heure : si elle change, il est prévenu à nouveau. dossiers.tech_rdv_notifie garde « AAAA-MM-JJ HH:MM » déjà envoyé.
-- Envoi par la tâche planifiée (fonction rappels → technicien, chaque minute). Rejouable. Après 100_statut_nrp.sql.
alter table public.dossiers add column if not exists tech_rdv_notifie text;
-- déjà prévenus par la validation d'un créneau : ne pas renvoyer
update public.dossiers d set tech_rdv_notifie = to_char(d.date_intervention, 'YYYY-MM-DD') || ' ' || left(d.heure_intervention::text, 5)
 where d.tech_rdv_notifie is null and d.date_intervention is not null and d.heure_intervention is not null
   and exists (select 1 from public.tech_creneaux c where c.dossier_id = d.id and c.choisi_at is not null);


-- ===== 102_statut_nrp_menu.sql =====
-- Étape 102 (25/11/2026) : « Statut » en menu déroulant (—, NRP 1 à 5, Client joint) et l'heure à laquelle le client a été joint
-- (« ✓ Client joint jeudi à 14 h 32 · Ringover »). dossiers.nrp_source : 'ringover' ou 'manuel'. Rejouable. Après 101.
alter table public.dossiers add column if not exists nrp_source text check (nrp_source is null or nrp_source in ('ringover', 'manuel'));

create or replace function public.dossier_nrp(p_dossier uuid, p_action text) returns integer
language plpgsql security definer set search_path = public as
$$ declare n integer; src text := case when auth.uid() is null then 'ringover' else 'manuel' end;
begin
  if auth.uid() is not null and not public.is_staff() then raise exception 'Accès refusé'; end if;
  if p_action = 'plus' then
    update public.dossiers set nrp = least(nrp + 1, 99), nrp_at = now(), nrp_source = src where id = p_dossier returning nrp into n;
  elsif p_action = 'joint' then
    update public.dossiers set nrp = 0, nrp_at = now(), nrp_source = src where id = p_dossier returning nrp into n;
  elsif p_action ~ '^nrp[0-9]{1,2}$' then
    update public.dossiers set nrp = substr(p_action, 4)::int, nrp_at = now(), nrp_source = src where id = p_dossier returning nrp into n;
  elsif p_action = 'vide' then
    update public.dossiers set nrp = 0, nrp_at = null, nrp_source = null where id = p_dossier returning nrp into n;
  else raise exception 'action inconnue'; end if;
  return n;
end $$;

-- nouvelle étape : statut vide (y compris « joint à … »)
create or replace function public.nrp_etape() returns trigger language plpgsql as
$$ begin
  if new.etape_bureau is distinct from old.etape_bureau then new.nrp := 0; new.nrp_at := null; new.nrp_source := null; end if;
  return new;
end $$;


-- ===== 103_rappel_photos_tech.sql =====
-- 26/11/2026 : rappels photos de la web app technicien (1 h après le début du rendez-vous, puis 1 h après la fin prévue ~2 h).
-- Valeur « AAAA-MM-JJ HH:MM:n » : rendez-vous concerné + dernier rappel envoyé (1 ou 2). Un changement de date repart de zéro.
alter table public.dossiers add column if not exists tech_photos_rappel text;


-- ===== 104_annonce_rdv_client.sql =====
-- 26/11/2026 : annonce du rendez-vous au client (SMS + e-mail) : la veille 18 h pour un RDV le matin, le jour même 9 h l'après-midi.
-- Valeur « AAAA-MM-JJ HH:MM » du rendez-vous déjà annoncé (un changement de date ou d'heure ré-annonce).
alter table public.dossiers add column if not exists client_rdv_annonce text;


-- ===== 105_meteo_tech.sql =====
-- 26/11/2026 : météo au technicien 2 h avant le rendez-vous (beau ou pluie). « AAAA-MM-JJ HH:MM » du RDV déjà vérifié.
alter table public.dossiers add column if not exists tech_meteo_notifie text;


-- ===== 106_confirmation_rdv_client.sql =====
-- 26/11/2026 : confirmation du rendez-vous au client (SMS + e-mail) 1 h après que la date est fixée (date du technicien validée ou mise à la main).
-- client_rdv_vu / client_rdv_vu_at : rendez-vous « AAAA-MM-JJ HH:MM » vu pour la première fois et quand ; client_rdv_confirme : rendez-vous déjà confirmé.
alter table public.dossiers add column if not exists client_rdv_vu text, add column if not exists client_rdv_vu_at timestamptz, add column if not exists client_rdv_confirme text;
-- Rendez-vous déjà fixés avant la mise en route : considérés comme déjà confirmés (le bureau a déjà appelé ces clients)
update public.dossiers set client_rdv_vu = to_char(date_intervention, 'YYYY-MM-DD') || ' ' || to_char(heure_intervention, 'HH24:MI'), client_rdv_vu_at = now(),
  client_rdv_confirme = to_char(date_intervention, 'YYYY-MM-DD') || ' ' || to_char(heure_intervention, 'HH24:MI')
 where date_intervention is not null and heure_intervention is not null and client_rdv_confirme is null;


-- ===== 107_saisie_alertes_direct.sql =====
-- 26/11/2026 : TOUTE nouvelle alerte du bureau (pièce, étape, technicien, appel…) part aussi sur le canal temps réel de l'app de saisie :
-- la cloche sonne à la seconde, sans attendre. Même canal et même événement que les messages (SQL 80). Une erreur n'empêche jamais l'alerte.
create or replace function public.saisie_alerte_diffuser() returns trigger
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
revoke all on function public.saisie_alerte_diffuser() from public, anon, authenticated;
drop trigger if exists saisie_alerte_diffuser on public.saisie_alertes;
create trigger saisie_alerte_diffuser after insert on public.saisie_alertes for each row execute function public.saisie_alerte_diffuser();


-- ===== 108_saisie_stats.sql =====
-- 26/11/2026 : petit tableau de bord de l'app de saisie. Lu UNIQUEMENT par la fonction saisie-dossier (clé de service, après le code d'accès).
--  - dossiers créés : aujourd'hui + 14 derniers jours
--  - dossiers complets (carte grise + attestation reçues, même règle que stats_delais) : nombre et délai moyen / médian depuis l'envoi du lien
--  - Réseau Glace : dossiers passés à l'étape « Instruction Réseau Glace », aujourd'hui et jour par jour (14 jours), avec la liste
create or replace function public.saisie_stats() returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare
  auj date := (now() at time zone 'Europe/Paris')::date;
  r jsonb;
begin
  with base as (
    select d.id, d.created_at,
           coalesce((select min(k.sent_at) from public.client_tokens k where k.dossier_id = d.id and k.kind = 'portail' and k.sent_at is not null), d.created_at) as debut,
           least((select min(p.server_time) from public.photos p where p.dossier_id = d.id and p.origine = 'client' and p.step_key = 'cl_carte_grise'),
                 (select min(x.created_at) from public.dossier_documents x where x.dossier_id = d.id and x.kind = 'carte_grise_client')) as cg,
           least((select min(p.server_time) from public.photos p where p.dossier_id = d.id and p.origine = 'client' and p.step_key = 'cl_memo_assurance'),
                 (select min(x.created_at) from public.dossier_documents x where x.dossier_id = d.id and x.kind = 'attestation_client')) as att
      from public.dossiers d
     where d.purged_at is null and d.statut <> 'Annulé' and d.created_at > now() - interval '12 months'),
  c as (select id, greatest(cg, att) as fini, extract(epoch from (greatest(cg, att) - debut)) / 3600 as h from base where cg is not null and att is not null),
  jours as (select (auj - g)::date as j from generate_series(0, 13) g),
  crees as (select (created_at at time zone 'Europe/Paris')::date as j, count(*) n from public.dossiers where purged_at is null and created_at > now() - interval '15 days' group by 1),
  rg as (
    select distinct on (ch.dossier_id, (ch.created_at at time zone 'Europe/Paris')::date)
           ch.dossier_id, (ch.created_at at time zone 'Europe/Paris')::date as j, ch.created_at
      from public.dossier_changements ch
     where ch.quoi = 'etape' and ch.apres = 'attente_verif_rg' and ch.created_at > now() - interval '15 days'
     order by ch.dossier_id, (ch.created_at at time zone 'Europe/Paris')::date, ch.created_at)
  select jsonb_build_object(
    'crees_auj', coalesce((select n from crees where j = auj), 0),
    'crees_jours', (select jsonb_agg(jsonb_build_object('j', jours.j, 'n', coalesce(crees.n, 0)) order by jours.j desc) from jours left join crees using (j)),
    'complets', (select count(*) from c),
    'incomplets', (select count(*) from base) - (select count(*) from c),
    'complets_auj', (select count(*) from c where (fini at time zone 'Europe/Paris')::date = auj),
    'heures_moyenne', (select round(avg(greatest(h, 0))::numeric, 1) from c),
    'heures_mediane', (select round((percentile_cont(0.5) within group (order by greatest(h, 0)))::numeric, 1) from c),
    'rg_auj', (select count(*) from rg where j = auj),
    'rg_en_cours', (select count(*) from public.dossiers where purged_at is null and etape_bureau = 'attente_verif_rg'),
    'rg_jours', (select jsonb_agg(jsonb_build_object('j', jours.j, 'n', (select count(*) from rg where rg.j = jours.j),
        'dossiers', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'numero', d.numero, 'client', nullif(trim(concat_ws(' ', d.client_prenom, d.client_nom)), ''), 'etape', d.etape_bureau, 'le', rg.created_at) order by rg.created_at)
                              from rg join public.dossiers d on d.id = rg.dossier_id where rg.j = jours.j), '[]'::jsonb)) order by jours.j desc) from jours)
  ) into r;
  return r;
end $$;
revoke all on function public.saisie_stats() from public, anon, authenticated;
grant execute on function public.saisie_stats() to service_role;


-- ===== 109_reseauglace_mails.sql =====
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


-- ===== 110_reseauglace_date.sql =====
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


-- ===== 111_tech_conversation_auto.sql =====
-- 111 · Conversation automatique avec le technicien (26/11/2026)
-- Le technicien est ajouté à la conversation du dossier 1 h avant l'intervention et retiré 1 h après la fin prévue (≈ 2 h d'intervention).
-- tech_msg_auto = « AAAA-MM-JJ HH:MM:ouvert|ferme » (une ouverture, une fermeture par rendez-vous). Géré par la fonction technicien (tick minute).
alter table public.dossiers add column if not exists tech_msg_auto text;


-- ===== 112_messages_destinataire.sql =====
-- 112 · À qui parle-t-on dans la conversation du dossier (26/11/2026)
-- pour : 'equipe' (bureau + saisie seulement) · 'technicien' · 'calibreur' · 'tous' (technicien et calibreur).
-- Vide = équipe (anciens messages, messages automatiques). Le technicien ne voit que : ses messages + ceux du bureau/saisie avec pour ∈ (technicien, tous).
-- Le calibreur (à venir) : ses messages + bureau/saisie avec pour ∈ (calibreur, tous). Jamais Réseau Glace, jamais les appels, jamais l'autre.
alter table public.dossier_messages add column if not exists pour text;
alter table public.dossier_messages drop constraint if exists dossier_messages_pour_ck;
alter table public.dossier_messages add constraint dossier_messages_pour_ck check (pour is null or pour in ('equipe', 'technicien', 'calibreur', 'tous'));

create or replace function public.saisie_message(p_dossier uuid, p_body text, p_pour text) returns void
language plpgsql security definer set search_path = public as
$$ begin
  perform set_config('app.saisie_message', '1', true);
  insert into public.dossier_messages (dossier_id, body, pour) values (p_dossier, p_body, case when p_pour in ('equipe', 'technicien', 'calibreur', 'tous') then p_pour end);
  perform set_config('app.saisie_message', '', true);
end $$;
revoke all on function public.saisie_message(uuid, text, text) from public, anon, authenticated;
grant execute on function public.saisie_message(uuid, text, text) to service_role;


-- ===== 113_vocaux_stockage.sql =====
-- 113 · Messages vocaux (26/11/2026) : le stockage « dossier-docs » refusait l'audio (seulement PDF et images) → aucun vocal ne partait.
-- On ajoute les formats audio des navigateurs (Chrome : webm, iPhone/Safari : mp4, Firefox : ogg).
update storage.buckets
   set allowed_mime_types = (select array(select distinct unnest(coalesce(allowed_mime_types, '{}') || array['audio/webm','audio/mp4','audio/ogg','audio/mpeg','audio/x-m4a','audio/aac'])))
 where id = 'dossier-docs';


-- ===== 114_etape_intervention_planifiee.sql =====
-- 114 · Nouvelle étape « Intervention planifiée » (26/11/2026)
-- Après « Organiser l'intervention » : le rendez-vous est confirmé des deux côtés (technicien affecté + date + heure fixées,
-- par validation d'une date du technicien ou par le bureau). Automatique ; le jour J, le passage à « Intervention en cours » reste celui de SQL 99.
alter table public.dossiers drop constraint if exists dossiers_etape_bureau_check;
alter table public.dossiers add constraint dossiers_etape_bureau_check
  check (etape_bureau in ('nouveau', 'attente_documents', 'attente_verif', 'attente_verif_rg', 'acceptation', 'signature', 'intervention',
                          'intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation'));

create or replace function public.etape_intervention_planifiee() returns trigger
language plpgsql set search_path = public as $$
declare pret boolean := new.tech_contact_id is not null and new.date_intervention is not null and new.heure_intervention is not null;
begin
  if new.etape_bureau in ('intervention_en_cours', 'intervention_terminee', 'attente_facturation') then return new; end if;
  if pret and new.date_intervention::date >= (now() at time zone 'Europe/Paris')::date then
    new.etape_bureau := 'intervention_planifiee';
  elsif not pret and new.etape_bureau = 'intervention_planifiee' then
    new.etape_bureau := 'intervention';   -- date ou technicien retiré : retour à « Organiser l'intervention »
  end if;
  return new;
end $$;
revoke all on function public.etape_intervention_planifiee() from public, anon, authenticated;
drop trigger if exists etape_intervention_planifiee on public.dossiers;
create trigger etape_intervention_planifiee before insert or update of tech_contact_id, date_intervention, heure_intervention on public.dossiers
  for each row execute function public.etape_intervention_planifiee();

-- Dossiers déjà planifiés (rendez-vous à venir)
update public.dossiers set tech_contact_id = tech_contact_id
 where purged_at is null and tech_contact_id is not null and date_intervention is not null and heure_intervention is not null
   and date_intervention::date >= (now() at time zone 'Europe/Paris')::date
   and etape_bureau not in ('intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation');


-- ===== 115_sans_etape_documents_recus.sql =====
-- 115 · L'étape 3 « Documents reçus · à vérifier » est supprimée (26/11/2026, demande du propriétaire).
-- Carte grise + attestation reçues → le dossier passe directement à « Instruction Réseau Glace ».
create or replace function public.etape_bureau_calculee(p_dossier uuid) returns text
language sql stable security definer set search_path = public as $$
  with p as (
     select
       exists (select 1 from public.photos x where x.dossier_id = p_dossier and x.origine = 'client' and x.step_key = 'cl_carte_grise')
         or exists (select 1 from public.dossier_documents x where x.dossier_id = p_dossier and x.kind = 'carte_grise_client') as cg,
       exists (select 1 from public.photos x where x.dossier_id = p_dossier and x.origine = 'client' and x.step_key = 'cl_memo_assurance')
         or exists (select 1 from public.dossier_documents x where x.dossier_id = p_dossier and x.kind = 'attestation_client') as att,
       exists (select 1 from public.photos x where x.dossier_id = p_dossier and x.origine = 'client')
         or exists (select 1 from public.dossier_documents x where x.dossier_id = p_dossier and x.kind in ('carte_grise_client', 'attestation_client')) as quelque_chose)
   select case when cg and att then 'attente_verif_rg' when quelque_chose then 'attente_documents' else 'nouveau' end from p $$;
revoke all on function public.etape_bureau_calculee(uuid) from public, anon, authenticated;

create or replace function public.etape_bureau_auto(p_dossier uuid) returns void
language plpgsql security definer set search_path = public as $$
declare e text; cible text; lien boolean;
begin
  select etape_bureau into e from public.dossiers where id = p_dossier;
  if e is null or e not in ('nouveau', 'attente_documents') then return; end if;
  cible := public.etape_bureau_calculee(p_dossier);
  lien := exists (select 1 from public.client_tokens k where k.dossier_id = p_dossier and k.kind = 'portail' and k.sent_at is not null);
  if cible = 'nouveau' and lien then cible := 'attente_documents'; end if;
  if cible = 'attente_verif_rg' or (cible = 'attente_documents' and e = 'nouveau') then
    update public.dossiers set etape_bureau = cible where id = p_dossier;
  end if;
end $$;
revoke all on function public.etape_bureau_auto(uuid) from public, anon, authenticated;

-- Dossiers encore à l'étape 3 → Instruction Réseau Glace, sans notification ni compter un « envoi à Réseau Glace » aujourd'hui
do $$ declare t timestamptz := clock_timestamp(); begin
  update public.dossiers set etape_bureau = 'attente_verif_rg' where etape_bureau = 'attente_verif';
  if to_regclass('public.dossier_changements') is not null then
    delete from public.dossier_changements where quoi = 'etape' and avant = 'attente_verif' and apres = 'attente_verif_rg' and created_at >= t - interval '1 minute';
  end if;
end $$;

alter table public.dossiers drop constraint if exists dossiers_etape_bureau_check;
alter table public.dossiers add constraint dossiers_etape_bureau_check
  check (etape_bureau in ('nouveau', 'attente_documents', 'attente_verif_rg', 'acceptation', 'signature', 'intervention',
                          'intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation'));


-- ===== 116_etape_complement.sql =====
-- 116 · Étape « Compléments demandés » (26/11/2026), entre « Instruction Réseau Glace » et « Acceptation assurance », à la main :
-- l'assurance demande une pièce ou une info en plus, ou le client attend une réponse avant d'accepter (le cadeau…).
alter table public.dossiers drop constraint if exists dossiers_etape_bureau_check;
alter table public.dossiers add constraint dossiers_etape_bureau_check
  check (etape_bureau in ('nouveau', 'attente_documents', 'attente_verif_rg', 'complement', 'acceptation', 'signature', 'intervention',
                          'intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation'));


-- ===== 117_leads_saisie_relances.sql =====
-- 26/11/2026 : app de saisie avec barre à gauche (Dashboard · Dossiers · Leads), leads des pubs Meta / Google, relances du bureau toutes les 2 h.
-- 1. Un lead de pub peut arriver SANS téléphone (e-mail ou plaque seulement) : la clé d'unicité devient le téléphone, sinon l'e-mail, sinon la plaque.
-- 2. Nouveau type d'alerte « suivi » (relances du bureau toutes les 2 h : documents à envoyer à Réseau Glace, client accepté à appeler…).
-- 3. Tableau de bord de l'app de saisie enrichi : dossiers par étape, leads (reçus, à traiter, transformés en dossier, délai), interventions à venir.

-- ===== 1. Leads sans téléphone =====
alter table public.leads alter column telephone drop not null;
alter table public.leads drop constraint if exists leads_telephone_check;
alter table public.leads add constraint leads_telephone_check check (telephone is null or length(telephone) between 6 and 30);

create or replace function public.leads_prepare() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if coalesce(btrim(new.telephone), '') <> '' then
    new.phone_norm := public.phone_digits(new.telephone);
    if length(new.phone_norm) < 6 then raise exception 'Numéro de téléphone invalide'; end if;
  elsif coalesce(btrim(new.email), '') <> '' then
    new.telephone := null; new.phone_norm := 'mail:' || lower(btrim(new.email));
  elsif coalesce(btrim(new.plaque), '') <> '' then
    new.telephone := null; new.phone_norm := 'plaque:' || upper(regexp_replace(new.plaque, '[^A-Za-z0-9]', '', 'g'));
  else
    raise exception 'Lead sans téléphone, e-mail ni plaque';
  end if;
  new.updated_at := now();
  if tg_op = 'INSERT' then
    if exists (select 1 from public.lead_optouts where phone_hash = public.phone_hash(new.phone_norm)) then
      new.do_not_contact := true; new.dnc_reason := 'Opposition déjà enregistrée'; new.dnc_at := now(); new.statut := 'Perdu';
    end if;
  else
    if new.do_not_contact and not old.do_not_contact then
      new.dnc_at := now(); new.locked_by := null; new.locked_until := null;
      insert into public.lead_optouts (phone_hash) values (public.phone_hash(new.phone_norm)) on conflict do nothing;
    elsif not new.do_not_contact and old.do_not_contact then
      if coalesce(btrim(new.dnc_reason), '') = '' or new.dnc_reason is not distinct from old.dnc_reason then raise exception 'Motif obligatoire pour lever une opposition'; end if;
      delete from public.lead_optouts where phone_hash = public.phone_hash(new.phone_norm);
      new.dnc_at := null;
    end if;
  end if;
  if new.do_not_contact then new.locked_by := null; new.locked_until := null; end if;
  return new;
end $$;

create index if not exists leads_a_traiter_idx on public.leads (kind, created_at desc) where dossier_id is null and not do_not_contact;

-- ===== 2. Alerte « suivi » =====
alter table public.saisie_alertes drop constraint if exists saisie_alertes_type_check;
alter table public.saisie_alertes add constraint saisie_alertes_type_check check (type in ('message', 'piece', 'declaration', 'relance', 'rappel', 'photos', 'appel', 'etape', 'technicien', 'suivi'));

-- Dossiers à relancer côté bureau (lu par la fonction relance-lien, toutes les 2 h de 8 h à 21 h) :
--   rg_a_envoyer : carte grise + attestation reçues (étape Instruction Réseau Glace) mais aucun n° Réseau Glace : pas encore envoyé à Réseau Glace
--   a_appeler    : l'assurance a accepté (Acceptation assurance / Faire signer / Organiser l'intervention), aucune date d'intervention
-- Seulement si le dossier est dans cette étape depuis plus de 2 h.
create or replace function public.saisie_a_relancer() returns table (dossier_id uuid, quoi text, numero text, client text, depuis timestamptz)
language sql stable security definer set search_path = public as
$$
  with d as (
    select d.id, d.numero, d.etape_bureau, d.rg_dossier, d.date_intervention, nullif(trim(concat_ws(' ', d.client_prenom, d.client_nom)), '') as client,
           coalesce((select max(ch.created_at) from public.dossier_changements ch where ch.dossier_id = d.id and ch.quoi = 'etape' and ch.apres = d.etape_bureau), d.created_at) as depuis
      from public.dossiers d
     where d.purged_at is null and d.statut not in ('Annulé', 'Clos', 'Payé')
       and d.etape_bureau in ('attente_verif_rg', 'acceptation', 'signature', 'intervention'))
  select id, case when etape_bureau = 'attente_verif_rg' then 'rg_a_envoyer' else 'a_appeler' end, numero, client, depuis
    from d
   where depuis < now() - interval '2 hours'
     and ((etape_bureau = 'attente_verif_rg' and rg_dossier is null)
       or (etape_bureau in ('acceptation', 'signature', 'intervention') and date_intervention is null))
   order by depuis
$$;
revoke all on function public.saisie_a_relancer() from public, anon, authenticated;
grant execute on function public.saisie_a_relancer() to service_role;

-- ===== 3. Tableau de bord =====
create or replace function public.saisie_stats() returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare
  auj date := (now() at time zone 'Europe/Paris')::date;
  r jsonb;
begin
  with base as (
    select d.id, d.created_at,
           coalesce((select min(k.sent_at) from public.client_tokens k where k.dossier_id = d.id and k.kind = 'portail' and k.sent_at is not null), d.created_at) as debut,
           least((select min(p.server_time) from public.photos p where p.dossier_id = d.id and p.origine = 'client' and p.step_key = 'cl_carte_grise'),
                 (select min(x.created_at) from public.dossier_documents x where x.dossier_id = d.id and x.kind = 'carte_grise_client')) as cg,
           least((select min(p.server_time) from public.photos p where p.dossier_id = d.id and p.origine = 'client' and p.step_key = 'cl_memo_assurance'),
                 (select min(x.created_at) from public.dossier_documents x where x.dossier_id = d.id and x.kind = 'attestation_client')) as att
      from public.dossiers d
     where d.purged_at is null and d.statut <> 'Annulé' and d.created_at > now() - interval '12 months'),
  c as (select id, greatest(cg, att) as fini, extract(epoch from (greatest(cg, att) - debut)) / 3600 as h from base where cg is not null and att is not null),
  jours as (select (auj - g)::date as j from generate_series(0, 13) g),
  crees as (select (created_at at time zone 'Europe/Paris')::date as j, count(*) n from public.dossiers where purged_at is null and created_at > now() - interval '15 days' group by 1),
  rg as (
    select distinct on (ch.dossier_id, (ch.created_at at time zone 'Europe/Paris')::date)
           ch.dossier_id, (ch.created_at at time zone 'Europe/Paris')::date as j, ch.created_at
      from public.dossier_changements ch
     where ch.quoi = 'etape' and ch.apres = 'attente_verif_rg' and ch.created_at > now() - interval '15 days'
     order by ch.dossier_id, (ch.created_at at time zone 'Europe/Paris')::date, ch.created_at),
  -- délai Réseau Glace → accord de l'assurance (première entrée en « Instruction Réseau Glace » puis première étape d'après)
  rga as (
    select ch.dossier_id, min(ch.created_at) filter (where ch.apres = 'attente_verif_rg') as entre,
           min(ch.created_at) filter (where ch.apres in ('acceptation', 'signature', 'intervention', 'intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation')) as accepte
      from public.dossier_changements ch where ch.quoi = 'etape' and ch.created_at > now() - interval '12 months' group by 1),
  -- 28/11/2026 : leads LeadGold, datés du jour de leur demande
  ld as (select l.id, l.dossier_id, l.source, l.statut, coalesce(l.demande_at, l.created_at) as created_at from public.leads l where l.kind = 'client' and l.source like 'LeadGold%' and coalesce(l.demande_at, l.created_at) > now() - interval '90 days'),
  ldc as (select l.created_at, d.created_at as dossier_le from ld l join public.dossiers d on d.id = l.dossier_id where d.created_at >= l.created_at)
  select jsonb_build_object(
    'crees_auj', coalesce((select n from crees where j = auj), 0),
    'crees_jours', (select jsonb_agg(jsonb_build_object('j', jours.j, 'n', coalesce(crees.n, 0)) order by jours.j desc) from jours left join crees using (j)),
    'crees_30j', (select count(*) from public.dossiers where purged_at is null and created_at > now() - interval '30 days'),
    'complets', (select count(*) from c),
    'incomplets', (select count(*) from base) - (select count(*) from c),
    'complets_auj', (select count(*) from c where (fini at time zone 'Europe/Paris')::date = auj),
    'heures_moyenne', (select round(avg(greatest(h, 0))::numeric, 1) from c),
    'heures_mediane', (select round((percentile_cont(0.5) within group (order by greatest(h, 0)))::numeric, 1) from c),
    'rg_auj', (select count(*) from rg where j = auj),
    'rg_en_cours', (select count(*) from public.dossiers where purged_at is null and etape_bureau = 'attente_verif_rg'),
    'rg_jours', (select jsonb_agg(jsonb_build_object('j', jours.j, 'n', (select count(*) from rg where rg.j = jours.j),
        'dossiers', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'numero', d.numero, 'client', nullif(trim(concat_ws(' ', d.client_prenom, d.client_nom)), ''), 'etape', d.etape_bureau, 'le', rg.created_at) order by rg.created_at)
                              from rg join public.dossiers d on d.id = rg.dossier_id where rg.j = jours.j), '[]'::jsonb)) order by jours.j desc) from jours),
    'rg_heures_accord', (select round(avg(extract(epoch from (accepte - entre)) / 3600)::numeric, 1) from rga where entre is not null and accepte > entre),
    'par_etape', (select coalesce(jsonb_object_agg(e, n), '{}'::jsonb) from (select coalesce(etape_bureau, 'nouveau') e, count(*) n from public.dossiers
                    where purged_at is null and statut not in ('Annulé', 'Clos', 'Payé') group by 1) x),
    'interventions_7j', (select count(*) from public.dossiers where purged_at is null and date_intervention between auj and auj + 6),
    'interventions_auj', (select count(*) from public.dossiers where purged_at is null and date_intervention = auj),
    'leads_auj', (select count(*) from ld where (created_at at time zone 'Europe/Paris')::date = auj),
    'leads_30j', (select count(*) from ld where created_at > now() - interval '30 days'),
    'leads_a_traiter', (select count(*) from public.leads where kind = 'client' and source like 'LeadGold%' and dossier_id is null and not do_not_contact and etat in ('nouveau', 'nrp1', 'nrp2', 'nrp3', 'nrp4', 'nrp5', 'rappeler', 'reflechit')),
    'leads_transformes_30j', (select count(*) from ld where dossier_id is not null and created_at > now() - interval '30 days'),
    'leads_heures_dossier', (select round(avg(extract(epoch from (dossier_le - created_at)) / 3600)::numeric, 1) from ldc),
    'leads_sources', (select coalesce(jsonb_object_agg(s, n), '{}'::jsonb) from (select coalesce(nullif(replace(source, 'LeadGold · ', ''), ''), 'Autre') s, count(*) n from ld where created_at > now() - interval '30 days' group by 1) x)
  ) into r;
  return r;
end $$;
revoke all on function public.saisie_stats() from public, anon, authenticated;
grant execute on function public.saisie_stats() to service_role;


-- ===== 118_leads_ouverture.sql =====
-- 26/11/2026 : un lead de pub doit être ouvert (bouton « Appeler », « Créer le dossier »…) vite.
-- Pas ouvert après 5 min → notification au bureau ; puis à 15, 30 et 60 min. Jamais entre 22 h et 8 h (un lead de la nuit relance à 8 h).
alter table public.leads add column if not exists ouvert_at timestamptz, add column if not exists relance_n int not null default 0, add column if not exists relance_at timestamptz;
-- les leads déjà là ne déclenchent rien
update public.leads set ouvert_at = coalesce(ouvert_at, now()) where ouvert_at is null;
create index if not exists leads_pas_ouverts_idx on public.leads (created_at) where ouvert_at is null and dossier_id is null;


-- ===== 119_a_traiter.sql =====
-- 26/11/2026 : « À traiter » visible aussi dans le CRM (accueil), sans notification : ce qui attend une action du bureau.
--  rg_a_envoyer / a_appeler (même règle que les relances de 2 h, SQL 117), demandes de Réseau Glace pas encore vues (alertes « suivi »),
--  leads de pub pas encore ouverts.
create or replace function public.a_traiter() returns table (dossier_id uuid, lead_id uuid, numero text, client text, quoi text, texte text, depuis timestamptz)
language plpgsql stable security definer set search_path = public as
$$ begin
  if not (coalesce(auth.role(), '') = 'service_role' or public.is_active() or session_user = 'postgres') then raise exception 'Accès refusé'; end if;
  return query
    select x.dossier_id, null::uuid, x.numero, x.client, x.quoi,
           case x.quoi when 'rg_a_envoyer' then 'Carte grise + attestation reçues : à envoyer à Réseau Glace' else 'Accepté par l’assurance : appeler le client pour fixer l’intervention' end, x.depuis
      from public.saisie_a_relancer() x
    union all
    select distinct on (a.dossier_id) a.dossier_id, null, d.numero, nullif(trim(concat_ws(' ', d.client_prenom, d.client_nom)), ''), 'reseauglace', a.texte, a.created_at
      from public.saisie_alertes a join public.dossiers d on d.id = a.dossier_id
     where a.type = 'suivi' and a.vu_at is null and a.created_at > now() - interval '7 days' and a.texte like '%Réseau Glace%' and d.purged_at is null
    union all
    select null, l.id, null, coalesce(nullif(trim(concat_ws(' ', l.contact_prenom, l.contact_nom)), ''), l.telephone, l.email, l.plaque), 'lead', 'Lead ' || coalesce(l.source, 'pub') || ' pas encore ouvert', l.created_at
      from public.leads l where l.ouvert_at is null and l.dossier_id is null and not l.do_not_contact and l.statut = 'Nouveau'
    order by 7;
end $$;
revoke all on function public.a_traiter() from public, anon;
grant execute on function public.a_traiter() to authenticated, service_role;


-- ===== 120_stats_completes.sql =====
-- 26/11/2026 : statistiques complètes, LES MÊMES dans le CRM (page Stats) et dans l'app de saisie (onglet Dashboard).
-- Sur les dossiers créés pendant la période (p_jours) : parcours complet étape par étape (nombre, % et délai médian depuis l'étape d'avant),
-- liens envoyés et ouverts, relances (combien, par canal, et après quelle relance le client a fini d'envoyer ses documents),
-- leads des pubs par source, appels, Réseau Glace, notifications du bureau, courbes jour par jour, étapes actuelles, dossiers bloqués.
-- Pas de montants ici (la marge reste dans le CRM, administrateur).
create or replace function public.stats_completes(p_jours int default 30) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare
  j int := greatest(1, least(coalesce(p_jours, 30), 365));
  debut timestamptz := now() - make_interval(days => j);
  auj date := (now() at time zone 'Europe/Paris')::date;
  r jsonb;
begin
  if not (coalesce(auth.role(), '') = 'service_role' or public.is_active() or session_user = 'postgres') then raise exception 'Accès refusé'; end if;
  with d as (
    select x.id, x.created_at as cree, x.statut, x.etape_bureau, x.date_intervention, x.nrp,
      (select min(k.sent_at) from client_tokens k where k.dossier_id = x.id and k.kind = 'portail' and k.sent_at is not null) as lien,
      (select k.sent_channel from client_tokens k where k.dossier_id = x.id and k.kind = 'portail' and k.sent_at is not null order by k.sent_at limit 1) as canal,
      (select min(k.last_used_at) from client_tokens k where k.dossier_id = x.id and k.kind = 'portail') as ouvert,
      least((select min(p.server_time) from photos p where p.dossier_id = x.id and p.origine = 'client' and p.step_key = 'cl_carte_grise'),
            (select min(o.created_at) from dossier_documents o where o.dossier_id = x.id and o.kind = 'carte_grise_client')) as cg,
      least((select min(p.server_time) from photos p where p.dossier_id = x.id and p.origine = 'client' and p.step_key = 'cl_memo_assurance'),
            (select min(o.created_at) from dossier_documents o where o.dossier_id = x.id and o.kind = 'attestation_client')) as att,
      (select min(c.created_at) from dossier_changements c where c.dossier_id = x.id and c.quoi = 'etape' and c.apres = 'attente_verif_rg') as rg,
      (select min(c.created_at) from dossier_changements c where c.dossier_id = x.id and c.quoi = 'etape' and c.apres in ('acceptation', 'signature', 'intervention', 'intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation')) as accord,
      coalesce((select min(c.created_at) from dossier_changements c where c.dossier_id = x.id and c.quoi = 'etape' and c.apres in ('intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation')),
               case when x.date_intervention is not null then x.statut_change_at end) as planif,
      coalesce(x.tech_done_at, (select min(c.created_at) from dossier_changements c where c.dossier_id = x.id and c.quoi = 'etape' and c.apres in ('intervention_terminee', 'attente_facturation'))) as fait
    from dossiers x where x.purged_at is null and x.created_at >= debut),
  dd as (select d.*, case when cg is not null and att is not null then greatest(cg, att) end as complet from d),
  rel as (
    select lr.dossier_id, lr.etape, lr.canaux, lr.tente_le from lien_relances lr join dd on dd.id = lr.dossier_id
     where lr.canaux in ('email', 'email+sms', 'sms', 'bureau')),
  -- après quelle relance le client a fini d'envoyer ses documents (0 = sans relance)
  rep as (select dd.id, (select count(*) from rel where rel.dossier_id = dd.id and rel.canaux <> 'bureau' and rel.tente_le < dd.complet) as n from dd where dd.complet is not null and dd.lien is not null),
  jr as (select (auj - g)::date as jour from generate_series(0, least(j, 30) - 1) g),
  -- 28/11/2026 : leads LeadGold, datés du jour de LEUR demande (pas du jour où on les a importés)
  ld as (select l.*, coalesce(l.demande_at, l.created_at) as arrive from leads l where l.kind = 'client' and l.source like 'LeadGold%' and coalesce(l.demande_at, l.created_at) >= debut)
  select jsonb_build_object(
    'jours', j,
    'entonnoir', jsonb_build_array(
      jsonb_build_object('cle', 'cree', 'nom', 'Dossiers créés', 'n', (select count(*) from dd)),
      jsonb_build_object('cle', 'lien', 'nom', 'Lien envoyé au client', 'n', (select count(*) from dd where lien is not null), 'h', (select percentile_cont(0.5) within group (order by extract(epoch from (lien - cree)) / 3600) from dd where lien >= cree)),
      jsonb_build_object('cle', 'ouvert', 'nom', 'Lien ouvert par le client', 'n', (select count(*) from dd where ouvert is not null)),
      jsonb_build_object('cle', 'cg', 'nom', 'Carte grise reçue', 'n', (select count(*) from dd where cg is not null), 'h', (select percentile_cont(0.5) within group (order by extract(epoch from (cg - lien)) / 3600) from dd where cg >= lien)),
      jsonb_build_object('cle', 'att', 'nom', 'Attestation reçue', 'n', (select count(*) from dd where att is not null), 'h', (select percentile_cont(0.5) within group (order by extract(epoch from (att - lien)) / 3600) from dd where att >= lien)),
      jsonb_build_object('cle', 'complet', 'nom', 'Dossier complet', 'n', (select count(*) from dd where complet is not null), 'h', (select percentile_cont(0.5) within group (order by extract(epoch from (complet - lien)) / 3600) from dd where complet >= lien)),
      jsonb_build_object('cle', 'rg', 'nom', 'Chez Réseau Glace', 'n', (select count(*) from dd where rg is not null), 'h', (select percentile_cont(0.5) within group (order by extract(epoch from (rg - complet)) / 3600) from dd where rg >= complet)),
      jsonb_build_object('cle', 'accord', 'nom', 'Accord de l’assurance', 'n', (select count(*) from dd where accord is not null), 'h', (select percentile_cont(0.5) within group (order by extract(epoch from (accord - rg)) / 3600) from dd where accord >= rg)),
      jsonb_build_object('cle', 'planif', 'nom', 'Intervention planifiée', 'n', (select count(*) from dd where planif is not null), 'h', (select percentile_cont(0.5) within group (order by extract(epoch from (planif - accord)) / 3600) from dd where planif >= accord)),
      jsonb_build_object('cle', 'fait', 'nom', 'Intervention faite', 'n', (select count(*) from dd where fait is not null), 'h', (select percentile_cont(0.5) within group (order by extract(epoch from (fait - cree)) / 3600) from dd where fait >= cree))),
    'liens', jsonb_build_object(
      'envoyes', (select count(*) from dd where lien is not null),
      'par_sms_email', (select count(*) from dd where canal = 'email+sms'), 'email_seul', (select count(*) from dd where canal = 'email'), 'sms_seul', (select count(*) from dd where canal = 'sms'),
      'ouverts', (select count(*) from dd where ouvert is not null),
      'jamais_ouverts', (select count(*) from dd where lien is not null and ouvert is null),
      'h_ouverture', (select percentile_cont(0.5) within group (order by extract(epoch from (ouvert - lien)) / 3600) from dd where ouvert >= lien)),
    'relances', jsonb_build_object(
      'total', (select count(*) from rel where canaux <> 'bureau'),
      'avec_sms', (select count(*) from rel where canaux = 'email+sms'),
      'bureau', (select count(*) from rel where canaux = 'bureau'),
      'dossiers_relances', (select count(distinct dossier_id) from rel where canaux <> 'bureau'),
      'par_numero', (select coalesce(jsonb_agg(jsonb_build_object('n', e, 'envoyees', (select count(*) from rel where etape = e and canaux <> 'bureau'),
                         'reponses', (select count(*) from rep where rep.n = e))
                       order by e), '[]'::jsonb) from generate_series(1, 5) e),
      'complets_sans_relance', (select count(*) from rep where n = 0),
      'complets_apres_relance', (select count(*) from rep where n > 0),
      'jamais_complets_relances', (select count(distinct rel.dossier_id) from rel join dd on dd.id = rel.dossier_id where dd.complet is null and rel.canaux <> 'bureau')),
    'leads', jsonb_build_object(
      'recus', (select count(*) from ld), 'ouverts', (select count(*) from ld where ouvert_at is not null or dossier_id is not null),
      'transformes', (select count(*) from ld where dossier_id is not null), 'perdus', (select count(*) from ld where statut = 'Perdu'),
      'h_dossier', (select percentile_cont(0.5) within group (order by extract(epoch from (x.created_at - l.arrive)) / 3600) from ld l join dossiers x on x.id = l.dossier_id where x.created_at >= l.arrive),
      'par_source', (select coalesce(jsonb_agg(jsonb_build_object('source', s, 'recus', n, 'transformes', t) order by n desc), '[]'::jsonb)
                      from (select coalesce(nullif(source, ''), 'Autre') s, count(*) n, count(dossier_id) t from ld group by 1) z)),
    'appels', jsonb_build_object(
      'dossiers', (select count(*) from dossier_messages m join dd on dd.id = m.dossier_id where m.author_role = 'appel'),
      'leads', (select count(*) from lead_calls c where c.created_at >= debut),
      'nrp_dossiers', (select count(*) from dd where coalesce(nrp, 0) > 0)),
    'reseauglace', jsonb_build_object(
      'messages', (select count(*) from dossier_messages m where m.author_role = 'reseauglace' and m.created_at >= debut),
      'demandes', (select count(*) from saisie_alertes a where a.type = 'suivi' and a.texte like '%Réseau Glace%' and a.created_at >= debut),
      'h_accord', (select percentile_cont(0.5) within group (order by extract(epoch from (accord - rg)) / 3600) from dd where accord >= rg)),
    'notifications', (select coalesce(jsonb_object_agg(type, n), '{}'::jsonb) from (select type, count(*) n from saisie_alertes where created_at >= debut group by 1) z),
    'par_jour', (select jsonb_agg(jsonb_build_object('j', jr.jour,
        'crees', (select count(*) from dd where (cree at time zone 'Europe/Paris')::date = jr.jour),
        'liens', (select count(*) from dd where (lien at time zone 'Europe/Paris')::date = jr.jour),
        'complets', (select count(*) from dd where (complet at time zone 'Europe/Paris')::date = jr.jour),
        'leads', (select count(*) from ld where (ld.arrive at time zone 'Europe/Paris')::date = jr.jour)) order by jr.jour) from jr),
    'par_etape', (select coalesce(jsonb_object_agg(e, n), '{}'::jsonb) from (select coalesce(etape_bureau, 'nouveau') e, count(*) n from dossiers
                    where purged_at is null and statut not in ('Annulé', 'Clos', 'Payé') group by 1) z),
    'bloques', (select count(*) from dossiers x where x.purged_at is null and x.statut not in ('Annulé', 'Clos', 'Payé')
                  and coalesce(x.etape_bureau, 'nouveau') not in ('intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation')
                  and coalesce((select max(c.created_at) from dossier_changements c where c.dossier_id = x.id and c.quoi = 'etape'), x.created_at) < now() - interval '7 days')
  ) into r;
  return r;
end $$;
revoke all on function public.stats_completes(int) from public, anon;
grant execute on function public.stats_completes(int) to authenticated, service_role;


-- ===== 121_pub_stats.sql =====
-- 28/11/2026 : statistiques des leads par plateforme (Meta, Google, site…) et dépenses publicitaires.
-- 1. pub_depenses : dépense par jour et par campagne, lue chaque heure dans l'API Meta (Marketing API) et l'API Google Ads
--    (fonction rappels → _shared/pub-depenses.ts). Personne ne l'écrit à la main ; lecture seulement via leads_pub_stats.
-- 2. leads_pub_stats(p_jours, p_argent) : leads LeadGold par plateforme (nombre, %, appelés, devenus dossiers, perdus), courbe jour par jour,
--    et, seulement si p_argent ET administrateur (ou serveur) : dépense, coût par lead, coût par dossier.
--    L'app de saisie l'appelle avec p_argent = false (Noam ne voit pas l'argent, comme la marge).

create table if not exists public.pub_depenses (
  jour date not null,
  plateforme text not null check (plateforme in ('meta', 'google')),
  campagne_id text not null,
  campagne text,
  depense numeric(12, 2) not null default 0,
  impressions bigint not null default 0,
  clics bigint not null default 0,
  conversions numeric(12, 2) not null default 0,
  maj_at timestamptz not null default now(),
  primary key (jour, plateforme, campagne_id)
);
alter table public.pub_depenses enable row level security;
revoke all on public.pub_depenses from anon, authenticated;
grant all on public.pub_depenses to service_role;

create or replace function public.leads_pub_stats(p_jours int default 30, p_argent boolean default true) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare
  j int := greatest(1, least(coalesce(p_jours, 30), 365));
  debut date := (now() at time zone 'Europe/Paris')::date - (j - 1);
  serveur boolean := coalesce(auth.role(), '') = 'service_role' or session_user = 'postgres';
  argent boolean;
  r jsonb;
begin
  if not (serveur or public.is_active()) then raise exception 'Accès refusé'; end if;
  argent := coalesce(p_argent, false) and (serveur or public.is_admin());
  with l as (
    select x.*, coalesce(x.demande_at, x.created_at) as arrive,
      case when x.source ilike '%meta%' or x.source ilike '%facebook%' or x.source ilike '%instagram%' then 'meta'
           when x.source ilike '%google%' then 'google'
           when x.source ilike '%site%' then 'site' else 'autre' end as pf
      from leads x
     where x.kind = 'client' and x.source like 'LeadGold%'
       and (coalesce(x.demande_at, x.created_at) at time zone 'Europe/Paris')::date >= debut),
  dep as (select plateforme pf, sum(depense) depense, sum(impressions) impressions, sum(clics) clics from pub_depenses where jour >= debut group by 1),
  pf as (select unnest(array['meta', 'google', 'site', 'autre']) pf),
  jr as (select (debut + g)::date jour from generate_series(0, j - 1) g),
  tot as (select count(*) n from l)
  select jsonb_build_object(
    'jours', j,
    'total', (select n from tot),
    'dossiers', (select count(*) from l where dossier_id is not null),
    'argent', argent,
    'par_plateforme', (select jsonb_agg(jsonb_build_object(
        'pf', pf.pf,
        'recus', (select count(*) from l where l.pf = pf.pf),
        'pct', (select case when tot.n > 0 then round(100.0 * count(*) / tot.n) end from l, tot where l.pf = pf.pf group by tot.n),
        'appeles', (select count(*) from l where l.pf = pf.pf and (l.ouvert_at is not null or l.call_count > 0 or l.dossier_id is not null)),
        'dossiers', (select count(*) from l where l.pf = pf.pf and l.dossier_id is not null),
        'perdus', (select count(*) from l where l.pf = pf.pf and l.statut = 'Perdu'),
        'depense', case when argent then (select depense from dep where dep.pf = pf.pf) end,
        'clics', case when argent then (select clics from dep where dep.pf = pf.pf) end,
        'impressions', case when argent then (select impressions from dep where dep.pf = pf.pf) end
      ) order by array_position(array['meta', 'google', 'site', 'autre'], pf.pf)) from pf),
    'par_jour', (select jsonb_agg(jsonb_build_object('j', jr.jour,
        'meta', (select count(*) from l where l.pf = 'meta' and (l.arrive at time zone 'Europe/Paris')::date = jr.jour),
        'google', (select count(*) from l where l.pf = 'google' and (l.arrive at time zone 'Europe/Paris')::date = jr.jour),
        'autres', (select count(*) from l where l.pf in ('site', 'autre') and (l.arrive at time zone 'Europe/Paris')::date = jr.jour),
        'dep_meta', case when argent then (select coalesce(sum(depense), 0) from pub_depenses d where d.plateforme = 'meta' and d.jour = jr.jour) end,
        'dep_google', case when argent then (select coalesce(sum(depense), 0) from pub_depenses d where d.plateforme = 'google' and d.jour = jr.jour) end
      ) order by jr.jour) from jr),
    'campagnes', case when argent then (select coalesce(jsonb_agg(c order by (c->>'depense')::numeric desc), '[]'::jsonb) from (
        select jsonb_build_object('pf', plateforme, 'campagne', max(campagne), 'depense', sum(depense), 'clics', sum(clics), 'conversions', sum(conversions)) c
          from pub_depenses where jour >= debut group by plateforme, campagne_id having sum(depense) > 0) z) end,
    'maj', case when argent then (select max(maj_at) from pub_depenses) end
  ) into r;
  return r;
end $$;
revoke all on function public.leads_pub_stats(int, boolean) from public, anon;
grant execute on function public.leads_pub_stats(int, boolean) to authenticated, service_role;


-- ===== 122_saisie_cle.sql =====
-- 28/11/2026 : création de dossier SANS doublon depuis l'app de saisie, même si le réseau coupe (appel en cours sur l'iPhone).
-- Chaque formulaire porte une clé (uuid tiré par le téléphone). Le téléphone peut renvoyer autant de fois qu'il veut :
-- la 1re demande réserve la clé, crée le dossier et l'inscrit ; les suivantes reçoivent le même dossier.
create table if not exists public.saisie_creations (
  cle uuid primary key,
  dossier_id uuid references public.dossiers(id) on delete set null,
  numero text,
  created_at timestamptz not null default now()
);
alter table public.saisie_creations enable row level security;
revoke all on public.saisie_creations from anon, authenticated;
grant all on public.saisie_creations to service_role;
create index if not exists saisie_creations_date_idx on public.saisie_creations (created_at);


-- ===== 123_integrations_etat.sql =====
-- 28/11/2026 : voyant de santé des branchements (LeadGold, dépenses Meta / Google) : dernier essai, réussi ou non, et pourquoi.
create table if not exists public.integrations_etat (
  nom text primary key,
  ok boolean not null,
  detail text,
  essai_at timestamptz not null default now(),
  dernier_ok_at timestamptz
);
alter table public.integrations_etat enable row level security;
revoke all on public.integrations_etat from anon, authenticated;
grant all on public.integrations_etat to service_role;


-- ===== 124_leads_etat.sql =====
-- 28/11/2026 : liste de statuts des leads pour le bureau (app de saisie) + statistiques complètes des leads.
-- etat : où en est l'appel du lead, dans les mots du bureau. leads.statut (ancien champ, utilisé par les relances et le CRM)
-- est tenu à jour automatiquement à partir de etat.
alter table public.leads add column if not exists etat text not null default 'nouveau';
alter table public.leads drop constraint if exists leads_etat_check;
alter table public.leads add constraint leads_etat_check check (etat in
  ('nouveau', 'nrp1', 'nrp2', 'nrp3', 'nrp4', 'nrp5', 'rappeler', 'reflechit', 'pas_assure', 'deja_fait', 'hors_zone', 'faux_numero', 'pas_interesse', 'dossier'));
alter table public.leads add column if not exists etat_at timestamptz;
alter table public.leads add column if not exists premier_appel_at timestamptz;

-- reprise de l'existant
update public.leads set etat = case
    when dossier_id is not null or statut = 'Gagné' then 'dossier'
    when statut = 'Perdu' then 'pas_interesse'
    when statut = 'Injoignable' then 'nrp' || least(5, greatest(1, coalesce(call_count, 1)))::text
    when statut in ('À rappeler', 'Intéressé', 'Contacté') then 'rappeler'
    else 'nouveau' end
  where etat = 'nouveau';
update public.leads set premier_appel_at = coalesce(ouvert_at, last_call_at) where premier_appel_at is null and (ouvert_at is not null or last_call_at is not null);

create or replace function public.leads_etat_statut() returns trigger language plpgsql as
$$ begin
  if tg_op = 'INSERT' and new.etat = 'nouveau' and coalesce(new.statut, 'Nouveau') <> 'Nouveau' then
    new.etat := case new.statut when 'Gagné' then 'dossier' when 'Perdu' then 'pas_interesse' when 'Injoignable' then 'nrp1' else 'rappeler' end;
  end if;
  if tg_op = 'INSERT' or new.etat is distinct from old.etat then
    new.etat_at := now();
    new.statut := case
      when new.etat = 'nouveau' then 'Nouveau'
      when new.etat like 'nrp%' then 'Injoignable'
      when new.etat in ('rappeler', 'reflechit') then 'À rappeler'
      when new.etat = 'dossier' then 'Gagné'
      else 'Perdu' end;
  elsif new.statut is distinct from old.statut and new.etat = old.etat then
    -- un ancien écran a changé le statut : etat suit
    new.etat := case new.statut when 'Gagné' then 'dossier' when 'Perdu' then 'pas_interesse' when 'Injoignable' then 'nrp1'
      when 'À rappeler' then 'rappeler' when 'Nouveau' then 'nouveau' else 'rappeler' end;
    new.etat_at := now();
  end if;
  if new.dossier_id is not null and (tg_op = 'INSERT' or old.dossier_id is null) then new.etat := 'dossier'; new.statut := 'Gagné'; new.etat_at := now(); end if;
  if new.premier_appel_at is null and (new.ouvert_at is not null or new.last_call_at is not null) then new.premier_appel_at := coalesce(new.ouvert_at, new.last_call_at); end if;
  return new;
end $$;
drop trigger if exists leads_etat_statut on public.leads;
create trigger leads_etat_statut before insert or update on public.leads for each row execute function public.leads_etat_statut();

-- statistiques complètes des leads (remplace la version du SQL 121)
create or replace function public.leads_pub_stats(p_jours int default 30, p_argent boolean default true) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare
  j int := greatest(1, least(coalesce(p_jours, 30), 365));
  debut date := (now() at time zone 'Europe/Paris')::date - (j - 1);
  serveur boolean := coalesce(auth.role(), '') = 'service_role' or session_user = 'postgres';
  argent boolean;
  r jsonb;
begin
  if not (serveur or public.is_active()) then raise exception 'Accès refusé'; end if;
  argent := coalesce(p_argent, false) and (serveur or public.is_admin());
  with l as (
    select x.*, coalesce(x.demande_at, x.created_at) as arrive,
      case when x.source ilike '%meta%' or x.source ilike '%facebook%' or x.source ilike '%instagram%' then 'meta'
           when x.source ilike '%google%' then 'google'
           when x.source ilike '%site%' then 'site' else 'autre' end as pf
      from leads x
     where x.kind = 'client' and x.source like 'LeadGold%'
       and (coalesce(x.demande_at, x.created_at) at time zone 'Europe/Paris')::date >= debut),
  dep as (select plateforme pf, sum(depense) depense, sum(impressions) impressions, sum(clics) clics from pub_depenses where jour >= debut group by 1),
  pf as (select unnest(array['meta', 'google', 'site', 'autre']) pf),
  jr as (select (debut + g)::date jour from generate_series(0, j - 1) g),
  tot as (select count(*) n from l)
  select jsonb_build_object(
    'jours', j,
    'total', (select n from tot),
    'dossiers', (select count(*) from l where dossier_id is not null),
    -- 28/11/2026 (SQL 124) : statistiques complètes des leads
    'kpi', jsonb_build_object(
      'auj', (select count(*) from l where (l.arrive at time zone 'Europe/Paris')::date = (now() at time zone 'Europe/Paris')::date),
      'hier', (select count(*) from l where (l.arrive at time zone 'Europe/Paris')::date = (now() at time zone 'Europe/Paris')::date - 1),
      'j7', (select count(*) from l where l.arrive > now() - interval '7 days'),
      'j7_avant', (select count(*) from l where l.arrive <= now() - interval '7 days' and l.arrive > now() - interval '14 days'),
      'a_traiter', (select count(*) from l where l.etat in ('nouveau', 'nrp1', 'nrp2', 'nrp3', 'nrp4', 'nrp5', 'rappeler', 'reflechit') and l.dossier_id is null),
      'jamais_appeles', (select count(*) from l where l.etat = 'nouveau' and l.dossier_id is null),
      'appel_min', (select round((percentile_cont(0.5) within group (order by extract(epoch from (l.premier_appel_at - l.arrive)) / 60))::numeric) from l where l.premier_appel_at >= l.arrive),
      'appel_5min', (select count(*) from l where l.premier_appel_at >= l.arrive and l.premier_appel_at < l.arrive + interval '5 minutes'),
      'appeles', (select count(*) from l where l.premier_appel_at is not null),
      'dossier_h', (select round((percentile_cont(0.5) within group (order by extract(epoch from (d.created_at - l.arrive)) / 3600))::numeric, 1) from l join dossiers d on d.id = l.dossier_id where d.created_at >= l.arrive)),
    'par_etat', (select coalesce(jsonb_object_agg(etat, n), '{}'::jsonb) from (select l.etat, count(*) n from l group by 1) z),
    'heures', (select jsonb_agg(jsonb_build_object('d', d, 'h', h, 'n', n)) from (
        select extract(isodow from l.arrive at time zone 'Europe/Paris')::int d, extract(hour from l.arrive at time zone 'Europe/Paris')::int h, count(*) n from l group by 1, 2) z),
    'dommages', (select coalesce(jsonb_agg(jsonb_build_object('nom', nom, 'n', n) order by n desc), '[]'::jsonb) from (
        select coalesce(nullif(initcap(btrim(l.dommage)), ''), 'Non précisé') nom, count(*) n from l group by 1 order by 2 desc limit 8) z),
    'departements', (select coalesce(jsonb_agg(jsonb_build_object('dep', dep, 'n', n) order by n desc), '[]'::jsonb) from (
        select left(l.code_postal, 2) dep, count(*) n from l where l.code_postal ~ '^[0-9]{5}$' group by 1 order by 2 desc limit 10) z),
    'marques', (select coalesce(jsonb_agg(jsonb_build_object('nom', nom, 'n', n) order by n desc), '[]'::jsonb) from (
        select initcap(m) nom, count(*) n from (
          select case
            when v ~ '(peugeot|^[0-9]{3,4}\b|^p ?[0-9]{3})' then 'peugeot' when v ~ '(renault|clio|megane|mégane|scenic|scénic|captur|twingo|master|kangoo)' then 'renault'
            when v ~ '(citro|c[1-5]\b|berlingo)' then 'citroën' when v ~ '(volkswagen|vw|golf|polo|passat|beetle|tiguan)' then 'volkswagen'
            when v ~ '(bmw|e46|e36|x5|x6)' then 'bmw' when v ~ '(mercedes|classe|viano)' then 'mercedes' when v ~ '(audi|a3|a4|q3)' then 'audi'
            when v ~ '(toyota|prius|chr|c-hr|corolla|camry|yaris)' then 'toyota' when v ~ '(dacia|sandero|duster)' then 'dacia' when v ~ '(fiat|tipo|500|600)' then 'fiat'
            when v ~ '(ford|fiesta|focus)' then 'ford' when v ~ '(nissan|qashqai|juke)' then 'nissan' when v ~ '(kia|ceed|cède)' then 'kia' when v ~ '(hyundai|i40|i20|i30)' then 'hyundai'
            when v ~ '(seat|leon|ibiza|cupra)' then 'seat / cupra' when v ~ '(opel|corsa|astra)' then 'opel' when v ~ '(ds[0-9]|ds )' then 'ds'
            else null end m
          from (select lower(coalesce(l.vehicule, '')) v from l where coalesce(l.vehicule, '') <> '') x) y where m is not null group by 1 order by 2 desc limit 8) z),
    'argent', argent,
    'par_plateforme', (select jsonb_agg(jsonb_build_object(
        'pf', pf.pf,
        'recus', (select count(*) from l where l.pf = pf.pf),
        'pct', (select case when tot.n > 0 then round(100.0 * count(*) / tot.n) end from l, tot where l.pf = pf.pf group by tot.n),
        'appeles', (select count(*) from l where l.pf = pf.pf and (l.ouvert_at is not null or l.call_count > 0 or l.dossier_id is not null)),
        'dossiers', (select count(*) from l where l.pf = pf.pf and l.dossier_id is not null),
        'perdus', (select count(*) from l where l.pf = pf.pf and l.statut = 'Perdu'),
        'a_traiter', (select count(*) from l where l.pf = pf.pf and l.etat in ('nouveau', 'nrp1', 'nrp2', 'nrp3', 'nrp4', 'nrp5', 'rappeler', 'reflechit') and l.dossier_id is null),
        'nrp', (select count(*) from l where l.pf = pf.pf and l.etat like 'nrp%'),
        'depense', case when argent then (select depense from dep where dep.pf = pf.pf) end,
        'clics', case when argent then (select clics from dep where dep.pf = pf.pf) end,
        'impressions', case when argent then (select impressions from dep where dep.pf = pf.pf) end
      ) order by array_position(array['meta', 'google', 'site', 'autre'], pf.pf)) from pf),
    'par_jour', (select jsonb_agg(jsonb_build_object('j', jr.jour,
        'meta', (select count(*) from l where l.pf = 'meta' and (l.arrive at time zone 'Europe/Paris')::date = jr.jour),
        'google', (select count(*) from l where l.pf = 'google' and (l.arrive at time zone 'Europe/Paris')::date = jr.jour),
        'autres', (select count(*) from l where l.pf in ('site', 'autre') and (l.arrive at time zone 'Europe/Paris')::date = jr.jour),
        'dep_meta', case when argent then (select coalesce(sum(depense), 0) from pub_depenses d where d.plateforme = 'meta' and d.jour = jr.jour) end,
        'dep_google', case when argent then (select coalesce(sum(depense), 0) from pub_depenses d where d.plateforme = 'google' and d.jour = jr.jour) end
      ) order by jr.jour) from jr),
    'campagnes', case when argent then (select coalesce(jsonb_agg(c order by (c->>'depense')::numeric desc), '[]'::jsonb) from (
        select jsonb_build_object('pf', plateforme, 'campagne', max(campagne), 'depense', sum(depense), 'clics', sum(clics), 'conversions', sum(conversions)) c
          from pub_depenses where jour >= debut group by plateforme, campagne_id having sum(depense) > 0) z) end,
    'maj', case when argent then (select max(maj_at) from pub_depenses) end
  ) into r;
  return r;
end $$;
revoke all on function public.leads_pub_stats(int, boolean) from public, anon;
grant execute on function public.leads_pub_stats(int, boolean) to authenticated, service_role;

