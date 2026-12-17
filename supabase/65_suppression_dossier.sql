-- Suppression d'un dossier par le super administrateur (bouton « Supprimer le dossier » dans la fiche).
-- La fonction vérifie le droit, trace la suppression dans le journal (qui survit au dossier), efface le dossier (les tables liées suivent
-- par cascade : photos, documents, checklist, jetons client, exports, rendez-vous, météo, facturation partenaire ; le lead est seulement détaché)
-- et renvoie, par bucket, les fichiers que l'application retire ensuite du stockage.
create or replace function public.supprimer_dossier(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v public.dossiers%rowtype;
  fichiers jsonb;
begin
  if not public.is_admin() then
    raise exception 'Suppression réservée au super administrateur.' using errcode = '42501';
  end if;
  select * into v from public.dossiers where id = p_id;
  if not found then
    raise exception 'Dossier introuvable.' using errcode = 'P0002';
  end if;

  select jsonb_build_object(
    'photos', coalesce((select jsonb_agg(p) from (
        select unnest(array[path_original, path_stamped, path_calibreur]) as p from public.photos where dossier_id = p_id) x where p is not null), '[]'::jsonb),
    'dossier-docs', coalesce((select jsonb_agg(path) from public.dossier_documents where dossier_id = p_id and coalesce(bucket, 'dossier-docs') = 'dossier-docs'), '[]'::jsonb),
    'client-docs', coalesce((select jsonb_agg(path) from public.dossier_documents where dossier_id = p_id and bucket = 'client-docs'), '[]'::jsonb),
    'exports', coalesce((select jsonb_agg(path) from public.dossier_exports where dossier_id = p_id), '[]'::jsonb)
  ) into fichiers;

  insert into public.audit_log (dossier_id, user_id, action, details)
  values (p_id, auth.uid(), 'dossier_supprime', jsonb_build_object(
    'numero', v.numero, 'plaque', v.plaque, 'statut', v.statut,
    'client', trim(coalesce(v.client_prenom, '') || ' ' || coalesce(v.client_nom, '')),
    'fichiers', fichiers));

  delete from public.dossiers where id = p_id;
  return fichiers;
end $$;

revoke all on function public.supprimer_dossier(uuid) from public;
grant execute on function public.supprimer_dossier(uuid) to authenticated;
