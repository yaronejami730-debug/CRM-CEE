-- Étape 40 : landing page, assureur du prospect et relance « préparation de votre dossier ». Rejouable. Après 39_reinitialisation.sql.
-- 1. leads.assureur : choisi dans la liste de la landing page (même liste que le portail + « Je ne sais pas ») ; repris dans le dossier créé
--    depuis le lead (conversion manuelle, lead_to_dossier) quand il désigne un assureur précis.
-- 2. E-mail 2 « préparation de votre dossier » : la fonction Edge landing-lead pose prep_mail_due_at (45 min après la demande, ou 08:00 heure de Paris
--    si la demande ou l'échéance tombe entre minuit et 08:00 ; voir supabase/functions/_shared/lead-followup.ts). La fonction Edge lead-followup,
--    appelée toutes les 5 minutes par pg_cron (pg_net), réserve les leads échus (lead_followup_claim, atomique : for update skip locked),
--    envoie l'e-mail par Brevo et enregistre le résultat (lead_followup_result). Idempotent : un lead reçoit l'e-mail au plus une fois ;
--    un échec est réessayé au passage suivant (10 min de recul), 5 essais au plus. L'e-mail ne crée rien (ni dossier ni lien) et ne change pas
--    le statut du lead : le conseiller appelle, puis envoie le lien personnel depuis le dossier.
--    Pas d'envoi si, à l'échéance : lead déjà converti en dossier, statut « RDV pris » / « Gagné » / « Perdu » / « Injoignable », opposition,
--    pas d'e-mail, ou lead qui n'est pas un particulier (kind ≠ client).
alter table public.leads add column if not exists assureur text;
alter table public.leads add column if not exists prep_mail_due_at timestamptz;
alter table public.leads add column if not exists prep_mail_sent_at timestamptz;
alter table public.leads add column if not exists prep_mail_attempts int not null default 0;
alter table public.leads add column if not exists prep_mail_last_try_at timestamptz;
alter table public.leads add column if not exists prep_mail_error text;
alter table public.leads drop constraint if exists leads_assureur_chk;
alter table public.leads add constraint leads_assureur_chk check (length(coalesce(assureur, '')) <= 60 and length(coalesce(prep_mail_error, '')) <= 300);
create index if not exists leads_prep_mail_idx on public.leads (prep_mail_due_at) where prep_mail_due_at is not null and prep_mail_sent_at is null;

-- ===== Lead → dossier (conversion manuelle, fiche du lead) : super administrateur, mêmes règles qu'à l'étape 29, assureur repris =====
create or replace function public.lead_to_dossier(p_lead uuid) returns uuid
language plpgsql security definer set search_path = public as
$$ declare l public.leads; prenom text; nom text; did uuid;
begin
  if not public.is_admin() then raise exception 'accès refusé'; end if;
  select * into l from public.leads where id = p_lead for update;
  if not found then raise exception 'lead introuvable'; end if;
  if l.kind <> 'client' then raise exception 'Seul un lead client devient un dossier'; end if;
  if l.do_not_contact then raise exception 'Personne opposée au contact'; end if;
  if l.dossier_id is not null and exists (select 1 from public.dossiers where id = l.dossier_id) then return l.dossier_id; end if;
  prenom := nullif(split_part(btrim(coalesce(l.contact_nom, '')), ' ', 1), '');
  nom := nullif(btrim(substr(btrim(coalesce(l.contact_nom, '')), length(coalesce(prenom, '')) + 1)), '');
  if nom is null then nom := prenom; prenom := null; end if;
  insert into public.dossiers (plaque, client_nom, client_prenom, client_email, client_telephone, client_adresse, assureur)
    values (null, coalesce(nom, l.societe), prenom, l.email, l.telephone, l.ville,
            case when coalesce(btrim(l.assureur), '') in ('', 'Autre', 'Je ne sais pas') then null else btrim(l.assureur) end) returning id into did;
  update public.leads set dossier_id = did, statut = case when statut in ('Nouveau', 'À rappeler', 'Contacté', 'Injoignable') then 'Intéressé' else statut end where id = p_lead;
  return did;
end $$;

-- ===== Relance =====
-- Le lead attend-il encore l'e-mail 2 ? (hors échéance et compteur d'essais)
create or replace function public.lead_prep_mail_wanted(l public.leads) returns boolean language sql stable as
$$ select l.kind = 'client' and l.prep_mail_due_at is not null and l.prep_mail_sent_at is null
      and coalesce(btrim(l.email), '') <> '' and not l.do_not_contact
      and l.statut not in ('RDV pris', 'Gagné', 'Perdu', 'Injoignable')
      and l.dossier_id is null $$;

-- Leads échus, prêts à être envoyés (lecture seule : ?dry=1 de la fonction Edge)
create or replace function public.lead_followup_pending(p_max_attempts int default 5) returns setof uuid
language sql stable security definer set search_path = public as
$$ select id from public.leads l
    where public.lead_prep_mail_wanted(l) and l.prep_mail_due_at <= now()
      and l.prep_mail_attempts < greatest(coalesce(p_max_attempts, 5), 1)
      and (l.prep_mail_last_try_at is null or l.prep_mail_last_try_at < now() - interval '10 minutes')
    order by l.prep_mail_due_at $$;

