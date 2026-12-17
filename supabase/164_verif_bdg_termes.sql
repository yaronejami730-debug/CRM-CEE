-- 164 (16/12/2026) : termes de Réseau Glace dans la notification « Vérif BDG »
create or replace function public.verif_bdg_noter() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.verif_bdg is distinct from old.verif_bdg then
    new.verif_bdg_at := now();
    perform public.dossier_evenement(new.id, 'verif_bdg', old.verif_bdg,
      case new.verif_bdg when 'ok' then '✅ Client assuré BDG : les travaux peuvent démarrer'
                         when 'attente' then '⏳ En attente de validation par l’assurance : ne pas démarrer les travaux'
                         when 'refuse' then '❌ Client non assuré BDG'
                         else 'Vérif BDG effacée' end);
  end if;
  return new;
end $$;
revoke all on function public.verif_bdg_noter() from public, anon, authenticated;
