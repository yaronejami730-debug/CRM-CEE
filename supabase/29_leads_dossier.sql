-- Étape 29 : un lead « client » devient un dossier en un clic (nom, prénom, email, téléphone repris). Rejouable.
-- À lancer après 28_portail_avance.sql. Réservé au super administrateur (comme toute la prospection).
alter table public.leads add column if not exists dossier_id uuid references public.dossiers(id) on delete set null;

create or replace function public.lead_to_dossier(p_lead uuid) returns uuid
language plpgsql security definer set search_path = public as
$$ declare l public.leads; prenom text; nom text; did uuid;
begin
  if not public.is_admin() then raise exception 'accès refusé'; end if;
  select * into l from public.leads where id = p_lead for update;
  if not found then raise exception 'lead introuvable'; end if;
  if l.kind <> 'client' then raise exception 'Seul un lead client devient un dossier'; end if;
  if l.do_not_contact then raise exception 'Personne opposée au contact'; end if;
  if l.dossier_id is not null and exists (select 1 from public.dossiers where id = l.dossier_id) then return l.dossier_id; end if;
  prenom := nullif(split_part(btrim(coalesce(l.contact_nom, '')), ' ', 1), '');
  nom := nullif(btrim(substr(btrim(coalesce(l.contact_nom, '')), length(coalesce(prenom, '')) + 1)), '');
  if nom is null then nom := prenom; prenom := null; end if;
  insert into public.dossiers (plaque, client_nom, client_prenom, client_email, client_telephone, client_adresse)
    values (null, coalesce(nom, l.societe), prenom, l.email, l.telephone, l.ville) returning id into did;
  update public.leads set dossier_id = did, statut = case when statut in ('Nouveau', 'À rappeler', 'Contacté', 'Injoignable') then 'Intéressé' else statut end where id = p_lead;
  return did;
end $$;
revoke all on function public.lead_to_dossier(uuid) from public, anon;
grant execute on function public.lead_to_dossier(uuid) to authenticated;
