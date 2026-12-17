-- Étape 82 (23/11/2026) : suivi du bureau. Où en est le dossier avant l'intervention, changé à la main depuis le lien /saisie ou le CRM :
-- Nouveau → Attente documents → Attente vérif → Attente vérif Réseauglass → Acceptation assurance → Faire signer les documents → Organiser l'intervention.
-- Indépendant du statut du parcours (dossiers.statut), qui n'est pas touché. Miroir : supabase/functions/_shared/etapes.ts. Rejouable.
alter table public.dossiers add column if not exists etape_bureau text not null default 'nouveau';
alter table public.dossiers drop constraint if exists dossiers_etape_bureau_check;
alter table public.dossiers add constraint dossiers_etape_bureau_check
  check (etape_bureau in ('nouveau', 'attente_documents', 'attente_verif', 'attente_verif_rg', 'acceptation', 'signature', 'intervention'));
