-- 28/11/2026 : voyant de santé des branchements (LeadGold, dépenses Meta / Google) : dernier essai, réussi ou non, et pourquoi.
create table if not exists public.integrations_etat (
  nom text primary key,
  ok boolean not null,
  detail text,
  essai_at timestamptz not null default now(),
  dernier_ok_at timestamptz
);
alter table public.integrations_etat enable row level security;
revoke all on public.integrations_etat from anon, authenticated;
grant all on public.integrations_etat to service_role;
