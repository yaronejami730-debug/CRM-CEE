create table if not exists public.contacts (
  id uuid primary key default gen_random_uuid(),
  nom text not null,
  prenom text not null,
  entreprise text,
  type text not null default 'À contacter' check (type in ('Technicien','Partenaire','Calibreur','Support / Fournisseur','À contacter')),
  telephone text,
  whatsapp text,
  email text,
  ville text,
  site_web text,
  statut text not null default 'Actif' check (statut in ('Actif','À contacter','En attente','Inactif')),
  notes text,
  created_at timestamptz not null default now()
);
alter table public.contacts enable row level security;
create policy "contacts_select" on public.contacts for select to authenticated using (true);
create policy "contacts_insert" on public.contacts for insert to authenticated with check (true);
create policy "contacts_update" on public.contacts for update to authenticated using (true) with check (true);
create policy "contacts_delete" on public.contacts for delete to authenticated using (true);

-- Documents (Kbis, RC Pro, contrats…) liés à un contact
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
create policy "documents_all" on public.documents for all to authenticated using (true) with check (true);

insert into storage.buckets (id, name, public) values ('documents', 'documents', false) on conflict (id) do nothing;
create policy "documents_files_select" on storage.objects for select to authenticated using (bucket_id = 'documents');
create policy "documents_files_insert" on storage.objects for insert to authenticated with check (bucket_id = 'documents');
create policy "documents_files_delete" on storage.objects for delete to authenticated using (bucket_id = 'documents');
