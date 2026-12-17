-- Étape 16 : prospection. Leads « partenaires » (professionnels) et « clients » (particuliers), file d'appel des télépros.
-- Rejouable. À lancer après 15_calibreur_photos.sql.
-- Sécurité : le télépro ne voit QUE les leads qui lui sont affectés, n'écrit rien directement (tout passe par des fonctions
-- qui appliquent les règles), ne voit aucun dossier ; l'opposition d'une personne est conservée (empreinte du numéro) même après purge.

-- ===== Rôle « télépro » =====
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('admin', 'technicien', 'calibreur', 'telepro'));

create or replace function public.is_telepro() returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.profiles where id = auth.uid() and role = 'telepro' and active) $$;
-- « externe » = ne voit ni équipe, ni réglages, ni modèles (calibreur, télépro)
create or replace function public.is_external() returns boolean language sql stable security definer set search_path = public as
$$ select exists (select 1 from public.profiles where id = auth.uid() and role in ('calibreur', 'telepro')) $$;

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated using (id = auth.uid() or (public.is_active() and not public.is_external()));
drop policy if exists settings_select on public.app_settings;
create policy settings_select on public.app_settings for select to authenticated
  using (public.is_admin() or (public.is_active() and not public.is_external() and key in ('societe', 'tpl_cession', 'tpl_ordre')));
drop policy if exists tpl_select on public.checklist_templates;
create policy tpl_select on public.checklist_templates for select to authenticated using (public.is_admin() or (active and public.is_active() and not public.is_external()));

-- ===== Leads =====
create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'partenaire' check (kind in ('partenaire', 'client')),
  societe text, contact_nom text, fonction text,
  telephone text not null check (length(telephone) between 6 and 30),
  phone_norm text not null,
  email text, ville text, source text,
  -- provenance publicitaire (campagnes Meta : Facebook / Instagram)
  campagne text, ensemble_pub text, annonce text, formulaire text, plateforme text,
  external_id text unique,
  statut text not null default 'Nouveau' check (statut in ('Nouveau', 'À rappeler', 'Contacté', 'Intéressé', 'RDV pris', 'Gagné', 'Perdu', 'Injoignable')),
  assigned_to uuid references public.profiles(id) on delete set null,
  next_callback_at timestamptz, last_call_at timestamptz, call_count int not null default 0,
  do_not_contact boolean not null default false, dnc_reason text, dnc_at timestamptz,
  consent_at timestamptz, consent_proof text,
  notes text,
  locked_by uuid references public.profiles(id) on delete set null, locked_until timestamptz,
  converted_contact_id uuid references public.contacts(id) on delete set null,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  constraint leads_limits_chk check (length(coalesce(societe, '')) <= 200 and length(coalesce(contact_nom, '')) <= 200 and length(coalesce(fonction, '')) <= 120
    and length(coalesce(email, '')) <= 200 and length(coalesce(ville, '')) <= 120 and length(coalesce(source, '')) <= 200
    and length(coalesce(campagne, '')) <= 300 and length(coalesce(ensemble_pub, '')) <= 300 and length(coalesce(annonce, '')) <= 300 and length(coalesce(formulaire, '')) <= 300 and length(coalesce(plateforme, '')) <= 40 and length(coalesce(external_id, '')) <= 100
    and length(coalesce(notes, '')) <= 4000 and length(coalesce(consent_proof, '')) <= 1000 and length(coalesce(dnc_reason, '')) <= 500)
);
create unique index if not exists leads_phone_uq on public.leads (kind, phone_norm);
create index if not exists leads_queue_idx on public.leads (assigned_to, statut, next_callback_at);
create index if not exists leads_campagne_idx on public.leads (campagne);

