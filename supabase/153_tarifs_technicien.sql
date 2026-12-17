-- 153 (10/12/2026) : grille tarifaire PAR technicien, pour la marge automatique du dossier (demande du propriétaire).
-- Chaque technicien a SON contrat : le coût technicien de l'onglet Marge se remplit tout seul selon le vitrage du dossier
-- (pare-brise, vitre latérale / déflecteur / custode, lunette arrière, toit), l'avis client 5 étoiles si connu, et la colle
-- facturée en plus (ligne distincte, plafonnée par pose). Montants HT nets ; « sans TVA » = technicien en franchise de TVA
-- (EI, « TVA non applicable, art. 293 B du CGI ») : le prix payé est le coût.
-- Un montant vide = non renseigné dans le contrat (à compléter) : l'onglet Marge le signale et prend le coût par défaut.
-- Administrateur seulement (la marge n'est visible que de l'administrateur). Rejouable.
create table if not exists public.tarifs_technicien (
  contact_id uuid primary key references public.contacts(id) on delete cascade,
  pare_brise numeric(7,2),
  pare_brise_avis5 numeric(7,2),          -- pare-brise quand le client laisse un avis 5 étoiles
  vitre_laterale numeric(7,2),            -- vitre latérale, déflecteur, custode
  lunette_arriere numeric(7,2),
  toit numeric(7,2),
  colle_plafond numeric(7,2),             -- colle en supplément selon la quantité, plafond HT par pose
  sans_tva boolean not null default true, -- franchise de TVA (EI) : le prix payé est le coût
  idf_seulement boolean not null default true,  -- hors Île-de-France : prix convenu à part
  note text,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  constraint tarifs_technicien_chk check (
    (pare_brise is null or pare_brise between 0 and 2000) and (pare_brise_avis5 is null or pare_brise_avis5 between 0 and 2000)
    and (vitre_laterale is null or vitre_laterale between 0 and 2000) and (lunette_arriere is null or lunette_arriere between 0 and 2000)
    and (toit is null or toit between 0 and 2000) and (colle_plafond is null or colle_plafond between 0 and 500)
    and length(coalesce(note, '')) <= 1000)
);
alter table public.tarifs_technicien enable row level security;
drop policy if exists tarifs_technicien_admin on public.tarifs_technicien;
create policy tarifs_technicien_admin on public.tarifs_technicien for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Contrat RIDE GLASS (Ulrich DODOU SERI), Annexe 1 : vitre latérale / déflecteur / custode 90 € ; pare-brise 100 € ;
-- pare-brise avec avis client 5 étoiles 110 € ; lunette arrière non renseignée (à compléter) ; hors Île-de-France : prix convenu à part ;
-- colle en supplément selon la quantité, plafond 30 € HT par pose. Colle et consommables fournis par lui (inclus, sauf la colle).
-- « sans TVA » est prérempli à oui (EI) : à confirmer avec sa facture (mention « TVA non applicable, art. 293 B »).
insert into public.tarifs_technicien (contact_id, pare_brise, pare_brise_avis5, vitre_laterale, lunette_arriere, toit, colle_plafond, sans_tva, idf_seulement, note)
select c.id, 100, 110, 90, null, null, 30, true, true,
  'Contrat RIDE GLASS, Annexe 1. Prix nets. Lunette arrière : non renseignée, à compléter. Hors Île-de-France : prix convenu à part. Colle et consommables fournis (inclus, sauf la colle : supplément selon quantité, 30 € HT maximum par pose).'
from public.contacts c where c.id = '6957d770-2383-4fc7-a435-2d8a189b1450'
on conflict (contact_id) do nothing;

select (select count(*) from public.tarifs_technicien) as tarifs_technicien;
