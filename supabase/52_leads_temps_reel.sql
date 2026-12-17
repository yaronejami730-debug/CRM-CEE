-- Étape 52 : les nouveaux leads arrivent en temps réel dans l'écran « Leads » du super administrateur (Supabase Realtime, soumis aux règles RLS). Rejouable.
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'leads') then
    alter publication supabase_realtime add table public.leads;
  end if;
end $$;
