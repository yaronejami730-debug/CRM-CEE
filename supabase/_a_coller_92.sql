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
