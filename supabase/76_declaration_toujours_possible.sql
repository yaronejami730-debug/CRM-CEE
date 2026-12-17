-- Étape 76 : le client peut TOUJOURS terminer sa déclaration (22/11/2026), même s'il manque une pièce (photo du pare-brise, carte grise…).
-- Il voit le remerciement ; ce qui manque reste réclamé : relance automatique J+1 par e-mail (lien_relance_manquants ne dépend pas de
-- la déclaration) ou relance manuelle du bureau ; il peut l'ajouter plus tard avec le même lien. Seule la date du sinistre reste exigée.
-- Même fonction qu'à l'étape 70 sans le contrôle des pièces ; ce qui manquait est noté dans le journal. Rejouable. Après 75.
create or replace function public.portal_declare(p_dossier uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers; first boolean := false; c jsonb; manque text[] := array[]::text[]; s jsonb; k text;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found then raise exception 'dossier introuvable'; end if;
  if d.client_declared_at is null then
    if d.date_sinistre is null then raise exception 'Indiquez la date du sinistre.'; end if;
    c := public.portal_completude(p_dossier);
    foreach k in array array['cl_carte_grise', 'cl_memo_assurance', 'cl_bris_1'] loop
      select x into s from jsonb_array_elements(c -> 'slots') x where x ->> 'slot' = k;
      if s is null or (s ->> 'photos')::int = 0 or (s ->> 'statut') = 'a_refaire' then manque := array_append(manque, k); end if;
    end loop;
    if coalesce(btrim(d.assureur), '') = '' then manque := array_append(manque, 'assureur'); end if;
    update public.dossiers set client_declared_at = now() where id = p_dossier;
    insert into public.audit_log (dossier_id, user_id, action, details) values (p_dossier, null, 'declaration_client', jsonb_build_object('manquait', to_jsonb(manque)));
    first := true;
  end if;
  return jsonb_build_object('premiere', first, 'declared_at', coalesce(d.client_declared_at, now()));
end $$;
revoke all on function public.portal_declare(uuid) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.portal_declare(uuid) to service_role; end if; end $$;
