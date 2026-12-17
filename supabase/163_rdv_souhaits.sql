-- 163 (16/12/2026, propriétaire) : les dates souhaitées par la cliente sont ENREGISTRÉES sur le dossier (saisie et CRM voient les mêmes),
-- même si rien n'est encore envoyé (WhatsApp au calibreur, technicien). Liste [{date:'AAAA-MM-JJ', moment:'HH:MM'}], 12 au plus.
alter table public.dossiers add column if not exists rdv_souhaits jsonb;
