-- Étape 84 (24/11/2026) : Ringover (téléphonie) relié au CRM (demande du propriétaire).
--  1. Chaque dossier qui a un numéro de téléphone devient un CONTACT Ringover (prénom, nom, numéro, numéro du dossier), d'où qu'il vienne
--     (CRM, lien /saisie, portail, apporteur, Meta…) : quand le client rappelle, son nom s'affiche. Une tâche planifiée (pg_cron + pg_net,
--     chaque minute) appelle la fonction Edge « ringover », qui traite les dossiers pas encore synchronisés. Aucun trigger sur dossiers :
--     une panne de Ringover ne peut donc jamais gêner la création d'un dossier.
--  2. Les appels et leurs enregistrements sont lus à la demande par la même fonction (personnel connecté), rien n'est copié en base.
-- La clé Ringover est le secret RINGOVER_API_KEY de la fonction ; elle n'est jamais en base. Le secret de la tâche planifiée est créé ici,
-- au hasard, et lisible par la clé de service seulement. Rejouable. Après 83_etape_bureau_auto.sql.

create table if not exists public.ringover_reglage (
  id boolean primary key default true check (id),
  secret text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
insert into public.ringover_reglage (id) values (true) on conflict (id) do nothing;
alter table public.ringover_reglage enable row level security;
revoke all on public.ringover_reglage from anon, authenticated;

-- Un contact Ringover par dossier : contact_id vide tant que ce n'est pas fait ; numero = le téléphone (chiffres seuls) au moment de l'envoi
create table if not exists public.ringover_contacts (
  dossier_id uuid primary key references public.dossiers (id) on delete cascade,
  contact_id bigint,
  numero text,
  essais integer not null default 0,
  erreur text,
  updated_at timestamptz not null default now()
);
alter table public.ringover_contacts enable row level security;
revoke all on public.ringover_contacts from anon, authenticated;

-- Dossiers à envoyer chez Ringover : jamais envoyés, échec à retenter (5 essais, 10 minutes d'écart), ou téléphone modifié depuis
create or replace function public.ringover_a_synchroniser(p_limit integer default 20)
returns table (id uuid, numero text, client_prenom text, client_nom text, client_telephone text)
language sql stable security definer set search_path = public as
$$ select d.id, d.numero::text, d.client_prenom::text, d.client_nom::text, d.client_telephone::text
     from public.dossiers d
     left join public.ringover_contacts r on r.dossier_id = d.id
    where d.purged_at is null and coalesce(btrim(d.client_telephone), '') <> ''
      and (r.dossier_id is null
        or (r.contact_id is null and r.essais < 5 and r.updated_at < now() - interval '10 minutes')
        or r.numero is distinct from regexp_replace(d.client_telephone, '\D', '', 'g'))
    order by d.created_at desc
    limit greatest(1, least(coalesce(p_limit, 20), 50)) $$;
revoke all on function public.ringover_a_synchroniser(integer) from public, anon, authenticated;
grant execute on function public.ringover_a_synchroniser(integer) to service_role;

-- Résultat d'un envoi : contact créé ou retrouvé (p_contact), ou échec (p_erreur). p_definitif : inutile de retenter (numéro inutilisable).
create or replace function public.ringover_noter(p_dossier uuid, p_contact bigint, p_telephone text, p_erreur text default null, p_definitif boolean default false)
returns void language sql security definer set search_path = public as
$$ insert into public.ringover_contacts (dossier_id, contact_id, numero, essais, erreur, updated_at)
   values (p_dossier, p_contact, regexp_replace(coalesce(p_telephone, ''), '\D', '', 'g'), case when p_contact is not null then 0 when p_definitif then 99 else 1 end, left(p_erreur, 200), now())
   on conflict (dossier_id) do update set
     contact_id = excluded.contact_id,
     -- téléphone changé : on repart de zéro ; sinon un échec de plus
     essais = case when excluded.contact_id is not null then 0 when p_definitif then 99
                   when public.ringover_contacts.numero is distinct from excluded.numero then 1 else public.ringover_contacts.essais + 1 end,
     numero = excluded.numero, erreur = excluded.erreur, updated_at = now() $$;
revoke all on function public.ringover_noter(uuid, bigint, text, text, boolean) from public, anon, authenticated;
grant execute on function public.ringover_noter(uuid, bigint, text, text, boolean) to service_role;

-- Planification : chaque minute. Le secret est lu dans ringover_reglage au moment de l'appel (il n'apparaît dans aucune commande).
--   select public.schedule_ringover('https://<ref>.supabase.co/functions/v1/ringover');
-- Arrêt : select public.unschedule_ringover();
do $$ begin
  create extension if not exists pg_cron; create extension if not exists pg_net;
exception when others then raise notice 'pg_cron / pg_net indisponibles ici (%)', sqlerrm; end $$;

create or replace function public.unschedule_ringover() returns void
language plpgsql security definer set search_path = public as
$$ begin perform cron.unschedule(jobid) from cron.job where jobname = 'ringover-contacts';
exception when undefined_table or invalid_schema_name then null; end $$;

create or replace function public.schedule_ringover(p_url text) returns text
language plpgsql security definer set search_path = public as
$$ declare cmd text;
begin
  if p_url !~ '^https://[a-z0-9.-]+/functions/v1/ringover$' then raise exception 'URL de la fonction ringover invalide'; end if;
  cmd := format('select net.http_post(url := %L, headers := jsonb_build_object(''Content-Type'', ''application/json'', ''x-ringover-secret'', (select secret from public.ringover_reglage where id)), body := ''{"action":"sync"}''::jsonb, timeout_milliseconds := 30000)', p_url);
  perform public.unschedule_ringover();
  perform cron.schedule('ringover-contacts', '* * * * *', cmd);
  return 'ringover-contacts : chaque minute';
exception when undefined_table or undefined_function or invalid_schema_name then
  raise exception 'pg_cron / pg_net indisponibles : impossible de planifier (%)', sqlerrm;
end $$;
revoke all on function public.schedule_ringover(text), public.unschedule_ringover() from public, anon, authenticated;

select public.schedule_ringover('https://gbzzhhdoxynjwwpxzvff.supabase.co/functions/v1/ringover');
