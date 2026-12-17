-- 138 (02/12/2026) : une pose suspendue garde sa date prévue pour l'agenda (« pose prévue mais suspendue ») et l'alerte du bureau la veille.
-- date_intervention reste vidée à la suspension : aucun rappel ni SMS client ne peut partir.
alter table public.dossiers add column if not exists pose_suspendue_date date;
alter table public.dossiers add column if not exists pose_suspendue_heure time;
alter table public.dossiers add column if not exists pose_suspendue_alerte text;   -- date (AAAA-MM-JJ) de la dernière alerte « prévue demain mais suspendue »

-- Martin (D-26-0062) : suspendue le 01/12, pose qui était prévue le jeudi 3 décembre à 15 h
update public.dossiers set pose_suspendue_date = date '2026-12-03', pose_suspendue_heure = time '15:00'
where numero = 'D-26-0062' and pose_suspendue_at is not null and pose_suspendue_date is null;


-- Reprogrammer une pose suspendue (nouvelle date, d'où qu'elle vienne : CRM, saisie, technicien) lève la suspension :
-- la pose redevient « programmée » et les messages au client repartent normalement.
create or replace function public.lever_suspension_si_reprogrammee() returns trigger language plpgsql as $$
begin
  if new.pose_suspendue_at is not null and old.pose_suspendue_at is not null
     and new.date_intervention is not null and new.date_intervention is distinct from old.date_intervention then
    new.pose_suspendue_at := null; new.pose_suspendue_raison := null; new.pose_suspendue_note := null; new.pose_suspendue_rdv := null;
    new.pose_suspendue_date := null; new.pose_suspendue_heure := null; new.pose_suspendue_alerte := null;
  end if;
  return new;
end $$;
drop trigger if exists trg_lever_suspension on public.dossiers;
create trigger trg_lever_suspension before update of date_intervention on public.dossiers
  for each row execute function public.lever_suspension_si_reprogrammee();

select numero, client_nom, pose_suspendue_date, pose_suspendue_heure, pose_suspendue_raison from public.dossiers where pose_suspendue_at is not null;
