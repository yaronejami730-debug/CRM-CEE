-- Retour arrière de 27 : portal_open comme à l'étape 22 (fermé seulement pour un dossier clôturé ou annulé).
create or replace function public.portal_open(p_hash text) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare t public.client_tokens;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into t from public.client_tokens where token_hash = p_hash and revoked_at is null and expires_at > now();
  if not found then return null; end if;
  if public.dossier_closed(t.dossier_id) then return null; end if;
  update public.client_tokens set last_used_at = now(), use_count = use_count + 1 where id = t.id;
  return jsonb_build_object('token_id', t.id, 'dossier_id', t.dossier_id, 'expires_at', t.expires_at);
end $$;
-- create or replace conserve les droits d'exécution de l'étape 22 (service_role seulement).
