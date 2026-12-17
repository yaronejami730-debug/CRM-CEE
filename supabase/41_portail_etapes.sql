-- Étape 41 : portail client en parcours guidé (date du sinistre → carte grise → assurance → 3 photos → déclaration). Rejouable. Après 40_relance_lead.sql.
-- 1. dossiers.vitrage : vitrage endommagé, renseigné par l'OPÉRATEUR (défaut pare-brise), jamais par le client ; le portail l'affiche pour adapter
--    ses consignes photo. dossiers.circonstance_tags : mots-clés de circonstance choisis par l'opérateur (statistiques), facultatif.
-- 2. portal_state : expose date_sinistre et vitrage ; portal_save_form accepte date_sinistre (ISO, pas dans le futur à Paris, ≤ 2 ans) et n'accepte
--    plus contexte_sinistre (rédigé par l'opérateur) ; vitrage y est ignoré.
-- 3. portal_completude : date_ok ; portal_auto_advance (« Infos client reçues ») et portal_declare exigent la date, les 5 pièces et aucune pièce
--    « à refaire » (contrôle serveur, plus seulement le bouton).
-- 4. portal_reset efface aussi la date (le vitrage, saisie opérateur, est conservé).
-- 5. photos.qualite : contrôles qualité faits sur le téléphone (netteté, lumière, alertes, « envoyée quand même »), transmis à l'envoi ; l'équipe voit un ⚠.
--    portal_register_photo gagne p_meta (nouvelle signature) et relabellise les 3 photos (gros plan / plan large / intérieur).
-- 6. dossiers_tech expose vitrage (le technicien sait quel vitrage il pose) ; portal_suivi : calibrage « non requis » si vitrage ≠ pare-brise.
alter table public.dossiers add column if not exists vitrage text not null default 'pare_brise';
alter table public.dossiers drop constraint if exists dossiers_vitrage_chk;
alter table public.dossiers add constraint dossiers_vitrage_chk check (vitrage in ('pare_brise', 'vitre_avant_gauche', 'vitre_avant_droite', 'vitre_arriere_gauche', 'vitre_arriere_droite', 'lunette_arriere'));
alter table public.dossiers add column if not exists circonstance_tags text[];
alter table public.dossiers drop constraint if exists dossiers_circonstance_tags_chk;
alter table public.dossiers add constraint dossiers_circonstance_tags_chk check (circonstance_tags is null or (coalesce(array_length(circonstance_tags, 1), 0) <= 20 and length(array_to_string(circonstance_tags, ',')) <= 400));

alter table public.photos add column if not exists qualite jsonb;
alter table public.photos drop constraint if exists photos_qualite_chk;
alter table public.photos add constraint photos_qualite_chk check (qualite is null or (jsonb_typeof(qualite) = 'object' and pg_column_size(qualite) <= 2048));

-- ===== État du portail : assureur, date du sinistre, vitrage (lecture seule), indicateurs, déclaration, complétude =====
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
    'declared_at', d.client_declared_at,
    'completude', public.portal_completude(p_dossier));
end $$;

-- ===== Saisie du client : liste blanche (+ date_sinistre, − contexte_sinistre) ; une valeur vide n'efface jamais une donnée =====
create or replace function public.portal_save_form(p_dossier uuid, p_form jsonb) returns void
language plpgsql security definer set search_path = public as
$$ declare
  v_nom text; v_prenom text; v_email text; v_tel text; v_adr text; v_plaque text; v_vin text; v_ass text; v_contrat text; v_date_txt text; v_date date;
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
  if array_length(champs, 1) is null then return; end if;

  update public.dossiers set client_nom = coalesce(v_nom, client_nom), client_prenom = coalesce(v_prenom, client_prenom),
         client_email = coalesce(v_email, client_email), client_telephone = coalesce(v_tel, client_telephone),
         client_adresse = coalesce(v_adr, client_adresse), plaque = coalesce(v_plaque, plaque), vin = coalesce(v_vin, vin),
         assureur = coalesce(v_ass, assureur), n_contrat = coalesce(v_contrat, n_contrat), date_sinistre = coalesce(v_date, date_sinistre)
   where id = p_dossier;
  insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, null, 'saisie_client', jsonb_build_object('champs', to_jsonb(champs)));
