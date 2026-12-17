-- 141 (07/12/2026) : leads de la saisie : commentaire du bureau (repris dans la messagerie quand le dossier est créé)
-- et brouillon du formulaire « Créer le dossier » gardé quand on programme un rappel sans tout remplir.
alter table public.leads add column if not exists commentaire text;
alter table public.leads add column if not exists brouillon jsonb;
do $$ begin
  alter table public.leads add constraint leads_commentaire_len check (length(coalesce(commentaire, '')) <= 2000);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.leads add constraint leads_brouillon_len check (brouillon is null or length(brouillon::text) <= 8000);
exception when duplicate_object then null; end $$;
select column_name from information_schema.columns where table_schema = 'public' and table_name = 'leads' and column_name in ('commentaire', 'brouillon');
