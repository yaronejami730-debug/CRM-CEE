-- 148 (09/12/2026) : moteur de rendez-vous. La cliente, le technicien et le calibreur convergent sur le même créneau,
-- pose puis calibrage collés (le calibrage commence à la minute où la pose finit). Rien n'est officiel avant « Confirmer » dans le CRM.
create table if not exists public.rdv_moteur_reglages (
  id integer primary key default 1 check (id = 1),
  duree_pose_min integer not null default 90 check (duree_pose_min between 30 and 300),
  tech_defaut uuid references public.contacts(id) on delete set null,
  calib_defaut uuid references public.contacts(id) on delete set null,
  defaut_jusqua date,                    -- affectation par défaut valable jusqu'à cette date (règle du propriétaire, ~2 mois)
  relance_h integer not null default 3,  -- relance d'une question sans réponse
  alerte_h integer not null default 48,  -- alerte au bureau sans accord
  updated_at timestamptz not null default now()
);
insert into public.rdv_moteur_reglages (id, duree_pose_min, tech_defaut, calib_defaut, defaut_jusqua)
values (1, 90, '6957d770-2383-4fc7-a435-2d8a189b1450', '7752a0e1-a9c1-42c4-84d8-093a57d71520', '2027-02-09')
on conflict (id) do nothing;
alter table public.rdv_moteur_reglages enable row level security;
drop policy if exists rdvr_lire on public.rdv_moteur_reglages;
create policy rdvr_lire on public.rdv_moteur_reglages for select to authenticated using (public.is_staff());
drop policy if exists rdvr_admin on public.rdv_moteur_reglages;
create policy rdvr_admin on public.rdv_moteur_reglages for update to authenticated using (public.is_admin()) with check (public.is_admin());

create table if not exists public.rdv_creneaux (
  id uuid primary key default gen_random_uuid(),
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  debut_pose timestamptz not null,
  duree_pose_min integer not null check (duree_pose_min between 30 and 300),
  debut_calib timestamptz,
  calibrage boolean not null,
  source text not null check (source in ('client', 'calibreur', 'technicien', 'bureau')),
  client_ok boolean, tech_ok boolean, calib_ok boolean,
  client_rep_at timestamptz, tech_rep_at timestamptz, calib_rep_at timestamptz,
  tech_demande_at timestamptz, calib_demande_at timestamptz, relance_at timestamptz,
  accord_notifie_at timestamptz,
  confirme_at timestamptz, confirme_par text,
  annule_at timestamptz,
  created_at timestamptz not null default now(),
  -- la règle du moteur, garantie par la base : avec calibrage, il commence à la minute où la pose finit
  constraint rdv_creneaux_colle check ((not calibrage and debut_calib is null) or (calibrage and debut_calib = debut_pose + make_interval(mins => duree_pose_min)))
);
create index if not exists rdv_creneaux_dossier on public.rdv_creneaux (dossier_id) where annule_at is null;
alter table public.rdv_creneaux enable row level security;
revoke all on public.rdv_creneaux from anon, authenticated;
grant select on public.rdv_creneaux to authenticated;
drop policy if exists rdvc_lire on public.rdv_creneaux;
create policy rdvc_lire on public.rdv_creneaux for select to authenticated using (public.is_staff());
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'rdv_creneaux') then
    alter publication supabase_realtime add table public.rdv_creneaux;
  end if;
end $$;

alter table public.dossiers add column if not exists rdv_moteur_at timestamptz;          -- recherche lancée
alter table public.dossiers add column if not exists rdv_moteur_alerte_at timestamptz;   -- alerte « pas d'accord » envoyée au bureau

-- score de fiabilité des externes (visible par le bureau seulement) : réponses, délais, « oui »
create or replace view public.rdv_fiabilite with (security_invoker = true) as
select x.contact_id, count(*) as questions,
  count(*) filter (where x.rep_at is not null) as reponses,
  count(*) filter (where x.ok) as oui,
  round(avg(extract(epoch from (x.rep_at - x.demande_at)) / 3600.0) filter (where x.rep_at is not null)::numeric, 1) as delai_moyen_h
from (
  select d.tech_contact_id as contact_id, c.tech_demande_at as demande_at, c.tech_rep_at as rep_at, c.tech_ok as ok
    from public.rdv_creneaux c join public.dossiers d on d.id = c.dossier_id where c.tech_demande_at is not null
  union all
  select m.contact_id, c.calib_demande_at, c.calib_rep_at, c.calib_ok
    from public.rdv_creneaux c join public.cal_missions m on m.dossier_id = c.dossier_id and m.annule_at is null where c.calib_demande_at is not null
) x group by x.contact_id;
grant select on public.rdv_fiabilite to authenticated;

select (select duree_pose_min from public.rdv_moteur_reglages) duree, (select defaut_jusqua from public.rdv_moteur_reglages) jusqua;
