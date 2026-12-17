-- Étape 89 (24/11/2026) : nouvelle règle du suivi du bureau (demande du propriétaire), automatique jusqu'à « Attente vérif » seulement :
--   • rien reçu (ni pièce ni photo)                       → Nouveau
--   • quelque chose, mais pas carte grise ET attestation   → Attente documents (« manque doc »)
--   • carte grise ET attestation d'assurance reçues        → Attente vérif (vérification par le propriétaire), photos ou non
-- Après « Attente vérif » (Réseauglass, acceptation, signature, intervention) : à la main uniquement, jamais touché ici.
-- L'envoi du lien ne fait plus passer à « Attente documents ». Pièces du client OU ajoutées par le bureau. Rejouable. Après 83.

create or replace function public.etape_bureau_calculee(p_dossier uuid) returns text
language sql stable security definer set search_path = public as
$$ with p as (
     select
       exists (select 1 from public.photos x where x.dossier_id = p_dossier and x.origine = 'client' and x.step_key = 'cl_carte_grise')
         or exists (select 1 from public.dossier_documents x where x.dossier_id = p_dossier and x.kind = 'carte_grise_client') as cg,
       exists (select 1 from public.photos x where x.dossier_id = p_dossier and x.origine = 'client' and x.step_key = 'cl_memo_assurance')
         or exists (select 1 from public.dossier_documents x where x.dossier_id = p_dossier and x.kind = 'attestation_client') as att,
       exists (select 1 from public.photos x where x.dossier_id = p_dossier and x.origine = 'client')
         or exists (select 1 from public.dossier_documents x where x.dossier_id = p_dossier and x.kind in ('carte_grise_client', 'attestation_client')) as quelque_chose)
   select case when cg and att then 'attente_verif' when quelque_chose then 'attente_documents' else 'nouveau' end from p $$;
revoke all on function public.etape_bureau_calculee(uuid) from public, anon, authenticated;

-- Appelée à chaque pièce ou photo reçue : n'agit que sur Nouveau et Attente documents, et ne fait jamais reculer.
create or replace function public.etape_bureau_auto(p_dossier uuid) returns void
language plpgsql security definer set search_path = public as
$$ declare e text; cible text;
begin
  select etape_bureau into e from public.dossiers where id = p_dossier;
  if e is null or e not in ('nouveau', 'attente_documents') then return; end if;
  cible := public.etape_bureau_calculee(p_dossier);
  if cible = 'attente_verif' or (cible = 'attente_documents' and e = 'nouveau') then
    update public.dossiers set etape_bureau = cible where id = p_dossier;
  end if;
end $$;
revoke all on function public.etape_bureau_auto(uuid) from public, anon, authenticated;

-- L'envoi du lien ne compte plus
drop trigger if exists etape_bureau_lien on public.client_tokens;

-- Rattrapage, une fois, avec la nouvelle règle (Nouveau et Attente documents seulement ; un « Attente documents » sans aucune pièce redevient Nouveau)
update public.dossiers d set etape_bureau = public.etape_bureau_calculee(d.id)
 where d.purged_at is null and d.etape_bureau in ('nouveau', 'attente_documents')
   and d.etape_bureau is distinct from public.etape_bureau_calculee(d.id);
