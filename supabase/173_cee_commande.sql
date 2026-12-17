-- 173 · Commande et pose de la PAC sur la fiche du dossier (17/12/2026, Eco Habitat) :
-- pompe à chaleur posée, poseur (= technicien du dossier, tech_contact_id), prix de la PAC, prix du poseur, télépro, source du lead.
alter table public.dossiers add column if not exists pac_modele text;
alter table public.dossiers add column if not exists pac_prix numeric(10,2);
alter table public.dossiers add column if not exists poseur_prix numeric(10,2);
alter table public.dossiers add column if not exists telepro text;
alter table public.dossiers add column if not exists lead_source text;
alter table public.dossiers drop constraint if exists dossiers_cee_commande_chk;
alter table public.dossiers add constraint dossiers_cee_commande_chk check (
  length(coalesce(pac_modele, '')) <= 200 and length(coalesce(telepro, '')) <= 120 and length(coalesce(lead_source, '')) <= 300
  and (pac_prix is null or pac_prix between 0 and 1000000) and (poseur_prix is null or poseur_prix between 0 and 1000000));

-- Un lead rattaché à un dossier lui donne sa source (et le télépro qui l'a pris), si la fiche ne les a pas déjà
create or replace function public.lead_source_vers_dossier() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  if new.dossier_id is not null and new.dossier_id is distinct from old.dossier_id then
    update public.dossiers d set
      lead_source = coalesce(d.lead_source, nullif(concat_ws(' · ', nullif(new.source, ''), nullif(new.plateforme, ''), nullif(new.campagne, '')), '')),
      telepro = coalesce(d.telepro, (select nullif(p.nom, '') from public.profiles p where p.id = new.assigned_to))
     where d.id = new.dossier_id;
  end if;
  return new;
exception when others then return new;
end $$;
revoke all on function public.lead_source_vers_dossier() from public, anon, authenticated;
drop trigger if exists lead_source_vers_dossier on public.leads;
create trigger lead_source_vers_dossier after update of dossier_id on public.leads for each row execute function public.lead_source_vers_dossier();
