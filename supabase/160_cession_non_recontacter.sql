-- 160 (15/12/2026, propriétaire) : une cession « pas encore signée » ne bloque plus le rendez-vous. On propose les créneaux
-- quand même et le client est recontacté pour la signer. Texte de la notification du bureau mis à jour (déclencheur du SQL 158).
create or replace function public.cession_noter() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.cession_signee is distinct from old.cession_signee then
    perform public.dossier_evenement(new.id, 'cession', coalesce(new.cession_signee_par, 'Bureau'),
      case when new.cession_signee then '✍️ Cession de créance signée'
           when new.cession_signee = false then '⚠️ Cession de créance pas encore signée : recontacter le client pour la faire signer'
           else 'Cession de créance : réponse effacée' end);
  end if;
  return new;
end $$;