end $$;

-- ===== Complétude : 5 pièces (carte grise, attestation, 3 photos) + date_ok =====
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
    if array_position(slots, s) <= 5 and n > 0 and st <> 'a_refaire' then recus := recus + 1; end if;
    out := out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('slot', s, 'photos', n, 'statut', st, 'message', msg)));
  end loop;
  select * into d from public.dossiers where id = p_dossier;
  formok := coalesce(btrim(d.client_nom), '') <> '' and coalesce(btrim(d.client_prenom), '') <> '' and coalesce(btrim(d.client_email), '') <> ''
        and coalesce(btrim(d.client_telephone), '') <> '' and coalesce(btrim(d.client_adresse), '') <> '' and coalesce(d.plaque, '') <> ''
        and coalesce(btrim(d.assureur), '') <> '' and coalesce(btrim(d.n_contrat), '') <> '';
  return jsonb_build_object('recus', recus, 'attendus', 5, 'form_ok', formok, 'date_ok', d.date_sinistre is not null, 'slots', out);
end $$;

-- ===== « Infos client reçues » : formulaire, 5 pièces ET date du sinistre =====
create or replace function public.portal_auto_advance(p_dossier uuid) returns text
language plpgsql security definer set search_path = public as
$$ declare c jsonb; cur text;
begin
  select statut into cur from public.dossiers where id = p_dossier;
  if cur is distinct from 'Nouveau' then return cur; end if;
  c := public.portal_completude(p_dossier);
  if (c ->> 'recus')::int >= (c ->> 'attendus')::int and (c ->> 'form_ok')::boolean and (c ->> 'date_ok')::boolean then
    update public.dossiers set statut = 'Infos client reçues' where id = p_dossier;
    return 'Infos client reçues';
  end if;
  return cur;
end $$;

