-- À coller en une fois dans Supabase → SQL Editor (projet EPPBRISE), puis « Run ». Contient 69 à 75 dans l'ordre. Rejouable.

-- ======================================== 69_relance_unique.sql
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

-- ======================================== 70_une_photo_obligatoire.sql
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

-- ======================================== 71_vue_technicien_lieu.sql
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

-- ======================================== 72_retrait_appels_prospection.sql
-- Étape 72 : les écrans « Appels » et « Prospection » sont supprimés du CRM (21/11/2026, plus de leads ni de landing).
-- On retire leurs droits des rôles pour que Réglages › Rôles n'affiche plus de cases mortes. Rejouable. Après 71.
-- Les données (leads, lead_calls, oppositions) ne sont PAS touchées ; le rôle « telepro » reste (vide) tant que des comptes peuvent y être rattachés.
-- Lancé depuis l'éditeur SQL (auth.uid() nul) : le verrou roles_guard laisse passer, y compris pour le Super administrateur.
update public.roles
   set permissions = array_remove(array_remove(permissions, 'appels'), 'prospection')
 where permissions && array['appels', 'prospection'];

-- ======================================== 73_messagerie_dossier.sql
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

-- ======================================== 74_suivi_lien.sql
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

-- ======================================== 75_lien_unique.sql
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
