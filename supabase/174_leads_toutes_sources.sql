-- 174 · Leads de toutes les sources (17/12/2026, Eco Habitat). Avant : seuls les leads « LeadGold · … » (fournisseur d'Express Pare-Brise)
-- apparaissaient dans le CRM, la saisie et les statistiques. Maintenant : tout lead client, sauf les rappels manuels et les retours terrain.
create or replace function public.est_lead_pub(p_source text) returns boolean language sql immutable as
$$ select coalesce(p_source, '') not in ('Rappel manuel', 'Retour terrain du technicien') $$;

do $$ declare r record; def text; begin
  for r in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.prokind = 'f' and pg_get_functiondef(p.oid) like '%like ''LeadGold\%''%' loop
    def := regexp_replace(pg_get_functiondef(r.oid), '([a-z_]+\.)?source like ''LeadGold%''', 'public.est_lead_pub(\1source)', 'g');
    execute def;
  end loop;
end $$;
grant execute on function public.est_lead_pub(text) to authenticated, service_role;
