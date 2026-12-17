-- Étape 98 (25/11/2026) : messages vocaux dans la messagerie du dossier (CRM). L'enregistrement est déposé dans le bucket
-- « dossier-docs » (<dossier>/<id>.webm|m4a|mp4|ogg, mêmes droits que les documents, supprimé avec le dossier par la purge) ;
-- dossier_messages.vocal garde ce chemin. Le texte du message vaut « 🎤 Message vocal » (notifications, app du technicien).
-- Rejouable. Après 97_marge_stats.sql.
alter table public.dossier_messages add column if not exists vocal text;
alter table public.dossier_messages drop constraint if exists dossier_messages_vocal_check;
alter table public.dossier_messages add constraint dossier_messages_vocal_check
  check (vocal is null or (vocal ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(webm|m4a|mp4|ogg)$' and split_part(vocal, '/', 1) = dossier_id::text));
