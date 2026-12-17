-- 142 (09/12/2026) : leads — nouvel état « Appelé ».
-- Appuyer sur « Appeler » ou sur le numéro passe un lead « À appeler » (nouveau) en « Appelé » : il est traité,
-- il ne compte plus dans « À traiter ». NRP ne compte plus comme un appel (le compteur NRP 1, 2, 3… est l'état lui-même).
alter table public.leads drop constraint if exists leads_etat_check;
alter table public.leads add constraint leads_etat_check check (etat in
  ('nouveau', 'appele', 'nrp1', 'nrp2', 'nrp3', 'nrp4', 'nrp5', 'rappeler', 'reflechit', 'pas_assure', 'deja_fait', 'hors_zone', 'faux_numero', 'pas_interesse', 'dossier'));

create or replace function public.leads_etat_statut() returns trigger language plpgsql as
$$ begin
  if tg_op = 'INSERT' and new.etat = 'nouveau' and coalesce(new.statut, 'Nouveau') <> 'Nouveau' then
    new.etat := case new.statut when 'Gagné' then 'dossier' when 'Perdu' then 'pas_interesse' when 'Injoignable' then 'nrp1' when 'Contacté' then 'appele' else 'rappeler' end;
  end if;
  if tg_op = 'INSERT' or new.etat is distinct from old.etat then
    new.etat_at := now();
    new.statut := case
      when new.etat = 'nouveau' then 'Nouveau'
      when new.etat = 'appele' then 'Contacté'
      when new.etat like 'nrp%' then 'Injoignable'
      when new.etat in ('rappeler', 'reflechit') then 'À rappeler'
      when new.etat = 'dossier' then 'Gagné'
      else 'Perdu' end;
  elsif new.statut is distinct from old.statut and new.etat = old.etat then
    -- un ancien écran a changé le statut : etat suit
    new.etat := case new.statut when 'Gagné' then 'dossier' when 'Perdu' then 'pas_interesse' when 'Injoignable' then 'nrp1'
      when 'À rappeler' then 'rappeler' when 'Nouveau' then 'nouveau' when 'Contacté' then 'appele' else 'rappeler' end;
    new.etat_at := now();
  end if;
  if new.dossier_id is not null and (tg_op = 'INSERT' or old.dossier_id is null) then new.etat := 'dossier'; new.statut := 'Gagné'; new.etat_at := now(); end if;
  if new.premier_appel_at is null and (new.ouvert_at is not null or new.last_call_at is not null) then new.premier_appel_at := coalesce(new.ouvert_at, new.last_call_at); end if;
  return new;
end $$;

-- CRM : « Appeler » (p_appel sans état) passe « À appeler » en « Appelé » ; NRP n'ajoute plus d'appel (le front n'envoie plus p_appel avec NRP)
create or replace function public.crm_lead_etat(p_id uuid, p_etat text, p_appel boolean default false) returns boolean language plpgsql security definer set search_path to 'public' as $function$ begin
  if not public.is_active() then raise exception 'Accès refusé'; end if;
  if p_etat is not null and p_etat not in ('nouveau', 'appele', 'nrp1', 'nrp2', 'nrp3', 'nrp4', 'nrp5', 'rappeler', 'reflechit', 'pas_assure', 'deja_fait', 'hors_zone', 'faux_numero', 'pas_interesse') then raise exception 'Statut inconnu'; end if;
  update leads set etat = coalesce(p_etat, case when p_appel and etat = 'nouveau' then 'appele' else etat end), ouvert_at = coalesce(ouvert_at, now()),
    next_callback_at = case when p_etat is not null and p_etat <> 'rappeler' then null else next_callback_at end,
    call_count = call_count + case when p_appel then 1 else 0 end, last_call_at = case when p_appel then now() else last_call_at end
   where id = p_id and kind = 'client';
  return found;
end $function$;

-- leads déjà appelés mais restés « À appeler »
update public.leads set etat = 'appele' where etat = 'nouveau' and call_count > 0 and dossier_id is null;
select etat, count(*) from public.leads where kind = 'client' and dossier_id is null group by 1 order by 2 desc;
