-- Étape 75 : un seul lien par dossier, du début à la fin (22/11/2026). Rejouable. Après 74.
-- Le lien est créé au premier envoi puis toujours renvoyé tel quel (renvoi du bureau, relance J+1). On en régénère un nouveau
-- seulement à la demande du bureau (« Régénérer le lien », client perdu). Pour pouvoir le renvoyer et l'afficher au bureau,
-- le jeton est gardé CHIFFRÉ (AES-256-GCM, clé DOC_ENCRYPTION_KEYS connue des seules fonctions serveur) dans client_tokens.token_chiffre.
-- La base n'a jamais le jeton en clair ; l'empreinte (token_hash) sert toujours à ouvrir le portail.

alter table public.client_tokens add column if not exists token_chiffre text;

-- Relance : réserve l'étape (mêmes règles qu'à l'étape 69) et renvoie le lien ACTUEL du client (aucun nouveau lien, rien de révoqué).
-- Renvoie null si la relance n'est plus d'actualité, déjà prise, ou s'il n'y a pas de lien valable gardé chiffré (ancien lien d'avant le 22/11).
create or replace function public.lien_relance_reserver(p_dossier uuid, p_ancre uuid, p_etape int)
returns table (token_id uuid, token_chiffre text, expires_at timestamptz)
language plpgsql security definer set search_path = public as
$$ declare rid uuid; t public.client_tokens;
begin
  if p_etape is null or p_etape <> 1 then raise exception 'étape invalide'; end if;
  if exists (select 1 from public.dossiers where id = p_dossier and coalesce(public.statut_ordre(statut), 0) >= 55)
     or coalesce(cardinality(public.lien_relance_manquants(p_dossier)), 0) = 0
     or public.dossier_closed(p_dossier) then return; end if;
  select * into t from public.client_tokens x
   where x.dossier_id = p_dossier and x.kind = 'portail' and x.revoked_at is null and x.expires_at > now() and x.token_chiffre is not null
   order by x.created_at desc limit 1;
  if not found then return; end if;
  if exists (select 1 from public.lien_relances where ancre_token_id = p_ancre and etape > p_etape) then return; end if;
  insert into public.lien_relances as r (dossier_id, ancre_token_id, etape) values (p_dossier, p_ancre, p_etape)
  on conflict (ancre_token_id, etape) do update set tentatives = r.tentatives + 1, canaux = null, token_id = null, precedent_token_id = null, tente_le = now()
    where (r.canaux = 'echec' or (r.canaux is null and r.tente_le < now() - interval '30 minutes')) and r.tentatives < 3
  returning id into rid;
  if rid is null then return; end if;
  update public.lien_relances set token_id = t.id, precedent_token_id = null where id = rid;
  return query select t.id, t.token_chiffre, t.expires_at;
end $$;

-- Résultat d'une relance : même fonction qu'à l'étape 63, sauf qu'un échec ne révoque plus le lien quand c'est le lien actuel du client
-- (relance « même lien », precedent_token_id nul) : le client garde son lien quoi qu'il arrive.
create or replace function public.lien_relance_resultat(p_token uuid, p_ok boolean, p_canaux text default null) returns void
language plpgsql security definer set search_path = public as
$$ declare r public.lien_relances;
begin
  select * into r from public.lien_relances where token_id = p_token order by tente_le desc limit 1;
  if p_ok then
    update public.lien_relances set canaux = case when p_canaux = 'email+sms' then 'email+sms' else 'email' end where id = r.id;
    -- ancien fonctionnement (nouveau lien émis par la relance) : ce lien devient le lien envoyé
    if r.precedent_token_id is not null then
      update public.client_tokens set sent_at = now(), sent_channel = case when p_canaux = 'email+sms' then 'email+sms' else 'email' end where id = p_token;
    end if;
  else
    update public.lien_relances set canaux = 'echec' where id = r.id;
    if r.precedent_token_id is not null then
      update public.client_tokens set revoked_at = now() where id = p_token and revoked_at is null;
      update public.client_tokens t set revoked_at = null
       where t.id = r.precedent_token_id and t.revoked_at = r.tente_le and t.revoked_by is null and t.expires_at > now()
         and not exists (select 1 from public.client_tokens x where x.dossier_id = t.dossier_id and x.kind = 'portail' and x.revoked_at is null);
    end if;
  end if;
end $$;

revoke all on function public.lien_relance_reserver(uuid, uuid, int), public.lien_relance_resultat(uuid, boolean, text) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.lien_relance_reserver(uuid, uuid, int), public.lien_relance_resultat(uuid, boolean, text) to service_role; end if; end $$;
