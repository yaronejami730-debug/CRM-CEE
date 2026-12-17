-- Étape 100 (25/11/2026) : colonne « Statut » de la liste des dossiers = où en est le contact avec le client, à côté de l'étape.
-- Vide par défaut ; NRP 1, NRP 2, NRP 3… quand le client ne répond pas. Remis à vide quand on l'a joint, ou quand le dossier
-- change d'étape. Bouton du CRM (dossier_nrp) et Ringover : appel sortant non décroché → +1, appel décroché → vide.
-- Rejouable. Après 99_etapes_dossier.sql.
alter table public.dossiers add column if not exists nrp integer not null default 0 check (nrp between 0 and 99);
alter table public.dossiers add column if not exists nrp_at timestamptz;

create or replace function public.dossier_nrp(p_dossier uuid, p_action text) returns integer
language plpgsql security definer set search_path = public as
$$ declare n integer;
begin
  if auth.uid() is not null and not public.is_staff() then raise exception 'Accès refusé'; end if;
  if p_action = 'plus' then
    update public.dossiers set nrp = least(nrp + 1, 99), nrp_at = now() where id = p_dossier returning nrp into n;
  elsif p_action = 'joint' then
    update public.dossiers set nrp = 0, nrp_at = now() where id = p_dossier returning nrp into n;
  else raise exception 'action inconnue'; end if;
  return n;
end $$;
revoke all on function public.dossier_nrp(uuid, text) from public, anon;
grant execute on function public.dossier_nrp(uuid, text) to authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.dossier_nrp(uuid, text) to service_role; end if; end $$;

-- nouvelle étape : on repart de zéro
create or replace function public.nrp_etape() returns trigger language plpgsql as
$$ begin
  if new.etape_bureau is distinct from old.etape_bureau and new.nrp > 0 then new.nrp := 0; end if;
  return new;
end $$;
drop trigger if exists nrp_etape on public.dossiers;
create trigger nrp_etape before update of etape_bureau on public.dossiers for each row execute function public.nrp_etape();
