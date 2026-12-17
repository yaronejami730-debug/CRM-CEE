-- Étape 53 : un numéro déjà connu qui refait une demande sur la landing remonte dans la boîte « Leads » au lieu d'être ignoré. Rejouable.
-- demande_at = date de la dernière demande (création, ou nouvelle demande du même numéro) : c'est elle qu'affiche « il y a X minutes ».
alter table public.leads add column if not exists demande_at timestamptz;
update public.leads set demande_at = created_at where demande_at is null;
alter table public.leads alter column demande_at set default now();
alter table public.leads alter column demande_at set not null;

create or replace function public.landing_lead_repeat(p_telephone text, p_note text, p_vehicule text, p_dommage text, p_assure text, p_plaque text,
  p_source text, p_campagne text) returns text
language plpgsql security definer set search_path = public as
$$ declare l public.leads;
begin
  select * into l from public.leads where kind = 'client' and phone_norm = public.phone_digits(p_telephone) for update;
  if not found then return 'inconnu'; end if;
  if l.do_not_contact then return 'opposition'; end if;
  update public.leads set
    demande_at = now(),
    -- remonte dans la boîte « Leads » seulement si personne ne s'en occupe déjà (ni télépro, ni dossier)
    stade = case when l.assigned_to is null and l.dossier_id is null and l.statut in ('Nouveau', 'À rappeler', 'Injoignable') then 'lead' else l.stade end,
    vehicule = coalesce(nullif(p_vehicule, ''), vehicule), dommage = coalesce(nullif(p_dommage, ''), dommage),
    assure_bris_glace = coalesce(nullif(p_assure, ''), assure_bris_glace), plaque = coalesce(nullif(p_plaque, ''), plaque),
    notes = left(concat_ws(E'\n', notes, 'Nouvelle demande le ' || to_char(now() at time zone 'Europe/Paris', 'DD/MM/YYYY HH24:MI') || ' (' || p_campagne || ')' || coalesce(' : ' || nullif(p_note, ''), '')), 4000)
    where id = l.id;
  return case when l.assigned_to is null and l.dossier_id is null and l.statut in ('Nouveau', 'À rappeler', 'Injoignable') then 'remonte' else 'suivi' end;
end $$;
revoke all on function public.landing_lead_repeat(text, text, text, text, text, text, text, text) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.landing_lead_repeat(text, text, text, text, text, text, text, text) to service_role; end if; end $$;
