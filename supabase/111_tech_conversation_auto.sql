-- 111 · Conversation automatique avec le technicien (26/11/2026)
-- Le technicien est ajouté à la conversation du dossier 1 h avant l'intervention et retiré 1 h après la fin prévue (≈ 2 h d'intervention).
-- tech_msg_auto = « AAAA-MM-JJ HH:MM:ouvert|ferme » (une ouverture, une fermeture par rendez-vous). Géré par la fonction technicien (tick minute).
alter table public.dossiers add column if not exists tech_msg_auto text;
