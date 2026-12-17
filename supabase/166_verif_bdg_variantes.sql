-- 166 (16/12/2026, propriétaire) : Vérif BDG en 4 états, comme chez Réseau Glace.
--   ok             : client assuré BDG, les travaux peuvent démarrer
--   assure_attente : client assuré BDG, mais en attente de validation par l'assurance : ne pas démarrer
--   attente        : vérification en cours (pas encore de réponse) : ne pas démarrer
--   refuse         : client non assuré BDG
alter table public.dossiers drop constraint if exists dossiers_verif_bdg_check;
alter table public.dossiers add constraint dossiers_verif_bdg_check check (verif_bdg in ('ok', 'assure_attente', 'attente', 'refuse'));

create or replace function public.verif_bdg_noter() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.verif_bdg is distinct from old.verif_bdg then
    new.verif_bdg_at := now();
    perform public.dossier_evenement(new.id, 'verif_bdg', old.verif_bdg,
      case new.verif_bdg when 'ok' then '✅ Client assuré BDG : les travaux peuvent démarrer'
                         when 'assure_attente' then '🟡 Client assuré BDG, en attente de validation par l’assurance : ne pas démarrer les travaux'
                         when 'attente' then '⏳ Vérif BDG en attente : ne pas démarrer les travaux'
                         when 'refuse' then '❌ Client non assuré BDG'
                         else 'Vérif BDG effacée' end);
  end if;
  return new;
end $$;
revoke all on function public.verif_bdg_noter() from public, anon, authenticated;
