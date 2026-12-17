-- 26/11/2026 : TOUTE nouvelle alerte du bureau (pièce, étape, technicien, appel…) part aussi sur le canal temps réel de l'app de saisie :
-- la cloche sonne à la seconde, sans attendre. Même canal et même événement que les messages (SQL 80). Une erreur n'empêche jamais l'alerte.
create or replace function public.saisie_alerte_diffuser() returns trigger
language plpgsql security definer set search_path = public as
$$ declare c text;
begin
  select canal into c from public.saisie_reglage where id;
  begin
    perform realtime.send(jsonb_build_object('dossier_id', new.dossier_id), 'message', 'saisie-' || c, false);
  exception when others then null;
  end;
  return new;
end $$;
revoke all on function public.saisie_alerte_diffuser() from public, anon, authenticated;
drop trigger if exists saisie_alerte_diffuser on public.saisie_alertes;
create trigger saisie_alerte_diffuser after insert on public.saisie_alertes for each row execute function public.saisie_alerte_diffuser();
