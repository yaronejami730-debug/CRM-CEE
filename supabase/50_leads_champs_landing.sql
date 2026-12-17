-- Étape 50 : les champs du formulaire de la landing (véhicule, dommage, assuré bris de glace, plaque) ont leurs propres colonnes
-- dans le lead, et passent dans le dossier à la conversion (plaque, véhicule). Rejouable. À lancer après 45_equipe_et_leads.sql.
alter table public.leads add column if not exists vehicule text, add column if not exists dommage text,
  add column if not exists assure_bris_glace text, add column if not exists plaque text;

create or replace function public.lead_to_dossier(p_lead uuid) returns uuid
language plpgsql security definer set search_path = public as
$$ declare l public.leads; prenom text; nom text; did uuid; pl text;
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
  -- plaque reprise seulement si elle a le format SIV (AA-123-AA) ; sinon elle reste lisible sur le lead
  pl := upper(regexp_replace(coalesce(l.plaque, ''), '[^A-Za-z0-9]', '', 'g'));
  pl := case when pl ~ '^[A-Z]{2}[0-9]{3}[A-Z]{2}$' then substr(pl, 1, 2) || '-' || substr(pl, 3, 3) || '-' || substr(pl, 6, 2) else null end;
  insert into public.dossiers (plaque, marque, client_nom, client_prenom, client_email, client_telephone, client_adresse, assureur)
    values (pl, nullif(btrim(coalesce(l.vehicule, '')), ''), coalesce(nom, l.societe), prenom, l.email, l.telephone, l.ville,
            case when coalesce(btrim(l.assureur), '') in ('', 'Autre', 'Je ne sais pas') then null else btrim(l.assureur) end) returning id into did;
  update public.leads set dossier_id = did, statut = case when statut in ('Nouveau', 'À rappeler', 'Contacté', 'Injoignable') then 'Intéressé' else statut end where id = p_lead;
  return did;
end $$;
revoke all on function public.lead_to_dossier(uuid) from public, anon;
grant execute on function public.lead_to_dossier(uuid) to authenticated;
