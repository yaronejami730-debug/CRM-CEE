-- Étape 90 (24/11/2026) : notification dans l'app des dossiers (/saisie) à CHAQUE changement d'étape du bureau ou de statut d'un dossier
-- (demande du propriétaire). Un déclencheur garde le changement dans une file et prévient tout de suite la fonction « rappels »
-- (pg_net, sans attendre) ; la tâche planifiée de chaque minute rattrape ce qui n'aurait pas pu partir. Rejouable. Après 86 et 89.

alter table public.saisie_alertes drop constraint if exists saisie_alertes_type_check;
alter table public.saisie_alertes add constraint saisie_alertes_type_check check (type in ('message', 'piece', 'declaration', 'relance', 'rappel', 'photos', 'appel', 'etape'));

create table if not exists public.dossier_changements (
  id bigint generated always as identity primary key,
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  quoi text not null check (quoi in ('etape', 'statut')),
  avant text,
  apres text,
  created_at timestamptz not null default now(),
  traite_at timestamptz
);
create index if not exists dossier_changements_a_traiter on public.dossier_changements (id) where traite_at is null;
alter table public.dossier_changements enable row level security;
revoke all on public.dossier_changements from anon, authenticated;

-- Adresse de la fonction « rappels », gardée par schedule_rappels (déjà planifiée : complétée ci-dessous)
alter table public.rappels_reglage add column if not exists url text;
update public.rappels_reglage set url = 'https://ohaoqsacpizcvozxjfvh.supabase.co/functions/v1/rappels' where id and url is null
  and exists (select 1 from pg_roles where rolname = 'service_role');

create or replace function public.dossier_changement_noter() returns trigger
language plpgsql security definer set search_path = public as
$$ declare r public.rappels_reglage; n integer := 0;
begin
  if new.etape_bureau is distinct from old.etape_bureau then
    insert into public.dossier_changements (dossier_id, quoi, avant, apres) values (new.id, 'etape', old.etape_bureau, new.etape_bureau); n := n + 1;
  end if;
  if new.statut is distinct from old.statut then
    insert into public.dossier_changements (dossier_id, quoi, avant, apres) values (new.id, 'statut', old.statut, new.statut); n := n + 1;
  end if;
  if n > 0 then
    begin
      select * into r from public.rappels_reglage where id;
      if r.url is not null then
        perform net.http_post(url := r.url, headers := jsonb_build_object('Content-Type', 'application/json', 'x-rappels-secret', r.secret),
          body := '{"action":"changements"}'::jsonb, timeout_milliseconds := 15000);
      end if;
    exception when others then null;   -- jamais bloquant : la tâche de chaque minute rattrape
    end;
  end if;
  return new;
end $$;
revoke all on function public.dossier_changement_noter() from public, anon, authenticated;
drop trigger if exists dossier_changement on public.dossiers;
create trigger dossier_changement after update of etape_bureau, statut on public.dossiers for each row execute function public.dossier_changement_noter();

-- Prend (une seule fois) les changements à notifier : jamais deux notifications pour le même changement
create or replace function public.dossier_changements_prendre(p_limit integer default 50) returns table (id bigint, dossier_id uuid, quoi text, avant text, apres text, created_at timestamptz)
language sql security definer set search_path = public as
$$ update public.dossier_changements c set traite_at = now()
    where c.id in (select x.id from public.dossier_changements x where x.traite_at is null and x.created_at > now() - interval '1 day' order by x.id limit greatest(1, least(p_limit, 200)) for update skip locked)
   returning c.id, c.dossier_id, c.quoi, c.avant, c.apres, c.created_at $$;
revoke all on function public.dossier_changements_prendre(integer) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.dossier_changements_prendre(integer) to service_role; end if; end $$;

-- schedule_rappels garde aussi l'adresse (pour le déclencheur)
create or replace function public.schedule_rappels(p_url text) returns text
language plpgsql security definer set search_path = public as
$$ declare cmd text;
begin
  if p_url !~ '^https://[a-z0-9.-]+/functions/v1/rappels$' then raise exception 'URL de la fonction rappels invalide'; end if;
  update public.rappels_reglage set url = p_url where id;
  cmd := format('select net.http_post(url := %L, headers := jsonb_build_object(''Content-Type'', ''application/json'', ''x-rappels-secret'', (select secret from public.rappels_reglage where id)), body := ''{"action":"tick"}''::jsonb, timeout_milliseconds := 30000)', p_url);
  perform public.unschedule_rappels();
  perform cron.schedule('rappels-clients', '* * * * *', cmd);
  return 'rappels-clients : chaque minute';
exception when undefined_table or undefined_function or invalid_schema_name then
  raise exception 'pg_cron / pg_net indisponibles : impossible de planifier (%)', sqlerrm;
end $$;
revoke all on function public.schedule_rappels(text) from public, anon, authenticated;
