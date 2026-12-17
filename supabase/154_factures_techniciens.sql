-- 154 · 10/12/2026 : FACTURES DES TECHNICIENS (payé / pas payé, décompte, appel à facturation automatique).
-- Demande du propriétaire : « je vais envoyer les factures des techniciens (payées ou non) ». Pour chaque pose terminée par un technicien :
-- le montant dû (contrat), la facture reçue ou non (PDF), payée ou non (date, montant) ; un décompte par technicien au fil de l'eau
-- (dû, facturé, payé, reste à payer, échéance attendue d'après l'art. 10 du contrat).
-- « Appel à facturation » : dès que la pose est terminée ET justifiée dans l'app (toutes les photos, contrat art. 6), le technicien reçoit
-- UNE fois une notification + un e-mail (jamais de SMS) avec le montant attendu ; l'horodatage est gardé ici (appel_at) et sur le dossier
-- (tech_facturation_at, SQL 135, que l'app du technicien affiche « 💶 À facturer »). Envoi par la tâche planifiée de la fonction technicien.
-- Ordre : coller ce fichier, PUIS déployer la fonction technicien, PUIS le site.

-- ===== 1. Réglages (une ligne) =====
-- appel_auto_depuis : seules les poses terminées APRÈS l'application de ce fichier déclenchent l'appel automatique
-- (pas de rafale d'e-mails pour les anciennes poses). montant_defaut : montant dû quand ni prix figé ni grille (marge : 80 € par défaut).
create table if not exists public.tech_factures_reglages (
  id integer primary key default 1 check (id = 1),
  appel_auto boolean not null default true,
  appel_auto_depuis timestamptz not null default now(),
  montant_defaut numeric(7,2) not null default 80 check (montant_defaut between 0 and 2000),
  updated_at timestamptz not null default now()
);
insert into public.tech_factures_reglages (id) values (1) on conflict (id) do nothing;
alter table public.tech_factures_reglages enable row level security;
drop policy if exists tech_factures_reglages_select on public.tech_factures_reglages;
drop policy if exists tech_factures_reglages_update on public.tech_factures_reglages;
create policy tech_factures_reglages_select on public.tech_factures_reglages for select to authenticated using (public.is_staff());
create policy tech_factures_reglages_update on public.tech_factures_reglages for update to authenticated using (public.is_admin()) with check (public.is_admin());
revoke insert, delete on public.tech_factures_reglages from authenticated, anon;

-- ===== 2. Factures reçues des techniciens =====
create table if not exists public.tech_factures (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.contacts(id) on delete restrict,
  numero text check (length(coalesce(numero, '')) <= 60),
  date_emission date not null,
  montant numeric(8,2) not null check (montant between 0 and 100000),
  pdf_path text check (length(coalesce(pdf_path, '')) <= 300),
  pdf_nom text check (length(coalesce(pdf_nom, '')) <= 200),
  payee_le date,
  paye_montant numeric(8,2) check (paye_montant is null or paye_montant between 0 and 100000),
  paiement_note text check (length(coalesce(paiement_note, '')) <= 300),
  note text check (length(coalesce(note, '')) <= 500),
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  constraint tech_factures_paiement_chk check ((payee_le is null) = (paye_montant is null))
);
create index if not exists tech_factures_contact_idx on public.tech_factures (contact_id, date_emission desc);
alter table public.tech_factures enable row level security;
drop policy if exists tech_factures_staff on public.tech_factures;
create policy tech_factures_staff on public.tech_factures for all to authenticated using (public.is_staff()) with check (public.is_staff());
revoke all on public.tech_factures from anon;

-- ===== 3. Une ligne par pose (dossier terminé par un technicien) =====
create table if not exists public.tech_poses (
  dossier_id uuid primary key references public.dossiers(id) on delete cascade,
  contact_id uuid references public.contacts(id) on delete set null,
  montant_du numeric(7,2) not null default 0 check (montant_du between 0 and 2000),
  -- colle déclarée sur la facture (ligne distincte, 30 € HT max par pose, contrat art. 8)
  colle numeric(6,2) check (colle is null or colle between 0 and 30),
  -- assureur avec expert : paiement au plus tard 60 jours (art. 10)
  avec_expert boolean not null default false,
  pose_le date,
  payable_at timestamptz,                      -- pose terminée ET justifiée dans l'app (toutes les photos)
  appel_at timestamptz,                        -- appel à facturation envoyé (une seule fois)
  appel_par text check (appel_par is null or appel_par in ('auto', 'bureau')),
  appel_canaux text check (length(coalesce(appel_canaux, '')) <= 60),
  facture_id uuid references public.tech_factures(id) on delete set null,
  note text check (length(coalesce(note, '')) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists tech_poses_contact_idx on public.tech_poses (contact_id, pose_le desc);
create index if not exists tech_poses_facture_idx on public.tech_poses (facture_id) where facture_id is not null;
alter table public.tech_poses enable row level security;
drop policy if exists tech_poses_staff_select on public.tech_poses;
drop policy if exists tech_poses_staff_update on public.tech_poses;
create policy tech_poses_staff_select on public.tech_poses for select to authenticated using (public.is_staff());
create policy tech_poses_staff_update on public.tech_poses for update to authenticated using (public.is_staff()) with check (public.is_staff());
-- les lignes viennent du serveur (déclencheur ci-dessous) ; le bureau corrige le montant, la colle, l'expert, la facture liée, la note
revoke insert, delete, update on public.tech_poses from authenticated, anon;
grant update (montant_du, colle, avec_expert, facture_id, note) on public.tech_poses to authenticated;

create or replace function public.tech_factures_touch() returns trigger language plpgsql as
$$ begin new.updated_at := now(); return new; end $$;
drop trigger if exists tech_factures_touch on public.tech_factures;
create trigger tech_factures_touch before update on public.tech_factures for each row execute function public.tech_factures_touch();
drop trigger if exists tech_poses_touch on public.tech_poses;
create trigger tech_poses_touch before update on public.tech_poses for each row execute function public.tech_factures_touch();

-- Une facture ne peut couvrir que les poses de SON technicien
create or replace function public.tech_poses_facture_chk() returns trigger language plpgsql security definer set search_path = public as
$$ begin
  if new.facture_id is not null and new.facture_id is distinct from old.facture_id
     and not exists (select 1 from public.tech_factures f where f.id = new.facture_id and f.contact_id is not distinct from new.contact_id) then
    raise exception 'Cette facture est celle d’un autre technicien';
  end if;
  return new;
end $$;
drop trigger if exists tech_poses_facture_chk on public.tech_poses;
create trigger tech_poses_facture_chk before update of facture_id on public.tech_poses for each row execute function public.tech_poses_facture_chk();

-- ===== 4. Montant dû selon le contrat =====
-- Prix figé du rendez-vous (prix_partenaire, SQL 47) sinon montant par défaut (réglage ci-dessus).
-- 10/12/2026 : la grille de tarifs par technicien (autre chantier en cours) remplacera ce calcul en redéfinissant CETTE fonction.
create or replace function public.tech_montant_du(p_dossier uuid) returns numeric
language sql stable security definer set search_path = public as
$$ select coalesce((select d.prix_partenaire from public.dossiers d where d.id = p_dossier),
                   (select r.montant_defaut from public.tech_factures_reglages r where r.id = 1), 80)::numeric(7,2) $$;
revoke all on function public.tech_montant_du(uuid) from public, anon;
grant execute on function public.tech_montant_du(uuid) to authenticated, service_role;

-- Crée la ligne de la pose si elle manque (déclencheur, tâche planifiée). Rien si pas de technicien ou pose pas terminée.
create or replace function public.tech_pose_assurer(p_dossier uuid) returns void
language plpgsql security definer set search_path = public as
$$ begin
  insert into public.tech_poses (dossier_id, contact_id, montant_du, pose_le)
  select d.id, d.tech_contact_id, public.tech_montant_du(d.id), coalesce(d.date_intervention::date, (d.tech_done_at at time zone 'Europe/Paris')::date)
    from public.dossiers d where d.id = p_dossier and d.tech_done_at is not null and d.tech_contact_id is not null
  on conflict (dossier_id) do nothing;
end $$;
revoke all on function public.tech_pose_assurer(uuid) from public, anon, authenticated;
grant execute on function public.tech_pose_assurer(uuid) to service_role;

-- Pose terminée → ligne « à facturer ». Réouverture (tech_done_at effacé) → la ligne disparaît si rien n'a encore été envoyé ni facturé.
-- Changement de technicien avant tout appel / facture → la ligne suit.
create or replace function public.dossiers_tech_poses() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.tech_done_at is not null and new.tech_contact_id is not null then
    perform public.tech_pose_assurer(new.id);
    update public.tech_poses set contact_id = new.tech_contact_id, montant_du = public.tech_montant_du(new.id)
     where dossier_id = new.id and contact_id is distinct from new.tech_contact_id and appel_at is null and facture_id is null;
  elsif new.tech_done_at is null and old.tech_done_at is not null then
    delete from public.tech_poses where dossier_id = new.id and appel_at is null and facture_id is null;
  end if;
  return new;
end $$;
drop trigger if exists dossiers_tech_poses on public.dossiers;
create trigger dossiers_tech_poses after update of tech_done_at, tech_contact_id on public.dossiers for each row execute function public.dossiers_tech_poses();

-- ===== 5. Reprise des poses déjà faites (sans envoyer d'appel : l'appel automatique ne vise que les poses après aujourd'hui) =====
insert into public.tech_poses (dossier_id, contact_id, montant_du, pose_le, appel_at, appel_par)
select d.id, d.tech_contact_id, public.tech_montant_du(d.id), coalesce(d.date_intervention::date, (d.tech_done_at at time zone 'Europe/Paris')::date),
       d.tech_facturation_at, case when d.tech_facturation_at is not null then 'bureau' end
  from public.dossiers d
 where d.tech_done_at is not null and d.tech_contact_id is not null and d.purged_at is null
on conflict (dossier_id) do nothing;

-- ===== 6. PDF des factures (privé, bureau seulement) =====
insert into storage.buckets (id, name, public) values ('factures-tech', 'factures-tech', false) on conflict (id) do nothing;
update storage.buckets set file_size_limit = 10485760, allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png'] where id = 'factures-tech';
drop policy if exists factures_tech_select on storage.objects;
drop policy if exists factures_tech_insert on storage.objects;
drop policy if exists factures_tech_delete on storage.objects;
create policy factures_tech_select on storage.objects for select to authenticated using (bucket_id = 'factures-tech' and public.is_staff());
create policy factures_tech_insert on storage.objects for insert to authenticated with check (bucket_id = 'factures-tech' and public.is_staff());
create policy factures_tech_delete on storage.objects for delete to authenticated using (bucket_id = 'factures-tech' and public.is_staff());

-- Vérification
select (select count(*) from public.tech_poses) as poses_reprises, (select appel_auto_depuis from public.tech_factures_reglages where id = 1) as appel_auto_depuis;