-- ===== Déclaration : contrôle serveur (date, 5 pièces, rien « à refaire ») ; idempotente une fois datée =====
create or replace function public.portal_declare(p_dossier uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers; first boolean := false; c jsonb; manque text[] := array[]::text[]; s jsonb; k text;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found then raise exception 'dossier introuvable'; end if;
  if d.client_declared_at is null then
    if d.date_sinistre is null then raise exception 'Indiquez la date du sinistre.'; end if;
    c := public.portal_completude(p_dossier);
    -- dans l'ordre du parcours : carte grise, attestation, gros plan (cl_bris_2), plan large (cl_bris_1), intérieur (cl_bris_3)
    foreach k in array array['cl_carte_grise', 'cl_memo_assurance', 'cl_bris_2', 'cl_bris_1', 'cl_bris_3'] loop
      select x into s from jsonb_array_elements(c -> 'slots') x where x ->> 'slot' = k;
      if s is null or (s ->> 'photos')::int = 0 or (s ->> 'statut') = 'a_refaire' then
        manque := array_append(manque, case k when 'cl_carte_grise' then 'la carte grise' when 'cl_memo_assurance' then 'l''attestation d''assurance'
          when 'cl_bris_2' then 'la photo gros plan' when 'cl_bris_1' then 'la photo plan large' else 'la photo intérieur' end);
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

-- ===== Réinitialisation (interne) : la date du sinistre repart aussi ; le vitrage (saisie opérateur) reste =====
create or replace function public.portal_reset(p_dossier uuid, p_by uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare photo_paths text[]; doc_items jsonb; n_photos int; n_docs int;
begin
  if not exists (select 1 from public.dossiers where id = p_dossier) then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  if coalesce((select public.statut_ordre(d.statut) from public.dossiers d where d.id = p_dossier), 0) > coalesce(public.statut_ordre('Infos client reçues'), 20) then
    raise exception 'Réinitialisation impossible : l''intervention est déjà planifiée ou commencée';
  end if;
  select coalesce(array_agg(x), array[]::text[]) into photo_paths
    from (select unnest(array[p.path_original, p.path_stamped]) as x from public.photos p where p.dossier_id = p_dossier and p.origine = 'client') s where x is not null;
  select coalesce(jsonb_agg(jsonb_build_object('bucket', bucket, 'path', path)), '[]'::jsonb) into doc_items
    from public.dossier_documents where dossier_id = p_dossier and kind in ('attestation_client', 'carte_grise_client');
  delete from public.client_photo_reviews where dossier_id = p_dossier;
  delete from public.photos where dossier_id = p_dossier and origine = 'client'; get diagnostics n_photos = row_count;
  delete from public.dossier_documents where dossier_id = p_dossier and kind in ('attestation_client', 'carte_grise_client'); get diagnostics n_docs = row_count;
  update public.client_tokens set revoked_at = now(), revoked_by = p_by where dossier_id = p_dossier and kind = 'suivi' and revoked_at is null;
  update public.client_tokens set expires_at = greatest(expires_at, now() + interval '7 days') where dossier_id = p_dossier and kind = 'portail' and revoked_at is null;
  update public.dossiers set client_declared_at = null, assureur = null, n_contrat = null, n_sinistre = null, plaque = null, vin = null, marque = null, modele = null,
         annee = null, client_adresse = null, contexte_sinistre = null, date_sinistre = null, statut = 'Nouveau', statut_change_at = now()
   where id = p_dossier;
  insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, p_by, 'portail_reinitialise', jsonb_build_object('photos', n_photos, 'documents', n_docs));
  return jsonb_build_object('photos', n_photos, 'documents', n_docs, 'photo_paths', to_jsonb(photo_paths), 'docs', doc_items,
    'lien_actif', exists (select 1 from public.client_tokens where dossier_id = p_dossier and kind = 'portail' and revoked_at is null and expires_at > now()));
end $$;

-- ===== Photo du client : + métadonnées de qualité (clés en liste blanche, nombres bornés) ; nouveaux libellés des 3 photos =====
drop function if exists public.portal_register_photo(uuid, uuid, text, text, text);
create or replace function public.portal_register_photo(p_dossier uuid, p_id uuid, p_slot text, p_sha text, p_ua text default null, p_meta jsonb default null) returns void
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers; label text; q jsonb := null; w int := null; h int := null; mode text := null; a jsonb; alertes jsonb := '[]'::jsonb;
begin
  if p_slot is null or p_slot !~ '^cl_(vin|carte_grise|memo_assurance|bris_[1-6])$' then raise exception 'Pièce inconnue'; end if;
  if p_sha is null or p_sha !~ '^[0-9a-f]{64}$' then raise exception 'empreinte invalide'; end if;
  select * into d from public.dossiers where id = p_dossier;
  if not found then raise exception 'dossier introuvable'; end if;
  if public.dossier_closed(p_dossier) then raise exception 'Dossier clôturé'; end if;
  if (select count(*) from public.photos where dossier_id = p_dossier and origine = 'client') >= 30 then raise exception 'Limite de photos atteinte pour ce dossier'; end if;
  if (select count(*) from public.photos where dossier_id = p_dossier and step_key = p_slot and origine = 'client') >= 4 then raise exception 'Trop de photos pour cette pièce'; end if;
  label := case p_slot when 'cl_vin' then 'VIN (client)' when 'cl_carte_grise' then 'Carte grise (client)' when 'cl_memo_assurance' then 'Attestation d''assurance (client)'
    when 'cl_bris_2' then 'Gros plan de l''impact (client)' when 'cl_bris_1' then 'Plan large (client)' when 'cl_bris_3' then 'Intérieur (client)'
    else 'Photo supplémentaire (client) ' || (right(p_slot, 1)::int - 3)::text end;
  if p_meta is not null and jsonb_typeof(p_meta) = 'object' and pg_column_size(p_meta) <= 2048 then
    if jsonb_typeof(p_meta -> 'w') = 'number' and (p_meta ->> 'w')::numeric between 1 and 20000 then w := (p_meta ->> 'w')::numeric::int; end if;
    if jsonb_typeof(p_meta -> 'h') = 'number' and (p_meta ->> 'h')::numeric between 1 and 20000 then h := (p_meta ->> 'h')::numeric::int; end if;
    if p_meta ->> 'mode' in ('camera', 'galerie') then mode := p_meta ->> 'mode'; end if;
    if jsonb_typeof(p_meta -> 'alertes') = 'array' then
      for a in select * from jsonb_array_elements(p_meta -> 'alertes') limit 8 loop
        if jsonb_typeof(a) = 'string' and (a #>> '{}') in ('flou', 'sombre', 'reflets', 'petite') then alertes := alertes || a; end if;
      end loop;
    end if;
    q := jsonb_strip_nulls(jsonb_build_object(
      'nettete', case when jsonb_typeof(p_meta -> 'nettete') = 'number' then least(greatest((p_meta ->> 'nettete')::numeric, 0), 10) end,
      'lumi', case when jsonb_typeof(p_meta -> 'lumi') = 'number' then least(greatest((p_meta ->> 'lumi')::numeric, 0), 255) end,
      'crames', case when jsonb_typeof(p_meta -> 'crames') = 'number' then least(greatest((p_meta ->> 'crames')::numeric, 0), 1) end,
      'alertes', case when jsonb_array_length(alertes) > 0 then alertes end,
      'quand_meme', case when jsonb_typeof(p_meta -> 'quand_meme') = 'boolean' then (p_meta -> 'quand_meme')::boolean end,
      'source_px', case when jsonb_typeof(p_meta -> 'source_px') = 'array' and jsonb_array_length(p_meta -> 'source_px') = 2
        and jsonb_typeof(p_meta -> 'source_px' -> 0) = 'number' and jsonb_typeof(p_meta -> 'source_px' -> 1) = 'number'
        then jsonb_build_array(least(greatest((p_meta -> 'source_px' ->> 0)::numeric, 0), 100000)::int, least(greatest((p_meta -> 'source_px' ->> 1)::numeric, 0), 100000)::int) end,
      'vitrage', d.vitrage));
    if q = '{}'::jsonb then q := null; end if;
  end if;
  insert into public.photos (id, dossier_id, step_key, step_label, user_id, plaque, numero, path_original, path_stamped, sha256, device_time, origine, phase, user_agent, width, height, capture_mode, qualite)
  values (p_id, p_dossier, p_slot, label, null, coalesce(d.plaque, 'SANS PLAQUE'), d.numero,
          p_dossier::text || '/' || p_id::text || '/original.jpg', p_dossier::text || '/' || p_id::text || '/original.jpg', p_sha, now(), 'client', 'client', left(p_ua, 300), w, h, mode, q);
end $$;

-- ===== Vue du technicien : + vitrage (en fin de liste) =====
drop view if exists public.dossiers_tech;
create view public.dossiers_tech with (security_barrier = true) as
select d.id, d.numero, s.technicien as statut_technicien, d.statut_change_at, d.technicien_id, d.created_at, d.updated_at,
       d.plaque, d.vin, d.marque, d.modele, d.annee, d.finition, d.equipements,
       d.client_nom, d.client_prenom, d.client_telephone, d.client_adresse,
       d.ref_pare_brise, d.date_intervention, d.heure_intervention, d.creneau, d.calibrage_requis, d.calibrage_statut,
       d.calibration_status, d.calibration_note, d.calibration_at,
       d.sent_to_tech_at, d.tech_seen_at, d.tech_done_at, d.sent_to_calibreur_at,
       case when d.franchise is not null then 0::numeric end as franchise,
       case when d.date_declaration is not null then date '1970-01-01' end as date_declaration,
       d.calibration_conforme,
       d.vitrage
  from public.dossiers d
  left join public.statuts s on s.key = d.statut
 where d.technicien_id = auth.uid() and public.is_active();
revoke all on public.dossiers_tech from public, anon, authenticated;
grant select on public.dossiers_tech to authenticated;

-- ===== Suivi : calibrage « non requis » quand le vitrage n'est pas le pare-brise =====
create or replace function public.portal_suivi(p_hash text) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare t public.client_tokens; d public.dossiers; ordre integer; adas boolean; planifie integer; avant integer; pose integer;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into t from public.client_tokens where token_hash = p_hash and kind = 'suivi' and revoked_at is null and expires_at > now();
  if not found then return null; end if;
  select * into d from public.dossiers where id = t.dossier_id;
  if not found or d.purged_at is not null then return null; end if;
  update public.client_tokens set last_used_at = now(), use_count = use_count + 1 where id = t.id;
  ordre := coalesce(public.statut_ordre(d.statut), 0);
  planifie := coalesce(public.statut_ordre('Planifié'), 30); avant := coalesce(public.statut_ordre('Avant pose'), 55); pose := coalesce(public.statut_ordre('Posé'), 80);
  adas := d.vitrage = 'pare_brise' and ((d.equipements ->> 'camera_adas') = 'oui' or coalesce(d.calibrage_requis, false));
  return jsonb_build_object(
    'numero', d.numero, 'prenom', d.client_prenom, 'annule', d.statut = 'Annulé', 'expires_at', t.expires_at,
    'etapes', jsonb_build_array(
      jsonb_build_object('key', 'declaration', 'label', 'Déclaration du sinistre',
        'etat', case when d.client_declared_at is not null then 'fait' else 'en_cours' end, 'date', d.client_declared_at),
      jsonb_build_object('key', 'intervention', 'label', 'Programmation de l''intervention',
        'etat', case when d.statut = 'Clos' or ordre >= planifie or d.date_intervention is not null then 'fait' else 'a_venir' end,
        'date', d.date_intervention, 'creneau', d.creneau, 'realisee', d.statut = 'Clos' or ordre >= pose, 'en_cours', ordre >= avant and ordre < pose),
      jsonb_build_object('key', 'calibrage', 'label', 'Programmation du calibrage',
        'etat', case when not adas then 'non_requis' when d.calibration_at is not null or d.sent_to_calibreur_at is not null or d.statut = 'Clos' then 'fait' else 'a_venir' end,
        'date', coalesce(d.calibration_at, d.sent_to_calibreur_at), 'realisee', d.calibration_at is not null),
      jsonb_build_object('key', 'cloture', 'label', 'Clôture du dossier',
        'etat', case when d.statut = 'Clos' then 'fait' else 'a_venir' end, 'date', case when d.statut = 'Clos' then d.statut_change_at end)));
end $$;

-- ===== Droits : portail par la clé de service seulement =====
revoke all on function public.portal_state(uuid), public.portal_save_form(uuid, jsonb), public.portal_completude(uuid), public.portal_auto_advance(uuid),
  public.portal_declare(uuid), public.portal_reset(uuid, uuid), public.portal_register_photo(uuid, uuid, text, text, text, jsonb), public.portal_suivi(text)
  from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_state(uuid), public.portal_save_form(uuid, jsonb), public.portal_completude(uuid), public.portal_auto_advance(uuid),
    public.portal_declare(uuid), public.portal_reset(uuid, uuid), public.portal_register_photo(uuid, uuid, text, text, text, jsonb), public.portal_suivi(text) to service_role; end if; end $$;
