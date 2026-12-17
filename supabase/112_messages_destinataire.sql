-- 112 · À qui parle-t-on dans la conversation du dossier (26/11/2026)
-- pour : 'equipe' (bureau + saisie seulement) · 'technicien' · 'calibreur' · 'tous' (technicien et calibreur).
-- Vide = équipe (anciens messages, messages automatiques). Le technicien ne voit que : ses messages + ceux du bureau/saisie avec pour ∈ (technicien, tous).
-- Le calibreur (à venir) : ses messages + bureau/saisie avec pour ∈ (calibreur, tous). Jamais Réseau Glace, jamais les appels, jamais l'autre.
alter table public.dossier_messages add column if not exists pour text;
alter table public.dossier_messages drop constraint if exists dossier_messages_pour_ck;
alter table public.dossier_messages add constraint dossier_messages_pour_ck check (pour is null or pour in ('equipe', 'technicien', 'calibreur', 'tous'));

create or replace function public.saisie_message(p_dossier uuid, p_body text, p_pour text) returns void
language plpgsql security definer set search_path = public as
$$ begin
  perform set_config('app.saisie_message', '1', true);
  insert into public.dossier_messages (dossier_id, body, pour) values (p_dossier, p_body, case when p_pour in ('equipe', 'technicien', 'calibreur', 'tous') then p_pour end);
  perform set_config('app.saisie_message', '', true);
end $$;
revoke all on function public.saisie_message(uuid, text, text) from public, anon, authenticated;
grant execute on function public.saisie_message(uuid, text, text) to service_role;
