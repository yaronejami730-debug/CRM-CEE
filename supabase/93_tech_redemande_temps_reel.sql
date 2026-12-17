-- Étape 93 (25/11/2026) : app du technicien, suite.
--  1. Le bureau peut redemander d'autres dates quand aucune ne convient au client : ses dates sont écartées, le technicien est
--     prévenu (notification, sinon SMS) et voit le message du bureau (dossiers.tech_demande, effacé dès qu'il propose de nouvelles dates).
--  2. Temps réel : le tableau de bord et la fiche du dossier se mettent à jour seuls quand le technicien propose des dates ou envoie une photo.
-- Rejouable. Après 92_app_technicien.sql.
alter table public.dossiers add column if not exists tech_demande text check (tech_demande is null or length(tech_demande) <= 300);

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'tech_creneaux') then
    alter publication supabase_realtime add table public.tech_creneaux;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'tech_photos') then
    alter publication supabase_realtime add table public.tech_photos;
  end if;
end $$;
