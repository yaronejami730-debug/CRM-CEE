-- Étape 64 : lien d'apporteur d'affaires d'un technicien.
--  1. contacts.apporteur_token : jeton du lien public /apporteur/<jeton> (43 caractères base64url, un par fiche, créé depuis Réglages › Tarifs).
--     Le lien ouvre un formulaire minimal (prénom, nom, téléphone, e-mail, photo de la carte grise, photo de l'assurance) qui crée
--     directement un dossier client (fonction Edge apporteur-lead, clé de service : aucune politique RLS supplémentaire).
--  2. dossiers.apporteur_contact_id : le technicien qui a amené ce client (base de la commission « client ramené »).
-- Rejouable. Après 63_relances_lien.sql.

alter table public.contacts add column if not exists apporteur_token text;
alter table public.contacts drop constraint if exists contacts_apporteur_token_chk;
alter table public.contacts add constraint contacts_apporteur_token_chk check (apporteur_token is null or apporteur_token ~ '^[A-Za-z0-9_-]{43}$');
create unique index if not exists contacts_apporteur_token_key on public.contacts (apporteur_token) where apporteur_token is not null;

alter table public.dossiers add column if not exists apporteur_contact_id uuid references public.contacts (id) on delete set null;
create index if not exists dossiers_apporteur_idx on public.dossiers (apporteur_contact_id) where apporteur_contact_id is not null;
