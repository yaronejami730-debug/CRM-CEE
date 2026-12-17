-- Étape 63 : relances automatiques du lien sécurisé (portail client). Rejouable. Après 62.
-- Règle : le conseiller envoie le lien (e-mail, éventuellement SMS). Tant que le portail du client n'est pas complet — les 5 pièces attendues
-- (carte grise, attestation, 3 photos ; « à refaire » compte comme manquante, d'après portal_completude), la date du sinistre ET la déclaration
-- enregistrée (dossiers.client_declared_at) —, on relance par e-mail ET SMS (le SMS ne contient jamais de lien) en listant ce qui manque,
-- 2 h, 6 h, 12 h, 24 h puis 48 h après cet envoi (mesuré depuis l'envoi du lien par le conseiller). 5 relances au plus par envoi.
-- Les relances ne partent qu'entre 08:00 et 21:00 (heure de Paris) ; hors de cette plage elles attendent la plage suivante.
-- Chaque relance émet un NOUVEAU lien (la base ne garde que l'empreinte, l'ancien lien ne peut pas être renvoyé) : l'ancien lien cesse de fonctionner.
-- Le message dit ce qui manque (carte grise, attestation d'assurance) d'après les pièces déjà déposées ; le bureau reçoit à chaque relance un e-mail avec
-- les coordonnées du client pour pouvoir l'appeler.
-- Rien ici ne touche aux leads ni à la landing page. Appelé uniquement par la fonction Edge relance-lien (clé de service, pg_cron + pg_net).
create table if not exists public.lien_relances (
  id uuid primary key default gen_random_uuid(),
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  ancre_token_id uuid not null,          -- l'envoi du conseiller qui a déclenché la série
  etape int not null check (etape between 1 and 5),
  token_id uuid references public.client_tokens(id) on delete set null,   -- le lien émis pour cette relance
  precedent_token_id uuid,               -- le lien actif révoqué par cette relance (rétabli si l'envoi échoue)
  canaux text,                           -- null = envoi en cours | 'email' | 'email+sms' | 'echec' | 'saute' (étape dépassée, non envoyée)
  tentatives int not null default 1,     -- 3 tentatives au plus par étape, puis l'étape est abandonnée
  tente_le timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (ancre_token_id, etape)
);
create index if not exists lien_relances_token_idx on public.lien_relances (token_id);
alter table public.lien_relances enable row level security;
revoke insert, update, delete on public.lien_relances from anon, authenticated;
drop policy if exists lien_relances_staff on public.lien_relances;
create policy lien_relances_staff on public.lien_relances for select to authenticated using (public.is_staff());

-- Ce qui manque au portail, en codes stables, dans l'ordre du parcours (vide = dossier complet côté client) :
-- carte_grise, attestation, photo_gros_plan (cl_bris_2), photo_plan_large (cl_bris_1), photo_interieur (cl_bris_3), date_sinistre, declaration ;
-- une pièce refusée par l'équipe porte le suffixe « :refaire » (ex. photo_gros_plan:refaire).
create or replace function public.lien_relance_manquants(p_dossier uuid) returns text[]
language plpgsql stable security definer set search_path = public as
$$ declare c jsonb; out text[]; decl timestamptz;
begin
  select client_declared_at into decl from public.dossiers where id = p_dossier;
  if not found then return null; end if;
  c := public.portal_completude(p_dossier);
  select coalesce(array_agg(case when x.st = 'a_refaire' then m.code || ':refaire' else m.code end order by m.ord), '{}') into out
    from (values (1, 'cl_carte_grise', 'carte_grise'), (2, 'cl_memo_assurance', 'attestation'), (3, 'cl_bris_2', 'photo_gros_plan'),
                 (4, 'cl_bris_1', 'photo_plan_large'), (5, 'cl_bris_3', 'photo_interieur')) m(ord, slot, code)
    left join lateral (select e ->> 'statut' st from jsonb_array_elements(c -> 'slots') e where e ->> 'slot' = m.slot limit 1) x on true
   where coalesce(x.st, 'manquante') in ('manquante', 'a_refaire');
  if not coalesce((c ->> 'date_ok')::boolean, false) then out := out || 'date_sinistre'::text; end if;
  if decl is null then out := out || 'declaration'::text; end if;
  return out;
end $$;

drop function if exists public.lien_relances_dues(timestamptz);
-- Relances échues : une ligne par dossier au plus, fenêtre d'envoi respectée.
-- Ancre = dernier lien « portail » envoyé qui n'est pas lui-même une relance (un nouvel envoi du conseiller relance donc la série).
-- Étape = la plus avancée déjà échue (si plusieurs sont échues, par exemple après une nuit ou une panne, on ne rattrape pas les précédentes :
-- elles sont marquées « saute » au moment de l'émission). Étape en échec : retentée au passage suivant, 3 tentatives au plus.
-- Les envois de plus de 5 jours sont ignorés (la série est finie à 48 h ; évite d'arroser les anciens dossiers à la mise en service).
-- Rien si le portail refuserait le lien (dossier clôturé ou statut >= 55).
create or replace function public.lien_relances_dues(p_now timestamptz default now()) returns table (dossier_id uuid, etape int, ancre_token_id uuid, email text, prenom text, nom text, telephone text, numero text, plaque text, manquants text[])
language sql stable security definer set search_path = public as
$$ with ancre as (
     select distinct on (t.dossier_id) t.dossier_id, t.id as token_id, t.sent_at
       from public.client_tokens t
      where t.kind = 'portail' and t.sent_at is not null
        and not exists (select 1 from public.lien_relances r where r.token_id = t.id)
      order by t.dossier_id, t.sent_at desc),
   suite as (
     select a.*,
            (select max(n) from generate_series(1, 5) n
              where p_now >= a.sent_at + (array[interval '2 hours', interval '6 hours', interval '12 hours', interval '24 hours', interval '48 hours'])[n])::int as echue,
            (select coalesce(max(r.etape), 0) from public.lien_relances r
              where r.ancre_token_id = a.token_id
                and not ((r.canaux = 'echec' or (r.canaux is null and r.tente_le < p_now - interval '30 minutes')) and r.tentatives < 3))::int as faite
       from ancre a
      where a.sent_at > p_now - interval '5 days')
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
  if p_etape is null or p_etape not between 1 and 5 then raise exception 'étape invalide'; end if;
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

-- Résultat : succès (canaux) ; échec : le lien de la relance est révoqué, le lien précédent du client est rétabli s'il est encore valable
-- (sinon un échec d'envoi laisserait le client sans aucun lien), et l'étape sera retentée au passage suivant (3 tentatives au plus).
create or replace function public.lien_relance_resultat(p_token uuid, p_ok boolean, p_canaux text default null) returns void
language plpgsql security definer set search_path = public as
$$ declare r public.lien_relances;
begin
  if p_ok then
    update public.client_tokens set sent_at = now(), sent_channel = case when p_canaux = 'email+sms' then 'email+sms' else 'email' end where id = p_token;
    update public.lien_relances set canaux = case when p_canaux = 'email+sms' then 'email+sms' else 'email' end where token_id = p_token;
  else
    update public.client_tokens set revoked_at = now() where id = p_token and revoked_at is null;
    update public.lien_relances set canaux = 'echec' where token_id = p_token returning * into r;
    if r.precedent_token_id is not null then
      update public.client_tokens t set revoked_at = null
       where t.id = r.precedent_token_id and t.revoked_at = r.tente_le and t.revoked_by is null and t.expires_at > now()
         and not exists (select 1 from public.client_tokens x where x.dossier_id = t.dossier_id and x.kind = 'portail' and x.revoked_at is null);
    end if;
  end if;
end $$;

revoke all on function public.lien_relance_manquants(uuid), public.lien_relances_dues(timestamptz), public.lien_relance_emettre(uuid, uuid, int, text, int), public.lien_relance_resultat(uuid, boolean, text) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.lien_relance_manquants(uuid), public.lien_relances_dues(timestamptz), public.lien_relance_emettre(uuid, uuid, int, text, int), public.lien_relance_resultat(uuid, boolean, text) to service_role; end if; end $$;

-- Planification : toutes les 10 minutes (pg_cron + pg_net), même principe que relance-leads.
--   select public.schedule_relance_lien('https://<ref>.supabase.co/functions/v1/relance-lien', '<RELANCE_LIEN_SECRET>');
-- Arrêt : select public.unschedule_relance_lien();
create or replace function public.schedule_relance_lien(p_url text, p_secret text) returns text
language plpgsql security definer set search_path = public as
$$ declare cmd text;
begin
  if p_url !~ '^https://[a-z0-9.-]+/functions/v1/relance-lien$' then raise exception 'URL de la fonction relance-lien invalide'; end if;
  if length(coalesce(p_secret, '')) < 16 then raise exception 'Secret trop court (16 caractères au moins)'; end if;
  cmd := format('select net.http_post(url := %L, headers := %L::jsonb, body := ''{}''::jsonb, timeout_milliseconds := 25000)',
                p_url, jsonb_build_object('Content-Type', 'application/json', 'x-relance-secret', p_secret)::text);
  perform public.unschedule_relance_lien();
  perform cron.schedule('relance-lien', '*/10 * * * *', cmd);
  return 'relance-lien : toutes les 10 minutes';
exception when undefined_table or undefined_function or invalid_schema_name then
  raise exception 'pg_cron / pg_net indisponibles : impossible de planifier (%)', sqlerrm;
end $$;
create or replace function public.unschedule_relance_lien() returns void
language plpgsql security definer set search_path = public as
$$ begin perform cron.unschedule(jobid) from cron.job where jobname = 'relance-lien';
exception when undefined_table or invalid_schema_name then null; end $$;
revoke all on function public.schedule_relance_lien(text, text), public.unschedule_relance_lien() from public, anon, authenticated;
