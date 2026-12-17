-- Étape 97 (25/11/2026) : calculateur de marge DANS chaque dossier (onglet « Marge ») + page « Stats ».
--  • dossier_marges : ce que le dossier rapporte (chiffre d'affaires HT), ce qu'il coûte (lignes cochées : pare-brise, franchise,
--    cadeau, technicien, calibrage, Réseau Glace, pub, frais en plus) et le bénéfice. Administrateur seulement.
--  • stats_marges() et stats_delais() : chiffres de la page Stats. Un dossier est « complet » quand la carte grise ET
--    l'attestation d'assurance sont reçues ; délai compté depuis le premier envoi du lien (sinon la création du dossier).
-- Rejouable. Après 96_dossiers_a_completer_ia.sql.
create table if not exists public.dossier_marges (
  dossier_id uuid primary key references public.dossiers(id) on delete cascade,
  ca numeric(10,2) not null default 0 check (ca >= 0 and ca < 1000000),
  lignes jsonb not null default '[]'::jsonb check (jsonb_typeof(lignes) = 'array' and jsonb_array_length(lignes) <= 30),
  couts numeric(10,2) not null default 0,
  benefice numeric(10,2) not null default 0,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
alter table public.dossier_marges enable row level security;
revoke all on public.dossier_marges from anon, authenticated;
grant select, insert, update on public.dossier_marges to authenticated;
drop policy if exists dossier_marges_admin on public.dossier_marges;
create policy dossier_marges_admin on public.dossier_marges for all to authenticated using (public.is_admin()) with check (public.is_admin());

create or replace function public.stats_marges() returns table (dossiers int, ca numeric, couts numeric, benefice numeric, benefice_moyen numeric, mois jsonb)
language plpgsql stable security definer set search_path = public as
$$ begin
  if not public.is_admin() then raise exception 'Accès refusé'; end if;
  return query
  select count(*)::int, coalesce(sum(m.ca), 0), coalesce(sum(m.couts), 0), coalesce(sum(m.benefice), 0),
         coalesce(round(avg(m.benefice), 2), 0),
         coalesce((select jsonb_agg(x order by x->>'mois') from (
            select jsonb_build_object('mois', to_char(date_trunc('month', d2.created_at), 'YYYY-MM'), 'ca', sum(m2.ca), 'benefice', sum(m2.benefice), 'n', count(*)) x
              from public.dossier_marges m2 join public.dossiers d2 on d2.id = m2.dossier_id
             where d2.purged_at is null and d2.created_at > now() - interval '12 months'
             group by date_trunc('month', d2.created_at)) t), '[]'::jsonb)
    from public.dossier_marges m join public.dossiers d on d.id = m.dossier_id
   where d.purged_at is null and d.statut <> 'Annulé';
end $$;
revoke all on function public.stats_marges() from public, anon;
grant execute on function public.stats_marges() to authenticated;

create or replace function public.stats_delais() returns table (complets int, incomplets int, heures_moyenne numeric, heures_mediane numeric)
language plpgsql stable security definer set search_path = public as
$$ begin
  if not public.is_admin() then raise exception 'Accès refusé'; end if;
  return query
  with base as (
    select d.id,
           coalesce((select min(k.sent_at) from public.client_tokens k where k.dossier_id = d.id and k.kind = 'portail' and k.sent_at is not null), d.created_at) as debut,
           least((select min(p.server_time) from public.photos p where p.dossier_id = d.id and p.origine = 'client' and p.step_key = 'cl_carte_grise'),
                 (select min(x.created_at) from public.dossier_documents x where x.dossier_id = d.id and x.kind = 'carte_grise_client')) as cg,
           least((select min(p.server_time) from public.photos p where p.dossier_id = d.id and p.origine = 'client' and p.step_key = 'cl_memo_assurance'),
                 (select min(x.created_at) from public.dossier_documents x where x.dossier_id = d.id and x.kind = 'attestation_client')) as att
      from public.dossiers d
     where d.purged_at is null and d.statut <> 'Annulé' and d.created_at > now() - interval '12 months'),
  c as (select id, extract(epoch from (greatest(cg, att) - debut)) / 3600 as h from base where cg is not null and att is not null)
  select (select count(*)::int from c), (select count(*)::int from base) - (select count(*)::int from c),
         (select round(avg(greatest(h, 0))::numeric, 1) from c),
         (select round((percentile_cont(0.5) within group (order by greatest(h, 0)))::numeric, 1) from c);
end $$;
revoke all on function public.stats_delais() from public, anon;
grant execute on function public.stats_delais() to authenticated;
