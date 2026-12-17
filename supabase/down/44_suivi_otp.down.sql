-- Retour arrière de 44_suivi_otp.sql : supprime la vérification par code du suivi (tables et fonctions). Rejouable.
drop function if exists public.suivi_token_dossier(text), public.suivi_otp_target(text), public.suivi_otp_issue(text, text, text, integer), public.suivi_otp_check(text, text),
  public.suivi_session_issue(text, text, integer), public.suivi_session_ok(text, text);
drop table if exists public.suivi_session, public.suivi_otp;
