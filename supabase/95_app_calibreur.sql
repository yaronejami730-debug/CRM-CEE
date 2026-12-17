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
