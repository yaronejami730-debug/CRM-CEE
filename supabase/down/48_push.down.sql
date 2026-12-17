-- Retour arrière de 48_push.sql : les jetons enregistrés sont perdus (les téléphones se réenregistrent à la prochaine ouverture après une nouvelle migration).
drop function if exists public.push_recipients(uuid, text);
drop function if exists public.register_push_token(text, text, text);
drop function if exists public.unregister_push_token(text);
drop table if exists public.push_tokens;
