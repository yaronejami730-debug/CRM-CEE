-- Étape 28 : le portail fait passer le dossier à « Infos client reçues » quand le formulaire et les 6 photos sont complets. Rejouable.
-- À lancer après 27_portail_fermeture.sql. Fonction réservée à la clé de service (Edge Function client-portal).
create or replace function public.portal_auto_advance(p_dossier uuid) returns text
language plpgsql security definer set search_path = public as
$$ declare c jsonb; cur text;
begin
  select statut into cur from public.dossiers where id = p_dossier;
  if cur is distinct from 'Nouveau' then return cur; end if;
  c := public.portal_completude(p_dossier);
  if (c ->> 'recus')::int >= (c ->> 'attendus')::int and (c ->> 'form_ok')::boolean then
    update public.dossiers set statut = 'Infos client reçues' where id = p_dossier;
    return 'Infos client reçues';
  end if;
  return cur;
end $$;
revoke all on function public.portal_auto_advance(uuid) from public, anon, authenticated;
do $g$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.portal_auto_advance(uuid) to service_role;
  end if;
end $g$;
