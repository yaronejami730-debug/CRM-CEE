-- Étape 27 (QA) : le lien client se ferme dès que l'intervention démarre (statut « Avant pose » ou au-delà, y compris l'ancien « En cours »).
-- Avant ce correctif, un lien encore valable permettait de modifier l'adresse, la plaque, le VIN ou l'assureur pendant et après la pose,
-- et de déposer des photos sur un dossier « Posé ». Toutes les actions du portail passent par portal_open : la fermeture se règle ici. Rejouable.
create or replace function public.portal_open(p_hash text) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare t public.client_tokens;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into t from public.client_tokens where token_hash = p_hash and revoked_at is null and expires_at > now();
  if not found then return null; end if;
  if public.dossier_closed(t.dossier_id) then return null; end if;
  if coalesce((select public.statut_ordre(d.statut) from public.dossiers d where d.id = t.dossier_id), 0) >= 55 then return null; end if;
  update public.client_tokens set last_used_at = now(), use_count = use_count + 1 where id = t.id;
  return jsonb_build_object('token_id', t.id, 'dossier_id', t.dossier_id, 'expires_at', t.expires_at);
end $$;
-- create or replace conserve les droits d'exécution de l'étape 22 (service_role seulement).
