-- 150 (10/12/2026) : leads de RECRUTEMENT séparés des leads clients (demande du propriétaire : « on ne mélange pas »).
-- Une demande LeadGold de la campagne recrutement arrive en kind = 'recrutement' : onglet « 👷 Recrutement » de la saisie,
-- jamais dans les leads clients, jamais de mail ni de relance client. Étapes simples : à appeler → appelé / NRP → entretien → retenu / pas retenu.
alter table public.leads drop constraint if exists leads_kind_check;
alter table public.leads add constraint leads_kind_check check (kind in ('partenaire', 'client', 'recrutement'));
alter table public.leads drop constraint if exists leads_etat_check;
alter table public.leads add constraint leads_etat_check check (etat in
  ('nouveau', 'appele', 'nrp1', 'nrp2', 'nrp3', 'nrp4', 'nrp5', 'rappeler', 'reflechit', 'pas_assure', 'deja_fait', 'hors_zone', 'faux_numero', 'pas_interesse', 'dossier',
   'entretien', 'retenu', 'pas_retenu'));
alter table public.leads add column if not exists entretien_at timestamptz;
alter table public.leads add column if not exists candidat_contact_id uuid references public.contacts(id) on delete set null;
select kind, count(*) from public.leads group by 1;
