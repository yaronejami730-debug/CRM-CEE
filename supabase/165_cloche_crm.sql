-- 16/12/2026 (propriétaire) : la cloche de notifications aussi dans le CRM.
-- Mêmes notifications que la cloche de la saisie (table saisie_alertes, 3 derniers jours), lues par le personnel du CRM.
-- Le CRM ne touche jamais vu_at : ce que le bureau a vu reste à voir pour la saisie (l'état « lu » du CRM est gardé sur l'appareil).
create or replace function public.crm_cloche() returns jsonb
language plpgsql stable security definer set search_path = public as
$$ begin
  if not public.is_staff() then raise exception 'Réservé au bureau.'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', a.id, 'dossier_id', a.dossier_id, 'type', a.type, 'texte', a.texte, 'le', a.created_at,
             'numero', d.numero, 'client', nullif(btrim(coalesce(d.client_prenom, '') || ' ' || coalesce(d.client_nom, '')), ''),
             'plaque', d.plaque, 'vehicule', nullif(btrim(coalesce(d.marque, '') || ' ' || coalesce(d.modele, '')), '')) order by a.created_at desc)
      from (select * from public.saisie_alertes where created_at > now() - interval '3 days' order by created_at desc limit 150) a
      join public.dossiers d on d.id = a.dossier_id and d.purged_at is null), '[]'::jsonb);
end $$;
revoke all on function public.crm_cloche() from public, anon;
grant execute on function public.crm_cloche() to authenticated;
