-- 178 · Pièces sensibles du client (avis d'impôt, taxe foncière, carte d'identité) supprimées 6 mois après la pose (17/12/2026).
-- Liste lue par la fonction Edge pieces-purge (service_role seulement). Date de pose : acquis_at, sinon date_intervention.
create or replace function public.pieces_a_purger(p_mois int, p_kinds text[])
returns table (id uuid, bucket text, path text) language sql stable security definer set search_path = public as
$$ select dd.id, dd.bucket, dd.path from public.dossier_documents dd join public.dossiers d on d.id = dd.dossier_id
    where dd.kind = any (p_kinds)
      and coalesce(d.acquis_at::date, case when d.date_intervention::date < current_date then d.date_intervention::date end) < current_date - make_interval(months => greatest(p_mois, 1))
    limit 2000 $$;
revoke all on function public.pieces_a_purger(int, text[]) from public, anon, authenticated;
grant execute on function public.pieces_a_purger(int, text[]) to service_role;
