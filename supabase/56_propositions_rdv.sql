-- Étape 56 : propositions de rendez-vous aux techniciens partenaires (acceptés ou refusés depuis l'application mobile),
-- congés / absences, jours travaillés. Rejouable. NON appliquée en production (test sur la branche partenaires-app-expo).
-- Retour arrière : supabase/down/56_propositions_rdv.down.sql

-- ===== 1. Propositions =====
create table if not exists public.rdv_propositions (
  id uuid primary key default gen_random_uuid(),
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  technicien_id uuid not null references public.profiles(id) on delete cascade,
  date_rdv date not null,
  heure_debut time not null,
  duree_min smallint not null default 105 check (duree_min between 15 and 480),
  adresse text check (adresse is null or length(adresse) <= 300),
  commune text check (commune is null or length(commune) <= 120),
  prix numeric(7,2) check (prix is null or (prix >= 0 and prix <= 1000)),
  statut text not null default 'en_attente' check (statut in ('en_attente', 'accepte', 'refuse', 'annule')),
  motif_refus text check (motif_refus is null or length(motif_refus) <= 300),
  repondu_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid()
);
create index if not exists rdv_propositions_tech_idx on public.rdv_propositions (technicien_id, statut, date_rdv);
create index if not exists rdv_propositions_dossier_idx on public.rdv_propositions (dossier_id);
-- une seule proposition en attente par dossier : le bureau annule l'ancienne avant d'en envoyer une autre
create unique index if not exists rdv_propositions_une_attente on public.rdv_propositions (dossier_id) where statut = 'en_attente';
alter table public.rdv_propositions enable row level security;
drop policy if exists rdv_propositions_staff on public.rdv_propositions;
create policy rdv_propositions_staff on public.rdv_propositions for all to authenticated using (public.is_staff()) with check (public.is_staff());
drop policy if exists rdv_propositions_tech_lit on public.rdv_propositions;
create policy rdv_propositions_tech_lit on public.rdv_propositions for select to authenticated using (technicien_id = auth.uid());
-- le technicien ne modifie jamais la table directement : il répond par la fonction rdv_repondre

-- ===== 2. Réponse du technicien =====
create or replace function public.rdv_repondre(p_id uuid, p_accepte boolean, p_motif text default null) returns text
language plpgsql security definer set search_path = public as
$$
declare r public.rdv_propositions%rowtype;
begin
  select * into r from public.rdv_propositions where id = p_id for update;
  if not found or r.technicien_id is distinct from auth.uid() then return 'introuvable'; end if;
  if r.statut <> 'en_attente' then return 'deja_repondu'; end if;
  if (r.date_rdv + r.heure_debut) < (now() at time zone 'Europe/Paris') then return 'expire'; end if;
  if p_accepte then
    -- jour non travaillé (par défaut du lundi au samedi)
    if not (extract(dow from r.date_rdv)::smallint = any (coalesce((select jours_ouvres from public.partenaire_dispo where technicien_id = r.technicien_id), '{1,2,3,4,5,6}'::smallint[]))) then return 'jour_non_travaille'; end if;
    -- dossier déjà confié à un autre technicien
    if exists (select 1 from public.dossiers d where d.id = r.dossier_id and d.technicien_id is not null and d.technicien_id <> r.technicien_id) then return 'deja_affecte'; end if;
    -- deux rendez-vous qui se chevauchent le même jour
    if exists (select 1 from public.rdv_propositions o where o.technicien_id = r.technicien_id and o.statut = 'accepte' and o.id <> r.id and o.date_rdv = r.date_rdv
               and o.heure_debut < r.heure_debut + make_interval(mins => r.duree_min) and r.heure_debut < o.heure_debut + make_interval(mins => o.duree_min)) then return 'conflit'; end if;
  end if;
  if p_accepte and exists (select 1 from public.partenaire_indispos i where i.technicien_id = r.technicien_id and r.date_rdv between i.du and i.au) then return 'indisponible'; end if;
  update public.rdv_propositions set statut = case when p_accepte then 'accepte' else 'refuse' end, repondu_at = now(),
    motif_refus = case when p_accepte then null else left(nullif(btrim(coalesce(p_motif, '')), ''), 300) end where id = p_id;
  if p_accepte then
    update public.dossiers set technicien_id = r.technicien_id, date_intervention = r.date_rdv, heure_intervention = r.heure_debut, sent_to_tech_at = coalesce(sent_to_tech_at, now()) where id = r.dossier_id;
  end if;
  return 'ok';
end $$;
revoke all on function public.rdv_repondre(uuid, boolean, text) from public, anon;
grant execute on function public.rdv_repondre(uuid, boolean, text) to authenticated;

-- ===== 3. Congés et absences =====
create table if not exists public.partenaire_indispos (
  id uuid primary key default gen_random_uuid(),
  technicien_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  du date not null, au date not null,
  motif text check (motif is null or length(motif) <= 200),
  created_at timestamptz not null default now(),
  constraint partenaire_indispos_dates check (au >= du and au - du <= 366)
);
create index if not exists partenaire_indispos_idx on public.partenaire_indispos (technicien_id, du, au);
alter table public.partenaire_indispos enable row level security;
drop policy if exists partenaire_indispos_own on public.partenaire_indispos;
create policy partenaire_indispos_own on public.partenaire_indispos for all to authenticated using (technicien_id = auth.uid()) with check (technicien_id = auth.uid());
drop policy if exists partenaire_indispos_staff on public.partenaire_indispos;
create policy partenaire_indispos_staff on public.partenaire_indispos for select to authenticated using (public.is_staff());

-- ===== 4. Jours travaillés (0 = dimanche … 6 = samedi) =====
create table if not exists public.partenaire_dispo (
  technicien_id uuid primary key default auth.uid() references public.profiles(id) on delete cascade,
  jours_ouvres smallint[] not null default '{1,2,3,4,5,6}' check (jours_ouvres <@ array[0,1,2,3,4,5,6]::smallint[]),
  updated_at timestamptz not null default now()
);
alter table public.partenaire_dispo enable row level security;
drop policy if exists partenaire_dispo_own on public.partenaire_dispo;
create policy partenaire_dispo_own on public.partenaire_dispo for all to authenticated using (technicien_id = auth.uid()) with check (technicien_id = auth.uid());
drop policy if exists partenaire_dispo_staff on public.partenaire_dispo;
create policy partenaire_dispo_staff on public.partenaire_dispo for select to authenticated using (public.is_staff());
