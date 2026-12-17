-- 130 · 28/11/2026 : à l'envoi au technicien, le CRM demande aussi « Le client a-t-il envoyé toutes les photos ? ».
-- Oui → pas de phase 1 (constat) pour le technicien. Non → phase 1 avec seulement les photos qui manquent.
-- Les 2 photos de repère du calibrage ne sont plus demandées (le guide reste, via un bouton).
alter table public.dossiers add column if not exists photos_client text check (photos_client in ('oui', 'non'));
