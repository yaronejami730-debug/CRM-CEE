-- Étape 96 (25/11/2026) : tableau de bord, bloc « Dossiers à compléter » (remplace « À surveiller ») + analyse IA interne.
--  • dossiers_a_completer() : dossiers en cours où il manque quelque chose (carte grise et attestation d'abord), pour le personnel.
--  • dossier_analyses : dernière analyse IA d'un dossier (fonction « analyse-dossier », OpenAI gpt-5-mini), gardée pour ne pas
--    repayer tant que rien n'a changé. Rien n'est jamais envoyé au client.
-- Rejouable. Après 95_app_calibreur.sql.
create or replace function public.dossiers_a_completer() returns table (
  dossier_id uuid, numero text, client text, telephone text, statut text, etape_bureau text, manquants text[], lien_envoye boolean, jours int, created_at timestamptz)
language plpgsql stable security definer set search_path = public as
$$ begin
  if not public.is_staff() then raise exception 'Accès refusé'; end if;
  return query
  select d.id, d.numero, nullif(btrim(coalesce(d.client_prenom, '') || ' ' || coalesce(d.client_nom, '')), ''), d.client_telephone, d.statut, d.etape_bureau,
         public.lien_relance_manquants(d.id),
         exists (select 1 from public.client_tokens k where k.dossier_id = d.id and k.kind = 'portail' and k.sent_at is not null),
         floor(extract(epoch from now() - d.created_at) / 86400)::int, d.created_at
    from public.dossiers d
   where d.purged_at is null and d.statut in ('Nouveau', 'Infos client reçues', 'Planifié')
     and (cardinality(public.lien_relance_manquants(d.id)) > 0
          or not exists (select 1 from public.client_tokens k where k.dossier_id = d.id and k.kind = 'portail' and k.sent_at is not null))
   order by d.created_at desc
   limit 200;
end $$;
revoke all on function public.dossiers_a_completer() from public, anon;
grant execute on function public.dossiers_a_completer() to authenticated;

create table if not exists public.dossier_analyses (
  dossier_id uuid primary key references public.dossiers(id) on delete cascade,
  empreinte text not null,
  resultat jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.dossier_analyses enable row level security;
revoke all on public.dossier_analyses from anon, authenticated;
grant select on public.dossier_analyses to authenticated;
drop policy if exists dossier_analyses_select on public.dossier_analyses;
create policy dossier_analyses_select on public.dossier_analyses for select to authenticated using (public.is_staff());
