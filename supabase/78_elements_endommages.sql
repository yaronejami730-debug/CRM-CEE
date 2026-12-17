-- Étape 78 : éléments endommagés, mêmes libellés que Réseauglass (pare-brise, vitres, triangles, custodes, toit, phares, feux, rétroviseurs…).
-- Plusieurs éléments possibles par dossier ; la colonne vitrage reste le vitrage principal (parcours, calibrage). Rejouable. Après 77.
alter table public.dossiers add column if not exists elements_endommages text[];
alter table public.dossiers drop constraint if exists dossiers_elements_chk;
alter table public.dossiers add constraint dossiers_elements_chk check (elements_endommages is null or cardinality(elements_endommages) <= 20);
