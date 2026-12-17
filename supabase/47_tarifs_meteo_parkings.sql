-- Étape 47 : tarif du technicien partenaire par commune, météo du rendez-vous, parkings couverts. Rejouable. Après 45_equipe_et_leads.sql.
--  1. Réglages par défaut (app_settings) : « tarifs » (gazole, créneau, base de calcul, simulations, palier) et « meteo » (seuils pluie / froid).
--  2. partenaires_tarif : fiche du partenaire (point de départ géocodé, prix min / max, tournées, consommation, hauteur du véhicule) et sa grille
--     de prix par commune (jsonb, calculée par le navigateur avec src/vendor/tarif-technicien.js ; grille_params garde les réglages du calcul
--     pour savoir quand elle est périmée).
--  3. dossiers : adresse géocodée du rendez-vous, heure de fin, parking choisi, prix partenaire FIGÉ (prix_fige_at posé par le serveur ; seul
--     le super administrateur peut le modifier), dernier verdict météo, SMS du lieu (préparé la veille, envoyé après validation de l'équipe).
--  4. parkings (+ retours du technicien) : statuts confirme / officiel / osm / a_verifier / terrain / ko. Retour terrain par parking_retour :
--     un « non » (parking inutilisable ou hauteur insuffisante) le passe en ko, deux « oui » le passent en terrain.
--  5. meteo_checks : historique de chaque vérification météo (probabilité max, mm, température, verdict, alerte).
--  6. partner_billing : ligne « à facturer par le partenaire » créée quand l'intervention est terminée (prix figé) + partner_recap (mois).
--  7. Planification : schedule_meteo_recheck (pg_cron + pg_net, appel horaire de la fonction Edge meteo-recheck qui agit à 7 h et 18 h, heure de Paris).
-- Retour arrière : supabase/down/47_tarifs_meteo_parkings.down.sql. Les 490 parkings de départ : 47_parkings_donnees.sql.

-- ===== 1. Réglages par défaut =====
insert into public.app_settings (key, value) values
  ('tarifs', '{"gazole": 1.75, "creneau": "journee", "base": "temps", "simulations": 500, "pas": 1}'::jsonb),
  ('meteo', '{"seuilProba": 40, "seuilMm": 0.3, "tempMin": 5}'::jsonb)
on conflict (key) do nothing;

-- ===== 2. Partenaires =====
create table if not exists public.partenaires_tarif (
  contact_id uuid primary key references public.contacts(id) on delete cascade,
  raison_sociale text, siret text,
  adresse_depart text, depart_lat double precision, depart_lon double precision,
  prix_min numeric(7,2) not null default 70, prix_max numeric(7,2) not null default 85,
  interventions_min smallint not null default 1, interventions_max smallint not null default 3,
  conso numeric(4,1) not null default 9, hauteur_m numeric(3,2) not null default 2.00,
  grille jsonb, grille_params jsonb, grille_calculee_at timestamptz,
  updated_at timestamptz not null default now(), updated_by uuid default auth.uid(),
  constraint partenaires_tarif_chk check (
    prix_min >= 0 and prix_max >= prix_min and prix_max <= 1000
    and interventions_min between 1 and 5 and interventions_max between interventions_min and 5
    and conso between 1 and 40 and hauteur_m between 1.2 and 4.5
    and (siret is null or siret ~ '^[0-9]{14}$')
    and (depart_lat is null or depart_lat between 40 and 52) and (depart_lon is null or depart_lon between -6 and 10)
    and length(coalesce(raison_sociale, '')) <= 200 and length(coalesce(adresse_depart, '')) <= 300)
);
alter table public.partenaires_tarif enable row level security;
drop policy if exists partenaires_tarif_staff on public.partenaires_tarif;
create policy partenaires_tarif_staff on public.partenaires_tarif for all to authenticated using (public.is_staff()) with check (public.is_staff());

create or replace function public.partenaires_tarif_touch() returns trigger language plpgsql as
$$ begin new.updated_at := now(); return new; end $$;
drop trigger if exists partenaires_tarif_touch on public.partenaires_tarif;
create trigger partenaires_tarif_touch before update on public.partenaires_tarif for each row execute function public.partenaires_tarif_touch();

-- ===== 4. Parkings (avant dossiers : le rendez-vous y fait référence) =====
create table if not exists public.parkings (
  id uuid primary key default gen_random_uuid(),
  nom text not null check (length(btrim(nom)) between 1 and 200),
  commune text, dep text, adresse text,
  lat double precision not null check (lat between 40 and 52), lon double precision not null check (lon between -6 and 10),
  type text not null default 'Souterrain' check (type in ('Souterrain', 'À étages', 'Couvert')),
  hauteur_cm integer check (hauteur_cm is null or hauteur_cm between 100 and 600), places integer check (places is null or places between 0 and 20000),
  sources text[] not null default '{}',
  statut text not null default 'a_verifier' check (statut in ('confirme', 'officiel', 'osm', 'a_verifier', 'terrain', 'ko')),
  verifie_le date, verif_source text, remarque text,
  created_at timestamptz not null default now(), created_by uuid default auth.uid(), updated_at timestamptz not null default now(),
  constraint parkings_limits_chk check (length(coalesce(commune, '')) <= 120 and length(coalesce(adresse, '')) <= 300 and length(coalesce(verif_source, '')) <= 500 and length(coalesce(remarque, '')) <= 1000)
);
create unique index if not exists parkings_uq on public.parkings (nom, commune, lat, lon);
create index if not exists parkings_statut_idx on public.parkings (statut);
alter table public.parkings enable row level security;
drop policy if exists parkings_staff on public.parkings;
create policy parkings_staff on public.parkings for all to authenticated using (public.is_staff()) with check (public.is_staff());

create or replace function public.parkings_touch() returns trigger language plpgsql as
$$ begin new.updated_at := now(); return new; end $$;
drop trigger if exists parkings_touch on public.parkings;
create trigger parkings_touch before update on public.parkings for each row execute function public.parkings_touch();

create table if not exists public.parking_retours (
  id bigint generated always as identity primary key,
  parking_id uuid not null references public.parkings(id) on delete cascade,
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  user_id uuid default auth.uid(),
  viable boolean not null, hauteur_ok boolean not null,
  created_at timestamptz not null default now(),
  unique (dossier_id, parking_id)
);
alter table public.parking_retours enable row level security;
drop policy if exists parking_retours_staff on public.parking_retours;
create policy parking_retours_staff on public.parking_retours for select to authenticated using (public.is_staff());
revoke insert, update, delete on public.parking_retours from authenticated;   -- écriture par parking_retour uniquement

-- ===== 3. Dossiers : rendez-vous, prix figé, météo, SMS du lieu =====
alter table public.dossiers add column if not exists rdv_adresse text;
alter table public.dossiers add column if not exists rdv_lat double precision;
alter table public.dossiers add column if not exists rdv_lon double precision;
alter table public.dossiers add column if not exists rdv_code_insee text;
alter table public.dossiers add column if not exists rdv_commune text;
alter table public.dossiers add column if not exists heure_fin_intervention time;
alter table public.dossiers add column if not exists rdv_parking_id uuid references public.parkings(id) on delete set null;
alter table public.dossiers add column if not exists rdv_parking_nom text;
alter table public.dossiers add column if not exists prix_partenaire numeric(7,2);
alter table public.dossiers add column if not exists prix_detail jsonb;
alter table public.dossiers add column if not exists prix_fige_at timestamptz;
alter table public.dossiers add column if not exists prix_partner_id uuid references public.contacts(id) on delete set null;
alter table public.dossiers add column if not exists meteo_verdict text;
alter table public.dossiers add column if not exists meteo_checked_at timestamptz;
alter table public.dossiers add column if not exists sms_lieu_texte text;
alter table public.dossiers add column if not exists sms_lieu_prepare_at timestamptz;
alter table public.dossiers add column if not exists sms_lieu_envoye_at timestamptz;
alter table public.dossiers drop constraint if exists dossiers_rdv_chk;
alter table public.dossiers add constraint dossiers_rdv_chk check (
  (rdv_lat is null or rdv_lat between 40 and 52) and (rdv_lon is null or rdv_lon between -6 and 10)
  and (prix_partenaire is null or prix_partenaire between 0 and 1000)
  and (meteo_verdict is null or meteo_verdict in ('favorable', 'pluie', 'trop_tot'))
  and length(coalesce(rdv_adresse, '')) <= 300 and length(coalesce(rdv_commune, '')) <= 120 and length(coalesce(rdv_parking_nom, '')) <= 200
  and length(coalesce(sms_lieu_texte, '')) <= 700);

-- Prix figé : la date est posée par le serveur à la première validation ; ensuite seul le super administrateur peut le changer ou le dégeler
create or replace function public.dossiers_prix_fige() returns trigger language plpgsql as
$$ begin
  if old.prix_fige_at is null then
    if new.prix_partenaire is not null then
      if new.prix_partner_id is null then raise exception 'Prix partenaire : partenaire manquant'; end if;
      new.prix_fige_at := now();
    else new.prix_fige_at := null; new.prix_detail := null; new.prix_partner_id := null;
    end if;
  elsif current_user in ('authenticated', 'anon') and not public.is_admin()
        and (new.prix_partenaire is distinct from old.prix_partenaire or new.prix_detail is distinct from old.prix_detail
             or new.prix_partner_id is distinct from old.prix_partner_id or new.prix_fige_at is distinct from old.prix_fige_at) then
    raise exception 'Prix figé : seul le super administrateur peut le modifier';
  elsif new.prix_partenaire is null then new.prix_fige_at := null; new.prix_detail := null; new.prix_partner_id := null;   -- dégel (super administrateur)
  elsif new.prix_fige_at is distinct from old.prix_fige_at then new.prix_fige_at := now();
  end if;
  return new;
end $$;
drop trigger if exists dossiers_prix_fige on public.dossiers;
create trigger dossiers_prix_fige before update on public.dossiers for each row execute function public.dossiers_prix_fige();

-- ===== 5. Historique météo =====
create table if not exists public.meteo_checks (
  id bigint generated always as identity primary key,
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  checked_at timestamptz not null default now(),
  kind text not null default 'manuel' check (kind in ('manuel', 'quotidien', 'j3', 'j1', 'j0')),
  proba_max integer check (proba_max is null or proba_max between 0 and 100), pluie_mm numeric(6,1), temp_min numeric(4,1),
  verdict text not null check (verdict in ('favorable', 'pluie', 'trop_tot')),
  precedent text check (precedent is null or precedent in ('favorable', 'pluie', 'trop_tot')),
  alerte boolean not null default false, acquitte_at timestamptz,
  details jsonb
);
create index if not exists meteo_checks_dossier_idx on public.meteo_checks (dossier_id, checked_at desc);
create index if not exists meteo_checks_alerte_idx on public.meteo_checks (checked_at desc) where alerte and acquitte_at is null;
alter table public.meteo_checks enable row level security;
drop policy if exists meteo_checks_staff_select on public.meteo_checks;
drop policy if exists meteo_checks_staff_insert on public.meteo_checks;
drop policy if exists meteo_checks_staff_update on public.meteo_checks;
create policy meteo_checks_staff_select on public.meteo_checks for select to authenticated using (public.is_staff());
create policy meteo_checks_staff_insert on public.meteo_checks for insert to authenticated with check (public.is_staff() and alerte = false);
create policy meteo_checks_staff_update on public.meteo_checks for update to authenticated using (public.is_staff()) with check (public.is_staff());
-- seul l'acquittement d'une alerte se modifie ; le reste de l'historique est figé
revoke update on public.meteo_checks from authenticated;
grant update (acquitte_at) on public.meteo_checks to authenticated;

-- ===== 6. Facturation du partenaire =====
create table if not exists public.partner_billing (
  id uuid primary key default gen_random_uuid(),
  dossier_id uuid not null unique references public.dossiers(id) on delete cascade,
  partner_id uuid not null references public.contacts(id) on delete restrict,
  numero text, date_intervention date, client_nom text, commune text,
  prix numeric(7,2) not null check (prix between 0 and 1000),
  km numeric(6,1), litres numeric(6,2), essence numeric(7,2),
  statut text not null default 'a_facturer' check (statut in ('a_facturer', 'facture_recue', 'rapprochee')),
  note text check (length(coalesce(note, '')) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists partner_billing_idx on public.partner_billing (partner_id, date_intervention);
alter table public.partner_billing enable row level security;
drop policy if exists partner_billing_staff_select on public.partner_billing;
drop policy if exists partner_billing_staff_update on public.partner_billing;
create policy partner_billing_staff_select on public.partner_billing for select to authenticated using (public.is_staff());
create policy partner_billing_staff_update on public.partner_billing for update to authenticated using (public.is_staff()) with check (public.is_staff());
revoke insert, delete, update on public.partner_billing from authenticated;
grant update (statut, note) on public.partner_billing to authenticated;   -- le reste vient du prix figé du rendez-vous

-- Intervention terminée (technicien) → ligne « à facturer ». Réouverture de l'intervention → la ligne disparaît tant qu'elle n'est pas rapprochée.
create or replace function public.dossiers_partner_billing() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.tech_done_at is not null and old.tech_done_at is null and new.prix_partenaire is not null and new.prix_partner_id is not null then
    insert into public.partner_billing (dossier_id, partner_id, numero, date_intervention, client_nom, commune, prix, km, litres, essence)
    values (new.id, new.prix_partner_id, new.numero, coalesce(new.date_intervention, (new.tech_done_at at time zone 'Europe/Paris')::date),
            nullif(btrim(coalesce(new.client_prenom, '') || ' ' || coalesce(new.client_nom, '')), ''), new.rdv_commune, new.prix_partenaire,
            nullif(new.prix_detail ->> 'km', '')::numeric, nullif(new.prix_detail ->> 'litres', '')::numeric, nullif(new.prix_detail ->> 'essence', '')::numeric)
    on conflict (dossier_id) do nothing;
  elsif new.tech_done_at is null and old.tech_done_at is not null then
    delete from public.partner_billing where dossier_id = new.id and statut = 'a_facturer';
  end if;
  return new;
end $$;
drop trigger if exists dossiers_partner_billing on public.dossiers;
create trigger dossiers_partner_billing after update of tech_done_at on public.dossiers for each row execute function public.dossiers_partner_billing();

-- Récapitulatif mensuel par partenaire (interne) : sert à rapprocher la facture reçue
create or replace function public.partner_recap(p_mois date) returns table (partner_id uuid, interventions integer, total numeric, km numeric, litres numeric, essence numeric)
language sql stable security definer set search_path = public as
$$ select b.partner_id, count(*)::int, coalesce(sum(b.prix), 0), coalesce(sum(b.km), 0), coalesce(sum(b.litres), 0), coalesce(sum(b.essence), 0)
     from public.partner_billing b
    where public.is_staff() and b.date_intervention >= date_trunc('month', p_mois)::date and b.date_intervention < (date_trunc('month', p_mois) + interval '1 month')::date
    group by b.partner_id $$;

-- ===== 4 (suite). Retour terrain du technicien =====
-- Parking choisi pour le rendez-vous, vu du technicien du dossier (nom et position seulement)
create or replace function public.parking_du_dossier(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare d public.dossiers; p public.parkings;
begin
  if not public.can_access_dossier(p_dossier) or public.is_calibreur() then raise exception 'accès refusé'; end if;
  select * into d from public.dossiers where id = p_dossier;
  if d.rdv_parking_id is null then return null; end if;
  select * into p from public.parkings where id = d.rdv_parking_id;
  if not found then return null; end if;
  return jsonb_build_object('id', p.id, 'nom', p.nom, 'commune', p.commune, 'lat', p.lat, 'lon', p.lon,
    'retour_fait', exists (select 1 from public.parking_retours r where r.dossier_id = p_dossier and r.parking_id = p.id));
end $$;

-- « Parking viable ? » et « Hauteur OK ? » : un non → ko ; deux oui → terrain (sans rouvrir un parking déjà classé ko)
create or replace function public.parking_retour(p_dossier uuid, p_viable boolean, p_hauteur_ok boolean) returns text
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers; res text;
begin
  if not public.can_access_dossier(p_dossier) or public.is_calibreur() then raise exception 'accès refusé'; end if;
  if p_viable is null or p_hauteur_ok is null then raise exception 'Réponds aux deux questions'; end if;
  select * into d from public.dossiers where id = p_dossier;
  if d.rdv_parking_id is null then raise exception 'Aucun parking pour ce rendez-vous'; end if;
  insert into public.parking_retours (parking_id, dossier_id, viable, hauteur_ok) values (d.rdv_parking_id, p_dossier, p_viable, p_hauteur_ok)
    on conflict (dossier_id, parking_id) do update set viable = excluded.viable, hauteur_ok = excluded.hauteur_ok, user_id = auth.uid(), created_at = now();
  if not (p_viable and p_hauteur_ok) then
    update public.parkings set statut = 'ko', verifie_le = current_date, verif_source = 'Retour terrain du technicien',
      remarque = left(coalesce(remarque || E'\n', '') || case when p_viable then 'Hauteur insuffisante' else 'Parking non viable' end || ' (' || to_char(current_date, 'DD/MM/YYYY') || ')', 1000)
      where id = d.rdv_parking_id;
    res := 'ko';
  else
    update public.parkings set statut = 'terrain', verifie_le = current_date, verif_source = 'Retour terrain du technicien' where id = d.rdv_parking_id and statut <> 'ko';
    select statut into res from public.parkings where id = d.rdv_parking_id;
  end if;
  insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, auth.uid(), 'retour_parking', jsonb_build_object('viable', p_viable, 'hauteur_ok', p_hauteur_ok, 'statut', res));
  return res;
end $$;

revoke execute on function public.parking_du_dossier(uuid), public.parking_retour(uuid, boolean, boolean), public.partner_recap(date),
  public.dossiers_partner_billing(), public.dossiers_prix_fige() from public, anon;
grant execute on function public.parking_du_dossier(uuid), public.parking_retour(uuid, boolean, boolean), public.partner_recap(date) to authenticated;

-- ===== 7. Planification de la vérification météo =====
-- pg_cron appelle la fonction Edge meteo-recheck CHAQUE HEURE (pg_net, en-tête x-meteo-secret). C'est la fonction qui décide : à 7 h (heure de Paris)
-- vérification de tous les rendez-vous des 15 prochains jours + J-3 / J-0 renforcées ; à 18 h, J-3 et J-1 renforcées, et préparation du SMS du lieu pour demain.
-- Le secret n'est pas dans le dépôt. Installation, une fois, depuis le SQL Editor (rôle postgres) :
--   select public.schedule_meteo_recheck('https://<ref>.supabase.co/functions/v1/meteo-recheck', '<METEO_RECHECK_SECRET>');
-- Arrêt : select public.unschedule_meteo_recheck();
do $$ begin
  create extension if not exists pg_cron; create extension if not exists pg_net;
exception when others then raise notice 'pg_cron / pg_net indisponibles ici (%): planifier la vérification météo autrement', sqlerrm; end $$;

create or replace function public.schedule_meteo_recheck(p_url text, p_secret text) returns text
language plpgsql security definer set search_path = public as
$$ declare cmd text;
begin
  if p_url !~ '^https://[a-z0-9.-]+/functions/v1/meteo-recheck$' then raise exception 'URL de la fonction meteo-recheck invalide'; end if;
  if length(coalesce(p_secret, '')) < 16 then raise exception 'Secret trop court (16 caractères au moins)'; end if;
  cmd := format('select net.http_post(url := %L, headers := %L::jsonb, body := ''{}''::jsonb, timeout_milliseconds := 55000)',
                p_url, jsonb_build_object('Content-Type', 'application/json', 'x-meteo-secret', p_secret)::text);
  perform public.unschedule_meteo_recheck();
  perform cron.schedule('meteo-recheck', '0 * * * *', cmd);
  return 'meteo-recheck : toutes les heures (la fonction agit à 7 h et 18 h, heure de Paris)';
exception when undefined_table or undefined_function or invalid_schema_name then
  raise exception 'pg_cron / pg_net indisponibles : impossible de planifier (%)', sqlerrm;
end $$;

create or replace function public.unschedule_meteo_recheck() returns void
language plpgsql security definer set search_path = public as
$$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'meteo-recheck';
exception when undefined_table or invalid_schema_name then null;
end $$;
revoke all on function public.schedule_meteo_recheck(text, text), public.unschedule_meteo_recheck() from public, anon, authenticated;
