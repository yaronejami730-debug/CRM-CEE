-- Étape 88 (24/11/2026) : lieu du sinistre (ville ou code postal, autocomplétion des communes), demandé dans l'app des dossiers (/saisie)
-- juste après la déclaration à l'assurance, et modifiable dans le CRM. Rejouable.
alter table public.dossiers add column if not exists lieu_sinistre text check (lieu_sinistre is null or length(lieu_sinistre) <= 120);
alter table public.dossiers add column if not exists lieu_sinistre_insee text check (lieu_sinistre_insee is null or lieu_sinistre_insee ~ '^\d[\dAB]\d{3}$');
