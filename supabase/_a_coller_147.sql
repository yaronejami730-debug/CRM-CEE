-- 147 (09/12/2026) : commande des pièces et confirmation du calibreur sans l'app.
-- • Commande : le bureau note « Commande VSF » ou « Commande normale » ; le technicien répond « J'ai bien reçu les pièces » (photo facultative,
--   phase « pieces » des photos du technicien) ; relance le matin (8 h - 11 h) tant que ce n'est pas fait.
-- • Calibreur : bouton « Confirmer la date d'intervention » dans l'e-mail (jeton à usage unique, gardé haché), même sans l'app installée.
alter table public.dossiers add column if not exists commande_type text;
alter table public.dossiers add column if not exists commande_at timestamptz;
alter table public.dossiers add column if not exists pieces_recues_at timestamptz;
alter table public.dossiers add column if not exists pieces_relance_le date;
do $$ begin
  alter table public.dossiers add constraint dossiers_commande_type_ck check (commande_type is null or commande_type in ('vsf', 'normale'));
exception when duplicate_object then null; end $$;

alter table public.tech_photos drop constraint if exists tech_photos_phase_check;
alter table public.tech_photos add constraint tech_photos_phase_check
  check (phase in ('constat_impact', 'constat_compteur', 'constat_plaque', 'avant', 'repere_trace', 'pendant', 'repere_pose', 'apres', 'pieces'));

alter table public.cal_missions add column if not exists confirme_at timestamptz;
alter table public.cal_missions add column if not exists confirme_par text;
alter table public.cal_missions add column if not exists confirme_jeton text;   -- empreinte SHA-256 du jeton du bouton de l'e-mail
do $$ begin
  alter table public.cal_missions add constraint cal_missions_confirme_par_len check (length(coalesce(confirme_par, '')) <= 80);
exception when duplicate_object then null; end $$;

select count(*) filter (where commande_type is not null) commandes from public.dossiers;
