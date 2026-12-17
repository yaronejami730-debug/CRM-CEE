-- Étape 69 : UNE seule relance du lien portail, à J+1, par e-mail seulement (pas de SMS), au lieu de +2 h/+6 h/+12 h/+24 h/+48 h. Demande du 21/11/2026 (« on relance pas autant »).
-- La relance se compte depuis le PREMIER envoi du lien au client : renvoyer le lien, demander une pièce en plus ou à refaire ne relance plus la série.
-- Remplace lien_relances_dues et lien_relance_emettre de 63 ; table inchangée. Envoi entre 08:00 et 21:00 (Paris), seulement si le dossier
-- n'est pas complet. Rejouable. Retour arrière : rejouer 63.
begin;
-- (pas de drop : create or replace garde la signature et les droits de 63)
-- Relances échues : une ligne par dossier au plus, fenêtre d'envoi respectée.
-- Ancre = PREMIER lien « portail » envoyé qui n'est pas lui-même une relance (un renvoi du conseiller ne relance donc pas).
-- Étape = la plus avancée déjà échue (si plusieurs sont échues, par exemple après une nuit ou une panne, on ne rattrape pas les précédentes :
-- elles sont marquées « saute » au moment de l'émission). Étape en échec : retentée au passage suivant, 3 tentatives au plus.
-- Les envois de plus de 3 jours sont ignorés (la relance est à J+1 ; évite d'arroser les anciens dossiers).
-- Rien si le portail refuserait le lien (dossier clôturé ou statut >= 55).
create or replace function public.lien_relances_dues(p_now timestamptz default now()) returns table (dossier_id uuid, etape int, ancre_token_id uuid, email text, prenom text, nom text, telephone text, numero text, plaque text, manquants text[])
language sql stable security definer set search_path = public as
$$ with ancre as (
     select distinct on (t.dossier_id) t.dossier_id, t.id as token_id, t.sent_at
       from public.client_tokens t
      where t.kind = 'portail' and t.sent_at is not null
        and not exists (select 1 from public.lien_relances r where r.token_id = t.id)
      order by t.dossier_id, t.sent_at asc),   -- premier envoi : un renvoi ne relance pas
   suite as (
     select a.*,
            (select max(n) from generate_series(1, 1) n
              where p_now >= a.sent_at + (array[interval '1 day'])[n])::int as echue,
            (select coalesce(max(r.etape), 0) from public.lien_relances r
              where r.ancre_token_id = a.token_id
                and not ((r.canaux = 'echec' or (r.canaux is null and r.tente_le < p_now - interval '30 minutes')) and r.tentatives < 3))::int as faite
       from ancre a
      where a.sent_at > p_now - interval '3 days')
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

-- Réserve la relance (atomique grâce à l'unicité ancre + étape) et émet le nouveau lien ; renvoie l'id du lien, ou null si déjà prise / plus d'actualité.
-- Une étape en échec (ou restée « en cours » plus de 30 min) peut être reprise, 3 tentatives au plus. Les étapes précédentes non faites sont marquées « saute ».
create or replace function public.lien_relance_emettre(p_dossier uuid, p_ancre uuid, p_etape int, p_hash text, p_ttl_days int default 7) returns uuid
language plpgsql security definer set search_path = public as
$$ declare tid uuid; rid uuid; prev uuid;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then raise exception 'empreinte invalide'; end if;
  if p_etape is null or p_etape <> 1 then raise exception 'étape invalide'; end if;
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

-- Droits : réservées à la clé de service (comme 63) ; jamais appelables par un compte connecté (security definer : contournent RLS).
revoke all on function public.lien_relances_dues(timestamptz), public.lien_relance_emettre(uuid, uuid, int, text, int) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.lien_relances_dues(timestamptz), public.lien_relance_emettre(uuid, uuid, int, text, int) to service_role; end if; end $$;
commit;
