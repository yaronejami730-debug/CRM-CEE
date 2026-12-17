-- Étape 81 (23/11/2026) : alertes de la web app du lien /saisie. Chaque événement d'un dossier est gardé ici, pour que rien
-- ne soit perdu même si la notification du téléphone n'arrive pas : la liste « À faire » de l'app les montre jusqu'à l'ouverture du dossier.
-- Chaque alerte part aussi en notification (Web Push) ET par e-mail à l'adresse saisie_reglage.alerte_email (réglée dans l'app).
--   message      : le bureau a écrit            piece   : le client a envoyé un document ou une photo
--   declaration  : le client a terminé          relance : relance automatique partie (il manque encore des pièces)
-- Écrit et lu par la clé de service seulement (fonctions Edge). Rejouable. Après 80.

alter table public.saisie_reglage add column if not exists alerte_email text check (alerte_email is null or (length(alerte_email) <= 254 and alerte_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]{2,}$'));

create table if not exists public.saisie_alertes (
  id bigint generated always as identity primary key,
  dossier_id uuid not null references public.dossiers(id) on delete cascade,
  type text not null check (type in ('message', 'piece', 'declaration', 'relance')),
  texte text not null check (length(texte) between 1 and 300),
  created_at timestamptz not null default now(),
  vu_at timestamptz
);
create index if not exists saisie_alertes_a_voir on public.saisie_alertes (created_at desc) where vu_at is null;
alter table public.saisie_alertes enable row level security;
revoke all on public.saisie_alertes from anon, authenticated;

-- État du jour : dossiers en attente du client (lien envoyé, pièces manquantes), les plus anciens d'abord. Lu par relance-lien une fois par jour.
create or replace function public.saisie_etat_du_jour() returns table (dossier_id uuid, numero text, client text, telephone text, jours int, manquants text[])
language sql stable security definer set search_path = public as
$$ select d.id, d.numero, nullif(btrim(coalesce(d.client_prenom, '') || ' ' || coalesce(d.client_nom, '')), ''), d.client_telephone,
          floor(extract(epoch from now() - t.sent_at) / 86400)::int, public.lien_relance_manquants(d.id)
     from public.dossiers d
     join lateral (select min(k.sent_at) as sent_at from public.client_tokens k where k.dossier_id = d.id and k.kind = 'portail' and k.sent_at is not null) t on t.sent_at is not null
    where d.purged_at is null and d.statut in ('Nouveau', 'Infos client reçues') and cardinality(public.lien_relance_manquants(d.id)) > 0
    order by t.sent_at $$;
revoke all on function public.saisie_etat_du_jour() from public, anon, authenticated;
grant execute on function public.saisie_etat_du_jour() to service_role;
