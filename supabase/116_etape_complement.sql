-- 116 · Étape « Compléments demandés » (26/11/2026), entre « Instruction Réseau Glace » et « Acceptation assurance », à la main :
-- l'assurance demande une pièce ou une info en plus, ou le client attend une réponse avant d'accepter (le cadeau…).
alter table public.dossiers drop constraint if exists dossiers_etape_bureau_check;
alter table public.dossiers add constraint dossiers_etape_bureau_check
  check (etape_bureau in ('nouveau', 'attente_documents', 'attente_verif_rg', 'complement', 'acceptation', 'signature', 'intervention',
                          'intervention_planifiee', 'intervention_en_cours', 'intervention_terminee', 'attente_facturation'));
