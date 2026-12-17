-- 114 · Nouvelle étape « Intervention planifiée » (26/11/2026)
-- Après « Organiser l'intervention » : le rendez-vous est confirmé des deux côtés (technicien affecté + date + heure fixées,
-- par validation d'une date du technicien ou par le bureau). Automatique ; le jour J, le passage à « Intervention en cours » reste celui de SQL 99.
alter table public.dossiers drop constraint if exists dossiers_etape_bureau_check;
alter table public.dossiers add constraint dossiers_etape_bureau_check
  check (etape_bureau in ('nouveau', 'attente_documents', 'attente_verif', 'attente_verif_rg', 'acceptation', 'signature', 'intervention',
                          'intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation'));

create or replace function public.etape_intervention_planifiee() returns trigger
language plpgsql set search_path = public as $$
declare pret boolean := new.tech_contact_id is not null and new.date_intervention is not null and new.heure_intervention is not null;
begin
  if new.etape_bureau in ('intervention_en_cours', 'intervention_terminee', 'attente_facturation') then return new; end if;
  if pret and new.date_intervention::date >= (now() at time zone 'Europe/Paris')::date then
    new.etape_bureau := 'intervention_planifiee';
  elsif not pret and new.etape_bureau = 'intervention_planifiee' then
    new.etape_bureau := 'intervention';   -- date ou technicien retiré : retour à « Organiser l'intervention »
  end if;
  return new;
end $$;
revoke all on function public.etape_intervention_planifiee() from public, anon, authenticated;
drop trigger if exists etape_intervention_planifiee on public.dossiers;
create trigger etape_intervention_planifiee before insert or update of tech_contact_id, date_intervention, heure_intervention on public.dossiers
  for each row execute function public.etape_intervention_planifiee();

-- Dossiers déjà planifiés (rendez-vous à venir)
update public.dossiers set tech_contact_id = tech_contact_id
 where purged_at is null and tech_contact_id is not null and date_intervention is not null and heure_intervention is not null
   and date_intervention::date >= (now() at time zone 'Europe/Paris')::date
   and etape_bureau not in ('intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation');
