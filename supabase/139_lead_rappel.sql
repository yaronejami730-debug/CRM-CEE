-- 139 (02/12/2026) : lead « À rappeler » avec une date et une heure (leads.next_callback_at) dans le CRM.
-- La saisie passe par sa fonction (saisie-dossier) ; le CRM par ces fonctions. Notification à l'heure : fonction « rappels ».
create or replace function public.crm_leads() returns setof jsonb language plpgsql stable security definer set search_path to 'public' as $function$ begin
  if not public.is_active() then raise exception 'Accès refusé'; end if;
  return query
    select jsonb_build_object('id', l.id, 'contact_prenom', l.contact_prenom, 'contact_nom', l.contact_nom, 'telephone', l.telephone, 'email', l.email,
      'plaque', l.plaque, 'ville', l.ville, 'code_postal', l.code_postal, 'source', l.source, 'vehicule', l.vehicule, 'dommage', l.dommage, 'notes', l.notes,
      'statut', l.statut, 'etat', l.etat, 'next_callback_at', l.next_callback_at, 'call_count', l.call_count, 'last_call_at', l.last_call_at, 'demande_at', l.demande_at, 'created_at', l.created_at,
      'dossier_id', l.dossier_id, 'dossier_numero', (select d.numero from dossiers d where d.id = l.dossier_id))
      from leads l
     where l.kind = 'client' and l.source like 'LeadGold%' and not l.do_not_contact
     order by coalesce(l.demande_at, l.created_at) desc limit 1000;
end $function$;

-- changer de statut (autre que « À rappeler ») efface la date de rappel
create or replace function public.crm_lead_etat(p_id uuid, p_etat text, p_appel boolean default false) returns boolean language plpgsql security definer set search_path to 'public' as $function$ begin
  if not public.is_active() then raise exception 'Accès refusé'; end if;
  if p_etat is not null and p_etat not in ('nouveau', 'nrp1', 'nrp2', 'nrp3', 'nrp4', 'nrp5', 'rappeler', 'reflechit', 'pas_assure', 'deja_fait', 'hors_zone', 'faux_numero', 'pas_interesse') then raise exception 'Statut inconnu'; end if;
  update leads set etat = coalesce(p_etat, etat), ouvert_at = coalesce(ouvert_at, now()),
    next_callback_at = case when p_etat is not null and p_etat <> 'rappeler' then null else next_callback_at end,
    call_count = call_count + case when p_appel then 1 else 0 end, last_call_at = case when p_appel then now() else last_call_at end
   where id = p_id and kind = 'client';
  return found;
end $function$;

create or replace function public.crm_lead_rappel(p_id uuid, p_quand timestamptz) returns boolean language plpgsql security definer set search_path to 'public' as $function$ begin
  if not public.is_active() then raise exception 'Accès refusé'; end if;
  if p_quand is null or p_quand < now() - interval '5 minutes' or p_quand > now() + interval '90 days' then raise exception 'Date de rappel invalide'; end if;
  update leads set etat = 'rappeler', next_callback_at = p_quand, ouvert_at = coalesce(ouvert_at, now()) where id = p_id and kind = 'client';
  return found;
end $function$;
revoke all on function public.crm_lead_rappel(uuid, timestamptz) from public, anon;
grant execute on function public.crm_lead_rappel(uuid, timestamptz) to authenticated;

select 'ok 139' as fait, count(*) filter (where proname = 'crm_lead_rappel') as fonction from pg_proc where proname in ('crm_lead_rappel');
