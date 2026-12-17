-- Étape 77 : relances automatiques J+1, J+2, J+4, J+7 (22/11/2026, choix du propriétaire) + historique des envois et relances pour le bureau.
-- E-mail à chaque relance (avec le MÊME lien, étape 75) ; SMS sans lien en plus à J+2 et J+7 (fonction relance-lien). On s'arrête dès que
-- le client a tout envoyé (lien_relance_manquants vide), si le dossier avance (statut ≥ 55) ou est clos. Comptées depuis le dernier envoi du
-- lien par le bureau ; une étape faite n'est jamais refaite. Rejouable. Après 76.

create or replace function public.lien_relances_dues(p_now timestamptz default now()) returns table (dossier_id uuid, etape int, ancre_token_id uuid, email text, prenom text, nom text, telephone text, numero text, plaque text, manquants text[])
language sql stable security definer set search_path = public as
$$ with ancre as (
     select distinct on (t.dossier_id) t.dossier_id, t.id as token_id, t.sent_at
       from public.client_tokens t
      where t.kind = 'portail' and t.sent_at is not null
        -- un lien émis PAR une relance (ancien fonctionnement) n'ouvre pas de nouvelle série ; le lien unique, lui, reste l'ancre de ses relances
        and not exists (select 1 from public.lien_relances r where r.token_id = t.id and r.ancre_token_id <> t.id)
      order by t.dossier_id, t.sent_at asc),   -- premier envoi : un renvoi ne relance pas
   suite as (
     select a.*,
            (select max(n) from generate_series(1, 4) n
              where p_now >= a.sent_at + (array[interval '1 day', interval '2 days', interval '4 days', interval '7 days'])[n])::int as echue,
            (select coalesce(max(r.etape), 0) from public.lien_relances r
              where r.ancre_token_id = a.token_id
                and not ((r.canaux = 'echec' or (r.canaux is null and r.tente_le < p_now - interval '30 minutes')) and r.tentatives < 3))::int as faite
       from ancre a
      where a.sent_at > p_now - interval '8 days')
   select d.id, s.echue, s.token_id, d.client_email, d.client_prenom, d.client_nom, d.client_telephone, d.numero, d.plaque,
          mq.m
     from suite s join public.dossiers d on d.id = s.dossier_id
     cross join lateral (select public.lien_relance_manquants(d.id) m) mq
    where s.echue is not null and s.echue > s.faite
      and coalesce(cardinality(mq.m), 0) > 0
      and not public.dossier_closed(d.id)
      and coalesce(public.statut_ordre(d.statut), 0) < 55
      and coalesce(btrim(d.client_email), '') <> ''
      and extract(hour from p_now at time zone 'Europe/Paris') between 8 and 20 $$;

-- Ancien fonctionnement (lien d'avant le 22/11, non gardé chiffré) : même fonction qu'à l'étape 69, étapes 1 à 4
create or replace function public.lien_relance_emettre(p_dossier uuid, p_ancre uuid, p_etape int, p_hash text, p_ttl_days int default 7) returns uuid
language plpgsql security definer set search_path = public as
$$ declare tid uuid; rid uuid; prev uuid;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then raise exception 'empreinte invalide'; end if;
  if p_etape is null or p_etape not between 1 and 4 then raise exception 'étape invalide'; end if;
  if exists (select 1 from public.dossiers where id = p_dossier and coalesce(public.statut_ordre(statut), 0) >= 55)
     or coalesce(cardinality(public.lien_relance_manquants(p_dossier)), 0) = 0
     or public.dossier_closed(p_dossier) then return null; end if;
  -- une étape plus avancée a déjà été prise (liste des échues périmée) : rien
  if exists (select 1 from public.lien_relances where ancre_token_id = p_ancre and etape > p_etape) then return null; end if;
  insert into public.lien_relances as r (dossier_id, ancre_token_id, etape) values (p_dossier, p_ancre, p_etape)
  on conflict (ancre_token_id, etape) do update set tentatives = r.tentatives + 1, canaux = null, token_id = null, precedent_token_id = null, tente_le = now()
    where (r.canaux = 'echec' or (r.canaux is null and r.tente_le < now() - interval '30 minutes')) and r.tentatives < 3
  returning id into rid;
  if rid is null then return null; end if;
  insert into public.lien_relances (dossier_id, ancre_token_id, etape, canaux)
    select p_dossier, p_ancre, n, 'saute' from generate_series(1, p_etape - 1) n
  on conflict (ancre_token_id, etape) do nothing;
  select id into prev from public.client_tokens where dossier_id = p_dossier and kind = 'portail' and revoked_at is null;
  update public.client_tokens set revoked_at = now() where dossier_id = p_dossier and kind = 'portail' and revoked_at is null;
  insert into public.client_tokens (dossier_id, token_hash, expires_at, kind) values (p_dossier, p_hash, now() + make_interval(days => greatest(coalesce(p_ttl_days, 7), 1)), 'portail') returning id into tid;
  update public.lien_relances set token_id = tid, precedent_token_id = prev where id = rid;
  return tid;
end $$;


-- Relance « même lien » (étape 75) : étapes 1 à 4 ; une étape dépassée sans avoir été faite (fonction arrêtée…) est marquée « sautée »
create or replace function public.lien_relance_reserver(p_dossier uuid, p_ancre uuid, p_etape int)
returns table (token_id uuid, token_chiffre text, expires_at timestamptz)
language plpgsql security definer set search_path = public as
$$ declare rid uuid; t public.client_tokens;
begin
  if p_etape is null or p_etape not between 1 and 4 then raise exception 'étape invalide'; end if;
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
  insert into public.lien_relances (dossier_id, ancre_token_id, etape, canaux)
    select p_dossier, p_ancre, n, 'saute' from generate_series(1, p_etape - 1) n
  on conflict (ancre_token_id, etape) do nothing;
  update public.lien_relances set token_id = t.id, precedent_token_id = null where id = rid;
  return query select t.id, t.token_chiffre, t.expires_at;
end $$;

-- Historique pour le bureau (bouton « Historique des relances ») : envois du lien par le bureau (journal) et relances automatiques.
create or replace function public.historique_lien(p_dossier uuid)
returns table (at timestamptz, quoi text, canal text, etape int)
language plpgsql stable security definer set search_path = public as
$$ begin
  if not public.is_staff() then raise exception 'accès refusé'; end if;
  return query
    select a.created_at, case a.action when 'lien_envoye' then 'envoi' else 'desactive' end, a.details ->> 'canal', null::int
      from public.audit_log a where a.dossier_id = p_dossier and a.action in ('lien_envoye', 'lien_revoque')
    union all
    select r.tente_le, 'relance', r.canaux, r.etape from public.lien_relances r where r.dossier_id = p_dossier
    order by 1 desc;
end $$;

revoke all on function public.lien_relances_dues(timestamptz), public.lien_relance_emettre(uuid, uuid, int, text, int), public.lien_relance_reserver(uuid, uuid, int) from public, anon, authenticated;
revoke all on function public.historique_lien(uuid) from public, anon;
grant execute on function public.historique_lien(uuid) to authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.lien_relances_dues(timestamptz), public.lien_relance_emettre(uuid, uuid, int, text, int), public.lien_relance_reserver(uuid, uuid, int) to service_role; end if; end $$;
