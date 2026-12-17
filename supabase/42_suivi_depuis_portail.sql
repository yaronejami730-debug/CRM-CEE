-- Étape 42 : le bouton « Suivre mon sinistre » de la page de confirmation marche à tout moment, pas seulement juste après « Enregistrer ma déclaration ».
-- Le lien de suivi (jeton à part, envoyé par e-mail) n'est connu qu'au moment de la déclaration (seule son empreinte est en base). Le portail peut donc aussi
-- ouvrir la page de suivi avec son propre lien : même contenu (4 étapes, rien d'autre), pas de nouveau jeton, le lien de l'e-mail reste valable.
-- Rejouable. Retour arrière : remettre portal_suivi de 41_portail_etapes.sql et supprimer portal_suivi_portail / portal_suivi_dossier.

-- Contenu de la page de suivi (extrait de portal_suivi de l'étape 41, inchangé)
create or replace function public.portal_suivi_dossier(p_dossier uuid, p_expires timestamptz) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare d public.dossiers; ordre integer; adas boolean; planifie integer; avant integer; pose integer;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found or d.purged_at is not null then return null; end if;
  ordre := coalesce(public.statut_ordre(d.statut), 0);
  planifie := coalesce(public.statut_ordre('Planifié'), 30); avant := coalesce(public.statut_ordre('Avant pose'), 55); pose := coalesce(public.statut_ordre('Posé'), 80);
  adas := d.vitrage = 'pare_brise' and ((d.equipements ->> 'camera_adas') = 'oui' or coalesce(d.calibrage_requis, false));
  return jsonb_build_object(
    'numero', d.numero, 'prenom', d.client_prenom, 'annule', d.statut = 'Annulé', 'expires_at', p_expires,
    'etapes', jsonb_build_array(
      jsonb_build_object('key', 'declaration', 'label', 'Déclaration du sinistre',
        'etat', case when d.client_declared_at is not null then 'fait' else 'en_cours' end, 'date', d.client_declared_at),
      jsonb_build_object('key', 'intervention', 'label', 'Programmation de l''intervention',
        'etat', case when d.statut = 'Clos' or ordre >= planifie or d.date_intervention is not null then 'fait' else 'a_venir' end,
        'date', d.date_intervention, 'creneau', d.creneau, 'realisee', d.statut = 'Clos' or ordre >= pose, 'en_cours', ordre >= avant and ordre < pose),
      jsonb_build_object('key', 'calibrage', 'label', 'Programmation du calibrage',
        'etat', case when not adas then 'non_requis' when d.calibration_at is not null or d.sent_to_calibreur_at is not null or d.statut = 'Clos' then 'fait' else 'a_venir' end,
        'date', coalesce(d.calibration_at, d.sent_to_calibreur_at), 'realisee', d.calibration_at is not null),
      jsonb_build_object('key', 'cloture', 'label', 'Clôture du dossier',
        'etat', case when d.statut = 'Clos' then 'fait' else 'a_venir' end, 'date', case when d.statut = 'Clos' then d.statut_change_at end)));
end $$;

-- Lien de suivi (jeton « suivi »)
create or replace function public.portal_suivi(p_hash text) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare t public.client_tokens; r jsonb;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into t from public.client_tokens where token_hash = p_hash and kind = 'suivi' and revoked_at is null and expires_at > now();
  if not found then return null; end if;
  r := public.portal_suivi_dossier(t.dossier_id, t.expires_at);
  if r is null then return null; end if;
  update public.client_tokens set last_used_at = now(), use_count = use_count + 1 where id = t.id;
  return r;
end $$;

-- Lien du portail (jeton « portail ») : lecture seule, sans compter une visite
create or replace function public.portal_suivi_portail(p_hash text) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare t public.client_tokens;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into t from public.client_tokens where token_hash = p_hash and kind = 'portail' and revoked_at is null and expires_at > now();
  if not found then return null; end if;
  return public.portal_suivi_dossier(t.dossier_id, t.expires_at);
end $$;

revoke all on function public.portal_suivi_dossier(uuid, timestamptz), public.portal_suivi(text), public.portal_suivi_portail(text) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_suivi_dossier(uuid, timestamptz), public.portal_suivi(text), public.portal_suivi_portail(text) to service_role; end if; end $$;
