-- Étape 99 (25/11/2026) : les étapes du dossier, dans l'ordre du propriétaire, et ce qui avance tout seul.
--   1 Nouveau                       (dossier créé)
--   2 Attente documents             AUTO dès que le lien est envoyé au client (ou qu'une pièce arrive)
--   3 Documents reçus · à vérifier  AUTO quand carte grise ET attestation sont reçues (le bureau vérifie, rappelle le client)
--   4 Instruction Réseau Glace      à la main
--   5 Acceptation assurance         à la main
--   6 Faire signer les documents    à la main
--   7 Organiser l'intervention      à la main
--   8 Intervention en cours         AUTO le jour de l'intervention
--   9 Intervention terminée         AUTO quand le technicien a fini (4 photos) ou la pose est faite
--  10 Attente facturation assurance AUTO le lendemain de l'intervention
-- Tâche « etapes-auto » toutes les 10 minutes. Rejouable. Après 98_messages_vocaux.sql.
alter table public.dossiers drop constraint if exists dossiers_etape_bureau_check;
alter table public.dossiers add constraint dossiers_etape_bureau_check
  check (etape_bureau in ('nouveau', 'attente_documents', 'attente_verif', 'attente_verif_rg', 'acceptation', 'signature', 'intervention',
                          'intervention_en_cours', 'intervention_terminee', 'attente_facturation'));

-- Pièces : rien → reste là où il est ; lien envoyé ou une pièce → Attente documents ; carte grise + attestation → à vérifier
create or replace function public.etape_bureau_auto(p_dossier uuid) returns void
language plpgsql security definer set search_path = public as
$$ declare e text; cible text; lien boolean;
begin
  select etape_bureau into e from public.dossiers where id = p_dossier;
  if e is null or e not in ('nouveau', 'attente_documents') then return; end if;
  cible := public.etape_bureau_calculee(p_dossier);
  lien := exists (select 1 from public.client_tokens k where k.dossier_id = p_dossier and k.kind = 'portail' and k.sent_at is not null);
  if cible = 'nouveau' and lien then cible := 'attente_documents'; end if;
  if cible = 'attente_verif' or (cible = 'attente_documents' and e = 'nouveau') then
    update public.dossiers set etape_bureau = cible where id = p_dossier;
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
-- (25/11/2026) ces deux déclencheurs avaient disparu de la base : une pièce reçue ne faisait plus avancer l'étape
drop trigger if exists etape_bureau_photo on public.photos;
create trigger etape_bureau_photo after insert on public.photos for each row execute function public.etape_bureau_declencher();
drop trigger if exists etape_bureau_document on public.dossier_documents;
create trigger etape_bureau_document after insert on public.dossier_documents for each row execute function public.etape_bureau_declencher();

-- Jour de l'intervention, fin, lendemain
create or replace function public.etapes_auto() returns int
language plpgsql security definer set search_path = public as
$$ declare auj date := (now() at time zone 'Europe/Paris')::date; n int := 0; k int;
begin
  update public.dossiers set etape_bureau = 'intervention_en_cours'
   where purged_at is null and statut not in ('Annulé', 'Clos') and date_intervention::date = auj
     and etape_bureau not in ('intervention_en_cours', 'intervention_terminee', 'attente_facturation');
  get diagnostics k = row_count; n := n + k;
  update public.dossiers set etape_bureau = 'intervention_terminee'
   where purged_at is null and etape_bureau = 'intervention_en_cours'
     and (tech_done_at is not null or statut in ('Posé', 'Clos') or date_intervention::date < auj);
  get diagnostics k = row_count; n := n + k;
  update public.dossiers set etape_bureau = 'attente_facturation'
   where purged_at is null and etape_bureau = 'intervention_terminee' and date_intervention::date < auj;
  get diagnostics k = row_count; n := n + k;
  return n;
end $$;
revoke all on function public.etapes_auto() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from cron.job where jobname = 'etapes-auto') then perform cron.unschedule('etapes-auto'); end if;
  perform cron.schedule('etapes-auto', '*/10 * * * *', 'select public.etapes_auto()');
end $$;

-- Rattrapage : dossiers dont le lien est parti mais restés en « Nouveau »
update public.dossiers d set etape_bureau = 'attente_documents'
 where d.purged_at is null and d.etape_bureau = 'nouveau'
   and exists (select 1 from public.client_tokens k where k.dossier_id = d.id and k.kind = 'portail' and k.sent_at is not null);
do $$ declare r record; begin
  for r in select id from public.dossiers where purged_at is null and etape_bureau in ('nouveau', 'attente_documents') loop
    perform public.etape_bureau_auto(r.id);
  end loop;
end $$;
select public.etapes_auto();
