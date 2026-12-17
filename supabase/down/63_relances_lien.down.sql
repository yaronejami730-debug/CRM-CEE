select public.unschedule_relance_lien();
drop function if exists public.schedule_relance_lien(text, text), public.unschedule_relance_lien(), public.lien_relances_dues(timestamptz), public.lien_relance_manquants(uuid),
  public.lien_relance_emettre(uuid, uuid, int, text, int), public.lien_relance_resultat(uuid, boolean, text);
drop table if exists public.lien_relances;
