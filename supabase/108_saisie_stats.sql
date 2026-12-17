-- 26/11/2026 : petit tableau de bord de l'app de saisie. Lu UNIQUEMENT par la fonction saisie-dossier (clé de service, après le code d'accès).
--  - dossiers créés : aujourd'hui + 14 derniers jours
--  - dossiers complets (carte grise + attestation reçues, même règle que stats_delais) : nombre et délai moyen / médian depuis l'envoi du lien
--  - Réseau Glace : dossiers passés à l'étape « Instruction Réseau Glace », aujourd'hui et jour par jour (14 jours), avec la liste
create or replace function public.saisie_stats() returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare
  auj date := (now() at time zone 'Europe/Paris')::date;
  r jsonb;
begin
  with base as (
    select d.id, d.created_at,
           coalesce((select min(k.sent_at) from public.client_tokens k where k.dossier_id = d.id and k.kind = 'portail' and k.sent_at is not null), d.created_at) as debut,
           least((select min(p.server_time) from public.photos p where p.dossier_id = d.id and p.origine = 'client' and p.step_key = 'cl_carte_grise'),
                 (select min(x.created_at) from public.dossier_documents x where x.dossier_id = d.id and x.kind = 'carte_grise_client')) as cg,
           least((select min(p.server_time) from public.photos p where p.dossier_id = d.id and p.origine = 'client' and p.step_key = 'cl_memo_assurance'),
                 (select min(x.created_at) from public.dossier_documents x where x.dossier_id = d.id and x.kind = 'attestation_client')) as att
      from public.dossiers d
     where d.purged_at is null and d.statut <> 'Annulé' and d.created_at > now() - interval '12 months'),
  c as (select id, greatest(cg, att) as fini, extract(epoch from (greatest(cg, att) - debut)) / 3600 as h from base where cg is not null and att is not null),
  jours as (select (auj - g)::date as j from generate_series(0, 13) g),
  crees as (select (created_at at time zone 'Europe/Paris')::date as j, count(*) n from public.dossiers where purged_at is null and created_at > now() - interval '15 days' group by 1),
  rg as (
    select distinct on (ch.dossier_id, (ch.created_at at time zone 'Europe/Paris')::date)
           ch.dossier_id, (ch.created_at at time zone 'Europe/Paris')::date as j, ch.created_at
      from public.dossier_changements ch
     where ch.quoi = 'etape' and ch.apres = 'attente_verif_rg' and ch.created_at > now() - interval '15 days'
     order by ch.dossier_id, (ch.created_at at time zone 'Europe/Paris')::date, ch.created_at)
  select jsonb_build_object(
    'crees_auj', coalesce((select n from crees where j = auj), 0),
    'crees_jours', (select jsonb_agg(jsonb_build_object('j', jours.j, 'n', coalesce(crees.n, 0)) order by jours.j desc) from jours left join crees using (j)),
    'complets', (select count(*) from c),
    'incomplets', (select count(*) from base) - (select count(*) from c),
    'complets_auj', (select count(*) from c where (fini at time zone 'Europe/Paris')::date = auj),
    'heures_moyenne', (select round(avg(greatest(h, 0))::numeric, 1) from c),
    'heures_mediane', (select round((percentile_cont(0.5) within group (order by greatest(h, 0)))::numeric, 1) from c),
    'rg_auj', (select count(*) from rg where j = auj),
    'rg_en_cours', (select count(*) from public.dossiers where purged_at is null and etape_bureau = 'attente_verif_rg'),
    'rg_jours', (select jsonb_agg(jsonb_build_object('j', jours.j, 'n', (select count(*) from rg where rg.j = jours.j),
        'dossiers', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'numero', d.numero, 'client', nullif(trim(concat_ws(' ', d.client_prenom, d.client_nom)), ''), 'etape', d.etape_bureau, 'le', rg.created_at) order by rg.created_at)
                              from rg join public.dossiers d on d.id = rg.dossier_id where rg.j = jours.j), '[]'::jsonb)) order by jours.j desc) from jours)
  ) into r;
  return r;
end $$;
revoke all on function public.saisie_stats() from public, anon, authenticated;
grant execute on function public.saisie_stats() to service_role;
