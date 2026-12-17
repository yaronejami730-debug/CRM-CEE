-- Étape 67 : type de contact « Apporteur d'affaires » (quelqu'un qui ramène des clients sans être technicien : lien d'apporteur + commission).
-- Sa commission est rangée comme celle des techniciens : partenaires_tarif.reglages.commission
--   { mode: 'bons' | 'fixe' | 'pourcentage', client_ramene: montant € (fixe), taux: % (pourcentage), base: 'facture' | 'pose' }.
-- Rejouable. Retour arrière : supabase/down/67_apporteur_contact.down.sql
alter table public.contacts drop constraint if exists contacts_type_check;
alter table public.contacts add constraint contacts_type_check
  check (type = any (array['Technicien', 'Partenaire technicien', 'Calibreur', 'Partenaire', 'Support / Fournisseur', 'À contacter', 'Apporteur d''affaires']));
