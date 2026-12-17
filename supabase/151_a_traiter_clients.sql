-- 151 (10/12/2026) : « à traiter » du CRM : leads CLIENTS seulement (les candidats du recrutement restent dans l'onglet Recrutement de la saisie).
create or replace function public.a_traiter() returns table (dossier_id uuid, lead_id uuid, numero text, client text, quoi text, texte text, depuis timestamptz)
language plpgsql stable security definer set search_path = public as
$$ begin
  if not (coalesce(auth.role(), '') = 'service_role' or public.is_active() or session_user = 'postgres') then raise exception 'Accès refusé'; end if;
  return query
    select x.dossier_id, null::uuid, x.numero, x.client, x.quoi,
           case x.quoi when 'rg_a_envoyer' then 'Carte grise + attestation reçues : à envoyer à Réseau Glace' else 'Accepté par l’assurance : appeler le client pour fixer l’intervention' end, x.depuis
      from public.saisie_a_relancer() x
    union all
    select distinct on (a.dossier_id) a.dossier_id, null, d.numero, nullif(trim(concat_ws(' ', d.client_prenom, d.client_nom)), ''), 'reseauglace', a.texte, a.created_at
      from public.saisie_alertes a join public.dossiers d on d.id = a.dossier_id
     where a.type = 'suivi' and a.vu_at is null and a.created_at > now() - interval '7 days' and a.texte like '%Réseau Glace%' and d.purged_at is null
    union all
    select null, l.id, null, coalesce(nullif(trim(concat_ws(' ', l.contact_prenom, l.contact_nom)), ''), l.telephone, l.email, l.plaque), 'lead', 'Lead ' || coalesce(l.source, 'pub') || ' pas encore ouvert', l.created_at
      from public.leads l where l.kind = 'client' and l.ouvert_at is null and l.dossier_id is null and not l.do_not_contact and l.statut = 'Nouveau'
    order by 7;
end $$;
revoke all on function public.a_traiter() from public, anon;
grant execute on function public.a_traiter() to authenticated, service_role;
select count(*) from public.a_traiter();
