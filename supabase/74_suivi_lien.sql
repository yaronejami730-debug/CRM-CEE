-- Étape 74 : suivi détaillé du lien client (22/11/2026). Chaque action du client sur son portail est notée : ouverture, étape vue,
-- étape passée (« plus tard »), photo ou document envoyé, champs saisis, choix d'envoyer par WhatsApp, déclaration validée.
-- Lu par le bureau (bouton « Suivi du lien » de la fiche) avec les envois et les relances. Aucune donnée personnelle dans `detail`
-- (noms d'étapes, de pièces, de champs). Écrit uniquement par la fonction client-portal (clé de service). Rejouable. Après 73.

create table if not exists public.portal_events (
  id bigint generated always as identity primary key,
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  token_id uuid references public.client_tokens(id) on delete set null,
  kind text not null check (kind in ('ouverture', 'etape', 'passe', 'photo', 'saisie', 'whatsapp', 'declaration')),
  detail text check (detail is null or char_length(detail) <= 200),
  created_at timestamptz not null default now()
);
create index if not exists portal_events_dossier on public.portal_events (dossier_id, created_at);
alter table public.portal_events enable row level security;
drop policy if exists portal_events_staff on public.portal_events;
create policy portal_events_staff on public.portal_events for select to authenticated using (public.is_staff());
revoke all on public.portal_events from public, anon, authenticated;
grant select on public.portal_events to authenticated;

create or replace function public.portal_log_event(p_dossier uuid, p_token uuid, p_kind text, p_detail text) returns void
language sql security definer set search_path = public as
$$ insert into public.portal_events (dossier_id, token_id, kind, detail) values (p_dossier, p_token, p_kind, left(p_detail, 200)) $$;

-- État du portail : même fonction qu'à l'étape 41, plus le numéro du dossier (message WhatsApp prérempli : le bureau retrouve le dossier)
create or replace function public.portal_state(p_dossier uuid) returns jsonb
language plpgsql stable security definer set search_path = public as
$$ declare d public.dossiers;
begin
  select * into d from public.dossiers where id = p_dossier;
  if not found then return null; end if;
  return jsonb_build_object(
    'form', jsonb_build_object('assureur', d.assureur, 'date_sinistre', d.date_sinistre, 'vitrage', d.vitrage),
    'renseigne', jsonb_build_object('nom', coalesce(btrim(d.client_nom), '') <> '', 'adresse', coalesce(btrim(d.client_adresse), '') <> '',
      'immatriculation', coalesce(d.plaque, '') <> '', 'n_contrat', coalesce(btrim(d.n_contrat), '') <> ''),
    'numero', d.numero,
    'declared_at', d.client_declared_at,
    'completude', public.portal_completude(p_dossier));
end $$;

revoke all on function public.portal_log_event(uuid, uuid, text, text), public.portal_state(uuid) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.portal_log_event(uuid, uuid, text, text), public.portal_state(uuid) to service_role; end if; end $$;
