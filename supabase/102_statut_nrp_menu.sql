-- Étape 102 (25/11/2026) : « Statut » en menu déroulant (—, NRP 1 à 5, Client joint) et l'heure à laquelle le client a été joint
-- (« ✓ Client joint jeudi à 14 h 32 · Ringover »). dossiers.nrp_source : 'ringover' ou 'manuel'. Rejouable. Après 101.
alter table public.dossiers add column if not exists nrp_source text check (nrp_source is null or nrp_source in ('ringover', 'manuel'));

create or replace function public.dossier_nrp(p_dossier uuid, p_action text) returns integer
language plpgsql security definer set search_path = public as
$$ declare n integer; src text := case when auth.uid() is null then 'ringover' else 'manuel' end;
begin
  if auth.uid() is not null and not public.is_staff() then raise exception 'Accès refusé'; end if;
  if p_action = 'plus' then
    update public.dossiers set nrp = least(nrp + 1, 99), nrp_at = now(), nrp_source = src where id = p_dossier returning nrp into n;
  elsif p_action = 'joint' then
    update public.dossiers set nrp = 0, nrp_at = now(), nrp_source = src where id = p_dossier returning nrp into n;
  elsif p_action ~ '^nrp[0-9]{1,2}$' then
    update public.dossiers set nrp = substr(p_action, 4)::int, nrp_at = now(), nrp_source = src where id = p_dossier returning nrp into n;
  elsif p_action = 'vide' then
    update public.dossiers set nrp = 0, nrp_at = null, nrp_source = null where id = p_dossier returning nrp into n;
  else raise exception 'action inconnue'; end if;
  return n;
end $$;

-- nouvelle étape : statut vide (y compris « joint à … »)
create or replace function public.nrp_etape() returns trigger language plpgsql as
$$ begin
  if new.etape_bureau is distinct from old.etape_bureau then new.nrp := 0; new.nrp_at := null; new.nrp_source := null; end if;
  return new;
end $$;
