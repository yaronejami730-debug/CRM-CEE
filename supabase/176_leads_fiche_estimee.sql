-- 176 · Fiche estimée d'un lead (17/12/2026, Eco Habitat) : pré-classement d'après ce que donne la pub / la data
-- (tranche de revenus déclarée, nombre de personnes, code postal). Indicatif seulement : la vraie fiche se calcule à la saisie
-- avec le revenu fiscal de référence (ancien barème 2026 en attendant le 2027, supabase/functions/_shared/cee.ts).
alter table public.leads add column if not exists fiche_estimee text;
alter table public.leads drop constraint if exists leads_fiche_estimee_chk;
alter table public.leads add constraint leads_fiche_estimee_chk check (fiche_estimee is null or fiche_estimee in ('tres_modeste', 'modeste', 'intermediaire', 'superieur'));

do $$ declare r record; def text; begin
  for r in select p.oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname = 'crm_leads' and p.prokind = 'f' loop
    def := pg_get_functiondef(r.oid);
    if def not like '%fiche_estimee%' then
      execute replace(def, '''dossier_id'', l.dossier_id,', '''dossier_id'', l.dossier_id, ''fiche_estimee'', l.fiche_estimee, ''commentaire'', l.commentaire,');
    end if;
  end loop;
end $$;