create table if not exists public.lead_optouts (phone_hash text primary key, created_at timestamptz not null default now());
create table if not exists public.lead_calls (
  id bigint generated always as identity primary key,
  lead_id uuid not null references public.leads(id) on delete cascade,
  user_id uuid default auth.uid() references auth.users(id),
  outcome text not null check (outcome in ('Pas de réponse', 'Messagerie', 'Rappel demandé', 'Intéressé', 'RDV pris', 'Pas intéressé', 'Faux numéro', 'Ne plus appeler')),
  note text check (length(coalesce(note, '')) <= 1000),
  duration_s int check (duration_s is null or duration_s between 0 and 7200),
  callback_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists lead_calls_lead_idx on public.lead_calls (lead_id, created_at desc);

alter table public.leads enable row level security;
alter table public.lead_optouts enable row level security;
alter table public.lead_calls enable row level security;

drop policy if exists leads_select on public.leads; drop policy if exists leads_admin_write on public.leads;
create policy leads_select on public.leads for select to authenticated using (public.is_admin() or (public.is_telepro() and assigned_to = auth.uid()));
create policy leads_admin_write on public.leads for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists lead_calls_select on public.lead_calls;
create policy lead_calls_select on public.lead_calls for select to authenticated
  using (public.is_admin() or (public.is_telepro() and exists (select 1 from public.leads l where l.id = lead_id and l.assigned_to = auth.uid())));
drop policy if exists optouts_admin on public.lead_optouts;
create policy optouts_admin on public.lead_optouts for select to authenticated using (public.is_admin());
-- aucune écriture directe dans lead_calls / lead_optouts : fonctions et déclencheurs uniquement

-- Journal des appels : non modifiable
create or replace function public.lead_calls_immutable() returns trigger language plpgsql as
$$ begin
  if tg_op = 'DELETE' and current_user not in ('authenticated', 'anon') and coalesce(current_setting('app.lead_purge', true), '') = '1' then return old; end if;
  raise exception 'Le journal des appels est en lecture seule';
end $$;
drop trigger if exists lead_calls_ro on public.lead_calls;
create trigger lead_calls_ro before update or delete on public.lead_calls for each row execute function public.lead_calls_immutable();

-- Numéro normalisé (06 12 34 56 78 = +33 6 12 34 56 78 = 0033612345678) ; opposition persistante
create or replace function public.phone_digits(p text) returns text language sql immutable as
$$ select case
     when d like '00%' then substr(d, 3)
     when d like '0%' and length(d) = 10 then '33' || substr(d, 2)
     else d end
   from (select regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') as d) x $$;
create or replace function public.phone_hash(p text) returns text language sql immutable as
$$ select encode(sha256(convert_to('express-pb:' || public.phone_digits(p), 'utf8')), 'hex') $$;

create or replace function public.leads_prepare() returns trigger language plpgsql security definer set search_path = public as
$$ begin
  new.phone_norm := public.phone_digits(new.telephone);
  if length(new.phone_norm) < 6 then raise exception 'Numéro de téléphone invalide'; end if;
  new.updated_at := now();
  if tg_op = 'INSERT' then
    if exists (select 1 from public.lead_optouts where phone_hash = public.phone_hash(new.phone_norm)) then
      new.do_not_contact := true; new.dnc_reason := 'Opposition déjà enregistrée'; new.dnc_at := now(); new.statut := 'Perdu';
    end if;
  else
    if new.do_not_contact and not old.do_not_contact then
      new.dnc_at := now(); new.locked_by := null; new.locked_until := null;
      insert into public.lead_optouts (phone_hash) values (public.phone_hash(new.phone_norm)) on conflict do nothing;
    elsif not new.do_not_contact and old.do_not_contact then
      -- levée d'une opposition : réservée à l'admin, avec motif (la personne a de nouveau consenti)
      if coalesce(btrim(new.dnc_reason), '') = '' or new.dnc_reason is not distinct from old.dnc_reason then raise exception 'Motif obligatoire pour lever une opposition'; end if;
      delete from public.lead_optouts where phone_hash = public.phone_hash(new.phone_norm);
      new.dnc_at := null;
    end if;
  end if;
  if new.do_not_contact then new.locked_by := null; new.locked_until := null; end if;
  return new;
end $$;
drop trigger if exists leads_prepare on public.leads;
create trigger leads_prepare before insert or update on public.leads for each row execute function public.leads_prepare();

-- ===== Fenêtres d'appel et règles =====
-- Particuliers : jours ouvrables (hors jours fériés non gérés), 10h-13h et 14h-20h, heure de Paris. Partenaires : 9h-19h, désactivable (réglage).
create or replace function public.call_window_ok(p_kind text, p_at timestamptz default now()) returns boolean language sql stable security definer set search_path = public as
$$ select case
    when p_kind <> 'client' and coalesce((select value #>> '{}' from public.app_settings where key = 'call_window_b2b'), 'on') = 'off' then true
    when extract(isodow from p_at at time zone 'Europe/Paris') > 5 then false
    when p_kind = 'client' then extract(hour from p_at at time zone 'Europe/Paris') in (10, 11, 12, 14, 15, 16, 17, 18, 19)
    else extract(hour from p_at at time zone 'Europe/Paris') between 9 and 18 end $$;

create or replace function public.lead_callable(l public.leads) returns boolean language sql stable security definer set search_path = public as
$$ select not l.do_not_contact
   and l.statut not in ('Gagné', 'Perdu', 'Injoignable', 'RDV pris')
   and (l.kind <> 'client' or (l.consent_at is not null and l.consent_at > now() - interval '1 year' and coalesce(btrim(l.consent_proof), '') <> ''))
   and (l.kind <> 'client' or (select count(*) from public.lead_calls c where c.lead_id = l.id and c.created_at > now() - interval '30 days') < 4)
   and public.call_window_ok(l.kind) $$;

-- ===== File d'appel =====
create or replace function public.claim_next_lead(p_kind text default null) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare me uuid := auth.uid(); l public.leads;
begin
  if not (public.is_telepro() or public.is_admin()) then raise exception 'accès refusé'; end if;
  select * into l from public.leads x
   where (p_kind is null or x.kind = p_kind)
     and (x.assigned_to is null or x.assigned_to = me)
     and (x.locked_by is null or x.locked_until < now() or x.locked_by = me)
     and (x.next_callback_at is null or x.next_callback_at <= now())
     and public.lead_callable(x)
   order by (x.next_callback_at is not null) desc, x.next_callback_at asc nulls last, x.created_at asc
   limit 1 for update skip locked;
  if not found then return null; end if;
  update public.leads set assigned_to = coalesce(assigned_to, me), locked_by = me, locked_until = now() + interval '15 minutes' where id = l.id returning * into l;
  return to_jsonb(l);
end $$;

create or replace function public.lock_lead(p_lead uuid) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare me uuid := auth.uid(); l public.leads;
begin
  select * into l from public.leads where id = p_lead for update;
  if not found then raise exception 'lead introuvable'; end if;
  if not (public.is_admin() or (public.is_telepro() and l.assigned_to = me)) then raise exception 'accès refusé'; end if;
  if l.locked_by is not null and l.locked_by <> me and l.locked_until > now() then raise exception 'Ce contact est en cours d''appel par quelqu''un d''autre'; end if;
  update public.leads set locked_by = me, locked_until = now() + interval '15 minutes' where id = p_lead returning * into l;
  return to_jsonb(l);
end $$;

create or replace function public.release_lead(p_lead uuid) returns void
language plpgsql security definer set search_path = public as
$$ begin
  update public.leads set locked_by = null, locked_until = null where id = p_lead and locked_by = auth.uid();
end $$;

-- Enregistrer un appel : applique TOUTES les règles (affectation, opposition, consentement, fenêtre horaire, plafond de tentatives)
create or replace function public.log_call(p_lead uuid, p_outcome text, p_note text default null, p_callback timestamptz default null, p_duration int default null) returns jsonb
language plpgsql security definer set search_path = public as
$$ declare me uuid := auth.uid(); l public.leads; st text; cb timestamptz; dnc boolean := false; n int;
begin
  select * into l from public.leads where id = p_lead for update;
  if not found then raise exception 'lead introuvable'; end if;
  if not (public.is_admin() or (public.is_telepro() and l.assigned_to = me)) then raise exception 'accès refusé'; end if;
  if l.do_not_contact then raise exception 'Cette personne ne doit pas être contactée'; end if;
  if l.locked_by is not null and l.locked_by <> me and l.locked_until > now() and not public.is_admin() then raise exception 'Ce contact est en cours d''appel par quelqu''un d''autre'; end if;
  if p_outcome not in ('Pas de réponse', 'Messagerie', 'Rappel demandé', 'Intéressé', 'RDV pris', 'Pas intéressé', 'Faux numéro', 'Ne plus appeler') then raise exception 'résultat invalide'; end if;
  if length(coalesce(p_note, '')) > 1000 then raise exception 'Note trop longue'; end if;
  if p_outcome = 'Rappel demandé' and (p_callback is null or p_callback < now() - interval '5 minutes' or p_callback > now() + interval '1 year') then raise exception 'Date de rappel invalide'; end if;
  if p_callback is not null and p_callback > now() + interval '1 year' then raise exception 'Date de rappel invalide'; end if;

  insert into public.lead_calls (lead_id, user_id, outcome, note, duration_s, callback_at) values (p_lead, me, p_outcome, nullif(btrim(p_note), ''), p_duration, p_callback);
  select count(*) into n from public.lead_calls where lead_id = p_lead;
  cb := null;
  st := case p_outcome
    when 'Pas de réponse' then 'À rappeler' when 'Messagerie' then 'À rappeler' when 'Rappel demandé' then 'À rappeler'
    when 'Intéressé' then 'Intéressé' when 'RDV pris' then 'RDV pris' when 'Pas intéressé' then 'Perdu' when 'Faux numéro' then 'Perdu'
    else 'Perdu' end;
  if p_outcome in ('Pas de réponse', 'Messagerie') then
    cb := coalesce(p_callback, now() + interval '1 day');
    if n >= 4 then st := 'Injoignable'; cb := null; end if;
  elsif p_outcome = 'Rappel demandé' then cb := p_callback;
  elsif p_outcome = 'Intéressé' then cb := coalesce(p_callback, now() + interval '2 days'); -- relance automatique : un lead intéressé ne reste pas sans suite
  end if;
  dnc := (p_outcome = 'Ne plus appeler');
  update public.leads set statut = st, last_call_at = now(), call_count = n, next_callback_at = cb, locked_by = null, locked_until = null,
         do_not_contact = do_not_contact or dnc, dnc_reason = case when dnc then 'Demande de la personne' else dnc_reason end,
         notes = case when nullif(btrim(p_note), '') is null then notes else left(coalesce(notes || E'\n', '') || to_char(now() at time zone 'Europe/Paris', 'DD/MM HH24:MI') || ' — ' || btrim(p_note), 4000) end
   where id = p_lead returning * into l;
  return to_jsonb(l);
end $$;

-- Suppression des leads anciens et clos (RGPD) : l'opposition reste mémorisée (empreinte), le journal des appels part avec le lead
create or replace function public.purge_leads(p_months int) returns integer
language plpgsql security definer set search_path = public as
$$ declare n integer;
begin
  if not public.is_admin() then raise exception 'accès refusé'; end if;
  if p_months < 1 then raise exception 'durée invalide'; end if;
  perform set_config('app.lead_purge', '1', true);
  delete from public.leads where statut in ('Perdu', 'Injoignable', 'Gagné') and coalesce(last_call_at, created_at) < now() - make_interval(months => p_months);
  get diagnostics n = row_count;
  perform set_config('app.lead_purge', '', true);
  return n;
end $$;

-- Dernière étape : droits (les fonctions de ce fichier s'ajoutent à la liste)
revoke all on all tables in schema public from anon;
revoke truncate, references, trigger on all tables in schema public from authenticated;
revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.is_admin(), public.is_active(), public.is_calibreur(), public.is_telepro(), public.is_external(), public.can_access_dossier(uuid), public.can_calibrate(uuid),
  public.calibreur_photo_ok(text), public.calibreur_dossiers(), public.calibreur_photos(uuid), public.calibreur_rapports(uuid), public.calibreur_file_ok(text, text),
  public.advance_status(uuid, text, double precision, double precision, real),
  public.set_calibration(uuid, text, text, double precision, double precision, real, boolean),
  public.tech_mark(uuid, boolean, boolean, double precision, double precision, real),
  public.purge_audit(uuid), public.next_dossier_numero(), public.issue_invoice(uuid), public.finalize_invoice(uuid, text, bigint),
  public.claim_next_lead(text), public.lock_lead(uuid), public.release_lead(uuid), public.log_call(uuid, text, text, timestamptz, int), public.purge_leads(int)
to authenticated;
