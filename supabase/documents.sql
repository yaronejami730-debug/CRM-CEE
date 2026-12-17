-- À coller dans Supabase > SQL Editor > Run (peut être relancé sans risque)
create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.contacts(id) on delete cascade,
  type text not null check (type in ('Kbis','RC Pro','Contrat','Autre')),
  nom_fichier text not null,
  chemin text not null,
  date_expiration date,
  created_at timestamptz not null default now()
);
create index if not exists documents_contact_idx on public.documents(contact_id);
alter table public.documents enable row level security;
drop policy if exists "documents_all" on public.documents;
create policy "documents_all" on public.documents for all to authenticated using (true) with check (true);

insert into storage.buckets (id, name, public) values ('documents', 'documents', false) on conflict (id) do nothing;
drop policy if exists "documents_files_select" on storage.objects;
drop policy if exists "documents_files_insert" on storage.objects;
drop policy if exists "documents_files_delete" on storage.objects;
create policy "documents_files_select" on storage.objects for select to authenticated using (bucket_id = 'documents');
create policy "documents_files_insert" on storage.objects for insert to authenticated with check (bucket_id = 'documents');
create policy "documents_files_delete" on storage.objects for delete to authenticated using (bucket_id = 'documents');