-- Réservation atomique : incrémente le compteur d'essais, date la tentative et renvoie ce qu'il faut pour écrire l'e-mail.
-- Deux passages simultanés ne réservent jamais le même lead (for update skip locked) ; un passage interrompu après réservation
-- est rattrapé au bout de 10 minutes (jusqu'au plafond d'essais).
create or replace function public.lead_followup_claim(p_limit int default 50, p_max_attempts int default 5)
returns table (id uuid, email text, prenom text, assureur text)
language plpgsql security definer set search_path = public as
$$ begin
  return query
    with due as (
      select x.id from public.leads x
       where public.lead_prep_mail_wanted(x) and x.prep_mail_due_at <= now()
         and x.prep_mail_attempts < greatest(coalesce(p_max_attempts, 5), 1)
         and (x.prep_mail_last_try_at is null or x.prep_mail_last_try_at < now() - interval '10 minutes')
       order by x.prep_mail_due_at limit greatest(least(coalesce(p_limit, 50), 200), 1) for update skip locked
    ), upd as (
      update public.leads l set prep_mail_attempts = l.prep_mail_attempts + 1, prep_mail_last_try_at = now(), prep_mail_error = null
        from due where l.id = due.id
        returning l.id, l.email, l.contact_nom, l.assureur, l.prep_mail_due_at
    )
    select u.id, u.email, nullif(split_part(btrim(coalesce(u.contact_nom, '')), ' ', 1), ''), u.assureur from upd u order by u.prep_mail_due_at;
end $$;

-- Résultat de l'envoi : succès → prep_mail_sent_at (définitif) ; échec → message conservé (sans donnée personnelle), nouvel essai plus tard.
create or replace function public.lead_followup_result(p_lead uuid, p_ok boolean, p_error text default null) returns void
language plpgsql security definer set search_path = public as
$$ begin
  if p_ok then
    update public.leads set prep_mail_sent_at = coalesce(prep_mail_sent_at, now()), prep_mail_error = null where id = p_lead;
  else
    update public.leads set prep_mail_error = left(coalesce(p_error, 'erreur'), 300) where id = p_lead and prep_mail_sent_at is null;
  end if;
end $$;

-- Planification : pg_cron appelle la fonction Edge lead-followup toutes les 5 minutes via pg_net, avec l'en-tête x-followup-secret.
-- Le secret n'est pas dans le dépôt : l'installer une fois depuis le SQL Editor (rôle postgres) :
--   select public.schedule_lead_followup('https://<ref>.supabase.co/functions/v1/lead-followup', '<LEAD_FOLLOWUP_SECRET>');
-- Arrêt : select public.unschedule_lead_followup();
do $$ begin
  create extension if not exists pg_cron; create extension if not exists pg_net;
exception when others then raise notice 'pg_cron / pg_net indisponibles ici (%): planifier la relance autrement', sqlerrm; end $$;

create or replace function public.schedule_lead_followup(p_url text, p_secret text) returns text
language plpgsql security definer set search_path = public as
$$ declare cmd text;
begin
  if p_url !~ '^https://[a-z0-9.-]+/functions/v1/lead-followup$' then raise exception 'URL de la fonction lead-followup invalide'; end if;
  if length(coalesce(p_secret, '')) < 16 then raise exception 'Secret trop court (16 caractères au moins)'; end if;
  cmd := format('select net.http_post(url := %L, headers := %L::jsonb, body := ''{}''::jsonb, timeout_milliseconds := 20000)',
                p_url, jsonb_build_object('Content-Type', 'application/json', 'x-followup-secret', p_secret)::text);
  perform public.unschedule_lead_followup();
  perform cron.schedule('relance-leads', '*/5 * * * *', cmd);
  return 'relance-leads : toutes les 5 minutes';
exception when undefined_table or undefined_function or invalid_schema_name then
  raise exception 'pg_cron / pg_net indisponibles : impossible de planifier (%)', sqlerrm;
end $$;

create or replace function public.unschedule_lead_followup() returns void
language plpgsql security definer set search_path = public as
$$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'relance-leads';
exception when undefined_table or invalid_schema_name then null;
end $$;

revoke all on function public.lead_prep_mail_wanted(public.leads), public.lead_followup_pending(int), public.lead_followup_claim(int, int),
  public.lead_followup_result(uuid, boolean, text), public.schedule_lead_followup(text, text), public.unschedule_lead_followup()
  from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.lead_followup_pending(int), public.lead_followup_claim(int, int), public.lead_followup_result(uuid, boolean, text) to service_role; end if; end $$;
revoke all on function public.lead_to_dossier(uuid) from public, anon;
grant execute on function public.lead_to_dossier(uuid) to authenticated;
