-- Étape 62 : notification push d'une PROPOSITION de rendez-vous au technicien (avant qu'il ait accepté, le dossier ne lui est pas encore « envoyé »). Rejouable. Après 48_push.sql et 56.
-- push_recipients(p_dossier, 'proposition') : destinataire = le technicien de la dernière proposition en attente de ce dossier ; contenu = date, heure, commune, prix.
-- Retour arrière : supabase/down/62_push_propositions.down.sql (remet la version de l'étape 48).
create or replace function public.push_recipients(p_dossier uuid, p_kind text) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare d public.dossiers; pr public.rdv_propositions; uids uuid[];
begin
  if p_kind not in ('tech', 'calibreur', 'proposition') then raise exception 'type invalide'; end if;
  select * into d from public.dossiers where id = p_dossier;
  if not found then return null; end if;
  if p_kind = 'proposition' then
    select * into pr from public.rdv_propositions where dossier_id = p_dossier and statut = 'en_attente' order by created_at desc limit 1;
    if not found then return null; end if;
    select array_agg(id) into uids from public.profiles where id = pr.technicien_id and role = 'technicien' and active;
    return jsonb_build_object('plaque', d.plaque, 'marque', d.marque, 'modele', d.modele, 'date_intervention', pr.date_rdv,
      'heure_intervention', pr.heure_debut, 'creneau', null, 'commune', pr.commune, 'prix', pr.prix,
      'tokens', coalesce((select jsonb_agg(token) from public.push_tokens where user_id = any(coalesce(uids, array[]::uuid[]))), '[]'::jsonb));
  elsif p_kind = 'tech' then
    if d.sent_to_tech_at is null or d.technicien_id is null then return null; end if;
    select array_agg(id) into uids from public.profiles where id = d.technicien_id and role = 'technicien' and active;
  else
    if d.sent_to_calibreur_at is null or d.calibreur_id is null then return null; end if;
    select array_agg(id) into uids from public.profiles where contact_id = d.calibreur_id and role = 'calibreur' and active;
  end if;
  return jsonb_build_object('plaque', d.plaque, 'marque', d.marque, 'modele', d.modele, 'date_intervention', d.date_intervention,
    'heure_intervention', d.heure_intervention, 'creneau', d.creneau,
    'tokens', coalesce((select jsonb_agg(token) from public.push_tokens where user_id = any(coalesce(uids, array[]::uuid[]))), '[]'::jsonb));
end $$;
revoke execute on function public.push_recipients(uuid, text) from public, anon, authenticated;
do $g$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.push_recipients(uuid, text) to service_role; end if; end $g$;
