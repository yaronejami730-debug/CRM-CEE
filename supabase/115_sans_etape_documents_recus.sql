-- 115 · L'étape 3 « Documents reçus · à vérifier » est supprimée (26/11/2026, demande du propriétaire).
-- Carte grise + attestation reçues → le dossier passe directement à « Instruction Réseau Glace ».
create or replace function public.etape_bureau_calculee(p_dossier uuid) returns text
language sql stable security definer set search_path = public as $$
  with p as (
     select
       exists (select 1 from public.photos x where x.dossier_id = p_dossier and x.origine = 'client' and x.step_key = 'cl_carte_grise')
         or exists (select 1 from public.dossier_documents x where x.dossier_id = p_dossier and x.kind = 'carte_grise_client') as cg,
       exists (select 1 from public.photos x where x.dossier_id = p_dossier and x.origine = 'client' and x.step_key = 'cl_memo_assurance')
         or exists (select 1 from public.dossier_documents x where x.dossier_id = p_dossier and x.kind = 'attestation_client') as att,
       exists (select 1 from public.photos x where x.dossier_id = p_dossier and x.origine = 'client')
         or exists (select 1 from public.dossier_documents x where x.dossier_id = p_dossier and x.kind in ('carte_grise_client', 'attestation_client')) as quelque_chose)
   select case when cg and att then 'attente_verif_rg' when quelque_chose then 'attente_documents' else 'nouveau' end from p $$;
revoke all on function public.etape_bureau_calculee(uuid) from public, anon, authenticated;

create or replace function public.etape_bureau_auto(p_dossier uuid) returns void
language plpgsql security definer set search_path = public as $$
declare e text; cible text; lien boolean;
begin
  select etape_bureau into e from public.dossiers where id = p_dossier;
  if e is null or e not in ('nouveau', 'attente_documents') then return; end if;
  cible := public.etape_bureau_calculee(p_dossier);
  lien := exists (select 1 from public.client_tokens k where k.dossier_id = p_dossier and k.kind = 'portail' and k.sent_at is not null);
  if cible = 'nouveau' and lien then cible := 'attente_documents'; end if;
  if cible = 'attente_verif_rg' or (cible = 'attente_documents' and e = 'nouveau') then
    update public.dossiers set etape_bureau = cible where id = p_dossier;
  end if;
end $$;
revoke all on function public.etape_bureau_auto(uuid) from public, anon, authenticated;

-- Dossiers encore à l'étape 3 → Instruction Réseau Glace, sans notification ni compter un « envoi à Réseau Glace » aujourd'hui
do $$ declare t timestamptz := clock_timestamp(); begin
  update public.dossiers set etape_bureau = 'attente_verif_rg' where etape_bureau = 'attente_verif';
  if to_regclass('public.dossier_changements') is not null then
    delete from public.dossier_changements where quoi = 'etape' and avant = 'attente_verif' and apres = 'attente_verif_rg' and created_at >= t - interval '1 minute';
  end if;
end $$;

alter table public.dossiers drop constraint if exists dossiers_etape_bureau_check;
alter table public.dossiers add constraint dossiers_etape_bureau_check
  check (etape_bureau in ('nouveau', 'attente_documents', 'attente_verif_rg', 'acceptation', 'signature', 'intervention',
                          'intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation'));
