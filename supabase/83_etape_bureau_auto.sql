-- Étape 83 (23/11/2026) : le suivi du bureau avance seul sur ses deux premières étapes (demande du propriétaire) :
--   Nouveau            → Attente documents : dès que le lien du client est envoyé ;
--   Nouveau / Attente documents → Attente vérif : dès que les 3 pièces obligatoires sont là (carte grise, attestation, photo du vitrage en entier),
--                                                 envoyées par le client OU ajoutées par le bureau.
-- Les étapes suivantes restent manuelles et ne sont jamais touchées ; rien ne revient en arrière. Une erreur ici ne bloque jamais un envoi
-- de lien ni un dépôt de pièce. Rejouable. Après 82_etape_bureau.sql.
create or replace function public.etape_bureau_auto(p_dossier uuid) returns void
language plpgsql security definer set search_path = public as
$$ declare e text; c jsonb;
begin
  select etape_bureau into e from public.dossiers where id = p_dossier;
  if e is null or e not in ('nouveau', 'attente_documents') then return; end if;
  c := public.portal_completude(p_dossier);
  if (c ->> 'recus')::int >= (c ->> 'attendus')::int then
    update public.dossiers set etape_bureau = 'attente_verif' where id = p_dossier;
  elsif e = 'nouveau' and exists (select 1 from public.client_tokens t where t.dossier_id = p_dossier and t.kind = 'portail' and t.sent_at is not null) then
    update public.dossiers set etape_bureau = 'attente_documents' where id = p_dossier;
  end if;
end $$;
revoke all on function public.etape_bureau_auto(uuid) from public, anon, authenticated;

create or replace function public.etape_bureau_declencher() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  begin perform public.etape_bureau_auto(new.dossier_id); exception when others then null; end;
  return new;
end $$;
revoke all on function public.etape_bureau_declencher() from public, anon, authenticated;

drop trigger if exists etape_bureau_lien on public.client_tokens;
create trigger etape_bureau_lien after insert or update of sent_at on public.client_tokens for each row execute function public.etape_bureau_declencher();
drop trigger if exists etape_bureau_photo on public.photos;
create trigger etape_bureau_photo after insert on public.photos for each row execute function public.etape_bureau_declencher();
drop trigger if exists etape_bureau_document on public.dossier_documents;
create trigger etape_bureau_document after insert on public.dossier_documents for each row execute function public.etape_bureau_declencher();

-- Rattrapage des dossiers existants encore à « Nouveau » (lien déjà envoyé, pièces déjà reçues)
select public.etape_bureau_auto(id) from public.dossiers where etape_bureau = 'nouveau' and purged_at is null;
