-- Retour arrière de 43_calibreur_lien.sql : supprime le lien calibreur (tables et fonctions). Rejouable.
drop function if exists public.cal_issue_link(uuid, text), public.cal_mark_sent(uuid), public.cal_revoke(uuid), public.cal_open(text), public.cal_contact(uuid),
  public.cal_new_code(uuid, text, integer), public.cal_check_code(uuid, text), public.cal_new_session(uuid, text), public.cal_session_ok(uuid, text),
  public.cal_fiche(uuid), public.cal_register_report(uuid, uuid, text, text, bigint, text), public.cal_purge();
drop table if exists public.cal_sessions, public.cal_codes, public.cal_links;
