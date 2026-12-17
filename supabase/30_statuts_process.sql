-- Étape 30 : CRM de process. Garantie vérifiée, Accord assureur, Facturé et Payé ne font plus partie du parcours.
-- Ils restent acceptés en base (aucun dossier existant n'est modifié) mais ne sont plus proposés ni atteignables. Rejouable.
update public.statuts set legacy = true where key in ('Garantie vérifiée', 'Accord assureur', 'Facturé', 'Payé');
