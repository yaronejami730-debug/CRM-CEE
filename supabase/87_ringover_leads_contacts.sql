-- Étape 87 (24/11/2026) : tout le carnet du CRM chez Ringover (demande du propriétaire), pas seulement les clients des dossiers :
--   • les prospects (leads) qui ont un téléphone et pas encore de dossier (ceux qui ont un dossier sont déjà envoyés par l'étape 84) ;
--   • la table contacts (techniciens, calibreurs, partenaires, apporteurs d'affaires).
-- Même fonction Edge « ringover », même tâche planifiée : après les dossiers, il traite ces fiches dans la limite du lot par minute.
-- Rejouable. Après 84_ringover.sql.

create table if not exists public.ringover_contacts_crm (
  source text not null check (source in ('lead', 'contact')),
  ref_id uuid not null,
  contact_id bigint,
  numero text,
  essais integer not null default 0,
  erreur text,
  updated_at timestamptz not null default now(),
  primary key (source, ref_id)
);
alter table public.ringover_contacts_crm enable row level security;
revoke all on public.ringover_contacts_crm from anon, authenticated;

create or replace function public.ringover_crm_a_synchroniser(p_limit integer default 8)
returns table (source text, id uuid, prenom text, nom text, societe text, telephone text)
language sql stable security definer set search_path = public as
$$ with fiches as (
     select 'lead'::text as source, l.id, l.contact_prenom::text as prenom, l.contact_nom::text as nom,
            ('Prospect' || coalesce(' · ' || nullif(btrim(l.societe), ''), ''))::text as societe, l.telephone::text as telephone, l.created_at
       from public.leads l
      where l.dossier_id is null and coalesce(btrim(l.telephone), '') <> ''
     union all
     select 'contact', c.id, c.prenom::text, c.nom::text,
            (coalesce(c.type, 'Contact') || coalesce(' · ' || nullif(btrim(c.entreprise), ''), ''))::text, c.telephone::text, c.created_at
       from public.contacts c
      where coalesce(btrim(c.telephone), '') <> '')
   select f.source, f.id, f.prenom, f.nom, f.societe, f.telephone
     from fiches f
     left join public.ringover_contacts_crm r on r.source = f.source and r.ref_id = f.id
    where r.ref_id is null
       or (r.contact_id is null and r.essais < 5 and r.updated_at < now() - interval '10 minutes')
       or r.numero is distinct from regexp_replace(f.telephone, '\D', '', 'g')
    order by f.created_at desc
    limit greatest(1, least(coalesce(p_limit, 8), 50)) $$;

create or replace function public.ringover_crm_noter(p_source text, p_id uuid, p_contact bigint, p_telephone text, p_erreur text default null, p_definitif boolean default false)
returns void language sql security definer set search_path = public as
$$ insert into public.ringover_contacts_crm (source, ref_id, contact_id, numero, essais, erreur, updated_at)
   values (p_source, p_id, p_contact, regexp_replace(coalesce(p_telephone, ''), '\D', '', 'g'), case when p_contact is not null then 0 when p_definitif then 99 else 1 end, left(p_erreur, 200), now())
   on conflict (source, ref_id) do update set
     contact_id = excluded.contact_id,
     essais = case when excluded.contact_id is not null then 0 when p_definitif then 99
                   when public.ringover_contacts_crm.numero is distinct from excluded.numero then 1 else public.ringover_contacts_crm.essais + 1 end,
     numero = excluded.numero, erreur = excluded.erreur, updated_at = now() $$;

revoke all on function public.ringover_crm_a_synchroniser(integer), public.ringover_crm_noter(text, uuid, bigint, text, text, boolean) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.ringover_crm_a_synchroniser(integer), public.ringover_crm_noter(text, uuid, bigint, text, text, boolean) to service_role; end if; end $$;
