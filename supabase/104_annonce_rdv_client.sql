-- 26/11/2026 : annonce du rendez-vous au client (SMS + e-mail) : la veille 18 h pour un RDV le matin, le jour même 9 h l'après-midi.
-- Valeur « AAAA-MM-JJ HH:MM » du rendez-vous déjà annoncé (un changement de date ou d'heure ré-annonce).
alter table public.dossiers add column if not exists client_rdv_annonce text;
