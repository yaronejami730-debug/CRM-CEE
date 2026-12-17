-- Retour arrière de 22_portail.sql. À appliquer AVANT les `down` des migrations plus anciennes. Rejouable.
-- Supprime les fonctions du portail, la limitation de fréquence et les décisions de pré-diagnostic.
-- Les photos déposées par un client et les lignes du journal d'audit restent (le journal est immuable ; les photos client sont retirées par le `down` de 18).
drop function if exists public.review_client_photo(uuid, text, text, text);
drop function if exists public.client_completude(uuid);
drop function if exists public.portal_register_photo(uuid, uuid, text, text, text);
drop function if exists public.portal_save_form(uuid, jsonb);
drop function if exists public.portal_state(uuid);
drop function if exists public.portal_open(text);
drop function if exists public.portal_completude(uuid);
drop function if exists public.portal_hit(text, integer, integer);
drop table if exists public.client_photo_reviews;
drop function if exists public.client_photo_reviews_immutable();
drop table if exists public.portal_rate;
drop function if exists public.portal_auto_advance(uuid);
