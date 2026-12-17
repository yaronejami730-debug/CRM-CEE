-- 149 (09/12/2026) : UNE seule façon de faire (demande du propriétaire). Le calibreur dit seulement s'il est disponible
-- (Oui / Non, dans l'app ou avec les boutons de l'e-mail, sans l'app) ; seul le bureau confirme le rendez-vous dans le CRM.
-- Jeton à usage unique par question (gardé haché) pour les boutons de l'e-mail ; qui a répondu (app ou e-mail).
alter table public.rdv_creneaux add column if not exists calib_jeton text;
alter table public.rdv_creneaux add column if not exists calib_rep_par text;
do $$ begin
  alter table public.rdv_creneaux add constraint rdv_creneaux_calib_rep_par_len check (length(coalesce(calib_rep_par, '')) <= 80);
exception when duplicate_object then null; end $$;
select count(*) from public.rdv_creneaux;
