-- 145 (09/12/2026) : les consignes photo du portail suivent les éléments cochés par la saisie (custode, vitre gauche, lunette, toit…),
-- pas seulement la colonne vitrage (6 valeurs). portal_state renvoie aussi elements_endommages (lecture seule, jamais modifiable par le client).
create or replace function public.portal_state(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare d public.dossiers;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found then return null; end if;
  return jsonb_build_object(
    'form', jsonb_build_object('assureur', d.assureur, 'date_sinistre', d.date_sinistre, 'date_declaration', d.date_declaration, 'vitrage', d.vitrage,
      'elements', coalesce(to_jsonb(d.elements_endommages), '[]'::jsonb)),
    'renseigne', jsonb_build_object('nom', coalesce(btrim(d.client_nom), '') <> '', 'adresse', coalesce(btrim(d.client_adresse), '') <> '',
      'immatriculation', coalesce(d.plaque, '') <> '', 'n_contrat', coalesce(btrim(d.n_contrat), '') <> ''),
    'numero', d.numero,
    'declared_at', d.client_declared_at,
    'completude', public.portal_completude(p_dossier));
end $$;
revoke all on function public.portal_state(uuid) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_state(uuid) to service_role; end if; end $$;
select (public.portal_state(id)->'form') from public.dossiers where elements_endommages is not null limit 1;
