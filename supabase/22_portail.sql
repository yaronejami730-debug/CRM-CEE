-- Étape 22 : portail client (lien à jeton, sans compte). Rejouable. À lancer après 21_audit_liens.sql.
-- Le portail est une Edge Function (supabase/functions/client-portal) qui utilise la clé de service : ces fonctions ne sont exécutables
-- que par `service_role`. Le client n'a AUCUN accès direct à la base ; il ne voit que les champs du formulaire, l'état de ses photos et leur complétude.
--  * portal_hit            : limitation de fréquence (compteurs par fenêtre, sans adresse IP en clair : l'appelant envoie une empreinte)
--  * portal_open           : jeton (empreinte) → dossier, si le lien est actif et le dossier non clôturé
--  * portal_state          : formulaire, complétude, état de chaque photo (jamais statut, montants, documents, RéseauGlass / GlassConnect)
--  * portal_save_form      : enregistre les champs du formulaire client (liste blanche, validés)
--  * portal_register_photo : enregistre une photo déposée par le client (origine « client », quotas)
--  * review_client_photo   : pré-diagnostic interne (valider / demander une autre photo)
--  * client_completude     : « x/6 éléments reçus » pour l'écran interne

-- ===== Limitation de fréquence =====
create table if not exists public.portal_rate (
  bucket text not null check (length(bucket) <= 100),
  window_start timestamptz not null,
  hits integer not null default 0,
  primary key (bucket, window_start)
);
alter table public.portal_rate enable row level security;   -- aucune policy : fonctions uniquement
revoke all on public.portal_rate from public, anon, authenticated;

create or replace function public.portal_hit(p_bucket text, p_limit integer, p_window_s integer) returns boolean
language plpgsql security definer set search_path = public as
$$ declare w timestamptz; n integer;
begin
  if p_bucket is null or length(p_bucket) > 100 or p_limit is null or p_limit < 1 or p_window_s is null or p_window_s not between 1 and 86400 then
    raise exception 'paramètres invalides';
  end if;
  w := to_timestamp(floor(extract(epoch from now()) / p_window_s) * p_window_s);
  insert into public.portal_rate (bucket, window_start, hits) values (p_bucket, w, 1)
    on conflict (bucket, window_start) do update set hits = public.portal_rate.hits + 1 returning hits into n;
  if random() < 0.02 then delete from public.portal_rate where window_start < now() - interval '2 days'; end if;
  return n <= p_limit;
end $$;

-- ===== Pré-diagnostic : décisions de l'interne sur les photos du client =====
create table if not exists public.client_photo_reviews (
  id uuid primary key default gen_random_uuid(),
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  slot text not null check (slot ~ '^cl_(vin|carte_grise|memo_assurance|bris_[1-6])$'),
  decision text not null check (decision in ('valide', 'a_refaire')),
  message text check (message is null or length(message) between 3 and 300),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  check (decision = 'valide' or message is not null)
);
create index if not exists client_photo_reviews_idx on public.client_photo_reviews (dossier_id, slot, created_at desc);
alter table public.client_photo_reviews enable row level security;
drop policy if exists client_photo_reviews_select on public.client_photo_reviews;
create policy client_photo_reviews_select on public.client_photo_reviews for select to authenticated using (public.is_staff());
revoke all on public.client_photo_reviews from anon;
revoke insert, update, delete on public.client_photo_reviews from authenticated;   -- écriture par review_client_photo uniquement

-- Une décision est un fait : non modifiable
create or replace function public.client_photo_reviews_immutable() returns trigger language plpgsql as
$$ begin raise exception 'décision non modifiable'; end $$;
drop trigger if exists client_photo_reviews_no_change on public.client_photo_reviews;
create trigger client_photo_reviews_no_change before update on public.client_photo_reviews for each row execute function public.client_photo_reviews_immutable();

-- ===== Complétude : 6 éléments attendus (VIN, carte grise, mémo d'assurance, 3 angles du bris de glace) =====
-- statut d'une pièce : manquante · recue · validee · a_refaire (message de l'interne, tant que le client n'a pas redéposé)
create or replace function public.portal_completude(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare
  slots text[] := array['cl_vin', 'cl_carte_grise', 'cl_memo_assurance', 'cl_bris_1', 'cl_bris_2', 'cl_bris_3', 'cl_bris_4', 'cl_bris_5', 'cl_bris_6'];
  s text; n integer; lastp timestamptz; r public.client_photo_reviews; st text; msg text;
  out jsonb := '[]'::jsonb; recus integer := 0; d public.dossiers; formok boolean;
begin
  foreach s in array slots loop
    select count(*), max(p.server_time) into n, lastp from public.photos p where p.dossier_id = p_dossier and p.step_key = s and p.origine = 'client';
    select * into r from public.client_photo_reviews x where x.dossier_id = p_dossier and x.slot = s order by x.created_at desc limit 1;
    st := case when n = 0 then 'manquante' else 'recue' end; msg := null;
    if found and (lastp is null or r.created_at >= lastp) then
      if r.decision = 'a_refaire' then st := 'a_refaire'; msg := r.message; elsif n > 0 then st := 'validee'; end if;
    end if;
    if array_position(slots, s) <= 6 and n > 0 and st <> 'a_refaire' then recus := recus + 1; end if;
    out := out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('slot', s, 'photos', n, 'statut', st, 'message', msg)));
  end loop;
  select * into d from public.dossiers where id = p_dossier;
  formok := coalesce(btrim(d.client_nom), '') <> '' and coalesce(btrim(d.client_prenom), '') <> '' and coalesce(btrim(d.client_email), '') <> ''
        and coalesce(btrim(d.client_telephone), '') <> '' and coalesce(btrim(d.client_adresse), '') <> '' and coalesce(d.plaque, '') <> ''
        and coalesce(btrim(d.assureur), '') <> '' and coalesce(btrim(d.n_contrat), '') <> '';
  return jsonb_build_object('recus', recus, 'attendus', 6, 'form_ok', formok, 'slots', out);
end $$;

create or replace function public.client_completude(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ begin
  if not public.is_staff() then raise exception 'accès refusé'; end if;
  return public.portal_completude(p_dossier);
end $$;

-- ===== Portail =====
create or replace function public.portal_open(p_hash text) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare t public.client_tokens;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into t from public.client_tokens where token_hash = p_hash and revoked_at is null and expires_at > now();
  if not found then return null; end if;
  if public.dossier_closed(t.dossier_id) then return null; end if;
  update public.client_tokens set last_used_at = now(), use_count = use_count + 1 where id = t.id;
  return jsonb_build_object('token_id', t.id, 'dossier_id', t.dossier_id, 'expires_at', t.expires_at);
end $$;

create or replace function public.portal_state(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare d public.dossiers;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found then return null; end if;
  return jsonb_build_object(
    'form', jsonb_build_object('nom', d.client_nom, 'prenom', d.client_prenom, 'email', d.client_email, 'telephone', d.client_telephone,
      'adresse', d.client_adresse, 'immatriculation', d.plaque, 'vin', d.vin, 'assureur', d.assureur, 'n_contrat', d.n_contrat,
      'contexte_sinistre', d.contexte_sinistre),
    'completude', public.portal_completude(p_dossier));
end $$;

-- Liste blanche des champs ; une valeur vide n'efface jamais une donnée existante
create or replace function public.portal_save_form(p_dossier uuid, p_form jsonb) returns void
language plpgsql security definer set search_path = public as
$$ declare
  v_nom text; v_prenom text; v_email text; v_tel text; v_adr text; v_plaque text; v_vin text; v_ass text; v_contrat text; v_ctx text;
  champs text[] := array[]::text[];
  g constant text := 'Valeur invalide : ';
begin
  if p_form is null or jsonb_typeof(p_form) <> 'object' then raise exception 'Formulaire invalide'; end if;
  if not exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  v_nom := nullif(btrim(p_form ->> 'nom'), ''); v_prenom := nullif(btrim(p_form ->> 'prenom'), '');
  v_email := lower(nullif(btrim(p_form ->> 'email'), '')); v_tel := nullif(btrim(p_form ->> 'telephone'), '');
  v_adr := nullif(btrim(p_form ->> 'adresse'), ''); v_plaque := upper(nullif(btrim(p_form ->> 'immatriculation'), ''));
  v_vin := upper(nullif(btrim(p_form ->> 'vin'), '')); v_ass := nullif(btrim(p_form ->> 'assureur'), '');
  v_contrat := nullif(btrim(p_form ->> 'n_contrat'), ''); v_ctx := nullif(btrim(p_form ->> 'contexte_sinistre'), '');
  if v_nom is not null and length(v_nom) > 120 then raise exception '%nom', g; end if;
  if v_prenom is not null and length(v_prenom) > 120 then raise exception '%prénom', g; end if;
  if v_email is not null and (length(v_email) > 254 or v_email !~ '^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$') then raise exception '%e-mail', g; end if;
  if v_tel is not null and (length(v_tel) > 30 or v_tel !~ '^[0-9+ .()-]{6,30}$') then raise exception '%téléphone', g; end if;
  if v_adr is not null and length(v_adr) > 300 then raise exception '%adresse', g; end if;
  if v_plaque is not null and v_plaque !~ '^[A-Z]{2}-[0-9]{3}-[A-Z]{2}$' then raise exception '%immatriculation (format AA-123-AA)', g; end if;
  if v_vin is not null and v_vin !~ '^[A-HJ-NPR-Z0-9]{17}$' then raise exception '%VIN (17 caractères, sans I, O ni Q)', g; end if;
  if v_ass is not null and length(v_ass) > 120 then raise exception '%assureur', g; end if;
  if v_contrat is not null and length(v_contrat) > 60 then raise exception '%numéro de contrat', g; end if;
  if v_ctx is not null and length(v_ctx) > 4000 then raise exception '%contexte du sinistre', g; end if;

  if v_nom is not null then champs := array_append(champs, 'nom'); end if;
  if v_prenom is not null then champs := array_append(champs, 'prenom'); end if;
  if v_email is not null then champs := array_append(champs, 'email'); end if;
  if v_tel is not null then champs := array_append(champs, 'telephone'); end if;
  if v_adr is not null then champs := array_append(champs, 'adresse'); end if;
  if v_plaque is not null then champs := array_append(champs, 'immatriculation'); end if;
  if v_vin is not null then champs := array_append(champs, 'vin'); end if;
  if v_ass is not null then champs := array_append(champs, 'assureur'); end if;
  if v_contrat is not null then champs := array_append(champs, 'n_contrat'); end if;
  if v_ctx is not null then champs := array_append(champs, 'contexte_sinistre'); end if;
  if array_length(champs, 1) is null then return; end if;

  update public.dossiers set client_nom = coalesce(v_nom, client_nom), client_prenom = coalesce(v_prenom, client_prenom),
         client_email = coalesce(v_email, client_email), client_telephone = coalesce(v_tel, client_telephone),
         client_adresse = coalesce(v_adr, client_adresse), plaque = coalesce(v_plaque, plaque), vin = coalesce(v_vin, vin),
         assureur = coalesce(v_ass, assureur), n_contrat = coalesce(v_contrat, n_contrat), contexte_sinistre = coalesce(v_ctx, contexte_sinistre)
   where id = p_dossier;
  -- Pas de valeur dans le journal (RGPD) : seulement les champs renseignés. user_id null = le client, via son lien.
  insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, null, 'saisie_client', jsonb_build_object('champs', to_jsonb(champs)));
end $$;

create or replace function public.portal_register_photo(p_dossier uuid, p_id uuid, p_slot text, p_sha text, p_ua text default null) returns void
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers; label text;
begin
  if p_slot is null or p_slot !~ '^cl_(vin|carte_grise|memo_assurance|bris_[1-6])$' then raise exception 'Pièce inconnue'; end if;
  if p_sha is null or p_sha !~ '^[0-9a-f]{64}$' then raise exception 'empreinte invalide'; end if;
  select * into d from public.dossiers where id = p_dossier;
  if not found then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  if (select count(*) from public.photos where dossier_id = p_dossier and origine = 'client') >= 24 then raise exception 'Limite de photos atteinte pour ce dossier'; end if;
  if (select count(*) from public.photos where dossier_id = p_dossier and step_key = p_slot and origine = 'client') >= 4 then raise exception 'Trop de photos pour cette pièce'; end if;
  label := case p_slot when 'cl_vin' then 'VIN (client)' when 'cl_carte_grise' then 'Carte grise (client)' when 'cl_memo_assurance' then 'Mémo d''assurance (client)'
    else 'Bris de glace (client) ' || right(p_slot, 1) end;
  -- Le fichier est unique (pas de version incrustée) : les deux chemins pointent vers lui. Le navigateur du client est celui de la requête.
  insert into public.photos (id, dossier_id, step_key, step_label, user_id, plaque, numero, path_original, path_stamped, sha256, device_time, origine, phase, user_agent)
  values (p_id, p_dossier, p_slot, label, null, coalesce(d.plaque, 'SANS PLAQUE'), d.numero,
          p_dossier::text || '/' || p_id::text || '/original.jpg', p_dossier::text || '/' || p_id::text || '/original.jpg', p_sha, now(), 'client', 'client', left(p_ua, 300));
end $$;

-- ===== Pré-diagnostic (interne) =====
create or replace function public.review_client_photo(p_dossier uuid, p_slot text, p_decision text, p_message text default null) returns void
language plpgsql security definer set search_path = public as
$$ begin
  if not public.is_staff() then raise exception 'accès refusé'; end if;
  if p_decision not in ('valide', 'a_refaire') then raise exception 'décision invalide'; end if;
  if p_decision = 'a_refaire' and length(btrim(coalesce(p_message, ''))) < 3 then raise exception 'Explique au client ce qu''il doit refaire (3 caractères minimum)'; end if;
  if not exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  insert into public.client_photo_reviews (dossier_id, slot, decision, message)
    values (p_dossier, p_slot, p_decision, case when p_decision = 'a_refaire' then left(btrim(p_message), 300) end);
  insert into public.audit_log (dossier_id, user_id, action, details)
    values (p_dossier, auth.uid(), 'diagnostic_photo', jsonb_build_object('piece', p_slot, 'decision', p_decision));
end $$;

-- ===== Droits d'exécution : le portail ne passe que par la clé de service ; l'interne par ses deux fonctions =====
revoke execute on function public.portal_hit(text, integer, integer), public.portal_open(text), public.portal_state(uuid),
  public.portal_save_form(uuid, jsonb), public.portal_register_photo(uuid, uuid, text, text, text), public.portal_completude(uuid),
  public.client_completude(uuid), public.review_client_photo(uuid, text, text, text), public.client_photo_reviews_immutable()
  from public, anon, authenticated;
do $g$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.portal_hit(text, integer, integer), public.portal_open(text), public.portal_state(uuid),
      public.portal_save_form(uuid, jsonb), public.portal_register_photo(uuid, uuid, text, text, text), public.portal_completude(uuid) to service_role;
  end if;
end $g$;
grant execute on function public.client_completude(uuid), public.review_client_photo(uuid, text, text, text) to authenticated;
